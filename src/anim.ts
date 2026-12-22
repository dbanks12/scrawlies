// Animation timeline. One model feeds both outputs: SMIL <animate> tracks for the animated
// SVG, and per-frame attribute values for GIF frames. Steps are discrete states with short fades.
//
// Per state (0 = before step 1, k = during step k) every element has:
//   - visibility: shown | ghost (not yet shown, under `reveal ghost`) | hidden
//   - opacity: 1, DIM when another element has focus, GHOST, or 0
//   - a style variant: `set` switches an element to a restyled copy from that step on
// `flash` draws a coloured halo for one step. Every effect is an opacity track, so SMIL and
// GIF frames cannot disagree.
import type { Doc, Props } from "./types.ts";
import type { Layout, P } from "./layout.ts";
import { pointAt } from "./layout.ts";
import { colour, HIGHLIGHT } from "./style.ts";

export const FADE = 0.3;
export const DIM = 0.18;
export const GHOST = 0.13;

export interface Token { key: string; pts: P[]; start: number; end: number; colour: string; step: number }
export interface Variant { props: Props; classes: string[] }
export interface Flash { id: string; colour: string; track: number[] }
export interface Timeline {
  total: number;
  fade: number;                          // seconds; scaled down for short steps
  starts: number[];                      // start time of each step
  durs: number[];
  opacity: Map<string, number[]>;        // element id -> opacity per state
  final: Map<string, number>;            // element id -> opacity in the final view (no focus dimming)
  variants: Map<string, Variant[]>;      // element id -> restyled variants (index 1..); base is index 0
  variantAt: Map<string, number[]>;      // element id -> active variant per state
  flashes: Flash[];
  captions: string[];
  tokens: Token[];
  /** Elements that switch instantly at step boundaries, with no fade (images). */
  discrete: Set<string>;
}

type Vis = 0 | 1 | 2; // 0 hidden, 1 ghost, 2 shown

/** Colour for a token or flash: explicit color=, else the first class (palette or user style stroke). */
function pickColour(doc: Doc, props: Props, classes: string[], fallback: string): string {
  if (props.color) return colour(props.color, "stroke");
  for (const c of classes) {
    const st = doc.styles[c];
    if (st?.props.stroke) return colour(st.props.stroke, "stroke");
    if (st?.props.color) return colour(st.props.color, "stroke");
    const pal = colour(c, "stroke");
    if (pal !== c) return pal;
    for (const cc of st?.classes ?? []) { const p = colour(cc, "stroke"); if (p !== cc) return p; }
  }
  return fallback;
}

export function timeline(doc: Doc, lay: Layout): Timeline | undefined {
  if (!doc.steps.length) return undefined;
  const ghostMode = doc.header.reveal === "ghost";
  const edgeById = new Map(lay.edges.map((e) => [e.id, e]));
  const ids = [...lay.nodes.keys(), ...lay.edges.map((e) => e.id)];
  const n = doc.steps.length;
  // Images never ghost and never fade, so two stacked screens are never visible together.
  const discrete = new Set([...doc.nodes.values()].filter((d) => d.shape === "image").map((d) => d.id));
  // Legends explain the whole diagram, so focus never dims them.
  const legends = new Set([...doc.nodes.values()].filter((d) => d.shape === "legend").map((d) => d.id));

  // own visibility per state
  const own = new Map<string, Vis[]>();
  for (const id of ids) {
    const shownLater = doc.steps.some((s) => s.actions.some((a) => a.verb === "show" && a.ids.includes(id)));
    let v: Vis = shownLater ? (ghostMode && !discrete.has(id) ? 1 : 0) : 2;
    const arr: Vis[] = [v];
    for (const s of doc.steps) {
      for (const a of s.actions) {
        if (a.verb === "show" && a.ids.includes(id)) v = 2;
        if (a.verb === "hide" && a.ids.includes(id)) v = 0;
      }
      arr.push(v);
    }
    own.set(id, arr);
  }
  // effective visibility: the weakest of the element, its ancestors, and (for edges) both ends
  const eff = (id: string, k: number): Vis => {
    let v = own.get(id)?.[k] ?? 2;
    const node = doc.nodes.get(id);
    if (node?.parent) v = Math.min(v, eff(node.parent, k)) as Vis;
    const e = edgeById.get(id);
    if (e && !node) v = Math.min(v, eff(e.decl.from, k), eff(e.decl.to, k)) as Vis;
    return v === 1 && discrete.has(id) ? 0 : v;
  };
  const focusOf = (k: number): Set<string> | undefined => {
    if (k === 0) return undefined;
    const acts = doc.steps[k - 1].actions;
    if (!acts.some((a) => a.verb === "focus")) return undefined;
    // focus also keeps whatever the step flashes, restyles, or moves a token along
    const f = acts.flatMap((a) => (a.verb === "token" ? a.edges : a.verb === "say" || a.verb === "hide" ? [] : a.ids));
    const set = new Set<string>();
    const addUp = (id: string) => { set.add(id); const p = doc.nodes.get(id)?.parent; if (p) addUp(p); };
    const addDown = (id: string) => { set.add(id); for (const c of doc.nodes.get(id)?.children ?? []) addDown(c); };
    for (const id of f) { addUp(id); addDown(id); const e = edgeById.get(id); if (e) { addUp(e.decl.from); addUp(e.decl.to); } }
    return set;
  };
  const opacity = new Map<string, number[]>();
  for (const id of ids) {
    const o: number[] = [];
    for (let k = 0; k <= n; k++) {
      const v = eff(id, k), f = focusOf(k);
      o.push(v === 0 ? 0 : v === 1 ? GHOST : f && !f.has(id) && !legends.has(id) ? DIM : 1);
    }
    opacity.set(id, o);
  }
  // the final view keeps visibility and restyles, but drops per-step effects (focus, flash, tokens)
  const final = new Map(ids.map((id) => { const v = eff(id, n); return [id, v === 0 ? 0 : v === 1 ? GHOST : 1] as [string, number]; }));

  // `set` restyles persist from their step on; each distinct accumulated style is one variant
  const variants = new Map<string, Variant[]>(), variantAt = new Map<string, number[]>();
  for (const id of ids) {
    let cur: Variant = { props: {}, classes: [] };
    const list: Variant[] = [], at: number[] = [0];
    for (const s of doc.steps) {
      for (const a of s.actions) if (a.verb === "set" && a.ids.includes(id)) cur = { props: { ...cur.props, ...a.props }, classes: [...cur.classes, ...a.classes] };
      if (!cur.classes.length && !Object.keys(cur.props).length) { at.push(0); continue; }
      const key = JSON.stringify(cur);
      let i = list.findIndex((v) => JSON.stringify(v) === key);
      if (i < 0) { list.push(cur); i = list.length - 1; }
      at.push(i + 1);
    }
    if (list.length) { variants.set(id, list); variantAt.set(id, at); }
  }

  // flashes: one halo per (element, colour)
  const flashes: Flash[] = [];
  doc.steps.forEach((s, i) => {
    for (const a of s.actions) if (a.verb === "flash") for (const id of a.ids) {
      const c = pickColour(doc, a.props, a.classes, HIGHLIGHT);
      let f = flashes.find((x) => x.id === id && x.colour === c);
      if (!f) { f = { id, colour: c, track: new Array(n + 1).fill(0) }; flashes.push(f); }
      f.track[i + 1] = 1;
    }
  });

  const starts: number[] = [], durs = doc.steps.map((s) => s.dur);
  let t = 0;
  for (const d of durs) { starts.push(t); t += d; }
  const fade = Math.min(FADE, Math.min(...durs) / 3);
  const tokens: Token[] = [];
  doc.steps.forEach((s, i) => {
    s.actions.forEach((a, j) => {
      if (a.verb !== "token") return;
      const pts: P[] = [];
      for (const id of a.edges) {
        const e = edgeById.get(id);
        if (!e || !e.pts.length) continue;
        for (const p of e.pts) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.5) pts.push(p);
      }
      if (pts.length < 2) return;
      const first = edgeById.get(a.edges[0]);
      const start = starts[i] + fade;
      const end = Math.max(start + 0.01, starts[i] + s.dur - Math.min(0.15, s.dur * 0.1));
      tokens.push({ key: `t${i}-${j}`, pts, start, end, colour: pickColour(doc, a.props, a.classes, first?.style.stroke ?? "#e03131"), step: i + 1 });
    });
  });
  const captions = doc.steps.map((s) => {
    const say = s.actions.find((a) => a.verb === "say");
    return say && say.verb === "say" ? say.text : s.name;
  });
  return { total: t, fade, starts, durs, opacity, final, variants, variantAt, flashes, captions, tokens, discrete };
}

/** State index at time t (0 before step 1). */
export function stateAt(tl: Timeline, t: number): number {
  let k = 0;
  while (k < tl.starts.length && t >= tl.starts[k]) k++;
  return k;
}

/** Value of a per-state track at time t, with a linear fade at the start of each step
 *  (or an instant switch, for a discrete track). */
export function valueAt(tl: Timeline, track: number[], t: number, discrete = false): number {
  const k = stateAt(tl, t);
  if (k === 0 || discrete) return track[k];
  const since = t - tl.starts[k - 1];
  if (since < tl.fade) { const a = track[k - 1], b = track[k]; return a + (b - a) * (since / tl.fade); }
  return track[k];
}

/** SMIL values/keyTimes for a per-state track. Returns undefined if constant. A discrete track
 *  (for calcMode="discrete") holds each step's value from the step's start; state 0 never shows,
 *  because step 1 starts at time 0. */
export function smil(tl: Timeline, track: number[], discrete = false): { values: string; keyTimes: string } | undefined {
  if (discrete) {
    const vs = track.slice(1);
    if (vs.every((v) => v === vs[0])) return undefined;
    return { values: vs.map((v) => +v.toFixed(3)).join(";"), keyTimes: tl.starts.map((s) => +(s / tl.total).toFixed(5)).join(";") };
  }
  if (track.every((v) => v === track[0])) return undefined;
  const T = tl.total, kt: number[] = [], vs: number[] = [];
  const push = (t: number, v: number) => { kt.push(Math.min(1, Math.max(0, t / T))); vs.push(v); };
  tl.starts.forEach((s, i) => { push(s, track[i]); push(Math.min(s + tl.fade, T), track[i + 1]); });
  push(T, track[track.length - 1]);
  for (let i = 1; i < kt.length; i++) if (kt[i] < kt[i - 1]) kt[i] = kt[i - 1];
  return { values: vs.map((v) => +v.toFixed(3)).join(";"), keyTimes: kt.map((v) => +v.toFixed(5)).join(";") };
}

export function tokenAt(tok: Token, t: number): P | undefined {
  if (t < tok.start || t > tok.end) return undefined;
  const f = (t - tok.start) / (tok.end - tok.start);
  return pointAt(tok.pts, EASE(f));
}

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
