/**
 * The Proof402 wordmark (assets/logo-wordmark.svg), inlined so the lettering follows the
 * theme: "proof" in the text colour, "402" in the accent. The tile keeps its own fixed
 * colours, as in the logo file. Shared by the console and the docs pages.
 */
export function Wordmark({ className = "h-7 w-auto" }: { className?: string }) {
  return (
    <svg viewBox="22 22 984 256" className={className} role="img" aria-label="Proof402">
      <g transform="translate(22 22) scale(0.5)">
        <rect width="512" height="512" rx="112" fill="#0a0a0c" />
        <path d="M 100 220 V 100 H 220 M 412 292 V 412 H 292" fill="none" stroke="#22d3ee" strokeWidth="36" />
        <path d="M 158 268 L 226 336 L 360 180" fill="none" stroke="#f4f4f5" strokeWidth="46" />
      </g>
      <text x="330" y="196" fontSize="150" fontWeight="700" letterSpacing="-3" className="fill-zinc-50" style={{ fontFamily: "inherit" }}>
        proof<tspan className="fill-cyan-400">402</tspan>
      </text>
    </svg>
  );
}
