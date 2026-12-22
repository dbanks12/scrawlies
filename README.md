# Scrawlies

Scrawlies is the home of Scrawl, a small diagram language. The site is [scrawlies.dev](https://scrawlies.dev). The language and its files keep the name Scrawl (`.scrawl`), and the command is `scrawl`.

Scrawl is a small diagram language with Mermaid-style text and Excalidraw-style drawings. Agents and people write it. Git diffs it line by line. It renders to SVG, animated SVG, PNG and GIF.

```scrawl
title "Oxide: where the tokens are"

box depositor "Depositor"
cylinder portal "OxidePortal" sub="escrow" .yellow
box executor "Executor" sub="named in the withdrawal"
box recipient "Recipient"
depositor -> portal "deposit()"
portal -> executor "amount - proverTip" .green
executor -> recipient "per user payload" .green
```

![Oxide escrow](examples/out/oxide-escrow.png)

Image nodes put app screens beside a diagram. Steps swap the screen in lock step with the diagram, in every output:

![Oxide deposit with wallet screens](examples/out/oxide-deposit-screens.gif)

## Install

```sh
npm install @dbanks12/scrawlies
```

The package needs Node 20 or later. PNG and GIF export use the optional dependencies `@resvg/resvg-js` and `wawoff2`. GIF export also needs `ffmpeg` on `PATH`.

## Use it

### Command line

```sh
npx scrawl lint diagram.scrawl            # findings with line numbers; exit 1 on errors
npx scrawl render diagram.scrawl          # diagram.svg, animated when the file has steps
npx scrawl render diagram.scrawl --static # end state only
npx scrawl png diagram.scrawl --scale 2   # look at it
npx scrawl render diagram.scrawl --player # one SVG that is its own player
npx scrawl gif diagram.scrawl --fps 12
npx scrawl move diagram.scrawl portal 30,15 --write
npx scrawl rename diagram.scrawl portal oxidePortal --write
npx scrawl fmt diagram.scrawl --check
npx scrawl export diagram.scrawl --to mermaid -o diagram.md          # GitHub renders this natively
npx scrawl export diagram.scrawl --to excalidraw -o d.excalidraw     # edit by hand in Excalidraw
npx scrawl import diagram.scrawl --from d.excalidraw --write          # bring moved boxes back
```

### JavaScript, in Node or a browser bundler

```js
import { compile, format, setPlacement, rename } from "@dbanks12/scrawlies";

const { svg, diags, layout } = compile(source);              // mode: "animated" | "static" | "frame"
const still = compile(source, { mode: "frame", time: 2.5 }); // one moment of the animation
```

### Node-only export

```js
import { renderPng, renderGif, renderSvg } from "@dbanks12/scrawlies/node";

await renderPng(source, { scale: 2 });         // Buffer
await renderGif(source, "out.gif", { fps: 12 });
renderSvg(source).svg;                         // SVG with Virgil embedded
```

Image files resolve against `baseDir` (default: the current folder) and must lie inside `assetRoot` (default: `baseDir`). Pass both when the diagram is not in the current folder, for example `{ baseDir: "docs/diagrams", assetRoot: "docs" }`. The CLI uses the `.scrawl` file's folder.

### Markdown: VitePress or any markdown-it pipeline

```js
// .vitepress/config.ts
import scrawl from "@dbanks12/scrawlies/markdown-it";
export default { markdown: { config: (md) => md.use(scrawl) } };
```

A ` ```scrawl ` fence then becomes an inline SVG at build time. Copy `node_modules/@dbanks12/scrawlies/fonts/Virgil.woff2` into your public folder, and add the font once in your theme CSS:

```css
@font-face { font-family: Virgil; src: url("/Virgil.woff2") format("woff2"); }
```

### HTML without a build step

```html
<script type="module" src="https://unpkg.com/@dbanks12/scrawlies/dist/scrawl.js"></script>
<scrawl-diagram src="flows.scrawl"></scrawl-diagram>
<scrawl-diagram static>box a
box b
a -> b</scrawl-diagram>
```

`dist/scrawl.iife.js` exposes the same API as a global `Scrawl`.

Add `controls` for the four-mode player. The controls are icon buttons, each with a tooltip:

- **Play** (Space) loops the animation.
- **Pause** holds one moment. The slider scrubs.
- **Previous** and **next step** (← and →) play one step's animation per click, then hold.
- **Final view** (End) shows the end state.
- **Speed** goes from 0.5× to 4×, in a menu or with the `<` and `>` keys.
- **Fullscreen** (`f`) fills the screen and fits the diagram to it. Esc or the button exits. Where the browser refuses fullscreen, such as an iframe without `allow="fullscreen"` or iPhone Safari, the player fills the viewport with CSS instead.

`start="stepping"` or `start="final"` picks the first mode. From code, call `mountPlayer(el, source, { start })` from `@dbanks12/scrawlies/player`.

```html
<scrawl-diagram src="withdraw.scrawl" controls start="stepping"></scrawl-diagram>
```

### One file that is its own player

`scrawl render --player` writes a self-contained SVG. It holds the animation, the final view, a control bar and a small script. The bar has icon buttons for play/pause, previous and next step, final view and fullscreen, plus a speed button that cycles 0.5× to 4× and a scrub bar.

- **Opened as a document** (a browser tab, `<object>`, `<iframe>` or GitHub Pages), the script shows the controls. Arrow keys, Space, Home, End, `<`, `>` and `f` work too. The fullscreen button appears only if the browser allows fullscreen for the document.
- **Shown as an image** (`<img>`, `![](x.svg)` or a GitHub README), browsers do not run scripts. The file just autoplays, and the controls stay hidden and take no space.
- **In an iframe,** the SVG fills the frame. The diagram scales to fit, and the control bar keeps a fixed size: 28 px buttons, 40 px tall. On a narrow frame the bar drops the step label (below 420 px), then the speed button (below 300 px). Below 220 px wide, or with less than 60 px left for the diagram, the bar hides and keyboard control remains.
  - To size the iframe, set `height = width × H / W + 40` px, where W×H is the SVG's `width` and `height`. You can also listen for the message the player posts to its parent: `{ type: "scrawl-player-size", aspect: H / W, barPx: 40 }`.

### GitHub

GitHub renders only its own fenced languages, so a ` ```scrawl ` block shows as code there. Commit the rendered output beside the source instead:

- An animated or player SVG plays in READMEs, through `![](diagram.player.svg)`.
- `scrawl gif` makes a GIF, which plays everywhere, including where SVG fonts are blocked.
- A static SVG or PNG shows the final view.

### Mermaid and Excalidraw

- **Mermaid:** `scrawl export --to mermaid` writes Markdown with a ```` ```mermaid ```` fence per diagram. Plain diagrams become a `flowchart`, and each `sequence` block becomes a `sequenceDiagram`. Zones become subgraphs, and colours and the hand-drawn look carry over. GitHub, GitLab, Notion and Obsidian render it natively. Mermaid lays the diagram out itself, so positions, routes, legends and animation are lost. The command lists each loss on stderr, and `--strict` makes it fail.
- **Excalidraw:** `scrawl export --to excalidraw` writes an editable `.excalidraw` scene with Scrawl's exact geometry. Labels are bound to their boxes, arrows are bound to their ends, and the colours and Virgil font match.
- **Credit:** both exports end with "A more expressive version of this diagram was authored using [dbanks12/scrawlies](https://github.com/dbanks12/scrawlies)." In Mermaid Markdown it's a line under the diagram, and in Excalidraw a linked text element. `--no-credit` leaves it out.
- **Round trip:** after editing in Excalidraw, run `scrawl import FILE --from scene.excalidraw --write`. It writes each moved box back as one `at` line, in that box's own frame. Edges, labels and sizes stay as the source defines them.

### Agents

`docs/AGENT-GUIDE.md` describes the loop: write, `scrawl lint`, `scrawl png`, look, then fix the named line.

## Properties

- **Readable relations.** Each node and each edge is one line with a stable, author-chosen ID.
- **Exact or automatic layout.** Pin with `at X,Y`. Place beside a sibling with `right-of portal 3`. Leave a node out of both to use auto-layout. You can mix all three, and pinned nodes never move when others are added.
- **A separate layout layer.** An optional `place` block holds positions keyed by ID. `scrawl move` and GUI drags change one line there.
- **Excalidraw look.** roughjs strokes, the Virgil font, the open-color palette, zones, notes, legends and sequence lifelines. A legend can derive its entries from styles tagged `legend="..."`. `look clean` and `font sans` give a plain style.
- **Determinism.** Each element's stroke seed is `hash(id)`. The same source gives the same bytes.
- **Images.** `image ID "alt" src="screen.png" size WxH` places a PNG or JPEG like any node. Node and the CLI embed it with its metadata removed. Steps swap stacked screens instantly, so a screen beside the diagram follows each step.
- **Animation.** `step` blocks show, hide, focus, flash (in any colour), restyle (`set`), move tokens along edges, and caption. `reveal ghost` keeps future elements faint. One timeline drives the SMIL SVG and the GIF frames. Every animated diagram also has a final view, which static SVG and PNG export show.
- **Lint.** It reports overlaps, edges through nodes, crossings, label collisions, text overflow, low contrast, and a missing title or description.

## Develop

```sh
npm install
npm test              # 110 tests, run from the TypeScript sources (Node 23.6+ strips types)
npm run typecheck
npm run build         # lib/ (ESM + .d.ts) and dist/ (browser bundles)
npm run examples      # examples/out/
npm run site          # the demo page in site/dist/
```

| Path | Contents |
|---|---|
| `docs/SPEC.md` | Language reference. |
| `docs/AGENT-GUIDE.md` | How agents should write, check and edit diagrams. |
| `docs/RESEARCH.md` | Tool survey, practitioner research and the design decision. |
| `src/` | Parser, layout, renderer, animation, lint, edits, CLI, Node export, markdown-it plugin and custom element. |
| `examples/` | Six Oxide diagrams. Their outputs are in `examples/out/`. `examples/screens/` holds placeholder wallet screens, drawn by `scripts/make-screens.ts`. |
| `examples/compare/` | Oxide's own Excalidraw flows-of-funds diagram and a Mermaid version, for comparison. |

## Limits

- Auto-layout is a simple layered layout, not ELK.
- Edges route around obstacles only with `route=avoid` or `routing avoid`, an orthogonal router after libavoid's approach. The default straight routes can still cross nodes. The linter reports each clash.
- The router does not minimise crossings between edges, and dense fan-ins share one channel.
- Relative placement works only between siblings in the same zone.
- Images must be static PNG or JPEG files next to the diagram. Scrawl has no icons, free-hand paths or rich text.
- Nodes cannot move or morph between animation steps.

## Licence

MIT. See `LICENSE` and, for third-party material, `NOTICE`. The Virgil font is under the SIL Open Font License 1.1. Scrawl ships the original WOFF2 only. For PNG and GIF export, it converts the font to TrueType in a private per-user cache (`~/.cache/scrawl`) and never redistributes that copy.
