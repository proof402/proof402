// Renders every document to its own static page after `vite build`:
//   dist/docs/index.html, dist/docs/<slug>/index.html, dist/docs/404.html
// from the built docs.html shell (which carries the hashed CSS and the client script).
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { DOCS, SITE, docHref } from "../src/docs/registry";
import { DocsLayout } from "../src/docs/DocsLayout";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const dist = join(here, "..", "dist");
const shell = readFileSync(join(dist, "docs.html"), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function write(file: string, title: string, description: string, canonical: string, markdown: string, page: string) {
  const html = shell
    .replace("<!--title-->", esc(title))
    .replace("<!--description-->", esc(description))
    .replace("<!--canonical-->", esc(canonical))
    .replace("<!--markdown-->", esc(markdown))
    .replace("<!--page-->", page);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

for (const doc of DOCS) {
  const source = readFileSync(join(root, doc.path), "utf8");
  const page = renderToStaticMarkup(<DocsLayout doc={doc} source={source} />);
  const file = doc.slug === "index" ? join(dist, "docs", "index.html") : join(dist, "docs", doc.slug, "index.html");
  const title = doc.slug === "index" ? "Proof402 documentation" : `${doc.title} · Proof402 docs`;
  write(file, title, doc.summary, SITE + docHref(doc.slug), `/docs/${doc.slug}.md`, page);
}
write(join(dist, "docs", "404.html"), "Not found · Proof402 docs", "No document at this address.", SITE + "/docs/", "/llms.txt", renderToStaticMarkup(<DocsLayout doc={null} source="" />));
rmSync(join(dist, "docs.html"));
console.log(`prerendered ${DOCS.length} documents + 404 into dist/docs/`);
