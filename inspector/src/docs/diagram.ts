/**
 * Mermaid blocks in the docs are drawn ahead of time (tools/diagrams/render.ts) into
 * public/diagrams/<id>-<flavour>.svg: the site's CSP allows no inline styles and no
 * innerHTML, so Mermaid can't draw them in the browser. The id is a hash of the block's
 * source, so an edited block has no picture until it is rendered again, and the unit
 * tests catch that.
 */
export const FLAVOURS = ["mocha", "frappe", "latte"] as const;
export type Flavour = (typeof FLAVOURS)[number];

/** FNV-1a (32-bit) of the trimmed source, as 8 hex digits. */
export function diagramId(source: string): string {
  let h = 0x811c9dc5;
  for (const ch of new TextEncoder().encode(source.trim())) {
    h ^= ch;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const diagramSrc = (id: string, flavour: Flavour) => `/diagrams/${id}-${flavour}.svg`;
