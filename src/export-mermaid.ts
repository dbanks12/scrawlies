// Scrawl -> Mermaid, for places that render Mermaid natively (GitHub, GitLab, Notion, Obsidian).
// Mermaid lays diagrams out itself, so this exports meaning, not geometry: nodes, zones,
// relations, labels and colours of the final view. Each lossy mapping is reported as a warning.
// Ordinary diagrams become one `flowchart`; each `sequence` block becomes a `sequenceDiagram`.
import type { Doc, NodeDecl } from "./types.ts";
import { resolveStyle, INK } from "./style.ts";

const RESERVED = /^(end|graph|subgraph|style|class|classDef|click|call|default|href|linkStyle|direction|flowchart|interpolate|participant|actor|note|loop|alt|opt|par|rect|title)$/i;
const mid = (id: string) => { const s = id.replace(/[^A-Za-z0-9_]/g, "_"); return RESERVED.test(s) ? `n_${s}` : s; };
const escText = (s: string) => s.replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;").replace(/\n/g, "<br/>");
const q = (s: string) => `"${escText(s)}"`;
const labelOf = (n: NodeDecl) => (n.label ?? (n.shape === "text" ? "" : n.id)) + (n.props.sub ? "\n" + n.props.sub : "");

// classic bracket syntax: works on Mermaid >= 8, unlike `id@{ shape: ... }` (>= 11.3)
const SHAPE: Record<string, [string, string]> = {
  box: ["[", "]"], round: ["(", ")"], pill: ["([", "])"], ellipse: ["([", "])"], circle: ["((", "))"],
  diamond: ["{", "}"], cylinder: ["[(", ")]"], note: ["[", "]"], text: ["[", "]"], actor: ["([", "])"], image: ["[", "]"],
};
const LOSSY_SHAPE: Record<string, string> = { ellipse: "ellipses become stadiums", actor: "actors become stadiums", note: "notes become rectangles", text: "free text becomes a rectangle", image: "images become labelled boxes" };
const ARROW: Record<string, string> = { "->": "-->", "-->": "-.->", "..>": "-.->", "==>": "==>", "<->": "<-->", "<-->": "<-.->", "--": "---", "..": "-.-" };
const SEQ: Record<string, string> = { "->": "->>", "-->": "-->>", "..>": "-->>", "==>": "->>", "<->": "<<->>", "<-->": "<<-->>", "--": "-)", "..": "--)" };

export interface MermaidExport { diagrams: string[]; warnings: string[] }

export const SCRAWL_URL = "https://github.com/dbanks12/scrawl";
export const CREDIT_TEXT = "A more expressive version of this diagram was authored using dbanks12/scrawl";
export const CREDIT_MARKDOWN = `A more expressive version of this diagram was authored using [dbanks12/scrawl](${SCRAWL_URL}).`;

export function toMermaid(doc: Doc): MermaidExport {
  const warnings: string[] = [];
  const warn = (w: string) => { if (!warnings.includes(w)) warnings.push(w); };
  const diagrams: string[] = [];
  const inSeq = (n: NodeDecl) => { for (let p = n.parent; p; p = doc.nodes.get(p)?.parent) if (doc.nodes.get(p)?.shape === "sequence") return true; return false; };
  const all = [...doc.nodes.values()];

  // ---- flowchart: everything outside sequence blocks -----------------------------------
  const flowNodes = new Set(all.filter((n) => n.shape !== "sequence" && n.shape !== "legend" && !inSeq(n)));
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
    const edges = doc.edges.filter((e) => !e.seq);
    const links: string[] = [];
    edges.forEach((e, i) => {
      const lbl = e.label ? `|${q(e.label)}|` : "";
      out.push(`  ${mid(e.from)} ${ARROW[e.op] ?? "-->"}${lbl} ${mid(e.to)}`);
      const s = resolveStyle(doc, "edge", e.classes, e.props, e.op);
      if (s.stroke !== INK) links.push(`linkStyle ${i} stroke:${s.stroke}${s.width >= 2 ? `,stroke-width:${Math.round(s.width)}px` : ""}`);
      if (e.op === "-->" || e.op === "<-->") warn("dashed and dotted edges both become dotted");
    });
    for (const l of [...styles, ...links]) out.push("  " + l);
    if (all.some((n) => n.place)) warn("positions (Mermaid lays the diagram out itself)");
    if (edges.some((e) => e.fromSide || e.toSide || e.via || e.props.route)) warn("edge sides, routes and via points");
    if (all.some((n) => n.shape === "legend")) warn("legends");
    if (doc.header.font !== "hand" || all.some((n) => n.props.font)) warn("fonts");
    diagrams.push(out.join("\n"));
  }

  // ---- one sequenceDiagram per sequence block ---------------------------------------------
  for (const b of all.filter((n) => n.shape === "sequence")) {
    const out = ["sequenceDiagram"];
    if (b.label) out.push(`  title ${escText(b.label)}`);
    for (const c of b.children) {
      const n = doc.nodes.get(c)!;
      if (n.over) continue;
      out.push(`  ${n.shape === "actor" ? "actor" : "participant"} ${mid(n.id)} as ${escText(labelOf(n))}`);
    }
    // messages and notes in source order
    const rows = [
      ...doc.edges.filter((x) => x.seq === b.id).map((e) => ({ line: e.line, text: `  ${mid(e.from)}${SEQ[e.op] ?? "->>"}${mid(e.to)}: ${escText(e.label ?? "").replace(/;/g, "#59;")}` })),
      ...b.children.map((c) => doc.nodes.get(c)!).filter((n) => n.over).map((n) => ({ line: n.line, text: `  Note over ${n.over!.map(mid).join(",")}: ${escText(n.label ?? "").replace(/;/g, "#59;")}` })),
    ].sort((x, y) => x.line - y.line);
    for (const r of rows) out.push(r.text);
    if (doc.edges.some((e) => e.seq === b.id && e.classes.length) || b.children.some((c) => doc.nodes.get(c)!.classes.length)) warn("colours inside sequence diagrams");
    diagrams.push(out.join("\n"));
  }
  if (doc.steps.length) warn("animation steps and captions");
  return { diagrams, warnings };
}

/** Markdown with one ```mermaid fence per diagram, and (unless `credit: false`) a line under it
 *  that links to the Scrawl source repo. */
export function toMermaidMarkdown(doc: Doc, opts: { credit?: boolean } = {}): { markdown: string; warnings: string[] } {
  const { diagrams, warnings } = toMermaid(doc);
  const head = doc.header.title ? `**${doc.header.title}**\n\n` : "";
  const foot = opts.credit === false ? "" : `\n<sub>${CREDIT_MARKDOWN}</sub>\n`;
  return { markdown: head + diagrams.map((d) => "```mermaid\n" + d + "\n```\n").join("\n") + foot, warnings };
}

/** Raw Mermaid text for a single diagram; the credit is a Mermaid comment (it cannot render a link). */
export function withCreditComment(diagram: string, credit = true): string {
  return credit ? `${diagram}\n%% ${CREDIT_TEXT}: ${SCRAWL_URL}` : diagram;
}
