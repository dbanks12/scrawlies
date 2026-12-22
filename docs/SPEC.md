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
| `grid N` | Pixels per grid unit. Positions and sizes use grid units. | `20` |
| `gap N` | Default space between nodes, in grid units. | `4` |
| `seed N` | Seed for the hand-drawn wobble. Each element mixes in its own id. | `1` |
| `style NAME props... .classes...` | A reusable style, applied with `.NAME`. The names `nodes`, `edges` and `zones` apply to every element of that kind. | none |

## Nodes

```
SHAPE ID ["label"] [.class ...] [key=value ...] [placement] [size WxH]
```

- **Shapes:** `box`, `round`, `pill`, `ellipse`, `circle`, `diamond`, `cylinder`, `note`, `text`, `actor`.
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

The frame rules are these:

- A zone with its own placement has its own frame. Children's `at` values are relative to the zone's content corner. Move the zone, and its children move with it.
- A zone without placement whose children use `at` wraps those children. Their coordinates stay in the parent's frame.

Auto-layout places unplaced nodes in the order below.

1. If a container has no placed children, a layered layout ranks nodes along `flow`. It orders each rank by the barycentre of its neighbours.
2. If some children are placed, each unplaced node goes beside its placed neighbours. If the spot overlaps a node, it slides along the cross axis.
3. Placed nodes never move. Element coordinates never depend on other elements. The SVG `viewBox` grows to fit the content.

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

- **IDs:** `from->to`. A repeat gets `#2`, `#3`. `NAME:` gives an explicit ID.
- **Sides:** `.top`, `.bottom`, `.left`, `.right`. Without a side, the edge uses the facing sides. Edges that share a side spread out along it, in the order of their far ends.
- **Routing:**
  - `route=straight|elbow|curve` picks the shape. `bend=0.25` sets a curve's bulge.
  - `via X,Y ...` adds waypoints in grid units. With `route=elbow`, the path reaches each waypoint by horizontal and vertical segments only. It leaves along the from-side and enters along the to-side.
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

## Animation

Steps run in order. Each step is one state of the diagram.

```
step "Deposit" 2.4s
  show wallet portal          # hidden until this step, visible after it
  hide note1                  # hidden from this step on
  focus wallet portal         # dim everything else during this step
  flash wallet->portal        # yellow highlight during this step
  token wallet->portal portal->acct .green   # a dot travels these edges
  say "The cardholder deposits"              # caption for this step
```

The rules for steps are these:

- An element that any `show` names is hidden until its first `show`.
- An edge is visible only when both of its ends are visible.
- A node is visible only when its zone is visible.
- `focus` keeps the named elements, their ancestors, and the step's token and flash edges at full opacity.
- One timeline feeds both outputs: SMIL `<animate>` and `<animateMotion>` in the SVG, and per-frame attributes for GIF frames.
- The static render shows the end state, with no animation.

## Tools

| Command | Use |
|---|---|
| `scrawl render f.scrawl [--static]` | SVG with the Virgil font embedded. It is animated when the file has steps. |
| `scrawl png f.scrawl [--time S]` | PNG of the end state or of one moment. Agents look at this file. |
| `scrawl gif f.scrawl [--fps 12]` | GIF through resvg and ffmpeg. |
| `scrawl lint f.scrawl [--json] [--strict]` | Prints `file:line: severity code: message` with the element ids. |
| `scrawl fmt f.scrawl [--write\|--check]` | Canonical formatting. |
| `scrawl move f.scrawl ID X,Y` | Changes one line. |
| `scrawl rename f.scrawl OLD NEW` | Renames in declarations, edges, ports, placements and steps. Strings and comments do not change. |
| `scrawl describe f.scrawl` | The plain-text description that screen readers get. |

The linter reports these codes:

- **Errors:** `syntax`, `unknown-id`, `duplicate-id`, `rel-scope` and `rel-cycle`.
- **Warnings:** `overlap`, `zone-intrusion`, `zone-overlap`, `outside-zone`, `edge-through-node`, `label-collision`, `text-overflow`, `contrast` and `double-placement`.
- **Info:** `crossing`, `a11y-title` and `a11y-desc`.
