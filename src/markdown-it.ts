// markdown-it plugin: turns ```scrawl fences into inline SVG at build time.
// Works with VitePress (`markdown: { config: (md) => md.use(scrawl) }`) and any markdown-it pipeline.
import { compile, sameOriginOnly } from "./index.ts";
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
  /** Custom image resolver, e.g. fileAssetResolver from "@dbanks12/scrawlies/node" to embed files. */
  resolveAsset?: ResolveAsset;
  /** Prefix for SVG ids. Each fence adds its position in the page, so two identical diagrams
   *  on one page never share ids. Default: "scrawl". */
  idPrefix?: string;
}

// Minimal structural type so we do not depend on markdown-it's types.
interface MD { renderer: { rules: { fence?: (tokens: { info: string; content: string }[], idx: number, ...rest: unknown[]) => string } } }

/** Join srcs onto a base. A URL base ("https://cdn/x/") resolves as a URL. A path base joins as
 *  a path: "/docs/diagrams/" stays site-relative, and "../img/" stays page-relative, with its
 *  leading ".." kept. A base without a trailing slash names a file, as in URLs. */
function baseResolver(base: string): ResolveAsset {
  // The page origin is unknown at build time, so only same-site path bases are allowed.
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(base) || base.startsWith("//"))
    throw new Error(`scrawl markdown-it: assetBase "${base}" is a URL; use a path on this site, such as "/docs/diagrams/" (browsers load only same-origin images)`);
  const rooted = base.startsWith("/");
  const dir = base.slice(0, base.lastIndexOf("/") + 1);
  return (src) => {
    const out: string[] = [];
    for (const part of (dir + src).split("/")) {
      if (part === "" || part === ".") continue;
      if (part === ".." && out.length && out[out.length - 1] !== "..") out.pop();
      else if (part === ".." && rooted) continue; // nothing above the site root
      else out.push(part);
    }
    return { href: (rooted ? "/" : "") + out.join("/") };
  };
}

const fenceCount = new WeakMap<object, number>();

export default function scrawlPlugin(md: MD, opts: MarkdownItScrawlOptions = {}): void {
  // Checked once, at setup: a URL assetBase throws here. Any resolver's output must be a data:
  // URI or a same-site path, because the page that shows it may be on any origin.
  const custom = opts.resolveAsset ?? (opts.assetBase ? baseResolver(opts.assetBase) : undefined);
  const resolveAsset = custom ? sameOriginOnly(custom, undefined) : undefined;
  const langs = new Set(opts.langs ?? ["scrawl"]);
  const fallback = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, ...rest) => {
    const t = tokens[idx];
    const lang = t.info.trim().split(/\s+/)[0];
    if (!langs.has(lang)) return fallback ? fallback(tokens, idx, ...rest) : `<pre><code>${t.content}</code></pre>`;
    // n-th scrawl fence of this render: the token array is new for every page
    const k = (fenceCount.get(tokens) ?? 0) + 1;
    fenceCount.set(tokens, k);
    const idPrefix = `${opts.idPrefix ?? "scrawl"}-${hash(t.content).toString(36)}-f${k}`;
    const c = compile(t.content, { mode: opts.mode, fontCss: opts.fontCss, resolveAsset, idPrefix });
    opts.onDiagnostics?.(c.diags, t.content);
    return `<figure class="scrawl-diagram">${c.svg}</figure>\n`;
  };
}
