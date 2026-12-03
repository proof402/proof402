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
        server.middlewares.use("/sim/", (req: any, res: any, next: any) => {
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
    port: 5173,
    proxy: {
      "/v1": INDEXER,
      "/health": INDEXER,
    },
  },
});
