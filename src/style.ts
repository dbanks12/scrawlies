// Style resolution: built-in palette classes, user `style` classes, then inline props.
import type { Doc, Props } from "./types.ts";
import { HAND_WIDTHS } from "./metrics.ts";

// Excalidraw's open-colors palette: [stroke, fill, zone background]
export const PALETTE: Record<string, [string, string, string]> = {
  blue: ["#1971c2", "#a5d8ff", "#e7f5ff"],
  green: ["#2f9e44", "#b2f2bb", "#ebfbee"],
  orange: ["#e8590c", "#ffd8a8", "#fff4e6"],
  purple: ["#6741d9", "#d0bfff", "#f3f0ff"],
  red: ["#e03131", "#ffc9c9", "#fff5f5"],
  yellow: ["#f08c00", "#ffec99", "#fff9db"],
  gray: ["#868e96", "#e9ecef", "#f8f9fa"],
  teal: ["#0c8599", "#96f2d7", "#e6fcf5"],
  pink: ["#c2255c", "#fcc2d7", "#fff0f6"],
  black: ["#1e1e1e", "#ced4da", "#f1f3f5"],
  white: ["#1e1e1e", "#ffffff", "#ffffff"],
};

export const INK = "#1e1e1e";
export const HIGHLIGHT = "#ffd43b";

export interface Style {
  fill: string; stroke: string; color: string; width: number; dash: "solid" | "dashed" | "dotted";
  fillstyle: string; rough: number; font: "hand" | "sans" | "mono"; fontsize: number; opacity: number;
  route: "straight" | "elbow" | "curve" | "avoid"; bend: number; labelat: number; sub?: string; align: "center" | "left"; w?: number; h?: number;
}

const FONT_STACK = {
  hand: "Virgil, 'Segoe Print', 'Comic Sans MS', cursive",
  sans: "Helvetica, Arial, Liberation Sans, sans-serif",
  mono: "ui-monospace, Menlo, Consolas, Liberation Mono, monospace",
};
export const fontStack = (f: Style["font"]) => FONT_STACK[f];

const COLOUR_RE = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,30}|(rgb|rgba|hsl|hsla)\([0-9.,%\s]+\))$/;
/** True for a value that is safe to put in an SVG paint attribute. */
export const isColour = (v: string) => COLOUR_RE.test(v);

/** Resolve a colour word: palette name (stroke or fill tone), hex, CSS name, rgb()/hsl().
 *  Anything else (which could break out of an attribute) becomes ink; lint reports it. */
export function colour(v: string, role: "stroke" | "fill" | "zone"): string {
  const p = PALETTE[v];
  if (p) return role === "stroke" ? p[0] : role === "fill" ? p[1] : p[2];
  return isColour(v) ? v : INK;
}

function applyProps(s: Style, props: Props, role: "node" | "zone" | "edge") {
  for (const [k, v] of Object.entries(props)) {
    switch (k) {
      case "fill": s.fill = v === "none" ? "none" : colour(v, role === "zone" ? "zone" : "fill"); break;
      case "stroke": s.stroke = colour(v, "stroke"); break;
      case "color": s.color = colour(v, "stroke"); break;
      case "width": s.width = Number(v) || s.width; break;
      case "dash": if (v === "solid" || v === "dashed" || v === "dotted") s.dash = v; break;
      case "fillstyle": s.fillstyle = v; break;
      case "rough": s.rough = Number(v); break;
      case "font": if (v === "hand" || v === "sans" || v === "mono") s.font = v; break;
      case "fontsize": s.fontsize = Number(v) || s.fontsize; break;
      case "opacity": s.opacity = Number(v); break;
      case "route": if (v === "straight" || v === "elbow" || v === "curve" || v === "avoid") s.route = v; break;
      case "bend": s.bend = Number(v); break;
      case "labelat": s.labelat = Number(v); break;
      case "sub": s.sub = v; break;
      case "w": s.w = Number(v) || undefined; break;
      case "h": s.h = Number(v) || undefined; break;
      case "align": if (v === "left" || v === "center") s.align = v; break;
    }
  }
}

function applyClass(doc: Doc, s: Style, cls: string, role: "node" | "zone" | "edge", seen: Set<string>) {
  if (seen.has(cls)) return;
  seen.add(cls);
  const p = PALETTE[cls];
  if (p) {
    if (role === "edge") { s.stroke = p[0]; s.color = p[0]; }
    else if (role === "zone") { s.stroke = p[0]; s.fill = p[2]; s.color = p[0]; }
    else { s.stroke = p[0]; s.fill = p[1]; }
  }
  const def = doc.styles[cls];
  if (def) {
    for (const c of def.classes) applyClass(doc, s, c, role, seen);
    applyProps(s, def.props, role);
  }
}

/** A copy of `base` with extra classes and props applied (used by animation `set`). */
export function restyle(doc: Doc, base: Style, shape: string, classes: string[], props: Props): Style {
  const role = shape === "edge" ? "edge" : shape === "zone" || shape === "sequence" || shape === "legend" ? "zone" : "node";
  const s = { ...base };
  const seen = new Set<string>();
  for (const c of classes) applyClass(doc, s, c, role, seen);
  applyProps(s, props, role);
  return s;
}

/** `base` holds defaults that rank above the header and below every style class or prop
 *  (used for table field ports: elbow routing and the key colour of the FROM field). */
export function resolveStyle(doc: Doc, shape: string, classes: string[], props: Props, op?: string, base?: Partial<Style>): Style {
  const h = doc.header;
  const role = shape === "edge" ? "edge" : shape === "zone" || shape === "sequence" || shape === "legend" ? "zone" : "node";
  const s: Style = {
    fill: role === "zone" ? "#f8f9fa" : role === "edge" ? "none" : "#ffffff",
    stroke: role === "zone" ? "#868e96" : INK, color: INK, width: role === "edge" ? 1.6 : 1.4,
    dash: "solid", fillstyle: h.look === "hand" && role === "node" ? "solid" : "solid",
    rough: h.look === "hand" ? 1 : 0, font: h.font, fontsize: role === "zone" ? 18 : role === "edge" ? 17 : 17, opacity: 1,
    route: h.routing === "avoid" ? "avoid" : "straight", bend: 0.25, labelat: 0.5, align: "center",
  };
  if (shape === "text") { s.fill = "none"; s.stroke = "none"; }
  if (shape === "note") { s.fill = "#fff9db"; s.stroke = "#f08c00"; }
  if (role === "zone") s.dash = "dashed";
  if (op) {
    if (op === "-->" || op === "<-->") s.dash = "dashed";  // `--` is a plain solid line
    if (op.startsWith("..")) s.dash = "dotted";
    if (op === "==>") s.width = 3.2;
  }
  if (base) Object.assign(s, base);
  // `default` style applies to every element of the matching role.
  const seen = new Set<string>();
  const roleDefault = role === "edge" ? "edges" : role === "zone" ? "zones" : "nodes";
  if (doc.styles[roleDefault]) applyClass(doc, s, roleDefault, role, seen);
  for (const c of classes) applyClass(doc, s, c, role, seen);
  applyProps(s, props, role);
  if (shape === "text" && !props.color && s.stroke !== "none" && s.stroke !== INK) s.color = s.stroke;
  return s;
}

/** Text width in px for a font and size. Hand widths come from Virgil's own metrics. */
/** Greedy word wrap to `maxW` px. "\n" always breaks. A word wider than maxW gets its own line. */
export function wrapText(text: string, font: Style["font"], size: number, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && textWidth(next, font, size) > maxW) { out.push(line); line = word; } else line = next;
    }
    out.push(line);
  }
  return out;
}

export function textWidth(text: string, font: Style["font"], size: number): number {
  let w = 0;
  for (const ch of text) {
    if (font === "hand") w += HAND_WIDTHS[ch] ?? 0.6;
    else if (font === "mono") w += 0.6;
    else w += /[il.,:;'|!]/.test(ch) ? 0.28 : /[mwMW]/.test(ch) ? 0.82 : /[A-Z]/.test(ch) ? 0.66 : 0.54;
  }
  return w * size;
}

export const lineHeight = (size: number) => Math.round(size * 1.25);

/** WCAG relative luminance contrast between two hex colours (returns undefined for non-hex). */
export function contrast(a: string, b: string): number | undefined {
  const lum = (hex: string) => {
    const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
    if (!m) return undefined;
    const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
    const [r, g, bb] = [0, 2, 4].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bb;
  };
  const la = lum(a), lb = lum(b);
  if (la === undefined || lb === undefined) return undefined;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
