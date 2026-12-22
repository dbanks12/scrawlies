// Public API: compile Scrawl source to SVG plus diagnostics.
import { parse } from "./parse.ts";
import { layout, type Layout } from "./layout.ts";
import { render, describe, hash, resolveAssets, urlAssetResolver, sameOriginOnly, type RenderOptions } from "./render.ts";
import { lint } from "./lint.ts";
import type { AssetResult, Diag, Doc, ResolveAsset } from "./types.ts";

export { parse, layout, render, lint, describe, resolveAssets, urlAssetResolver, sameOriginOnly };
export { formatDiags } from "./lint.ts";
export { format, setPlacement, rename } from "./edit.ts";
export { timeline } from "./anim.ts";
export { toMermaid, toMermaidMarkdown } from "./export-mermaid.ts";
export { toExcalidraw, importExcalidraw } from "./export-excalidraw.ts";
export { frameOf } from "./layout.ts";
export type { Diag, Doc, Layout, RenderOptions, AssetResult, ResolveAsset };
export type { Severity, NodeDecl, EdgeDecl, StepDecl } from "./types.ts";

export interface Compiled { doc: Doc; layout: Layout; svg: string; diags: Diag[]; assets: Map<string, AssetResult> }

/** Default SVG id prefix: a hash of the source and of every resolved href, so the same source
 *  with different images never shares ids. Embedders that can show one diagram twice on a page
 *  (player, element, markdown-it) also pass an instance-specific idPrefix. */
const hrefHash = new WeakMap<Map<string, AssetResult>, string>();
export function defaultIdPrefix(src: string, assets: Map<string, AssetResult>): string {
  let h = hrefHash.get(assets);
  if (h === undefined) {
    h = [...assets.values()].map((a) => a.href ?? "").filter(Boolean).length ? hash([...assets].map(([k, a]) => `${k}\n${a.href ?? ""}`).join("\n")).toString(36) : "";
    hrefHash.set(assets, h);
  }
  return `scrawl-${hash(src).toString(36)}${h ? `-${h}` : ""}`;
}

export function compile(src: string, opts: RenderOptions = {}): Compiled {
  const doc = parse(src);
  const lay = layout(doc);
  const assets = opts.assets ?? resolveAssets(doc, opts.resolveAsset);
  const svg = render(lay, { idPrefix: defaultIdPrefix(src, assets), ...opts, assets });
  const diags = lint(doc, lay, assets);
  return { doc, layout: lay, svg, diags, assets };
}
