package main

// Fewer bytes on the wire.
//
//   - JSON responses carry a strong ETag (hash of the exact body) and
//     Cache-Control: no-cache, so browsers revalidate and an unchanged list costs a
//     304 with no body. Bodies over ~1 KB are gzip-compressed when accepted.
//   - Static files (the inspector build and the simulator output) are compressed
//     once at startup, brotli (quality 11) and gzip (level 9), and served from
//     memory by content negotiation. A variant is kept only if it is smaller.

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/andybalholm/brotli"
)

const minCompress = 1024

func acceptsEncoding(r *http.Request, enc string) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, q, _ := strings.Cut(strings.TrimSpace(part), ";")
		if strings.EqualFold(strings.TrimSpace(name), enc) && strings.TrimSpace(q) != "q=0" {
			return true
		}
	}
	return false
}

func etagFor(b []byte) string {
	sum := sha256.Sum256(b)
	return `"` + hex.EncodeToString(sum[:12]) + `"`
}

func etagMatches(r *http.Request, tag string) bool {
	for _, t := range strings.Split(r.Header.Get("If-None-Match"), ",") {
		t = strings.TrimPrefix(strings.TrimSpace(t), "W/")
		if t == tag || t == "*" {
			return true
		}
	}
	return false
}

// gzipPool reuses compressors: a new gzip.Writer allocates about 800 KB of tables, 50
// times the cost of the answer it compresses (BenchmarkRoutes).
var gzipPool = sync.Pool{New: func() any {
	zw, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return zw
}}

// writeJSONCached writes v as JSON with an ETag, answering 304 when unchanged.
func writeJSONCached(w http.ResponseWriter, r *http.Request, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		writeErr(w, 500, err.Error())
		return
	}
	b = append(b, '\n')
	tag := etagFor(b)
	h := w.Header()
	h.Set("ETag", tag)
	h.Set("Cache-Control", "no-cache")
	h.Set("Vary", "Accept-Encoding")
	if etagMatches(r, tag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Type", "application/json")
	if answerSigner != nil {
		if sig, err := answerSigner.Sign(r.URL.RequestURI(), b); err == nil {
			h.Set(signHeader, sig)
		}
	}
	if len(b) >= minCompress && acceptsEncoding(r, "gzip") {
		h.Set("Content-Encoding", "gzip")
		w.WriteHeader(http.StatusOK)
		zw := gzipPool.Get().(*gzip.Writer)
		zw.Reset(w)
		_, _ = zw.Write(b)
		_ = zw.Close()
		gzipPool.Put(zw)
		return
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(b)
}

// ---------------------------------------------------------------- static

type staticFile struct {
	raw, br, gz []byte
	ctype, etag string
	mod         time.Time
}

// precompressed maps URL paths to in-memory files.
type precompressed map[string]*staticFile

// precompress loads every file under dir into memory, keyed by urlPrefix + its path.
func precompress(p precompressed, dir, urlPrefix string) {
	if dir == "" {
		return
	}
	start, in, out := time.Now(), 0, 0
	_ = filepath.WalkDir(dir, func(fp string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		raw, err := os.ReadFile(fp)
		if err != nil || len(raw) > 8<<20 {
			return nil
		}
		rel, _ := filepath.Rel(dir, fp)
		info, _ := d.Info()
		f := &staticFile{raw: raw, etag: etagFor(raw), mod: info.ModTime(), ctype: mime.TypeByExtension(path.Ext(fp))}
		if f.ctype == "" {
			f.ctype = http.DetectContentType(raw)
		}
		if compressible(f.ctype) && len(raw) >= minCompress {
			var b bytes.Buffer
			bw := brotli.NewWriterLevel(&b, brotli.BestCompression)
			_, _ = bw.Write(raw)
			_ = bw.Close()
			if b.Len() < len(raw) {
				f.br = append([]byte(nil), b.Bytes()...)
			}
			b.Reset()
			gw, _ := gzip.NewWriterLevel(&b, gzip.BestCompression)
			_, _ = gw.Write(raw)
			_ = gw.Close()
			if b.Len() < len(raw) {
				f.gz = append([]byte(nil), b.Bytes()...)
			}
		}
		in += len(raw)
		out += len(f.smallest())
		p[urlPrefix+filepath.ToSlash(rel)] = f
		return nil
	})
	if in > 0 {
		log.Printf("[static] %s: %d KB → %d KB brotli/gzip in memory (%s)", dir, in>>10, out>>10, time.Since(start).Round(time.Millisecond))
	}
}

func (f *staticFile) smallest() []byte {
	if f.br != nil {
		return f.br
	}
	if f.gz != nil {
		return f.gz
	}
	return f.raw
}

// The docs ship raw Markdown and llms.txt for agents; Go's built-in table has neither,
// and the container may have no /etc/mime.types.
func init() {
	_ = mime.AddExtensionType(".md", "text/markdown; charset=utf-8")
	_ = mime.AddExtensionType(".txt", "text/plain; charset=utf-8")
}

func compressible(ctype string) bool {
	return strings.HasPrefix(ctype, "text/") || strings.Contains(ctype, "javascript") ||
		strings.Contains(ctype, "json") || strings.Contains(ctype, "svg") || strings.Contains(ctype, "xml") ||
		strings.Contains(ctype, "wasm") || ctype == "font/ttf" || ctype == "application/vnd.ms-fontobject"
}

// serve writes f with content negotiation, ETag revalidation and range-free bodies.
func (f *staticFile) serve(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("Vary", "Accept-Encoding")
	h.Set("ETag", f.etag)
	h.Set("Last-Modified", f.mod.UTC().Format(http.TimeFormat))
	if etagMatches(r, f.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	f.write(w, r, http.StatusOK)
}

// serveNotFound sends f as a 404 page: no ETag, so it never revalidates into a 304.
func (f *staticFile) serveNotFound(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Vary", "Accept-Encoding")
	f.write(w, r, http.StatusNotFound)
}

// write negotiates the encoding, then sends the status line and the body.
func (f *staticFile) write(w http.ResponseWriter, r *http.Request, status int) {
	h := w.Header()
	h.Set("Content-Type", f.ctype)
	body := f.raw
	switch {
	case f.br != nil && acceptsEncoding(r, "br"):
		h.Set("Content-Encoding", "br")
		body = f.br
	case f.gz != nil && acceptsEncoding(r, "gzip"):
		h.Set("Content-Encoding", "gzip")
		body = f.gz
	}
	h.Set("Content-Length", itoa(len(body)))
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}
