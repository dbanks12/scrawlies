// SVG renderer. roughjs draws every shape with a seed derived from the element id, so an
// element keeps its exact wobble when other elements change.
import rough from "roughjs";
import type { Options } from "roughjs/bin/core.js";
import type { RoughGenerator } from "roughjs/bin/generator.js";
import type { Layout, LEdge, LNode, P } from "./layout.ts";
import { PAD } from "./layout.ts";
import { EASE_SPLINE, smil, timeline, tokenAt, valueAt, type Timeline } from "./anim.ts";
import { colour, fontStack, HIGHLIGHT, INK, lineHeight, restyle, type Style } from "./style.ts";

export interface RenderOptions {
  mode?: "static" | "animated" | "frame";
  time?: number;            // seconds, for mode "frame"
  fontCss?: string;         // extra CSS, e.g. an @font-face rule with an embedded font
  background?: string;
  /** Prefix for the SVG's internal ids (title, desc). compile() derives one from the source,
   *  so several diagrams on one page never share ids. */
  idPrefix?: string;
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
    default: return sets(gen.rectangle(b.x, b.y, b.w, b.h, o), s) + nodeLabel(n);
  }
}

function drawContainer(lay: Layout, n: LNode): string {
  const { box: b, style: s, decl } = n;
  let out = "";
  if (decl.shape !== "sequence" || decl.label) out += sets(gen.rectangle(b.x, b.y, b.w, b.h, roughOpts(lay, n.id, s, { roughness: Math.min(s.rough, 0.6) })), s);
  if (decl.label) out += text([decl.label], b.x + 14, b.y + 6 + lineHeight(18) / 2 + 2, s, s.fontsize, s.color, "start");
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

/** Plain-language description of every node and connection, for <desc> and screen readers. */
export function describe(lay: Layout): string {
  const name = (id: string) => { const n = lay.doc.nodes.get(id); return (n?.label ?? id).replace(/\n/g, " "); };
  const parts: string[] = [];
  const zones = [...lay.nodes.values()].filter((n) => n.decl.children.length && n.decl.shape !== "legend");
  for (const z of zones) parts.push(`${name(z.id)} contains ${z.decl.children.map(name).join(", ")}.`);
  const rel = lay.edges.map((e) => `${name(e.decl.from)} ${e.decl.op.startsWith("<") ? "<->" : "->"} ${name(e.decl.to)}${e.decl.label ? ` (${e.decl.label.replace(/\n/g, " ")})` : ""}`);
  if (rel.length) parts.push(`Connections: ${rel.join("; ")}.`);
  if (lay.doc.steps.length) parts.push(`Animation in ${lay.doc.steps.length} steps: ${lay.doc.steps.map((s, i) => `${i + 1}. ${s.name}`).join("; ")}.`);
  return [lay.doc.header.desc, ...parts].filter(Boolean).join(" ");
}

export function render(lay: Layout, opts: RenderOptions = {}): string {
  const doc = lay.doc, mode = opts.mode ?? (doc.steps.length ? "animated" : "static");
  // The timeline also drives the static view: static = the state after the last step.
  const tl = timeline(doc, lay);
  const moving = !!tl && mode !== "static";
  const bg = opts.background ?? "#ffffff";
  // An animated diagram reserves its caption band in every mode, so the playing, stepping and
  // final views (and the static SVG/PNG) all have the same size and can swap without a jump.
  const W = lay.width, H = lay.height + (tl ? CAPTION_H : 0), X0 = lay.x0, Y0 = lay.y0;
  const T = tl?.total ?? 0, DUR = `${+T.toFixed(3)}s`;
  const pre = (opts.idPrefix ?? "scrawl").replace(/[^A-Za-z0-9_-]/g, "_");
  const anim = (track: number[] | undefined): { attr: string; inner: string } => {
    if (!tl || !track) return { attr: "", inner: "" };
    if (mode === "frame") { const v = valueAt(tl, track, opts.time ?? 0); return { attr: v >= 0.999 ? "" : ` opacity="${+v.toFixed(3)}"`, inner: "" }; }
    const final = track[track.length - 1];
    const attr = final >= 0.999 ? "" : ` opacity="${+final.toFixed(3)}"`;
    if (mode === "static") return { attr: "", inner: "" }; // static views use finalAttr instead
    const sm = smil(tl, track);
    return { attr, inner: sm ? `<animate attributeName="opacity" dur="${DUR}" repeatCount="indefinite" calcMode="linear" values="${sm.values}" keyTimes="${sm.keyTimes}"/>` : "" };
  };
  // final view: visibility and restyle after the last step, without per-step focus dimming
  const finalOf = (id: string, track?: number[]) => {
    if (!tl || !track) return 1;
    const vis = tl.final.get(id) ?? 1, last = track[track.length - 1];
    return last > 0 ? vis : 0;
  };
  const group = (id: string, cls: string, body: string, track?: number[]) => {
    if (!body) return "";
    let a = anim(track);
    if (mode === "static") {
      const v = finalOf(id, track);
      if (v <= 0) return "";
      a = { attr: v >= 0.999 ? "" : ` opacity="${+v.toFixed(3)}"`, inner: "" };
    }
    return `<g class="${cls}" data-id="${esc(id)}"${a.attr}>${a.inner}${body}</g>`;
  };
  // Each element is drawn once per style variant (`set`); the variant's track gates which shows.
  const element = (id: string, cls: string, shape: string, draw: (st?: Style) => string, base: Style): string[] => {
    const op = tl?.opacity.get(id);
    const vars = tl?.variants.get(id), at = tl?.variantAt.get(id);
    if (!vars || !at || !op) return [group(id, cls, draw(), op)];
    const out = [group(id, cls, draw(), op.map((o, k) => (at[k] === 0 ? o : 0)))];
    vars.forEach((v, i) => out.push(group(id, cls, draw(restyle(doc, base, shape, v.classes, v.props)), op.map((o, k) => (at[k] === i + 1 ? o : 0)))));
    return out;
  };
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${X0} ${Y0} ${W} ${H}" role="img" aria-labelledby="${pre}-title ${pre}-desc">`);
  out.push(`<title id="${pre}-title">${esc(doc.header.title ?? "Diagram")}</title><desc id="${pre}-desc">${esc(describe(lay))}</desc>`);
  if (opts.fontCss) out.push(`<style>${opts.fontCss}</style>`);
  out.push(`<rect x="${X0}" y="${Y0}" width="${W}" height="${H}" fill="${esc(colour(bg, "fill"))}"/>`);
  if (doc.header.title) out.push(text([doc.header.title], X0 + 30, Y0 + 30 + lineHeight(26) / 2, { font: doc.header.font, color: INK } as Style, 26, INK, "start"));
  const nodesByDepth = [...lay.nodes.values()].sort((a, b) => a.depth - b.depth);
  for (const n of nodesByDepth) if (["zone", "sequence"].includes(n.decl.shape)) out.push(...element(n.id, "zone", n.decl.shape, (st) => drawContainer(lay, st ? { ...n, style: st } : n), n.style));
  if (tl && moving) for (const f of tl.flashes) out.push(group(f.id, "halo", halo(lay, f.id, f.colour), f.track));
  for (const e of lay.edges) out.push(...element(e.id, "edge", "edge", (st) => drawEdge(lay, st ? { ...e, style: st } : e), e.style));
  for (const n of nodesByDepth) if (!["zone", "sequence", "legend"].includes(n.decl.shape)) out.push(...element(n.id, "node", n.decl.shape, (st) => drawNode(lay, st ? { ...n, style: st } : n), n.style));
  for (const e of lay.edges) out.push(...element(e.id, "label", "edge", (st) => drawLabel(st ? { ...e, style: st } : e, bg), e.style));
  for (const n of nodesByDepth) if (n.decl.shape === "legend") out.push(group(n.id, "legend", drawContainer(lay, n), tl?.opacity.get(n.id)));
  if (tl && moving) out.push(drawTimelineExtras(tl, lay, mode, opts.time ?? 0, W, DUR));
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
