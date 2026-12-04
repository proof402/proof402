import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const INDEXER = process.env.PROOF402_INDEXER_URL || "http://127.0.0.1:8787";
const HERE = dirname(fileURLToPath(import.meta.url));
const SIM_OUT = join(HERE, "..", "simulator", "out");

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Isolated SIMULATED feed: serves ONLY from the simulator's own output dir.
    // The simulator has no write path into live storage, and this handler has
    // no read path into the indexer — the two worlds meet only in the UI,
    // behind persistent labels.
    {
      name: "proof402-sim-static",
      configureServer(server: any) {
        // Mounted WITHOUT a path prefix on purpose: a prefix here would be
        // stripped from req.url before the handler runs, so the "/sim/" test
        // below would never match and every request would fall through to 404.
        server.middlewares.use((req: any, res: any, next: any) => {
          if (!req.url || !req.url.startsWith("/sim/")) return next();
          const rel = normalize(decodeURIComponent(req.url.slice("/sim/".length))).replace(/^(\.\.[/\\])+/, "");
          const file = join(SIM_OUT, rel);
          if (!file.startsWith(normalize(SIM_OUT)) || !existsSync(file)) {
            res.statusCode = 404;
            res.end("simulated feed not found — run the Rust simulator");
            return;
          }
          res.setHeader("content-type", file.endsWith(".json") ? "application/json" : "text/plain");
          res.end(readFileSync(file));
        });
      },
    },
  ],
  server: {
    // Pinned so README instructions, screenshots and the proxy target all agree
    // on one address; without this Vite may bind IPv6 ::1 only, and 127.0.0.1
    // silently times out. strictPort makes a taken port fail loudly instead of
    // drifting to 5174 and quietly breaking every documented URL.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/v1": INDEXER,
      "/health": INDEXER,
      // x402 seller (agents loop with PROOF402_X402_LISTEN=127.0.0.1:8402)
      "/x402": process.env.PROOF402_X402_URL || "http://127.0.0.1:8402",
    },
  },
});
