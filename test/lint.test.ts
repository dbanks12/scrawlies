import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { compile } from "../src/index.ts";

const codes = (src: string) => compile(src).diags.filter((d) => !d.code.startsWith("a11y")).map((d) => `${d.line}:${d.code}`);

test("overlapping nodes are reported on the later node's placement line", () => {
  assert.deepEqual(codes(`box a at 0,0\nbox b at 2,1`), ["2:overlap"]);
});

test("an edge through a node is reported with a fix hint", () => {
  const d = compile(`box a at 0,0\nbox m at 10,0\nbox b at 20,0\na -> b`).diags.find((x) => x.code === "edge-through-node")!;
  assert.equal(d.line, 4);
  assert.deepEqual(d.ids, ["a->b", "m"]);
  assert.match(d.message, /via/);
});

test("crossings and label collisions", () => {
  const c = codes(`box a at 0,0\nbox b at 20,10\nbox c at 0,10\nbox d at 20,0\na -> b\nc -> d`);
  assert.ok(c.includes("6:crossing"));
  // a box that covers every candidate spot leaves the label nowhere to go
  const l = codes(`box a at 0,0\nbox b at 40,0\nbox c at 14,-5 size 18x13\na -> b "a long label here"`);
  assert.ok(l.includes("4:label-collision"), l.join());
});

test("text overflow and low contrast", () => {
  assert.ok(codes(`box a "a very long label indeed" size 3x2`).includes("1:text-overflow"));
  assert.ok(codes(`box a fill=#777777 color=#888888`).includes("1:contrast"));
});

test("accessibility hints when title or desc is missing", () => {
  const d = compile(`box a`).diags.map((x) => x.code);
  assert.ok(d.includes("a11y-title") && d.includes("a11y-desc"));
});

test("every example lints clean", () => {
  for (const f of readdirSync(new URL("../examples", import.meta.url)).filter((x) => x.endsWith(".scrawl"))) {
    const src = readFileSync(new URL(`../examples/${f}`, import.meta.url), "utf8");
    assert.deepEqual(compile(src).diags.filter((d) => d.severity !== "info").map((d) => `${f}:${d.line} ${d.message}`), []);
  }
});

test("text-overflow checks subtitles and fixed widths from styles (report #10)", () => {
  const over = (src: string) => { const c = compile(src); return c.diags.filter((d) => d.code === "text-overflow").map((d) => d.message); };
  const repro = `style nodes fontsize=22\nbox a "Passkey" sub="its set is on the OxideAccount" w=12\nbox b "Short" sub="its set is on the OxideAccount" w=12 fontsize=14`;
  const m = over(repro);
  assert.equal(m.length, 1); // b uses fontsize=14, so its subtitle fits
  assert.match(m[0], /^subtitle of box "a" /);
  assert.deepEqual(over(`box a "Passkey" sub="short" w=12`), []);
  assert.equal(over(`box a "Passkey" sub="its set is on the OxideAccount" size 8x3`).length, 1);
});

test("text-overflow allows for the 14px inset of left-aligned text", () => {
  const over = (src: string) => compile(src).diags.filter((d) => d.code === "text-overflow").length;
  // Find a label that fits centred in a fixed width but not when it starts 14px in.
  let found = false;
  for (let k = 1; k < 40 && !found; k++) {
    const lbl = "m".repeat(k);
    if (over(`box a "${lbl}" w=6`) === 0 && over(`box a "${lbl}" w=6 align=left`) === 1) found = true;
  }
  assert.ok(found);
});
