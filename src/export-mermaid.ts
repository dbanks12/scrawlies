// Scrawl -> Mermaid, for places that render Mermaid natively (GitHub, GitLab, Notion, Obsidian).
// Mermaid lays diagrams out itself, so this exports meaning, not geometry: nodes, zones,
// relations, labels and colours of the final view. Each lossy mapping is reported as a warning.
// Ordinary diagrams become one `flowchart`; each `sequence` block becomes a `sequenceDiagram`.
import type { Doc, EdgeDecl, NodeDecl } from "./types.ts";
import type { Layout } from "./layout.ts";
import { resolveStyle, INK } from "./style.ts";

const RESERVED = /^(end|graph|subgraph|style|class|classDef|click|call|default|href|linkStyle|direction|flowchart|interpolate|participant|actor|note|loop|alt|opt|par|rect|title)$/i;
const mid = (id: string) => { const s = id.replace(/[^A-Za-z0-9_]/g, "_"); return RESERVED.test(s) ? `n_${s}` : s; };
const escText = (s: string) => s.replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;").replace(/\n/g, "<br/>");
const q = (s: string) => `"${escText(s)}"`;
const TAGS: Record<string, string> = { pk: "PK", fk: "FK", unique: "UQ" };
const labelOf = (n: NodeDecl) => {
  const head = (n.label ?? (n.shape === "text" ? "" : n.id)) + (n.props.sub ? "\n" + n.props.sub : "");
  if (n.shape === "table") return [head, ...(n.fields ?? []).map((f) => [f.name, ...f.tags.map((t) => TAGS[t])].join(" ")), ...(n.more ? [`+${n.more} more${n.moreLabel ? ` (${n.moreLabel})` : ""}`] : [])].join("\n");
  if (n.shape === "queue" && n.slots?.length) return [head, ...n.slots.map((x) => (x.more ? "…" : x.label ?? "·"))].join("\n");
  return head;
};

// classic bracket syntax: works on Mermaid >= 8, unlike `id@{ shape: ... }` (>= 11.3)
const SHAPE: Record<string, [string, string]> = {
  box: ["[", "]"], round: ["(", ")"], pill: ["([", "])"], ellipse: ["([", "])"], circle: ["((", "))"],
  diamond: ["{", "}"], cylinder: ["[(", ")]"], note: ["[", "]"], text: ["[", "]"], actor: ["([", "])"], image: ["[", "]"], table: ["[", "]"], queue: ["[", "]"],
};
const LOSSY_SHAPE: Record<string, string> = { ellipse: "ellipses become stadiums", actor: "actors become stadiums", note: "notes become rectangles", text: "free text becomes a rectangle", image: "images become labelled boxes", table: "tables become boxes that list their fields", queue: "queues become boxes that list their slots" };
export interface MermaidExport {
  diagrams: string[];
  /** Fidelity losses inside the exported diagrams (`--strict` fails on these). */
  warnings: string[];
  /** Parts left out because `only` asked for one diagram (intentional; not a loss). */
  omitted: string[];
}
export interface MermaidOptions {
  /** Export one diagram: a sequence's ID, or a top-level node or zone outside sequences. */
  only?: string;
  /** The layout, so rows and columns of unconnected boxes keep their structure via `~~~` links. */
  layout?: Layout;
}

export const SCRAWL_URL = "https://github.com/dbanks12/scrawlies";
export const CREDIT_TEXT = "A more expressive version of this diagram was authored using dbanks12/scrawlies";
export const CREDIT_MARKDOWN = `A more expressive version of this diagram was authored using [dbanks12/scrawlies](${SCRAWL_URL}).`;

/** The Mermaid arrow for an edge, from its resolved style (dash, width) and its heads. */
function arrow(doc: Doc, e: EdgeDecl, seq: boolean, warn: (w: string) => void): string {
  const s = resolveStyle(doc, "edge", e.classes, e.props, e.op);
  const end = e.op.endsWith(">"), start = e.op.startsWith("<"), dashed = s.dash !== "solid", thick = s.width >= 3;
  if (s.dash === "dotted") warn("dotted lines become Mermaid's dashed style");
  if (seq) {
    if (thick) warn("line widths inside sequence diagrams");
    const body = dashed ? "--" : "-";
    return start && end ? `<<${body}>>` : end ? `${body}>>` : body === "--" ? "-->" : "->";
  }
  if (dashed && thick) warn("thick dashed lines become plain dashed");
  if (dashed) return start && end ? "<-.->" : end ? "-.->" : "-.-";
  if (thick) return start && end ? "<==>" : end ? "==>" : "===";
  return start && end ? "<-->" : end ? "-->" : "---";
}

export function toMermaid(doc: Doc, opts: MermaidOptions = {}): MermaidExport {
  const warnings: string[] = [], omitted: string[] = [];
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w); };
  const diagrams: string[] = [];
  const inSeq = (n: NodeDecl) => { for (let p = n.parent; p; p = doc.nodes.get(p)?.parent) if (doc.nodes.get(p)?.shape === "sequence") return true; return false; };
  const all = [...doc.nodes.values()];
  const descendants = (n: NodeDecl): NodeDecl[] => [n, ...n.children.flatMap((c) => descendants(doc.nodes.get(c)!))];

  // ---- `only`: one diagram by ID; everything else is reported as omitted ------------------
  let onlySeq: NodeDecl | undefined, onlyFlow: Set<NodeDecl> | undefined;
  if (opts.only !== undefined) {
    const n = doc.nodes.get(opts.only);
    if (!n) throw new Error(`only: no node, zone or sequence "${opts.only}"`);
    if (n.parent) throw new Error(`only: "${opts.only}" is inside "${n.parent}"; pick a top-level node, zone or sequence`);
    if (n.shape === "sequence") onlySeq = n;
    else if (n.shape === "legend") throw new Error(`only: "${opts.only}" is a legend, which Mermaid cannot show`);
    else onlyFlow = new Set(descendants(n));
  }

  // ---- flowchart: everything outside sequence blocks -----------------------------------
  const flowAll = all.filter((n) => n.shape !== "sequence" && n.shape !== "legend" && !inSeq(n));
  const flowNodes = new Set(onlySeq ? [] : onlyFlow ? flowAll.filter((n) => onlyFlow!.has(n)) : flowAll);
  if (opts.only !== undefined) {
    const left = doc.roots.map((r) => doc.nodes.get(r)!).filter((n) => n.id !== opts.only && n.shape !== "legend");
    for (const n of left) omitted.push(n.shape === "sequence" ? `sequence ${n.id}` : n.shape === "zone" ? `zone ${n.id} (${descendants(n).length - 1} nodes)` : `${n.shape} ${n.id}`);
  }
  if (flowNodes.size) {
    const out: string[] = [];
    if (doc.header.look === "hand") out.push("---", "config:", "  look: handDrawn", "---");
    out.push(`flowchart ${doc.header.flow === "down" ? "TB" : "LR"}`);
    const styles: string[] = [];
    const emit = (n: NodeDecl, ind: string) => {
      const s = resolveStyle(doc, n.shape, n.classes, n.props);
      const id = mid(n.id);
      if (n.shape === "zone") {
        out.push(`${ind}subgraph ${id}[${q(n.label ?? "")}]`);
        // Mermaid does not reliably inherit the flow direction into subgraphs, so state it
        out.push(`${ind}  direction ${doc.header.flow === "down" ? "TB" : "LR"}`);
        for (const c of n.children) { const k = doc.nodes.get(c)!; if (flowNodes.has(k)) emit(k, ind + "  "); }
        out.push(`${ind}end`);
        styles.push(`style ${id} fill:${s.fill},stroke:${s.stroke}${s.dash !== "solid" ? ",stroke-dasharray:5 5" : ""}`);
        return;
      }
      const [o, c] = SHAPE[n.shape] ?? ["[", "]"];
      out.push(`${ind}${id}${o}${q(labelOf(n))}${c}`);
      if (LOSSY_SHAPE[n.shape]) warn(LOSSY_SHAPE[n.shape]);
      const parts = [s.fill !== "none" && `fill:${s.fill}`, s.stroke !== "none" && `stroke:${s.stroke}`, s.color !== INK && `color:${s.color}`, s.dash !== "solid" && "stroke-dasharray:5 5"].filter(Boolean);
      if (parts.length && n.shape !== "text") styles.push(`style ${id} ${parts.join(",")}`);
    };
    for (const r of doc.roots) { const n = doc.nodes.get(r)!; if (flowNodes.has(n)) emit(n, "  "); }
    const allEdges = doc.edges.filter((e) => !e.seq);
    const inside = (id: string) => flowNodes.has(doc.nodes.get(id)!);
    const edges = allEdges.filter((e) => inside(e.from) && inside(e.to));
    const cut = allEdges.length - edges.length;
    if (cut) omitted.push(`${cut} edge${cut > 1 ? "s" : ""} crossing the cut`);
    const links: string[] = [];
    edges.forEach((e, i) => {
      const lbl = e.label ? `|${q(e.label)}|` : "";
      out.push(`  ${mid(e.from)} ${arrow(doc, e, false, warn)}${lbl} ${mid(e.to)}`);
      const s = resolveStyle(doc, "edge", e.classes, e.props, e.op);
      if (s.stroke !== INK) links.push(`linkStyle ${i} stroke:${s.stroke}${s.width >= 2 ? `,stroke-width:${Math.round(s.width)}px` : ""}`);
    });
    // invisible links keep rows (flow right) or columns (flow down) of siblings; they come after
    // the real edges so the real edges' linkStyle indices stay right
    if (opts.layout) for (const [a, b] of structureLinks(doc, opts.layout, flowNodes, edges)) out.push(`  ${mid(a)} ~~~ ${mid(b)}`);
    for (const l of [...styles, ...links]) out.push("  " + l);
    if (all.some((n) => n.place)) warn("positions (Mermaid lays the diagram out itself)");
    if (edges.some((e) => e.fromSide || e.toSide || e.via || e.props.route)) warn("edge sides, routes and via points");
    if (edges.some((e) => e.fromField || e.toField)) warn("table field ports become table edges");
    if (all.some((n) => n.shape === "legend")) warn("legends");
    if (doc.header.font !== "hand" || all.some((n) => n.props.font)) warn("fonts");
    diagrams.push(out.join("\n"));
  }

  // ---- one sequenceDiagram per sequence block ---------------------------------------------
  for (const b of all.filter((n) => n.shape === "sequence" && (!opts.only || n === onlySeq))) {
    const out = ["sequenceDiagram"];
    if (b.label) out.push(`  title ${escText(b.label)}`);
    if (b.autonumber) out.push("  autonumber");
    for (const c of b.children) {
      const n = doc.nodes.get(c)!;
      if (n.over) continue;
      out.push(`  ${n.shape === "actor" ? "actor" : "participant"} ${mid(n.id)} as ${escText(labelOf(n))}`);
    }
    // messages and notes in source order
    const rows = [
      ...doc.edges.filter((x) => x.seq === b.id).map((e) => ({ line: e.line, text: `  ${mid(e.from)}${arrow(doc, e, true, warn)}${mid(e.to)}: ${escText(e.label ?? "").replace(/;/g, "#59;")}` })),
      ...b.children.map((c) => doc.nodes.get(c)!).filter((n) => n.over).map((n) => ({ line: n.line, text: `  Note over ${n.over!.map(mid).join(",")}: ${escText(n.label ?? "").replace(/;/g, "#59;")}` })),
    ].sort((x, y) => x.line - y.line);
    for (const r of rows) out.push(r.text);
    if (doc.edges.some((e) => e.seq === b.id && e.classes.length) || b.children.some((c) => doc.nodes.get(c)!.classes.length)) warn("colours inside sequence diagrams");
    diagrams.push(out.join("\n"));
  }
  if (doc.steps.length) warn("animation steps and captions");
  return { diagrams, warnings, omitted };
}

/** Invisible-link pairs that keep the layout's grid of unconnected siblings in Mermaid.
 *  Mermaid ranks along the flow direction, so for `flow right` (LR) each row of siblings is chained
 *  left to right, and for `flow down` (TB) each column is chained top to bottom. Same-rank
 *  siblings then sit side by side. Rows are ordered top to bottom and columns left to right; in a
 *  row or column, nodes are ordered along it. A pair gets a link only if no real edge joins it and
 *  the second does not already reach the first, so no link fights an edge or makes a cycle. */
export function structureLinks(doc: Doc, lay: Layout, flowNodes: Set<NodeDecl>, edges: EdgeDecl[]): [string, string][] {
  const LR = doc.header.flow !== "down";
  const out: [string, string][] = [];
  const containers: (string | undefined)[] = [undefined, ...[...flowNodes].filter((n) => n.shape === "zone").map((n) => n.id)];
  for (const cont of containers) {
    const kids = (cont === undefined ? doc.roots : doc.nodes.get(cont)!.children).map((id) => doc.nodes.get(id)!).filter((n) => flowNodes.has(n));
    if (kids.length < 2) continue;
    // project every edge onto this container's children
    const top = (id: string): string | undefined => { let n = doc.nodes.get(id); while (n && n.parent !== cont) n = n.parent ? doc.nodes.get(n.parent) : undefined; return n && kids.includes(n) ? n.id : undefined; };
    const succ = new Map<string, Set<string>>(kids.map((k) => [k.id, new Set()]));
    for (const e of edges) { const a = top(e.from), b = top(e.to); if (a && b && a !== b) succ.get(a)!.add(b); }
    const reaches = (from: string, to: string) => {
      const seen = new Set<string>(), stack = [from];
      while (stack.length) { const v = stack.pop()!; if (v === to) return true; if (seen.has(v)) continue; seen.add(v); for (const w of succ.get(v) ?? []) stack.push(w); }
      return false;
    };
    // group siblings into rows (LR) or columns (TB) by their centres
    const box = (n: NodeDecl) => lay.nodes.get(n.id)!.box;
    const cross = (n: NodeDecl) => (LR ? box(n).y + box(n).h / 2 : box(n).x + box(n).w / 2);
    const along = (n: NodeDecl) => (LR ? box(n).x : box(n).y);
    const extent = (n: NodeDecl) => (LR ? box(n).h : box(n).w);
    const sorted = [...kids].sort((a, b) => cross(a) - cross(b) || along(a) - along(b));
    const lines: NodeDecl[][] = [];
    for (const n of sorted) {
      const line = lines[lines.length - 1];
      if (line && Math.abs(cross(line[0]) - cross(n)) <= Math.min(extent(line[0]), extent(n)) / 2) line.push(n);
      else lines.push([n]);
    }
    for (const line of lines) {
      line.sort((a, b) => along(a) - along(b));
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1].id, b = line[i].id;
        if (succ.get(a)!.has(b) || succ.get(b)!.has(a) || reaches(b, a)) continue;
        out.push([a, b]);
        succ.get(a)!.add(b); // later links must respect this one too
      }
    }
  }
  return out;
}

/** Markdown with one ```mermaid fence per diagram, and (unless `credit: false`) a line under it
 *  that links to the Scrawl source repo. */
export function toMermaidMarkdown(doc: Doc, opts: { credit?: boolean } & MermaidOptions = {}): { markdown: string; warnings: string[]; omitted: string[] } {
  const { diagrams, warnings, omitted } = toMermaid(doc, opts);
  const head = doc.header.title ? `**${doc.header.title}**\n\n` : "";
  const foot = opts.credit === false ? "" : `\n<sub>${CREDIT_MARKDOWN}</sub>\n`;
  return { markdown: head + diagrams.map((d) => "```mermaid\n" + d + "\n```\n").join("\n") + foot, warnings, omitted };
}

/** Raw Mermaid text for a single diagram; the credit is a Mermaid comment (it cannot render a link). */
export function withCreditComment(diagram: string, credit = true): string {
  return credit ? `${diagram}\n%% ${CREDIT_TEXT}: ${SCRAWL_URL}` : diagram;
}
