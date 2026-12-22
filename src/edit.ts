// Source-to-source edits that keep diffs small: canonical formatting, moving one node
// (what a GUI drag calls), and renaming an id everywhere.
import { CONTAINERS, ID_RE, OPS, SHAPES, parse, tokenize, type Token } from "./parse.ts";
import type { Diag } from "./types.ts";

const OP_SPLIT = /(<-->|<->|-->|==>|\.\.>|->|--|\.\.)/;
const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
const emit = (t: Token) => (t.key !== undefined ? `${t.key}=${quote(t.v)}` : t.quoted ? quote(t.v) : t.v);
const BLOCK_HEADS = new Set([...CONTAINERS, "table", "queue", "place", "step"]);
const fmtNum = (n: number) => String(+n.toFixed(2));

/** Canonical layout of the source: 2-space nesting, single spaces, spaced arrows, one blank line max. */
export function format(src: string): string {
  const diags: Diag[] = [];
  const out: string[] = [];
  const stack: { indent: number; kind: string }[] = [];
  let blank = 0;
  for (const [i, raw] of src.split(/\r?\n/).entries()) {
    const ln = tokenize(raw, i + 1, diags);
    if (!ln.toks.length) {
      if (ln.comment) {
        while (stack.length && ln.indent <= stack[stack.length - 1].indent) stack.pop();
        out.push("  ".repeat(stack.length) + ln.comment.trimEnd()); blank = 0;
      } else if (out.length && blank++ === 0) out.push("");
      continue;
    }
    blank = 0;
    while (stack.length && ln.indent <= stack[stack.length - 1].indent) stack.pop();
    const ctx = stack[stack.length - 1]?.kind;
    const head = ln.toks[0].v;
    let toks = ln.toks.map(emit);
    const isNode = ctx !== "table" && ctx !== "queue" && SHAPES.has(head) && ln.toks[1] && !ln.toks[1].quoted;
    if (!isNode && ctx !== "step" && ctx !== "place" && !["title", "desc", "style", "look", "flow", "font", "grid", "seed", "gap", "place", "step"].includes(head)) {
      toks = ln.toks.flatMap((t) => (t.quoted || t.key !== undefined || t.v.includes("=") || t.v.startsWith(".") ? [emit(t)] : t.v.split(OP_SPLIT).filter(Boolean)));
    }
    let line = "  ".repeat(stack.length) + toks.join(" ");
    if (ln.comment) line += "  " + ln.comment.trimEnd();
    out.push(line);
    // field and slot lines inside a table or queue never open a block, whatever they are named
    if (ctx !== "table" && ctx !== "queue" && BLOCK_HEADS.has(head) && (head === "place" || head === "step" || isNode))
      stack.push({ indent: ln.indent, kind: head === "place" || head === "step" || head === "table" || head === "queue" ? head : "container" });
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out.join("\n") + "\n";
}

function tokEnd(raw: string, t: Token): number {
  if (!t.quoted) return t.col + t.v.length;
  // scan the quoted string to its closing quote
  let k = raw.indexOf('"', t.col) + 1;
  while (k < raw.length && raw[k] !== '"') k += raw[k] === "\\" ? 2 : 1;
  return k + 1;
}

/** Set a node's position (grid units, in its parent's frame). Edits one line. */
export function setPlacement(src: string, id: string, x: number, y: number): string {
  const doc = parse(src);
  const node = doc.nodes.get(id);
  if (!node) throw new Error(`no node "${id}"`);
  if (node.parent && doc.nodes.get(node.parent)!.shape === "sequence") throw new Error(`"${id}" is a sequence participant; sequences place participants themselves`);
  const lines = src.split("\n");
  const diags: Diag[] = [];
  const at = `at ${fmtNum(x)},${fmtNum(y)}`;
  let placeStart = -1, placeIndent = 0;
  // 1. an entry in the place block
  for (let i = 0; i < lines.length; i++) {
    const ln = tokenize(lines[i], i + 1, diags);
    if (!ln.toks.length) continue;
    if (ln.toks[0].v === "place" && ln.toks.length === 1) { placeStart = i; placeIndent = ln.indent; break; }
  }
  const replacePlacement = (i: number, skipFirst: number): boolean => {
    const raw = lines[i];
    const ln = tokenize(raw, i + 1, diags);
    for (let k = skipFirst; k < ln.toks.length; k++) {
      const t = ln.toks[k];
      if (t.quoted || t.key !== undefined) continue;
      let span = 0;
      if (t.v === "at") span = 2;
      else if (["right-of", "left-of", "below", "above"].includes(t.v)) span = ln.toks[k + 2] && /^-?\d+(\.\d+)?$/.test(ln.toks[k + 2].v) ? 3 : 2;
      if (!span) continue;
      const last = ln.toks[Math.min(k + span - 1, ln.toks.length - 1)];
      lines[i] = raw.slice(0, t.col) + at + raw.slice(tokEnd(raw, last));
      return true;
    }
    return false;
  };
  if (placeStart >= 0) {
    for (let i = placeStart + 1; i < lines.length; i++) {
      const ln = tokenize(lines[i], i + 1, diags);
      if (!ln.toks.length) continue;
      if (ln.indent <= placeIndent) break;
      if (ln.toks[0].v === id) { if (!replacePlacement(i, 1)) lines[i] = lines[i].replace(id, `${id} ${at}`); return lines.join("\n"); }
    }
  }
  // 2. inline placement on the node's own line
  for (let i = 0; i < lines.length; i++) {
    const ln = tokenize(lines[i], i + 1, diags);
    if (ln.toks.length > 1 && SHAPES.has(ln.toks[0].v) && ln.toks[1].v === id && !ln.toks[1].quoted) {
      if (replacePlacement(i, 2)) return lines.join("\n");
      break;
    }
  }
  // 3. a new entry in the place block, kept in id order
  if (placeStart < 0) {
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    lines.push("", "place", `  ${id} ${at}`, "");
    return lines.join("\n");
  }
  let insert = placeStart + 1;
  for (let i = placeStart + 1; i < lines.length; i++) {
    const ln = tokenize(lines[i], i + 1, diags);
    if (!ln.toks.length) continue;
    if (ln.indent <= placeIndent) break;
    if (ln.toks[0].v < id) insert = i + 1;
  }
  lines.splice(insert, 0, `${" ".repeat(placeIndent + 2)}${id} ${at}`);
  return lines.join("\n");
}

/** Rename an id in declarations, edges, placements and animation steps. Strings and comments are untouched. */
export function rename(src: string, from: string, to: string): string {
  if (!ID_RE.test(to)) throw new Error(`bad id "${to}"`);
  const doc = parse(src);
  if (!doc.nodes.has(from)) throw new Error(`no node "${from}"`);
  if (doc.nodes.has(to) || doc.edges.some((e) => e.id === to)) throw new Error(`"${to}" already exists`);
  // table field lines hold field names, never node ids: leave them alone
  const fieldLines = new Set([...doc.nodes.values()].flatMap((n) => (n.fields ?? []).map((f) => f.line)));
  const re = new RegExp(`(?<![\\w.=]|\\w-)${from.replace(/[-]/g, "\\-")}(?![\\w]|-[\\w])`, "g");
  return src.split("\n").map((line, ix) => {
    if (fieldLines.has(ix + 1)) return line;
    let out = "", i = 0;
    while (i < line.length) {
      if (line[i] === '"') { let k = i + 1; while (k < line.length && line[k] !== '"') k += line[k] === "\\" ? 2 : 1; out += line.slice(i, k + 1); i = k + 1; continue; }
      if (line[i] === "#" && (i === 0 || /\s/.test(line[i - 1]))) { out += line.slice(i); break; }
      let k = i;
      while (k < line.length && line[k] !== '"' && !(line[k] === "#" && /\s/.test(line[k - 1] ?? " "))) k++;
      out += line.slice(i, k).replace(re, to); i = k;
    }
    return out;
  }).join("\n");
}

export { OPS };
