import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, toMermaid, toMermaidMarkdown } from "../src/index.ts";

const flow = (src: string) => toMermaid(compile(src).doc, { layout: compile(src).layout });

test("#5: arrows follow the resolved style (dash, width) and keep their heads", () => {
  const d = flow(`style msg dash=dashed\nstyle heavy width=3\nbox a\nbox b\na -> b "m" .msg\na --> b\na -> b .heavy\na <-> b\na -- b\nb <--> a\na ..> b`);
  const lines = d.diagrams[0].split("\n").filter((l) => /^  [ab] /.test(l));
  assert.deepEqual(lines, ['  a -.->|"m"| b', "  a -.-> b", "  a ==> b", "  a <--> b", "  a --- b", "  b <-.-> a", "  a -.-> b"]);
  assert.ok(d.warnings.includes("dotted lines become Mermaid's dashed style"));
  const seq = toMermaid(compile(`style msg dash=dashed\nsequence s\n  box a\n  box b\n  a -> b "x" .msg\n  a -- b "y"\n  a <-> b "z"`).doc).diagrams[0];
  assert.match(seq, /a-->>b: x\n  a->b: y\n  a<<->>b: z/);
});

test("#6: autonumber numbers messages in the render, and exports as Mermaid autonumber", () => {
  const src = `sequence s autonumber\n  box a "A"\n  box b "B"\n  a -> b "first"\n  note over a "not counted"\n  b --> a "second"\n  a -> b`;
  const c = compile(src);
  assert.deepEqual(c.layout.edges.map((e) => e.label?.lines.join(" ")), ["1. first", "2. second", "3."]);
  const m = toMermaid(c.doc).diagrams[0];
  assert.match(m, /sequenceDiagram\n  autonumber\n/);
  assert.match(m, /a->>b: first\n  Note over a: not counted\n  b-->>a: second/, "Mermaid keeps the plain labels");
  assert.match(c.svg, /2\. second/);
});

test("#7: only exports one diagram, reports the rest as omitted, and rejects bad IDs", () => {
  const src = `sequence s at 0,0\n  box a "A"\n  box b "B"\n  a -> b "go"\nzone phone "Wallet" right-of s 4\n  box screen "screen"\n  box s2 "next"\nbox other\nother -> screen`;
  const seqOnly = toMermaid(compile(src).doc, { only: "s" });
  assert.equal(seqOnly.diagrams.length, 1);
  assert.match(seqOnly.diagrams[0], /^sequenceDiagram/);
  assert.deepEqual(seqOnly.omitted, ["zone phone (2 nodes)", "box other"]);
  const zoneOnly = toMermaid(compile(src).doc, { only: "phone" });
  assert.equal(zoneOnly.diagrams.length, 1);
  assert.match(zoneOnly.diagrams[0], /subgraph phone/);
  assert.doesNotMatch(zoneOnly.diagrams[0], /other/);
  assert.ok(zoneOnly.omitted.includes("1 edge crossing the cut"));
  assert.equal(zoneOnly.warnings.length === 0 || !zoneOnly.warnings.some((w) => w.startsWith("omitted")), true, "omissions are not losses");
  assert.throws(() => toMermaid(compile(src).doc, { only: "nope" }), /no node, zone or sequence "nope"/);
  assert.throws(() => toMermaid(compile(src).doc, { only: "screen" }), /inside "phone"/);
  assert.equal(toMermaidMarkdown(compile(src).doc, { only: "s" }).markdown.match(/```mermaid/g)!.length, 1);
});

test("#8: rows (flow right) and columns (flow down) of unconnected siblings become ~~~ chains", () => {
  const grid = `zone z "Buckets"\n  box d0 at 0,0\n  box d1 at 6,0\n  box d2 at 12,0\n  box e0 at 0,4\n  box e1 at 6,4\n  box e2 at 12,4`;
  const lr = flow(grid).diagrams[0];
  assert.deepEqual(lr.split("\n").filter((l) => l.includes("~~~")), ["  d0 ~~~ d1", "  d1 ~~~ d2", "  e0 ~~~ e1", "  e1 ~~~ e2"]);
  assert.match(lr, /subgraph z\["Buckets"\]\n    direction LR/);
  const tb = flow(`flow down\n${grid}`).diagrams[0];
  assert.deepEqual(tb.split("\n").filter((l) => l.includes("~~~")), ["  d0 ~~~ e0", "  d1 ~~~ e1", "  d2 ~~~ e2"]);
  assert.doesNotMatch(toMermaid(compile(grid).doc).diagrams[0], /~~~/, "no layout, no structure links");
});

test("#8: structure links never duplicate or fight a real edge, and stay after linkStyle'd edges", () => {
  const d = flow(`box a at 0,0\nbox b at 8,0\nbox c at 16,0\na -> b .green\nc -> a .red`).diagrams[0];
  assert.doesNotMatch(d, /~~~/, "a -> b is already an edge, and b ~~~ c would close the cycle c -> a -> b -> c");
  const e = flow(`box a at 0,0\nbox b at 8,0\nbox c at 16,0\na -> c .green`).diagrams[0];
  const lines = e.split("\n");
  assert.ok(lines.findIndex((l) => l.includes("~~~")) > lines.findIndex((l) => l.includes("a --> c")), "invisible links follow real edges");
  assert.match(e, /linkStyle 0 stroke:#2f9e44/, "linkStyle 0 still means the real edge");
});
