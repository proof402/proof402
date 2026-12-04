// The docs pages are static HTML; this is their only script. It loads the shared styles
// and wires the theme picker (the inline script in the page head applies the saved theme
// before paint, exactly as on the console).
import "../index.css";

const GROUND: Record<string, string> = { mocha: "#1e1e2e", frappe: "#303446", latte: "#eff1f5" };
const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-theme-pick]")];

function show(theme: string) {
  for (const b of buttons) b.setAttribute("aria-checked", String(b.dataset.themePick === theme));
}

show(document.documentElement.dataset.theme || "mocha");
for (const b of buttons) {
  b.addEventListener("click", () => {
    const t = b.dataset.themePick!;
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", GROUND[t]);
    try {
      localStorage.setItem("proof402:theme", t);
    } catch {
      /* private mode: the choice lasts for this page */
    }
    show(t);
  });
}
