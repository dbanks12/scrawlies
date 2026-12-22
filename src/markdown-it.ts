// markdown-it plugin: turns ```scrawl fences into inline SVG at build time.
// Works with VitePress (`markdown: { config: (md) => md.use(scrawl) }`) and any markdown-it pipeline.
import { compile, urlAssetResolver } from "./index.ts";
import { hash } from "./render.ts";
import type { RenderOptions } from "./render.ts";
import type { ResolveAsset } from "./types.ts";

export interface MarkdownItScrawlOptions {
  /** Fence language names to handle. Default: ["scrawl"]. */
  langs?: string[];
  /** "animated" (default when a diagram has steps) or "static". */
  mode?: RenderOptions["mode"];
  /** Extra CSS inside each SVG, e.g. an @font-face rule. Usually set once in your site CSS instead. */
  fontCss?: string;
  /** Called with lint findings so a docs build can warn or fail. */
  onDiagnostics?: (diags: ReturnType<typeof compile>["diags"], source: string) => void;
  /** Base URL that image srcs resolve against, e.g. "/docs/diagrams/". Without it (and without
   *  resolveAsset), an image's href is its src, relative to the page. */
  assetBase?: string;
  /** Custom image resolver, e.g. fileAssetResolver from "@dbanks12/scrawl/node" to embed files. */
  resolveAsset?: ResolveAsset;
  /** Prefix for SVG ids. Each fence adds its position in the page, so two identical diagrams
   *  on one page never share ids. Default: "scrawl". */
  idPrefix?: string;
}

// Minimal structural type so we do not depend on markdown-it's types.
interface MD { renderer: { rules: { fence?: (tokens: { info: string; content: string }[], idx: number, ...rest: unknown[]) => string } } }

/** Join srcs onto a base. A site-relative base ("/docs/diagrams/") stays site-relative. */
function baseResolver(base: string): ResolveAsset {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(base)) return urlAssetResolver(base);
  const dummy = "http://scrawl.invalid";
  const abs = urlAssetResolver(new URL(base, dummy + "/").href);
  return (src) => {
    const u = new URL(abs(src).href!);
    const path = u.pathname + u.search + u.hash;
    return { href: base.startsWith("/") ? path : path.slice(1) };
  };
}

const fenceCount = new WeakMap<object, number>();

export default function scrawlPlugin(md: MD, opts: MarkdownItScrawlOptions = {}): void {
  const langs = new Set(opts.langs ?? ["scrawl"]);
  const fallback = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, ...rest) => {
    const t = tokens[idx];
    const lang = t.info.trim().split(/\s+/)[0];
    if (!langs.has(lang)) return fallback ? fallback(tokens, idx, ...rest) : `<pre><code>${t.content}</code></pre>`;
    const resolveAsset = opts.resolveAsset ?? (opts.assetBase ? baseResolver(opts.assetBase) : undefined);
    // n-th scrawl fence of this render: the token array is new for every page
    const k = (fenceCount.get(tokens) ?? 0) + 1;
    fenceCount.set(tokens, k);
    const idPrefix = `${opts.idPrefix ?? "scrawl"}-${hash(t.content).toString(36)}-f${k}`;
    const c = compile(t.content, { mode: opts.mode, fontCss: opts.fontCss, resolveAsset, idPrefix });
    opts.onDiagnostics?.(c.diags, t.content);
    return `<figure class="scrawl-diagram">${c.svg}</figure>\n`;
  };
}
