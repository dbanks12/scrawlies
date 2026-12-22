# Scrawl language reference (v0.1)

A `.scrawl` file is plain text. Each line holds one statement. Indentation nests statements inside zones, sequences, legends, the `place` block, and animation steps. A `#` that follows a space or starts a line begins a comment.

```scrawl
title "Checkout request path"
desc "A browser calls the API; the API reads Postgres and enqueues an email."

box client "Browser"
box api "API" .blue
cylinder db "Postgres" .gray
client -> api "HTTPS"
api -> db "SELECT"
```

## Header

| Statement | Meaning | Default |
|---|---|---|
| `title "..."` | Heading. It goes into the SVG `<title>`. | none |
| `desc "..."` | What the diagram shows. It goes into the SVG `<desc>`, before the generated list of relations. | none |
| `look hand\|clean` | Hand-drawn strokes (roughjs) or clean strokes. | `hand` |
| `font hand\|sans\|mono` | Virgil (the Excalidraw font), sans-serif, or monospace. | `hand` |
| `flow right\|down` | Direction of auto-layout. | `right` |
| `routing direct\|avoid` | Default edge route: straight lines, or orthogonal routes around other nodes (`route=avoid`). | `direct` |
| `grid N` | Pixels per grid unit. Positions and sizes use grid units. | `20` |
| `gap N` | Default space between nodes, in grid units. | `4` |
| `seed N` | Seed for the hand-drawn wobble. Each element mixes in its own id. | `1` |
| `style NAME props... .classes...` | A reusable style, applied with `.NAME`. The names `nodes`, `edges` and `zones` apply to every element of that kind. | none |

## Nodes

```
SHAPE ID ["label"] [.class ...] [key=value ...] [placement] [size WxH]
```

- **Shapes:** `box`, `round`, `pill`, `ellipse`, `circle`, `diamond`, `cylinder`, `note`, `text`, `actor`, `image` (see [Images](#images)), and `table` and `queue` (see [Tables and queues](#tables-and-queues)).
- **Containers:** `zone` (a titled panel), `sequence` (lifelines and messages), and `legend` (a key). Indent their children under them.
- **IDs:** letters, digits, `_`, and single hyphens (`card-api`). The author chooses each ID. The tools never generate or reorder IDs.
- **Labels:** `\n` starts a new line. A node without a label shows its ID.

### Placement

Placement is optional. A node with no placement goes to auto-layout.

| Form | Meaning |
|---|---|
| `at X,Y` | Top-left corner, in grid units, in the parent's frame. |
| `right-of ID [GAP]`, `left-of`, `below`, `above` | Next to a sibling, centred on it, `GAP` grid units away. |
| `size WxH` | Fixed size in grid units. Without it, the size fits the label. |

Every container has its own frame. A child's `at 0,0` is the container's content corner: inside the side padding, below the title, on the grid. Moving the zone moves its children with it.

- A child at a negative position grows the zone's box outward. It never moves the content corner, so its pinned siblings stay put.
- A zone without placement is auto-placed as one block in its parent. Its children are still relative to its content corner.
- Root-level `at` values and `via` waypoints use the root frame.

Auto-layout uses one algorithm for every container:

1. A layered layout ranks all children along `flow`, placed ones included, and orders each rank by the barycentre of its neighbours.
2. Each node lines up with the mean of its predecessors on the cross axis, and slides past its neighbour when they would overlap. Chains come out straight.
3. An unplaced node takes its layered spot. Placed and relative nodes keep theirs. When an unplaced node's spot is taken, it slides along the cross axis until it is free.

The algorithm gives these guarantees, and the tests check them:

- Placed nodes never move when anything else changes.
- Pinning a node where it already is moves nothing.
- Element coordinates never depend on elements outside their container chain. The SVG `viewBox` grows to fit, also into negative space.
- Relative nodes move with their anchor. Auto nodes depend on their neighbours by design.

### The `place` block

The `place` block is the layout layer. It holds positions keyed by ID, apart from the semantic statements:

```
place
  app at 2,3
  wallet below app 3
```

The place block wins over inline placement. The linter warns when a node has both. `scrawl move` and the playground's drag write here, unless the node already has inline placement.

## Edges

```
[NAME:] FROM[.side] OP TO[.side] ["label"] [.class ...] [key=value ...] [via X,Y ...]
```

| Op | Meaning |
|---|---|
| `->` | arrow |
| `-->` | dashed arrow |
| `..>` | dotted arrow |
| `==>` | thick arrow |
| `<->`, `<-->` | two-headed |
| `--`, `..` | line, no head |

- **IDs:** `from->to`. A repeat gets `#2`, `#3`, but those IDs depend on line order. Lint therefore asks for `NAME:` on every edge of a parallel pair, for example `retry: a -> b`. Steps should refer to parallel edges by name.
- **Sides:** `.top`, `.bottom`, `.left`, `.right`. Without a side, the edge uses the facing sides. Edges that share a side spread out along it, in the order of their far ends.
- **Routing:**
  - `route=straight|elbow|curve|avoid` picks the shape. `bend=0.25` sets a curve's bulge.
  - `route=avoid` routes orthogonally around every other node and legend. The router pads each obstacle by `margin=14` px and finds the shortest path with a penalty per bend. Afterwards it spreads edges that share a channel apart. The path leaves and enters along the port sides. If no path exists, it falls back to `elbow`. `via` waypoints take precedence over `avoid`.
  - `via X,Y ...` adds waypoints in grid units. With `route=elbow`, the path reaches each waypoint by horizontal and vertical segments only. It leaves along the from-side and enters along the to-side.
    - The path never doubles back. Each leg first continues in its current direction, then turns. A leg that would reverse turns first, or jogs through a midpoint. Waypoints are always visited exactly.
    - An end's port slides along its side to line up with the neighbouring waypoint. That removes a corner and any stub. The slide happens only when the waypoint lies within the side, 6 px clear of the corners, the side is at least 24 px long, the shape is not round, and no other port on that side is within 10 px.
  - `out=40` is the detour in px for an elbow between two same-side ports. It also sets a self-loop's size.
  - `labelat=0.5` places the label along the edge.
- **Self-loops:** `a.top -> a.left` leaves by one side, turns one corner, and comes back by the other side. Without sides, a self-loop leaves right and comes back at the top.
- **Labels:** the label sits on the line. If that spot overlaps a node, it moves beside the line, above it, or below it.

## Styling

Props: `fill`, `stroke`, `color` (text), `width`, `dash=solid|dashed|dotted`, `fillstyle=solid|hachure|cross-hatch|zigzag|dots`, `rough=0..3`, `font`, `fontsize`, `opacity`, `sub="subtitle"`, `align=left|center`, `w`, `h` (grid units).

Palette classes come from Excalidraw's open-colors palette. They are `.blue`, `.green`, `.orange`, `.purple`, `.red`, `.yellow`, `.gray`, `.teal`, `.pink`, `.black` and `.white`.

- On a node, a palette class sets the light fill and the dark stroke.
- On a zone, it sets the pale background.
- On an edge, it sets the line colour.
- A colour value can also be a palette name, for example `fill=green`.

Styles apply in this order: the role default (`nodes`, `edges` or `zones`), then the classes in order, then the inline props.

## Sequences and legends

```
sequence purchase "Purchase"
  box pr "Provider"
  box ra "RiskAssessor" .orange
  pr -> ra "authorize"
  ra -> ra "commit hold"
  ra --> pr "approve"

legend key "Key" at 73,10
  -> "funds" .green
  --> "messages"
  swatch "Aztec contract" .blue
```

`sequence s "Title" autonumber` numbers the messages in source order, `1. first`, `2. second`. Notes are not counted. Mermaid export writes `autonumber` and keeps the plain labels.

Inside a `sequence`, `note over A "text"` and `note over A,B "text"` add a note row, as in Mermaid's `Note over`.

- Notes and messages take rows in the order you write them.
- A note is centred over its lifelines. It is as wide as its text, or as the lifeline span plus 40 px, whichever is wider. The frame grows to fit it.
- Give a note an ID to animate it with `show`, `hide`, `focus` or `flash`: `note n1 over w "derive Vault"`. A note without an ID gets the first free `<sequence>-note-<n>`, which never takes an ID used elsewhere in the file.
- Notes are not participants. They have no lifeline, and messages cannot target them.
- `note over "label"`, with a quoted string next, still declares a participant whose ID is `over`.
- Mermaid export writes `Note over A,B: text` in place.

A legend can derive its entries instead. Tag a style with `legend="..."` and write `auto` on the legend:

```
style funds .green width=2 legend="tokens move"
style proof dash=dashed legend="signature or proof"
legend key "Key" auto at 62,30
```

`auto` lists each tagged style that the diagram uses, in style order. A style used on edges gets a line sample, drawn with the operator of its first edge. A style used only on nodes gets a swatch. Unused styles are left out, and hand-written entries follow the derived ones. An `auto` legend with nothing to show is an `empty-legend` warning.

## Tables and queues

Tables and queues draw data models: ER entities with per-field ports, and FIFO queues. Both are leaf nodes, so placement, zones, auto layout and lint treat them like boxes. Their text is monospace.

### Tables

```
table vaults "vaults" [.class ...] [sub="caption"] [placement] [size WxH]
  id pk key=purple
  holder_id fk key=orange "-> holders"
  amount "u128"
  more 7 "payout settings"
```

- **Header:** the label, or the ID. A divider separates it from the rows.
- **Field line:** `NAME [pk] [fk] [unique] [key=COLOUR|key=open] ["note"]`. NAME follows the ID rules. A table cannot repeat a field.
- **Tags:** `pk`, `fk` and `unique` draw as small muted `PK`, `FK` and `UQ` after the name.
- **Key markers:** `key=COLOUR` (palette name or colour) draws a filled dot before the name. Give one value the same colour in every table. `key=open` draws an empty circle, for a key that nothing in the diagram references.
- **Note:** a quoted string after the field draws muted, for a type or a comment.
- **`more N ["label"]`:** a muted "+N more" or "+N more (label)" row, after the last field. Collapsing is up to the author.
- **Caption:** `sub="..."` draws muted rows under the header, word-wrapped to the width of the other rows, so a caption never widens the table. A table with no fields wraps its caption to at least 160 px. A table with no fields and a caption is a stub or a collapsed table.
- **Size:** a table sizes itself to its rows. `size` and `w=` set the width. A table never clips its rows: a height smaller than the rows need grows, and lint reports `text-overflow` with the requested and the drawn height.

### Field ports

```
signed_postings.vault_id -> vaults.id
cards.replaces_id --> cards.id.left "nullable"
```

- **Endpoint forms:** `node`, `node.side`, `table.field`, and `table.field.side`. Fields are checked after the whole file is read, so a table can come after the edge.
- **Geometry:** a field end leaves or enters at its row's centre, on the left or right side. Without a side, the end faces the other end.
- **Top and bottom:** `t.field.top` and `t.field.bottom` use the table's top or bottom side as an ordinary side port, spread with the table's other ports on that side. The edge keeps the field's colour and elbow routing, but only the colour ties it to the row. Lint notes this as `field-side` (info), and exports show a plain table edge. When the two boxes overlap horizontally, both ends use the right side, so the edge loops out and back.
- **Side words:** `t.top` always means the top side. A field named `top`, `bottom`, `left`, `right`, `n`, `s`, `w` or `e` is reachable as `t.top.left` or `t.top.right`. Lint warns `field-shadowed` on the bare form.
- **Shared rows:** ends on the same row and side spread 5 px apart, ordered by the far end's y. The spacing shrinks to stay inside the row. More than three ends on one row and side is a `port-crowded` warning. Point some at the table itself (`-> programs`), which enters at the header or side like any node.
- **Bundles:** to draw many FKs into one table as a bundle, point them all at its key row (`-> programs.id`).
- **Defaults:** an edge with a field end routes `elbow`, and the FROM field's `key=COLOUR` colours the line and arrowhead. Precedence, highest first: the edge's props, its classes, the `edges` style, these field defaults, then the header (`routing avoid`). `key=open` gives no colour.
- **Self references:** both ends on one side loop out from that side. Ends on opposite sides go round below the table.
- **Lanes:** elbow field edges without `via`, and every `route=avoid` edge, get lanes. Their middle legs move in 10 px steps (up to 120 px) when the leg, or a fixed first or last leg next to it, lies on another edge. A move must keep the leg and its neighbours clear of every node and every other edge, and must not reverse a neighbour. So mutual references (`a.b_id -> b.id` and `b.a_id -> a.id`) and edges in a shared corridor do not share a line. Legs of `via` routes never move. Lint reports `edge-overlap` for any overlap that remains.
- **Edges to zones:** an edge can end on a zone (`svc -> core "writes"`), from a field or from a node.

### Zone captions

`zone core "Core" sub="..."` draws a muted caption under the zone title. It wraps to the zone's content width and adds height, never width. The children's frame starts below it. A single word wider than the content widens the zone, and lint reports `text-overflow`.

### Queues

```
queue inbox "inbox" [slots=N] [placement] [size WxH]
  slot "card.changed"
  slot
  more
```

- **Look:** a title band, then stacked slots. `more` draws a faint dashed slot with "…".
- **Slots:** `slot ["label"]` and `more` lines, at most 12 together. Without slot lines, `slots=N` (1 to 12, default 4) draws N empty slots. Using both is an error.
- **Size:** the queue widens to its longest slot label. With a fixed height that is too short, it draws the slots that fit, and lint reports `text-overflow` ("fits K of N slots").
- **Ports:** the normal side ports. `producer -> inbox.top`, `inbox.bottom -> consumer` and `worker -> inbox.right "claims"` work, and several edges on one side spread out.

### Emphasis, stubs and greyed shapes

These are style recipes, not built-in classes:

```
style hot stroke=orange width=3          # an important table
style stub opacity=0.55 dash=dashed      # a table owned by another diagram, or an open item
zone core "Core tables" .yellow width=2 dash=solid   # a highlighted group
```

Use `focus` and `flash` in steps for animated emphasis.

### Not yet supported

- **Shared palettes across files:** there is no include. Repeat the `style` lines in each file.
- **Key legend:** a legend has no dot entry yet. Use `swatch "program" .blue`, or a `note` that names the colours.
- **Links on shapes, "this queue is that table", pan and zoom:** not built. For a large model, split it into several diagrams.
- **Mermaid and Excalidraw:** tables and queues export as boxes whose text lists the fields or slots. Field ports become edges to the whole table. Both exports report these losses.

## Images

```
image ID "alt text" src="path/to/screen.png" size WxH [fit=contain|cover|fill] [placement]
```

An image is an ordinary leaf node. It is placed, linted and routed around like a box.

- **Alt text:** the quoted string. Scrawl never draws it. It goes into the SVG `<desc>`. Lint warns `a11y-alt` when it is missing.
- **Size:** `size WxH` is required, inline or in the `place` block. Scrawl does not read pixel sizes in the core, so the layout never depends on a file.
- **Fit:** `contain` (the default) shows the whole picture, centred, with empty margins. `cover` fills the box and crops the picture. `fill` stretches the picture to the box.
- **Where it can sit:** at the top level or in a zone. A zone makes a good device frame. A sequence cannot hold an image.
- **Style:** an image has no border, fill or label. A class on an image does nothing, and lint reports `image-class` as info. `set` on an image is an error.

### Image files

`src` is a path relative to the `.scrawl` file. It cannot have a scheme (`http:`, `data:`, `file:`), start with `/`, or contain a backslash, a space, or a control character. Rename a file such as `Screen Shot 1.png` to `screen-shot-1.png`. The parser reports `image-src` for these. (URL parsers drop spaces and control characters, so ` https://x` would otherwise become an absolute URL.)

Node and the CLI embed each image as a `data:` URI, so every SVG, PNG and GIF is self-contained:

- **Asset root:** the file's real path, after symlinks, must lie inside the asset root. The root is the `.scrawl` file's folder. `--asset-root DIR` (or `assetRoot` in the Node API) widens it, for example to `docs/` when diagrams sit in `docs/diagrams/` and screenshots in `docs/images/`.
- **Containment after open:** on Linux, Scrawl checks the real path of the opened file through `/proc/self/fd`. Without `/proc` (macOS, Windows), it only checks that the device and inode numbers of the opened file match the checked path. That check is weaker: a folder that someone swaps for a symlink between the check and the open can go unnoticed. Do not build diagrams from folders that other users can write to.
- **Formats:** static PNG and JPEG only, detected from the bytes. SVG, GIF, WebP and animated PNG are `image-type` errors. So are malformed files: a PNG chunk with a bad length or CRC, or no IHDR first, no IDAT, or data after IEND; a JPEG without a frame header, a scan or an end marker, or with a bad segment length. The message names the reason.
- **Metadata:** Scrawl removes PNG `tEXt`, `iTXt`, `zTXt` and `eXIf` chunks before it embeds a file. In JPEG it walks every segment and scan, removes APP1, APP3 to APP13, APP15 and COM wherever they occur, and drops everything after the first end marker (phone cameras append previews, depth maps and video there). It keeps APP0, APP2 (the ICC colour profile) and APP14 (the Adobe colour transform), because removing them can change colours. The pixels do not change.
- **JPEG orientation is lost:** the EXIF orientation tag sits in APP1, so a photo that relies on it shows unrotated. Rotate photos before you use them. Screenshots are not affected.
- **Limits:** `image-large` warns over 1 MB per image. `image-too-large` is an error over 4 MB per image, 16 MB for all of a diagram's images, or 40 megapixels.
- **Failures:** a missing or unreadable file is an `image-missing` error with the system's message. The image draws as a crossed placeholder box with its alt text. `scrawl png`, `scrawl gif` and `scrawl export` refuse a source with errors unless you pass `--allow-errors`.
- **One read per export:** each export reads every file once, keyed by its real path, so `a.png` and `./a.png` are one image. All frames and views use the same bytes. A view embeds only the images it can show, and the animated SVG leaves out images that no step shows.
- **Output size:** each SVG holds one `<image>` per distinct picture, size and fit, and a `<use>` per copy. One file used at three sizes is embedded three times, so an SVG can be larger than the 16 MB input limit. Use one size per screenshot.

Browsers are different. `<scrawl-diagram>`, `mountPlayer` and the markdown-it plugin link images instead of embedding them. They load **same-origin relative images only**:

- An image URL must have the same origin as the diagram's base URL and as the page (`location.origin`). Any other image is refused and never fetched. It draws as its placeholder, and the element dispatches `scrawl-asset-error` with `reason: "cross-origin image refused"`. So a diagram fetched from another site, or an `asset-base` that points at one, shows placeholders.
- The same check applies to the output of a custom `resolveAsset`. A `data:` URI or a relative href passes.
- The markdown-it plugin runs at build time and cannot know the page's origin. It accepts only a path `assetBase`, such as `/docs/diagrams/` or `../img/`, and throws on a URL. It refuses any absolute href from a custom resolver.
- Node and the CLI never fetch: they embed files from inside the asset root.

- `<scrawl-diagram src="d/flow.scrawl">` resolves image paths against the fetched file's URL, after redirects. Inline source resolves against the page. The `asset-base` attribute overrides both.
- `mountPlayer(el, source, { assetBase })` and the markdown-it option `assetBase` set the base. A relative base resolves against the page. In markdown-it, a path base joins as a path, so `"../img/"` keeps its `..`. A custom `resolveAsset(src) => { href }` replaces the base.
- The page trusts these images. Lint cannot see them. When one fails to load, its placeholder appears and the element dispatches a `scrawl-asset-error` event with `{ src, href, reason: "load failed" }`, once per failure. Each new view (a redraw, a new source, or the player's switch to or from the final view) tries a failed image again.
- **SVG ids:** each `<scrawl-diagram>` and each `mountPlayer` call gets its own id prefix, so two copies of one diagram on a page never share ids. `idPrefix` (the `id-prefix` attribute) sets it. The markdown-it plugin numbers the fences on each page. `compile()` derives its default prefix from the source and the resolved image hrefs.

### Screens in step

Stack one image per screen at the same position, and swap them with `show` and `hide`:

```
zone phone "Wallet" at 40,0
  image form "Deposit form" src="screens/form.png" at 0,0 size 12x24
  image done "Deposit done" src="screens/done.png" at 0,0 size 12x24

step "Deposit" 1.6s
  show form
  focus user portal
step "Done" 1.6s
  hide form
  show done
  focus portal token
```

- Images switch instantly at step boundaries. They never fade, and they never ghost under `reveal ghost`. Two stacked screens are therefore never visible together.
- Lint skips `overlap` for two images that are never visible in the same step. Every other overlap still warns.
- `show` in a step also keeps the image at full strength when the step uses `focus`. Show each step's screen in that step.
- Every output follows the same timeline: the animated SVG, GIF frames, the `--player` SVG, and `<scrawl-diagram controls>`. Prev and Next step the screen with the diagram. The final view shows the last screen.

### Images in exports

- **Excalidraw:** images that the final view shows become image elements, with their bytes in `files`. The other images are left out, with a warning, and so are their edges. `scrawl import` moves only the nodes that the scene holds. `fit=cover` becomes `contain`. Without embedded bytes (no file resolver), images become labelled boxes.
- **Mermaid:** each image becomes a box with its alt text, with a warning.

## Animation

Steps run in order. Each step is one state of the diagram. A step needs at least 0.2 s.

```
reveal ghost                  # header: not-yet-shown elements are faint, not hidden

step "Deposit" 2.4s
  show wallet portal          # hidden (or ghosted) until this step, visible after it
  hide note1                  # hidden from this step on
  focus wallet portal         # dim everything else during this step (legends stay full strength)
  flash wallet->portal color=#ff2d7a   # coloured highlight during this step only
  set vault stroke=red width=3         # restyle from this step on (persists)
  token wallet->portal portal->acct .green   # a dot travels these edges
  say "The cardholder deposits"              # caption for this step
```

### State rules

- **Visibility:** each element is *shown*, *ghost* or *hidden*.
  - An element that any `show` names starts hidden. Under `reveal ghost` it starts as a ghost at 13% opacity.
  - `hide` makes an element hidden, never ghosted.
  - An edge takes the weaker state of itself and its two ends. A node takes the weaker state of itself and its zone.
- **Focus:** `focus` dims the other shown elements to 18% during the step. The named elements stay at full opacity, along with their ancestors and children, and the edges the step flashes, restyles or moves tokens along. Ghosts stay ghosts.
- **Highlight:** `flash` lasts one step. Its colour comes from `color=`, the first class, or yellow by default.
- **Restyle:** `set` changes only paint: `fill`, `stroke`, `color`, `opacity`, `width`, `dash` and `fillstyle`, or a `.class` of those. The change persists until a later `set` on the same element. A prop that would change the layout is an error.
- **Tokens:** a token takes its colour from `color=`, the first class (palette or user style), or the first edge. Each token stays inside its step.
- **Fades:** a fade lasts 0.3 s, or a third of the shortest step if that is shorter.

### Outputs

- One timeline feeds every output: SMIL `<animate>` and `<animateMotion>` in the animated SVG, and per-frame attributes for GIF frames.
- Every effect is an opacity track. `set` draws each element once per style it takes and switches between the copies, so the SVG and the GIF cannot disagree.
- **The final view** is the state after the last step, with no flash, token or caption. The static SVG, PNG export, `--static` and reduced-motion users get this view.
- Every view of an animated diagram has the same size. The final view keeps the caption band empty, so a page can swap views without a layout jump.

### Player

`<scrawl-diagram controls>` and `mountPlayer(el, source)` from `@dbanks12/scrawlies/player` give four modes. The controls are icon buttons, with names in their tooltips and accessible labels.

| Mode | Control | Behaviour |
|---|---|---|
| Playing | play icon, Space | The animation loops. |
| Paused | pause icon, slider, Home | Holds one moment. The slider scrubs. |
| Stepping | previous/next-step icons, arrow keys | Plays exactly one step's animation, then holds at its end. |
| Final | jump-to-end icon, End | Shows the final view. |

- **Speed:** the speed menu runs from 0.5× to 4×. In the player SVG it is a button that cycles the rates. The `<` and `>` keys step the speed down and up in both players. The player keeps SMIL paused and sets the time every frame from its own clock, so speed applies in every mode and Prev/Next stop exactly at the end of a step.
- **Fullscreen:** the fullscreen button (key `f`) fills the screen. The HTML player calls the Fullscreen API on its element. Where the API is missing or rejected (an iframe without `allow="fullscreen"`, iPhone Safari), it expands to the whole viewport with CSS. In both cases the diagram scales to fit and the bar sits at the bottom. The icon switches to "exit", and Esc or a second click restores the embedded layout. The bar keeps its size.

`start="stepping"` or `start="final"` sets the initial mode. The player starts in Final when the user prefers reduced motion.

## Tools

| Command | Use |
|---|---|
| `scrawl render f.scrawl [--static]` | SVG with the Virgil font embedded. It is animated when the file has steps. |
| `scrawl render f.scrawl --player` | A self-contained SVG that is its own four-mode player when opened as a document. As an image, it autoplays with the controls hidden. The script adds a fullscreen button only when the browser allows fullscreen. As a document (iframe, `<object>`, a tab), it fills its viewport, and the control bar keeps a fixed pixel size. An iframe needs `height = width × H/W + 40` px. The player also posts `{type: "scrawl-player-size", aspect, barPx}` to its parent. |
| `scrawl png f.scrawl [--time S]` | PNG of the final view or of one moment. Agents look at this file. It refuses sources with errors unless you pass `--allow-errors`. |
| `scrawl gif f.scrawl [--fps 12]` | GIF through resvg and ffmpeg. |
| `scrawl lint f.scrawl [--json] [--strict]` | Prints `file:line: severity code: message` with the element ids. |
| `scrawl fmt f.scrawl [--write\|--check]` | Canonical formatting. |
| `scrawl move f.scrawl ID X,Y` | Changes one line. |
| `scrawl rename f.scrawl OLD NEW` | Renames in declarations, edges, ports, placements and steps. Strings and comments do not change. |
| `scrawl export f.scrawl --to mermaid [--bare] [--only ID] [--strict] [--no-credit]` | Markdown with a Mermaid fence per diagram, then a line linking to the Scrawl repo. Losses go to stderr. `--bare` gives raw `.mmd` text, with the credit as a `%%` comment. `--only ID` exports one diagram: a sequence, or a top-level node or zone's subtree. What `--only` leaves out is listed on stderr but does not fail `--strict`. |
| `scrawl export f.scrawl --to excalidraw [--no-credit]` | An editable `.excalidraw` scene with the same geometry. Each element carries `customData.scrawlId`. A linked credit line sits below the diagram. Image file ids come from the image (`scrawl-{hash}`). |

`scrawl export` refuses a source with errors, like `png` and `gif`. `--allow-errors` exports it anyway, and `--strict` then still exits 1 for a lost image.
| `scrawl import f.scrawl --from x.excalidraw [--write]` | Writes moved node positions back as `at` lines, parents first, snapped to half grid units. |
| `scrawl describe f.scrawl` | The plain-text description that screen readers get. |

Every command takes `--asset-root DIR`. Image files must lie inside it. The default is the folder of the `.scrawl` file.

The linter reports these codes:

- **Errors:** `syntax`, `unknown-id`, `duplicate-id`, `bad-colour`, `rel-scope`, `rel-cycle`, `image-src`, `image-size`, `image-missing`, `image-type`, `image-too-large`, `duplicate-field`, `unknown-field` and `field-side`.
- **Warnings:** `overlap`, `zone-intrusion`, `zone-overlap`, `outside-zone`, `edge-through-node` (nodes and legends), `label-collision` (nodes, legends, other labels and zone titles), `parallel-edge`, `edge-backtrack` (an edge doubles back, or leaves or enters a port the wrong way), `text-overflow` (label or subtitle wider than a fixed width, allowing for left alignment; table rows; queue slots), `edge-overlap` (two edges share a line), `port-crowded` (more than three edges on one table row and side), `field-shadowed`, `contrast`, `double-placement`, `sequence-place`, `empty-sequence`, `image-large` and `a11y-alt`.
- **Info:** `crossing`, `a11y-title`, `a11y-desc` and `image-class`.

## Mermaid export details

- **Arrows:** they come from each edge's resolved style. A dashed or dotted line, from the operator or from a style, gives `-.->`. A width of 3 or more gives `==>`. The heads come from the operator. Mermaid has one dashed style, so dotted lines are reported as a loss, and so are thick dashed lines.
- **Rows and columns:** the export keeps the layout's grid with invisible links (`a ~~~ b`).
  - `flow right` chains each row of siblings left to right. `flow down` chains each column top to bottom.
  - A link is added only between consecutive siblings with no edge between them, and only when it cannot close a cycle.
  - Invisible links follow the real edges, so `linkStyle` numbers still match them.
  - Every subgraph states its `direction`, because Mermaid does not reliably inherit it.
