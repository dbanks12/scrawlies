// Node-only helpers: PNG and GIF export, and the embedded-font CSS.
// Virgil ships as the original WOFF2 (SIL OFL 1.1, Reserved Font Name "Virgil"). resvg needs
// TrueType, so we decompress it on first use into a private per-user cache. A converted file is a
// "Modified Version" under the OFL, so it must never be redistributed; it stays on this machine.
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, rmSync, renameSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { compile, parse, resolveAssets } from "./index.ts";
import { timeline } from "./anim.ts";
import { fileAssetResolver } from "./image-file.ts";
import type { AssetResult, ResolveAsset } from "./types.ts";

export { fileAssetResolver, IMAGE_LIMITS } from "./image-file.ts";

/** Where image files come from. Relative srcs resolve against `baseDir` (default: the current
 *  folder; the CLI uses the .scrawl file's folder). Every image must lie inside `assetRoot`
 *  (default: baseDir). A custom `resolveAsset` replaces the file resolver. */
export interface AssetOptions { baseDir?: string; assetRoot?: string; resolveAsset?: ResolveAsset }

/** Resolve every image once, so all compiles of one export share the exact same bytes. */
function snapshot(source: string, o: AssetOptions): Map<string, AssetResult> {
  const resolve = o.resolveAsset ?? fileAssetResolver({ baseDir: o.baseDir ?? process.cwd(), assetRoot: o.assetRoot });
  return resolveAssets(parse(source), resolve);
}
const parseErrors = (source: string, assets: Map<string, AssetResult>) => compile(source, { mode: "static", assets }).diags.filter((d) => d.severity === "error");

const WOFF2 = new URL("../fonts/Virgil.woff2", import.meta.url);
const SYSTEM_FONTS = [
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
  "/Library/Fonts/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf", "C:\\Windows\\Fonts\\arial.ttf",
].filter((f) => existsSync(f));

/** CSS @font-face rule with Virgil embedded, for self-contained SVG files. */
export function fontCss(): string {
  return `@font-face{font-family:Virgil;src:url(data:font/woff2;base64,${readFileSync(WOFF2).toString("base64")}) format("woff2")}`;
}

let ttfPath: string | undefined;
/** Path to a local TrueType copy of Virgil, created once per machine (about 20 ms). The file
 *  name carries a hash of the WOFF2, and the write is atomic, so concurrent renders are safe. */
export async function localVirgilTtf(): Promise<string> {
  if (ttfPath && existsSync(ttfPath)) return ttfPath;
  const woff2 = readFileSync(WOFF2);
  const name = `virgil-local-${createHash("sha256").update(woff2).digest("hex").slice(0, 12)}.ttf`;
  let decompress: (b: Uint8Array) => Promise<Uint8Array>;
  try { ({ decompress } = await import("wawoff2")); }
  catch { throw new Error("scrawl: PNG and GIF export need the optional dependency wawoff2 (npm install wawoff2)"); }
  const dirs = [join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "scrawl")];
  if (!process.env.XDG_CACHE_HOME) dirs.push(join(tmpdir(), `scrawl-cache-${userInfo().uid}`));
  let lastErr: unknown;
  for (const dir of dirs) {
    const file = join(dir, name);
    if (existsSync(file)) return (ttfPath = file);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, Buffer.from(await decompress(woff2)));
      renameSync(tmp, file);
      return (ttfPath = file);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`scrawl: cannot write the font cache (${lastErr instanceof Error ? lastErr.message : lastErr}); set XDG_CACHE_HOME to a writable directory`);
}

/** Throws when the source has errors, so a docs build never publishes a broken diagram. */
function checked(source: string, assets: Map<string, AssetResult>, allowErrors?: boolean) {
  const errs = parseErrors(source, assets);
  if (errs.length && !allowErrors) throw new Error(`scrawl: ${errs.length} error(s):\n${errs.map((d) => `  line ${d.line}: ${d.code}: ${d.message}`).join("\n")}`);
}

/** Rasterise an SVG string. Needs the optional dependency @resvg/resvg-js. */
export async function svgToPng(svg: string, scale = 2): Promise<Buffer> {
  const { Resvg } = await import("@resvg/resvg-js");
  const r = new Resvg(svg, {
    font: { fontFiles: [await localVirgilTtf(), ...SYSTEM_FONTS], loadSystemFonts: false, defaultFontFamily: "Virgil", sansSerifFamily: "Liberation Sans", monospaceFamily: "Liberation Mono" },
    fitTo: { mode: "zoom", value: scale },
  });
  return r.render().asPng();
}

/** PNG of the end state, or of one moment of the animation (`time` in seconds). */
export async function renderPng(source: string, opts: { scale?: number; time?: number; allowErrors?: boolean } & AssetOptions = {}): Promise<Buffer> {
  const assets = snapshot(source, opts);
  checked(source, assets, opts.allowErrors);
  const c = compile(source, opts.time !== undefined ? { mode: "frame", time: opts.time, assets } : { mode: "static", assets });
  return svgToPng(c.svg, opts.scale ?? 2);
}

/** GIF of the animation. Needs ffmpeg on PATH. Writes `out` and returns the frame count. */
export async function renderGif(source: string, out: string, opts: { fps?: number; scale?: number; allowErrors?: boolean } & AssetOptions = {}): Promise<{ frames: number; seconds: number }> {
  const assets = snapshot(source, opts);
  checked(source, assets, opts.allowErrors);
  const fps = opts.fps ?? 12, scale = opts.scale ?? 1;
  const base = compile(source, { mode: "static", assets });
  const tl = timeline(base.doc, base.layout);
  if (!tl) throw new Error("scrawl: the diagram has no `step` blocks to animate");
  const dir = mkdtempSync(join(tmpdir(), "scrawl-gif-"));
  try {
    const frames = Math.max(1, Math.round(tl.total * fps));
    for (let i = 0; i < frames; i++) {
      const f = compile(source, { mode: "frame", time: i / fps, assets });
      writeFileSync(join(dir, `f${String(i).padStart(5, "0")}.png`), await svgToPng(f.svg, scale));
    }
    // Screenshots need the full palette and dithering; flat diagrams compress best with 64 colours.
    const images = [...base.doc.nodes.values()].some((n) => n.shape === "image");
    const palette = images ? "palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a" : "palettegen=max_colors=64:stats_mode=full[p];[b][p]paletteuse=dither=none";
    execFileSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(fps), "-i", join(dir, "f%05d.png"),
      "-vf", `split[a][b];[a]${palette}`, "-loop", "0", out]);
    return { frames, seconds: tl.total };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Self-contained SVG with the font embedded. Animated when the diagram has steps. */
export function renderSvg(source: string, opts: { static?: boolean; embedFont?: boolean; player?: boolean } & AssetOptions = {}) {
  return compile(source, { mode: opts.static ? "static" : undefined, player: opts.player, fontCss: opts.embedFont === false ? undefined : fontCss(), assets: snapshot(source, opts) });
}
