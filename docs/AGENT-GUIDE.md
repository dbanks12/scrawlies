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

## Draw a data model

1. Declare each table with `table ID "name"`, and indent one line per field: `holder_id fk key=orange`.
2. Give each key value one colour, and use it in every table that holds that value. Use `key=open` for a key that nothing references.
3. Draw each foreign key from the field to the referenced row: `cards.holder_id -> holders.id`. The edge takes the field's colour.
4. Write `-->` for a nullable or "one of" reference.
5. Keep one to three edges per row and side. Point the rest at the table itself, or bundle them on the key row.
6. Use `queue ID "name"` with `slot "topic"` lines for an inbox or outbox. Connect producers to `.top` and consumers from `.bottom`.
7. Group tables in zones. Highlight a group with `zone core "Core" .yellow width=2 dash=solid`, and a table with a style such as `style hot stroke=orange width=3`.
8. Pin the tables with `at`. Auto layout does not know that rows face each other.

See `examples/oxide-data-model.scrawl`.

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

## Show app screens in step

To show the app screen that matches each step, put one `image` per screen in a zone, all at the same position:

```
zone phone "Wallet" at 40,0
  image form "Deposit form: 250 USDC" src="screens/form.png" at 0,0 size 12x24
  image done "Done: 250 USDC private" src="screens/done.png" at 0,0 size 12x24
```

1. Write alt text for each image. It goes into the SVG description.
2. Give each image `size WxH`. Keep the screenshot's aspect ratio, or the picture gets margins.
3. In each step, `show` that step's screen and `hide` the one before it.
4. Run `scrawl lint FILE`. An `image-missing` or `image-src` error names the file. Paths are relative to the `.scrawl` file. If the images sit outside its folder, add `--asset-root` with a folder that holds both.
5. Run `scrawl png FILE --time S` at a few step times, and look at each screen.

Use PNG or JPEG screenshots under 1 MB, with no spaces in their file names. Do not use real user data in a screenshot: every output embeds it.

## Use it from code

```js
import { compile } from "@dbanks12/scrawlies";                    // browser-safe
import { renderPng, renderGif } from "@dbanks12/scrawlies/node";  // PNG and GIF
const { svg, diags } = compile(source);
```
