import { Fragment, type ReactNode } from "react";
import { Lexer, type Token, type Tokens } from "marked";
import { resolveLink, slugify } from "./registry";
import { FLAVOURS, diagramId, diagramSrc } from "./diagram";
import { DIAGRAMS } from "./diagrams.gen";

/** The smallest a drawn diagram is shown, so its 15 px labels stay at least ~10 px. */
const DIAGRAM_MIN_SCALE = 0.68;

/**
 * Markdown → React elements, rendered to static HTML at build time
 * (scripts/prerender-docs.tsx). Tokens become elements, never an HTML string, so no
 * document can inject markup: raw HTML in a document is shown as text.
 */
export function Markdown({ source, path }: { source: string; path: string }) {
  const tokens = Lexer.lex(source, { gfm: true });
  const ids = new Map<string, number>();
  const ctx: Ctx = {
    path,
    headingId: (text) => {
      const base = slugify(text);
      const n = ids.get(base) ?? 0;
      ids.set(base, n + 1);
      return n ? `${base}-${n}` : base;
    },
  };
  return <div className="doc">{blocks(tokens, ctx)}</div>;
}

/** The `h2` headings of a document, for the "On this page" list. */
export function outline(source: string): { id: string; text: string }[] {
  const ids = new Map<string, number>();
  const out: { id: string; text: string }[] = [];
  for (const t of Lexer.lex(source, { gfm: true })) {
    if (t.type !== "heading") continue;
    const text = plain((t as Tokens.Heading).tokens);
    const base = slugify(text);
    const n = ids.get(base) ?? 0;
    ids.set(base, n + 1);
    if ((t as Tokens.Heading).depth === 2) out.push({ id: n ? `${base}-${n}` : base, text });
  }
  return out;
}

interface Ctx {
  path: string;
  headingId: (text: string) => string;
}

function plain(tokens: Token[] | undefined): string {
  return (tokens ?? []).map((t) => ("tokens" in t && t.tokens ? plain(t.tokens) : "text" in t ? String(t.text) : "")).join("");
}

function blocks(tokens: Token[], ctx: Ctx): ReactNode[] {
  return tokens.map((t, i) => <Fragment key={i}>{block(t, ctx)}</Fragment>);
}

function block(t: Token, ctx: Ctx): ReactNode {
  switch (t.type) {
    case "heading": {
      const h = t as Tokens.Heading;
      const id = ctx.headingId(plain(h.tokens));
      const Tag = `h${Math.min(h.depth, 4)}` as "h1" | "h2" | "h3" | "h4";
      return (
        <Tag id={id} className="group scroll-mt-24">
          {inline(h.tokens, ctx)}
          {h.depth > 1 && (
            <a href={`#${id}`} aria-label="Link to this section" className="ml-2 text-zinc-600 no-underline opacity-0 transition group-hover:opacity-100 focus:opacity-100">
              #
            </a>
          )}
        </Tag>
      );
    }
    case "paragraph":
      return <p>{inline((t as Tokens.Paragraph).tokens, ctx)}</p>;
    case "text": {
      const x = t as Tokens.Text;
      return x.tokens ? inline(x.tokens, ctx) : x.text;
    }
    case "list": {
      const l = t as Tokens.List;
      const items = l.items.map((it, i) => {
        // marked puts a task item's box in its tokens; the box is drawn here instead.
        const body = it.tokens.filter((x) => x.type !== "checkbox");
        return (
          <li key={i}>
            {it.task && <input type="checkbox" checked={!!it.checked} readOnly className="mr-2 translate-y-px accent-cyan-400" aria-label={it.checked ? "done" : "not done"} />}
            {it.loose ? blocks(body, ctx) : body.map((x, j) => <Fragment key={j}>{x.type === "text" ? inline((x as Tokens.Text).tokens ?? [x], ctx) : block(x, ctx)}</Fragment>)}
          </li>
        );
      });
      return l.ordered ? <ol start={typeof l.start === "number" ? l.start : undefined}>{items}</ol> : <ul className={l.items.some((i) => i.task) ? "tasks" : undefined}>{items}</ul>;
    }
    case "blockquote":
      return <blockquote>{blocks((t as Tokens.Blockquote).tokens, ctx)}</blockquote>;
    case "code": {
      const c = t as Tokens.Code;
      const drawn = c.lang === "mermaid" ? DIAGRAMS[diagramId(c.text)] : undefined;
      if (drawn) {
        const id = diagramId(c.text);
        const size = { width: `max(100%, ${Math.round(drawn.w * DIAGRAM_MIN_SCALE)}px)`, maxWidth: `${drawn.w}px` };
        return (
          <figure className="diagram">
            <div className="diagram-scroll" tabIndex={0}>
              {FLAVOURS.map((f) => (
                <a key={f} data-flavour={f} href={diagramSrc(id, f)} target="_blank" rel="noreferrer" title="Open the diagram at full size">
                  <img src={diagramSrc(id, f)} width={drawn.w} height={drawn.h} style={size} loading="lazy" decoding="async" alt="Diagram; its Mermaid source is below." />
                </a>
              ))}
            </div>
            <details>
              <summary>Mermaid source</summary>
              <pre tabIndex={0}>
                <code>{c.text}</code>
              </pre>
            </details>
          </figure>
        );
      }
      return (
        <figure className="code">
          {c.lang && <figcaption>{c.lang === "mermaid" ? "Diagram (Mermaid source)" : c.lang}</figcaption>}
          <pre tabIndex={0}>
            <code>{c.text}</code>
          </pre>
        </figure>
      );
    }
    case "table": {
      const tb = t as Tokens.Table;
      const align = (a: string | null) => (a === "right" ? "text-right" : a === "center" ? "text-center" : undefined);
      return (
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {tb.header.map((h, i) => (
                  <th key={i} className={align(tb.align[i])}>
                    {inline(h.tokens, ctx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tb.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => (
                    <td key={ci} className={align(tb.align[ci])}>
                      {inline(c.tokens, ctx)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "hr":
      return <hr />;
    case "space":
      return null;
    case "html":
      return <p className="text-zinc-500">{(t as Tokens.HTML).text}</p>;
    default:
      return "raw" in t ? <p>{String(t.raw)}</p> : null;
  }
}

function inline(tokens: Token[] | undefined, ctx: Ctx): ReactNode {
  return (tokens ?? []).map((t, i) => <Fragment key={i}>{span(t, ctx)}</Fragment>);
}

function span(t: Token, ctx: Ctx): ReactNode {
  switch (t.type) {
    case "text": {
      const x = t as Tokens.Text;
      return x.tokens ? inline(x.tokens, ctx) : x.text;
    }
    case "escape":
      return (t as Tokens.Escape).text;
    case "strong":
      return <strong>{inline((t as Tokens.Strong).tokens, ctx)}</strong>;
    case "em":
      return <em>{inline((t as Tokens.Em).tokens, ctx)}</em>;
    case "del":
      return <del>{inline((t as Tokens.Del).tokens, ctx)}</del>;
    case "codespan":
      return <code>{(t as Tokens.Codespan).text}</code>;
    case "br":
      return <br />;
    case "link": {
      const l = t as Tokens.Link;
      const href = resolveLink(l.href, ctx.path, "site");
      const internal = href.startsWith("/") || href.startsWith("#");
      return internal ? (
        <a href={href}>{inline(l.tokens, ctx)}</a>
      ) : (
        <a href={href} target="_blank" rel="noreferrer">
          {inline(l.tokens, ctx)}
        </a>
      );
    }
    case "image": {
      const im = t as Tokens.Image;
      return <a href={resolveLink(im.href, ctx.path, "site")}>{im.text || im.href}</a>;
    }
    case "html":
      return (t as Tokens.HTML).text;
    default:
      return "raw" in t ? String(t.raw) : null;
  }
}
