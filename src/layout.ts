// Layout: sizes, mixed pinned/relative/auto placement per container, sequence blocks,
// port assignment and edge routing. Deterministic: depends only on the parsed document.
import type { Diag, Doc, EdgeDecl, FieldDecl, NodeDecl, Rect, Side, SlotDecl } from "./types.ts";
import { colour, lineHeight, resolveStyle, textWidth, wrapText, type Style } from "./style.ts";
import { avoidRoute, nudge, orthoRoute, resolveLanes } from "./route.ts";
import { edgeLabel } from "./parse.ts";

export type P = [number, number];
export interface LNode {
  id: string; decl: NodeDecl; style: Style; box: Rect; lines: string[]; depth: number;
  frame: P;              // absolute position of this container's child frame origin
  shift: P;              // box corner minus the point that `at X,Y` names (zones with negative children)
  caption?: string[];    // zones: the `sub` caption, wrapped to the content width
  captionW?: number;     // zones: the width the caption was wrapped to
}
export interface LLabel extends Rect { lines: string[] }
export interface LEdge { id: string; decl: EdgeDecl; style: Style; pts: P[]; label?: LLabel; headStart: boolean; headEnd: boolean; fromSide: Side; toSide: Side }
export interface Layout { doc: Doc; nodes: Map<string, LNode>; edges: LEdge[]; x0: number; y0: number; width: number; height: number; titleH: number; diags: Diag[]; shift: P; legendStyles: Map<string, Style> }

export const PAD = 20;
const MARGIN = 30;
export const ZONE_CAPTION = 13;
export const zoneTitleH = (n: NodeDecl) => (n.label ? lineHeight(18) + 8 : 0);
const LEGEND_ROW = 28;

function snap(v: number, q: number) { return Math.ceil(v / q - 1e-9) * q; }

// ---- tables and queues: compact rows in monospace ----------------------------------
export const TAG_TEXT: Record<string, string> = { pk: "PK", fk: "FK", unique: "UQ" };
/** The text of a table's "+N more" row, or undefined. */
export const moreText = (n: NodeDecl) => (n.more ? `+${n.more} more${n.moreLabel ? ` (${n.moreLabel})` : ""}` : undefined);
/** Sizes shared by layout, render and lint. Rows: the caption (`sub`), then fields, then "+N more". */
export function tableMetrics(n: NodeDecl, s: Style) {
  const headSize = Math.round(s.fontsize * 0.88), rowSize = Math.round(s.fontsize * 0.76), tagSize = Math.round(rowSize * 0.8);
  const headH = Math.round(headSize * 1.6) + 4, rowH = Math.round(rowSize * 1.55);
  const fields = n.fields ?? [];
  const rowW = (f: FieldDecl) => 22 + textWidth(f.name, "mono", rowSize)
    + (f.tags.length ? 6 + textWidth(f.tags.map((t) => TAG_TEXT[t]).join(" "), "mono", tagSize) : 0)
    + (f.note ? 12 + textWidth(f.note, "mono", tagSize) : 0);
  const base = [textWidth(n.label ?? n.id, "mono", headSize) + 12, ...fields.map(rowW), n.more ? 10 + textWidth(moreText(n)!, "mono", tagSize) : 0];
  // the caption wraps to the other rows' width, so it never widens the table; a table with no
  // fields wraps to at least 160px, so a stub's caption is not one word per line
  const captionW = Math.max(fields.length || n.more ? 0 : 160, ...base) - 10;
  const caption = s.sub ? wrapText(s.sub, "mono", tagSize, captionW) : [];
  const widths = [...base, ...caption.map((l) => 10 + textWidth(l, "mono", tagSize))];
  const rows = caption.length + fields.length + (n.more ? 1 : 0);
  return { headSize, rowSize, tagSize, headH, rowH, caption, captionW, contentW: Math.max(...widths) + 12, contentH: headH + rows * rowH + (rows ? 6 : 0) };
}
/** Centre y of a field's row, relative to the table's top. */
export function fieldRowY(n: NodeDecl, s: Style, field: string): number {
  const m = tableMetrics(n, s);
  const i = (n.fields ?? []).findIndex((f) => f.name === field);
  return m.headH + (m.caption.length + i + 0.5) * m.rowH;
}
export function queueMetrics(n: NodeDecl, s: Style) {
  const headSize = Math.round(s.fontsize * 0.88), slotSize = Math.round(s.fontsize * 0.7);
  const headH = Math.round(headSize * 1.6) + 4, slotH = 26;
  const slots = n.slots?.length ? n.slots : Array.from({ length: Number(n.props.slots) || 4 }, () => ({ line: n.line } as SlotDecl));
  const contentW = Math.max(80, textWidth(n.label ?? n.id, s.font, headSize) + 24, ...slots.map((x) => (x.label ? textWidth(x.label, "mono", slotSize) + 28 : 0)));
  return { headSize, slotSize, headH, slotH, slots, contentW, contentH: headH + slots.length * slotH + 8 };
}

function leafSize(n: NodeDecl, s: Style, grid: number): { w: number; h: number; lines: string[] } {
  const lines = (n.label ?? (n.shape === "text" ? "" : n.id)).split("\n");
  const lh = lineHeight(s.fontsize);
  const sub = s.sub ? s.sub.split("\n") : [];
  const subSize = Math.round(s.fontsize * 0.8);
  const tw = Math.max(0, ...lines.map((l) => textWidth(l, s.font, s.fontsize)), ...sub.map((l) => textWidth(l, s.font, subSize)));
  const th = lines.length * lh + sub.length * lineHeight(subSize);
  const q = grid / 2;
  if (n.shape === "table" || n.shape === "queue") {
    // fixed sizes win for width; a table never clips its rows, so its height only grows
    const m = n.shape === "table" ? tableMetrics(n, s) : queueMetrics(n, s);
    const w = n.size ? n.size.w * grid : s.w ? s.w * grid : snap(m.contentW, q);
    const ask = n.size ? n.size.h * grid : s.h ? s.h * grid : undefined;
    const h = ask === undefined ? snap(m.contentH, q) : n.shape === "table" ? Math.max(ask, snap(m.contentH, q)) : ask;
    return { w, h, lines: [] };
  }
  if (n.size) return { w: n.size.w * grid, h: n.size.h * grid, lines };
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
  const boxShift = new Map<string, P>();           // zones: box corner offset from their `at` (negative children)
  const depth = (n: NodeDecl): number => (n.parent ? depth(doc.nodes.get(n.parent)!) + 1 : 0);
  for (const n of doc.nodes.values()) {
    const style = resolveStyle(doc, n.shape, n.classes, n.props);
    nodes.set(n.id, { id: n.id, decl: n, style, box: { x: 0, y: 0, w: 0, h: 0 }, lines: [], depth: depth(n), frame: [0, 0], shift: [0, 0] });
  }
  const edgeStyles = new Map(doc.edges.map((e) => [e.id, resolveStyle(doc, "edge", e.classes, e.props, e.op, fieldEdgeBase(doc, e))]));
  const labelW = (e: EdgeDecl) => {
    const text = edgeLabel(e);
    if (!text) return 0;
    const s = edgeStyles.get(e.id)!;
    return Math.max(...text.split("\n").map((l) => textWidth(l, s.font, s.fontsize - 2)));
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
      const minX = Math.min(0, bb.x), minY = Math.min(0, bb.y);
      let w = Math.max(bb.x + bb.w, 0) - minX + 2 * PAD;
      if (n.label) w = Math.max(w, textWidth(n.label, ln.style.font, ln.style.fontsize) + 2 * PAD);
      if (n.size) w = Math.max(w, n.size.w * grid);
      // the caption wraps to the content width; only a single long word widens the zone
      let capH = 0;
      if (ln.style.sub) {
        ln.captionW = w - 2 * PAD;
        ln.caption = wrapText(ln.style.sub, ln.style.font, ZONE_CAPTION, ln.captionW);
        w = Math.max(w, ...ln.caption.map((l) => textWidth(l, ln.style.font, ZONE_CAPTION) + 2 * PAD));
        capH = ln.caption.length * lineHeight(ZONE_CAPTION) + 4;
      }
      // content corner sits on the grid: PAD on the sides, title, caption and PAD (rounded up to the grid) on top
      const top = snap(PAD + zoneTitleH(n) + capH, grid);
      let h = Math.max(bb.y + bb.h, 0) - minY + PAD + top;
      if (n.size) h = Math.max(h, n.size.h * grid);
      // One frame rule: children are relative to the zone's content corner. Children at negative
      // coordinates grow the box outward; they never move the corner, so pinned siblings stay put.
      frameOff.set(id, [PAD - minX, top - minY]);
      boxShift.set(id, [minX, minY]);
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
    const parts = n.children.filter((c) => !doc.nodes.get(c)!.over);       // notes are not participants
    const notes = n.children.filter((c) => doc.nodes.get(c)!.over);
    if (!parts.length) {
      diags.push({ severity: "warning", code: "empty-sequence", line: n.line, message: `sequence "${n.id}" has no participants`, ids: [n.id] });
      frameOff.set(n.id, [PAD, PAD + zoneTitleH(n)]);
      for (const c of notes) local.set(c, { x: 0, y: 0, w: 0, h: 0 });
      return { w: Math.max(120, n.label ? textWidth(n.label, "hand", 18) + 2 * PAD : 0), h: 60 + zoneTitleH(n) };
    }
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
    // note sizes: as wide as the text, or the span of its lifelines plus 40 px, whichever is wider
    const noteGeom = new Map<string, { w: number; h: number; lo: number; hi: number }>();
    for (const c of notes) {
      const ln = nodes.get(c)!, st = ln.style, over = ln.decl.over!.filter((o) => idx.has(o));
      ln.lines = (ln.decl.label ?? "").split("\n");
      const tw = Math.max(0, ...ln.lines.map((l) => textWidth(l, st.font, st.fontsize)));
      const xs = over.length ? over.map((o) => cx[idx.get(o)!]) : [cx[0]];
      const lo = Math.min(...xs), hi = Math.max(...xs);
      noteGeom.set(c, { w: snap(Math.max(tw + 24, hi - lo + 40, 80), grid / 2), h: snap(ln.lines.length * lineHeight(st.fontsize) + 16, grid / 2), lo, hi });
    }
    // a note wider than the space left of the first lifeline pushes every lifeline right
    const minNoteX = Math.min(0, ...[...noteGeom.values()].map((g) => (g.lo + g.hi) / 2 - g.w / 2));
    if (minNoteX < 0) for (let i = 0; i < cx.length; i++) cx[i] -= minNoteX;
    for (const g of noteGeom.values()) { g.lo -= minNoteX; g.hi -= minNoteX; }
    const th = zoneTitleH(n);
    const headH = Math.max(...sizes.map((s) => s.h), 0);
    // rows in source order: messages and notes interleave as written
    const items = [...msgs.map((m) => ({ line: m.line, msg: m, note: undefined as string | undefined })), ...notes.map((c) => ({ line: doc.nodes.get(c)!.line, msg: undefined, note: c }))].sort((a, b) => a.line - b.line);
    let y = headH + 44;
    const rows = new Map<string, number>();
    for (const it of items) {
      if (it.msg) { rows.set(it.msg.id, y); y += it.msg.from === it.msg.to ? 64 : 46; }
      else { const g = noteGeom.get(it.note!)!; rows.set(it.note!, y - 18); y += g.h + 20; }
    }
    const bottom = y + 6;
    parts.forEach((p, i) => local.set(p, { x: cx[i] - sizes[i].w / 2, y: 0, w: sizes[i].w, h: sizes[i].h }));
    for (const c of notes) { const g = noteGeom.get(c)!; local.set(c, { x: (g.lo + g.hi) / 2 - g.w / 2, y: rows.get(c)!, w: g.w, h: g.h }); }
    msgs.forEach((m) => {
      const a = cx[idx.get(m.from)!], b = cx[idx.get(m.to)!], yy = rows.get(m.id)!;
      seqEdges.set(m.id, a === b ? [[a, yy], [a + 44, yy], [a + 44, yy + 22], [a, yy + 22]] : [[a, yy], [b, yy]]);
    });
    // lifeline length is stored on the participants' frame entry
    for (const p of parts) frameOff.set(p, [0, bottom]);
    // the frame also covers self-message labels, which sit to the right of their lifeline (report #3), and notes
    const selfRight = Math.max(0, ...msgs.filter((m) => m.from === m.to).map((m) => cx[idx.get(m.from)!] + 44 + 6 + labelW(m) + 8));
    const noteRight = Math.max(0, ...[...noteGeom.values()].map((g) => (g.lo + g.hi) / 2 + g.w / 2));
    const w = Math.max(cx[parts.length - 1] + sizes[parts.length - 1].w / 2, selfRight, noteRight, n.label ? textWidth(n.label, "hand", 18) : 0) + 2 * PAD;
    frameOff.set(n.id, [PAD, PAD + th]);
    return { w, h: bottom + 2 * PAD + th };
  }

  /** Place the children of one container in its frame; returns their bounding box. */
  function placeChildren(children: string[], container: string | undefined): Rect {
    const size = new Map(children.map((c) => [c, sizeOf(c)]));
    const pos = new Map<string, Rect>();
    for (const c of children) {
      const n = doc.nodes.get(c)!, sz = size.get(c)!;
      const bs = boxShift.get(c) ?? [0, 0];
      if (n.place?.kind === "at") pos.set(c, { x: n.place.x * grid + bs[0], y: n.place.y * grid + bs[1], ...sz });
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
    // One algorithm: a layered layout of ALL children (placed ones included, so pinning a node
    // never changes anyone's rank). Auto nodes take their layered spot; placed nodes keep theirs.
    // If an auto node's spot is taken, it slides along the cross axis until it is free.
    const layers: string[][] = [];
    for (const c of children) (layers[rank.get(c)!] ??= []).push(c);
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
    // Coordinates: each node lines up with the mean of its predecessors on the cross axis, then
    // slides past its left neighbour in the layer if they would overlap. Chains come out straight.
    const layered = new Map<string, Rect>();
    let m = 0;
    layers.forEach((l, li) => {
      const mw = Math.max(0, ...l.map((v) => main(size.get(v)!)));
      let prevEnd = -Infinity, next0 = 0;
      for (const v of l) {
        const sz = size.get(v)!;
        const ps = pred.get(v)!.filter((u) => layered.has(u) && !back.has(`${u}|${v}`)).map((u) => layered.get(u)!);
        const want = ps.length ? ps.reduce((s, r) => s + cOf(r) + cross(r) / 2, 0) / ps.length - cross(sz) / 2 : Math.max(next0, prevEnd + gapPx * 0.6);
        const c = Math.max(want, prevEnd + gapPx * 0.6);
        layered.set(v, mk(m + (mw - main(sz)) / 2, c, sz));
        prevEnd = c + cross(sz);
        next0 = prevEnd + gapPx * 0.6;
      }
      let lw = 0;
      const next = layers[li + 1] ?? [];
      for (const a of l) for (const b of next) lw = Math.max(lw, between.get(`${a}|${b}`) ?? 0, between.get(`${b}|${a}`) ?? 0);
      m += mw + Math.max(gapPx, H ? lw + 70 : 0);
    });
    const autoSet = new Set(auto);
    for (const v of children) {
      if (!autoSet.has(v)) continue;
      let r = layered.get(v)!;
      for (let guard = 0; guard < 200; guard++) {
        const hit = [...pos.values()].find((o) => r.x < o.x + o.w + 10 && o.x < r.x + r.w + 10 && r.y < o.y + o.h + 10 && o.y < r.y + r.h + 10);
        if (!hit) break;
        r = mk(mOf(r), cOf(hit) + cross(hit) + gapPx * 0.6, size.get(v)!);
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
    ln.shift = boxShift.get(id) ?? [0, 0];
    const n = ln.decl;
    if (n.shape === "zone") {
      ln.frame = [ln.box.x + frameOff.get(id)![0], ln.box.y + frameOff.get(id)![1]];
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

/** Defaults for an edge with a table field end: elbow routing, and the FROM field's key colour. */
function fieldEdgeBase(doc: Doc, e: EdgeDecl): Partial<Style> | undefined {
  if (!e.fromField && !e.toField) return undefined;
  const base: Partial<Style> = { route: "elbow" };
  const key = e.fromField ? doc.nodes.get(e.from)?.fields?.find((f) => f.name === e.fromField)?.key : undefined;
  if (key && key !== "open") { base.stroke = colour(key, "stroke"); base.color = base.stroke; }
  return base;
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
  const fieldEnds: { e: EdgeDecl; which: 0 | 1; node: string; field: string; side: Side; other: P }[] = [];
  for (const e of doc.edges) {
    if (e.seq) continue;
    const a = nodes.get(e.from)?.box, b = nodes.get(e.to)?.box;
    if (!a || !b) continue;
    const firstVia = e.via?.[0], lastVia = e.via?.[e.via.length - 1];
    const toward = (r: Rect, p?: { x: number; y: number }): Rect | undefined => (p ? { x: p.x * grid + shift[0], y: p.y * grid + shift[1], w: 0, h: 0 } : undefined);
    const auto1 = autoSides(a, toward(a, firstVia) ?? b), auto2 = autoSides(toward(b, lastVia) ?? a, b);
    const self = e.from === e.to;
    const s: [Side, Side] = self ? [e.fromSide ?? "right", e.toSide ?? (e.toField ? "right" : "top")] : [e.fromSide ?? auto1[0], e.toSide ?? auto2[1]];
    const ca: P = firstVia ? [firstVia.x * grid + shift[0], firstVia.y * grid + shift[1]] : [b.x + b.w / 2, b.y + b.h / 2];
    const cb: P = lastVia ? [lastVia.x * grid + shift[0], lastVia.y * grid + shift[1]] : [a.x + a.w / 2, a.y + a.h / 2];
    // a field end leaves by the left or right side of its row: as written, else facing the other end
    // facing: the other box (or waypoint) lies wholly to one side; when the x ranges overlap, both
    // ends use the right side so the edge loops out and back instead of doubling back
    const facing = (me: Rect, other: Rect): Side => (other.x >= me.x + me.w ? "right" : other.x + other.w <= me.x ? "left" : "right");
    const viaRect = (p?: { x: number; y: number }) => (p ? { x: p.x * grid + shift[0], y: p.y * grid + shift[1], w: 0, h: 0 } : undefined);
    // a field end on .top or .bottom is an ordinary side port of the table (it keeps the field's colour)
    const row0 = !!e.fromField && e.fromSide !== "top" && e.fromSide !== "bottom";
    const row1 = !!e.toField && e.toSide !== "top" && e.toSide !== "bottom";
    if (row0 && !self) s[0] = e.fromSide === "left" || e.fromSide === "right" ? e.fromSide : facing(a, viaRect(firstVia) ?? b);
    if (row1 && !self) s[1] = e.toSide === "left" || e.toSide === "right" ? e.toSide : facing(b, viaRect(lastVia) ?? a);
    if (self && row0 && e.fromSide !== "left") s[0] = "right";
    if (self && row1 && e.toSide !== "left") s[1] = "right";
    sides.set(e.id, s);
    if (row0) fieldEnds.push({ e, which: 0, node: e.from, field: e.fromField!, side: s[0], other: ca });
    else ends.push({ e, which: 0, node: e.from, side: s[0], other: ca });
    if (row1) fieldEnds.push({ e, which: 1, node: e.to, field: e.toField!, side: s[1], other: cb });
    else ends.push({ e, which: 1, node: e.to, side: s[1], other: cb });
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
  // Field ports sit on their row. Ends that share a row and side spread 5px apart, ordered by
  // where the other end sits; the step shrinks so the spread stays inside the row.
  const fieldGroups = new Map<string, typeof fieldEnds>();
  for (const x of fieldEnds) { const k = `${x.node}|${x.field}|${x.side}`; (fieldGroups.get(k) ?? fieldGroups.set(k, []).get(k)!).push(x); }
  for (const g of fieldGroups.values()) {
    g.sort((p, q) => p.other[1] - q.other[1] || p.e.line - q.e.line || p.which - q.which);
    const ln = nodes.get(g[0].node)!, m = tableMetrics(ln.decl, ln.style);
    const y = ln.box.y + fieldRowY(ln.decl, ln.style, g[0].field);
    const step = g.length > 1 ? Math.min(5, (m.rowH - 6) / (g.length - 1)) : 0;
    g.forEach((x, i) => {
      const nrm = NORMAL[x.side];
      port.set(`${x.e.id}|${x.which}`, [(x.side === "left" ? ln.box.x : ln.box.x + ln.box.w) + nrm[0] * 4, y + (i - (g.length - 1) / 2) * step]);
    });
  }
  // Facing sides that overlap (one box above the other, or side by side): when the edge is alone
  // on both sides and neither shape is round, put both ports in the middle of the overlap so the
  // edge runs straight instead of jogging between the two side centres (scrawl-port report #2).
  for (const e of doc.edges) {
    if (e.seq || e.via || e.from === e.to || e.fromField || e.toField) continue;
    const s = sides.get(e.id);
    if (!s) continue;
    const vertical = (s[0] === "bottom" && s[1] === "top") || (s[0] === "top" && s[1] === "bottom");
    const horizontal = (s[0] === "right" && s[1] === "left") || (s[0] === "left" && s[1] === "right");
    if (!vertical && !horizontal) continue;
    const A = nodes.get(e.from)!, B = nodes.get(e.to)!;
    if (ROUND_SHAPES.has(A.decl.shape) || ROUND_SHAPES.has(B.decl.shape)) continue;
    if ((groups.get(`${e.from}|${s[0]}`)?.length ?? 0) !== 1 || (groups.get(`${e.to}|${s[1]}`)?.length ?? 0) !== 1) continue;
    const k = vertical ? 0 : 1;
    const lo = Math.max(vertical ? A.box.x : A.box.y, vertical ? B.box.x : B.box.y) + 6;
    const hi = Math.min(vertical ? A.box.x + A.box.w : A.box.y + A.box.h, vertical ? B.box.x + B.box.w : B.box.y + B.box.h) - 6;
    if (hi - lo < 24) continue;
    const mid = (lo + hi) / 2;
    for (const which of [0, 1] as const) { const q = port.get(`${e.id}|${which}`)!; const r: P = [q[0], q[1]]; r[k] = mid; port.set(`${e.id}|${which}`, r); }
  }
  // Slide an elbow edge's port along its side to a waypoint's coordinate, but only when the
  // waypoint is within the side (6 px clear of the corners), the side is at least 24 px long,
  // the shape is not round, and no other port on that side is within 10 px.
  const slidePort = (e: EdgeDecl, which: 0 | 1, p: P, side: Side, w: P): P => {
    const ln = nodes.get(which === 0 ? e.from : e.to)!, b = ln.box;
    const side0 = which === 0 ? e.fromSide : e.toSide;
    if (ROUND_SHAPES.has(ln.decl.shape) || ((which === 0 ? e.fromField : e.toField) && side0 !== "top" && side0 !== "bottom")) return p;
    const horiz = side === "top" || side === "bottom";            // the port moves along x
    const k = horiz ? 0 : 1, lo = horiz ? b.x : b.y, len = horiz ? b.w : b.h, want = w[k];
    if (Math.abs(want - p[k]) <= 0.5 || len < 24 || want < lo + 6 || want > lo + len - 6) return p;
    const others = (groups.get(`${ln.id}|${side}`) ?? []).filter((x) => !(x.e === e && x.which === which));
    if (others.some((x) => Math.abs(port.get(`${x.e.id}|${x.which}`)![k] - want) < 10)) return p;
    const q: P = [p[0], p[1]]; q[k] = want;
    port.set(`${e.id}|${which}`, q);
    return q;
  };
  const out: LEdge[] = [];
  const routed: { e: EdgeDecl; style: Style; pts: P[]; headStart: boolean; headEnd: boolean; s: [Side, Side] }[] = [];
  const avoided: P[][] = [];
  // obstacles for route=avoid: every leaf node and legend except the edge's own ends
  const solid = [...nodes.values()].filter((n) => !["zone", "sequence"].includes(n.decl.shape));
  const avoidAround = (e: EdgeDecl, p0: P, s0: Side, p1: P, s1: Side) =>
    avoidRoute(p0, s0, p1, s1, solid.filter((n) => n.id !== e.from && n.id !== e.to).map((n) => n.box), { margin: Number(e.props.margin ?? 14) });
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
      const text = edgeLabel(e);
      const lw = labelW(e), lh = text ? text.split("\n").length * lineHeight(style.fontsize - 2) + 2 : 0;
      const mid: P = pts.length === 2 ? [(pts[0][0] + pts[1][0]) / 2, pts[0][1]] : [pts[1][0] + 6 + lw / 2, pts[1][1] + 11];
      const label = text ? { x: mid[0] - lw / 2 - 4, y: pts.length === 2 ? mid[1] - lh - 3 : mid[1] - lh / 2, w: lw + 8, h: lh, lines: text.split("\n") } : undefined;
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
      if (n0[0] !== 0 && n0[0] === -n1[0]) {
        // left to right (or back): go round below the node instead of through it
        const yb = nodes.get(e.from)!.box.y + nodes.get(e.from)!.box.h + d;
        pts = [p0, a, [a[0], yb], [c[0], yb], c, p1];
      } else {
        const corner: P = n0[0] === 0 ? [c[0], a[1]] : [a[0], c[1]];
        pts = [p0, a, corner, c, p1];
      }
    } else if (via.length && style.route === "elbow") {
      // orthogonal waypoints: slide each end's port to line up with its neighbouring waypoint
      // when that is clean, then route without ever doubling back (see orthoRoute)
      const q0 = slidePort(e, 0, p0, s[0], via[0]), q1 = slidePort(e, 1, p1, s[1], via[via.length - 1]);
      pts = orthoRoute(q0, s[0], via, q1, s[1]);
    } else if (via.length) pts = [p0, ...via, p1];
    else if (style.route === "avoid" && (pts = avoidAround(e, p0, s[0], p1, s[1])!)) {
      avoided.push(pts);
    } else if (style.route === "elbow" || style.route === "avoid") {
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
    if (!avoided.includes(pts)) pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 0.5);
    routed.push({ e, style, pts, headStart, headEnd, s });
  }
  // spread avoid-routed edges that share a channel, then place labels on the final paths.
  // Elbow edges with a field end (and no waypoints) get the same spreading, so mutual FKs
  // between two tables do not share their middle leg. Lint reports any overlap that remains.
  nudge(avoided, 10);
  // (a second and third pass separate legs that the first pass moved onto each other)
  const fieldPaths = routed.filter((r) => (r.e.fromField || r.e.toField) && !r.e.via && r.e.from !== r.e.to && r.style.route === "elbow").map((r) => r.pts);
  for (let k = 0; k < 3; k++) nudge(fieldPaths, 10);
  // then move any middle leg that still lies on another edge into a free lane (report #11)
  const lanePaths = routed.map((r) => ({ pts: r.pts, movable: avoided.includes(r.pts) || fieldPaths.includes(r.pts) }));
  if (lanePaths.some((x) => x.movable)) resolveLanes(lanePaths, [...nodes.values()].filter((n) => !["zone", "sequence"].includes(n.decl.shape)).map((n) => n.box), 10);
  const leafBoxes = [...nodes.values()].filter((n) => !["zone", "sequence"].includes(n.decl.shape)).map((n) => n.box);
  const placed: Rect[] = out.flatMap((x) => (x.label ? [x.label] : [])); // sequence labels are fixed
  for (const { e, style, pts, headStart, headEnd, s } of routed) {
    let label: LLabel | undefined;
    if (edgeLabel(e)) {
      const lines = edgeLabel(e)!.split("\n");
      const lw = labelW(e) + 10, lh = lines.length * lineHeight(style.fontsize - 2) + 4;
      // first candidate that clears every leaf node and every label placed so far: on the line,
      // beside it, above, below; at the requested position first, then further along the edge
      const fracs = e.props.labelat !== undefined ? [style.labelat] : [style.labelat, 0.35, 0.65, 0.25, 0.75];
      const cands: P[] = fracs.flatMap((f) => {
        const c = pointAt(pts, f);
        return [[c[0] - lw / 2, c[1] - lh / 2], [c[0] - lw - 6, c[1] - lh / 2], [c[0] + 6, c[1] - lh / 2], [c[0] - lw / 2, c[1] - lh - 6], [c[0] - lw / 2, c[1] + 6]] as P[];
      });
      const hit = (r: Rect, x: number, y: number) => x < r.x + r.w && r.x < x + lw && y < r.y + r.h && r.y < y + lh;
      const free = cands.find(([x, y]) => !leafBoxes.some((r) => hit(r, x, y)) && !placed.some((r) => hit(r, x, y))) ?? cands[0];
      label = { x: free[0], y: free[1], w: lw, h: lh, lines };
      placed.push(label);
    }
    out.push({ id: e.id, decl: e, style, pts, label, headStart, headEnd, fromSide: s[0], toSide: s[1] });
  }
  const order = new Map(doc.edges.map((e, i) => [e, i]));
  return out.sort((a, b) => order.get(a.decl)! - order.get(b.decl)!);
}

/** Absolute origin that a node's `at X,Y` is measured from (its parent's content corner). */
export function frameOf(lay: Layout, id: string): P {
  const p = lay.doc.nodes.get(id)?.parent;
  return p ? lay.nodes.get(p)!.frame : [0, 0];
}
