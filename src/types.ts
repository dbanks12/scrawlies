// Shared types for the Scrawl compiler.

export type Severity = "error" | "warning" | "info";
export interface Diag { severity: Severity; code: string; line: number; message: string; ids?: string[] }

export type Side = "top" | "bottom" | "left" | "right";
export type RelDir = "right-of" | "left-of" | "below" | "above";
export type Placement =
  | { kind: "at"; x: number; y: number }
  | { kind: "rel"; dir: RelDir; ref: string; gap?: number };

export type Props = Record<string, string>;

export interface LegendItem { kind: "edge" | "swatch"; op: string; label: string; classes: string[]; props: Props }

export interface FieldDecl { name: string; tags: string[]; key?: string; note?: string; line: number }
export interface SlotDecl { label?: string; more?: boolean; line: number }

export interface NodeDecl {
  shape: string;            // box, round, pill, ellipse, circle, diamond, cylinder, note, text, actor, image, zone, sequence, legend
  id: string;
  label?: string;
  classes: string[];
  props: Props;
  place?: Placement;
  placeLine?: number;       // line of the placement (inline or place block)
  size?: { w: number; h: number };
  parent?: string;          // enclosing zone / sequence / legend id
  children: string[];
  line: number;
  items?: LegendItem[];     // legend entries
  auto?: boolean;           // legend: derive entries from styles tagged with legend="..."
  over?: string[];          // sequence note: the participants it sits over (`note over a,b "text"`)
  autonumber?: boolean;     // sequence: number its messages in source order
  fields?: FieldDecl[];     // table: one row per field
  more?: number;            // table: a muted "+N more" row
  moreLabel?: string;       // table: "+N more (label)"
  slots?: SlotDecl[];       // queue: slot lines (empty = `slots=N` or the default)
}

export interface EdgeDecl {
  id: string;               // explicit name or "from->to" (+ "#n" for repeats)
  from: string; to: string;
  fromSide?: Side; toSide?: Side;
  fromField?: string; toField?: string;   // table field ports: `t.field[.side]`
  op: string;               // ->, -->, ..>, ==>, <->, <-->, --, ..
  label?: string;
  classes: string[];
  props: Props;
  via?: { x: number; y: number }[];
  seq?: string;             // sequence block that owns this message
  number?: number;          // message number, in a sequence with `autonumber`
  line: number;
}

export type Action =
  | { verb: "show" | "hide" | "focus" | "flash" | "set"; ids: string[]; classes: string[]; props: Props; line: number }
  | { verb: "token"; edges: string[]; classes: string[]; props: Props; line: number }
  | { verb: "say"; text: string; line: number };

export interface StepDecl { name: string; dur: number; line: number; actions: Action[] }

export interface Header {
  title?: string; desc?: string;
  look: "hand" | "clean";
  flow: "right" | "down";
  grid: number;             // px per unit
  seed: number;
  font: "hand" | "sans" | "mono";
  gap: number;              // default spacing in units
  reveal: "hide" | "ghost"; // how elements look before their `show` step
  routing: "direct" | "avoid"; // default edge route: straight lines, or orthogonal around nodes
}

export interface StyleDef { props: Props; classes: string[]; line: number }

export interface Doc {
  header: Header;
  styles: Record<string, StyleDef>;
  nodes: Map<string, NodeDecl>;   // insertion order = source order
  roots: string[];                 // top-level node ids
  edges: EdgeDecl[];
  steps: StepDecl[];
  diags: Diag[];
}

export interface Rect { x: number; y: number; w: number; h: number }

/** A finding about one image asset. compile() attaches it to the image nodes that use the asset. */
export interface AssetDiag { severity: Severity; code: string; message: string }
/** What a resolver returns for one `src`. No `href` means the asset failed; the renderer then
 *  draws a placeholder. `width` and `height` are the pixel size, when the resolver knows it. */
export interface AssetResult {
  href?: string; width?: number; height?: number; diags?: AssetDiag[];
  /** A browser resolver refused this asset (it never fetches it): the URL and the reason. */
  refused?: { href: string; reason: string };
}
/** Maps an image node's relative `src` to an href. Called once per distinct src per compile. */
export type ResolveAsset = (src: string) => AssetResult;
