// Build the holocron page into site/dist: page, browser bundle, font, example sources and images.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";

const root = new URL("../", import.meta.url).pathname;
const out = `${root}site/dist/`;
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}examples/compare`, { recursive: true });
execFileSync("npx", ["esbuild", "src/web.ts", "--bundle", "--format=iife", "--global-name=Scrawl", "--minify", `--outfile=${out}scrawl.web.js`], { cwd: root, stdio: "inherit" });
const examples: Record<string, string> = {};
for (const f of readdirSync(`${root}examples`).filter((x) => x.endsWith(".scrawl"))) examples[f.replace(/\.scrawl$/, "")] = readFileSync(`${root}examples/${f}`, "utf8");
examples["scrawl-pipeline"] = readFileSync(`${root}docs/diagrams/scrawl-pipeline.scrawl`, "utf8");
examples["out/oxide-withdraw-checks.mermaid.md"] = readFileSync(`${root}examples/out/oxide-withdraw-checks.mermaid.md`, "utf8");
examples["compare/oxide-flows-of-funds.mmd"] = readFileSync(`${root}examples/compare/oxide-flows-of-funds.mmd`, "utf8");
const exc = JSON.parse(readFileSync(`${root}examples/compare/oxide-flows-of-funds.excalidraw`, "utf8"));
const portal = exc.elements.find((e: { id: string }) => e.id.startsWith("zSAZ8"));
examples["compare/excalidraw-excerpt"] = JSON.stringify(portal, null, 2) + `\n... ${exc.elements.length - 1} more elements, 1,792 lines in all`;
writeFileSync(`${out}examples.js`, `window.EXAMPLES = ${JSON.stringify(examples)};\n`);
for (const f of ["index.html", "app.js"]) copyFileSync(`${root}site/${f}`, `${out}${f}`);
copyFileSync(`${root}fonts/Virgil.woff2`, `${out}Virgil.woff2`);
mkdirSync(`${out}examples/screens`, { recursive: true });
for (const f of readdirSync(`${root}examples/screens`)) copyFileSync(`${root}examples/screens/${f}`, `${out}examples/screens/${f}`);
copyFileSync(`${root}examples/out/oxide-withdraw-checks.gif`, `${out}examples/oxide-withdraw-checks.gif`);
copyFileSync(`${root}examples/out/oxide-withdraw-checks.player.svg`, `${out}examples/oxide-withdraw-checks.player.svg`);
copyFileSync(`${root}examples/compare/oxide-flows-of-funds.excalidraw.svg`, `${out}examples/compare/oxide-flows-of-funds.excalidraw.svg`);
console.log(`built ${out}`);
