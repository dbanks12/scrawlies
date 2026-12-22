// Browser player with four modes:
//   playing  – the SMIL animation loops
//   paused   – held on one moment; the slider scrubs
//   stepping – Prev/Next play exactly one step's animation, then hold at its end state
//   final    – the static end state (what `--static` and PNG export show)
// The player keeps the SVG's SMIL clock paused and sets its time every frame from its own clock
// (elapsed × speed), so playback speed works and Prev/Next stop exactly at a step's end. What you
// see in every mode is the same timeline the GIF exporter samples. Images use discrete SMIL
// tracks, so setting the time switches screens exactly at step boundaries.
import { compile, parse, resolveAssets, sameOriginOnly, urlAssetResolver } from "./index.ts";
import { hash } from "./render.ts";
import { iconSvg, RATES } from "./icons.ts";
import type { AssetResult, Diag, ResolveAsset } from "./types.ts";

export type PlayerMode = "playing" | "paused" | "stepping" | "final";
export interface PlayerOptions {
  /** Show the control bar. Default true when the diagram has steps. */
  controls?: boolean;
  /** Initial mode. Default "playing", or "final" when the user prefers reduced motion. */
  start?: "playing" | "stepping" | "final";
  /** Base URL for image srcs: the .scrawl file's URL. Default: the page's base URL. */
  assetBase?: string;
  /** Custom image resolver. Replaces assetBase. */
  resolveAsset?: ResolveAsset;
  /** Prefix for the SVG's internal ids. Default: unique per mounted player, so two players of
   *  the same diagram on one page never share ids. */
  idPrefix?: string;
  /** @internal Image load state; <scrawl-diagram> keeps it across redraws. */
  assetWatch?: AssetWatch;
}

/** Resolve a diagram's images once, for every view of it. */
export function browserAssets(source: string, opts: { assetBase?: string; resolveAsset?: ResolveAsset }): Map<string, AssetResult> {
  const page = typeof document !== "undefined" ? document.baseURI : undefined;
  // a relative assetBase ("/docs/x.scrawl", "../d/") is relative to the page
  const base = opts.assetBase !== undefined && page ? new URL(opts.assetBase, page).href : opts.assetBase ?? page;
  const resolve = opts.resolveAsset ?? (base ? urlAssetResolver(base) : undefined);
  // Browsers fetch only same-origin images, whatever resolver the page passes.
  return resolveAssets(parse(source), resolve ? sameOriginOnly(resolve) : undefined);
}

/** Image load state that outlives one view: hrefs that failed, and hrefs with a probe in flight. */
export interface AssetWatch { failed: Set<string>; pending: Set<string> }
export const assetWatch = (): AssetWatch => ({ failed: new Set(), pending: new Set() });

/** Browsers load images themselves, so lint cannot see a missing one. This probes each linked
 *  image in `root`. On a failure it shows the image's placeholder and dispatches a
 *  `scrawl-asset-error` event ({ src, href }) on `host`, once per failure. Call it again whenever
 *  the SVG is replaced: a failed image is probed again, and if it loads now, its placeholder
 *  hides and the image reloads. */
export function watchAssets(host: HTMLElement, root: ParentNode, state: AssetWatch = assetWatch()): void {
  if (typeof Image === "undefined") return;
  const images = (href: string) => [...root.querySelectorAll("image[data-src]")].filter((img) => img.getAttribute("href") === href);
  const placeholders = (href: string) => images(href).flatMap((img) => [...root.querySelectorAll(`[data-scrawl-placeholder="${img.id}"]`)]);
  const seen = new Set<string>();
  // Refused images (cross-origin) were never fetched: report each once, with the reason.
  for (const g of root.querySelectorAll("[data-scrawl-refused]")) {
    const href = g.getAttribute("data-href")!, src = g.getAttribute("data-scrawl-refused")!, reason = g.getAttribute("data-reason")!;
    const key = `refused:${href}`;
    if (state.failed.has(key)) continue;
    state.failed.add(key);
    host.dispatchEvent(new CustomEvent("scrawl-asset-error", { bubbles: true, detail: { src, href, reason } }));
  }
  for (const img of root.querySelectorAll("image[data-src]")) {
    const href = img.getAttribute("href")!, src = img.getAttribute("data-src")!;
    if (seen.has(href)) continue;
    seen.add(href);
    if (state.failed.has(href)) for (const ph of placeholders(href)) ph.removeAttribute("display");
    if (state.pending.has(href)) continue;
    state.pending.add(href);
    const probe = new Image();
    probe.onload = () => {
      state.pending.delete(href);
      if (!state.failed.delete(href)) return;
      // recovered: hide the placeholders and make the SVG load the image again
      for (const ph of placeholders(href)) ph.setAttribute("display", "none");
      for (const im of images(href)) im.setAttribute("href", href);
    };
    probe.onerror = () => {
      state.pending.delete(href);
      for (const ph of placeholders(href)) ph.removeAttribute("display");
      if (state.failed.has(href)) return; // still failing: already reported
      state.failed.add(href);
      host.dispatchEvent(new CustomEvent("scrawl-asset-error", { bubbles: true, detail: { src, href, reason: "load failed" } }));
    };
    probe.src = href;
  }
}
export interface Player {
  readonly mode: PlayerMode;
  readonly step: number;          // 0 before step 1, else 1..steps
  readonly steps: number;
  readonly diags: Diag[];
  play(): void; pause(): void; next(): void; prev(): void; final(): void; seek(seconds: number): void;
  readonly speed: number;
  setSpeed(rate: number): void;
  destroy(): void;
}

// The bar never reflows between modes: no wrapping, fixed-width buttons, and a label that
// truncates instead of growing.
const BAR = "display:flex;align-items:center;gap:6px;flex-wrap:nowrap;padding:6px 2px 0;font:13px system-ui,sans-serif;color:#495057;min-width:0";
const BTN = "display:grid;place-items:center;color:#1e1e1e;border:1.5px solid #1e1e1e;background:#fff;border-radius:6px;padding:0;width:34px;height:30px;flex:none;cursor:pointer";
const SEL = "font:inherit;color:#1e1e1e;border:1.5px solid #1e1e1e;background:#fff;border-radius:6px;height:30px;width:4.6em;flex:none;cursor:pointer";
const LABEL = "flex:0 1 22ch;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";

let instances = 0;

export function mountPlayer(host: HTMLElement, source: string, opts: PlayerOptions = {}): Player {
  const assets = browserAssets(source, opts);
  const watch = opts.assetWatch ?? assetWatch();
  const idPrefix = opts.idPrefix ?? `scrawl-p${++instances}-${hash(source).toString(36)}`;
  const animated = compile(source, { mode: "animated", assets, idPrefix });
  const steps = animated.doc.steps;
  let big = false;   // fullscreen or the CSS "expanded" fallback: the diagram fits the viewport
  const fit = (svg: SVGSVGElement | null) => { if (svg) { svg.removeAttribute("width"); svg.removeAttribute("height"); svg.style.width = "100%"; svg.style.height = big ? "100%" : "auto"; svg.style.display = "block"; } return svg; };
  if (!steps.length) {
    host.innerHTML = animated.svg;
    fit(host.querySelector("svg"));
    watchAssets(host, host, watch);
    const none = () => {};
    return { mode: "final", step: 0, steps: 0, diags: animated.diags, speed: 1, setSpeed: none, play: none, pause: none, next: none, prev: none, final: none, seek: none, destroy: () => { host.innerHTML = ""; } };
  }
  const finalSvg = compile(source, { mode: "static", assets, idPrefix }).svg;
  const starts: number[] = [];
  let acc = 0;
  for (const s of steps) { starts.push(acc); acc += s.dur; }
  const total = acc;
  const stepAt = (t: number) => { let k = 0; while (k < starts.length && t >= starts[k]) k++; return k; };

  host.innerHTML = `<div data-scrawl-stage></div>`;
  const stage = host.firstElementChild as HTMLElement;
  let svg: SVGSVGElement | null = null;
  let mode: PlayerMode = "paused", cur = 0, stopAt = -1, raf = 0, t = 0, rate = 1, last = 0;
  const load = (which: "animated" | "final") => {
    stage.innerHTML = which === "animated" ? animated.svg : finalSvg;
    svg = fit(stage.querySelector("svg"));
    if (which === "animated" && svg) { svg.pauseAnimations(); svg.setCurrentTime(t); }
    watchAssets(host, stage, watch);
  };
  const setT = (x: number) => { t = x; svg?.setCurrentTime(t); };
  const time = () => (mode !== "final" ? t : total);

  // ---- controls ------------------------------------------------------------------
  const showControls = opts.controls ?? true;
  let bar: HTMLElement | undefined, btnPlay: HTMLButtonElement, btnFull: HTMLButtonElement, range: HTMLInputElement, label: HTMLElement, speed: HTMLSelectElement;
  if (showControls) {
    bar = document.createElement("div");
    bar.setAttribute("style", BAR);
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Diagram animation");
    const b = (a: string, label: string, icon: Parameters<typeof iconSvg>[0]) => `<button type="button" data-a="${a}" style="${BTN}" aria-label="${label}" title="${label}">${iconSvg(icon)}</button>`;
    bar.innerHTML = b("prev", "Previous step (←)", "prev") + b("play", "Play (Space)", "play") + b("next", "Next step (→)", "next") + b("final", "Final view (End)", "final")
      + `<input type="range" min="0" max="${total}" step="0.05" value="0" aria-label="Time" style="flex:1 1 auto;min-width:40px">`
      + `<span data-label aria-live="polite" style="${LABEL}"></span>`
      + `<select data-speed aria-label="Playback speed" title="Playback speed" style="${SEL}">${RATES.map((r) => `<option value="${r}"${r === 1 ? " selected" : ""}>${r}×</option>`).join("")}</select>`
      + b("full", "Fullscreen (f)", "full");
    host.appendChild(bar);
    btnPlay = bar.querySelector('[data-a="play"]')!;
    btnFull = bar.querySelector('[data-a="full"]')!;
    range = bar.querySelector("input")!;
    label = bar.querySelector("[data-label]")!;
    speed = bar.querySelector("[data-speed]")!;
    speed.addEventListener("change", () => { rate = Number(speed.value); });
    bar.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest("button")?.dataset.a;
      if (a === "prev") api.prev(); else if (a === "next") api.next(); else if (a === "final") api.final();
      else if (a === "full") toggleFull();
      else if (a === "play") (mode === "playing" ? api.pause() : api.play());
    });
    range.addEventListener("input", () => api.seek(Number(range.value)));
  }
  const sync = () => {
    if (!bar) return;
    const t = time();
    const fullLabel = big ? "Exit fullscreen (f)" : "Fullscreen (f)", playLabel = mode === "playing" ? "Pause (Space)" : "Play (Space)";
    if (btnFull.getAttribute("aria-label") !== fullLabel) { btnFull.innerHTML = iconSvg(big ? "exitFull" : "full"); btnFull.setAttribute("aria-label", fullLabel); btnFull.title = fullLabel; }
    if (btnPlay.getAttribute("aria-label") !== playLabel) { btnPlay.innerHTML = iconSvg(mode === "playing" ? "pause" : "play"); btnPlay.setAttribute("aria-label", playLabel); btnPlay.title = playLabel; }
    if (speed.value !== String(rate)) speed.value = String(rate);
    range.value = String(t);
    const k = mode === "final" ? steps.length : mode === "stepping" ? cur : stepAt(t);
    label.textContent = mode === "final" ? "final view" : k === 0 ? `0/${steps.length}` : `${k}/${steps.length} · ${steps[k - 1].name}`;
  };
  const tick = (now: number) => {
    raf = 0;
    if (!svg) return;
    const dt = Math.min(0.25, Math.max(0, (now - last) / 1000)) * rate;
    last = now;
    if (mode === "playing") setT((t + dt) % total);
    else if (mode === "stepping" && stopAt >= 0) { const x = Math.min(stopAt, t + dt); setT(x); if (x >= stopAt) stopAt = -1; }
    sync();
    if (mode === "playing" || stopAt >= 0) raf = requestAnimationFrame(tick);
  };
  const run = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  const ensureAnimated = () => { if (mode === "final" || !svg) load("animated"); };
  const playStep = (k: number) => {
    ensureAnimated();
    cur = Math.max(1, Math.min(steps.length, k));
    mode = "stepping";
    setT(starts[cur - 1]);
    stopAt = starts[cur - 1] + steps[cur - 1].dur - 0.02;
    run();
  };

  // ---- fullscreen ---------------------------------------------------------------
  // Try the Fullscreen API on the host. Where it is missing or rejected (an iframe without
  // allow="fullscreen", iPhone Safari), fall back to a fixed, viewport-sized "expanded" mode.
  // Both modes lay the diagram out the same way, and exit restores every inline style exactly.
  type FsHost = HTMLElement & { webkitRequestFullscreen?: () => void };
  type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
  const fsDoc = document as FsDoc;
  let kind: "" | "native" | "css" = "", savedHost: string | null = null, savedStage: string | null = null;
  const fsElement = () => document.fullscreenElement ?? fsDoc.webkitFullscreenElement ?? null;
  const enterBig = (k: "native" | "css") => {
    if (kind) return;
    kind = k; big = true;
    savedHost = host.getAttribute("style"); savedStage = stage.getAttribute("style");
    host.style.cssText += ";display:flex;flex-direction:column;background:#fff;overflow:auto;box-sizing:border-box;padding:8px 12px"
      + (k === "css" ? ";position:fixed;inset:0;z-index:2147483647;width:100vw;height:100vh" : ";width:100%;height:100%");
    stage.style.cssText += ";flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center";
    fit(svg); sync();
  };
  const exitBig = () => {
    if (!kind) return;
    kind = ""; big = false;
    if (!savedHost) host.removeAttribute("style"); else host.setAttribute("style", savedHost);
    if (!savedStage) stage.removeAttribute("style"); else stage.setAttribute("style", savedStage);
    fit(svg); sync();
  };
  const onFsChange = () => { if (kind === "native" && fsElement() !== host) exitBig(); };
  const onEsc = (e: KeyboardEvent) => { if (e.key === "Escape" && kind === "css") exitBig(); };
  document.addEventListener("fullscreenchange", onFsChange);
  document.addEventListener("webkitfullscreenchange", onFsChange);
  document.addEventListener("keydown", onEsc);
  const toggleFull = () => {
    if (kind === "css") return exitBig();
    if (kind === "native" || fsElement() === host) return void (document.exitFullscreen ?? fsDoc.webkitExitFullscreen)?.call(document);
    const h = host as FsHost, req = h.requestFullscreen ?? h.webkitRequestFullscreen;
    if (!req) return enterBig("css");
    // Lay out first so the fullscreen frame never flashes the embedded size.
    enterBig("native");
    let res: unknown;
    try { res = req.call(host); } catch { res = Promise.reject(); }
    Promise.resolve(res).then(() => host.focus({ preventScroll: true }), () => { exitBig(); enterBig("css"); });
  };

  const api: Player = {
    get mode() { return mode; },
    get step() { return mode === "final" ? steps.length : mode === "stepping" ? cur : stepAt(time()); },
    steps: steps.length,
    diags: animated.diags,
    play() { ensureAnimated(); stopAt = -1; mode = "playing"; run(); },
    pause() { if (!svg || mode === "final") return; stopAt = -1; mode = "paused"; sync(); },
    next() { playStep((mode === "final" ? 0 : api.step) + 1); },
    prev() { playStep((mode === "final" ? steps.length + 1 : api.step) - 1); },
    final() { stopAt = -1; mode = "final"; load("final"); sync(); },
    seek(x: number) { ensureAnimated(); stopAt = -1; mode = "paused"; setT(Math.max(0, Math.min(total, x))); sync(); },
    get speed() { return rate; },
    setSpeed(r: number) { if (r > 0) { rate = r; sync(); } },
    destroy() {
      if (raf) cancelAnimationFrame(raf); host.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFsChange); document.removeEventListener("webkitfullscreenchange", onFsChange); document.removeEventListener("keydown", onEsc);
      if (kind === "native" && fsElement() === host) void document.exitFullscreen?.();
      exitBig();
       host.innerHTML = "";
    },
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === "ArrowRight") api.next(); else if (e.key === "ArrowLeft") api.prev();
    else if (e.key === " ") (mode === "playing" ? api.pause() : api.play());
    else if (e.key === "f" || e.key === "F") toggleFull();
    else if (e.key === ">" || e.key === "<") { const i = RATES.indexOf(rate), j = Math.max(0, Math.min(RATES.length - 1, (i < 0 ? RATES.indexOf(1) : i) + (e.key === ">" ? 1 : -1))); api.setSpeed(RATES[j]); }
    else if (e.key === "End") api.final(); else if (e.key === "Home") api.seek(0);
    else return;
    e.preventDefault();
  };
  if (!host.hasAttribute("tabindex")) host.tabIndex = 0;
  host.addEventListener("keydown", onKey);

  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const start = reduce ? "final" : opts.start ?? "playing";
  if (start === "final") api.final();
  else if (start === "stepping") { load("animated"); setT(0); mode = "stepping"; cur = 0; sync(); }
  else api.play();
  return api;
}
