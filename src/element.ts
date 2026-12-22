// <scrawl-diagram> custom element. Put source inline or point `src` at a .scrawl file:
//   <scrawl-diagram>box a\nbox b\na -> b</scrawl-diagram>
//   <scrawl-diagram src="flows.scrawl" static></scrawl-diagram>
import { compile } from "./index.ts";

// Outside a browser (Node, SSR) there is no HTMLElement; a stub keeps imports safe.
const Base = (typeof HTMLElement === "undefined" ? class {} : HTMLElement) as typeof HTMLElement;

export class ScrawlDiagram extends Base {
  static observedAttributes = ["src", "static"];
  #source = "";
  connectedCallback() {
    if (!this.#source) this.#source = this.textContent ?? "";
    void this.#load();
  }
  attributeChangedCallback() { if (this.isConnected) void this.#load(); }
  /** The current source. Setting it re-renders. */
  get source() { return this.#source; }
  set source(v: string) { this.#source = v; this.#draw(); }
  async #load() {
    const src = this.getAttribute("src");
    if (src) this.#source = await (await fetch(src)).text();
    this.#draw();
  }
  #draw() {
    const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const c = compile(this.#source, { mode: this.hasAttribute("static") || reduce ? "static" : undefined });
    this.innerHTML = c.svg;
    const svg = this.querySelector("svg");
    if (svg) { svg.removeAttribute("width"); svg.removeAttribute("height"); svg.style.width = "100%"; svg.style.height = "auto"; }
    this.dispatchEvent(new CustomEvent("scrawl-render", { detail: { diags: c.diags } }));
  }
}

export function defineScrawlElement(name = "scrawl-diagram") {
  if (typeof customElements !== "undefined" && !customElements.get(name)) customElements.define(name, ScrawlDiagram);
}
