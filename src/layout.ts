// Layout: sizes, mixed pinned/relative/auto placement per container, sequence blocks,
// port assignment and edge routing. Deterministic: depends only on the parsed document.
import type { Diag, Doc, EdgeDecl, NodeDecl, Rect, Side } from "./types.ts";
import { lineHeight, resolveStyle, textWidth, type Style } from "./style.ts";

export type P = [number, number];
export interface LNode {
  id: string; decl: NodeDecl; style: Style; box: Rect; lines: string[]; depth: number;
  frame: P;              // absolute position of this container's child frame origin
}
export interface LLabel extends Rect { lines: string[] }
export interface LEdge { id: string; decl: EdgeDecl; style: Style; pts: P[]; label?: LLabel; headStart: boolean; headEnd: boolean; fromSide: Side; toSide: Side }
export interface Layout { doc: Doc; nodes: Map<string, LNode>; edges: LEdge[]; x0: number; y0: number; width: number; height: number; titleH: number; diags: Diag[]; shift: P; legendStyles: Map<string, Style> }

export const PAD = 20;
const MARGIN = 30;
const zoneTitleH = (n: NodeDecl) => (n.label ? lineHeight(18) + 8 : 0);
const LEGEND_ROW = 28;

function snap(v: number, q: number) { return Math.ceil(v / q - 1e-9) * q; }

function leafSize(n: NodeDecl, s: Style, grid: number): { w: number; h: number; lines: string[] } {
  const lines = (n.label ?? (n.shape === "text" ? "" : n.id)).split("\n");
  const lh = lineHeight(s.fontsize);
  const sub = s.sub ? s.sub.split("\n") : [];
  const subSize = Math.round(s.fontsize * 0.8);
  const tw = Math.max(0, ...lines.map((l) => textWidth(l, s.font, s.fontsize)), ...sub.map((l) => textWidth(l, s.font, subSize)));
  const th = lines.length * lh + sub.length * lineHeight(subSize);
  if (n.size) return { w: n.size.w * grid, h: n.size.h * grid, lines };
  const q = grid / 2;
  if (s.w || s.h) {
    const auto = leafSize({ ...n, props: {} }, { ...s, w: undefined, h: undefined }, grid);
    return { w: s.w ? s.w * grid : auto.w, h: s.h ? s.h * grid : auto.h, lines };
  }
  switch (n.shape) {
    case "text": return { w: snap(tw + 8, q), h: snap(th + 8, q), lines };
    case "actor": return { w: snap(Math.max(48, tw + 8), q), h: snap(70 + th, q), lines };
    case "circle": { const d = snap(Math.max(tw + 30, th + 30, 60), q); return { w: d, h: d, lines }; }
    case "ellipse": return { w: snap(Math.max(tw * 1.35 + 24, 120), q), h: snap(Math.max(th * 1.6 + 16, 60), q), lines };
    case "diamond": return { w: snap(Math.max(tw * 1.7 + 30, 120), q), h: snap(Math.max(th * 2 + 30, 80), q), lines };
    case "cylinder": return { w: snap(Math.max(tw + 36, 100), q), h: snap(Math.max(th + 50, 80), q), lines };
    default: return { w: snap(Math.max(tw + 36, 120), q), h: snap(Math.max(th + 28, 60), q), lines };
  }
}

export function layout(doc: Doc): Layout {
  const { grid, flow } = doc.header;
  const diags: Diag[] = [];
  const nodes = new Map<string, LNode>();
  const local = new Map<string, Rect>();          // box in parent's frame
  const frameOff = new Map<string, P>();          // child-frame origin in parent's frame
  const seqEdges = new Map<string, P[]>();         // sequence messages in the sequence's frame
  const wrapping = new Set<string>();              // zones that wrap children pinned in the parent's frame
  const depth = (n: NodeDecl): number => (n.parent ? depth(doc.nodes.get(n.parent)!) + 1 : 0);
  for (const n of doc.nodes.values()) {
    const style = resolveStyle(doc, n.shape, n.classes, n.props);
    nodes.set(n.id, { id: n.id, decl: n, style, box: { x: 0, y: 0, w: 0, h: 0 }, lines: [], depth: depth(n), frame: [0, 0] });
  }
  const edgeStyles = new Map(doc.edges.map((e) => [e.id, resolveStyle(doc, "edge", e.classes, e.props, e.op)]));
  const labelW = (e: EdgeDecl) => {
    if (!e.label) return 0;
    const s = edgeStyles.get(e.id)!;
    return Math.max(...e.label.split("\n").map((l) => textWidth(l, s.font, s.fontsize - 2)));
  };
  const childOf = (id: string, container: string | undefined): string | undefined => {
    let n = doc.nodes.get(id);
    while (n && n.parent !== container) n = n.parent ? doc.nodes.get(n.parent) : undefined;
    return n?.id;
  };

  // ---- sizing + placement, bottom-up -------------------------------------------
  function sizeOf(id: string): { w: number; h: number } {
    const ln = nodes.get(id)!, n = ln.decl;
    if (n.shape === "zone") {
      const bb = placeChildren(n.children, id);
      const th = zoneTitleH(n);
      const minX = Math.min(0, bb.x), minY = Math.min(0, bb.y);
      let w = Math.max(bb.x + bb.w, 0) - minX + 2 * PAD, h = Math.max(bb.y + bb.h, 0) - minY + 2 * PAD + th;
      if (n.label) w = Math.max(w, textWidth(n.label, ln.style.font, ln.style.fontsize) + 2 * PAD);
      if (n.size) { w = Math.max(w, n.size.w * grid); h = Math.max(h, n.size.h * grid); }
      if (!n.place && n.children.some((c) => doc.nodes.get(c)!.place?.kind === "at")) {
        // children are pinned in the parent's frame; the zone wraps them
        const r = { x: bb.x - PAD, y: bb.y - PAD - th, w: bb.w + 2 * PAD, h: bb.h + 2 * PAD + th };
        if (n.label) r.w = Math.max(r.w, textWidth(n.label, ln.style.font, ln.style.fontsize) + 2 * PAD);
        if (n.size) { r.w = Math.max(r.w, n.size.w * grid); r.h = Math.max(r.h, n.size.h * grid); }
        wrapping.add(id);
        local.set(id, r); frameOff.set(id, [0, 0]);
        return { w: r.w, h: r.h };
      }
      frameOff.set(id, [PAD - minX, PAD + th - minY]); // relative to the zone's own corner, fixed below
      return { w, h };
    }
    if (n.shape === "legend") {
      const s = ln.style;
      const tw = Math.max(textWidth(n.label ?? "", s.font, s.fontsize), ...n.items!.map((it) => 52 + textWidth(it.label, s.font, 15)));
      return { w: snap(tw + 2 * PAD, grid / 2), h: snap((n.label ? 34 : 14) + n.items!.length * LEGEND_ROW + 10, grid / 2) };
    }
    if (n.shape === "sequence") return layoutSequence(n);
    const sz = leafSize(n, ln.style, grid);
    ln.lines = sz.lines;
    return sz;
  }

  function layoutSequence(n: NodeDecl): { w: number; h: number } {
    const parts = n.children;
    const sizes = parts.map((c) => { const ln = nodes.get(c)!; const s = leafSize(ln.decl, ln.style, grid); ln.lines = s.lines; return s; });
    const idx = new Map(parts.map((p, i) => [p, i]));
    const msgs = doc.edges.filter((e) => e.seq === n.id && idx.has(e.from) && idx.has(e.to));
    const cx: number[] = [];
    parts.forEach((_, i) => { cx[i] = i === 0 ? sizes[0].w / 2 : cx[i - 1] + sizes[i - 1].w / 2 + sizes[i].w / 2 + 40; });
    for (const m of msgs) {
      const a = Math.min(idx.get(m.from)!, idx.get(m.to)!), b = Math.max(idx.get(m.from)!, idx.get(m.to)!);
      if (a === b) continue;
      const need = labelW(m) + 40 - (cx[b] - cx[a]);
      if (need > 0) for (let i = b; i < parts.length; i++) cx[i] += need;
    }
    const th = zoneTitleH(n);
    const headH = Math.max(...sizes.map((s) => s.h), 0);
    let y = headH + 44;
    const rows: number[] = [];
    for (const m of msgs) { rows.push(y); y += m.from === m.to ? 64 : 46; }
    const bottom = y + 6;
    parts.forEach((p, i) => local.set(p, { x: cx[i] - sizes[i].w / 2, y: 0, w: sizes[i].w, h: sizes[i].h }));
    msgs.forEach((m, k) => {
      const a = cx[idx.get(m.from)!], b = cx[idx.get(m.to)!], yy = rows[k];
      seqEdges.set(m.id, a === b ? [[a, yy], [a + 44, yy], [a + 44, yy + 22], [a, yy + 22]] : [[a, yy], [b, yy]]);
    });
    // lifeline length is stored on the participants' frame entry
    for (const p of parts) frameOff.set(p, [0, bottom]);
    const w = Math.max(cx[parts.length - 1] + sizes[parts.length - 1].w / 2, n.label ? textWidth(n.label, "hand", 18) : 0) + 2 * PAD;
    frameOff.set(n.id, [PAD, PAD + th]);
    return { w, h: bottom + 2 * PAD + th };
  }

  /** Place the children of one container in its frame; returns their bounding box. */
  function placeChildren(children: string[], container: string | undefined): Rect {
    const size = new Map(children.map((c) => [c, sizeOf(c)]));
    const pos = new Map<string, Rect>();
    for (const c of children) {
      const n = doc.nodes.get(c)!, sz = size.get(c)!;
      if (wrapping.has(c)) pos.set(c, local.get(c)!);
      else if (n.place?.kind === "at") pos.set(c, { x: n.place.x * grid, y: n.place.y * grid, ...sz });
    }
    const gapPx = doc.header.gap * grid;
    const resolveRel = () => {
      let changed = true;
      while (changed) {
        changed = false;
        for (const c of children) {
          const n = doc.nodes.get(c)!;
          if (pos.has(c) || n.place?.kind !== "rel") continue;
          const r = pos.get(n.place.ref);
          if (!r) continue;
          const sz = size.get(c)!, g = n.place.gap !== undefined ? n.place.gap * grid : gapPx;
          const cxr = r.x + r.w / 2, cyr = r.y + r.h / 2;
          const p = n.place.dir === "right-of" ? { x: r.x + r.w + g, y: cyr - sz.h / 2 }
            : n.place.dir === "left-of" ? { x: r.x - g - sz.w, y: cyr - sz.h / 2 }
            : n.place.dir === "below" ? { x: cxr - sz.w / 2, y: r.y + r.h + g }
            : { x: cxr - sz.w / 2, y: r.y - g - sz.h };
          pos.set(c, { ...p, ...sz }); changed = true;
        }
      }
    };
    resolveRel();
    const auto = children.filter((c) => !pos.has(c) && doc.nodes.get(c)!.place?.kind !== "rel");
    if (auto.length) autoPlace(auto, children, container, pos, size, gapPx);
    resolveRel();
    for (const c of children) if (!pos.has(c)) {
      const n = doc.nodes.get(c)!;
      if (n.place?.kind === "rel" && doc.nodes.has(n.place.ref) && doc.nodes.get(n.place.ref)!.parent === n.parent)
        diags.push({ severity: "error", code: "rel-cycle", line: n.placeLine ?? n.line, message: `cannot resolve "${c}" ${n.place.dir} "${n.place.ref}" (cycle)`, ids: [c] });
      pos.set(c, { x: 0, y: 0, ...size.get(c)! });
    }
    for (const c of children) local.set(c, pos.get(c)!);
    if (!children.length) return { x: 0, y: 0, w: 0, h: 0 };
    const xs = children.map((c) => pos.get(c)!);
    const x0 = Math.min(...xs.map((r) => r.x)), y0 = Math.min(...xs.map((r) => r.y));
    const x1 = Math.max(...xs.map((r) => r.x + r.w)), y1 = Math.max(...xs.map((r) => r.y + r.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function autoPlace(auto: string[], children: string[], container: string | undefined, pos: Map<string, Rect>, size: Map<string, { w: number; h: number }>, gapPx: number) {
    const H = flow === "right";
    const main = (r: { w: number; h: number }) => (H ? r.w : r.h), cross = (r: { w: number; h: number }) => (H ? r.h : r.w);
    const mk = (m: number, c: number, sz: { w: number; h: number }): Rect => (H ? { x: m, y: c, ...sz } : { x: c, y: m, ...sz });
    const mOf = (r: Rect) => (H ? r.x : r.y), cOf = (r: Rect) => (H ? r.y : r.x);
    // project edges onto this container's children
    const succ = new Map<string, string[]>(children.map((c) => [c, []])), pred = new Map<string, string[]>(children.map((c) => [c, []]));
    const between = new Map<string, number>();
    for (const e of doc.edges) {
      if (e.seq) continue;
      const a = childOf(e.from, container), b = childOf(e.to, container);
      if (!a || !b || a === b) continue;
      if (!succ.get(a)!.includes(b)) { succ.get(a)!.push(b); pred.get(b)!.push(a); }
      between.set(`${a}|${b}`, Math.max(between.get(`${a}|${b}`) ?? 0, labelW(e)));
    }
    // rank by longest path, ignoring back edges found by DFS in source order
    const state = new Map<string, number>(), order: string[] = [], back = new Set<string>();
    const dfs = (v: string) => {
      state.set(v, 1);
      for (const w of succ.get(v)!) { if (state.get(w) === 1) back.add(`${v}|${w}`); else if (!state.get(w)) dfs(w); }
      state.set(v, 2); order.push(v);
    };
    for (const c of children) if (!state.get(c)) dfs(c);
    order.reverse();
    const rank = new Map<string, number>();
    for (const v of order) {
      let r = 0;
      for (const u of pred.get(v)!) if (!back.has(`${u}|${v}`)) r = Math.max(r, (rank.get(u) ?? 0) + 1);
      rank.set(v, r);
    }
    const placedAny = children.some((c) => pos.has(c));
    if (!placedAny) {
      // layered layout of everything in this container
      const layers: string[][] = [];
      for (const c of auto) (layers[rank.get(c)!] ??= []).push(c);
      for (let i = 0; i < layers.length; i++) layers[i] ??= [];
      const idx = () => new Map(layers.flatMap((l) => l.map((v, i) => [v, i] as [string, number])));
      for (let sweep = 0; sweep < 4; sweep++) {
        const down = sweep % 2 === 0;
        for (let li = down ? 1 : layers.length - 2; down ? li < layers.length : li >= 0; li += down ? 1 : -1) {
          const at = idx();
          const bary = (v: string) => {
            const ns = (down ? pred : succ).get(v)!.filter((u) => at.has(u) && rank.get(u) === li + (down ? -1 : 1));
            return ns.length ? ns.reduce((s, u) => s + at.get(u)!, 0) / ns.length : at.get(v)!;
          };
          const b = new Map(layers[li].map((v) => [v, bary(v)]));
          layers[li] = [...layers[li]].sort((p, q) => b.get(p)! - b.get(q)! || at.get(p)! - at.get(q)!);
        }
      }
      let m = 0;
      const crossTotal = layers.map((l) => l.reduce((s, v) => s + cross(size.get(v)!), 0) + Math.max(0, l.length - 1) * gapPx * 0.6);
      const maxCross = Math.max(...crossTotal, 0);
      layers.forEach((l, li) => {
        const mw = Math.max(0, ...l.map((v) => main(size.get(v)!)));
        let c = (maxCross - crossTotal[li]) / 2;
        for (const v of l) {
          const sz = size.get(v)!;
          pos.set(v, mk(m + (mw - main(sz)) / 2, c, sz));
          c += cross(sz) + gapPx * 0.6;
        }
        let lw = 0;
        const next = layers[li + 1] ?? [];
        for (const a of l) for (const b of next) lw = Math.max(lw, between.get(`${a}|${b}`) ?? 0, between.get(`${b}|${a}`) ?? 0);
        m += mw + Math.max(gapPx, H ? lw + 70 : 0);
      });
      return;
    }
    // greedy: put each auto node beside its placed neighbours, then slide it off any overlap
    const sorted = [...auto].sort((a, b) => rank.get(a)! - rank.get(b)! || children.indexOf(a) - children.indexOf(b));
    for (const v of sorted) {
      const sz = size.get(v)!;
      const ps = pred.get(v)!.filter((u) => pos.has(u)).map((u) => pos.get(u)!);
      const ss = succ.get(v)!.filter((u) => pos.has(u)).map((u) => pos.get(u)!);
      let m: number, c: number;
      if (ps.length) { m = Math.max(...ps.map((r) => mOf(r) + main(r))) + gapPx; c = ps.reduce((s, r) => s + cOf(r) + cross(r) / 2, 0) / ps.length - cross(sz) / 2; }
      else if (ss.length) { m = Math.min(...ss.map(mOf)) - gapPx - main(sz); c = ss.reduce((s, r) => s + cOf(r) + cross(r) / 2, 0) / ss.length - cross(sz) / 2; }
      else { const all = [...pos.values()]; m = Math.min(...all.map(mOf)); c = Math.max(...all.map((r) => cOf(r) + cross(r))) + gapPx * 0.6; }
      let r = mk(m, c, sz);
      for (let guard = 0; guard < 200; guard++) {
        const hit = [...pos.values()].find((o) => r.x < o.x + o.w + 10 && o.x < r.x + r.w + 10 && r.y < o.y + o.h + 10 && o.y < r.y + r.h + 10);
        if (!hit) break;
        r = mk(mOf(r), cOf(hit) + cross(hit) + gapPx * 0.6, sz);
      }
      pos.set(v, r);
    }
  }

  const rootBox = placeChildren(doc.roots, undefined);
  void rootBox;

  // ---- absolute coordinates -------------------------------------------------------
  const abs = (id: string, parentFrame: P) => {
    const ln = nodes.get(id)!, r = local.get(id)!;
    ln.box = { x: r.x + parentFrame[0], y: r.y + parentFrame[1], w: r.w, h: r.h };
    const n = ln.decl;
    if (n.shape === "zone") {
      ln.frame = wrapping.has(id) ? parentFrame : [ln.box.x + frameOff.get(id)![0], ln.box.y + frameOff.get(id)![1]];
    } else if (n.shape === "sequence") ln.frame = [ln.box.x + frameOff.get(id)![0], ln.box.y + frameOff.get(id)![1]];
    else ln.frame = parentFrame;
    for (const c of n.children) abs(c, ln.frame);
  };
  for (const r of doc.roots) abs(r, [0, 0]);

  // ---- normalise to the margin ------------------------------------------------------
  const title = doc.header.title;
  const titleH = title ? lineHeight(26) + 14 : 0;
  // Element coordinates never depend on other elements: the grid origin is fixed, and the
  // viewBox grows (also into negative space) to fit. Adding a node never moves the rest.
  const shift: P = [0, 0];
  const edges = routeEdges(doc, nodes, edgeStyles, seqEdges, shift, grid, labelW);
  for (const e of edges) if (!e.pts.length) diags.push({ severity: "error", code: "unknown-id", line: e.decl.line, message: `edge ${e.id} cannot be drawn` });
  const boxes: Rect[] = [...nodes.values()].map((n) => n.box).concat(edges.flatMap((e) => (e.label ? [e.label] : [])));
  const pts = edges.flatMap((e) => e.pts);
  const minX = Math.min(...boxes.map((r) => r.x), ...pts.map((p) => p[0]), 0);
  const minY = Math.min(...boxes.map((r) => r.y), ...pts.map((p) => p[1]), 0);
  const maxX = Math.max(...boxes.map((r) => r.x + r.w), ...pts.map((p) => p[0]), 100);
  const maxY = Math.max(...boxes.map((r) => r.y + r.h), ...pts.map((p) => p[1]), 60);
  const x0 = Math.floor(minX - MARGIN), y0 = Math.floor(minY - MARGIN - titleH);
  const width = Math.ceil(Math.max(maxX + MARGIN - x0, title ? textWidth(title, doc.header.font, 26) + 2 * MARGIN : 0));
  const height = Math.ceil(maxY + MARGIN - y0);
  const legendStyles = new Map<string, Style>();
  for (const n of doc.nodes.values()) n.items?.forEach((it, i) => legendStyles.set(`${n.id}:${i}`, resolveStyle(doc, it.kind === "edge" ? "edge" : "box", it.classes, it.props, it.op || undefined)));
  return { doc, nodes, edges, x0, y0, width, height, titleH, diags, shift, legendStyles };
}

const ROUND_SHAPES = new Set(["ellipse", "circle", "diamond", "actor"]);

function sidePoint(r: Rect, side: Side, t: number): P {
  switch (side) {
    case "top": return [r.x + r.w * t, r.y];
    case "bottom": return [r.x + r.w * t, r.y + r.h];
    case "left": return [r.x, r.y + r.h * t];
    case "right": return [r.x + r.w, r.y + r.h * t];
  }
}
const NORMAL: Record<Side, P> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

function autoSides(a: Rect, b: Rect): [Side, Side] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2), dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const gx = Math.abs(dx) - (a.w + b.w) / 2, gy = Math.abs(dy) - (a.h + b.h) / 2;
  if (gx >= gy) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

export function polylineLength(pts: P[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return L;
}
export function pointAt(pts: P[], f: number): P {
  const L = polylineLength(pts) * Math.min(1, Math.max(0, f));
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + d >= L && d > 0) { const t = (L - acc) / d; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; }
    acc += d;
  }
  return pts[pts.length - 1];
}

function routeEdges(doc: Doc, nodes: Map<string, LNode>, styles: Map<string, Style>, seqEdges: Map<string, P[]>, shift: P, grid: number, labelW: (e: EdgeDecl) => number): LEdge[] {
  const ends: { e: EdgeDecl; which: 0 | 1; node: string; side: Side; other: P }[] = [];
  const sides = new Map<string, [Side, Side]>();
  for (const e of doc.edges) {
    if (e.seq) continue;
    const a = nodes.get(e.from)?.box, b = nodes.get(e.to)?.box;
    if (!a || !b) continue;
    const firstVia = e.via?.[0], lastVia = e.via?.[e.via.length - 1];
    const toward = (r: Rect, p?: { x: number; y: number }): Rect | undefined => (p ? { x: p.x * grid + shift[0], y: p.y * grid + shift[1], w: 0, h: 0 } : undefined);
    const auto1 = autoSides(a, toward(a, firstVia) ?? b), auto2 = autoSides(toward(b, lastVia) ?? a, b);
    const s: [Side, Side] = e.from === e.to ? [e.fromSide ?? "right", e.toSide ?? "top"] : [e.fromSide ?? auto1[0], e.toSide ?? auto2[1]];
    sides.set(e.id, s);
    const ca: P = firstVia ? [firstVia.x * grid + shift[0], firstVia.y * grid + shift[1]] : [b.x + b.w / 2, b.y + b.h / 2];
    const cb: P = lastVia ? [lastVia.x * grid + shift[0], lastVia.y * grid + shift[1]] : [a.x + a.w / 2, a.y + a.h / 2];
    ends.push({ e, which: 0, node: e.from, side: s[0], other: ca }, { e, which: 1, node: e.to, side: s[1], other: cb });
  }
  // spread ports along each side, ordered by where the other end sits
  const groups = new Map<string, typeof ends>();
  for (const x of ends) { const k = `${x.node}|${x.side}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(x); }
  const port = new Map<string, P>();
  for (const g of groups.values()) {
    const horiz = g[0].side === "top" || g[0].side === "bottom";
    g.sort((p, q) => (horiz ? p.other[0] - q.other[0] : p.other[1] - q.other[1]) || p.e.line - q.e.line);
    const ln = nodes.get(g[0].node)!;
    g.forEach((x, i) => {
      const t = ROUND_SHAPES.has(ln.decl.shape) || g.length === 1 ? 0.5 : 0.2 + (0.6 * (i + 0.5)) / g.length;
      const p = sidePoint(ln.box, x.side, t), nrm = NORMAL[x.side];
      port.set(`${x.e.id}|${x.which}`, [p[0] + nrm[0] * 4, p[1] + nrm[1] * 4]);
    });
  }
  const out: LEdge[] = [];
  for (const e of doc.edges) {
    const style = styles.get(e.id)!;
    const headEnd = e.op.endsWith(">"), headStart = e.op.startsWith("<");
    if (e.seq) {
      const seq = nodes.get(e.seq);
      const loc = seqEdges.get(e.id);
      if (!seq || !loc) { out.push({ id: e.id, decl: e, style, pts: [], headStart, headEnd, fromSide: "right", toSide: "left" }); continue; }
      const pts = loc.map(([x, y]) => [x + seq.frame[0], y + seq.frame[1]] as P);
      const dir = pts[pts.length - 1][0] - pts[pts.length - 2][0];
      if (pts.length === 2) { pts[0][0] += dir > 0 ? 3 : -3; pts[1][0] -= dir > 0 ? 6 : -6; }
      const lw = labelW(e), lh = e.label ? e.label.split("\n").length * lineHeight(style.fontsize - 2) + 2 : 0;
      const mid: P = pts.length === 2 ? [(pts[0][0] + pts[1][0]) / 2, pts[0][1]] : [pts[1][0] + 6 + lw / 2, pts[1][1] + 11];
      const label = e.label ? { x: mid[0] - lw / 2 - 4, y: pts.length === 2 ? mid[1] - lh - 3 : mid[1] - lh / 2, w: lw + 8, h: lh, lines: e.label.split("\n") } : undefined;
      out.push({ id: e.id, decl: e, style, pts, label, headStart, headEnd, fromSide: "right", toSide: "left" });
      continue;
    }
    const s = sides.get(e.id);
    if (!s) { out.push({ id: e.id, decl: e, style, pts: [], headStart, headEnd, fromSide: "right", toSide: "left" }); continue; }
    const p0 = port.get(`${e.id}|0`)!, p1 = port.get(`${e.id}|1`)!;
    let pts: P[];
    const via = (e.via ?? []).map((v) => [v.x * grid + shift[0], v.y * grid + shift[1]] as P);
    if (e.from === e.to) {
      // self-loop: leave by one side, turn one corner, come back by the other
      const d = Number(e.props.out ?? 30), n0 = NORMAL[s[0]], n1 = NORMAL[s[1]];
      const a: P = [p0[0] + n0[0] * d, p0[1] + n0[1] * d], c: P = [p1[0] + n1[0] * d, p1[1] + n1[1] * d];
      const corner: P = n0[0] === 0 ? [c[0], a[1]] : [a[0], c[1]];
      pts = [p0, a, corner, c, p1];
    } else if (via.length && style.route === "elbow") {
      // orthogonal waypoints: leave along the from-side, alternate turns, enter along the to-side
      const raw: P[] = [p0, ...via, p1];
      pts = [p0];
      let horiz = s[0] === "left" || s[0] === "right";
      for (let i = 1; i < raw.length; i++) {
        const a = pts[pts.length - 1], b = raw[i];
        if (i === raw.length - 1) horiz = !(s[1] === "left" || s[1] === "right");
        if (Math.abs(a[0] - b[0]) > 0.5 && Math.abs(a[1] - b[1]) > 0.5) pts.push(horiz ? [b[0], a[1]] : [a[0], b[1]]);
        pts.push(b);
        horiz = !horiz;
      }
    } else if (via.length) pts = [p0, ...via, p1];
    else if (style.route === "elbow") {
      const h0 = s[0] === "left" || s[0] === "right", h1 = s[1] === "left" || s[1] === "right";
      const out = Number(e.props.out ?? 40);
      if (s[0] === s[1]) {
        // loop-back: leave and re-enter on the same side, outside both nodes
        const a = nodes.get(e.from)!.box, b = nodes.get(e.to)!.box;
        if (s[0] === "left") { const x = Math.min(a.x, b.x) - out; pts = [p0, [x, p0[1]], [x, p1[1]], p1]; }
        else if (s[0] === "right") { const x = Math.max(a.x + a.w, b.x + b.w) + out; pts = [p0, [x, p0[1]], [x, p1[1]], p1]; }
        else if (s[0] === "top") { const y = Math.min(a.y, b.y) - out; pts = [p0, [p0[0], y], [p1[0], y], p1]; }
        else { const y = Math.max(a.y + a.h, b.y + b.h) + out; pts = [p0, [p0[0], y], [p1[0], y], p1]; }
      } else if (h0 && h1) { const mx = (p0[0] + p1[0]) / 2; pts = [p0, [mx, p0[1]], [mx, p1[1]], p1]; }
      else if (!h0 && !h1) { const my = (p0[1] + p1[1]) / 2; pts = [p0, [p0[0], my], [p1[0], my], p1]; }
      else if (h0) pts = [p0, [p1[0], p0[1]], p1];
      else pts = [p0, [p0[0], p1[1]], p1];
    } else if (style.route === "curve") {
      const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2, dx = p1[0] - p0[0], dy = p1[1] - p0[1];
      const c: P = [mx - dy * style.bend, my + dx * style.bend];
      pts = Array.from({ length: 21 }, (_, i) => { const t = i / 20, u = 1 - t; return [u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]] as P; });
    } else pts = [p0, p1];
    pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.5);
    let label: LLabel | undefined;
    if (e.label) {
      const lines = e.label.split("\n");
      const lw = labelW(e) + 10, lh = lines.length * lineHeight(style.fontsize - 2) + 4;
      const c = pointAt(pts, style.labelat);
      // first candidate that clears every leaf node: on the line, beside it, above, below
      const cands: P[] = [[c[0] - lw / 2, c[1] - lh / 2], [c[0] - lw - 6, c[1] - lh / 2], [c[0] + 6, c[1] - lh / 2], [c[0] - lw / 2, c[1] - lh - 6], [c[0] - lw / 2, c[1] + 6]];
      const leaves = [...nodes.values()].filter((n) => !["zone", "sequence", "legend"].includes(n.decl.shape));
      const free = cands.find(([x, y]) => !leaves.some((n) => x < n.box.x + n.box.w && n.box.x < x + lw && y < n.box.y + n.box.h && n.box.y < y + lh)) ?? cands[0];
      label = { x: free[0], y: free[1], w: lw, h: lh, lines };
    }
    out.push({ id: e.id, decl: e, style, pts, label, headStart, headEnd, fromSide: s[0], toSide: s[1] });
  }
  return out;
}
