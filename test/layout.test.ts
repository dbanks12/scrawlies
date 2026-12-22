import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../src/parse.ts";
import { layout } from "../src/layout.ts";
import { compile } from "../src/index.ts";

const lay = (src: string) => layout(parse(src));
const box = (src: string, id: string) => lay(src).nodes.get(id)!.box;

test("pinned nodes sit exactly on the grid, relative to each other", () => {
  const l = lay(`box a at 0,0\nbox b at 10,5`);
  const a = l.nodes.get("a")!.box, b = l.nodes.get("b")!.box;
  assert.equal(b.x - a.x, 200);
  assert.equal(b.y - a.y, 100);
});

test("relative placement uses the gap and centres on the anchor", () => {
  const l = lay(`box a at 0,0\nbox b right-of a 3`);
  const a = l.nodes.get("a")!.box, b = l.nodes.get("b")!.box;
  assert.equal(b.x, a.x + a.w + 60);
  assert.equal(b.y + b.h / 2, a.y + a.h / 2);
});

test("auto layout ranks a chain along the flow direction", () => {
  const r = lay(`box a\nbox b\nbox c\na -> b\nb -> c`);
  const [a, b, c] = ["a", "b", "c"].map((id) => r.nodes.get(id)!.box);
  assert.ok(a.x < b.x && b.x < c.x);
  const d = lay(`flow down\nbox a\nbox b\na -> b`);
  assert.ok(d.nodes.get("a")!.box.y < d.nodes.get("b")!.box.y);
});

test("adding an auto node never moves pinned nodes", () => {
  const before = `box a at 0,0\nbox b at 12,0\na -> b`;
  const after = before + `\nbox c\nb -> c\nbox d\nd -> a`;
  for (const id of ["a", "b"]) assert.deepEqual(box(before, id), box(after, id));
  const l = lay(after);
  const b = l.nodes.get("b")!.box, c = l.nodes.get("c")!.box;
  assert.ok(c.x > b.x + b.w, "c goes after its predecessor");
});

test("auto nodes slide off pinned nodes instead of overlapping them", () => {
  const l = lay(`box a at 0,0\nbox x at 10,0\nbox b\na -> b`);
  const x = l.nodes.get("x")!.box, b = l.nodes.get("b")!.box;
  const overlap = b.x < x.x + x.w && x.x < b.x + b.w && b.y < x.y + x.h && x.y < b.y + b.h;
  assert.ok(!overlap);
});

test("a zone contains its children, positioned from its content corner", () => {
  const l = lay(`zone z "Z" at 10,10\n  box a at 0,0\n  box b at 15,5`);
  const z = l.nodes.get("z")!.box, a = l.nodes.get("a")!.box, b = l.nodes.get("b")!.box;
  assert.ok(z.x < a.x && z.y < a.y && z.x + z.w > b.x + b.w);
  assert.deepEqual(l.nodes.get("z")!.frame, [220, 260]);
  assert.deepEqual([a.x, a.y], [220, 260]);
});

test("a child at a negative position grows the zone outward and never moves its siblings", () => {
  const before = box(`zone z at 0,0\n  box a at 0,0`, "a");
  assert.deepEqual(box(`zone z at 0,0\n  box a at 0,0\n  box b at -10,0`, "a"), before);
  assert.deepEqual(box(`zone z at 0,0\n  box a at 0,0\n  box c left-of a`, "a"), before);
});

test("pinning an auto node where it already is moves nothing", () => {
  const src = `zone z "Z"\n  box a\n  box b\n  box c\na -> b\nb -> c`;
  const l = lay(src), a = l.nodes.get("a")!, f = l.nodes.get("z")!.frame;
  const pinned = src.replace("  box a\n", `  box a at ${(a.box.x - f[0]) / 20},${(a.box.y - f[1]) / 20}\n`);
  for (const id of ["a", "b", "c", "z"]) assert.deepEqual(box(pinned, id), box(src, id), id);
});

test("an empty sequence warns instead of crashing", () => {
  const l = lay(`sequence s "S"`);
  assert.equal(l.diags[0].code, "empty-sequence");
});

test("moving an anchored zone moves its children with it", () => {
  const src = (x: number) => `box o at 0,0\nzone z "Z" at ${x},0\n  box a at 1,1`;
  const a1 = box(src(10), "a"), a2 = box(src(20), "a");
  assert.equal(a2.x - a1.x, 200);
  assert.equal(a2.y, a1.y);
});

test("edges pick facing sides and spread shared ports", () => {
  const l = lay(`box a at 0,0\nbox b at 15,-3\nbox c at 15,3\na -> b\na -> c`);
  const [ab, ac] = l.edges;
  assert.equal(ab.fromSide, "right");
  assert.equal(ab.toSide, "left");
  assert.ok(ab.pts[0][1] < ac.pts[0][1], "ports are ordered by target position");
});

test("same-side elbow edges loop outside both nodes", () => {
  const l = lay(`flow down\nbox a\nbox b\na -> b\nb.left -> a.left route=elbow`);
  const e = l.edges[1], a = l.nodes.get("a")!.box;
  assert.ok(e.pts[1][0] < a.x);
});

test("layout is deterministic", () => {
  const src = `box a\nbox b\nbox c\na -> b\na -> c\nc -> a`;
  assert.deepEqual(JSON.stringify([...lay(src).nodes.values()].map((n) => n.box)), JSON.stringify([...lay(src).nodes.values()].map((n) => n.box)));
});

test("self-loops leave and enter by the named sides", () => {
  const l = lay(`box a at 0,0\na.top -> a.left out=20`);
  const e = l.edges[0], b = l.nodes.get("a")!.box;
  assert.equal(e.pts.length, 5);
  assert.ok(e.pts[1][1] < b.y, "goes up first");
  assert.ok(e.pts[3][0] < b.x, "comes back from the left");
});

test("elbow routes through waypoints with only horizontal and vertical segments", () => {
  const l = lay(`box a at 0,0\nbox b at 20,0\na.right -> b.bottom route=elbow via 30,10`);
  const pts = l.edges[0].pts;
  for (let i = 1; i < pts.length; i++) assert.ok(Math.abs(pts[i][0] - pts[i - 1][0]) < 0.6 || Math.abs(pts[i][1] - pts[i - 1][1]) < 0.6, `segment ${i} is axis-aligned`);
  assert.deepEqual(pts.find((p) => p[0] === 600 && p[1] === 200), [600, 200]);
});

test("route=avoid goes around nodes with axis-aligned segments, deterministically", () => {
  const src = `box a at 0,0\nbox m at 12,-1 size 6x5\nbox b at 24,0\na -> b route=avoid`;
  const straight = compile(src.replace(" route=avoid", "")).diags.map((d) => d.code);
  assert.ok(straight.includes("edge-through-node"), "the straight edge hits m");
  const c = compile(src);
  assert.ok(!c.diags.some((d) => d.code === "edge-through-node"), c.diags.map((d) => d.message).join());
  const pts = c.layout.edges[0].pts;
  for (let i = 1; i < pts.length; i++) assert.ok(Math.abs(pts[i][0] - pts[i - 1][0]) < 0.6 || Math.abs(pts[i][1] - pts[i - 1][1]) < 0.6, "axis-aligned");
  assert.deepEqual(compile(src).layout.edges[0].pts, pts);
});

test("routing avoid is a header default that route= overrides", () => {
  const l = lay(`routing avoid\nbox a at 0,0\nbox b at 20,5\na -> b\nb -> a route=straight`);
  assert.equal(l.edges[0].style.route, "avoid");
  assert.equal(l.edges[1].pts.length, 2);
});
