// Animation timeline. One model feeds both outputs: SMIL <animate> tracks for the animated
// SVG, and per-frame attribute values for GIF frames. Steps are discrete states with short fades.
import type { Doc } from "./types.ts";
import type { Layout, P } from "./layout.ts";
import { polylineLength, pointAt } from "./layout.ts";

export const FADE = 0.3;
const DIM = 0.18;

export interface Token { key: string; pts: P[]; start: number; end: number; colour: string; step: number }
export interface Timeline {
  total: number;
  starts: number[];                      // start time of each step
  opacity: Map<string, number[]>;        // element id -> opacity per step (index 0 = before step 1)
  flash: Map<string, number[]>;          // element id -> highlight 0/1 per step
  captions: string[];                    // caption per step
  tokens: Token[];
}

/** Build the per-step state. Elements named in a `show` are hidden until that step. */
export function timeline(doc: Doc, lay: Layout): Timeline | undefined {
  if (!doc.steps.length) return undefined;
  const nodeIds = [...lay.nodes.keys()], edgeIds = lay.edges.map((e) => e.id);
  const ids = [...nodeIds, ...edgeIds];
  const n = doc.steps.length;
  // own visibility per state (state 0 = before step 1, state k = during step k)
  const own = new Map<string, boolean[]>();
  for (const id of ids) {
    const firstShow = doc.steps.findIndex((s) => s.actions.some((a) => a.verb === "show" && a.ids.includes(id)));
    let vis = firstShow < 0;
    const arr = [vis];
    doc.steps.forEach((s) => {
      for (const a of s.actions) {
        if (a.verb === "show" && a.ids.includes(id)) vis = true;
        if (a.verb === "hide" && a.ids.includes(id)) vis = false;
      }
      arr.push(vis);
    });
    own.set(id, arr);
  }
  // effective visibility: ancestors visible, and for edges both endpoints visible
  const eff = (id: string, k: number): boolean => {
    if (!own.get(id)?.[k]) return false;
    const node = doc.nodes.get(id);
    if (node) return node.parent ? eff(node.parent, k) : true;
    const e = lay.edges.find((x) => x.id === id)!;
    return eff(e.decl.from, k) && eff(e.decl.to, k);
  };
  const focusOf = (k: number): Set<string> | undefined => {
    if (k === 0) return undefined;
    const acts = doc.steps[k - 1].actions;
    if (!acts.some((a) => a.verb === "focus")) return undefined;
    // focus also keeps whatever the step flashes or moves a token along
    const f = acts.flatMap((a) => (a.verb === "focus" || a.verb === "flash" ? a.ids : a.verb === "token" ? a.edges : []));
    const set = new Set<string>();
    const addUp = (id: string) => { set.add(id); const p = doc.nodes.get(id)?.parent; if (p) addUp(p); };
    const addDown = (id: string) => { set.add(id); for (const c of doc.nodes.get(id)?.children ?? []) addDown(c); };
    for (const id of f) { addUp(id); addDown(id); const e = lay.edges.find((x) => x.id === id); if (e) { addUp(e.decl.from); addUp(e.decl.to); } }
    return set;
  };
  const opacity = new Map<string, number[]>();
  const flash = new Map<string, number[]>();
  for (const id of ids) {
    const o: number[] = [];
    for (let k = 0; k <= n; k++) {
      const f = focusOf(k);
      o.push(eff(id, k) ? (f && !f.has(id) ? DIM : 1) : 0);
    }
    opacity.set(id, o);
  }
  doc.steps.forEach((s, i) => {
    for (const a of s.actions) if (a.verb === "flash") for (const id of a.ids) {
      const arr = flash.get(id) ?? new Array(n + 1).fill(0);
      arr[i + 1] = 1; flash.set(id, arr);
    }
  });
  const starts: number[] = [];
  let t = 0;
  for (const s of doc.steps) { starts.push(t); t += s.dur; }
  const tokens: Token[] = [];
  doc.steps.forEach((s, i) => {
    s.actions.forEach((a, j) => {
      if (a.verb !== "token") return;
      const pts: P[] = [];
      for (const id of a.edges) {
        const e = lay.edges.find((x) => x.id === id);
        if (!e || !e.pts.length) continue;
        for (const p of e.pts) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.5) pts.push(p);
      }
      if (pts.length < 2) return;
      const firstEdge = lay.edges.find((x) => x.id === a.edges[0]);
      const c = a.props.color ?? (a.classes[0] ? a.classes[0] : undefined);
      tokens.push({ key: `t${i}-${j}`, pts, start: starts[i] + FADE, end: starts[i] + s.dur - 0.15, colour: c ?? firstEdge?.style.stroke ?? "#e03131", step: i + 1 });
    });
  });
  const captions = doc.steps.map((s) => {
    const say = s.actions.find((a) => a.verb === "say");
    return say && say.verb === "say" ? say.text : s.name;
  });
  return { total: t, starts, opacity, flash, captions, tokens };
}

/** Value of a per-step track at time t, with a linear fade at the start of each step. */
export function valueAt(tl: Timeline, track: number[], t: number): number {
  let k = 0;
  while (k < tl.starts.length && t >= tl.starts[k]) k++;
  // k = state index (0 before step 1). Fade from previous state over FADE seconds.
  if (k === 0) return track[0];
  const since = t - tl.starts[k - 1];
  if (since < FADE) { const a = track[k - 1], b = track[k]; return a + (b - a) * (since / FADE); }
  return track[k];
}

/** SMIL values/keyTimes for a per-step track. Returns undefined if constant. */
export function smil(tl: Timeline, track: number[]): { values: string; keyTimes: string } | undefined {
  if (track.every((v) => v === track[0])) return undefined;
  const T = tl.total, kt: number[] = [], vs: number[] = [];
  const push = (t: number, v: number) => { kt.push(Math.min(1, Math.max(0, t / T))); vs.push(v); };
  tl.starts.forEach((s, i) => { push(s, track[i]); push(Math.min(s + FADE, T), track[i + 1]); });
  push(T, track[track.length - 1]);
  for (let i = 1; i < kt.length; i++) if (kt[i] < kt[i - 1]) kt[i] = kt[i - 1];
  return { values: vs.map((v) => +v.toFixed(3)).join(";"), keyTimes: kt.map((v) => +v.toFixed(4)).join(";") };
}

export function tokenAt(tok: Token, t: number): P | undefined {
  if (t < tok.start || t > tok.end) return undefined;
  const f = (t - tok.start) / (tok.end - tok.start);
  return pointAt(tok.pts, EASE(f));
}

export const tokenLength = (tok: Token) => polylineLength(tok.pts);

/** cubic-bezier(x1,y1,x2,y2) easing, the same curve SMIL uses for keySplines. */
export function bezier(x1: number, y1: number, x2: number, y2: number) {
  const c = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  return (x: number) => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (c(x1, x2, m) < x) lo = m; else hi = m; }
    return c(y1, y2, (lo + hi) / 2);
  };
}
export const EASE_SPLINE = "0.45 0 0.55 1";
const EASE = bezier(0.45, 0, 0.55, 1);
