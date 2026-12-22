#!/usr/bin/env node
// Scrawl CLI: render, png, gif, lint, fmt, move, rename, describe.
import { readFileSync, writeFileSync } from "node:fs";
import { compile, format, setPlacement, rename } from "./index.ts";
import { formatDiags } from "./lint.ts";
import { describe } from "./render.ts";
import { fontCss, renderGif, renderPng } from "./node.ts";

const USAGE = `scrawl <command> <file.scrawl> [options]

  render   FILE [-o out.svg] [--static] [--no-font]  SVG (animated with SMIL when the file has steps)
           [--player]                                 ... with built-in controls when opened in a browser
                                                      (Play/Pause, Prev/Next, Final, scrub); as an <img>
                                                      it just autoplays
  png      FILE [-o out.png] [--scale 2] [--time S]   PNG of the end state, or of one moment
  gif      FILE [-o out.gif] [--fps 12] [--scale 1]   GIF of the animation (needs ffmpeg)
                                                      png and gif refuse sources with errors (--allow-errors overrides)
  lint     FILE [--json] [--strict]                   overlaps, edges through nodes, crossings, label collisions, a11y
  fmt      FILE [--write | --check]                   canonical formatting
  move     FILE ID X,Y [--write]                      set one node's position (a one-line diff)
  rename   FILE OLD NEW [--write]                     rename an id everywhere
  describe FILE                                       the plain-text description that screen readers get

FILE may be - to read standard input.`;

export async function main(argv: string[]): Promise<number> {
  const [cmd, file, ...rest] = argv;
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") { console.log(USAGE); return 0; }
  if (!file) { console.error(USAGE); return 2; }
  const flag = (n: string) => rest.includes(n);
  const opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  const src = readFileSync(file === "-" ? 0 : file, "utf8");
  const base = file === "-" ? "diagram" : file.replace(/\.scrawl$/, "");
  const write = (out: string, data: string | Buffer) => { writeFileSync(out, data); console.error(`wrote ${out}`); };
  switch (cmd) {
    case "render": {
      const c = compile(src, { mode: flag("--static") ? "static" : undefined, player: flag("--player"), fontCss: flag("--no-font") ? undefined : fontCss() });
      const errs = c.diags.filter((d) => d.severity === "error");
      if (errs.length) console.error(formatDiags(file, errs));
      const out = opt("-o");
      if (out === "-") process.stdout.write(c.svg + "\n"); else write(out ?? `${base}.svg`, c.svg + "\n");
      return errs.length ? 1 : 0;
    }
    case "png": {
      const t = opt("--time");
      write(opt("-o") ?? `${base}.png`, await renderPng(src, { scale: Number(opt("--scale") ?? 2), time: t === undefined ? undefined : Number(t), allowErrors: flag("--allow-errors") }));
      return 0;
    }
    case "gif": {
      const out = opt("-o") ?? `${base}.gif`;
      const r = await renderGif(src, out, { fps: Number(opt("--fps") ?? 12), scale: Number(opt("--scale") ?? 1), allowErrors: flag("--allow-errors") });
      console.error(`wrote ${out} (${r.frames} frames, ${r.seconds.toFixed(1)}s)`);
      return 0;
    }
    case "lint": {
      const c = compile(src);
      if (flag("--json")) console.log(JSON.stringify(c.diags, null, 2));
      else if (c.diags.length) console.log(formatDiags(file, c.diags));
      const bad = c.diags.filter((d) => d.severity === "error" || (flag("--strict") && d.severity === "warning"));
      if (!flag("--json")) console.error(`${c.diags.length} findings, ${bad.length} failing`);
      return bad.length ? 1 : 0;
    }
    case "fmt": {
      const f = format(src);
      if (flag("--check")) { if (f !== src) { console.error(`${file}: not formatted`); return 1; } return 0; }
      if (flag("--write")) write(file, f); else process.stdout.write(f);
      return 0;
    }
    case "move": {
      const [id, xy] = rest;
      const [x, y] = (xy ?? "").split(",").map(Number);
      if (!id || !Number.isFinite(x) || !Number.isFinite(y)) { console.error("usage: scrawl move FILE ID X,Y"); return 2; }
      const out = setPlacement(src, id, x, y);
      if (flag("--write")) write(file, out); else process.stdout.write(out);
      return 0;
    }
    case "rename": {
      const [from, to] = rest;
      if (!from || !to) { console.error("usage: scrawl rename FILE OLD NEW"); return 2; }
      const out = rename(src, from, to);
      if (flag("--write")) write(file, out); else process.stdout.write(out);
      return 0;
    }
    case "describe": console.log(describe(compile(src).layout)); return 0;
    default: console.error(USAGE); return 2;
  }
}

main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
