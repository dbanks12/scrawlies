// <scrawl-diagram> custom element. Put source inline or point `src` at a .scrawl file:
//   <scrawl-diagram>box a\nbox b\na -> b</scrawl-diagram>
//   <scrawl-diagram src="flows.scrawl" controls start="stepping"></scrawl-diagram>
//   <scrawl-diagram src="flows.scrawl" static></scrawl-diagram>
// Attributes: `static` (final view only), `controls` (Play/Pause, Prev/Next, Final, scrub),
// `start` = playing | stepping | final. Without `controls`, an animated diagram just plays.
import { compile } from "./index.ts";
import { mountPlayer, type Player } from "./player.ts";

// Outside a browser (Node, SSR) there is no HTMLElement; a stub keeps imports safe.
const Base = (typeof HTMLElement === "undefined" ? class {} : HTMLElement) as typeof HTMLElement;

export class ScrawlDiagram extends Base {
  static observedAttributes = ["src", "static", "controls", "start"];
  #source = "";
  #player?: Player;
  connectedCallback() {
    if (!this.#source) this.#source = this.textContent ?? "";
    void this.#load();
  }
  attributeChangedCallback() { if (this.isConnected) void this.#load(); }
  /** The current source. Setting it re-renders. */
  get source() { return this.#source; }
  set source(v: string) { this.#source = v; this.#draw(); }
  /** The player, when the diagram has steps: play(), pause(), next(), prev(), final(), seek(s). */
  get player() { return this.#player; }
  async #load() {
    const src = this.getAttribute("src");
    if (src) this.#source = await (await fetch(src)).text();
    this.#draw();
  }
  #draw() {
    this.#player?.destroy();
    this.#player = undefined;
    let diags;
    if (this.hasAttribute("static")) {
      const c = compile(this.#source, { mode: "static" });
      this.innerHTML = c.svg;
      const svg = this.querySelector("svg");
      if (svg) { svg.removeAttribute("width"); svg.removeAttribute("height"); svg.style.width = "100%"; svg.style.height = "auto"; }
      diags = c.diags;
    } else {
      const start = this.getAttribute("start");
      this.#player = mountPlayer(this, this.#source, {
        controls: this.hasAttribute("controls"),
        start: start === "stepping" || start === "final" ? start : "playing",
      });
      diags = this.#player.diags;
    }
    this.dispatchEvent(new CustomEvent("scrawl-render", { detail: { diags } }));
  }
}

export function defineScrawlElement(name = "scrawl-diagram") {
  if (typeof customElements !== "undefined" && !customElements.get(name)) customElements.define(name, ScrawlDiagram);
}
