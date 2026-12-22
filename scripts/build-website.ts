// Build the public showcase page into website/dist: page, browser bundle, font, diagram
// sources, example screens, a player SVG and a social preview image.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { renderPng, renderSvg } from "../src/node.ts";

const root = new URL("../", import.meta.url).pathname;
const web = `${root}website/`;
const out = `${web}dist/`;
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}examples/screens`, { recursive: true });

execFileSync("npx", ["esbuild", "src/web.ts", "--bundle", "--format=iife", "--global-name=Scrawl", "--minify", `--outfile=${out}scrawl.web.js`], { cwd: root, stdio: "inherit" });

const sources: Record<string, string> = {};
const read = (dir: string) => {
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".scrawl"))) sources[f.replace(/\.scrawl$/, "")] = readFileSync(`${dir}${f}`, "utf8");
};
read(`${root}examples/`);
read(`${web}diagrams/`);
sources["scrawl-pipeline"] = readFileSync(`${root}docs/diagrams/scrawl-pipeline.scrawl`, "utf8");
writeFileSync(`${out}examples.js`, `window.EXAMPLES = ${JSON.stringify(sources)};\n`);

for (const f of ["index.html", "style.css", "app.js", "favicon.svg"]) copyFileSync(`${web}${f}`, `${out}${f}`);
copyFileSync(`${root}fonts/Virgil.woff2`, `${out}Virgil.woff2`);
for (const f of readdirSync(`${root}examples/screens`)) copyFileSync(`${root}examples/screens/${f}`, `${out}examples/screens/${f}`);

// Build the player SVG and the preview image from source, so the page never depends on examples/out.
const checks = readFileSync(`${root}examples/oxide-withdraw-checks.scrawl`, "utf8");
writeFileSync(`${out}examples/oxide-withdraw-checks.player.svg`, renderSvg(checks, { player: true, baseDir: `${root}examples` }).svg);
writeFileSync(`${out}og.png`, await renderPng(sources.hero, { scale: 1.2 }));
console.log(`built ${out}`);
