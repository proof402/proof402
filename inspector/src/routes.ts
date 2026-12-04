/**
 * The console's addresses. Every page has a real path, so links can be copied, opened in
 * a new tab and shared; the server answers any of them with the app (indexer/api.go).
 * The docs are separate static pages under /docs and are not routed here.
 */
export type Tab = "overview" | "live" | "x402" | "heist" | "agents" | "name" | "sim";

export interface Route {
  tab: Tab;
  /** Set on /tasks/{id}. */
  taskId: number | null;
  /** True for a path the console doesn't know. */
  unknown?: boolean;
}

const PATHS: Record<Tab, string> = {
  overview: "/",
  live: "/tasks",
  agents: "/agents",
  name: "/agents/name",
  x402: "/pay",
  heist: "/heist",
  sim: "/simulation",
};
const BY_PATH = new Map(Object.entries(PATHS).map(([t, p]) => [p, t as Tab]));

export const pathFor = (tab: Tab, taskId: number | null = null) => (tab === "live" && taskId !== null ? `/tasks/${taskId}` : PATHS[tab]);

export function parse(pathname: string): Route {
  const p = pathname.replace(/\/+$/, "") || "/";
  const m = p.match(/^\/tasks\/(\d+)$/);
  if (m) return { tab: "live", taskId: Number(m[1]) };
  const tab = BY_PATH.get(p);
  return tab ? { tab, taskId: null } : { tab: "overview", taskId: null, unknown: true };
}

/** Addresses from the earlier hash-routed console (still in ENS records and old links). */
export function fromLegacyHash(hash: string): string | null {
  const m = hash.match(/^#task-(\d+)$/);
  if (m) return `/tasks/${m[1]}`;
  const legacy: Record<string, Tab> = { "#tasks": "live", "#x402": "x402", "#heist": "heist", "#agents": "agents", "#name": "name", "#sim": "sim" };
  return legacy[hash] ? PATHS[legacy[hash]] : null;
}

/** Whether a click on this link should stay in the console instead of loading a page. */
export function isConsoleLink(a: HTMLAnchorElement, e: MouseEvent): boolean {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  if (a.target && a.target !== "_self") return false;
  if (a.hasAttribute("download") || a.origin !== window.location.origin) return false;
  const p = a.pathname;
  if (p === "/docs" || p.startsWith("/docs/") || /\.[a-z0-9]+$/i.test(p) || p.startsWith("/v1/") || p.startsWith("/x402")) return false;
  return !parse(p).unknown;
}
