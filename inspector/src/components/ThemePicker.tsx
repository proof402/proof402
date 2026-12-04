import { useState } from "react";

/** Catppuccin flavours. The first visit follows the system setting (index.html sets it before paint). */
const FLAVOURS = [
  { id: "mocha", label: "Mocha", ground: "#1e1e2e", dot: "#89dceb" },
  { id: "frappe", label: "Frappé", ground: "#303446", dot: "#99d1db" },
  { id: "latte", label: "Latte", ground: "#eff1f5", dot: "#036e98" },
] as const;
type Flavour = (typeof FLAVOURS)[number]["id"];
const KEY = "proof402:theme";

function current(): Flavour {
  const t = document.documentElement.dataset.theme;
  return t === "frappe" || t === "latte" ? t : "mocha";
}

export function ThemePicker({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Flavour>(current);
  const pick = (t: Flavour) => {
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", FLAVOURS.find((f) => f.id === t)!.ground);
    try {
      localStorage.setItem(KEY, t);
    } catch {
      /* private mode: the choice lasts for this visit */
    }
    setTheme(t);
  };
  return (
    <div role="radiogroup" aria-label="Colour theme" className={`inline-flex rounded-lg bg-zinc-900 p-0.5 ring-1 ring-zinc-800 ${className}`}>
      {FLAVOURS.map((f) => (
        <button
          key={f.id}
          role="radio"
          aria-checked={theme === f.id}
          onClick={() => pick(f.id)}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors ${
            theme === f.id ? "bg-zinc-800 text-zinc-50" : "text-zinc-500 hover:text-zinc-200"
          }`}
        >
          <span className="relative h-3 w-3 rounded-full ring-1 ring-zinc-700" style={{ background: f.ground }} aria-hidden>
            <span className="absolute inset-[3px] rounded-full" style={{ background: f.dot }} />
          </span>
          {f.label}
        </button>
      ))}
    </div>
  );
}
