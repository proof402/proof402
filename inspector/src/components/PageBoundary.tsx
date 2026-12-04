import { Component, type ReactNode } from "react";

const RELOAD_KEY = "proof402:chunk-reload";

/**
 * Keeps one failing page from blanking the whole console.
 * A missing code chunk means a newer build was deployed while this tab was open:
 * reload once onto it (guarded so a real outage can't loop).
 */
export class PageBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    const chunk = /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(error.message);
    // Time-based guard: at most one automatic reload per 30 s. It is never cleared on
    // render (a Suspense fallback renders cleanly before a chunk fails, which would
    // reset a flag and loop on a flaky connection).
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (chunk && Date.now() - last > 30_000) {
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
      window.location.reload();
    }
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="rounded-2xl border border-refused/30 bg-refused/10 px-5 py-4 text-sm text-zinc-200">
        <p className="font-medium">This page failed to load.</p>
        <p className="mt-1 text-zinc-400">{this.state.error.message}</p>
        <button onClick={() => window.location.reload()} className="mt-3 rounded-lg px-3 py-1.5 text-[13px] ring-1 ring-zinc-600 hover:bg-zinc-900">
          Reload the page
        </button>
      </div>
    );
  }
}
