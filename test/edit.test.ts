import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { format, setPlacement, rename } from "../src/edit.ts";
import { compile } from "../src/index.ts";

const changed = (a: string, b: string) => { const x = a.split("\n"), y = b.split("\n"); return y.filter((l, i) => l !== x[i]).length + Math.abs(x.length - y.length); };

test("format normalises spacing, nesting and arrows, and is idempotent", () => {
  const src = `title   "T"\n\n\n\nzone z "Z"\n    box a   "A"  .blue\n    box b\na->b   "x"   # note\n`;
  const f = format(src);
  assert.equal(f, `title "T"\n\nzone z "Z"\n  box a "A" .blue\n  box b\na -> b "x"  # note\n`);
  assert.equal(format(f), f);
});

test("every example is already formatted", () => {
  for (const f of readdirSync(new URL("../examples", import.meta.url)).filter((x) => x.endsWith(".scrawl"))) {
    const src = readFileSync(new URL(`../examples/${f}`, import.meta.url), "utf8");
    assert.equal(format(src), src, f);
  }
});

test("moving a node with inline placement changes exactly one line", () => {
  const src = `box a at 1,1 .blue\nbox b right-of a 2\n`;
  const out = setPlacement(src, "b", 9, 4.5);
  assert.equal(out, `box a at 1,1 .blue\nbox b at 9,4.5\n`);
  assert.equal(changed(src, out), 1);
});

test("moving a node in the place block edits its entry", () => {
  const src = `box a\nbox b\n\nplace\n  a at 0,0\n  b at 5,0\n`;
  const out = setPlacement(src, "a", 2, 3);
  assert.equal(changed(src, out), 1);
  assert.deepEqual(compile(out).doc.nodes.get("a")!.place, { kind: "at", x: 2, y: 3 });
});

test("moving an auto-laid node adds a sorted place entry", () => {
  const src = `box a\nbox c\n\nplace\n  a at 0,0\n  d at 1,1\n`;
  const out = setPlacement(src, "c", 4, 4);
  assert.match(out, /  a at 0,0\n  c at 4,4\n  d at 1,1/);
  const fresh = setPlacement(`box a\n`, "a", 1, 2);
  assert.equal(fresh, `box a\n\nplace\n  a at 1,2\n`);
});

test("rename updates declarations, edges, ports, placements and steps, but not strings", () => {
  const src = `box api "api docs"\nbox db\napi.right -> db "api call"\nbox x below api\nstep\n  token api->db\nplace\n  api at 0,0`;
  const out = rename(src, "api", "gateway");
  assert.equal(out, `box gateway "api docs"\nbox db\ngateway.right -> db "api call"\nbox x below gateway\nstep\n  token gateway->db\nplace\n  gateway at 0,0`);
  assert.equal(compile(out).diags.filter((d) => d.severity === "error").length, 0);
});

test("a node's box maps back to its `at` through frameOf (what a drag uses)", async () => {
  const { frameOf } = await import("../src/web.ts");
  const src = `zone w "Auto"\n  box a at 5,4\nzone z "Anchored" at 30,2\n  box b at 1,2\nbox c at -3,9`;
  const c = compile(src);
  for (const [id, x, y] of [["a", 5, 4], ["b", 1, 2], ["c", -3, 9]] as const) {
    const n = c.layout.nodes.get(id)!, f = frameOf(c.layout, id);
    assert.deepEqual([(n.box.x - f[0]) / 20, (n.box.y - f[1]) / 20], [x, y], id);
  }
});

test("rename refuses an id that already exists, and move refuses sequence participants", () => {
  assert.throws(() => rename(`box a\nbox b`, "a", "b"), /already exists/);
  assert.throws(() => setPlacement(`sequence s\n  box a\n  box b\n  a -> b`, "a", 1, 1), /sequence participant/);
});
