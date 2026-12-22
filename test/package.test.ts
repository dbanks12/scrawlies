import { test } from "node:test";
import assert from "node:assert/strict";
import MarkdownIt from "markdown-it";
import scrawl from "../src/markdown-it.ts";
import { renderPng, renderSvg } from "../src/node.ts";

test("the markdown-it plugin turns scrawl fences into inline SVG and leaves other fences alone", () => {
  const seen: number[] = [];
  const md = new MarkdownIt().use(scrawl, { onDiagnostics: (d) => seen.push(d.length) });
  const html = md.render("# Doc\n\n```scrawl\nbox a\nbox b\na -> b\n```\n\n```js\nlet x = 1\n```\n");
  assert.match(html, /<figure class="scrawl-diagram"><svg/);
  assert.match(html, /<code class="language-js">/);
  assert.equal(seen.length, 1);
});

test("the Node API renders PNG and self-contained SVG", async () => {
  const png = await renderPng(`box a\nbox b\na -> b`, { scale: 1 });
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  const { svg } = renderSvg(`box a`);
  assert.match(svg, /@font-face\{font-family:Virgil;src:url\(data:font\/woff2;base64,/);
});

test("the custom element module imports safely outside a browser", async () => {
  const m = await import("../src/element.ts");
  assert.equal(typeof m.defineScrawlElement, "function");
  m.defineScrawlElement(); // no customElements in Node: a no-op
});
