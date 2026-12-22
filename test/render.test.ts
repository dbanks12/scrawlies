import { test } from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/index.ts";

const group = (svg: string, id: string) => svg.split("\n").find((l) => l.includes(`data-id="${id}"`) && l.includes('class="node"'));

test("rendering is byte-for-byte deterministic", () => {
  const src = `title "T"\nbox a\nbox b .blue\na -> b "x"`;
  assert.equal(compile(src).svg, compile(src).svg);
});

test("an element keeps its exact strokes when other elements change", () => {
  const a = compile(`box a at 0,0\nbox b at 10,0`).svg;
  const b = compile(`box a at 0,0\nbox b at 10,0 .red\nbox c at 0,8\nc -> a`).svg;
  assert.ok(group(a, "a"));
  assert.equal(group(a, "a"), group(b, "a"));
});

test("SVG carries a title and a description of every relation", () => {
  const { svg } = compile(`title "Path"\ndesc "Requests flow right."\nbox a "Client"\nbox b "API"\na -> b "HTTPS"`);
  assert.match(svg, /<title id="scrawl-title">Path<\/title>/);
  assert.match(svg, /<desc id="scrawl-desc">Requests flow right\. Connections: Client -&gt; API \(HTTPS\)\.<\/desc>/);
  assert.match(svg, /role="img"/);
});

const anim = `box a\nbox b\na -> b\nstep "one" 1s\n  show a\nstep "two" 1s\n  show b a->b\n  token a->b\n  flash b`;

test("animated mode emits SMIL tracks, a moving token and captions", () => {
  const { svg } = compile(anim);
  assert.match(svg, /<animate attributeName="opacity" dur="2s"/);
  assert.match(svg, /<animateMotion dur="2s"/);
  assert.match(svg, /1\/2  one/);
});

test("frame mode emits a still picture of one moment", () => {
  const early = compile(anim, { mode: "frame", time: 0.5 }).svg;
  const late = compile(anim, { mode: "frame", time: 1.6 }).svg;
  assert.doesNotMatch(early, /<animate/);
  assert.match(early, /data-id="b" opacity="0"/);
  assert.doesNotMatch(late, /data-id="b" opacity/);
  assert.match(late, /<circle cx=/);
});

test("static mode shows the end state with no animation", () => {
  const { svg } = compile(anim, { mode: "static" });
  assert.doesNotMatch(svg, /<animate/);
  assert.doesNotMatch(svg, /opacity="0"/);
});
