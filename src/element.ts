// <scrawl-diagram> custom element. Put source inline or point `src` at a .scrawl file:
//   <scrawl-diagram>box a\nbox b\na -> b</scrawl-diagram>
//   <scrawl-diagram src="flows.scrawl" controls start="stepping"></scrawl-diagram>
//   <scrawl-diagram src="flows.scrawl" static></scrawl-diagram>
// Attributes: `static` (final view only), `controls` (Play/Pause, Prev/Next, Final, scrub),
// `start` = playing | stepping | final. Without `controls`, an animated diagram just plays.
// Image srcs resolve against the fetched .scrawl URL (after redirects), or against the page for
// inline source. `asset-base` overrides both. Images are trusted page content: a failed load
// shows the placeholder and fires `scrawl-asset-error`; lint cannot see it.
import { compile } from "./index.ts";
import { assetWatch, browserAssets, mountPlayer, watchAssets, type Player } from "./player.ts";
import { hash } from "./render.ts";

let elements = 0;

// Outside a browser (Node, SSR) there is no HTMLElement; a stub keeps imports safe.
const Base = (typeof HTMLElement === "undefined" ? class {} : HTMLElement) as typeof HTMLElement;

export class ScrawlDiagram extends Base {
  static observedAttributes = ["src", "static", "controls", "start", "asset-base", "id-prefix"];
  #source = "";
  #base?: string;
  #n = 0;
  /** SVG id prefix: the `id-prefix` attribute, else unique per element. */
  #prefix() { return this.getAttribute("id-prefix") ?? `scrawl-e${this.#n ||= ++elements}-${hash(this.#source).toString(36)}`; }
  // Image load state across redraws: a redraw retries a failed image but never reports the same
  // failure twice.
  #watch = assetWatch();
  #player?: Player;
  #ready = false;
  connectedCallback() {
    if (!this.#ready) { this.#ready = true; if (!this.#source) this.#source = this.textContent ?? ""; }
    void this.#load();
  }
  // An element upgraded after parsing gets attributeChangedCallback before connectedCallback.
  // Drawing then would replace the inline source with an empty diagram, so wait until connected.
  attributeChangedCallback() { if (this.#ready && this.isConnected) void this.#load(); }
  /** The current source. Setting it re-renders. */
  get source() { return this.#source; }
  set source(v: string) { this.#source = v; this.#draw(); }
  /** The player, when the diagram has steps: play(), pause(), next(), prev(), final(), seek(s). */
  get player() { return this.#player; }
  async #load() {
    const src = this.getAttribute("src");
    if (src) { const res = await fetch(src); this.#base = res.url || new URL(src, document.baseURI).href; this.#source = await res.text(); }
    this.#draw();
  }
  #draw() {
    this.#player?.destroy();
    this.#player = undefined;
    let diags;
    const assetBase = this.getAttribute("asset-base") ?? this.#base;
    if (this.hasAttribute("static")) {
      const c = compile(this.#source, { mode: "static", assets: browserAssets(this.#source, { assetBase }), idPrefix: this.#prefix() });
      this.innerHTML = c.svg;
      watchAssets(this, this, this.#watch);
      const svg = this.querySelector("svg");
      if (svg) { svg.removeAttribute("width"); svg.removeAttribute("height"); svg.style.width = "100%"; svg.style.height = "auto"; }
      diags = c.diags;
    } else {
      const start = this.getAttribute("start");
      this.#player = mountPlayer(this, this.#source, {
        controls: this.hasAttribute("controls"),
        start: start === "stepping" || start === "final" ? start : "playing",
        assetBase,
        idPrefix: this.#prefix(),
        assetWatch: this.#watch,
      });
      diags = this.#player.diags;
    }
    this.dispatchEvent(new CustomEvent("scrawl-render", { detail: { diags } }));
  }
}

export function defineScrawlElement(name = "scrawl-diagram") {
  if (typeof customElements !== "undefined" && !customElements.get(name)) customElements.define(name, ScrawlDiagram);
}
