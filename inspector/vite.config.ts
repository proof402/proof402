import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCS, REPO, SITE, resolveLink } from "./src/docs/registry";

const INDEXER = process.env.PROOF402_INDEXER_URL || "http://127.0.0.1:8787";
const HERE = dirname(fileURLToPath(import.meta.url));
const SIM_OUT = join(HERE, "..", "simulator", "out");
const REPO_ROOT = join(HERE, "..");

/**
 * Agent-readable docs, generated from the same page list the site renders
 * (src/docs/registry.ts): raw /docs/<slug>.md with links made absolute, /llms.txt
 * (llmstxt.org format) and /llms-full.txt (every page in one file).
 */
function agentDocs(): Record<string, string> {
  const md = (path: string) =>
    readFileSync(join(REPO_ROOT, path), "utf8").replace(/\]\(([^)\s]+)\)/g, (_m, href: string) => `](${resolveLink(href, path, "md")})`);
  const out: Record<string, string> = {};
  for (const d of DOCS) out[`docs/${d.slug}.md`] = md(d.path);
  const groups = [...new Set(DOCS.map((d) => d.group))];
  out["llms.txt"] = [
    "# Proof402",
    "",
    "> Escrow for agent payments that pays on proof. The buyer's payment is held in a contract, the seller submits machine-checkable evidence, a deterministic onchain verifier replays it, and only a passing proof releases the money, once, to the seller named in the terms. Nothing proven by the deadline: the buyer takes the full hold back. Works with stock x402 clients. The live service runs on testnets: Base Sepolia (Circle USDC), Hedera testnet and Bitcoin signet via Tachi; on Base mainnet the escrow alone is deployed, with no verifier or seller behind it.",
    "",
    `- Site and API: ${SITE} (REST under /v1, server-sent events at /v1/stream, CORS open)`,
    "- Escrow on Base Sepolia (chain 84532): 0x74508e9021ab55a4c657a34eb34b83ca29295d24; token: Circle USDC 0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    `- Buy over HTTP 402: GET ${SITE}/x402/audit answers 402 with a standard \`exact\` offer`,
    `- Agent skill with step-by-step procedures: ${SITE}/SKILL.md (install: \`npx skills add proof402/proof402\`)`,
    `- MCP server, Streamable HTTP, no key: ${SITE}/mcp (tools: tasks, receipts, totals, onchain checks, agents, payment offers, docs; two tools run the site's live demos from the project's demo keys)`,
    `- Source: ${REPO} (Apache-2.0)`,
    "",
    ...groups.flatMap((g) => [`## ${g}`, "", ...DOCS.filter((d) => d.group === g).map((d) => `- [${d.title}](${SITE}/docs/${d.slug}.md): ${d.summary}`), ""]),
    "## Optional",
    "",
    `- [All documentation in one file](${SITE}/llms-full.txt)`,
    `- [Deployment addresses](${REPO}/tree/main/deployments): every contract on every chain`,
    `- [Receipts](${REPO}/tree/main/receipts): evidence receipts from real runs`,
    "",
  ].join("\n");
  out["SKILL.md"] = readFileSync(join(REPO_ROOT, "skills/proof402/SKILL.md"), "utf8");
  out["llms-full.txt"] = DOCS.map((d) => `<!-- ${d.title} · ${SITE}/docs/${d.slug}.md · source: ${d.path} -->\n\n${out[`docs/${d.slug}.md`].trim()}\n`).join("\n\n---\n\n");
  return out;
}


export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "proof402-agent-docs",
      generateBundle() {
        for (const [fileName, source] of Object.entries(agentDocs())) this.emitFile({ type: "asset", fileName, source });
      },
      configureServer(server: any) {
        server.middlewares.use((req: any, res: any, next: any) => {
          const path = (req.url || "").split("?")[0].replace(/^\//, "");
          if (!/^(docs\/[a-z0-9-]+\.md|llms(-full)?\.txt|SKILL\.md)$/.test(path)) return next();
          const body = agentDocs()[path];
          if (body === undefined) return next();
          res.setHeader("content-type", path.endsWith(".md") ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8");
          res.end(body);
        });
      },
    },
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
  // Two pages: the console (index.html) and the shell every docs page is rendered into
  // (docs.html, filled by scripts/prerender-docs.tsx after the build).
  build: { rollupOptions: { input: { console: join(HERE, "index.html"), docs: join(HERE, "docs.html") } } },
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
