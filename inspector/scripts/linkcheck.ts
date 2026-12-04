// Checks every link in the built Markdown docs (dist/docs/*.md, dist/SKILL.md): doc pages
// and anchors exist, repository paths exist, nothing relative is left. Run after the build.
import { readFileSync, existsSync } from "node:fs";
import { Lexer } from "marked";
import { DOCS, DOC_BY_SLUG, slugify, SITE, REPO } from "../src/docs/registry";
const root = new URL("../../", import.meta.url).pathname;
const anchors = new Map<string, Set<string>>();
for (const d of DOCS) {
  const ids = new Set<string>(); const seen = new Map<string, number>();
  for (const t of Lexer.lex(readFileSync(root + d.path, "utf8"))) if (t.type === "heading") {
    const b = slugify((t as any).text.replace(/[`*_]/g, "")); const n = seen.get(b) ?? 0; seen.set(b, n + 1); ids.add(n ? `${b}-${n}` : b);
  }
  anchors.set(d.slug, ids);
}
let bad = 0, n = 0;
const files = [...DOCS.map((d) => `dist/docs/${d.slug}.md`), "dist/SKILL.md"];
for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/\]\(([^)\s]+)\)/g)) {
  const h = m[1]; n++;
  if (h.startsWith(SITE + "/docs/")) {
    const [p, a] = h.slice(SITE.length + 6).split("#"); const slug = p.replace(/\.md$/, "");
    if (!DOC_BY_SLUG.has(slug)) { console.log("NO PAGE", f, h); bad++; }
    else if (a && !anchors.get(slug)!.has(a)) { console.log("NO ANCHOR", f, h); bad++; }
  } else if (h.startsWith(REPO + "/blob/main/") || h.startsWith(REPO + "/tree/main/")) {
    const p = h.replace(/^.*\/(blob|tree)\/main\//, "").split("#")[0];
    if (!existsSync(root + p)) { console.log("NO FILE", f, h); bad++; }
  } else if (!/^https?:|^mailto:/.test(h)) { console.log("RELATIVE LEFT", f, h); bad++; }
}
console.log(`${n} links, ${bad} broken`);
if (bad) process.exit(1);
