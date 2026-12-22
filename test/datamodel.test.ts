// Tables with field ports, queues, and the data-model edge cases (docs session feature request).
import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, format, rename, toExcalidraw, toMermaid } from "../src/index.ts";
import { fieldRowY, queueMetrics, tableMetrics, type LEdge, type Layout } from "../src/layout.ts";
import { PALETTE } from "../src/style.ts";

const codes = (src: string) => compile(src).diags.filter((d) => !d.code.startsWith("a11y")).map((d) => d.code);
const edge = (lay: Layout, id: string): LEdge => lay.edges.find((e) => e.id === id)!;
const row = (lay: Layout, t: string, f: string) => { const n = lay.nodes.get(t)!; return n.box.y + fieldRowY(n.decl, n.style, f); };
const inside = (lay: Layout, id: string, p: number[]) => { const b = lay.nodes.get(id)!.box; return p[0] > b.x + 1 && p[0] < b.x + b.w - 1 && p[1] > b.y + 1 && p[1] < b.y + b.h - 1; };

const TWO = `table a "a" at 0,0
  id pk key=blue
  b_id fk key=green
table b "b" at 20,0
  id pk key=green
  a_id fk key=blue`;

test("table fields parse tags, key, note and a more row", () => {
  const { doc } = compile(`table t "t"\n  id pk key=blue\n  owner unique fk key=open "address"\n  amount "u128"\n  more 3`);
  const t = doc.nodes.get("t")!;
  assert.deepEqual(t.fields!.map((f) => [f.name, f.tags, f.key, f.note]), [["id", ["pk"], "blue", undefined], ["owner", ["unique", "fk"], "open", "address"], ["amount", [], undefined, "u128"]]);
  assert.equal(t.more, 3);
});

test("bad table bodies are errors", () => {
  assert.ok(codes(`table t\n  id\n  id`).includes("duplicate-field"));
  assert.ok(codes(`table t\n  id wat`).includes("syntax"));
  assert.ok(codes(`table t\n  id colour=red`).includes("syntax"));
  assert.ok(codes(`table t\n  more 2\n  id`).includes("syntax"));
  assert.ok(codes(`table t\n  more x`).includes("syntax"));
});

test("field endpoints resolve after parsing, and bad ones are errors", () => {
  assert.deepEqual(codes(`b.a_id -> a.id\n${TWO}`), []);
  assert.ok(codes(`${TWO}\na.nope -> b.id`).includes("unknown-field"));
  assert.ok(codes(`box x\nbox y\nx.nope -> y`).includes("unknown-field"));
  assert.ok(codes(`${TWO}\na.b_id.top -> b.id`).includes("field-side"));
  const e = compile(`${TWO}\na.b_id.left -> b.id.right`).doc.edges[0];
  assert.deepEqual([e.fromField, e.fromSide, e.toField, e.toSide], ["b_id", "left", "id", "right"]);
});

test("a field named like a side is reachable, and the bare form warns", () => {
  const src = `table t at 0,0\n  top\nbox x at 20,0\nx -> t.top`;
  assert.ok(codes(src).includes("field-shadowed"));
  const e = compile(`table t at 0,0\n  top\nbox x at 20,0\nx -> t.top.right`).doc.edges[0];
  assert.equal(e.toField, "top");
});

test("a field port sits on its row, on the side that faces the other table", () => {
  const { layout: lay } = compile(`${TWO}\na.b_id -> b.id`);
  const e = edge(lay, "a->b"), A = lay.nodes.get("a")!.box, B = lay.nodes.get("b")!.box;
  assert.equal(e.fromSide, "right"); assert.equal(e.toSide, "left");
  assert.ok(Math.abs(e.pts[0][1] - row(lay, "a", "b_id")) < 0.01);
  assert.ok(Math.abs(e.pts.at(-1)![1] - row(lay, "b", "id")) < 0.01);
  assert.ok(e.pts[0][0] > A.x + A.w && e.pts.at(-1)![0] < B.x);
  // stacked tables (x ranges overlap): both ends on the right, looping out, never doubling back
  const st = compile(`${TWO.replace("at 20,0", "at 0,10")}\na.b_id -> b.id`);
  const s2 = edge(st.layout, "a->b");
  assert.deepEqual([s2.fromSide, s2.toSide], ["right", "right"]);
  assert.ok(!st.diags.some((d) => d.code === "edge-backtrack"));
});

test("edges sharing a row spread inside it, and crowding is reported", () => {
  const n = 8;
  const src = `table hub at 20,0\n  id pk\n${Array.from({ length: n }, (_, i) => `table s${i} at 0,${i * 6}\n  hub_id fk`).join("\n")}\n${Array.from({ length: n }, (_, i) => `s${i}.hub_id -> hub.id`).join("\n")}`;
  const c = compile(src), hub = c.layout.nodes.get("hub")!, m = tableMetrics(hub.decl, hub.style);
  const ys = c.layout.edges.map((e) => e.pts.at(-1)![1]);
  const y0 = row(c.layout, "hub", "id");
  assert.equal(new Set(ys.map((y) => y.toFixed(2))).size, n);
  for (const y of ys) assert.ok(Math.abs(y - y0) <= m.rowH / 2 - 3 + 1e-9);
  assert.ok(c.diags.some((d) => d.code === "port-crowded"));
  assert.ok(!compile(`${TWO}\na.b_id -> b.id\nb.a_id -> a.id`).diags.some((d) => d.code === "port-crowded"));
});

test("field-port edges take the FROM key colour and elbow routing, below any explicit style", () => {
  const base = `${TWO}\n`;
  assert.equal(edge(compile(base + "a.b_id -> b.id").layout, "a->b").style.stroke, PALETTE.green[0]);
  assert.equal(edge(compile(base + "a.b_id -> b.id").layout, "a->b").style.route, "elbow");
  assert.equal(edge(compile(base + "a.b_id -> b.id stroke=red").layout, "a->b").style.stroke, PALETTE.red[0]);
  assert.equal(edge(compile(base + "a.b_id -> b.id .red").layout, "a->b").style.stroke, PALETTE.red[0]);
  assert.equal(edge(compile("style edges stroke=pink\n" + base + "a.b_id -> b.id").layout, "a->b").style.stroke, PALETTE.pink[0]);
  assert.equal(edge(compile(base + "a.b_id -> b.id route=curve").layout, "a->b").style.route, "curve");
  assert.equal(edge(compile("routing avoid\n" + base + "a.b_id -> b.id").layout, "a->b").style.route, "elbow");
  // key=open and plain node ends do not colour the edge
  assert.equal(edge(compile(`table a at 0,0\n  x key=open\ntable b at 20,0\n  id\na.x -> b.id`).layout, "a->b").style.stroke, "#1e1e1e");
  assert.equal(edge(compile(base + "a -> b.id").layout, "a->b").style.stroke, "#1e1e1e");
  // dashed and labelled field-port edges keep both
  const d = edge(compile(base + 'a.b_id --> b.id "nullable"').layout, "a->b");
  assert.equal(d.style.dash, "dashed"); assert.equal(d.label?.lines[0], "nullable");
});

test("self references loop outside the table on one side, or around below for opposite sides", () => {
  const src = `table t at 0,0\n  id pk\n  parent_id fk\n`;
  const same = compile(src + "t.parent_id -> t.id");
  const e = edge(same.layout, "t->t");
  assert.deepEqual([e.fromSide, e.toSide], ["right", "right"]);
  assert.ok(e.pts.slice(1, -1).every((p) => !inside(same.layout, "t", p)));
  const opp = compile(src + "t.parent_id -> t.id.left");
  const o = edge(opp.layout, "t->t"), b = opp.layout.nodes.get("t")!.box;
  assert.deepEqual([o.fromSide, o.toSide], ["right", "left"]);
  assert.ok(o.pts.some((p) => p[1] > b.y + b.h));
  assert.ok(!opp.diags.some((d) => d.code === "edge-through-node"));
  // the same row on both ends: still two distinct ports
  const row1 = edge(compile(`table t at 0,0\n  id pk\nt.id -> t.id`).layout, "t->t");
  assert.ok(Math.abs(row1.pts[0][1] - row1.pts.at(-1)![1]) > 1);
});

test("mutual FKs between two tables do not run on top of each other", () => {
  const c = compile(`${TWO}\na.b_id -> b.id\nb.a_id -> a.id`);
  assert.ok(!c.diags.some((d) => d.code === "edge-overlap"), JSON.stringify(c.diags));
  const [p, q] = c.layout.edges.map((e) => e.pts);
  assert.notEqual(Math.round(p[1][0]), Math.round(q[1][0]));
});

test("an edge from a field to a zone routes and lints cleanly", () => {
  const c = compile(`zone z "Group" at 30,0\n  box k\ntable t at 0,0\n  id pk\n  z_id fk key=teal\nt.z_id -> z "writes"`);
  assert.deepEqual(c.diags.filter((d) => d.severity !== "info").map((d) => d.code), []);
  assert.ok(edge(c.layout, "t->z").pts.length >= 2);
});

test("stub and collapsed tables: no fields, a caption row, the dimming recipe", () => {
  const c = compile(`style stub opacity=0.55 dash=dashed\ntable s "chain_blocks" .stub sub="owned elsewhere"\ntable e "empty"`);
  const s = c.layout.nodes.get("s")!, e = c.layout.nodes.get("e")!, m = tableMetrics(s.decl, s.style);
  assert.ok(s.box.h >= m.headH + m.rowH && e.box.h < s.box.h);
  assert.equal(s.style.opacity, 0.55);
  assert.match(c.svg, /owned elsewhere/);
});

test("tables never clip rows: a short fixed height grows and lint reports the request", () => {
  const c = compile(`table t at 0,0 size 6x2\n  a\n  b\n  c\n  d`);
  const t = c.layout.nodes.get("t")!;
  assert.ok(t.box.h > 40);
  const d = c.diags.find((x) => x.code === "text-overflow")!;
  assert.match(d.message, /asks for 40px; it grows to \d+px/);
  assert.ok(codes(`table t w=3\n  a_very_long_field_name`).includes("text-overflow"));
});

test("queues: default slots, slot lines, validation and fixed-height overflow", () => {
  const q = compile(`queue q "inbox"`).layout.nodes.get("q")!;
  assert.equal(queueMetrics(q.decl, q.style).slots.length, 4);
  const l = compile(`queue q\n  slot "a.b"\n  slot\n  more`).doc.nodes.get("q")!;
  assert.deepEqual(l.slots!.map((s) => [s.label, !!s.more]), [["a.b", false], [undefined, false], [undefined, true]]);
  for (const bad of ["queue q slots=0", "queue q slots=13", "queue q slots=x", `queue q slots=2\n  slot`, `queue q\n  slot "a" "b"`, `queue q\n  ${Array(13).fill("slot").join("\n  ")}`])
    assert.ok(codes(bad).includes("syntax"), bad);
  const small = compile(`queue q size 4x4\n  ${Array(6).fill("slot").join("\n  ")}`);
  assert.match(small.diags.find((d) => d.code === "text-overflow")!.message, /fits \d of 6 slots/);
  // a long slot label widens the queue
  const wide = compile(`queue q\n  slot "a.very.long.topic.name.here"`).layout.nodes.get("q")!;
  assert.ok(wide.box.w > 200);
});

test("several labelled edges in and out of a queue get separate ports", () => {
  const c = compile(`queue q at 10,8\nbox a at 0,0\nbox b at 10,0\nbox c at 20,0\nbox x at 0,20\nbox y at 20,20\na -> q.top "one"\nb -> q.top "two"\nc -> q.top "three"\nq.bottom -> x "out"\nq.bottom -> y "out2"`);
  const tops = c.layout.edges.filter((e) => e.decl.to === "q").map((e) => Math.round(e.pts.at(-1)![0]));
  assert.equal(new Set(tops).size, 3);
  assert.ok(!c.diags.some((d) => d.code === "label-collision"), JSON.stringify(c.diags));
});

test("nested zones hold tables and queues together", () => {
  const c = compile(`zone db "DB" .gray\n  zone core "Core" .yellow\n    table t\n      id pk\n  zone qs "Queues" .blue right-of core\n    queue q`);
  assert.deepEqual(c.diags.filter((d) => d.severity !== "info").map((d) => d.code), []);
});

test("rename updates field endpoints but never field names", () => {
  const src = `table vaults\n  id pk\n  vaults\ntable x\n  v_id\nx.v_id -> vaults.id`;
  const out = rename(src, "vaults", "vault");
  assert.match(out, /^table vault$/m);
  assert.match(out, /^  vaults$/m);
  assert.match(out, /x\.v_id -> vault\.id/);
});

test("fmt keeps table and queue bodies nested, even for fields named like statements", () => {
  const src = `table t\n    place pk\n    step   key=blue\n    more 2\nqueue q\n      slot  "a"\n      more\nbox b`;
  const f = format(src);
  assert.equal(f, `table t\n  place pk\n  step key=blue\n  more 2\nqueue q\n  slot "a"\n  more\nbox b\n`);
  assert.equal(format(f), f);
  assert.deepEqual(codes(f), []);
});

test("exports list fields and slots, and report the lost field ports", () => {
  const src = `${TWO}\nqueue q\n  slot "e.v"\na.b_id -> b.id`;
  const m = toMermaid(compile(src).doc);
  assert.match(m.diagrams[0], /a\["a<br\/>id PK<br\/>b_id FK"\]/);
  assert.match(m.diagrams[0], /q\["q<br\/>e\.v"\]/);
  assert.ok(m.warnings.includes("table field ports become table edges"));
  const x = toExcalidraw(compile(src).layout);
  assert.ok(x.scene.elements.some((el) => el.type === "text" && String(el.text).includes("b_id FK")));
  assert.ok(x.warnings.some((w) => w.includes("field ports")));
});

test("tables and queues render deterministically", () => {
  const src = `${TWO}\nqueue q at 40,0\n  slot "x"\n  more\na.b_id -> b.id`;
  const one = compile(src).svg;
  assert.equal(compile(src).svg, one);
  assert.match(one, /b_id/);
  assert.match(one, /<circle [^>]*fill="#2f9e44"/);
});
