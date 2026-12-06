/**
 * The documentation pages, in reading order. The build turns this list into the static
 * pages (/docs/<slug>, scripts/prerender-docs.tsx) and the agent files (raw
 * /docs/<slug>.md, /llms.txt, /llms-full.txt; vite.config.ts), so they can never disagree. `path` is relative to the repository root; the Markdown files in the
 * repository are the single source.
 */
export interface DocPage {
  slug: string;
  path: string;
  title: string;
  group: string;
  summary: string;
}

export const SITE = "https://proof402.isworking.dev";
export const REPO = "https://github.com/proof402/proof402";

export const DOCS: DocPage[] = [
  { slug: "index", path: "docs/README.md", title: "Documentation", group: "Start", summary: "What each document covers." },
  { slug: "overview", path: "README.md", title: "Proof402", group: "Start", summary: "What Proof402 is, the live links, and the onchain evidence for the five facts on three chains." },
  { slug: "getting-started", path: "docs/getting-started.md", title: "Getting started", group: "Start", summary: "Build, test and run everything locally, including the five facts on a local chain with throwaway wallets." },
  { slug: "integrate", path: "docs/integrate.md", title: "Integrate", group: "Use it", summary: "Pay a Proof402 seller from an agent (stock x402 client, native scheme, or the escrow directly), or sell through Proof402." },
  { slug: "hire-the-protocol", path: "docs/hire-the-protocol.md", title: "Hire with your own wallets", group: "Use it", summary: "A complete task with your own buyer and seller wallets against the Hedera testnet deployment, and the settlement agent's public books." },
  { slug: "agents", path: "docs/for-agents.md", title: "Use it from an agent", group: "Use it", summary: "Install the Proof402 skill (npx skills, Claude Code plugin, or by hand) or connect the MCP server, and which API route each tool returns." },
  { slug: "api", path: "docs/api.md", title: "API reference", group: "Use it", summary: "The indexer's REST, streaming, receipt, heist and x402 endpoints, with limits and caching." },
  { slug: "verify", path: "docs/verify.md", title: "Verify it yourself", group: "Use it", summary: "Check any task, receipt or claim against the chain with the browser, cast, or a receipt." },
  { slug: "security", path: "docs/security-review.md", title: "Security review", group: "Design", summary: "What was reviewed in the contracts, services and configuration, what was found and fixed, and what stays open." },
  { slug: "architecture", path: "docs/ARCHITECTURE.md", title: "Architecture", group: "Design", summary: "Every contract, payment flow and service, the trust boundaries, assurance, and the decision log." },
  { slug: "plan", path: "PLAN.md", title: "Plan", group: "Design", summary: "Goals, the five facts, how the project is built and checked with AI coding agents, status, and open questions." },
  { slug: "operations", path: "docs/operations.md", title: "Operations", group: "Run it", summary: "How the public site and the agent loop are deployed, configured, funded and debugged." },
  { slug: "tachi", path: "docs/tachi.md", title: "Tachi (Bitcoin signet)", group: "Chains", summary: "HTTP 402 through an evaluator escrow and the five facts on a task board that settles in sats, within Tachi's gas limits." },
  { slug: "hedera-deployment", path: "docs/hedera-deployment.md", title: "Hedera testnet", group: "Chains", summary: "The Hedera testnet deployment: reproducing the five facts, and where its JSON-RPC relay differs from Base." },
];

export const DOC_BY_PATH = new Map(DOCS.map((d) => [d.path, d]));
export const DOC_BY_SLUG = new Map(DOCS.map((d) => [d.slug, d]));

/** A document's page address: /docs/ for the index, /docs/<slug> for the rest. */
export const docHref = (slug: string) => (slug === "index" ? "/docs/" : `/docs/${slug}`);

/** GitHub's heading anchor: lowercase, punctuation dropped, spaces to hyphens. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/**
 * Where a link written in a repository Markdown file should point.
 * `from` is the file's repository path. Doc-to-doc links stay in the docs (`site` form
 * for the app, `md` form for raw Markdown read by agents); any other repository path goes
 * to GitHub; absolute URLs are kept.
 */
export function resolveLink(href: string, from: string, form: "site" | "md"): string {
  if (/^[a-z]+:/i.test(href)) return href;
  if (href.startsWith("#")) return form === "site" ? href : `${SITE}/docs/${DOC_BY_PATH.get(from)?.slug ?? "index"}.md${href}`;
  const [rel, hash = ""] = href.split("#");
  const url = new URL(rel, `https://repo.invalid/${from}`);
  const path = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const anchor = hash ? `#${hash}` : "";
  const doc = DOC_BY_PATH.get(path);
  if (doc) return form === "site" ? `${docHref(doc.slug)}${anchor}` : `${SITE}/docs/${doc.slug}.md${anchor}`;
  return `${REPO}/blob/main/${path}${anchor}`;
}
