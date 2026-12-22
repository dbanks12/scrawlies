// Geometry and accessibility lint. Every finding names the element ids and a source line,
// so an agent can fix the exact statement.
import type { AssetResult, Diag, Doc, Rect } from "./types.ts";
import { timeline } from "./anim.ts";
import { ZONE_CAPTION, queueMetrics, tableMetrics, type Layout, type LEdge, type LNode, type P } from "./layout.ts";
import { contrast, isColour, lineHeight, PALETTE, textWidth } from "./style.ts";
import { backtracks } from "./route.ts";

const CONTAINERS = new Set(["zone", "sequence", "legend"]);

function overlap(a: Rect, b: Rect, slack = 0): boolean {
  return a.x < b.x + b.w - slack && b.x < a.x + a.w - slack && a.y < b.y + b.h - slack && b.y < a.y + a.h - slack;
}
function inside(a: Rect, b: Rect): boolean { return a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5; }

function segHitsRect(p: P, q: P, r: Rect): boolean {
  // Liang-Barsky clip of segment against the rectangle
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const checks: [number, number][] = [[-dx, p[0] - r.x], [dx, r.x + r.w - p[0]], [-dy, p[1] - r.y], [dy, r.y + r.h - p[1]]];
  for (const [pp, qq] of checks) {
    if (pp === 0) { if (qq < 0) return false; continue; }
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}

function segCross(a: P, b: P, c: P, d: P): boolean {
  const o = (p: P, q: P, r: P) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

const shrink = (r: Rect, k: number): Rect => ({ x: r.x + k, y: r.y + k, w: r.w - 2 * k, h: r.h - 2 * k });
const isAncestor = (doc: Doc, anc: string, id: string): boolean => {
  let p = doc.nodes.get(id)?.parent;
  while (p) { if (p === anc) return true; p = doc.nodes.get(p)?.parent; }
  return false;
};

export function lint(doc: Doc, lay: Layout, assets?: Map<string, AssetResult>): Diag[] {
  const out: Diag[] = [...doc.diags, ...lay.diags];
  const w = (code: string, line: number, message: string, ids: string[], severity: Diag["severity"] = "warning") => out.push({ severity, code, line, message, ids });
  const nodes = [...lay.nodes.values()];
  const leaves = nodes.filter((n) => !CONTAINERS.has(n.decl.shape));
  const zones = nodes.filter((n) => CONTAINERS.has(n.decl.shape));
  const nm = (n: LNode) => `${n.decl.shape} "${n.id}"`;

  // images: asset findings (once per src, on the first node that uses it), and alt text
  const images = leaves.filter((n) => n.decl.shape === "image");
  // One finding per asset: two srcs for the same file ("a.png", "./a.png") share one result.
  const usersOf = new Map<AssetResult, typeof images>();
  for (const [src, r] of assets ?? []) usersOf.set(r, [...(usersOf.get(r) ?? []), ...images.filter((n) => n.decl.props.src === src)]);
  for (const [r, users] of usersOf) if (users.length) for (const d of r.diags ?? []) w(d.code, users[0].decl.line, d.message, users.map((n) => n.id), d.severity);
  for (const n of images) if (!n.decl.label?.trim()) w("a11y-alt", n.decl.line, `image "${n.id}" has no alt text; add a label such as image ${n.id} "Deposit form" src=...`, [n.id]);
  // Two images that are never visible in the same step are a stack of screens, not an overlap.
  const tl = images.length > 1 ? timeline(doc, lay) : undefined;
  const neverTogether = (a: LNode, b: LNode) => {
    if (!tl || a.decl.shape !== "image" || b.decl.shape !== "image") return false;
    const ta = tl.opacity.get(a.id)!, tb = tl.opacity.get(b.id)!;
    for (let k = 1; k < ta.length; k++) if (ta[k] > 0 && tb[k] > 0) return false;
    return true;
  };
  // overlaps between leaves
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    const a = leaves[i], b = leaves[j];
    if (overlap(a.box, b.box, 1) && !neverTogether(a, b)) w("overlap", b.decl.placeLine ?? b.decl.line, `${nm(b)} overlaps ${nm(a)}`, [a.id, b.id]);
  }
  // leaves crossing into zones they do not belong to; zones overlapping each other
  for (const z of zones) {
    for (const n of leaves) {
      if (isAncestor(doc, z.id, n.id)) { if (!inside(n.box, z.box)) w("outside-zone", n.decl.placeLine ?? n.decl.line, `${nm(n)} sticks out of ${nm(z)}`, [n.id, z.id]); continue; }
      if (overlap(n.box, z.box, 1)) w("zone-intrusion", n.decl.placeLine ?? n.decl.line, `${nm(n)} overlaps ${nm(z)} but is not inside it`, [n.id, z.id]);
    }
    for (const z2 of zones) if (z.id < z2.id && !isAncestor(doc, z.id, z2.id) && !isAncestor(doc, z2.id, z.id) && overlap(z.box, z2.box, 1))
      w("zone-overlap", z2.decl.placeLine ?? z2.decl.line, `${nm(z2)} overlaps ${nm(z)}`, [z.id, z2.id]);
  }
  // unsafe or unknown colour values (they are replaced with ink in the output)
  const checkColours = (props: Record<string, string>, line: number, id: string) => {
    for (const k of ["fill", "stroke", "color"]) {
      const v = props[k];
      if (v !== undefined && v !== "none" && !PALETTE[v] && !isColour(v)) w("bad-colour", line, `${k}="${v}" on ${id} is not a colour (use a palette name, #hex, a CSS name, rgb() or hsl())`, [id], "error");
    }
  };
  for (const n of doc.nodes.values()) checkColours(n.props, n.line, n.id);
  for (const e of doc.edges) checkColours(e.props, e.line, e.id);
  for (const [name, st] of Object.entries(doc.styles)) checkColours(st.props, st.line, `style ${name}`);
  for (const s of doc.steps) for (const a of s.actions) if (a.verb !== "say") checkColours(a.props, a.line, a.verb);
  // parallel edges need names: `#2` ids shift when a line is inserted above them
  const pairs = new Map<string, typeof doc.edges>();
  for (const e of doc.edges) { const k = `${e.from}->${e.to}`; (pairs.get(k) ?? pairs.set(k, []).get(k)!).push(e); }
  for (const [k, list] of pairs) if (list.length > 1) for (const e of list) if (e.id === k || e.id.startsWith(`${k}#`))
    w("parallel-edge", e.line, `${list.length} edges run ${k}; name each one (e.g. \`retry: ${k.replace("->", " -> ")}\`) so steps and diffs do not depend on line order`, [e.id]);
  // edges through nodes and legends
  const segs = (e: LEdge) => e.pts.slice(1).map((p, i) => [e.pts[i], p] as [P, P]);
  const obstacles = [...leaves, ...zones.filter((z) => z.decl.shape === "legend")];
  for (const e of lay.edges) {
    if (e.decl.seq) continue;
    for (const n of obstacles) {
      if (n.id === e.decl.from || n.id === e.decl.to || isAncestor(doc, n.id, e.decl.from) || isAncestor(doc, n.id, e.decl.to)) continue;
      if (segs(e).some(([p, q]) => segHitsRect(p, q, shrink(n.box, 3)))) w("edge-through-node", e.decl.line, `edge ${e.id} passes through ${nm(n)}; add \`via X,Y\`, a side such as ${e.decl.from}.bottom, or move a node`, [e.id, n.id]);
    }
  }
  // edges that double back on themselves, or leave/enter a port the wrong way
  const NORM: Record<string, P> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
  for (const e of lay.edges) {
    if (e.decl.seq || e.pts.length < 2 || e.decl.from === e.decl.to) continue;
    const p = e.pts, n = p.length;
    const orth = e.style.route === "elbow" || e.style.route === "avoid";
    const out0 = (p[1][0] - p[0][0]) * NORM[e.fromSide][0] + (p[1][1] - p[0][1]) * NORM[e.fromSide][1];
    const in1 = (p[n - 1][0] - p[n - 2][0]) * -NORM[e.toSide][0] + (p[n - 1][1] - p[n - 2][1]) * -NORM[e.toSide][1];
    if (backtracks(p)) w("edge-backtrack", e.decl.line, `edge ${e.id} doubles back on itself; move a via point so the path keeps going forward`, [e.id]);
    else if (orth && (out0 <= 0 || in1 <= 0)) w("edge-backtrack", e.decl.line, `edge ${e.id} ${out0 <= 0 ? `leaves ${e.decl.from} against its ${e.fromSide} side` : `enters ${e.decl.to} against its ${e.toSide} side`}; move a via point or pick another side`, [e.id]);
  }
  // crossings between edges
  let crossings = 0;
  for (let i = 0; i < lay.edges.length; i++) for (let j = i + 1; j < lay.edges.length; j++) {
    const a = lay.edges[i], b = lay.edges[j];
    const shared = [a.decl.from, a.decl.to].some((x) => x === b.decl.from || x === b.decl.to);
    if (shared) continue;
    if (segs(a).some(([p, q]) => segs(b).some(([r, s]) => segCross(p, q, r, s)))) {
      crossings++;
      w("crossing", b.decl.line, `edge ${b.id} crosses edge ${a.id}`, [a.id, b.id], "info");
    }
  }
  // label collisions
  const labelled = lay.edges.filter((e) => e.label);
  for (let i = 0; i < labelled.length; i++) {
    const a = labelled[i];
    for (const z of zones) if (z.decl.label && z.decl.shape !== "legend") {
      const band = { x: z.box.x, y: z.box.y, w: textWidth(z.decl.label, z.style.font, z.style.fontsize) + 28, h: lineHeight(18) + 12 };
      if (overlap(a.label!, band, 2)) w("label-collision", a.decl.line, `label of ${a.id} covers the title of ${nm(z)}; try labelat=0.3`, [a.id, z.id]);
    }
    for (const n of obstacles) if (overlap(a.label!, n.box, 2)) w("label-collision", a.decl.line, `label of ${a.id} ("${a.decl.label}") overlaps ${nm(n)}; try labelat=0.3 or move a node`, [a.id, n.id]);
    for (let j = i + 1; j < labelled.length; j++) { const b = labelled[j]; if (overlap(a.label!, b.label!, 2)) w("label-collision", b.decl.line, `label of ${b.id} overlaps label of ${a.id}`, [a.id, b.id]); }
  }
  // text overflow in fixed-size nodes, and low-contrast text
  for (const n of leaves) {
    if (n.decl.shape === "image") continue; // an image's label is alt text, never drawn
    const s = n.style;
    if (n.decl.shape === "table" || n.decl.shape === "queue") {
      const g = lay.doc.header.grid;
      const askH = n.decl.size ? n.decl.size.h * g : s.h ? s.h * g : undefined;
      const fixedW = !!(n.decl.size || s.w);
      if (n.decl.shape === "table") {
        const m = tableMetrics(n.decl, s);
        if (fixedW && m.contentW > n.box.w) w("text-overflow", n.decl.line, `rows of ${nm(n)} need ${Math.round(m.contentW)}px but the table is ${n.box.w}px wide`, [n.id]);
        if (askH !== undefined && m.contentH > askH) w("text-overflow", n.decl.placeLine ?? n.decl.line, `${nm(n)} needs ${Math.round(m.contentH)}px for its rows but asks for ${askH}px; it grows to ${n.box.h}px`, [n.id]);
      } else {
        const m = queueMetrics(n.decl, s);
        if (fixedW && m.contentW > n.box.w) w("text-overflow", n.decl.line, `slots of ${nm(n)} need ${Math.round(m.contentW)}px but the queue is ${n.box.w}px wide`, [n.id]);
        const fit = Math.max(0, Math.floor((n.box.h - m.headH - 8) / m.slotH));
        if (fit < m.slots.length) w("text-overflow", n.decl.placeLine ?? n.decl.line, `${nm(n)} fits ${fit} of ${m.slots.length} slots at ${n.box.h}px tall`, [n.id]);
      }
    } else if (n.decl.size || s.w) {
      // Auto widths fit by construction. Centred text needs 6px each side; left-aligned text starts 14px in.
      const need = s.align === "left" ? 20 : 12;
      const subSize = Math.round(s.fontsize * 0.8);
      const lw = Math.max(0, ...n.lines.map((l) => textWidth(l, s.font, s.fontsize)));
      const sw = Math.max(0, ...(s.sub ? s.sub.split("\n") : []).map((l) => textWidth(l, s.font, subSize)));
      if (lw + need > n.box.w) w("text-overflow", n.decl.line, `label of ${nm(n)} is ${Math.round(lw)}px wide but the box is ${n.box.w}px`, [n.id]);
      else if (sw + need > n.box.w) w("text-overflow", n.decl.line, `subtitle of ${nm(n)} is ${Math.round(sw)}px wide but the box is ${n.box.w}px`, [n.id]);
    }
    const bg = s.fill === "none" ? "#ffffff" : s.fill;
    const c = contrast(s.color, bg);
    if (c !== undefined && c < 4.5) w("contrast", n.decl.line, `text in ${nm(n)} has contrast ${c.toFixed(1)}:1 (want 4.5:1)`, [n.id]);
  }
  // zone captions wrap to the content width; a word longer than that width widens the zone
  for (const z of zones) if (z.caption && z.captionW !== undefined) {
    const long = z.caption.find((l) => textWidth(l, z.style.font, ZONE_CAPTION) > z.captionW! + 0.5);
    if (long) w("text-overflow", z.decl.line, `caption of ${nm(z)} has "${long}", wider than its ${Math.round(z.captionW)}px content; the zone grows to fit`, [z.id]);
  }
  // field ports: many edges on one row and side squeeze together
  const rowUse = new Map<string, LEdge[]>();
  for (const e of lay.edges) for (const [node, field, side] of [[e.decl.from, e.decl.fromField, e.fromSide], [e.decl.to, e.decl.toField, e.toSide]] as const)
    if (field && (side === "left" || side === "right")) { const k = `${node}.${field}|${side}`; rowUse.set(k, [...(rowUse.get(k) ?? []), e]); }
  for (const [k, es] of rowUse) if (es.length > 3) {
    const [ref, side] = k.split("|");
    w("port-crowded", es[es.length - 1].decl.line, `${es.length} edges meet ${ref} on its ${side} side; point some at the table itself (header) or route some by the other side`, [ref.split(".")[0]]);
  }
  // collinear overlap between two edges' segments (the elbow nudge cannot always separate them)
  const segsOf = (e: LEdge) => e.pts.slice(1).map((q, i) => [e.pts[i], q] as [P, P]);
  const routedEdges = lay.edges.filter((e) => !e.decl.seq && e.pts.length > 1);
  for (let i = 0; i < routedEdges.length; i++) for (let j = i + 1; j < routedEdges.length; j++) {
    const A = routedEdges[i], B = routedEdges[j];
    const hit = segsOf(A).some(([a, b]) => segsOf(B).some(([c, d]) => {
      for (const k of [0, 1] as const) {
        const o = 1 - k; // k: the axis the segments run along
        if (Math.abs(a[o] - b[o]) > 0.5 || Math.abs(c[o] - d[o]) > 0.5 || Math.abs(a[o] - c[o]) > 1) continue;
        const lo = Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])), hi = Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k]));
        if (hi - lo > 16) return true;
      }
      return false;
    }));
    if (hit) w("edge-overlap", B.decl.line, `edge ${B.id} runs on top of edge ${A.id}; add a via point or change a side`, [A.id, B.id]);
  }
  if (!doc.header.title) w("a11y-title", 1, "add `title \"...\"`: screen readers announce it, and it names the diagram's point", [], "info");
  if (!doc.header.desc) w("a11y-desc", 1, "add `desc \"...\"` stating what the diagram shows; it goes into the SVG <desc>", [], "info");
  void crossings;
  return out.sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));
}

export function formatDiags(file: string, diags: Diag[]): string {
  return diags.map((d) => `${file}:${d.line}: ${d.severity} ${d.code}: ${d.message}`).join("\n");
}
