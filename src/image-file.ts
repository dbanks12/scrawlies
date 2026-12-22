// Node-only image loading: reads image files for `image` nodes and embeds them as data: URIs,
// so SVG, PNG and GIF outputs are self-contained. The browser-safe core never imports this file.
//
// Rules:
//   - The file's real path must lie inside the asset root (default: the diagram's folder).
//   - The file is opened once, must be a regular file, and is read up to a byte cap.
//   - Only static PNG and JPEG are accepted, sniffed from their bytes (not the extension).
//   - Metadata is removed before embedding: PNG text and EXIF chunks; JPEG APP1, APP3-APP13,
//     APP15 and COM segments, and anything after the first EOI. The image data is unchanged.
import { closeSync, constants, existsSync, fstatSync, openSync, readlinkSync, readSync, realpathSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { AssetDiag, AssetResult, ResolveAsset } from "./types.ts";

export const IMAGE_LIMITS = {
  warnBytes: 1 << 20,        // image-large (warning), per distinct asset
  maxBytes: 4 << 20,         // image-too-large (error), per distinct asset
  maxTotalBytes: 16 << 20,   // image-too-large (error), all distinct assets of one diagram
  maxPixels: 40_000_000,     // image-too-large (error), width x height
};

export interface FileAssetOptions {
  /** Folder that relative srcs resolve against: the .scrawl file's folder. */
  baseDir: string;
  /** Folder that every image must lie inside. Default: baseDir. */
  assetRoot?: string;
  limits?: Partial<typeof IMAGE_LIMITS>;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_STRIP = new Set(["tEXt", "iTXt", "zTXt", "eXIf"]);
const mb = (n: number) => `${(n / (1 << 20)).toFixed(1)} MB`;
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

class Bad extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

/** True when `p` is `root` or lies below it. The separator check stops /a/root2 matching /a/root. */
export function within(root: string, p: string): boolean {
  return p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);
}

function kindOf(b: Buffer): string {
  if (b.subarray(0, 4).toString("latin1") === "GIF8") return "a GIF";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "a WebP";
  const head = b.subarray(0, 256).toString("utf8").trimStart();
  if (head.startsWith("<")) return "SVG or other markup";
  return "not a known image format";
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Static PNG: checks the chunk structure (lengths in range, CRCs, IHDR first, at least one
 *  IDAT, IEND last), refuses APNG, and drops metadata chunks. */
export function cleanPng(b: Buffer): { data: Buffer; width: number; height: number } {
  const bad = (why: string) => new Bad("image-type", `is a malformed PNG (${why})`);
  const keep: Buffer[] = [PNG_SIG];
  let off = 8, width = 0, height = 0, idat = 0, ended = false;
  while (!ended) {
    if (off + 12 > b.length) throw bad(off === b.length ? "no IEND chunk" : "truncated chunk");
    const len = b.readUInt32BE(off), type = b.subarray(off + 4, off + 8).toString("latin1"), end = off + 12 + len;
    if (len > 0x7fffffff || end > b.length) throw bad(`chunk ${JSON.stringify(type)} runs past the end of the file`);
    if (!/^[A-Za-z]{4}$/.test(type)) throw bad(`bad chunk type at byte ${off}`);
    if (crc32(b.subarray(off + 4, off + 8 + len)) !== b.readUInt32BE(off + 8 + len)) throw bad(`CRC mismatch in chunk ${type}`);
    if (off === 8) {
      if (type !== "IHDR" || len !== 13) throw bad("the first chunk is not a 13-byte IHDR");
      width = b.readUInt32BE(off + 8); height = b.readUInt32BE(off + 12);
    } else if (type === "IHDR") throw bad("a second IHDR chunk");
    if (type === "acTL") throw new Bad("image-type", "is an animated PNG; Scrawl animates with steps, so use one still image per step");
    if (type === "IDAT") idat++;
    if (type === "IEND") ended = true;
    if (!PNG_STRIP.has(type)) keep.push(b.subarray(off, end));
    off = end;
  }
  if (off !== b.length) throw bad(`${b.length - off} bytes after the IEND chunk`);
  if (!idat) throw bad("no IDAT chunk");
  if (!width || !height) throw bad("zero width or height");
  return { data: Buffer.concat(keep), width, height };
}

/** Metadata segments that cleanJpeg drops: APP1 (EXIF, XMP), APP3-APP13, APP15 and COM. It keeps
 *  APP0 (JFIF), APP2 (ICC profile) and APP14 (Adobe colour transform): removing them can change
 *  colours, and they hold no personal data. */
const JPEG_DROP = (m: number) => m === 0xe1 || (m >= 0xe3 && m <= 0xed) || m === 0xef || m === 0xfe;
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

/** JPEG: walks the whole marker stream, scans included, to the first EOI. It drops metadata
 *  segments wherever they occur (between progressive scans too), and drops everything after the
 *  first EOI (MPF previews, depth maps, Motion Photo video). It requires a frame header (SOF),
 *  at least one scan (SOS) and an EOI, with well-formed segment lengths. */
export function cleanJpeg(b: Buffer): { data: Buffer; width: number; height: number } {
  const bad = (why: string) => new Bad("image-type", `is a malformed JPEG (${why})`);
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw bad("no start-of-image marker");
  const keep: Buffer[] = [b.subarray(0, 2)];
  let off = 2, width = 0, height = 0, sof = false, scans = 0;
  for (;;) {
    if (off + 2 > b.length) throw bad(scans ? "truncated: no end-of-image marker" : "truncated before the first scan");
    if (b[off] !== 0xff) throw bad(`expected a marker at byte ${off}`);
    if (b[off + 1] === 0xff) { off++; continue; } // fill byte before a marker
    const m = b[off + 1];
    if (m === 0xd9) {
      if (!scans) throw bad("no scan before the end-of-image marker");
      keep.push(b.subarray(off, off + 2));
      break; // anything after the first EOI is dropped
    }
    if (m === 0xd8) throw bad("a second start-of-image marker");
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { keep.push(b.subarray(off, off + 2)); off += 2; continue; }
    if (off + 4 > b.length) throw bad("truncated segment header");
    const len = b.readUInt16BE(off + 2), end = off + 2 + len;
    if (len < 2) throw bad(`segment length ${len} at byte ${off}`);
    if (end > b.length) throw bad("truncated segment");
    if (isSof(m)) {
      if (len < 8) throw bad("short frame header");
      height = b.readUInt16BE(off + 5); width = b.readUInt16BE(off + 7);
      if (!width || !height) throw bad("zero width or height");
      sof = true;
    }
    if (m === 0xda) {
      if (!sof) throw bad("a scan before the frame header");
      // Entropy-coded data runs to the next marker. Inside it, FF00 is a stuffed FF byte and
      // FFD0-FFD7 are restart markers; any other FFxx ends the scan.
      let i = end;
      for (;;) {
        if (i + 1 >= b.length) throw bad("truncated scan data");
        if (b[i] !== 0xff) { i++; continue; }
        const n = b[i + 1];
        if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { i += 2; continue; }
        if (n === 0xff) { i++; continue; }
        break;
      }
      keep.push(b.subarray(off, i));
      scans++;
      off = i;
      continue;
    }
    if (!JPEG_DROP(m)) keep.push(b.subarray(off, end));
    off = end;
  }
  if (!sof) throw bad("no frame header");
  return { data: Buffer.concat(keep), width, height };
}

/** Open once, check it is a regular file inside the root, and read at most `max` bytes. */
function readContained(real: string, root: string, max: number): Buffer {
  const fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Bad("image-type", "is not a regular file");
    // The path may have changed between realpath and open. Check what was actually opened.
    const proc = `/proc/self/fd/${fd}`;
    if (existsSync(proc)) { if (!within(root, readlinkSync(proc))) throw new Bad("image-src", "changed to point outside the asset root while it was opened"); }
    else { const now = statSync(real); if (now.dev !== st.dev || now.ino !== st.ino) throw new Bad("image-src", "changed while it was opened"); }
    if (st.size > max) throw new Bad("image-too-large", `is ${mb(st.size)}; the limit is ${mb(max)} per image`);
    const buf = Buffer.alloc(Math.min(st.size, max) + 1);
    let n = 0;
    for (;;) {
      if (n === buf.length) throw new Bad("image-too-large", `is over ${mb(max)}; the limit is ${mb(max)} per image`);
      const r = readSync(fd, buf, n, buf.length - n, null);
      if (r === 0) break;
      n += r;
    }
    return buf.subarray(0, n);
  } finally { closeSync(fd); }
}

/** A resolver that embeds image files as data: URIs. Make one per export: it caches each src,
 *  so every frame, view and player copy gets the same bytes, and it enforces the total cap. */
export function fileAssetResolver(opts: FileAssetOptions): ResolveAsset {
  const L = { ...IMAGE_LIMITS, ...opts.limits };
  const cache = new Map<string, AssetResult>();     // by src
  const byReal = new Map<string, AssetResult>();    // by real path: "a.png" and "./a.png" are one asset
  let total = 0, root: string | undefined, rootErr: string | undefined;
  try { root = realpathSync(resolve(opts.assetRoot ?? opts.baseDir)); } catch (e) { rootErr = why(e); }
  const load = (src: string): AssetResult => {
    const fail = (code: string, message: string): AssetResult => ({ diags: [{ severity: "error", code, message: `image "${src}" ${message}` }] });
    if (!root) return fail("image-missing", `cannot be checked: the asset root cannot be opened (${rootErr})`);
    let real: string;
    try { real = realpathSync(resolve(opts.baseDir, src)); } catch (e) { return fail("image-missing", `cannot be read: ${why(e)}`); }
    if (!within(root, real)) return fail("image-src", `resolves to ${real}, outside the asset root ${root}; move the file, or set --asset-root (assetRoot) to a folder that holds both`);
    const seen = byReal.get(real);
    if (seen) return seen;
    const r = read(src, real, root, fail);
    byReal.set(real, r);
    return r;
  };
  const read = (src: string, real: string, root: string, fail: (code: string, message: string) => AssetResult): AssetResult => {
    try {
      const raw = readContained(real, root, L.maxBytes);
      const isPng = raw.subarray(0, 8).equals(PNG_SIG), isJpeg = raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff;
      if (!isPng && !isJpeg) return fail("image-type", `is ${kindOf(raw)}; Scrawl embeds only PNG and JPEG`);
      const img = isPng ? cleanPng(raw) : cleanJpeg(raw);
      if (img.width * img.height > L.maxPixels) return fail("image-too-large", `is ${img.width}x${img.height} pixels; the limit is ${L.maxPixels / 1e6} megapixels`);
      // check before adding, so a refused image never counts toward the total
      if (total + img.data.length > L.maxTotalBytes) return fail("image-too-large", `would bring this diagram's images to ${mb(total + img.data.length)}; the limit is ${mb(L.maxTotalBytes)} in total`);
      total += img.data.length;
      const diags: AssetDiag[] = [];
      if (img.data.length > L.warnBytes) diags.push({ severity: "warning", code: "image-large", message: `image "${src}" is ${mb(img.data.length)}; every output embeds it, so consider a smaller screenshot` });
      return { href: `data:image/${isPng ? "png" : "jpeg"};base64,${img.data.toString("base64")}`, width: img.width, height: img.height, diags };
    } catch (e) {
      if (e instanceof Bad) return fail(e.code, e.message);
      return fail("image-missing", `cannot be read: ${why(e)}`);
    }
  };
  return (src) => {
    let r = cache.get(src);
    if (!r) { r = load(src); cache.set(src, r); }
    return r;
  };
}
