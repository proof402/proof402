// Draws every ```mermaid block in the docs to static SVG, one per site flavour, and writes
// the size table the docs renderer reads. Run it after editing a diagram:
//
//   cd inspector/tools/diagrams && bun install && bun render.ts
//
// PREVIEW=<dir> also writes PNGs of the dark and light versions at the docs column width.
//
// It needs a local Chrome (PROOF402_CHROME overrides the path). The output is committed:
// the site is built in Docker without a browser, and its CSP rules out drawing in the page.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Lexer, type Tokens } from "marked";
import { chromium } from "playwright-core";
import { DOCS } from "../../src/docs/registry";
import { FLAVOURS, diagramId, type Flavour } from "../../src/docs/diagram";

const here = new URL(".", import.meta.url).pathname;
const root = new URL("../../../", import.meta.url).pathname;
const outDir = new URL("../../public/diagrams/", import.meta.url).pathname;
const tablePath = new URL("../../src/docs/diagrams.gen.ts", import.meta.url).pathname;

// Metric-compatible with each other on macOS, Windows and Linux, so boxes fit their labels
// wherever the SVG is opened (an <img> can't load the site's web fonts).
const FONT = 'Arial, Helvetica, "Liberation Sans", sans-serif';

// Catppuccin, matching src/index.css.
const PALETTE: Record<Flavour, Record<string, string>> = {
  mocha: { text: "#cdd6f4", sub: "#a6adc8", node: "#313244", border: "#585b70", cluster: "#181825", clusterBorder: "#45475a", line: "#9399b2", label: "#11111b", accent: "#89dceb" },
  frappe: { text: "#c6d0f5", sub: "#a5adce", node: "#414559", border: "#626880", cluster: "#292c3c", clusterBorder: "#51576d", line: "#949cbb", label: "#232634", accent: "#99d1db" },
  latte: { text: "#4c4f69", sub: "#5c5f77", node: "#eff1f5", border: "#9ca0b0", cluster: "#e6e9ef", clusterBorder: "#bcc0cc", line: "#6c6f85", label: "#dce0e8", accent: "#036e98" },
};

const sources = new Map<string, string>();
for (const d of DOCS)
  for (const t of Lexer.lex(readFileSync(root + d.path, "utf8"), { gfm: true }))
    if (t.type === "code" && (t as Tokens.Code).lang === "mermaid") sources.set(diagramId((t as Tokens.Code).text), (t as Tokens.Code).text);

const chrome = process.env.PROOF402_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!existsSync(chrome)) throw new Error(`No Chrome at ${chrome}; set PROOF402_CHROME`);
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage();
await page.setContent("<!doctype html><html><body></body></html>");
await page.addScriptTag({ path: here + "node_modules/mermaid/dist/mermaid.min.js" });

mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (f.endsWith(".svg")) rmSync(outDir + f);

const sizes: Record<string, { w: number; h: number }> = {};
for (const [id, src] of sources) {
  for (const flavour of FLAVOURS) {
    const p = PALETTE[flavour];
    const out = await page.evaluate(
      async ({ id, src, p, FONT }) => {
        const m = (window as any).mermaid;
        m.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          htmlLabels: false,
          flowchart: { htmlLabels: false, curve: "basis", padding: 10, nodeSpacing: 16, rankSpacing: 40, diagramPadding: 8, wrappingWidth: 185 },
          fontFamily: FONT,
          themeVariables: {
            fontFamily: FONT, fontSize: "15px", background: "transparent",
            primaryColor: p.node, primaryTextColor: p.text, primaryBorderColor: p.border, nodeTextColor: p.text,
            secondaryColor: p.node, tertiaryColor: p.cluster, lineColor: p.line, textColor: p.text,
            clusterBkg: p.cluster, clusterBorder: p.clusterBorder, titleColor: p.sub,
            edgeLabelBackground: p.label,
          },
        });
        const { svg } = await m.render(`d${id}`, src);
        const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
        const el = doc.documentElement;
        const [, , w, h] = (el.getAttribute("viewBox") ?? "0 0 0 0").split(/\s+/).map(Number);
        el.setAttribute("width", String(Math.ceil(w)));
        el.setAttribute("height", String(Math.ceil(h)));
        el.removeAttribute("style");
        return { svg: new XMLSerializer().serializeToString(el), w: Math.ceil(w), h: Math.ceil(h), html: el.getElementsByTagName("foreignObject").length };
      },
      { id, src, p, FONT },
    );
    if (process.env.PREVIEW && flavour !== "frappe") {
      const shot = await browser.newPage({ viewport: { width: 800, height: 600 } });
      const bg = flavour === "latte" ? "#dce0e8" : "#11111b";
      await shot.setContent(`<body style="margin:0;background:${bg};padding:15px"><img style="width:770px;height:auto;display:block" src="data:image/svg+xml;base64,${Buffer.from(out.svg).toString("base64")}"></body>`);
      await shot.screenshot({ path: `${process.env.PREVIEW}/${id}-${flavour}.png`, fullPage: true });
      await shot.close();
    }
    if (out.html) throw new Error(`diagram ${id} still has HTML labels`);
    writeFileSync(`${outDir}${id}-${flavour}.svg`, out.svg + "\n");
    sizes[id] = { w: out.w, h: out.h };
  }
  console.log(`${id}  ${sizes[id].w}×${sizes[id].h}`);
}
await browser.close();

writeFileSync(
  tablePath,
  `// Generated by tools/diagrams/render.ts: the drawn size of each Mermaid block, by source hash.\n` +
    `export const DIAGRAMS: Record<string, { w: number; h: number }> = ${JSON.stringify(sizes, null, 2)};\n`,
);
console.log(`${sources.size} diagrams, ${sources.size * FLAVOURS.length} files`);
