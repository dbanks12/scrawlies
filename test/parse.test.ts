import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../src/parse.ts";

const errors = (src: string) => parse(src).diags.filter((d) => d.severity === "error");

test("nodes, labels, classes, props and placement", () => {
  const d = parse(`box api "API\\nserver" .blue fill=#fff sub="v2" at 3,4 size 8x3 # comment`);
  const n = d.nodes.get("api")!;
  assert.equal(n.label, "API\nserver");
  assert.deepEqual(n.classes, ["blue"]);
  assert.deepEqual(n.props, { fill: "#fff", sub: "v2" });
  assert.deepEqual(n.place, { kind: "at", x: 3, y: 4 });
  assert.deepEqual(n.size, { w: 8, h: 3 });
  assert.equal(d.diags.length, 0);
});

test("edges: ops, ports, labels, via, auto ids with repeats, named edges", () => {
  const d = parse(`box a\nbox b\na.right -> b.left "x" via 1,2 3,4\na-->b\nhot: b ==> a`);
  assert.deepEqual(d.edges.map((e) => e.id), ["a->b", "a->b#2", "hot"]);
  assert.equal(d.edges[0].fromSide, "right");
  assert.equal(d.edges[0].toSide, "left");
  assert.deepEqual(d.edges[0].via, [{ x: 1, y: 2 }, { x: 3, y: 4 }]);
  assert.equal(d.edges[1].op, "-->");
  assert.equal(d.edges[2].op, "==>");
  assert.equal(errors(`box a\nbox b\na -> b`).length, 0);
});

test("indentation nests zones; relative placement must stay among siblings", () => {
  const d = parse(`zone z "Z"\n  box a\n  box b below a 2\nbox c right-of a`);
  assert.deepEqual(d.nodes.get("z")!.children, ["a", "b"]);
  assert.equal(d.nodes.get("b")!.parent, "z");
  assert.deepEqual(d.nodes.get("b")!.place, { kind: "rel", dir: "below", ref: "a", gap: 2 });
  assert.equal(errors(`zone z "Z"\n  box a\n  box b below a 2\nbox c right-of a`)[0].code, "rel-scope");
});

test("the place block wins over inline placement and warns", () => {
  const d = parse(`box a at 1,1\nplace\n  a at 5,6`);
  assert.deepEqual(d.nodes.get("a")!.place, { kind: "at", x: 5, y: 6 });
  assert.equal(d.diags[0].code, "double-placement");
  assert.equal(d.diags[0].line, 3);
});

test("errors carry line numbers: unknown ids, duplicates, bad syntax", () => {
  const e = errors(`box a\nbox a\na -> nope\nwhat is this\nbox b at x`);
  assert.deepEqual(e.map((x) => [x.line, x.code]), [[2, "duplicate-id"], [4, "syntax"], [5, "syntax"], [3, "unknown-id"]]);
});

test("a node id that matches a header keyword still works in an edge", () => {
  const d = parse(`box look\nbox title\nlook -> title`);
  assert.equal(errors(`box look\nbox title\nlook -> title`).length, 0);
  assert.equal(d.edges[0].id, "look->title");
  assert.equal(d.header.look, "hand");
});

test("sequence blocks own their messages", () => {
  const d = parse(`sequence s\n  box a\n  box b\n  a -> b "hi"\n  b --> a`);
  assert.deepEqual(d.edges.map((e) => [e.id, e.seq]), [["a->b", "s"], ["b->a", "s"]]);
});

test("animation steps resolve node and edge refs", () => {
  const d = parse(`box a\nbox b\na -> b\nstep "One" 2s\n  show a b\n  token a -> b .red\n  say "go"\nstep\n  flash a->b nope`);
  assert.equal(d.steps.length, 2);
  assert.equal(d.steps[0].dur, 2);
  assert.deepEqual(d.steps[0].actions[1], { verb: "token", edges: ["a->b"], classes: ["red"], props: {}, line: 6 });
  assert.equal(d.steps[1].name, "step 2");
  const e = d.diags.filter((x) => x.severity === "error");
  assert.equal(e.length, 1);
  assert.equal(e[0].line, 9);
});

test("legend entries", () => {
  const d = parse(`legend k "Key"\n  -> "funds" .green\n  swatch "contract" .blue`);
  assert.deepEqual(d.nodes.get("k")!.items!.map((i) => [i.kind, i.label]), [["edge", "funds"], ["swatch", "contract"]]);
});

test("token refs with any arrow operator parse as edges", () => {
  const d = parse(`box a\nbox b\na ==> b\nstep\n  token a==>b\n  flash a ==> b`);
  assert.deepEqual(d.steps[0].actions.map((a) => (a.verb === "token" ? a.edges : a.verb === "flash" ? a.ids : [])), [["a->b"], ["a->b"]]);
  assert.equal(d.diags.filter((x) => x.severity === "error").length, 0);
});

test("set accepts only paint props", () => {
  const e = parse(`box a\nstep\n  set a w=20`).diags.filter((x) => x.severity === "error");
  assert.match(e[0].message, /would change the layout/);
});

test("placing a sequence participant warns", () => {
  const d = parse(`sequence s\n  box a at 3,3\n  box b\n  a -> b`);
  assert.equal(d.diags[0].code, "sequence-place");
});

test("legend auto lists tagged styles that the diagram uses, line samples for edges and swatches for nodes", () => {
  const src = `style funds .green legend="tokens"\nstyle msg dash=dashed legend="messages"\nstyle store .blue legend="storage"\nstyle unused .red legend="never shown"\nbox a .store\nbox b\na --> b .msg\nb -> a .funds\nlegend key "Key" auto\n  swatch "extra" .gray`;
  const d = parse(src);
  assert.deepEqual(d.nodes.get("key")!.items!.map((i) => [i.kind, i.op, i.label]), [["edge", "->", "tokens"], ["edge", "-->", "messages"], ["swatch", "", "storage"], ["swatch", "", "extra"]]);
  assert.equal(d.diags.length, 0);
  assert.equal(parse(`box a\nlegend k auto`).diags[0].code, "empty-legend");
});
