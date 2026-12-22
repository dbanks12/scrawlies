import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { execFileSync, spawnSync } from "node:child_process";
import { compile, toExcalidraw, importExcalidraw } from "../src/index.ts";
import { fileAssetResolver, renderGif, renderPng, renderSvg } from "../src/node.ts";
import { cleanJpeg, cleanPng, within } from "../src/image-file.ts";

// ---- fixtures -----------------------------------------------------------------------
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
/** A solid-colour RGB PNG, with optional extra chunks before IDAT. */
function png(w: number, h: number, rgb: [number, number, number], extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), ...extra, chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const RED_JPG = readFileSync(new URL("./fixtures/red16.jpg", import.meta.url));
const withApp1 = (jpg: Buffer, payload: string) => {
  const body = Buffer.from(`Exif\0\0${payload}`, "latin1"), len = Buffer.alloc(2); len.writeUInt16BE(body.length + 2);
  return Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, body, jpg.subarray(2)]);
};

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "scrawl-img-test-"));
  const diagrams = join(dir, "docs", "diagrams"), images = join(dir, "docs", "images");
  mkdirSync(diagrams, { recursive: true }); mkdirSync(images, { recursive: true });
  return { dir, diagrams, images, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const resolveIn = (baseDir: string, src: string, assetRoot?: string, limits?: object) => fileAssetResolver({ baseDir, assetRoot, limits })(src);
const code = (r: { diags?: { code: string; severity: string }[] }) => r.diags?.find((d) => d.severity === "error")?.code;

// ---- resolver ------------------------------------------------------------------------
test("file resolver: embeds a PNG as a data URI with its pixel size", () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.diagrams, "a.png"), png(3, 2, [0, 128, 255]));
    const r = resolveIn(s.diagrams, "a.png");
    assert.match(r.href!, /^data:image\/png;base64,/);
    assert.deepEqual([r.width, r.height], [3, 2]);
    assert.deepEqual(r.diags, []);
  } finally { s.done(); }
});

test("file resolver: the asset root contains every image, through .. and through symlinks", () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.images, "a.png"), png(2, 2, [0, 0, 0]));
    writeFileSync(join(s.dir, "secret.png"), png(2, 2, [0, 0, 0]));
    assert.equal(code(resolveIn(s.diagrams, "../images/a.png")), "image-src", "outside the default root (the diagram's folder)");
    assert.ok(resolveIn(s.diagrams, "../images/a.png", join(s.dir, "docs")).href, "--asset-root docs allows it");
    assert.equal(code(resolveIn(s.diagrams, "../../secret.png", join(s.dir, "docs"))), "image-src");
    symlinkSync(join(s.dir, "secret.png"), join(s.images, "link.png"));
    assert.equal(code(resolveIn(s.diagrams, "../images/link.png", join(s.dir, "docs"))), "image-src", "a symlink that leaves the root");
    // a sibling folder whose name starts with the root's name is still outside
    mkdirSync(join(s.dir, "docs2"));
    writeFileSync(join(s.dir, "docs2", "x.png"), png(2, 2, [0, 0, 0]));
    assert.equal(code(resolveIn(s.diagrams, "../../docs2/x.png", join(s.dir, "docs"))), "image-src");
    assert.ok(within("/a/root", "/a/root/x") && within("/a/root", "/a/root") && !within("/a/root", "/a/root2/x"));
  } finally { s.done(); }
});

test("file resolver: missing files, folders and non-image formats are findings, not crashes", () => {
  const s = sandbox();
  try {
    const miss = resolveIn(s.diagrams, "nope.png");
    assert.equal(code(miss), "image-missing");
    assert.match(miss.diags![0].message, /ENOENT/, "keeps the original error");
    mkdirSync(join(s.diagrams, "dir.png"));
    assert.equal(code(resolveIn(s.diagrams, "dir.png")), "image-type");
    const cases: [string, Buffer | string, RegExp][] = [
      ["x.svg", `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`, /SVG/],
      ["x.gif", Buffer.from("GIF89a\x01\x00\x01\x00", "latin1"), /GIF/],
      ["x.webp", Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1")]), /WebP/],
      ["fake.png", "hello", /not a known image format/],
      ["anim.png", png(2, 2, [0, 0, 0], [chunk("acTL", Buffer.alloc(8))]), /animated PNG/],
      ["trunc.png", png(2, 2, [0, 0, 0]).subarray(0, 40), /malformed PNG \(truncated chunk/],
      ["trunc.jpg", RED_JPG.subarray(0, 60), /malformed JPEG \(truncated/],
    ];
    for (const [name, data, msg] of cases) {
      writeFileSync(join(s.diagrams, name), data);
      const r = resolveIn(s.diagrams, name);
      assert.equal(code(r), "image-type", name);
      assert.match(r.diags![0].message, msg, name);
    }
  } finally { s.done(); }
});

test("file resolver: size caps per image, in total, and in pixels", () => {
  const s = sandbox();
  try {
    const big = png(40, 40, [1, 2, 3]);
    writeFileSync(join(s.diagrams, "a.png"), big);
    writeFileSync(join(s.diagrams, "b.png"), png(40, 40, [3, 2, 1]));
    assert.equal(code(resolveIn(s.diagrams, "a.png", undefined, { maxBytes: 100 })), "image-too-large");
    const warn = resolveIn(s.diagrams, "a.png", undefined, { warnBytes: 10 });
    assert.ok(warn.href);
    assert.deepEqual(warn.diags!.map((d) => [d.severity, d.code]), [["warning", "image-large"]]);
    const shared = fileAssetResolver({ baseDir: s.diagrams, limits: { maxTotalBytes: big.length + 10 } });
    assert.ok(shared("a.png").href);
    assert.ok(shared("a.png").href, "a repeated src counts once");
    assert.equal(code(shared("b.png")), "image-too-large");
    writeFileSync(join(s.diagrams, "wide.png"), png(5000, 1, [0, 0, 0]));
    assert.equal(code(resolveIn(s.diagrams, "wide.png", undefined, { maxPixels: 4000 })), "image-too-large");
  } finally { s.done(); }
});

test("file resolver: strips PNG text and EXIF chunks and JPEG APP1 and COM segments", () => {
  const s = sandbox();
  try {
    const gps = "GPS 51.5007 -0.1246 secret-device";
    writeFileSync(join(s.diagrams, "a.png"), png(2, 2, [9, 9, 9], [chunk("tEXt", Buffer.from(`Comment\0${gps}`)), chunk("eXIf", Buffer.from(gps)), chunk("iTXt", Buffer.from(`X\0\0\0\0\0${gps}`)), chunk("zTXt", Buffer.from(`Y\0\0${gps}`))]));
    writeFileSync(join(s.diagrams, "a.jpg"), withApp1(RED_JPG, gps));
    for (const f of ["a.png", "a.jpg"]) {
      const r = resolveIn(s.diagrams, f);
      const bytes = Buffer.from(r.href!.split(",")[1], "base64").toString("latin1");
      assert.ok(!bytes.includes("GPS 51.5007") && !bytes.includes("secret-device"), f);
    }
    const j = cleanJpeg(withApp1(RED_JPG, gps));
    assert.ok(!j.data.toString("latin1").includes("Lavc"), "the COM segment is gone");
    assert.ok(j.data.toString("latin1").includes("JFIF"), "APP0 stays");
    assert.deepEqual([j.width, j.height], [16, 16]);
  } finally { s.done(); }
});

// ---- outputs -------------------------------------------------------------------------
async function pixel(svg: string, x: number, y: number): Promise<number[]> {
  const { Resvg } = await import("@resvg/resvg-js");
  const img = new Resvg(svg, { font: { loadSystemFonts: false } }).render();
  const i = (y * img.width + x) * 4;
  return [...img.pixels.subarray(i, i + 3)];
}

test("resvg draws embedded PNG and JPEG images through <use>, for every fit", async () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.diagrams, "blue.png"), png(10, 20, [0, 0, 255]));
    writeFileSync(join(s.diagrams, "red.jpg"), RED_JPG);
    const src = `look clean
image p "P" src="blue.png" at 0,0 size 4x4
image q "Q" src="red.jpg" at 6,0 size 4x4
image r "R" src="blue.png" at 12,0 size 4x4 fit=cover
image t "T" src="blue.png" at 18,0 size 4x4 fit=fill`;
    const { svg } = renderSvg(src, { baseDir: s.diagrams, embedFont: false, static: true });
    // grid 20: each image is 80x80. The viewBox starts 30px before x=0 (the margin).
    const at = (x: number, y: number) => pixel(svg, x + 30, y + 30);
    assert.deepEqual(await at(40, 40), [0, 0, 255], "contain: centre");
    assert.deepEqual(await at(5, 40), [255, 255, 255], "contain: the letterbox stays empty");
    const jpg = await at(160, 40);
    assert.ok(jpg[0] > 230 && jpg[1] < 30 && jpg[2] < 30, `jpeg ${jpg}`);
    assert.deepEqual(await at(245, 5), [0, 0, 255], "cover fills the corner");
    assert.deepEqual(await at(365, 5), [0, 0, 255], "fill fills the corner");
  } finally { s.done(); }
});

test("PNG export swaps screens at the step boundary, and refuses a missing image", async () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.diagrams, "one.png"), png(4, 4, [255, 0, 0]));
    writeFileSync(join(s.diagrams, "two.png"), png(4, 4, [0, 160, 0]));
    const src = `look clean\nimage s1 "One" src="one.png" at 0,0 size 4x4\nimage s2 "Two" src="two.png" at 0,0 size 4x4\nstep "a" 1s\n  say "a"\nstep "b" 1s\n  hide s1\n  show s2`;
    // renderPng rasterises this same frame SVG with resvg
    const px = async (time: number) => {
      assert.equal((await renderPng(src, { baseDir: s.diagrams, time, scale: 1 }))[0], 0x89);
      return pixel(compile(src, { mode: "frame", time, resolveAsset: fileAssetResolver({ baseDir: s.diagrams }) }).svg, 70, 70);
    };
    assert.deepEqual(await px(0.9), [255, 0, 0]);
    assert.deepEqual(await px(1.01), [0, 160, 0]);
    await assert.rejects(renderPng(src.replace("two.png", "gone.png"), { baseDir: s.diagrams }), /image-missing/);
    const ok = await renderPng(src.replace("two.png", "gone.png"), { baseDir: s.diagrams, allowErrors: true, scale: 1 });
    assert.equal(ok[0], 0x89);
  } finally { s.done(); }
});

test("one export reads each file once, and its bytes match across views", () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.diagrams, "a.png"), png(2, 2, [1, 1, 1]));
    const src = `image s "S" src="a.png" size 4x4\nbox b\nstep "x" 1s\n  focus b`;
    const { svg } = renderSvg(src, { baseDir: s.diagrams, player: true, embedFont: false });
    assert.equal(svg.match(/<image /g)!.length, 1);
    assert.equal(svg.match(/<use href=/g)!.length, 2, "animated view and final view");
  } finally { s.done(); }
});

test("CLI: images resolve from the file's folder, whatever the cwd; --asset-root widens the root", () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.images, "a.png"), png(2, 2, [1, 1, 1]));
    writeFileSync(join(s.diagrams, "b.png"), png(2, 2, [2, 2, 2]));
    const f = join(s.diagrams, "d.scrawl");
    writeFileSync(f, `title "T"\ndesc "D"\nimage s "S" src="b.png" size 4x4\nimage t "T" src="../images/a.png" at 6,0 size 4x4\n`);
    const cli = (...a: string[]) => { try { return { code: 0, out: execFileSync(process.execPath, [new URL("../bin/scrawl.ts", import.meta.url).pathname, ...a], { cwd: s.dir, encoding: "utf8", stdio: "pipe" }) }; } catch (e) { const x = e as { status: number; stdout: string }; return { code: x.status, out: x.stdout }; } };
    const lint = cli("lint", f);
    assert.equal(lint.code, 1);
    assert.match(lint.out, /d\.scrawl:4: error image-src: image "\.\.\/images\/a\.png" resolves to .*outside the asset root/);
    assert.doesNotMatch(lint.out, /image-missing/, "b.png resolves next to the file, not in the cwd");
    assert.equal(cli("lint", f, "--asset-root", join(s.dir, "docs")).code, 0);
    const svg = cli("render", f, "--asset-root", join(s.dir, "docs"), "--no-font", "-o", "-").out;
    assert.equal(svg.match(/href="data:image\/png;base64,/g)!.length, 2);
  } finally { s.done(); }
});

test("Excalidraw export: final-view images with files, edges to hidden screens dropped; import moves exported nodes only", () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.diagrams, "one.png"), png(10, 20, [255, 0, 0]));
    writeFileSync(join(s.diagrams, "two.png"), png(10, 20, [0, 255, 0]));
    const src = `box a "App" at 0,0
image s1 "One" src="one.png" at 10,0 size 4x4
image s2 "Two" src="two.png" at 10,0 size 4x4
a -> s1
a -> s2
step "x" 1s
  say "x"
step "y" 1s
  hide s1
  show s2`;
    const c = compile(src, { mode: "static", resolveAsset: fileAssetResolver({ baseDir: s.diagrams }) });
    const x1 = toExcalidraw(c.layout, { assets: c.assets }), x2 = toExcalidraw(c.layout, { assets: c.assets });
    assert.equal(JSON.stringify(x1), JSON.stringify(x2), "deterministic");
    const { scene, warnings } = x1;
    const img = scene.elements.filter((e) => e.type === "image");
    assert.deepEqual(img.map((e) => e.id), ["s2"]);
    const fid = img[0].fileId as string;
    assert.match(fid, /^scrawl-[a-z0-9]+$/);
    assert.deepEqual(Object.keys(scene.files), [fid]);
    assert.equal(scene.files[fid].mimeType, "image/png");
    assert.deepEqual([img[0].width, img[0].height], [40, 80], "contain: the element matches the picture's aspect");
    assert.ok(!scene.elements.some((e) => e.customData && (e.customData as { scrawlId: string }).scrawlId === "a->s1"));
    assert.ok(scene.elements.some((e) => e.id === "e-a-_s2"));
    assert.ok(warnings.some((w) => /left out \(s1\)/.test(w)));
    assert.ok(warnings.some((w) => /edges to left-out images are dropped \(a->s1\)/.test(w)));
    // the export only references bound elements that exist
    const ids = new Set(scene.elements.map((e) => e.id));
    for (const e of scene.elements) for (const b of e.boundElements ?? []) assert.ok(ids.has(b.id), `${e.id} -> ${b.id}`);
    // move the exported screen; s1 is not in the scene, so it keeps its line
    const moved = JSON.parse(JSON.stringify(scene));
    const el = moved.elements.find((e: { id: string }) => e.id === "s2");
    el.x += 100; el.y += 0;
    const r = importExcalidraw(src, moved);
    assert.deepEqual(r.moved, ["s2"]);
    assert.match(r.source, /image s1 "One" src="one\.png" at 10,0 size 4x4/);
    // without embedded data, images become labelled boxes
    const bare = toExcalidraw(compile(src, { mode: "static" }).layout);
    assert.ok(bare.warnings.includes("images without embedded data become labelled boxes"));
    assert.deepEqual(bare.scene.files, {});
  } finally { s.done(); }
});

// ---- JPEG marker stream --------------------------------------------------------------
const seg = (marker: number, body: string | Buffer) => {
  const b = typeof body === "string" ? Buffer.from(body, "latin1") : body, len = Buffer.alloc(2);
  len.writeUInt16BE(b.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), len, b]);
};
/** The fixture split at its first scan: [SOI..before SOS], [SOS + entropy data], [EOI]. */
function splitJpeg(j: Buffer) {
  const sos = j.indexOf(Buffer.from([0xff, 0xda])), eoi = j.lastIndexOf(Buffer.from([0xff, 0xd9]));
  return { head: j.subarray(0, sos), scan: j.subarray(sos, eoi), eoi: j.subarray(eoi) };
}
const has = (b: Buffer, s: string) => b.includes(Buffer.from(s, "latin1"));

test("JPEG cleaner: drops COM before EOI, APP1 between scans, and an appended JPEG", () => {
  const { head, scan, eoi } = splitJpeg(RED_JPG);
  const comBeforeEoi = Buffer.concat([head, scan, seg(0xfe, "GPS-SECRET comment"), eoi]);
  assert.ok(!has(cleanJpeg(comBeforeEoi).data, "GPS-SECRET"));
  const app1BetweenScans = Buffer.concat([head, scan, seg(0xe1, "Exif\0\0GPS-SECRET"), scan, eoi]);
  const two = cleanJpeg(app1BetweenScans).data;
  assert.ok(!has(two, "GPS-SECRET"));
  assert.equal(two.length, head.length - 18 + scan.length * 2 + 2, "both scans stay; the fixture's 18-byte COM goes");
  const appended = Buffer.concat([RED_JPG, withApp1(RED_JPG, "GPS-SECRET")]);
  const one = cleanJpeg(appended).data;
  assert.ok(!has(one, "GPS-SECRET"), "everything after the first EOI is dropped");
  assert.deepEqual([...one.subarray(-2)], [0xff, 0xd9]);
});

test("JPEG cleaner: keeps APP0, APP2 (ICC) and APP14 (Adobe), drops APP3-APP13 and APP15", () => {
  const { head, scan, eoi } = splitJpeg(RED_JPG);
  const extra = [0xe2, 0xe3, 0xe7, 0xed, 0xee, 0xef].map((m) => seg(m, `APP${m - 0xe0}-marker`));
  const out = cleanJpeg(Buffer.concat([head.subarray(0, 2), ...extra, head.subarray(2), scan, eoi])).data;
  const kept = [2, 3, 7, 13, 14, 15].filter((n) => has(out, `APP${n}-marker`));
  assert.deepEqual(kept, [2, 14]);
  assert.ok(has(out, "JFIF"), "APP0 stays");
});

test("JPEG cleaner: stuffed FF00 bytes and restart markers inside scan data survive unchanged", () => {
  const { head, scan, eoi } = splitJpeg(RED_JPG);
  const data = Buffer.concat([scan, Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56])]);
  const out = cleanJpeg(Buffer.concat([head, data, eoi])).data;
  assert.ok(out.includes(Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9])));
});

test("malformed PNGs are image-type errors, with the reason", () => {
  const good = png(2, 2, [0, 0, 0]);
  const ihdrOnly = Buffer.concat([good.subarray(0, 8 + 25), chunk("IEND", Buffer.alloc(0))]);
  const shortIhdr = Buffer.concat([good.subarray(0, 8), chunk("IHDR", Buffer.alloc(8)), good.subarray(33)]);
  const badCrc = Buffer.from(good); badCrc[8 + 25 + 10] ^= 0xff; // a byte inside IDAT
  const huge = Buffer.from(good); huge.writeUInt32BE(0xfffffff0, 8 + 25);
  const cases: [string, Buffer, RegExp][] = [
    ["IHDR then IEND, no image data", ihdrOnly, /no IDAT chunk/],
    ["short IHDR", shortIhdr, /not a 13-byte IHDR/],
    ["CRC mismatch", badCrc, /CRC mismatch in chunk IDAT/],
    ["length out of range", huge, /runs past the end/],
    ["no IEND", good.subarray(0, good.length - 12), /no IEND chunk/],
    ["data after IEND", Buffer.concat([good, Buffer.from("GPS-SECRET")]), /10 bytes after the IEND chunk/],
    ["chunk after IEND", Buffer.concat([good, chunk("tEXt", Buffer.from("x"))]), /bytes after the IEND chunk/],
  ];
  for (const [name, data, why] of cases) assert.throws(() => cleanPng(data), (e: Error & { code?: string }) => e.code === "image-type" && why.test(e.message), name);
  assert.deepEqual([cleanPng(good).width, cleanPng(good).height], [2, 2]);
});

test("malformed JPEGs are image-type errors, with the reason", () => {
  const { head, scan, eoi } = splitJpeg(RED_JPG);
  const sof = head.indexOf(Buffer.from([0xff, 0xc0]));
  const sofEnd = sof + 2 + head.readUInt16BE(sof + 2);
  const noSof = Buffer.concat([head.subarray(0, sof), head.subarray(sofEnd), scan, eoi]);
  const badLen = Buffer.from(RED_JPG); badLen.writeUInt16BE(1, 4); // APP0 length 1
  const cases: [string, Buffer, RegExp][] = [
    ["no frame header", noSof, /a scan before the frame header/],
    ["no scan", Buffer.concat([head, eoi]), /no scan before the end-of-image marker/],
    ["no EOI", Buffer.concat([head, scan]), /truncated scan data/],
    ["bad segment length", badLen, /segment length 1/],
    ["not a JPEG start", Buffer.from([0xff, 0xd9, 0, 0]), /no start-of-image marker/],
  ];
  for (const [name, data, why] of cases) assert.throws(() => cleanJpeg(data), (e: Error & { code?: string }) => e.code === "image-type" && why.test(e.message), name);
});

test("CLI export refuses sources with image errors unless --allow-errors; --strict still fails on the loss", () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.dir, "outside.png"), png(2, 2, [0, 0, 0]));
    // over the 4 MB cap by file size; the padding chunk is metadata, but the cap applies before reading
    writeFileSync(join(s.diagrams, "big.png"), png(2, 2, [0, 0, 0], [chunk("tEXt", Buffer.alloc((4 << 20) + 16, 0x41))]));
    const cli = (...a: string[]) => { const r = spawnSync(process.execPath, [new URL("../bin/scrawl.ts", import.meta.url).pathname, ...a], { encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };
    const cases: [string, string, RegExp][] = [
      ["missing", "gone.png", /error image-missing/],
      ["disallowed", "../../outside.png", /error image-src/],
      ["oversized", "big.png", /error image-too-large/],
    ];
    for (const [name, src, code] of cases) {
      const f = join(s.diagrams, `${name}.scrawl`);
      writeFileSync(f, `title "T"\ndesc "D"\nimage a "A" src="${src}" size 4x4\n`);
      for (const to of ["excalidraw", "mermaid"]) {
        const refused = cli("export", f, "--to", to);
        assert.equal(refused.code, 1, `${name} ${to}`);
        assert.match(refused.err, code, `${name} ${to}`);
        assert.match(refused.err, /not exported: 1 error\(s\); pass --allow-errors/);
        assert.equal(refused.out, "", "nothing is written");
      }
      const forced = cli("export", f, "--to", "excalidraw", "--allow-errors");
      assert.equal(forced.code, 0, name);
      assert.match(forced.err, /images without embedded data become labelled boxes/);
      assert.ok(JSON.parse(forced.out).elements.some((e: { id: string; type: string }) => e.id === "a" && e.type === "rectangle"));
      assert.equal(cli("export", f, "--to", "excalidraw", "--allow-errors", "--strict").code, 1, `${name}: --strict fails on the lost image`);
      assert.equal(cli("export", f, "--to", "excalidraw", "--strict").code, 1, `${name}: --strict alone still refuses`);
    }
  } finally { s.done(); }
});

test("Excalidraw file ids come from the image, so two scenes never share one for different images", () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.diagrams, "red.png"), png(2, 2, [255, 0, 0]));
    writeFileSync(join(s.diagrams, "blue.png"), png(2, 2, [0, 0, 255]));
    const scene = (src: string) => {
      const c = compile(`image a "A" src="${src}" size 4x4`, { mode: "static", resolveAsset: fileAssetResolver({ baseDir: s.diagrams }) });
      return toExcalidraw(c.layout, { assets: c.assets }).scene;
    };
    const idOf = (x: ReturnType<typeof scene>) => Object.keys(x.files)[0];
    assert.notEqual(idOf(scene("red.png")), idOf(scene("blue.png")));
    assert.equal(idOf(scene("red.png")), idOf(scene("red.png")), "the same image gets the same id");
  } finally { s.done(); }
});

test("file resolver: one read per real file, and a refused image never counts toward the total", () => {
  const s = sandbox();
  try {
    const a = png(40, 40, [1, 2, 3]);
    writeFileSync(join(s.diagrams, "a.png"), a);
    writeFileSync(join(s.diagrams, "b.png"), png(40, 40, [3, 2, 1]));
    // noisy pixels do not compress, so this file is far larger than a.png and b.png
    let seed = 7;
    const noise = Buffer.from(Array.from({ length: 64 * (1 + 64 * 3) }, (_, i) => (i % (1 + 64 * 3) === 0 ? 0 : (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24)));
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(64, 4); ihdr[8] = 8; ihdr[9] = 2;
    writeFileSync(join(s.diagrams, "huge.png"), Buffer.concat([a.subarray(0, 8), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(noise)), chunk("IEND", Buffer.alloc(0))]));
    const r = fileAssetResolver({ baseDir: s.diagrams, limits: { maxTotalBytes: a.length * 2 + 50 } });
    assert.equal(r("a.png"), r("./a.png"), "the same file is one asset");
    assert.equal(r("sub/../a.png").href, r("a.png").href);
    assert.equal(code(r("huge.png")), "image-too-large", "over the remaining total");
    assert.ok(r("b.png").href, "the refused image did not use up the budget");
    const c = compile(`image x "X" src="a.png" at 0,0 size 4x4\nimage y "Y" src="./a.png" at 5,0 size 4x4`, { resolveAsset: fileAssetResolver({ baseDir: s.diagrams, limits: { warnBytes: 10 } }) });
    assert.equal(c.svg.match(/<image /g)!.length, 1, "one def");
    const large = c.diags.filter((d) => d.code === "image-large");
    assert.equal(large.length, 1, "one finding for the one file");
    assert.deepEqual(large[0].ids, ["x", "y"]);
  } finally { s.done(); }
});

/** Colour-table sizes in a GIF: the global table, then each frame's local table. */
function gifPalettes(g: Buffer): number[] {
  const sizes: number[] = [];
  const table = (packed: number) => (packed & 0x80 ? 2 ** ((packed & 7) + 1) : 0);
  let off = 13;
  const global = table(g[10]);
  if (global) { sizes.push(global); off += 3 * global; }
  while (off < g.length && g[off] !== 0x3b) {
    if (g[off] === 0x21) { off += 2; while (g[off]) off += g[off] + 1; off++; continue; } // extension
    if (g[off] !== 0x2c) break;
    const local = table(g[off + 9]);
    if (local) sizes.push(local);
    off += 10 + 3 * local + 1; // descriptor, table, LZW code size
    while (g[off]) off += g[off] + 1;
    off++;
  }
  return sizes;
}

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
test("renderGif uses the 256-colour palette when the diagram has images, and 64 colours otherwise", { skip: !hasFfmpeg && "no ffmpeg" }, async () => {
  const s = sandbox();
  try {
    // a gradient screenshot: far more than 64 colours
    const w = 64, h = 64;
    const raw = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, (_, x) => [x * 4, y * 4, (x + y) * 2]).flat())])));
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
    writeFileSync(join(s.diagrams, "grad.png"), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
    const steps = `\nstep "a" 0.3s\n  say "a"\nstep "b" 0.3s\n  say "b"`;
    const gif = async (src: string) => {
      const out = join(s.dir, `o${Math.random().toString(36).slice(2)}.gif`);
      await renderGif(src + steps, out, { baseDir: s.diagrams, fps: 4, scale: 1 });
      return readFileSync(out);
    };
    const withImage = gifPalettes(await gif(`look clean\nimage g "Gradient" src="grad.png" size 6x6`));
    const without = gifPalettes(await gif(`look clean\nbox g "Gradient" .blue`));
    // ffmpeg writes a 256-entry global table either way; the frames' local tables carry the palette
    assert.ok(withImage.length > 1 && withImage.slice(1).every((n) => n === 256), `with image: ${withImage}`);
    assert.ok(without.length > 1 && without.slice(1).every((n) => n <= 64), `without: ${without}`);
  } finally { s.done(); }
});
