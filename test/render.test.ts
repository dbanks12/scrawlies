import { test } from "node:test";
import assert from "node:assert/strict";
import { compile } from "../src/index.ts";
import { timeline, DIM } from "../src/anim.ts";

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
  assert.match(svg, /<title id="scrawl-[a-z0-9]+-title">Path<\/title>/);
  assert.match(svg, /<desc id="scrawl-[a-z0-9]+-desc">Requests flow right\. Connections: Client -&gt; API \(HTTPS\)\.<\/desc>/);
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
  assert.doesNotMatch(early, /data-id="b"/, "a frame skips elements it cannot see");
  assert.match(late, /data-id="b"/);
  assert.doesNotMatch(late, /data-id="b" opacity/);
  assert.match(late, /<circle cx=/);
});

test("static mode shows the end state with no animation", () => {
  const { svg } = compile(anim, { mode: "static" });
  assert.doesNotMatch(svg, /<animate/);
  assert.doesNotMatch(svg, /opacity="0"/);
  const hidden = compile(`box a\nbox b\nstep "x" 1s\n  hide b`, { mode: "static" }).svg;
  assert.doesNotMatch(hidden, /data-id="b"/, "an element hidden by the last step is not drawn");
  assert.match(hidden, /data-id="a"/);
});

test("two diagrams on one page get different aria ids", () => {
  const a = compile(`title "A"\nbox a`).svg, b = compile(`title "B"\nbox b`).svg;
  const id = (s: string) => /<title id="([^"]+)"/.exec(s)![1];
  assert.notEqual(id(a), id(b));
});

test("colour values cannot break out of SVG attributes", () => {
  const { svg, diags } = compile(`box a fill="red\\" onmouseover=\\"alert(1)"`);
  assert.doesNotMatch(svg, /onmouseover/);
  assert.ok(diags.some((d) => d.code === "bad-colour" && d.severity === "error"));
});

test("short steps keep tokens inside the step and valid SMIL key times", () => {
  const { svg } = compile(`box a\nbox b\na -> b\nstep "x" 0.2s\n  token a->b`);
  const kt = /keyPoints="0;0;1;1" keyTimes="([^"]+)"/.exec(svg)![1].split(";").map(Number);
  for (let i = 1; i < kt.length; i++) assert.ok(kt[i] >= kt[i - 1], `keyTimes ${kt.join(";")} are monotonic`);
  assert.ok(compile(`box a\nstep "x" 0.05s\n  show a`).diags.some((d) => d.code === "syntax"));
});

test("reveal ghost keeps not-yet-shown elements faint, and set restyles from its step on", () => {
  const src = `reveal ghost\nbox a\nbox b\na -> b\nstep "one" 1s\n  show a\nstep "two" 1s\n  show b a->b\n  set a stroke=red\n  flash b color=#ff2d7a`;
  const early = compile(src, { mode: "frame", time: 0.5 }).svg;
  assert.match(early, /data-id="b" opacity="0.13"/);
  const late = compile(src, { mode: "frame", time: 1.6 }).svg;
  assert.match(late, /stroke="#e03131"/, "palette red");
  assert.match(late, /stroke="#ff2d7a"/);
  const fin = compile(src, { mode: "static" }).svg;
  assert.match(fin, /stroke="#e03131"/, "the final view keeps the restyle");
  assert.doesNotMatch(fin, /#ff2d7a/, "the final view has no flash");
});

test("every view of an animated diagram has the same size", () => {
  const src = `box a\nbox b\na -> b\nstep "one" 1s\n  show a\n  say "a caption"\nstep "two" 1s\n  show b a->b`;
  const dims = (svg: string) => /width="(\d+)" height="(\d+)" viewBox="([^"]+)"/.exec(svg)!.slice(1).join(" ");
  const animated = dims(compile(src).svg);
  assert.equal(dims(compile(src, { mode: "static" }).svg), animated);
  assert.equal(dims(compile(src, { mode: "frame", time: 0.5 }).svg), animated);
});

test("the final view drops the last step's focus dimming", () => {
  const src = `box a\nbox b\na -> b\nstep "x" 1s\n  focus a`;
  assert.match(compile(src, { mode: "frame", time: 0.9 }).svg, /data-id="b" opacity="0.18"/);
  assert.doesNotMatch(compile(src, { mode: "static" }).svg, /opacity="0.18"/);
});

/** Minimal XML well-formedness check: balanced tags and every attribute has a value. */
function assertXml(svg: string) {
  const stack: string[] = [];
  const body = svg.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g)) {
    if (m[1]) assert.equal(stack.pop(), m[2], `closing </${m[2]}>`);
    else if (!m[4]) stack.push(m[2]);
  }
  assert.deepEqual(stack, [], "all tags closed");
  const tags = body.match(/<[a-zA-Z][^>]*>/g) ?? [];
  for (const t of tags) assert.match(t, /^<[a-zA-Z][\w:-]*(\s+[\w:-]+="[^"]*")*\s*\/?>$/, `attribute without a value in ${t.slice(0, 80)}`);
}

test("every output mode, including the player, is well-formed XML", () => {
  const src = `title "T"\nbox a\nbox b .blue\na -> b "x"\nstep "one" 1s\n  show a\n  say "s"\nstep "two" 1s\n  show b a->b\n  token a->b\n  flash b`;
  for (const opts of [{}, { mode: "static" as const }, { mode: "frame" as const, time: 1.2 }, { player: true }]) assertXml(compile(src, opts).svg);
});

test("the player SVG has a hidden control bar, a final view and a script; as an image it is the plain size", () => {
  const src = `box a\nbox b\na -> b\nstep "one" 1s\n  show a\nstep "two" 1s\n  show b a->b`;
  const plain = compile(src).svg, p = compile(src, { player: true }).svg;
  const dims = (svg: string) => /width="(\d+)" height="(\d+)" viewBox="([^"]+)"/.exec(svg)!.slice(1).join(" ");
  assert.equal(dims(p), dims(plain), "same size until the script grows it");
  assert.match(p, /<g data-controls="1" display="none"/);
  assert.match(p, /<g data-view="final" display="none">/);
  assert.match(p, /<script><!\[CDATA\[/);
  assert.doesNotMatch(compile(`box a`, { player: true }).svg, /<script/, "no steps, no player");
});

test("the player SVG has a Full button that is hidden until the script finds the Fullscreen API", () => {
  const p = compile(`box a\nbox b\na -> b\nstep "one" 1s\n  show a\nstep "two" 1s\n  show b a->b`, { player: true }).svg;
  assert.match(p, /<g data-b="full"[^>]*display="none"/, "hidden by default, so an image has no dead button");
  assert.match(p, /requestFullscreen/);
  assert.match(p, /fullscreenEnabled/);
  assert.match(p, /fullscreenchange/);
  assertXml(p);
});

test("the player SVG lays its bar out in pixels, so it can keep a fixed size (report #9)", () => {
  const p = compile(`box a\nbox b\na -> b\nstep "one" 1s\n  show a\nstep "two" 1s\n  show b a->b`, { player: true }).svg;
  assert.match(p, /<g data-controls="1" display="none"[^>]*transform="translate\(/);
  assert.match(p, /svg\.setAttribute\("width", "100%"\)/, "fills its viewport as a document");
  assert.match(p, /ResizeObserver/);
  assert.match(p, /scrawl-player-size/);
  assertXml(p);
});

test("focus never dims a legend", () => {
  const src = `box a\nbox b\na -> b .m\nstyle m dash=dashed\nlegend k "Key"\n  --> "message" .m\nstep "x" 1s\n  focus a`;
  const { doc, layout } = compile(src);
  const tl = timeline(doc, layout)!;
  assert.deepEqual(tl.opacity.get("k"), [1, 1]);
  assert.deepEqual(tl.opacity.get("b"), [1, DIM]);
});
