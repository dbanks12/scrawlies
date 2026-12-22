// Obstacle-avoiding orthogonal routing (`route=avoid`), after the libavoid approach
// (Wybrow, Marriott and Stuckey, "Orthogonal connector routing", 2009), simplified:
//   1. pad every obstacle by a margin;
//   2. build a sparse orthogonal grid from the padded boxes' edges, the midlines between them,
//      and the two port stubs;
//   3. shortest path over (grid point, heading) with a penalty per bend, never reversing;
//   4. after all edges are routed, nudge segments that share a channel apart.
// Deterministic: grid order and tie-breaking depend only on the input.
import type { Rect, Side } from "./types.ts";

type P = [number, number];
const NORMAL: Record<Side, P> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
const DIRS: P[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const dirIndex = (d: P) => DIRS.findIndex((x) => x[0] === d[0] && x[1] === d[1]);

export interface AvoidOptions { margin?: number; bendCost?: number }

/** Orthogonal path from port p0 (leaving along side s0) to port p1 (entering along s1) that
 *  stays clear of the padded obstacles. Returns undefined when no path exists. */
export function avoidRoute(p0: P, s0: Side, p1: P, s1: Side, obstacles: Rect[], opts: AvoidOptions = {}): P[] | undefined {
  const m = opts.margin ?? 14, bendCost = opts.bendCost ?? 40;
  const n0 = NORMAL[s0], n1 = NORMAL[s1];
  const a: P = [p0[0] + n0[0] * m, p0[1] + n0[1] * m];
  const b: P = [p1[0] + n1[0] * m, p1[1] + n1[1] * m];
  const pads = obstacles.map((r) => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m }));
  const inside = (x: number, y: number) => pads.some((r) => x > r.x + 0.5 && x < r.x + r.w - 0.5 && y > r.y + 0.5 && y < r.y + r.h - 0.5);

  // candidate coordinates: stubs, padded edges, and midlines between neighbouring values
  const coords = (base: number[]) => {
    const u = [...new Set(base.map((v) => Math.round(v * 2) / 2))].sort((p, q) => p - q);
    const mids: number[] = [];
    for (let i = 1; i < u.length; i++) if (u[i] - u[i - 1] > 2 * m) mids.push((u[i] + u[i - 1]) / 2);
    return [...new Set([...u, ...mids])].sort((p, q) => p - q);
  };
  const lo = 4 * m;
  const xs = coords([a[0], b[0], ...pads.flatMap((r) => [r.x, r.x + r.w]), Math.min(a[0], b[0], ...pads.map((r) => r.x)) - lo, Math.max(a[0], b[0], ...pads.map((r) => r.x + r.w)) + lo]);
  const ys = coords([a[1], b[1], ...pads.flatMap((r) => [r.y, r.y + r.h]), Math.min(a[1], b[1], ...pads.map((r) => r.y)) - lo, Math.max(a[1], b[1], ...pads.map((r) => r.y + r.h)) + lo]);
  const nx = xs.length, ny = ys.length;
  const ia = xs.indexOf(Math.round(a[0] * 2) / 2), ja = ys.indexOf(Math.round(a[1] * 2) / 2);
  const ib = xs.indexOf(Math.round(b[0] * 2) / 2), jb = ys.indexOf(Math.round(b[1] * 2) / 2);
  if (ia < 0 || ja < 0 || ib < 0 || jb < 0) return undefined;
  const isEnd = (i: number, j: number) => (i === ia && j === ja) || (i === ib && j === jb);
  const free = (i: number, j: number) => isEnd(i, j) || !inside(xs[i], ys[j]);
  const segFree = (i: number, j: number, i2: number, j2: number) => !inside((xs[i] + xs[i2]) / 2, (ys[j] + ys[j2]) / 2) || (isEnd(i, j) && isEnd(i2, j2));

  // Dijkstra over (point, heading) with a binary heap
  const N = nx * ny * 4;
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1);
  const heap: [number, number][] = [];
  const push = (d: number, s: number) => {
    heap.push([d, s]);
    let i = heap.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] < heap[i][0] || (heap[p][0] === heap[i][0] && heap[p][1] <= heap[i][1])) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        const less = (x: number, y: number) => heap[x][0] < heap[y][0] || (heap[x][0] === heap[y][0] && heap[x][1] < heap[y][1]);
        if (l < heap.length && less(l, s)) s = l;
        if (r < heap.length && less(r, s)) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]]; i = s;
      }
    }
    return top;
  };
  const sid = (i: number, j: number, d: number) => ((i * ny + j) << 2) | d;
  const d0 = dirIndex(n0), dEnd = dirIndex([-n1[0], -n1[1]] as P);
  const start = sid(ia, ja, d0);
  dist[start] = 0; push(0, start);
  let goal = -1;
  while (heap.length) {
    const [d, s] = pop();
    if (d > dist[s]) continue;
    const dir = s & 3, cell = s >> 2, i = Math.floor(cell / ny), j = cell % ny;
    if (i === ib && j === jb) { if (goal < 0 || d + (dir === dEnd ? 0 : bendCost) < dist[goal] + ((goal & 3) === dEnd ? 0 : bendCost)) goal = s; continue; }
    for (let nd = 0; nd < 4; nd++) {
      const [dx, dy] = DIRS[nd];
      if (dx === -DIRS[dir][0] && dy === -DIRS[dir][1]) continue; // no reversing
      const i2 = i + dx, j2 = j + dy;
      if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny || !free(i2, j2) || !segFree(i, j, i2, j2)) continue;
      const nd2 = d + Math.abs(xs[i2] - xs[i]) + Math.abs(ys[j2] - ys[j]) + (nd === dir ? 0 : bendCost);
      const t = sid(i2, j2, nd);
      if (nd2 < dist[t]) { dist[t] = nd2; prev[t] = s; push(nd2, t); }
    }
  }
  if (goal < 0) return undefined;
  const cells: P[] = [];
  for (let s = goal; s >= 0; s = prev[s]) { const c = s >> 2; cells.push([xs[Math.floor(c / ny)], ys[c % ny]]); }
  cells.reverse();
  return simplify([p0, ...cells, p1]);
}

/** Drop repeated and collinear interior points. */
export function simplify(pts: P[]): P[] {
  const out: P[] = [];
  for (const p of pts) {
    if (out.length && Math.abs(out[out.length - 1][0] - p[0]) < 0.5 && Math.abs(out[out.length - 1][1] - p[1]) < 0.5) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      if ((Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - p[0]) < 0.5) || (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - p[1]) < 0.5)) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

/** Spread segments that share a channel (same line, overlapping span) so they stay readable.
 *  Only interior segments move; the stubs at each port keep their position. */
export function nudge(paths: P[][], gap = 7): void {
  for (const vertical of [true, false]) {
    const segs: { path: number; i: number; at: number; lo: number; hi: number }[] = [];
    paths.forEach((pts, pi) => {
      for (let i = 1; i + 2 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        if (vertical ? Math.abs(a[0] - b[0]) > 0.5 : Math.abs(a[1] - b[1]) > 0.5) continue;
        const at = vertical ? a[0] : a[1];
        const [lo, hi] = vertical ? [Math.min(a[1], b[1]), Math.max(a[1], b[1])] : [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
        segs.push({ path: pi, i, at, lo, hi });
      }
    });
    const done = new Set<number>();
    segs.forEach((s, k) => {
      if (done.has(k)) return;
      const group = [k];
      for (let q = k + 1; q < segs.length; q++) {
        const t = segs[q];
        if (done.has(q) || Math.abs(t.at - s.at) > 1 || t.path === s.path) continue;
        if (group.some((g) => segs[g].lo < t.hi - 0.5 && t.lo < segs[g].hi - 0.5)) group.push(q);
      }
      if (group.length < 2) return;
      group.forEach((g, idx) => {
        done.add(g);
        const off = (idx - (group.length - 1) / 2) * gap, t = segs[g], pts = paths[t.path];
        for (const p of [pts[t.i], pts[t.i + 1]]) p[vertical ? 0 : 1] += off;
      });
    });
  }
}

const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1];
const unit = (v: P): P => (Math.abs(v[0]) > Math.abs(v[1]) ? [Math.sign(v[0]), 0] : Math.abs(v[1]) > 0.5 ? [0, Math.sign(v[1])] : [0, 0]);

/** Orthogonal path through explicit waypoints (`route=elbow` + `via`). Rules:
 *  - it leaves p0 along the source side's outward normal and enters p1 against the target's;
 *  - each leg first continues along the current heading, then turns (the classic elbow);
 *  - a leg that would reverse the previous segment turns first instead, or jogs through a
 *    midpoint, so the path never doubles back on itself;
 *  - waypoints are always visited exactly. */
export function orthoRoute(p0: P, s0: Side, via: P[], p1: P, s1: Side, stub = 20): P[] {
  const n0 = NORMAL[s0], d1: P = [-NORMAL[s1][0], -NORMAL[s1][1]];
  const pts: P[] = [p0];
  let heading: P = n0;
  const push = (p: P) => { const a = pts[pts.length - 1]; if (Math.abs(a[0] - p[0]) > 0.5 || Math.abs(a[1] - p[1]) > 0.5) { const d = unit(sub(p, a)); if (d[0] || d[1]) heading = d; pts.push(p); } };
  const reverses = (from: P, to: P) => { const d = unit(sub(to, from)); return d[0] === -heading[0] && d[1] === -heading[1] && (d[0] || d[1]); };
  // corner that continues along `axis` (0 = x, 1 = y) first
  const corner = (a: P, b: P, axis: 0 | 1): P => (axis === 0 ? [b[0], a[1]] : [a[0], b[1]]);
  const axisOf = (v: P): 0 | 1 => (v[0] !== 0 ? 0 : 1);
  const targets = [...via, p1];
  targets.forEach((b, i) => {
    let a = pts[pts.length - 1];
    const last = i === targets.length - 1;
    if (i === 0 && dot(sub(b, a), n0) <= 0.5) {
      // the first target is not ahead of the port: leave along the normal before turning
      push([a[0] + n0[0] * stub, a[1] + n0[1] * stub]); a = pts[pts.length - 1];
    }
    if (!last) {
      const h = axisOf(heading), c1 = corner(a, b, h), c2 = corner(a, b, (1 - h) as 0 | 1);
      const c = !reverses(a, c1) ? c1 : c2;
      push(c); push(b);
      return;
    }
    // final leg: the last segment must run along d1 into p1
    const ax = axisOf(d1), alongB = b[ax], alongA = a[ax], before = (alongB - alongA) * d1[ax] > 0.5;
    const c: P = ax === 1 ? [b[0], a[1]] : [a[0], b[1]];      // turn onto the approach line, then run along d1
    if (before && !reverses(a, c)) { push(c); push(b); return; }
    // jog: move along the approach axis to m, cross over to the approach line, then enter
    const m = before ? (alongA + alongB) / 2 : alongB - d1[ax] * stub;
    const j1: P = ax === 1 ? [a[0], m] : [m, a[1]], j2: P = ax === 1 ? [b[0], m] : [m, b[1]];
    if (reverses(a, j1)) {
      // the approach axis points back the way we came: step sideways first
      const side: P = ax === 1 ? [Math.sign(b[0] - a[0]) || 1, 0] : [0, Math.sign(b[1] - a[1]) || 1];
      push([a[0] + side[0] * stub, a[1] + side[1] * stub]);
      const a2 = pts[pts.length - 1];
      push(ax === 1 ? [a2[0], m] : [m, a2[1]]);
    } else push(j1);
    push(j2); push(b);
  });
  return simplifyCollinearForward(pts);
}

/** Merge straight runs (same direction) but never a reversal, so explicit points stay visible. */
function simplifyCollinearForward(pts: P[]): P[] {
  const out: P[] = [];
  for (const p of pts) {
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      const d1 = unit(sub(b, a)), d2 = unit(sub(p, b));
      if (d1[0] === d2[0] && d1[1] === d2[1] && (d1[0] || d1[1])) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

/** True when a polyline reverses on itself somewhere (a collinear U-turn). */
export function backtracks(pts: P[]): boolean {
  for (let i = 2; i < pts.length; i++) {
    const d1 = unit(sub(pts[i - 1], pts[i - 2])), d2 = unit(sub(pts[i], pts[i - 1]));
    const straight1 = pts[i - 1][0] === pts[i - 2][0] || pts[i - 1][1] === pts[i - 2][1];
    const straight2 = pts[i][0] === pts[i - 1][0] || pts[i][1] === pts[i - 1][1];
    if (straight1 && straight2 && (d1[0] || d1[1]) && d1[0] === -d2[0] && d1[1] === -d2[1]) return true;
  }
  return false;
}

/** Move middle legs off other edges' legs (scrawl-port report #11). `paths[i].movable` marks the
 *  paths whose middle legs may move; every path's legs count as things to avoid. A leg moves when
 *  it or one of its two neighbouring legs lies on another edge (moving a bend shortens or
 *  lengthens the fixed first and last legs). It tries shifts of ±gap, ±2gap ... ±12gap, nearest
 *  first, and takes the first that leaves it and both neighbours clear of every other leg and
 *  every obstacle, without reversing a neighbour. A leg with
 *  no such shift stays where it is (lint reports the overlap). Deterministic: legs are visited by
 *  axis, coordinate, path and index. Points are moved in place. */
export function resolveLanes(paths: { pts: P[]; movable: boolean }[], obstacles: Rect[], gap = 10): void {
  const NEAR = 3, MIN_OVERLAP = 8;
  type Leg = { path: number; i: number };
  const axisOf = (a: P, b: P): 0 | 1 | -1 => (Math.abs(a[0] - b[0]) < 0.5 ? 0 : Math.abs(a[1] - b[1]) < 0.5 ? 1 : -1); // 0 = vertical
  // does segment a-b run on top of any other path's segment?
  const clashes = (path: number, a: P, b: P): boolean => {
    const ax = axisOf(a, b);
    if (ax === -1) return false;
    const k = ax === 0 ? 1 : 0, o = ax === 0 ? 0 : 1; // k: along, o: across
    const lo = Math.min(a[k], b[k]), hi = Math.max(a[k], b[k]);
    return paths.some((q, qi) => qi !== path && q.pts.slice(1).some((d, j) => {
      const c = q.pts[j];
      if (axisOf(c, d) !== ax || Math.abs(c[o] - a[o]) > NEAR) return false;
      return Math.min(hi, Math.max(c[k], d[k])) - Math.max(lo, Math.min(c[k], d[k])) > MIN_OVERLAP;
    }));
  };
  const hitsBox = (a: P, b: P) => obstacles.some((r) => {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    return x0 < r.x + r.w - 2 && x1 > r.x + 2 && y0 < r.y + r.h - 2 && y1 > r.y + 2;
  });
  const legs: (Leg & { ax: 0 | 1; at: number })[] = [];
  paths.forEach((p, pi) => {
    if (!p.movable) return;
    for (let i = 1; i + 2 < p.pts.length; i++) {
      const ax = axisOf(p.pts[i], p.pts[i + 1]);
      if (ax !== -1) legs.push({ path: pi, i, ax, at: ax === 0 ? p.pts[i][0] : p.pts[i][1] });
    }
  });
  legs.sort((a, b) => a.ax - b.ax || a.at - b.at || a.path - b.path || a.i - b.i);
  for (const L of legs) {
    const pts = paths[L.path].pts, o = L.ax === 0 ? 0 : 1;
    const a = pts[L.i], b = pts[L.i + 1], prev = pts[L.i - 1], next = pts[L.i + 2];
    if (axisOf(a, b) !== L.ax || !(clashes(L.path, a, b) || clashes(L.path, prev, a) || clashes(L.path, b, next))) continue;
    const sign = (v: number) => (Math.abs(v) < 0.5 ? 0 : Math.sign(v));
    for (const k of Array.from({ length: 24 }, (_, j) => (j % 2 ? -1 : 1) * (Math.floor(j / 2) + 1))) {
      const c = a[o] + k * gap;
      const a2: P = [a[0], a[1]], b2: P = [b[0], b[1]];
      a2[o] = c; b2[o] = c;
      // neighbours keep their direction and length > 0
      if (sign(a2[o] - prev[o]) !== sign(a[o] - prev[o]) || sign(next[o] - b2[o]) !== sign(next[o] - b[o]) || sign(a2[o] - prev[o]) === 0 || sign(next[o] - b2[o]) === 0) continue;
      if (clashes(L.path, a2, b2) || clashes(L.path, prev, a2) || clashes(L.path, b2, next)) continue;
      if (hitsBox(a2, b2) || hitsBox(prev, a2) || hitsBox(b2, next)) continue;
      a[o] = c; b[o] = c;
      break;
    }
  }
}
