import { test } from "node:test";
import assert from "node:assert/strict";
import { compile, parse } from "../src/index.ts";
import { badImageSrc } from "../src/parse.ts";

const codes = (src: string, opts = {}) => compile(src, opts).diags.map((d) => d.code);
const errs = (src: string) => parse(src).diags.filter((d) => d.severity === "error").map((d) => d.code);

// Two stacked screens that swap at step 2, beside a box.
const SWAP = `title "Swap"
desc "Screens swap."
box a "App" at 0,0
image s1 "Deposit form" src="screens/one.png" at 10,0 size 6x10
image s2 "Confirm" src="screens/two.png" at 10,0 size 6x10
step "One" 1s
  say "one"
step "Two" 1s
  hide s1
  show s2`;

test("image: a well-formed image node parses without errors", () => {
  assert.deepEqual(errs(`image s "Alt" src="a/b.png" size 4x6`), []);
  assert.deepEqual(errs(`image s "Alt" src="../shared/b.png" size 4x6 fit=cover`), []);
  const n = parse(`image s "Alt" src="a.png" size 4x6`).nodes.get("s")!;
  assert.equal(n.shape, "image");
  assert.equal(n.props.src, "a.png");
});

test("image: src must be a plain relative path", () => {
  for (const bad of ["http://x/a.png", "data:image/png;base64,AA", "file:///etc/passwd", "/etc/passwd", "//host/a.png", "C:/a.png", "a\\\\b.png", ""])
    assert.deepEqual(errs(`image s "Alt" src="${bad}" size 4x6`), ["image-src"], bad);
  assert.ok(badImageSrc("a\0b"));
  assert.ok(badImageSrc("a b.png"));
  assert.ok(badImageSrc("a\u007f.png"));
  assert.equal(badImageSrc("screens/one.png"), undefined);
  assert.deepEqual(errs(`image s "Alt" size 4x6`), ["image-src"]);
});

test("image: size is required and positive; the place block can give it", () => {
  assert.deepEqual(errs(`image s "Alt" src="a.png"`), ["image-size"]);
  assert.deepEqual(errs(`image s "Alt" src="a.png" size 0x6`), ["image-size"]);
  assert.deepEqual(errs(`image s "Alt" src="a.png"\nplace\n  s at 0,0 size 4x6`), []);
});

test("image: bad fit, images in a sequence, and set on an image are errors; a class is info", () => {
  assert.deepEqual(errs(`image s "Alt" src="a.png" size 4x6 fit=stretch`), ["syntax"]);
  assert.ok(errs(`sequence q\n  box a\n  image s "Alt" src="a.png" size 4x6`).includes("syntax"));
  assert.deepEqual(errs(`zone z\n  image s "Alt" src="a.png" size 4x6`), []);
  assert.deepEqual(errs(`image s "Alt" src="a.png" size 4x6\nstep "x"\n  set s stroke=red`), ["syntax"]);
  const d = parse(`image s "Alt" src="a.png" size 4x6 .blue`).diags;
  assert.deepEqual(d.map((x) => [x.severity, x.code]), [["info", "image-class"]]);
});

test("image: without a resolver the href is the src, and the alt text goes into <desc>", () => {
  const { svg } = compile(SWAP);
  assert.match(svg, /<image id="scrawl-[a-z0-9-]+-img-1" width="120" height="200" preserveAspectRatio="xMidYMid meet" href="screens\/one\.png" data-src="screens\/one\.png"\/>/);
  assert.match(svg, /<desc[^>]*>Screens swap\. Images: Deposit form; Confirm\. Animation/);
  assert.match(svg, /data-scrawl-placeholder="scrawl-[a-z0-9-]+-img-1" display="none"/);
});

test("image: defs dedupe by href, size and fit, and are named in order of first use", () => {
  const src = `image a "A" src="x.png" at 0,0 size 4x4
image b "B" src="x.png" at 5,0 size 4x4
image c "C" src="x.png" at 10,0 size 4x6
image d "D" src="x.png" at 15,0 size 4x4 fit=cover
image e "E" src="y.png" at 20,0 size 4x4 fit=fill`;
  const { svg } = compile(src, { idPrefix: "p" });
  const defs = [...svg.matchAll(/<image id="([^"]+)"[^>]*preserveAspectRatio="([^"]+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(defs, [["p-img-1", "xMidYMid meet"], ["p-img-2", "xMidYMid meet"], ["p-img-3", "xMidYMid slice"], ["p-img-4", "none"]]);
  assert.deepEqual([...svg.matchAll(/<use href="#([^"]+)"/g)].map((m) => m[1]), ["p-img-1", "p-img-1", "p-img-2", "p-img-3", "p-img-4"]);
});

test("image: the resolver runs once per src, and the player's two views share one def", () => {
  const calls: string[] = [];
  const resolveAsset = (src: string) => { calls.push(src); return { href: `data:image/png;base64,${src.replace(/\W/g, "")}` }; };
  const { svg } = compile(SWAP, { player: true, resolveAsset });
  assert.deepEqual(calls, ["screens/one.png", "screens/two.png"]);
  assert.equal(svg.match(/<image /g)?.length, 2);
  assert.ok((svg.match(/<use /g)?.length ?? 0) >= 3, "the animated view has both screens, the final view has one");
  assert.doesNotMatch(svg, /data-scrawl-placeholder/, "embedded images need no browser placeholder");
});

test("image: an unresolved image draws a placeholder and reports the resolver's finding", () => {
  const c = compile(`image s "Alt" src="gone.png" size 4x6`, { resolveAsset: () => ({ diags: [{ severity: "error", code: "image-missing", message: "cannot read gone.png: ENOENT" }] }) });
  assert.doesNotMatch(c.svg, /<image /);
  assert.match(c.svg, /data-id="s"/);
  assert.match(c.svg, />Alt</);
  const d = c.diags.find((x) => x.code === "image-missing")!;
  assert.equal(d.severity, "error");
  assert.deepEqual(d.ids, ["s"]);
  assert.match(d.message, /ENOENT/);
  const thrown = compile(`image s "Alt" src="x.png" size 4x6`, { resolveAsset: () => { throw new Error("boom"); } });
  assert.match(thrown.diags.find((x) => x.code === "image-missing")!.message, /boom/);
});

test("image: hrefs are escaped", () => {
  const { svg } = compile(`image s "Alt" src="a.png" size 4x6`, { resolveAsset: () => ({ href: `x.png"/><script>alert(1)</script>` }) });
  assert.doesNotMatch(svg, /<script>alert/);
  assert.match(svg, /href="x\.png&quot;\/&gt;&lt;script&gt;/);
});

test("image: screens switch instantly at step boundaries, in SMIL and in frames", () => {
  const { svg } = compile(SWAP, { idPrefix: "p" });
  const line = (id: string) => svg.split("\n").find((l) => l.includes(`data-id="${id}"`))!;
  assert.match(line("s1"), /calcMode="discrete" values="1;0" keyTimes="0;0\.5"/);
  assert.match(line("s2"), /calcMode="discrete" values="0;1" keyTimes="0;0\.5"/);
  for (const t of [0.99, 1.0, 1.01, 1.15]) {
    const f = compile(SWAP, { mode: "frame", time: t }).svg;
    const ids = ["s1", "s2"].filter((id) => f.includes(`data-id="${id}"`));
    assert.deepEqual(ids, [t < 1 ? "s1" : "s2"], `t=${t}`);
    assert.doesNotMatch(f, /data-id="s[12]" opacity/, "never half-visible");
  }
  const fin = compile(SWAP, { mode: "static" }).svg;
  assert.ok(!fin.includes('data-id="s1"') && fin.includes('data-id="s2"'), "the final view shows the last screen");
});

test("image: images never ghost, even under `reveal ghost` or in a ghosted zone", () => {
  const src = `reveal ghost\nbox a\nzone z\n  image s "S" src="s.png" size 4x4\n  box b\nstep "x" 1s\n  say "x"\nstep "y" 1s\n  show s z`;
  const f = compile(src, { mode: "frame", time: 0.5 }).svg;
  assert.match(f, /data-id="b" opacity="0\.13"/, "a box ghosts");
  assert.doesNotMatch(f, /data-id="s"/, "the image is hidden instead");
});

test("lint: stacked screens that never show together do not overlap; other overlaps still warn", () => {
  assert.ok(!codes(SWAP).includes("overlap"));
  const together = SWAP.replace("  hide s1\n", "");
  assert.ok(codes(together).includes("overlap"), "visible together in step 2");
  const noSteps = `image s1 "A" src="a.png" at 0,0 size 4x4\nimage s2 "B" src="b.png" at 0,0 size 4x4`;
  assert.ok(codes(noSteps).includes("overlap"));
  const onBox = SWAP.replace(`box a "App" at 0,0`, `box a "App" at 10,0`);
  const d = compile(onBox).diags.filter((x) => x.code === "overlap");
  assert.equal(d.length, 2, "the box overlaps each screen");
});

test("lint: an image without alt text warns, and an image label never counts as overflow", () => {
  assert.ok(codes(`image s src="a.png" size 4x4`).includes("a11y-alt"));
  const c = codes(`image s "A very long alt text that would never fit in the box" src="a.png" size 2x2`);
  assert.ok(!c.includes("a11y-alt") && !c.includes("text-overflow"));
});

test("mermaid: an image becomes a labelled box, with a warning", async () => {
  const { toMermaid } = await import("../src/index.ts");
  const m = toMermaid(parse(`image s "Deposit form" src="a.png" size 4x4\nbox b\ns -> b`));
  assert.match(m.diagrams[0], /s\["Deposit form"\]/);
  assert.ok(m.warnings.includes("images become labelled boxes"));
});

test("the browser bundle imports no Node modules", async () => {
  const { build } = await import("esbuild");
  const r = await build({ entryPoints: [new URL("../src/web.ts", import.meta.url).pathname], bundle: true, write: false, platform: "browser", format: "esm", logLevel: "silent", metafile: true });
  const inputs = Object.keys(r.metafile!.inputs);
  assert.ok(!inputs.some((f) => f.startsWith("node:") || f.includes("image-file") || f.endsWith("src/node.ts")), inputs.join("\n"));
});

test("browser resolvers: URLs resolve against the diagram's URL, and markdown-it keeps site paths", async () => {
  const { urlAssetResolver } = await import("../src/index.ts");
  const r = urlAssetResolver("https://example.org/docs/diagrams/flow.scrawl");
  assert.equal(r("screens/a%20b.png").href, "https://example.org/docs/diagrams/screens/a%20b.png");
  assert.equal(r("../images/a.png").href, "https://example.org/docs/images/a.png");
  const MarkdownIt = (await import("markdown-it")).default;
  const scrawl = (await import("../src/markdown-it.ts")).default;
  const fence = "```scrawl\nimage s \"S\" src=\"screens/a.png\" size 4x4\n```\n";
  assert.match(new MarkdownIt().use(scrawl, { assetBase: "/docs/diagrams/" }).render(fence), /href="\/docs\/diagrams\/screens\/a\.png"/);
  assert.match(new MarkdownIt().use(scrawl).render(fence), /href="screens\/a\.png"/);
  assert.throws(() => new MarkdownIt().use(scrawl, { assetBase: "https://cdn.example/x/" }), /is a URL; use a path on this site/);
});

test("image: a view embeds only the images it can show", () => {
  const resolveAsset = (src: string) => ({ href: `data:image/png;base64,${src.replace(/\W/g, "")}` });
  const fin = compile(SWAP, { mode: "static", resolveAsset }).svg;
  assert.deepEqual([...fin.matchAll(/<image [^>]*href="([^"]+)"/g)].map((m) => m[1]), ["data:image/png;base64,screenstwopng"]);
  const frame = compile(SWAP, { mode: "frame", time: 0.5, resolveAsset }).svg;
  assert.deepEqual([...frame.matchAll(/<image [^>]*href="([^"]+)"/g)].map((m) => m[1]), ["data:image/png;base64,screensonepng"]);
});

test("image: whitespace and control characters cannot smuggle in an absolute URL", async () => {
  const { urlAssetResolver } = await import("../src/index.ts");
  for (const bad of [" https://evil.test/p.png", "\t//evil.test/p.png", "ht\ttps://evil.test/p.png", " data:image/png;base64,AA", "a\nb.png", "\u0001x.png"]) {
    assert.match(badImageSrc(bad) ?? "", /space or a control character/, JSON.stringify(bad));
    const c = compile(`image a "A" src="${bad.replace(/\n/g, "\\n")}" size 4x4`, { resolveAsset: urlAssetResolver("https://docs.test/d/x.scrawl") });
    assert.ok(c.diags.some((d) => d.code === "image-src"), JSON.stringify(bad));
    assert.doesNotMatch(c.svg, /<image /, JSON.stringify(bad));
  }
});

test("ids: the same source with different images gets different ids; markdown-it numbers identical fences", async () => {
  const { urlAssetResolver } = await import("../src/index.ts");
  const src = `image s "S" src="a.png" size 4x4`;
  const ids = (svg: string) => [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  const a = compile(src, { resolveAsset: urlAssetResolver("https://one.test/d/x.scrawl") }).svg;
  const b = compile(src, { resolveAsset: urlAssetResolver("https://two.test/d/x.scrawl") }).svg;
  assert.equal(compile(src, { resolveAsset: urlAssetResolver("https://one.test/d/x.scrawl") }).svg, a, "still deterministic");
  const shared = ids(a).filter((x) => ids(b).includes(x));
  assert.deepEqual(shared, [], `shared ids: ${shared}`);
  assert.equal(compile(`box a`).svg, compile(`box a`).svg);
  const MarkdownIt = (await import("markdown-it")).default;
  const scrawl = (await import("../src/markdown-it.ts")).default;
  const fence = "```scrawl\nimage s \"S\" src=\"a.png\" size 4x4\n```\n";
  const html = new MarkdownIt().use(scrawl).render(fence + "\n" + fence);
  const all = ids(html);
  assert.ok(all.length >= 6);
  assert.equal(new Set(all).size, all.length, `duplicate ids: ${all}`);
  assert.equal(new MarkdownIt().use(scrawl).render(fence + "\n" + fence), html, "the same page renders the same bytes");
});

test("markdown-it: a relative assetBase keeps its leading .. segments", async () => {
  const MarkdownIt = (await import("markdown-it")).default;
  const scrawl = (await import("../src/markdown-it.ts")).default;
  const href = (assetBase: string, src = "x.png") => {
    const html = new MarkdownIt().use(scrawl, { assetBase }).render("```scrawl\nimage s \"S\" src=\"" + src + "\" size 4x4\n```\n");
    return html.match(/<image [^>]*href="([^"]*)"/)![1];
  };
  assert.equal(href("../img/"), "../img/x.png");
  assert.equal(href("../../img/", "../shots/x.png"), "../../shots/x.png");
  assert.equal(href("img/"), "img/x.png");
  assert.equal(href("./img/", "./a/../x.png"), "img/x.png");
  assert.equal(href("/docs/diagrams/", "../images/x.png"), "/docs/images/x.png");
  assert.equal(href("/docs/", "../../x.png"), "/x.png");
  assert.equal(href("../img/page.html"), "../img/x.png", "a base without a slash names a file");
});

test("image: the animated SVG leaves out an image that is never visible", () => {
  const resolveAsset = (src: string) => ({ href: `data:image/png;base64,${src.replace(/\W/g, "")}` });
  const src = `image a "A" src="a.png" size 4x4\nimage b "B" src="b.png" size 6x6 at 20,0\nbox c\nstep "s"\n  hide b c`;
  const { svg } = compile(src, { resolveAsset });
  assert.equal(svg.match(/<image /g)!.length, 1, "b is hidden from step 1, and step 1 starts at time 0");
  assert.doesNotMatch(svg, /data-id="b"/);
  assert.match(svg, /data-id="c"/, "a box that fades out during step 1 is still drawn");
});

test("browser resolvers: same-origin images only", async () => {
  const { urlAssetResolver, sameOriginOnly } = await import("../src/index.ts");
  const page = "https://docs.test";
  // same origin: the base and the page agree
  assert.deepEqual(urlAssetResolver("https://docs.test/d/x.scrawl", page)("screens/a.png"), { href: "https://docs.test/d/screens/a.png" });
  // a cross-origin base (a diagram fetched from elsewhere, or asset-base pointing elsewhere)
  const r = urlAssetResolver("https://cdn.other/d/x.scrawl", page)("screens/a.png");
  assert.equal(r.href, undefined, "never fetched");
  assert.deepEqual(r.refused, { href: "https://cdn.other/d/screens/a.png", reason: "cross-origin image refused" });
  assert.equal(r.diags![0].code, "image-src");
  // the render marks the refused placeholder, so the page can report it
  const c = compile(`image s "S" src="screens/a.png" size 4x4`, { resolveAsset: urlAssetResolver("https://cdn.other/d/x.scrawl", page) });
  assert.doesNotMatch(c.svg, /<image /);
  assert.match(c.svg, /data-scrawl-refused="screens\/a\.png" data-href="https:\/\/cdn\.other\/d\/screens\/a\.png" data-reason="cross-origin image refused"/);
  // any resolver's output is checked: a custom one cannot point at another origin
  const custom = sameOriginOnly(() => ({ href: "https://tracker.test/p.png" }), page);
  assert.equal(custom("a.png").refused?.reason, "cross-origin image refused");
  assert.equal(sameOriginOnly(() => ({ href: "https://docs.test/a.png" }), page)("a.png").href, "https://docs.test/a.png");
  assert.equal(sameOriginOnly(() => ({ href: "//tracker.test/p.png" }), page)("a.png").href, undefined);
  assert.equal(sameOriginOnly(() => ({ href: "data:image/png;base64,AA" }), page)("a.png").href, "data:image/png;base64,AA");
  assert.equal(sameOriginOnly(() => ({ href: "img/a.png" }), page)("a.png").href, "img/a.png");
  // at build time (no page origin) every absolute href is refused
  assert.equal(sameOriginOnly(() => ({ href: "https://docs.test/a.png" }), undefined)("a.png").href, undefined);
});
