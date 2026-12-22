// SVG renderer. roughjs draws every shape with a seed derived from the element id, so an
// element keeps its exact wobble when other elements change.
import rough from "roughjs";
import type { Options } from "roughjs/bin/core.js";
import type { RoughGenerator } from "roughjs/bin/generator.js";
import type { Layout, LEdge, LNode, P } from "./layout.ts";
import { PAD, TAG_TEXT, ZONE_CAPTION, moreText, queueMetrics, tableMetrics, zoneTitleH } from "./layout.ts";
import { EASE_SPLINE, smil, timeline, tokenAt, valueAt, type Timeline } from "./anim.ts";
import { colour, fontStack, HIGHLIGHT, INK, lineHeight, restyle, textWidth, type Style } from "./style.ts";
import { iconPath, RATES } from "./icons.ts";
import { edgeLabel } from "./parse.ts";
import type { AssetResult, Doc, ResolveAsset } from "./types.ts";

export interface RenderOptions {
  mode?: "static" | "animated" | "frame";
  time?: number;            // seconds, for mode "frame"
  fontCss?: string;         // extra CSS, e.g. an @font-face rule with an embedded font
  background?: string;
  /** Prefix for the SVG's internal ids (title, desc). compile() derives one from the source,
   *  so several diagrams on one page never share ids. */
  idPrefix?: string;
  /** Self-contained interactive SVG (animated mode only): a control bar and a small script
   *  give Play/Pause, Prev/Next, Final and scrubbing when the file is opened as a document.
   *  Shown as an image (<img>, GitHub), the script cannot run: the file just autoplays and
   *  the controls stay hidden, adding no space. */
  player?: boolean;
  /** Maps an image's relative `src` to an href. Without one, the href is the src itself, which a
   *  browser resolves against the page. Node and the CLI embed files as data: URIs. */
  resolveAsset?: ResolveAsset;
  /** Resolved assets by src. compile() fills this in, so each src resolves once per compile. */
  assets?: Map<string, AssetResult>;
}

export const CROSS_ORIGIN = "cross-origin image refused";

/** Browser resolver: each src is a URL relative to `base` (the diagram's own URL). Browsers fetch
 *  only same-origin images: the resolved URL's origin must equal the base's origin and the page's
 *  origin (`origin`, default `location.origin` where there is one). Any other image is refused,
 *  never fetched: it draws as a placeholder, and watchAssets reports it. A failed load also shows
 *  the placeholder. */
export function urlAssetResolver(base: string, origin: string | undefined = pageOrigin()): ResolveAsset {
  const baseOrigin = new URL(base).origin;
  return (src) => {
    const url = new URL(src, base);
    if (url.origin !== baseOrigin || (origin !== undefined && url.origin !== origin)) return refuse(src, url.href, url.origin, origin);
    return { href: url.href };
  };
}

const pageOrigin = () => (typeof location !== "undefined" ? location.origin : undefined);
function refuse(src: string, href: string, from: string, origin: string | undefined): AssetResult {
  const page = origin === undefined ? "" : ` on a page at ${origin}`;
  return { refused: { href, reason: CROSS_ORIGIN }, diags: [{ severity: "error", code: "image-src", message: `image "${src}": ${CROSS_ORIGIN}: ${from}${page}; browsers load only images from the page's own origin` }] };
}

/** Wraps any resolver for browser use: a data: URI or a relative href passes; an absolute href
 *  passes only when its origin is the page's (`origin`, default `location.origin`). Without a
 *  known page origin (a build step), every absolute href is refused. */
export function sameOriginOnly(resolve: ResolveAsset, origin: string | undefined = pageOrigin()): ResolveAsset {
  return (src) => {
    const r = resolve(src);
    if (!r.href || r.href.startsWith("data:")) return r;
    if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(r.href) && !r.href.startsWith("//")) return r;
    let from = "an unknown origin";
    try { from = new URL(r.href).origin; } catch { /* keep the fallback */ }
    return origin !== undefined && from === origin ? r : refuse(src, r.href, from, origin);
  };
}

/** Resolve each distinct image src once. Without a resolver, the href is the src. */
export function resolveAssets(doc: Doc, resolve?: ResolveAsset): Map<string, AssetResult> {
  const out = new Map<string, AssetResult>();
  for (const n of doc.nodes.values()) {
    const src = n.props.src;
    if (n.shape !== "image" || src === undefined || out.has(src)) continue;
    if (doc.diags.some((d) => d.code === "image-src" && d.ids?.includes(n.id))) { out.set(src, {}); continue; }
    let r: AssetResult;
    try { r = resolve ? resolve(src) : { href: src }; }
    catch (e) { r = { diags: [{ severity: "error", code: "image-missing", message: `cannot load "${src}": ${e instanceof Error ? e.message : String(e)}` }] }; }
    out.set(src, r);
  }
  return out;
}

// roughjs ships CJS typings; reach the generator through a narrow cast
const gen: RoughGenerator = (rough as unknown as { generator(): RoughGenerator }).generator();
const CAPTION_H = 46;

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 2147483646 + 1;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f1 = (n: number) => +n.toFixed(1);
export const svgId = (id: string) => id.replace(/->/g, "--").replace(/[^A-Za-z0-9_-]/g, "_");

function roughOpts(lay: Layout, key: string, s: Style, extra: Options = {}): Options {
  const clean = s.rough <= 0;
  return {
    seed: hash(`${lay.doc.header.seed}:${key}`), roughness: Math.max(0, s.rough), bowing: clean ? 0 : 1,
    stroke: s.stroke === "none" ? "transparent" : s.stroke, strokeWidth: s.width,
    fill: s.fill === "none" ? undefined : s.fill, fillStyle: s.fillstyle, hachureGap: 7, fillWeight: 1.2,
    disableMultiStroke: clean, disableMultiStrokeFill: clean, preserveVertices: clean, fixedDecimalPlaceDigits: 1, ...extra,
  };
}

function dashAttr(s: Style): string {
  if (s.dash === "dashed") return ` stroke-dasharray="${f1(6 + s.width * 2)} ${f1(5 + s.width * 2)}"`;
  if (s.dash === "dotted") return ` stroke-dasharray="1.5 ${f1(4 + s.width * 1.5)}" stroke-linecap="round"`;
  return "";
}

function sets(d: ReturnType<typeof gen.rectangle>, s: Style, dashed = true): string {
  const o = d.options;
  return d.sets.map((set) => {
    const path = gen.opsToPath(set, 1);
    if (set.type === "fillPath") return `<path d="${path}" fill="${esc(String(o.fill))}" stroke="none"/>`;
    if (set.type === "fillSketch") return `<path d="${path}" fill="none" stroke="${esc(String(o.fill))}" stroke-width="${+o.fillWeight}"/>`;
    if (o.stroke === "transparent") return "";
    return `<path d="${path}" fill="none" stroke="${esc(o.stroke)}" stroke-width="${+o.strokeWidth}"${dashed ? dashAttr(s) : ""} stroke-linejoin="round"/>`;
  }).join("");
}

function text(lines: string[], cx: number, cy: number, s: Style, size = s.fontsize, colourOverride?: string, anchor: "middle" | "start" = "middle"): string {
  const lh = lineHeight(size), top = cy - (lines.length * lh) / 2;
  const tsp = lines.map((l, i) => `<tspan x="${f1(cx)}" y="${f1(top + lh * i + lh / 2 + size * 0.34)}">${esc(l)}</tspan>`).join("");
  return `<text font-family="${esc(fontStack(s.font))}" font-size="${+size}" fill="${esc(colourOverride ?? s.color)}" text-anchor="${anchor}">${tsp}</text>`;
}

function nodeLabel(n: LNode, cy?: number): string {
  const { box, style: s } = n;
  const sub = s.sub ? s.sub.split("\n") : [];
  const subSize = Math.round(s.fontsize * 0.8);
  const h = n.lines.length * lineHeight(s.fontsize) + sub.length * lineHeight(subSize);
  const c = cy ?? box.y + box.h / 2;
  const top = c - h / 2;
  const left = s.align === "left";
  const x = left ? box.x + 14 : box.x + box.w / 2;
  const main = n.lines.length && n.lines.join("") ? text(n.lines, x, top + (n.lines.length * lineHeight(s.fontsize)) / 2, s, s.fontsize, undefined, left ? "start" : "middle") : "";
  const subT = sub.length ? text(sub, x, top + n.lines.length * lineHeight(s.fontsize) + (sub.length * lineHeight(subSize)) / 2, s, subSize, "#495057", left ? "start" : "middle") : "";
  return main + subT;
}

function drawNode(lay: Layout, n: LNode): string {
  const { box: b, style: s, decl } = n;
  const o = roughOpts(lay, n.id, s);
  switch (decl.shape) {
    case "text": return nodeLabel(n);
    case "ellipse": case "circle": return sets(gen.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w, b.h, o), s) + nodeLabel(n);
    case "diamond": return sets(gen.polygon([[b.x + b.w / 2, b.y], [b.x + b.w, b.y + b.h / 2], [b.x + b.w / 2, b.y + b.h], [b.x, b.y + b.h / 2]], o), s) + nodeLabel(n);
    case "round": case "pill": {
      const r = decl.shape === "pill" ? b.h / 2 : Math.min(14, b.h / 4);
      const d = `M${b.x + r} ${b.y} L${b.x + b.w - r} ${b.y} Q${b.x + b.w} ${b.y} ${b.x + b.w} ${b.y + r} L${b.x + b.w} ${b.y + b.h - r} Q${b.x + b.w} ${b.y + b.h} ${b.x + b.w - r} ${b.y + b.h} L${b.x + r} ${b.y + b.h} Q${b.x} ${b.y + b.h} ${b.x} ${b.y + b.h - r} L${b.x} ${b.y + r} Q${b.x} ${b.y} ${b.x + r} ${b.y} Z`;
      return sets(gen.path(d, o), s) + nodeLabel(n);
    }
    case "cylinder": {
      const ry = Math.min(12, b.h / 6);
      const body = `M${b.x} ${b.y + ry} L${b.x} ${b.y + b.h - ry} A${b.w / 2} ${ry} 0 0 0 ${b.x + b.w} ${b.y + b.h - ry} L${b.x + b.w} ${b.y + ry}`;
      return sets(gen.path(body + " Z", o), s) + sets(gen.ellipse(b.x + b.w / 2, b.y + ry, b.w, ry * 2, roughOpts(lay, n.id + ":top", s)), s) + nodeLabel(n, b.y + (b.h + ry) / 2);
    }
    case "note": {
      const f = 14;
      return sets(gen.polygon([[b.x, b.y], [b.x + b.w - f, b.y], [b.x + b.w, b.y + f], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]], o), s)
        + sets(gen.linearPath([[b.x + b.w - f, b.y], [b.x + b.w - f, b.y + f], [b.x + b.w, b.y + f]], { ...o, fill: undefined }), s) + nodeLabel(n);
    }
    case "actor": {
      const cx = b.x + b.w / 2, y = b.y;
      const lo = { ...o, fill: undefined };
      return sets(gen.circle(cx, y + 12, 22, { ...o, fill: s.fill === "#ffffff" ? undefined : s.fill }), s)
        + sets(gen.linearPath([[cx, y + 23], [cx, y + 46]], lo), s) + sets(gen.linearPath([[cx - 16, y + 32], [cx + 16, y + 32]], lo), s)
        + sets(gen.linearPath([[cx - 13, y + 64], [cx, y + 46], [cx + 13, y + 64]], lo), s)
        + nodeLabel(n, y + 70 + (b.h - 70) / 2);
    }
    case "table": return drawTable(lay, n);
    case "queue": return drawQueue(lay, n);
    default: return sets(gen.rectangle(b.x, b.y, b.w, b.h, o), s) + nodeLabel(n);
  }
}

const MUTED = "#868e96";
/** An ER entity: header, divider, then caption rows, field rows and a "+N more" row, in monospace. */
function drawTable(lay: Layout, n: LNode): string {
  const { box: b, style: s, decl } = n;
  const m = tableMetrics(decl, s), mono = { ...s, font: "mono" as const };
  let out = sets(gen.rectangle(b.x, b.y, b.w, b.h, roughOpts(lay, n.id, s)), s);
  out += sets(gen.line(b.x, b.y + m.headH, b.x + b.w, b.y + m.headH, roughOpts(lay, n.id + ":div", s, { roughness: Math.min(s.rough, 0.5) })), s, false);
  out += text([decl.label ?? decl.id], b.x + 10, b.y + m.headH / 2, mono, m.headSize, s.color, "start").replace("<text ", '<text font-weight="700" ');
  let y = b.y + m.headH + m.rowH / 2;
  for (const line of m.caption) { out += text([line], b.x + 10, y, mono, m.tagSize, MUTED, "start"); y += m.rowH; }
  for (const f of decl.fields ?? []) {
    const x = b.x + 10;
    if (f.key === "open") out += `<circle cx="${f1(x + 4)}" cy="${f1(y)}" r="3.6" fill="none" stroke="${MUTED}" stroke-width="1.2"/>`;
    else if (f.key) out += `<circle cx="${f1(x + 4)}" cy="${f1(y)}" r="4" fill="${esc(colour(f.key, "stroke"))}"/>`;
    out += text([f.name], x + 14, y, mono, m.rowSize, s.color, "start");
    let tx = x + 14 + textWidth(f.name, "mono", m.rowSize) + 6;
    if (f.tags.length) { const t = f.tags.map((g) => TAG_TEXT[g]).join(" "); out += text([t], tx, y, mono, m.tagSize, MUTED, "start"); tx += textWidth(t, "mono", m.tagSize) + 12; }
    else tx += 6;
    if (f.note) out += text([f.note], tx, y, mono, m.tagSize, MUTED, "start");
    y += m.rowH;
  }
  if (decl.more) out += text([moreText(decl)!], b.x + 10, y, mono, m.tagSize, MUTED, "start");
  return out;
}

/** A vertical FIFO: a title band, then stacked slots; a "more" slot is faint and shows "…". */
function drawQueue(lay: Layout, n: LNode): string {
  const { box: b, style: s, decl } = n;
  const m = queueMetrics(decl, s), mono = { ...s, font: "mono" as const };
  let out = sets(gen.rectangle(b.x, b.y, b.w, b.h, roughOpts(lay, n.id, s)), s);
  out += text([decl.label ?? decl.id], b.x + b.w / 2, b.y + m.headH / 2, s, m.headSize, s.color);
  const fit = Math.max(0, Math.floor((b.h - m.headH - 8) / m.slotH));
  m.slots.slice(0, fit).forEach((slot, i) => {
    const y = b.y + m.headH + i * m.slotH, st = slot.more ? { ...s, dash: "dashed" as const } : s;
    out += `<g${slot.more ? ' opacity="0.55"' : ""}>` + sets(gen.rectangle(b.x + 8, y + 2, b.w - 16, m.slotH - 6, roughOpts(lay, `${n.id}:slot${i}`, st, { roughness: Math.min(s.rough, 0.7), fill: undefined })), st);
    const t = slot.more ? "…" : slot.label;
    if (t) out += text([t], b.x + b.w / 2, y + 2 + (m.slotH - 6) / 2, slot.more ? s : mono, m.slotSize, slot.more ? MUTED : s.color);
    out += "</g>";
  });
  return out;
}

function drawContainer(lay: Layout, n: LNode): string {
  const { box: b, style: s, decl } = n;
  let out = "";
  if (decl.shape !== "sequence" || decl.label) out += sets(gen.rectangle(b.x, b.y, b.w, b.h, roughOpts(lay, n.id, s, { roughness: Math.min(s.rough, 0.6) })), s);
  if (decl.label) out += text([decl.label], b.x + 14, b.y + 6 + lineHeight(18) / 2 + 2, s, s.fontsize, s.color, "start");
  if (n.caption?.length) out += text(n.caption, b.x + 14, b.y + 8 + zoneTitleH(decl) + (n.caption.length * lineHeight(ZONE_CAPTION)) / 2, s, ZONE_CAPTION, MUTED, "start");
  if (decl.shape === "legend") {
    let y = b.y + (decl.label ? 34 : 14) + 14;
    decl.items!.forEach((it, i) => {
      const st = lay.legendStyles.get(`${n.id}:${i}`)!;
      if (it.kind === "edge") {
        out += sets(gen.line(b.x + PAD, y, b.x + PAD + 36, y, roughOpts(lay, `${n.id}:${i}`, st)), st);
        if (it.op.endsWith(">")) out += arrowHead(lay, `${n.id}:${i}h`, [b.x + PAD, y], [b.x + PAD + 36, y], st);
      } else out += sets(gen.rectangle(b.x + PAD + 4, y - 9, 28, 18, roughOpts(lay, `${n.id}:${i}`, st)), st);
      out += text([it.label], b.x + PAD + 48, y, { ...s, color: INK }, 15, INK, "start");
      y += 28;
    });
  }
  if (decl.shape === "sequence") {
    for (const c of decl.children) {
      const p = lay.nodes.get(c)!;
      if (p.decl.over) continue; // notes have no lifeline
      const x = p.box.x + p.box.w / 2;
      out += `<path d="M${f1(x)} ${f1(p.box.y + p.box.h)} L${f1(x)} ${f1(b.y + b.h - PAD)}" stroke="#868e96" stroke-width="1.2" stroke-dasharray="5 6" fill="none"/>`;
    }
  }
  return out;
}

function arrowHead(lay: Layout, key: string, from: P, tip: P, s: Style): string {
  const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const L = 11 + s.width * 2, spread = 0.45;
  const p1: P = [tip[0] - L * Math.cos(a - spread), tip[1] - L * Math.sin(a - spread)];
  const p2: P = [tip[0] - L * Math.cos(a + spread), tip[1] - L * Math.sin(a + spread)];
  return sets(gen.linearPath([p1, tip, p2], roughOpts(lay, key, s, { fill: undefined })), { ...s, dash: "solid" });
}

function backPoint(pts: P[], end: boolean): [P, P] {
  // direction for the arrow head: a point ~14px back along the path
  const seq = end ? pts : [...pts].reverse();
  const tip = seq[seq.length - 1];
  for (let i = seq.length - 2; i >= 0; i--) if (Math.hypot(seq[i][0] - tip[0], seq[i][1] - tip[1]) >= 14 || i === 0) return [seq[i], tip];
  return [seq[0], tip];
}

function drawEdge(lay: Layout, e: LEdge): string {
  if (e.pts.length < 2) return "";
  const s = e.style, o = roughOpts(lay, e.id, s, { fill: undefined });
  const body = e.style.route === "curve" && e.pts.length > 3 && !e.decl.via ? gen.curve(e.pts, o) : e.pts.length === 2 ? gen.line(e.pts[0][0], e.pts[0][1], e.pts[1][0], e.pts[1][1], o) : gen.linearPath(e.pts, o);
  let out = sets(body, s);
  if (e.headEnd) { const [a, b] = backPoint(e.pts, true); out += arrowHead(lay, e.id + ":h1", a, b, s); }
  if (e.headStart) { const [a, b] = backPoint(e.pts, false); out += arrowHead(lay, e.id + ":h0", a, b, s); }
  return out;
}

function drawLabel(e: LEdge, bg: string): string {
  if (!e.label) return "";
  const l = e.label, s = e.style;
  return `<rect x="${f1(l.x)}" y="${f1(l.y)}" width="${f1(l.w)}" height="${f1(l.h)}" rx="4" fill="${bg}" opacity="0.92"/>` + text(l.lines, l.x + l.w / 2, l.y + l.h / 2, s, s.fontsize - 2);
}

function halo(lay: Layout, id: string, hue: string = HIGHLIGHT): string {
  const n = lay.nodes.get(id);
  const hs = { stroke: hue, width: 7, rough: lay.doc.header.look === "hand" ? 1.2 : 0, dash: "solid", fill: "none", fillstyle: "solid" } as Style;
  if (n) {
    const b = n.box, g = 7;
    const o = roughOpts(lay, id + ":halo", hs, { fill: undefined });
    const shape = ["ellipse", "circle"].includes(n.decl.shape) ? gen.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w + 2 * g, b.h + 2 * g, o) : gen.rectangle(b.x - g, b.y - g, b.w + 2 * g, b.h + 2 * g, o);
    return sets(shape, hs);
  }
  const e = lay.edges.find((x) => x.id === id);
  if (!e || e.pts.length < 2) return "";
  return `<path d="M${e.pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join(" L")}" fill="none" stroke="${esc(hue)}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round" opacity="0.75"/>`;
}

const FIT_PAR: Record<string, string> = { contain: "xMidYMid meet", cover: "xMidYMid slice", fill: "none" };

/** A crossed box with the alt text: drawn where an image has no href, or (hidden) behind a
 *  browser-loaded image, so a page can reveal it when the load fails. */
function imagePlaceholder(lay: Layout, n: LNode): string {
  const b = n.box;
  const s = { ...n.style, stroke: "#adb5bd", fill: "#f8f9fa", width: 1.2, dash: "dashed", fillstyle: "solid" } as Style;
  const o = roughOpts(lay, n.id + ":ph", s);
  const cross = sets(gen.linearPath([[b.x, b.y], [b.x + b.w, b.y + b.h]], { ...o, fill: undefined }), { ...s, dash: "solid" })
    + sets(gen.linearPath([[b.x + b.w, b.y], [b.x, b.y + b.h]], { ...o, fill: undefined }), { ...s, dash: "solid" });
  return sets(gen.rectangle(b.x, b.y, b.w, b.h, o), s) + cross + nodeLabel({ ...n, style: { ...n.style, color: "#495057" } });
}

/** Plain-language description of every node and connection, for <desc> and screen readers. */
export function describe(lay: Layout): string {
  const name = (id: string) => { const n = lay.doc.nodes.get(id); return (n?.label ?? id).replace(/\n/g, " "); };
  const parts: string[] = [];
  const zones = [...lay.nodes.values()].filter((n) => n.decl.children.length && n.decl.shape !== "legend");
  for (const z of zones) parts.push(`${name(z.id)} contains ${z.decl.children.map(name).join(", ")}.`);
  const rel = lay.edges.map((e) => `${name(e.decl.from)} ${e.decl.op.startsWith("<") ? "<->" : "->"} ${name(e.decl.to)}${edgeLabel(e.decl) ? ` (${edgeLabel(e.decl)!.replace(/\n/g, " ")})` : ""}`);
  if (rel.length) parts.push(`Connections: ${rel.join("; ")}.`);
  const imgs = [...lay.nodes.values()].filter((n) => n.decl.shape === "image").map((n) => name(n.id));
  if (imgs.length) parts.push(`Images: ${imgs.join("; ")}.`);
  if (lay.doc.steps.length) parts.push(`Animation in ${lay.doc.steps.length} steps: ${lay.doc.steps.map((s, i) => `${i + 1}. ${s.name}`).join("; ")}.`);
  return [lay.doc.header.desc, ...parts].filter(Boolean).join(" ");
}

export function render(lay: Layout, opts: RenderOptions = {}): string {
  const doc = lay.doc, mode = opts.mode ?? (doc.steps.length ? "animated" : "static");
  // The timeline also drives the static view: static = the state after the last step.
  const tl = timeline(doc, lay);
  const bg = opts.background ?? "#ffffff";
  // An animated diagram reserves its caption band in every mode, so the playing, stepping and
  // final views (and the static SVG/PNG) all have the same size and can swap without a jump.
  const W = lay.width, H = lay.height + (tl ? CAPTION_H : 0), X0 = lay.x0, Y0 = lay.y0;
  const T = tl?.total ?? 0, DUR = `${+T.toFixed(3)}s`;
  const pre = (opts.idPrefix ?? "scrawl").replace(/[^A-Za-z0-9_-]/g, "_");
  const player = !!opts.player && !!tl && mode === "animated";
  const assets = opts.assets ?? resolveAssets(doc, opts.resolveAsset);
  // One <image> def per (href, width, height, fit), named in order of first use. Every view and
  // copy of an image is a <use>, so the bytes appear once per file.
  const defs = new Map<string, { id: string; svg: string }>();
  const drawImage = (n: LNode): string => {
    const href = assets.get(n.decl.props.src ?? "")?.href;
    if (!href) {
      // A refused image is marked, so the page can report it (watchAssets) without fetching it.
      const r = assets.get(n.decl.props.src ?? "")?.refused;
      return r ? `<g data-scrawl-refused="${esc(n.decl.props.src!)}" data-href="${esc(r.href)}" data-reason="${esc(r.reason)}">${imagePlaceholder(lay, n)}</g>` : imagePlaceholder(lay, n);
    }
    const b = n.box, fit = n.decl.props.fit ?? "contain";
    const key = JSON.stringify([href, b.w, b.h, fit]);
    let d = defs.get(key);
    if (!d) {
      const id = `${pre}-img-${defs.size + 1}`;
      d = { id, svg: `<image id="${id}" width="${f1(b.w)}" height="${f1(b.h)}" preserveAspectRatio="${FIT_PAR[fit] ?? FIT_PAR.contain}" href="${esc(href)}"${href.startsWith("data:") ? "" : ` data-src="${esc(n.decl.props.src!)}"`}/>` };
      defs.set(key, d);
    }
    const ph = href.startsWith("data:") ? "" : `<g data-scrawl-placeholder="${d.id}" display="none">${imagePlaceholder(lay, n)}</g>`;
    return `${ph}<use href="#${d.id}" x="${f1(b.x)}" y="${f1(b.y)}"/>`;
  };

  /** The diagram's elements as they look in one mode. */
  const body = (mode: "static" | "animated" | "frame"): string[] => {
    const moving = !!tl && mode !== "static";
    const anim = (track: number[] | undefined, discrete: boolean): { attr: string; inner: string } | undefined => {
      if (!tl || !track) return { attr: "", inner: "" };
      if (mode === "frame") {
        const v = valueAt(tl, track, opts.time ?? 0, discrete);
        if (v <= 0.001) return undefined; // invisible in this frame: skip it (GIF frames get cheaper)
        return { attr: v >= 0.999 ? "" : ` opacity="${+v.toFixed(3)}"`, inner: "" };
      }
      // Never visible at any moment: leave it out (an image then adds no def). A discrete track
      // never shows state 0, because step 1 starts at time 0; a fading track shows it while
      // step 1 fades in.
      if ((discrete ? track.slice(1) : track).every((v) => v <= 0)) return undefined;
      const final = track[track.length - 1];
      const attr = final >= 0.999 ? "" : ` opacity="${+final.toFixed(3)}"`;
      const sm = smil(tl, track, discrete);
      return { attr, inner: sm ? `<animate attributeName="opacity" dur="${DUR}" repeatCount="indefinite" calcMode="${discrete ? "discrete" : "linear"}" values="${sm.values}" keyTimes="${sm.keyTimes}"/>` : "" };
    };
    // final view: visibility and restyle after the last step, without per-step focus dimming
    const finalOf = (id: string, track?: number[]) => {
      if (!tl || !track) return 1;
      const vis = tl.final.get(id) ?? 1, last = track[track.length - 1];
      return last > 0 ? vis : 0;
    };
    // `inner` may be lazy, so an element that this view never shows is never drawn (and an
    // image that is never shown adds no <image> def to the file).
    const group = (id: string, cls: string, lazy: string | (() => string), track?: number[]) => {
      let a: { attr: string; inner: string } | undefined;
      if (mode === "static") {
        const v = finalOf(id, track);
        if (v <= 0) return "";
        a = { attr: v >= 0.999 ? "" : ` opacity="${+v.toFixed(3)}"`, inner: "" };
      } else a = anim(track, !!tl?.discrete.has(id) && cls === "node");
      if (!a) return "";
      const inner = typeof lazy === "string" ? lazy : lazy();
      if (!inner) return "";
      return `<g class="${cls}" data-id="${esc(id)}"${a.attr}>${a.inner}${inner}</g>`;
    };
    // Each element is drawn once per style variant (`set`); the variant's track gates which shows.
    const element = (id: string, cls: string, shape: string, draw: (st?: Style) => string, base: Style): string[] => {
      const op = tl?.opacity.get(id);
      const vars = tl?.variants.get(id), at = tl?.variantAt.get(id);
      if (!vars || !at || !op) return [group(id, cls, () => draw(), op)];
      const out = [group(id, cls, () => draw(), op.map((o, k) => (at[k] === 0 ? o : 0)))];
      vars.forEach((v, i) => out.push(group(id, cls, () => draw(restyle(doc, base, shape, v.classes, v.props)), op.map((o, k) => (at[k] === i + 1 ? o : 0)))));
      return out;
    };
    const out: string[] = [];
    const nodesByDepth = [...lay.nodes.values()].sort((a, b) => a.depth - b.depth);
    for (const n of nodesByDepth) if (["zone", "sequence"].includes(n.decl.shape)) out.push(...element(n.id, "zone", n.decl.shape, (st) => drawContainer(lay, st ? { ...n, style: st } : n), n.style));
    if (tl && moving) for (const f of tl.flashes) out.push(group(f.id, "halo", halo(lay, f.id, f.colour), f.track));
    for (const e of lay.edges) out.push(...element(e.id, "edge", "edge", (st) => drawEdge(lay, st ? { ...e, style: st } : e), e.style));
    for (const n of nodesByDepth) if (!["zone", "sequence", "legend"].includes(n.decl.shape)) out.push(...element(n.id, "node", n.decl.shape, (st) => (n.decl.shape === "image" ? drawImage(n) : drawNode(lay, st ? { ...n, style: st } : n)), n.style));
    for (const e of lay.edges) out.push(...element(e.id, "label", "edge", (st) => drawLabel(st ? { ...e, style: st } : e, bg), e.style));
    for (const n of nodesByDepth) if (n.decl.shape === "legend") out.push(group(n.id, "legend", drawContainer(lay, n), tl?.opacity.get(n.id)));
    if (tl && moving) out.push(drawTimelineExtras(tl, lay, mode, opts.time ?? 0, W, DUR));
    return out.filter(Boolean);
  };

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${X0} ${Y0} ${W} ${H}" role="img" aria-labelledby="${pre}-title ${pre}-desc"${player ? ` data-scrawl-player="1"` : ""}>`);
  out.push(`<title id="${pre}-title">${esc(doc.header.title ?? "Diagram")}</title><desc id="${pre}-desc">${esc(describe(lay))}</desc>`);
  if (opts.fontCss) out.push(`<style>${opts.fontCss}</style>`);
  out.push(`<rect x="${X0}" y="${Y0}" width="${W}" height="${H}" fill="${esc(colour(bg, "fill"))}"/>`);
  if (doc.header.title) out.push(text([doc.header.title], X0 + 30, Y0 + 30 + lineHeight(26) / 2, { font: doc.header.font, color: INK } as Style, 26, INK, "start"));
  const views = player ? [body("animated"), body("static")] : [body(mode)];
  if (defs.size) out.push(`<defs>${[...defs.values()].map((d) => d.svg).join("")}</defs>`);
  if (player) {
    out.push(`<g data-view="animated">`, ...views[0], `</g>`);
    out.push(`<g data-view="final" display="none">`, ...views[1], `</g>`);
    out.push(playerControls(tl!, doc.steps.map((st) => st.name), { X0, Y0, W, H, bg, font: doc.header.font, pre }));
  } else out.push(...views[0]);
  out.push(`</svg>`);
  return out.filter(Boolean).join("\n");
}

function drawTimelineExtras(tl: Timeline, lay: Layout, mode: RenderOptions["mode"], t: number, W: number, DUR: string): string {
  const T = tl.total, out: string[] = [];
  const font = lay.doc.header.font;
  const X0 = lay.x0, bottom = lay.y0 + lay.height, y = bottom + 18;
  // caption band
  out.push(`<path d="M${X0 + 30} ${bottom + 2} L${X0 + W - 30} ${bottom + 2}" stroke="#dee2e6" stroke-width="1"/>`);
  // captions switch at step boundaries (no crossfade, so two never overlap)
  tl.captions.forEach((c, i) => {
    const body = text([`${i + 1}/${tl.captions.length}  ${c}`], X0 + W / 2, y, { font, color: INK } as Style, 17, "#343a40");
    const a = tl.starts[i], b = i + 1 < tl.starts.length ? tl.starts[i + 1] : T;
    if (mode === "frame") { if (t >= a && t < b) out.push(`<g>${body}</g>`); return; }
    const vals = i === 0 ? "1;0" : "0;1;0", kts = i === 0 ? `0;${(b / T).toFixed(4)}` : `0;${(a / T).toFixed(4)};${(b / T).toFixed(4)}`;
    out.push(`<g opacity="0"><animate attributeName="opacity" dur="${DUR}" repeatCount="indefinite" calcMode="discrete" values="${vals}" keyTimes="${kts}"/>${body}</g>`);
  });
  // tokens travelling along edges
  for (const tok of tl.tokens) {
    const fill = esc(colour(tok.colour, "stroke"));
    if (mode === "frame") {
      const p = tokenAt(tok, t);
      if (p) out.push(`<circle cx="${f1(p[0])}" cy="${f1(p[1])}" r="8" fill="${fill}" stroke="#fff" stroke-width="2.5"/>`);
      continue;
    }
    const a = tok.start / T, b = tok.end / T, e = 0.004;
    const path = "M" + tok.pts.map((p) => `${f1(p[0])} ${f1(p[1])}`).join(" L");
    out.push(`<g opacity="0"><animate attributeName="opacity" dur="${DUR}" repeatCount="indefinite" calcMode="discrete" values="0;1;0" keyTimes="0;${(a - e).toFixed(4)};${(b + e).toFixed(4)}"/>`
      + `<circle r="8" fill="${fill}" stroke="#fff" stroke-width="2.5"><animateMotion dur="${DUR}" repeatCount="indefinite" path="${path}" calcMode="spline" keyPoints="0;0;1;1" keyTimes="0;${a.toFixed(4)};${b.toFixed(4)};1" keySplines="0 0 1 1;${EASE_SPLINE};0 0 1 1"/></circle></g>`);
  }
  return out.join("\n");
}

const CONTROLS_H = 40;

/** Control bar and script for a self-contained interactive SVG. The bar starts hidden and outside
 *  the viewBox; the script reveals it and grows the canvas. Where scripts cannot run (<img>,
 *  GitHub, sandboxed viewers) the file is a plain autoplaying animation. */
function playerControls(tl: Timeline, names: string[], g: { X0: number; Y0: number; W: number; H: number; bg: string; font: Style["font"]; pre: string }): string {
  // The bar is laid out in its own pixel space (origin 0,0, CONTROLS_H px tall). The script scales
  // it by 1/(screen pixels per unit) and stretches it to the viewport's width, so the buttons keep
  // one on-screen size however large or small the diagram is drawn (scrawl-port report #9).
  const y = 6, bh = 28, bw = 32, gap = 6, sw = 44, ink = "#1e1e1e";
  const frame = (x: number, w: number) => `<rect x="${x}" y="${y}" width="${w}" height="${bh}" rx="6" fill="#ffffff" stroke="${ink}" stroke-width="1.5"/>`;
  const icon = (name: Parameters<typeof iconPath>[0], x: number, attrs = "") => iconPath(name, x + (bw - 18) / 2, y + (bh - 18) / 2, 18, ink, attrs);
  const btn = (key: string, label: string, x: number, inner: string, hidden = false) =>
    `<g data-b="${key}" role="button" tabindex="0" aria-label="${label}" style="cursor:pointer"${hidden ? ' display="none"' : ""}><title>${label}</title>${frame(x, bw)}${inner}</g>`;
  const bx = (i: number) => 12 + i * (bw + gap);
  const trackX = bx(4) + 6, W0 = Math.max(400, g.W), trackW = Math.max(40, W0 - trackX - 12 - 160 - 12 - sw - 12);
  const data = JSON.stringify({ S: tl.starts.map((v) => +v.toFixed(3)), D: tl.durs, N: names, R: RATES, BG: colour(g.bg, "fill"), T: +tl.total.toFixed(3),
    X0: g.X0, Y0: g.Y0, W: g.W, H: g.H, CH: CONTROLS_H, TX: trackX, SW: sw, BW: bw, GAP: gap }).replace(/]]>/g, "]] >");
  const bar = `<g data-controls="1" display="none" font-family="system-ui, sans-serif" transform="translate(${g.X0} ${g.Y0 + g.H})">`
    + `<rect data-bg="1" x="0" y="0" width="${W0}" height="${CONTROLS_H}" fill="${esc(colour(g.bg, "fill"))}"/>`
    + btn("prev", "Previous step", bx(0), icon("prev", bx(0)))
    + btn("play", "Play or pause", bx(1), icon("play", bx(1), ' data-i="play" display="none"') + icon("pause", bx(1), ' data-i="pause"'))
    + btn("next", "Next step", bx(2), icon("next", bx(2)))
    + btn("final", "Final view", bx(3), icon("final", bx(3)))
    + `<g data-track="1" style="cursor:pointer"><rect data-track-hit="1" x="${trackX}" y="${y + bh / 2 - 9}" width="${trackW}" height="18" fill="transparent"/>`
    + `<rect data-track-bg="1" x="${trackX}" y="${y + bh / 2 - 2}" width="${trackW}" height="4" rx="2" fill="#dee2e6"/>`
    + `<rect data-fill="1" x="${trackX}" y="${y + bh / 2 - 2}" width="0" height="4" rx="2" fill="#1971c2"/></g>`
    + `<clipPath id="${g.pre}-label-clip"><rect data-clip="1" x="${trackX + trackW + 12}" y="${y}" width="160" height="${bh}"/></clipPath>`
    + `<text data-label="1" x="${trackX + trackW + 12}" y="${y + bh / 2 + 4.5}" font-size="13" fill="#495057" clip-path="url(#${g.pre}-label-clip)"></text>`
    + `<g data-right="1" transform="translate(${W0 - 12 - sw} 0)">`
    + `<g data-b="speed" role="button" tabindex="0" aria-label="Playback speed" style="cursor:pointer"><title>Playback speed (click, or the &lt; and &gt; keys)</title>${frame(0, sw)}`
    + `<text data-rate="1" x="${sw / 2}" y="${y + bh / 2 + 4.5}" text-anchor="middle" font-size="13" fill="${ink}">1×</text></g>`
    + btn("full", "Fullscreen", sw + gap, icon("full", sw + gap, ' data-i="full"') + icon("exitFull", sw + gap, ' data-i="exit" display="none"'), true)
    + `</g></g>`;
  const script = `<script><![CDATA[
(function () {
  var me = document.currentScript, svg = me && me.closest ? me.closest("svg") : document.documentElement;
  if (!svg || !svg.pauseAnimations) return;
  var P = ${data}, S = P.S, D = P.D, N = P.N, T = P.T, R = P.R;
  var q = function (s) { return svg.querySelector(s); };
  var bar = q("[data-controls]"), va = q('[data-view="animated"]'), vf = q('[data-view="final"]');
  var fill = q("[data-fill]"), label = q("[data-label]"), rateText = q("[data-rate]"), clip = q("[data-clip]");
  var bg = q("[data-bg]"), hit = q("[data-track-hit]"), tbg = q("[data-track-bg]"), right = q("[data-right]"), spd = q('[data-b="speed"]');
  var iPlay = q('[data-i="play"]'), iPause = q('[data-i="pause"]'), iFull = q('[data-i="full"]'), iExit = q('[data-i="exit"]');
  var fsBtn = q('[data-b="full"]'), saved = null, trackW = +tbg.getAttribute("width");
  var show = function (el, on) { if (on) el.removeAttribute("display"); else el.setAttribute("display", "none"); };
  var fsOn = !!((svg.requestFullscreen || svg.webkitRequestFullscreen) && (document.fullscreenEnabled || document.webkitFullscreenEnabled));
  show(fsBtn, fsOn);
  // As its own document (iframe, <object>, a tab) the SVG fills its viewport; inline in a page it
  // keeps its size and grows by the bar.
  var isRoot = svg === document.documentElement;
  if (isRoot) { svg.setAttribute("width", "100%"); svg.setAttribute("height", "100%"); svg.style.display = "block"; }
  else svg.setAttribute("height", +svg.getAttribute("height") + P.CH);
  var vb = svg.viewBox.baseVal;
  // Lay the bar out in screen pixels: k = screen px per user unit. The bar spans the viewport's
  // full width (letterbox bands included); it degrades below 420/300/220 px and hides when there is
  // no room, leaving keyboard control.
  var layout = function () {
    var r = svg.getBoundingClientRect(), vpW = r.width, vpH = r.height;
    if (!(vpW > 0 && vpH > 0)) return;
    var room = vpW >= 220 && vpH - P.CH >= 60;
    var k = room ? Math.min(vpW / P.W, (vpH - P.CH) / P.H) : Math.min(vpW / P.W, vpH / P.H);
    vb.y = P.Y0; vb.height = P.H + (room ? P.CH / k : 0);
    var kk = Math.min(vpW / P.W, vpH / vb.height);
    show(bar, room);
    if (!room) return;
    var visW = vpW / kk, left = P.X0 + P.W / 2 - visW / 2, px = vpW;
    bar.setAttribute("transform", "translate(" + left.toFixed(2) + " " + (P.Y0 + P.H).toFixed(2) + ") scale(" + (1 / kk).toFixed(5) + ")");
    bg.setAttribute("width", px.toFixed(1));
    var speedOn = px >= 300;
    show(spd, speedOn);
    var rightW = (speedOn ? P.SW : 0) + (fsOn ? (speedOn ? P.GAP : 0) + P.BW : 0);
    right.setAttribute("transform", "translate(" + (px - 12 - rightW - (speedOn ? 0 : 0)).toFixed(1) + " 0)");
    if (!speedOn && fsOn) fsBtn.setAttribute("transform", "translate(" + (-(P.SW + P.GAP)) + " 0)"); else fsBtn.removeAttribute("transform");
    var labelW = px >= 420 ? Math.min(220, px * 0.22) : 0;
    show(label, labelW > 0);
    trackW = Math.max(40, px - 12 - rightW - 12 - (labelW ? labelW + 12 : 0) - P.TX);
    hit.setAttribute("width", trackW.toFixed(1)); tbg.setAttribute("width", trackW.toFixed(1));
    var lx = P.TX + trackW + 12;
    label.setAttribute("x", lx.toFixed(1)); clip.setAttribute("x", lx.toFixed(1)); clip.setAttribute("width", labelW.toFixed(1));
    sync();
  };
  var fsNow = function () { return document.fullscreenElement || document.webkitFullscreenElement; };
  var fsSync = function () {
    var on = fsNow() === svg;
    show(iFull, !on); show(iExit, on);
    fsBtn.setAttribute("aria-label", on ? "Exit fullscreen" : "Fullscreen");
    if (on && !saved) {
      saved = [svg.getAttribute("width"), svg.getAttribute("height"), svg.style.background];
      svg.setAttribute("width", "100%"); svg.setAttribute("height", "100%"); svg.style.background = P.BG;
    } else if (!on && saved) {
      svg.setAttribute("width", saved[0]); svg.setAttribute("height", saved[1]); svg.style.background = saved[2]; saved = null;
    }
    layout();
  };
  var fsToggle = function () {
    if (!fsOn) return;
    if (fsNow()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    var r = (svg.requestFullscreen || svg.webkitRequestFullscreen).call(svg);
    if (r && r.catch) r.catch(function () {});
  };
  document.addEventListener("fullscreenchange", fsSync);
  document.addEventListener("webkitfullscreenchange", fsSync);
  // Own clock: SMIL stays paused and the time is set every frame, so speed works.
  svg.pauseAnimations();
  var mode = "playing", cur = 0, stopAt = -1, raf = 0, t = 0, rate = 1, last = 0;
  var setT = function (x) { t = x; svg.setCurrentTime(t); };
  var now = function () { return mode === "final" ? T : t; };
  var stepAt = function (x) { var k = 0; while (k < S.length && x >= S[k]) k++; return k; };
  var step = function () { return mode === "final" ? S.length : mode === "stepping" ? cur : stepAt(now()); };
  var view = function (fin) { va.setAttribute("display", fin ? "none" : "inline"); vf.setAttribute("display", fin ? "inline" : "none"); };
  var sync = function () {
    var x = now(), k = step();
    fill.setAttribute("width", (trackW * Math.min(1, x / T)).toFixed(1));
    label.textContent = mode === "final" ? "final view" : k === 0 ? "0/" + S.length : k + "/" + S.length + " \u00b7 " + N[k - 1];
    show(iPlay, mode !== "playing"); show(iPause, mode === "playing");
    rateText.textContent = rate + "\u00d7";
  };
  var tick = function (ts) {
    raf = 0;
    var dt = Math.min(0.25, Math.max(0, (ts - last) / 1000)) * rate; last = ts;
    if (mode === "playing") setT((t + dt) % T);
    else if (mode === "stepping" && stopAt >= 0) { var x = Math.min(stopAt, t + dt); setT(x); if (x >= stopAt) stopAt = -1; }
    sync();
    if (mode === "playing" || stopAt >= 0) raf = requestAnimationFrame(tick);
  };
  var run = function () { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  var play = function () { view(false); stopAt = -1; mode = "playing"; run(); };
  var pause = function () { if (mode === "final") return; stopAt = -1; mode = "paused"; sync(); };
  var go = function (k) { view(false); cur = Math.max(1, Math.min(S.length, k)); mode = "stepping"; setT(S[cur - 1]); stopAt = S[cur - 1] + D[cur - 1] - 0.02; run(); };
  var fin = function () { stopAt = -1; mode = "final"; view(true); sync(); };
  var seek = function (x) { view(false); stopAt = -1; mode = "paused"; setT(Math.max(0, Math.min(T, x))); sync(); };
  var speed = function (dir) { var i = R.indexOf(rate); rate = R[dir ? Math.max(0, Math.min(R.length - 1, i + dir)) : (i + 1) % R.length]; sync(); };
  var act = {
    prev: function () { go((mode === "final" ? S.length + 1 : step()) - 1); },
    next: function () { go((mode === "final" ? 0 : step()) + 1); },
    play: function () { if (mode === "playing") pause(); else play(); },
    final: fin,
    speed: function () { speed(0); },
    full: fsToggle
  };
  Array.prototype.forEach.call(svg.querySelectorAll("[data-b]"), function (b) {
    var f = act[b.getAttribute("data-b")];
    b.addEventListener("click", f);
    b.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); f(); } });
  });
  q("[data-track]").addEventListener("click", function (e) {
    var p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
    var x = p.matrixTransform(hit.getScreenCTM().inverse()).x;  // the bar's own pixel space
    seek((x - P.TX) / trackW * T);
  });
  if (!svg.hasAttribute("tabindex")) svg.setAttribute("tabindex", "0");
  svg.addEventListener("keydown", function (e) {
    var k = e.key;
    if (k === "ArrowRight") act.next(); else if (k === "ArrowLeft") act.prev();
    else if (k === " ") act.play(); else if (k === "End") fin(); else if (k === "f" || k === "F") fsToggle(); else if (k === "Home") seek(0);
    else if (k === ">") speed(1); else if (k === "<") speed(-1);
    else return;
    e.preventDefault();
  });
  layout();
  if (window.ResizeObserver) new ResizeObserver(layout).observe(svg); else window.addEventListener("resize", layout);
  // tell an embedding page the height this player wants for a given width:
  // height = width * H / W + CH (the bar keeps CH px whatever the width)
  if (window.parent && window.parent !== window) {
    try { window.parent.postMessage({ type: "scrawl-player-size", aspect: P.H / P.W, barPx: P.CH }, "*"); } catch (err) { /* cross-origin parents may refuse; sizing rule is documented */ }
  }
  if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) fin(); else play();
})();
]]></script>`;
  return bar + "\n" + script;
}
