// Control icons, drawn for Scrawl on a 24×24 grid (plain geometric glyphs). Used by the HTML
// player (src/player.ts) and the self-contained player SVG (render.ts → playerControls).
export interface Icon { d: string; stroke?: boolean }

export const ICONS: Record<"prev" | "play" | "pause" | "next" | "final" | "full" | "exitFull", Icon> = {
  prev: { d: "M6 5h2.5v14H6z M19 5v14L9.5 12z" },                       // bar + triangle pointing left
  play: { d: "M8 5v14l11-7z" },
  pause: { d: "M7 5h3.5v14H7z M13.5 5H17v14h-3.5z" },
  next: { d: "M15.5 5H18v14h-2.5z M5 5v14l9.5-7z" },                     // triangle pointing right + bar
  final: { d: "M3.5 6v12l7-6z M10.5 6v12l7-6z M18 6h2.5v12H18z" },       // fast-forward to the end
  full: { d: "M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5", stroke: true }, // four outward corners
  exitFull: { d: "M9 4v5H4 M20 9h-5V4 M15 20v-5h5 M4 15h5v5", stroke: true },
};

/** An inline <svg> for HTML buttons (inherits the button's text colour). */
export function iconSvg(name: keyof typeof ICONS, size = 18, attrs = ""): string {
  const ic = ICONS[name];
  const paint = ic.stroke ? `fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"` : `fill="currentColor"`;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false"${attrs}><path d="${ic.d}" ${paint}/></svg>`;
}

/** A <path> placed at (x, y) and scaled to `size`, for drawing inside another SVG. */
export function iconPath(name: keyof typeof ICONS, x: number, y: number, size: number, colour: string, attrs = ""): string {
  const ic = ICONS[name], k = size / 24;
  const paint = ic.stroke ? `fill="none" stroke="${colour}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"` : `fill="${colour}"`;
  return `<path d="${ic.d}" transform="translate(${x} ${y}) scale(${+k.toFixed(4)})" ${paint}${attrs}/>`;
}

export const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
