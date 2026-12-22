// Browser entry: the compiler, the playground helper, and the <scrawl-diagram> element.
import { compile, format, setPlacement, rename, lint, parse, layout, render } from "./index.ts";
import { describe } from "./render.ts";
import type { Layout } from "./layout.ts";
import { ScrawlDiagram, defineScrawlElement } from "./element.ts";
import { mountPlayer } from "./player.ts";

/** Frame origin (px) that a node's `at X,Y` is measured from. A GUI drag uses it to write grid units. */
export function frameOf(lay: Layout, id: string): [number, number] {
  const p = lay.doc.nodes.get(id)?.parent;
  return p ? lay.nodes.get(p)!.frame : [0, 0];
}

defineScrawlElement();

export { compile, format, setPlacement, rename, lint, parse, layout, render, describe, ScrawlDiagram, defineScrawlElement, mountPlayer };
