# Research: diagrams that agents draw and humans diff

Research date: 2026-12-22. Two sources fed this note:

- A tool survey. It is mostly from documentation. The author tested Graphviz (through viz-js) and checked licences on npm and GitHub.
- A practitioner search across Hacker News, GitHub issues, release notes and engineering blogs, with an emphasis on 2024–2026.

Scrawl's own claims below were tested in this repo. The tests in `test/` cover them.

## Decision

The decision is to build a minimal language, Scrawl, and to keep the strong parts of existing tools:

- D2's and Mermaid's line syntax.
- Pikchr's relative placement.
- Structurizr's and LikeC4's split between model and layout.
- roughjs and Virgil for the Excalidraw look.

No surveyed tool meets the bar. The bar has three parts: Mermaid-level readable relations, Excalidraw-level placement and style, and first-class animation.

- **D2** comes closest. It has readable text, containers, `--sketch` and animated multi-board SVG and GIF output. It has no pinned coordinates and no per-element seeds. Its animation switches between boards and does not run on a timeline.
- **Mermaid** has no coordinates. It changed the default layout engine in v12, which re-laid out every existing flowchart.
- **Excalidraw, tldraw and draw.io** have the freedom, but their source is JSON or XML. It is noisy to diff, and it stores geometry, not relations.
- **Motion Canvas, Manim and Remotion** animate well, but they have no diagram model.

## Survey

The scores run from 1 to 5. Most come from documentation. The Scrawl row was measured in this repo.

| Tool | Readable source | Diff-friendly | Layout | Style freedom | Hand-drawn | Relations | Animation | Licence |
|---|---|---|---|---|---|---|---|---|
| Mermaid | 5 | 5 | auto only | 2 | `look: handDrawn` | 5 | edge dash only | MIT |
| D2 | 5 | 5 | auto + near/grid hints | 3–4 | `--sketch` | 5 | boards → SVG/GIF | MPL-2.0 |
| PlantUML | 3 | 4 | auto only | 2 | partial | 4 | none | LGPL-3.0 and others |
| Graphviz | 4 | 5 | auto, `neato -n` pins | 3 | none | 5 | none | EPL |
| Structurizr DSL | 5 | 5 | auto, manual in GUI | 2 | none | 5 | none | Apache-2.0 (DSL) |
| Pikchr | 4 | 4 | relative + exact | 3 | none | 3 | none | 0BSD |
| Typst + fletcher | 4 | 5 | auto + exact | 4 | none | 4 | none | MIT |
| Nomnoml | 5 | 5 | auto only | 2 | `#.sketch` | 4 | none | MIT |
| svgbob | 4 | 5 | character grid | 1 | none | 1 | none | Apache-2.0 |
| Penrose | 3 | 4 | constraint solver | 4 | none | 3 | none | MIT |
| Excalidraw JSON | 1 | 1 | exact only | 5 | yes | 2 | none | MIT |
| excalidraw-skill `place.py` | 3 | 3 (source) | exact + auto-routed arrows | 4 | yes | 4 | none | n/a |
| tldraw | 1 | 1 | exact | 5 | draw style | 3 | none | licence key for production |
| draw.io | 2 | 2 | exact | 5 | sketch option | 3 | CSS flow only | Apache-2.0 |
| React Flow | 2 | 3 | exact + dagre/ELK add-ons | 5 | none | 5 | edge animation | MIT |
| Motion Canvas / Manim / Remotion | 2 | 4 | exact | 5 | none | 2 | 5 | MIT / MIT / custom |
| **Scrawl** | 5 | 5 | pinned + relative + auto, mixed | 4 | default | 5 | steps → SMIL + GIF | this repo |

## Practitioner findings

1. **LLMs write topology well and place things badly.** In the HN thread [Diagrams AI can, and cannot, generate](https://news.ycombinator.com/item?id=43398434), users get good D2, Graphviz and Mermaid output. The failures they list are about layout. The fix is to let the agent state relations and to let a layout engine or a lint-and-look loop handle geometry.
2. **An intermediate text form beats raw SVG.** SVG crams geometry and meaning into few tokens. tldraw's agent work also emits structured shapes, not pixels. It sends the agent a screenshot, because models do not "see" a canvas.
3. **Auto-layout is unstable under edits.** The [Graphviz docs](https://www.graphviz.org/pdf/dotguide.pdf) say layouts are not stable when the input changes. Mermaid 12 [made ELK the default](https://github.com/mermaid-js/mermaid/releases/tag/mermaid%4012.0.0) and re-laid out existing diagrams. Downstream repos pinned `layout: dagre` in response. D2's TALA exposes seeds for the same reason.
4. **Hybrid layout layers lose work when IDs drift.** Structurizr derives IDs from creation order, so reordering lines can drop manual layout. A LikeC4 user [lost 45 minutes of manual layout](https://github.com/likec4/likec4/discussions/343) after adding a description.
5. **GUI formats are noisy.** Excalidraw changes `version` and `versionNonce` on every edit ([discussion #2672](https://github.com/excalidraw/excalidraw/discussions/2672)). draw.io needs uncompressed XML to diff at all.
6. **Canvas → text is rare and lossy.** [mermaid-to-excalidraw](https://github.com/excalidraw/mermaid-to-excalidraw) converts in one direction only.
7. **Accessibility needs a stated point.** Mermaid's `accTitle` and `accDescr` help. A screen reader still cannot follow node-to-node relations from the SVG structure, so the description must carry the meaning ([Princeton guide](https://pulibrary.github.io/2023-03-29-accessible-mermaid)).

Practitioners disagree on one point: auto-layout or pinned coordinates. Auto-layout keeps edits small but reshuffles the picture. Pinned coordinates make every move visible in the diff, but authors must think in coordinates. [Eraser](https://www.eraser.io/blog/open-sourcing-eraser-diagrams) argues that models now handle coordinates well. That claim is a vendor's, and no independent benchmark supports it.

## How Scrawl answers each challenge

| Challenge | Scrawl |
|---|---|
| Stable IDs | The author chooses every ID. Edges get `a->b` and `#n` IDs. `scrawl rename` migrates every reference, including the `place` block and steps. |
| Layout drift | Pinned and relative nodes never move. Auto nodes go beside placed neighbours. Coordinates never depend on other elements, because the viewBox grows. A test checks this. |
| Engine upgrades | The layout code lives in the repo, and its output is deterministic. |
| Diff noise | One statement per line, `scrawl fmt` canonical formatting, and seeds per element. A box move is a one-line source diff. |
| Semantic vs visual source | Semantic statements come first. The optional `place` block holds positions keyed by ID. |
| GUI round-trip | `setPlacement` turns a drag into a one-line edit. The holocron playground shows it. |
| Linting | `scrawl lint` reports overlap, edge-through-node, crossing, label-collision, text-overflow, contrast and a11y. Each finding has a line and element IDs. |
| Agent blindness | `scrawl png` renders a picture to look at. `scrawl describe` gives a text scene. |
| Accessibility | `title` and `desc` go into the SVG `<title>` and `<desc>`, with a generated list of every relation. The SVG has `role="img"`. |
| Animation | Steps are states, not keyframes. The static render is the end state, and the description lists the steps. |

## Measurements on the Oxide flows-of-funds diagram

Oxide's design docs include `flows_of_funds.svg`, which was drawn in Excalidraw. It shows the portal, the L2 message, three token notes, two happy paths and four refund flows. `examples/oxide-flows-of-funds.scrawl` re-expresses it, and a `place` block keeps the original positions, divided by 20.

| Source | Lines | Moving the portal |
|---|---|---|
| Scrawl (`oxide-flows-of-funds.scrawl`, without the animation steps) | 45 | 1 line in the `place` block |
| Mermaid (`compare/oxide-flows-of-funds.mmd`, written for this comparison) | 36 | not possible: Mermaid has no coordinates |
| Excalidraw scene embedded in `flows_of_funds.svg` | 1,792 | 9 elements change: the box, its label and the 7 bound arrows. Each also gets a new version, nonce and timestamp. |

| Rendered SVG | Size |
|---|---|
| Oxide's Excalidraw export, with the scene embedded | 54 KB |
| Scrawl, without the font | 25 KB |
| Scrawl, with Virgil embedded | 107 KB |

## Limits of this research

- The survey scores are estimates from documentation. Only Graphviz was run.
- The HN evidence is anecdotal and comes from self-selected users.
- No independent benchmark of agent diagram quality exists.
- Reddit threads and tldraw's own issues were not read.
