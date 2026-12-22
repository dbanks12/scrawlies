import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../src/parse.ts";
import { layout } from "../src/layout.ts";
import { compile, toMermaid } from "../src/index.ts";

const seq = (body: string) => `sequence s "S"\n  box w "Wallet"\n  box v "Vault"\n${body}`;

test("note over: with and without an ID, one or two participants (report #4)", () => {
  const d = parse(seq(`  note over w "one"\n  note n2 over w,v "two"\n  note over w, v "three"`));
  const notes = [...d.nodes.values()].filter((n) => n.over);
  assert.deepEqual(notes.map((n) => [n.id, n.over, n.label]), [["s-note-1", ["w"], "one"], ["n2", ["w", "v"], "two"], ["s-note-2", ["w", "v"], "three"]]);
  assert.equal(d.diags.filter((x) => x.severity === "error").length, 0);
  assert.deepEqual(d.nodes.get("s")!.children, ["w", "v", "s-note-1", "n2", "s-note-2"]);
});

test("generated note IDs never take an ID the author used", () => {
  const d = parse(`box s-note-1 at 0,10\n` + seq(`  note over w "a"\n  note over v "b"`) + `\nbox s-note-3 at 20,10`);
  const ids = [...d.nodes.values()].filter((n) => n.over).map((n) => n.id);
  assert.deepEqual(ids, ["s-note-2", "s-note-4"]);
  assert.equal(d.diags.filter((x) => x.code === "duplicate-id").length, 0);
});

test("note over: bad participants, too many, and use outside a sequence are errors", () => {
  const codes = (src: string) => parse(src).diags.filter((x) => x.severity === "error").map((x) => x.code);
  assert.deepEqual(codes(seq(`  note over x "?"`)), ["unknown-id"]);
  assert.deepEqual(codes(seq(`  note over w,v,w "?"`)), ["syntax"]);
  assert.match(parse(`box w\nnote over w "x"`).diags[0].message, /only inside a sequence/);
  assert.deepEqual(codes(seq(`  note n1 over w "a"\n  w -> n1 "no"`)), ["sequence"]);
});

test("`note over \"label\"` keeps its old meaning: a node whose ID is over", () => {
  const d = parse(`sequence s\n  box a\n  note over "Over"\n  a -> over "hi"`);
  assert.equal(d.nodes.get("over")!.label, "Over");
  assert.equal(d.nodes.get("over")!.over, undefined);
  assert.equal(d.diags.filter((x) => x.severity === "error").length, 0);
  assert.equal(parse(`note over "root note" at 0,0`).nodes.get("over")!.label, "root note");
});

test("notes take rows in source order, never overlap, and the frame fits them", () => {
  const l = layout(parse(seq(`  w -> v "deposit"\n  note over w "derive Vault\\nfrom immutables"\n  note over w,v "a note that is much wider than the space between the two lifelines"\n  note over v "c"\n  v -> w "ok"`)));
  const frame = l.nodes.get("s")!.box;
  const notes = ["s-note-1", "s-note-2", "s-note-3"].map((id) => l.nodes.get(id)!.box);
  const msgY = l.edges.map((e) => e.pts[0][1]);
  assert.ok(msgY[0] < notes[0].y && notes[2].y + notes[2].h < msgY[1], "deposit, notes, then ok");
  for (let i = 1; i < notes.length; i++) assert.ok(notes[i - 1].y + notes[i - 1].h <= notes[i].y, "consecutive notes do not overlap");
  for (const b of notes) assert.ok(b.x >= frame.x && b.x + b.w <= frame.x + frame.w, "inside the frame");
  assert.equal(l.nodes.get("s-note-1")!.lines.length, 2, "a newline makes a second line");
});

test("notes have no lifeline, animate by ID, and export to Mermaid in order", () => {
  const src = seq(`  w -> v "deposit"\n  note n1 over w "derive"\n  v -> w "ok"\nstep "a" 1s\n  show n1`);
  const c = compile(src, { mode: "static" });
  assert.equal((c.svg.match(/stroke-dasharray="5 6"/g) ?? []).length, 2, "two lifelines, none for the note");
  assert.doesNotMatch(compile(src, { mode: "frame", time: 0 }).svg, /data-id="n1"/, "hidden before its step");
  assert.match(compile(src, { mode: "frame", time: 0.9 }).svg, /data-id="n1"/, "shown in its step");
  const m = toMermaid(compile(src).doc).diagrams[0];
  assert.match(m, /w->>v: deposit\n  Note over w: derive\n  v->>w: ok/);
  assert.doesNotMatch(m, /participant n1/);
});
