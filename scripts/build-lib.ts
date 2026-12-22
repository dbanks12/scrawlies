// Build the package: lib/ (Node ESM + .d.ts, via tsc) and dist/ (browser bundles, via esbuild).
import { rmSync, chmodSync } from "node:fs";
import { execFileSync } from "node:child_process";

const root = new URL("../", import.meta.url).pathname;
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
rmSync(`${root}lib`, { recursive: true, force: true });
rmSync(`${root}dist`, { recursive: true, force: true });
run("npx", ["tsc", "-p", "tsconfig.json"]);
chmodSync(`${root}lib/cli.js`, 0o755);
run("npx", ["esbuild", "src/web.ts", "--bundle", "--format=esm", "--minify", "--outfile=dist/scrawl.js"]);
run("npx", ["esbuild", "src/web.ts", "--bundle", "--format=iife", "--global-name=Scrawl", "--minify", "--outfile=dist/scrawl.iife.js"]);
