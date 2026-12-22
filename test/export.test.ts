import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, toMermaid, toMermaidMarkdown, toExcalidraw, importExcalidraw } from "../src/index.ts";

test("mermaid: zones become subgraphs, reserved ids are prefixed, labels keep subtitles and escape quotes", () => {
  const { diagrams, warnings } = toMermaid(compile(`zone z "Zone"\n  box call "Say \\"hi\\"" sub="v2" .blue\nbox db\ncall -> db "q" .green`).doc);
  assert.equal(diagrams.length, 1);
  const d = diagrams[0];
  assert.match(d, /subgraph z\["Zone"\]/);
  assert.match(d, /n_call\["Say #quot;hi#quot;<br\/>v2"\]/);
  assert.match(d, /n_call -->\|"q"\| db/);
  assert.match(d, /style n_call fill:#a5d8ff,stroke:#1971c2/);
  assert.match(d, /linkStyle 0 stroke:#2f9e44/);
  assert.deepEqual(warnings, []);
});

test("mermaid: each sequence block is its own diagram, and losses are reported", () => {
  const src = `title "T"\nbox x at 0,0\nsequence s\n  actor u "User"\n  box p "Portal"\n  u -> p "deposit; now"\n  p --> u\nstep "a" 1s\n  show x`;
  const { diagrams, warnings } = toMermaid(compile(src).doc);
  assert.equal(diagrams.length, 2);
  assert.match(diagrams[1], /actor u as User\n  participant p as Portal\n  u->>p: deposit#59; now\n  p-->>u: /);
  assert.ok(warnings.some((w) => w.startsWith("positions")));
  assert.ok(warnings.includes("animation steps and captions"));
  assert.equal(toMermaidMarkdown(compile(src).doc).markdown.match(/```mermaid/g)!.length, 2);
});

const exSrc = `zone z "Zone" at 0,0\n  box a "A" at 0,0\n  box b "B" at 12,0\nbox c "C" at 0,10\na -> b "go"\na -> c`;

test("excalidraw: deterministic scene, labels bound to their shapes, arrows bound both ways", () => {
  const one = JSON.stringify(toExcalidraw(compile(exSrc).layout).scene);
  assert.equal(JSON.stringify(toExcalidraw(compile(exSrc).layout).scene), one);
  const els = toExcalidraw(compile(exSrc).layout).scene.elements;
  const by = new Map(els.map((e) => [e.id, e]));
  const arrow = els.find((e) => e.type === "arrow" && (e.customData as { scrawlId: string }).scrawlId === "a->b")!;
  assert.deepEqual([(arrow.startBinding as { elementId: string }).elementId, (arrow.endBinding as { elementId: string }).elementId], ["a", "b"]);
  for (const id of ["a", "b"]) assert.ok(by.get(id)!.boundElements!.some((x) => x.id === arrow.id));
  const label = by.get("a-label")!;
  assert.equal(label.containerId, "a");
  assert.ok(by.get("a")!.boundElements!.some((x) => x.id === "a-label"));
  assert.ok(els.findIndex((e) => e.id === "z") < els.findIndex((e) => e.id === "a"), "zones sit below their children");
});

test("excalidraw import writes only the moved node, in its own frame", () => {
  const scene = toExcalidraw(compile(exSrc).layout).scene;
  const b = scene.elements.find((e) => e.id === "b")!;
  b.x = (b.x as number) + 40; b.y = (b.y as number) + 20;
  const r = importExcalidraw(exSrc, scene);
  assert.deepEqual(r.moved, ["b"]);
  const changed = r.source.split("\n").filter((l, i) => l !== exSrc.split("\n")[i]);
  assert.deepEqual(changed, ["  box b \"B\" at 14,1"], "b is 2,1 grid units further, relative to its zone");
  assert.deepEqual(importExcalidraw(exSrc, toExcalidraw(compile(exSrc).layout).scene).moved, [], "an unedited scene changes nothing");
});

test("excalidraw import: moving a zone alone moves its anchor, and its children stay where the scene put them", () => {
  const scene = toExcalidraw(compile(exSrc).layout).scene;
  const z = scene.elements.find((e) => e.id === "z")!;
  z.x = (z.x as number) + 100;
  const r = importExcalidraw(exSrc, scene);
  const lay = compile(r.source).layout;
  assert.deepEqual(r.moved, ["z", "a", "b"]);
  for (const id of ["a", "b"]) assert.equal(lay.nodes.get(id)!.box.x, compile(exSrc).layout.nodes.get(id)!.box.x, `${id} stays put`);
  // a zone always contains its children, so its box grows back over them; its anchor moved
  assert.equal(lay.nodes.get("z")!.frame[0], compile(exSrc).layout.nodes.get("z")!.frame[0] + 100);
  assert.equal(lay.nodes.get("z")!.box.x, compile(exSrc).layout.nodes.get("z")!.box.x);
});

test("exports credit the Scrawl repo unless asked not to", () => {
  const c = compile(`box a\nbox b\na -> b`);
  const md = toMermaidMarkdown(c.doc).markdown;
  assert.match(md, /A more expressive version of this diagram was authored using \[dbanks12\/scrawlies\]\(https:\/\/github\.com\/dbanks12\/scrawlies\)\./);
  assert.ok(md.indexOf("```\n") < md.indexOf("authored using"), "the credit comes after the diagram");
  assert.doesNotMatch(toMermaidMarkdown(c.doc, { credit: false }).markdown, /authored using/);
  const els = toExcalidraw(c.layout).scene.elements;
  const credit = els.find((e) => e.id === "scrawl-credit")!;
  assert.equal(credit.link, "https://github.com/dbanks12/scrawlies");
  const bottom = Math.max(...els.filter((e) => e !== credit).map((e) => Number(e.y) + Number(e.height)));
  assert.ok(Number(credit.y) > bottom, "below the diagram");
  assert.equal(toExcalidraw(c.layout, { credit: false }).scene.elements.find((e) => e.id === "scrawl-credit"), undefined);
});
