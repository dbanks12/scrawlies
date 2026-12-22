// Render every example: static SVG, animated SVG and GIF (when it has steps), and a PNG.
import { readdirSync, readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const dir = new URL("../examples/", import.meta.url).pathname;
const out = `${dir}out/`;
mkdirSync(out, { recursive: true });
const cli = (...a: string[]) => execFileSync(process.execPath, [new URL("../bin/scrawl.ts", import.meta.url).pathname, ...a], { stdio: "inherit" });
for (const f of readdirSync(dir).filter((x) => x.endsWith(".scrawl")).sort()) {
  const name = f.replace(/\.scrawl$/, ""), src = `${dir}${f}`;
  cli("render", src, "--static", "-o", `${out}${name}.svg`);
  cli("png", src, "-o", `${out}${name}.png`, "--scale", "1");
  cli("export", src, "--to", "mermaid", "-o", `${out}${name}.mermaid.md`);
  cli("export", src, "--to", "excalidraw", "-o", `${out}${name}.excalidraw`);
  if (/^step\b/m.test(readFileSync(src, "utf8"))) {
    cli("render", src, "-o", `${out}${name}.animated.svg`);
    cli("render", src, "--player", "-o", `${out}${name}.player.svg`);
    cli("gif", src, "-o", `${out}${name}.gif`, "--fps", "12", "--scale", "0.75");
  }
}
