# Drawing with Scrawl: a guide for agents

Use Scrawl when a diagram must live in a repository. Reviewers read and diff the source. Readers see a hand-drawn SVG.

## Write the diagram

1. Start with `title` and `desc`. The `desc` states the diagram's point in one or two sentences.
2. Declare each node on its own line with a short, stable ID, such as `box portal "OxidePortal" .yellow`.
3. Declare each relation on its own line, such as `portal -> token "L1-to-L2 message"`.
4. Group nodes in a `zone` by indentation.
5. Leave placement out at first. Auto-layout follows `flow right` or `flow down`.
6. Pin only the nodes whose position matters. Write their positions in a `place` block at the end.

## Check it

1. Run `scrawl lint FILE`. Each finding gives a line number, a code and the element IDs.
2. Fix each warning at the line the finding names. These fixes resolve most findings:
   - `edge-through-node`: add a side (`a.bottom -> b.top`), add `route=elbow via X,Y`, or move a node.
   - `label-collision`: add `labelat=0.3`, or move a node.
   - `overlap`: change one `at` line, or add space with `gap`.
3. Run `scrawl png FILE` and look at the picture. Check the reading order, crowding and labels that lint cannot judge.
4. Stop after three or four rounds. Report what still looks wrong.

## Edit an existing diagram

- To move a node, run `scrawl move FILE ID X,Y --write`. It changes one line. Positions inside a zone are relative to the zone's content corner.
- To rename a node, run `scrawl rename FILE OLD NEW --write`. Do not edit IDs by hand.
- Run `scrawl fmt FILE --write` before you commit.
- Keep IDs stable. A diff then shows only what changed.

## Animate it

Add `step` blocks at the end of the file. Each step is a state:

```
step "Deposit" 2s
  focus depositor portal
  token depositor->portal
  say "The depositor locks ERC-20 in the portal"
```

- `show` reveals a node or edge.
- `hide` removes one from the step on.
- `focus` dims everything else.
- `flash` highlights an element for one step. `color=` sets its colour.
- `set` restyles an element's paint (`stroke`, `fill`, `color`, `opacity`, `width`, `dash`) from its step on.
- Add `reveal ghost` to the header to keep not-yet-shown elements faint instead of hidden.
- `token` moves a dot along edges.
- `say` sets the caption.

Run `scrawl render FILE` for an animated SVG, and `scrawl gif FILE` for a GIF. The static render (`--static`) and `scrawl png` show the final view: the state after the last step.

Name parallel edges (`retry: a -> b`) before you refer to them in steps. Lint warns about unnamed ones.

## Use it from code

```js
import { compile } from "@dbanks12/scrawl";                    // browser-safe
import { renderPng, renderGif } from "@dbanks12/scrawl/node";  // PNG and GIF
const { svg, diags } = compile(source);
```
