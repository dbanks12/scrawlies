// Scrawl <-> Excalidraw.
//   toExcalidraw: an editable .excalidraw scene with Scrawl's exact geometry. Boxes keep their
//     ids, labels are bound text, arrows bind to their boxes, colours are the same open-color
//     palette, and every element carries customData.scrawlId. Deterministic: seeds come from ids.
//   importExcalidraw: reads node positions back from an edited scene and writes them into the
//     .scrawl source with setPlacement (one line per moved node). Relations are not imported.
import type { Layout, LEdge, P } from "./layout.ts";
import { frameOf, layout, pointAt } from "./layout.ts";
import { lineHeight, textWidth } from "./style.ts";
import { hash } from "./render.ts";
import { parse } from "./parse.ts";
import { setPlacement } from "./edit.ts";
import { CREDIT_TEXT, SCRAWL_URL } from "./export-mermaid.ts";

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const frac = (n: number) => (n < 62 ? "a" + B62[n] : "b" + B62[Math.floor(n / 62)] + B62[n % 62]);
const FONT = { hand: 1, sans: 2, mono: 3 } as const;       // Virgil, Helvetica, Cascadia
const TYPE: Record<string, string> = { diamond: "diamond", ellipse: "ellipse", circle: "ellipse" };
const strokeW = (w: number) => (w <= 1.2 ? 1 : w <= 2.4 ? 2 : 4);
const UPDATED = 1700000000000;

type El = Record<string, unknown> & { id: string; type: string; boundElements?: { id: string; type: string }[] | null };
export interface ExcalidrawScene { type: "excalidraw"; version: 2; source: string; elements: El[]; appState: Record<string, unknown>; files: Record<string, never> }

export function toExcalidraw(lay: Layout, opts: { credit?: boolean } = {}): { scene: ExcalidrawScene; warnings: string[] } {
  const warnings = new Set<string>();
  const els: El[] = [];
  const byScrawl = new Map<string, El>();
  const common = (id: string) => ({
    angle: 0, groupIds: [], frameId: null, seed: hash(id), version: 1, versionNonce: hash(id + ":n"),
    isDeleted: false, boundElements: null, updated: UPDATED, link: null, locked: false,
  });
  const base = (id: string, scrawlId: string, type: string, x: number, y: number, w: number, h: number, s: { stroke: string; fill: string; width: number; dash: string; opacity: number; rough: number }): El => ({
    id, type, x: +x.toFixed(1), y: +y.toFixed(1), width: +w.toFixed(1), height: +h.toFixed(1),
    strokeColor: s.stroke === "none" ? "transparent" : s.stroke, backgroundColor: s.fill === "none" ? "transparent" : s.fill,
    fillStyle: "solid", strokeWidth: strokeW(s.width), strokeStyle: s.dash, roughness: Math.min(2, Math.round(s.rough)), opacity: Math.round(s.opacity * 100),
    roundness: null, ...common(id), customData: { scrawlId },
  } as El);
  const textEl = (id: string, scrawlId: string, text: string, cx: number, cy: number, size: number, color: string, font: keyof typeof FONT, container: string | null, topY?: number): El => {
    const lines = text.split("\n"), lh = lineHeight(size);
    const w = Math.max(...lines.map((l) => textWidth(l, font, size))), h = lines.length * lh;
    return {
      id, type: "text", x: +(cx - w / 2).toFixed(1), y: +(topY ?? cy - h / 2).toFixed(1), width: +w.toFixed(1), height: h, strokeColor: color,
      backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 1, opacity: 100, roundness: null, ...common(id),
      text, fontSize: size, fontFamily: FONT[font], textAlign: "center", verticalAlign: topY === undefined ? "middle" : "top", containerId: container,
      originalText: text, autoResize: true, lineHeight: 1.25, customData: { scrawlId },
    } as El;
  };
  const bind = (host: El, child: El) => { (host.boundElements ??= []).push({ id: child.id, type: child.type }); };

  const nodes = [...lay.nodes.values()].sort((a, b) => a.depth - b.depth);
  for (const n of nodes) {
    const d = n.decl, s = n.style, b = n.box;
    if (d.shape === "legend") { warnings.add("legends are skipped"); continue; }
    if (d.shape === "sequence") {
      if (d.label) els.push(textEl(`${n.id}-title`, n.id, d.label, b.x + b.w / 2, 0, 18, "#1e1e1e", "hand", null, b.y + 6));
      continue;
    }
    if (d.shape === "text") { const t = textEl(n.id, n.id, n.lines.join("\n"), b.x + b.w / 2, b.y + b.h / 2, s.fontsize, s.color, s.font, null); byScrawl.set(n.id, t); els.push(t); continue; }
    const type = TYPE[d.shape] ?? "rectangle";
    const el = base(n.id, n.id, type, b.x, b.y, b.w, b.h, s);
    if (type === "rectangle" && d.shape !== "box") el.roundness = { type: 3 };
    if (d.shape === "zone") el.opacity = Math.min(el.opacity as number, 60);
    if (d.shape === "cylinder") warnings.add("cylinders become rounded rectangles");
    if (d.shape === "actor") warnings.add("actors become rounded rectangles");
    byScrawl.set(n.id, el); els.push(el);
    if (d.shape === "zone") { // a zone title is free text: Excalidraw centres text bound to a container
      if (d.label) els.push(textEl(`${n.id}-title`, n.id, d.label, b.x + b.w / 2, 0, 18, s.color, s.font, null, b.y + 8));
      continue;
    }
    const label = [...n.lines, ...(s.sub ? s.sub.split("\n") : [])].join("\n");
    if (label) { const t = textEl(`${n.id}-label`, n.id, label, b.x + b.w / 2, b.y + b.h / 2, s.fontsize, s.color, s.font, n.id); els.push(t); bind(el, t); }
  }

  // sequence lifelines
  for (const n of nodes) {
    const seq = n.decl.parent ? lay.nodes.get(n.decl.parent) : undefined;
    if (seq?.decl.shape !== "sequence") continue;
    const x = n.box.x + n.box.w / 2, y0 = n.box.y + n.box.h, y1 = seq.box.y + seq.box.h - 20;
    const l = base(`${n.id}-life`, n.id, "line", x, y0, 0, y1 - y0, { stroke: "#868e96", fill: "none", width: 1, dash: "dashed", opacity: 1, rough: 0 });
    Object.assign(l, { points: [[0, 0], [0, +(y1 - y0).toFixed(1)]], lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null });
    els.push(l);
  }

  for (const e of lay.edges as LEdge[]) {
    if (e.pts.length < 2) continue;
    const [x0, y0] = e.pts[0], s = e.style;
    const xs = e.pts.map((p) => p[0]), ys = e.pts.map((p) => p[1]);
    const aid = `e-${e.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    const a = base(aid, e.id, "arrow", x0, y0, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), { ...s, fill: "none" });
    const seq = !!e.decl.seq;
    const mk = (id: string) => (!seq && byScrawl.has(id) ? { elementId: id, focus: 0, gap: 4 } : null);
    Object.assign(a, {
      points: e.pts.map((p: P) => [+(p[0] - x0).toFixed(1), +(p[1] - y0).toFixed(1)]), lastCommittedPoint: null,
      startBinding: mk(e.decl.from), endBinding: mk(e.decl.to), startArrowhead: e.headStart ? "arrow" : null, endArrowhead: e.headEnd ? "arrow" : null, elbowed: false,
    });
    els.push(a);
    for (const [id, which] of [[e.decl.from, "startBinding"], [e.decl.to, "endBinding"]] as const) if (a[which]) bind(byScrawl.get(id)!, a);
    if (e.decl.label) {
      const [mx, my] = pointAt(e.pts, 0.5);
      const t = textEl(`${aid}-label`, e.id, e.decl.label, mx, my, s.fontsize - 2, s.color, s.font, aid);
      els.push(t); bind(a, t);
    }
  }
  if (lay.edges.some((e) => e.style.route === "curve")) warnings.add("curved edges become polylines");
  if (lay.doc.steps.length) warnings.add("animation steps are dropped");
  // credit line under the diagram, linking to the Scrawl repo (Excalidraw elements carry a `link`)
  if (opts.credit !== false && els.length) {
    const left = Math.min(...els.map((e) => Number(e.x)));
    const bottom = Math.max(...els.map((e) => Number(e.y) + Math.max(0, Number(e.height) || 0)));
    const t = textEl("scrawl-credit", "", CREDIT_TEXT, 0, 0, 14, "#868e96", "hand", null, bottom + 30);
    t.x = left; t.textAlign = "left"; t.link = SCRAWL_URL;
    els.push(t);
  }
  els.forEach((e, i) => { e.index = frac(i); });
  return {
    scene: { type: "excalidraw", version: 2, source: "https://github.com/dbanks12/scrawl", elements: els, appState: { viewBackgroundColor: "#ffffff", gridSize: null }, files: {} },
    warnings: [...warnings],
  };
}

/** Write node positions from an edited Excalidraw scene back into the Scrawl source.
 *  Only nodes that moved change, one `at` line each, parents before children. Positions snap
 *  to half grid units. Edges, labels, sizes and sequence participants are left alone. */
export function importExcalidraw(src: string, scene: { elements?: Record<string, unknown>[] }): { source: string; moved: string[]; skipped: string[] } {
  const shapes = new Map<string, { x: number; y: number }>();
  for (const el of scene.elements ?? []) {
    const cd = el.customData as { scrawlId?: string } | undefined;
    if (el.isDeleted || !cd?.scrawlId || el.id !== cd.scrawlId) continue; // the node's own element, not a label
    shapes.set(cd.scrawlId, { x: Number(el.x), y: Number(el.y) });
  }
  let source = src;
  const moved: string[] = [], skipped: string[] = [];
  const doc0 = parse(src);
  const depth = (id: string): number => { const p = doc0.nodes.get(id)?.parent; return p ? depth(p) + 1 : 0; };
  const ids = [...shapes.keys()].filter((id) => doc0.nodes.has(id)).sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  for (const id of ids) {
    const lay = layout(parse(source));
    const n = lay.nodes.get(id)!, to = shapes.get(id)!;
    if (Math.abs(n.box.x - to.x) < 1 && Math.abs(n.box.y - to.y) < 1) continue;
    const parent = n.decl.parent ? lay.nodes.get(n.decl.parent) : undefined;
    if (parent?.decl.shape === "sequence") { skipped.push(`${id} (sequence participant)`); continue; }
    const grid = lay.doc.header.grid, f = frameOf(lay, id);
    const snap = (v: number) => Math.round(v * 2) / 2;
    source = setPlacement(source, id, snap((to.x - n.shift[0] - f[0]) / grid), snap((to.y - n.shift[1] - f[1]) / grid));
    moved.push(id);
  }
  return { source, moved, skipped };
}
