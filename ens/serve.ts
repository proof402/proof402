// Tiny static server for the ENS setup page: http://localhost:5174
const server = Bun.serve({
  port: 5174,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(Bun.file(import.meta.dir + "/index.html"), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return new Response("not found", { status: 404 });
  },
});
console.log(`ENS setup page: http://localhost:${server.port}`);
