// Browser entry: the compiler, the playground helper, and the <scrawl-diagram> element.
import { compile, format, setPlacement, rename, lint, parse, layout, render } from "./index.ts";
import { describe } from "./render.ts";
import { ScrawlDiagram, defineScrawlElement } from "./element.ts";
import { mountPlayer } from "./player.ts";

import { frameOf } from "./layout.ts";

defineScrawlElement();

export { frameOf };
export { compile, format, setPlacement, rename, lint, parse, layout, render, describe, ScrawlDiagram, defineScrawlElement, mountPlayer };
