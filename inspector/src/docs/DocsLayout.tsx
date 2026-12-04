import { DOCS, REPO, docHref, type DocPage } from "./registry";
import { Markdown, outline } from "./Markdown";
import { Wordmark } from "../components/Wordmark";

/**
 * One documentation page, rendered to static HTML at build time. Every link is an
 * ordinary page load; the only script on the page (client.ts) wires the theme picker.
 */
export function DocsLayout({ doc, source }: { doc: DocPage | null; source: string }) {
  const groups = [...new Set(DOCS.map((d) => d.group))];
  const i = doc ? DOCS.indexOf(doc) : -1;
  const prev = i > 0 ? DOCS[i - 1] : null;
  const next = i >= 0 && i < DOCS.length - 1 ? DOCS[i + 1] : null;
  const toc = doc ? outline(source) : [];

  const sidebar = (
    <>
      {groups.map((g) => (
        <div key={g} className="mb-5">
          <p className="mb-1 px-2 text-xs font-medium text-zinc-500">{g}</p>
          <ul className="space-y-px">
            {DOCS.filter((d) => d.group === g).map((d) => (
              <li key={d.slug}>
                <a
                  href={docHref(d.slug)}
                  aria-current={d === doc ? "page" : undefined}
                  className={`block rounded-md px-2 py-1 ${d === doc ? "bg-zinc-800/80 text-zinc-50" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"}`}
                >
                  {d.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="mb-5">
        <p className="mb-1 px-2 text-xs font-medium text-zinc-500">For agents</p>
        <ul className="space-y-px font-mono text-[12.5px]">
          {["/llms.txt", "/llms-full.txt", "/SKILL.md"].map((href) => (
            <li key={href}>
              <a href={href} className="block rounded-md px-2 py-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100">
                {href.slice(1)}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </>
  );

  return (
    <>
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-zinc-900 focus:px-3 focus:py-2 focus:text-sm">
        Skip to the document
      </a>
      <header className="sticky top-0 z-20 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[90rem] items-center gap-4 px-5 sm:px-8">
          <a href="/" aria-label="Proof402 console">
            <Wordmark className="h-6 w-auto" />
          </a>
          <a href="/docs/" className="text-[14px] font-medium text-zinc-300 hover:text-zinc-50">
            Docs
          </a>
          <nav aria-label="Site" className="ml-auto flex items-center gap-5 text-[13.5px] text-zinc-400">
            <a href="/" className="hover:text-zinc-50">
              Console
            </a>
            <a href="/pay" className="hidden hover:text-zinc-50 sm:inline">
              Pay an agent
            </a>
            <a href={REPO} className="hidden hover:text-zinc-50 sm:inline">
              GitHub
            </a>
            <div role="radiogroup" aria-label="Colour theme" className="hidden rounded-lg bg-zinc-900 p-0.5 ring-1 ring-zinc-800 md:inline-flex">
              {[
                ["mocha", "Mocha"],
                ["frappe", "Frappé"],
                ["latte", "Latte"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked="false"
                  data-theme-pick={id}
                  className="rounded-md px-2 py-0.5 text-xs text-zinc-500 hover:text-zinc-200 aria-checked:bg-zinc-800 aria-checked:text-zinc-50"
                >
                  {label}
                </button>
              ))}
            </div>
          </nav>
        </div>
      </header>

      <div className="mx-auto grid max-w-[90rem] gap-10 px-5 py-8 sm:px-8 lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)_13rem]">
        <details className="rounded-lg border border-zinc-800 text-[13.5px] lg:hidden">
          <summary className="cursor-pointer px-3 py-2 text-zinc-300">All documents</summary>
          <nav aria-label="Documents" className="px-1 pt-2">
            {sidebar}
          </nav>
        </details>
        <nav aria-label="Documents" className="hidden text-[13.5px] lg:sticky lg:top-20 lg:block lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto">
          {sidebar}
        </nav>

        <main id="content" className="min-w-0">
          {doc ? (
            <article className="max-w-3xl">
              <Markdown source={source} path={doc.path} />
              <nav aria-label="Previous and next" className="mt-14 grid gap-3 border-t border-zinc-800 pt-6 sm:grid-cols-2">
                {prev ? (
                  <a href={docHref(prev.slug)} className="rounded-xl border border-zinc-800 px-4 py-3 hover:border-zinc-600">
                    <span className="block text-xs text-zinc-500">Previous</span>
                    <span className="text-[14px] text-zinc-100">{prev.title}</span>
                  </a>
                ) : (
                  <span />
                )}
                {next && (
                  <a href={docHref(next.slug)} className="rounded-xl border border-zinc-800 px-4 py-3 text-right hover:border-zinc-600">
                    <span className="block text-xs text-zinc-500">Next</span>
                    <span className="text-[14px] text-zinc-100">{next.title}</span>
                  </a>
                )}
              </nav>
              <p className="mt-6 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-zinc-500">
                <a href={`/docs/${doc.slug}.md`} className="hover:text-zinc-200">
                  This page as Markdown
                </a>
                <a href={`${REPO}/blob/main/${doc.path}`} className="hover:text-zinc-200">
                  Edit on GitHub ({doc.path})
                </a>
              </p>
            </article>
          ) : (
            <div className="doc max-w-3xl">
              <h1>No document here</h1>
              <p>
                This address doesn't match a document. Every document is listed alongside, or start at the <a href="/docs/">documentation index</a>.
              </p>
            </div>
          )}
        </main>

        {toc.length > 1 && (
          <nav aria-label="On this page" className="hidden text-[13px] xl:sticky xl:top-20 xl:block xl:max-h-[calc(100vh-6rem)] xl:self-start xl:overflow-y-auto">
            <p className="mb-2 text-xs font-medium text-zinc-500">On this page</p>
            <ul className="space-y-1.5">
              {toc.map((h) => (
                <li key={h.id}>
                  <a href={`#${h.id}`} className="block leading-snug text-zinc-400 hover:text-zinc-100">
                    {h.text}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </>
  );
}
