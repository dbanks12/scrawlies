// markdown-it plugin: turns ```scrawl fences into inline SVG at build time.
// Works with VitePress (`markdown: { config: (md) => md.use(scrawl) }`) and any markdown-it pipeline.
import { compile } from "./index.ts";
import type { RenderOptions } from "./render.ts";

export interface MarkdownItScrawlOptions {
  /** Fence language names to handle. Default: ["scrawl"]. */
  langs?: string[];
  /** "animated" (default when a diagram has steps) or "static". */
  mode?: RenderOptions["mode"];
  /** Extra CSS inside each SVG, e.g. an @font-face rule. Usually set once in your site CSS instead. */
  fontCss?: string;
  /** Called with lint findings so a docs build can warn or fail. */
  onDiagnostics?: (diags: ReturnType<typeof compile>["diags"], source: string) => void;
}

// Minimal structural type so we do not depend on markdown-it's types.
interface MD { renderer: { rules: { fence?: (tokens: { info: string; content: string }[], idx: number, ...rest: unknown[]) => string } } }

export default function scrawlPlugin(md: MD, opts: MarkdownItScrawlOptions = {}): void {
  const langs = new Set(opts.langs ?? ["scrawl"]);
  const fallback = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, ...rest) => {
    const t = tokens[idx];
    const lang = t.info.trim().split(/\s+/)[0];
    if (!langs.has(lang)) return fallback ? fallback(tokens, idx, ...rest) : `<pre><code>${t.content}</code></pre>`;
    const c = compile(t.content, { mode: opts.mode, fontCss: opts.fontCss });
    opts.onDiagnostics?.(c.diags, t.content);
    return `<figure class="scrawl-diagram">${c.svg}</figure>\n`;
  };
}
