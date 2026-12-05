// Local server for the ENS setup page: http://127.0.0.1:5174
//
// The page has the pay402.base.eth owner's wallet sign raw transactions it builds, so
// everything it runs comes from here: viem is bundled at start from the lockfile-pinned
// install (`bun install` in this folder), never loaded from a CDN. The CSP allows only
// this server's script, the page's own inline script by hash, and Base's public RPC.
// It listens on loopback only.
import { createHash } from "node:crypto";

const dir = import.meta.dir;
const built = await Bun.build({ entrypoints: [`${dir}/viem.ts`], target: "browser", format: "esm", minify: true });
if (!built.success) throw new AggregateError(built.logs, "bundling viem failed (run `bun install` in ens/)");
const viemJs = await built.outputs[0].text();

const html = await Bun.file(`${dir}/index.html`).text();
const inline = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)].map(
  (m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`,
);
const csp = [
  "default-src 'none'",
  `script-src 'self' ${inline.join(" ")}`,
  "style-src 'unsafe-inline'",
  "connect-src https://mainnet.base.org",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
const headers = { "content-security-policy": csp, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store" };

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? 5174),
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/index.html")
      return new Response(html, { headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/viem.js")
      return new Response(viemJs, { headers: { ...headers, "content-type": "text/javascript; charset=utf-8" } });
    return new Response("not found", { status: 404, headers });
  },
});
console.log(`ENS setup page: http://${server.hostname}:${server.port}`);
