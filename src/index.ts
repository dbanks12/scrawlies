// Public API: compile Scrawl source to SVG plus diagnostics.
import { parse } from "./parse.ts";
import { layout, type Layout } from "./layout.ts";
import { render, describe, hash, resolveAssets, urlAssetResolver, type RenderOptions } from "./render.ts";
import { lint } from "./lint.ts";
import type { AssetResult, Diag, Doc, ResolveAsset } from "./types.ts";

export { parse, layout, render, lint, describe, resolveAssets, urlAssetResolver };
export { formatDiags } from "./lint.ts";
export { format, setPlacement, rename } from "./edit.ts";
export { timeline } from "./anim.ts";
export { toMermaid, toMermaidMarkdown } from "./export-mermaid.ts";
export { toExcalidraw, importExcalidraw } from "./export-excalidraw.ts";
export { frameOf } from "./layout.ts";
export type { Diag, Doc, Layout, RenderOptions, AssetResult, ResolveAsset };
export type { Severity, NodeDecl, EdgeDecl, StepDecl } from "./types.ts";

export interface Compiled { doc: Doc; layout: Layout; svg: string; diags: Diag[]; assets: Map<string, AssetResult> }

export function compile(src: string, opts: RenderOptions = {}): Compiled {
  const doc = parse(src);
  const lay = layout(doc);
  const assets = opts.assets ?? resolveAssets(doc, opts.resolveAsset);
  const svg = render(lay, { idPrefix: `scrawl-${hash(src).toString(36)}`, ...opts, assets });
  const diags = lint(doc, lay, assets);
  return { doc, layout: lay, svg, diags, assets };
}
