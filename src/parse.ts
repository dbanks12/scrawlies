// Line-oriented parser. One statement per line; indentation nests zones, sequences,
// legends, place blocks and animation steps.
import type { Action, Diag, Doc, EdgeDecl, FieldDecl, Header, LegendItem, NodeDecl, Placement, Props, RelDir, Side } from "./types.ts";

export const SHAPES = new Set(["box", "round", "pill", "ellipse", "circle", "diamond", "cylinder", "note", "text", "actor", "image", "table", "queue", "zone", "sequence", "legend"]);
export const CONTAINERS = new Set(["zone", "sequence", "legend"]);
export const OPS = ["<-->", "<->", "-->", "==>", "..>", "->", "--", ".."];
const OP_RE = /(<-->|<->|-->|==>|\.\.>|->|--|\.\.)/;
export const SIDES: Record<string, Side> = { top: "top", bottom: "bottom", left: "left", right: "right", n: "top", s: "bottom", w: "left", e: "right" };
const RELS = new Set(["right-of", "left-of", "below", "above"]);
export const ID_RE = /^[A-Za-z_][A-Za-z0-9_]*(-[A-Za-z0-9_]+)*$/;

export interface Token { v: string; quoted: boolean; key?: string; col: number }
export interface Line { no: number; indent: number; toks: Token[]; comment?: string; raw: string }

/** Split one source line into tokens. Strings keep escapes; `key="x y"` becomes one token. */
export function tokenize(raw: string, no: number, diags: Diag[]): Line {
  let indent = 0;
  while (indent < raw.length && (raw[indent] === " " || raw[indent] === "\t")) indent += raw[indent] === "\t" ? 2 : 1;
  const toks: Token[] = [];
  let i = raw.search(/\S|$/), comment: string | undefined;
  while (i < raw.length) {
    const c = raw[i];
    if (c === " " || c === "\t") { i++; continue; }
    if (c === "#") { comment = raw.slice(i); break; }
    const col = i;
    let key: string | undefined;
    let j = i;
    if (c !== '"') {
      while (j < raw.length && !/\s/.test(raw[j]) && raw[j] !== '"') j++;
      const word = raw.slice(i, j);
      if (raw[j] === '"' && word.endsWith("=")) { key = word.slice(0, -1); i = j; }
      else { toks.push({ v: word, quoted: false, col }); i = j; continue; }
    }
    // quoted string at raw[i]
    let s = "", k = i + 1, closed = false;
    while (k < raw.length) {
      const ch = raw[k];
      if (ch === "\\" && k + 1 < raw.length) { const n = raw[k + 1]; s += n === "n" ? "\n" : n; k += 2; continue; }
      if (ch === '"') { closed = true; k++; break; }
      s += ch; k++;
    }
    if (!closed) diags.push({ severity: "error", code: "syntax", line: no, message: "unterminated string" });
    toks.push(key !== undefined ? { v: s, quoted: true, key, col } : { v: s, quoted: true, col });
    i = k;
  }
  return { no, indent, toks, comment, raw };
}

/** Split arrow operators out of unquoted tokens ("a->b" -> "a", "->", "b"). */
function splitOps(toks: Token[]): Token[] {
  const out: Token[] = [];
  for (const t of toks) {
    if (t.quoted || t.key !== undefined || t.v.includes("=") || t.v.startsWith(".")) { out.push(t); continue; }
    const parts = t.v.split(OP_RE).filter((p) => p !== "");
    for (const p of parts) out.push({ v: p, quoted: false, col: t.col });
  }
  return out;
}

/** Canonical key of an edge reference such as "a->b", "a --> b#2" or a named edge. */
export function edgeRefKey(ref: string): string {
  const m = ref.replace(/\s+/g, "").split(OP_RE);
  if (m.length === 3) return `${m[0]}->${m[2]}`;
  return ref;
}

function num(s: string): number | undefined { const n = Number(s); return s !== "" && Number.isFinite(n) ? n : undefined; }

function parsePair(s: string, sep: string): [number, number] | undefined {
  const p = s.split(sep);
  if (p.length !== 2) return undefined;
  const a = num(p[0]), b = num(p[1]);
  return a === undefined || b === undefined ? undefined : [a, b];
}

interface Items { classes: string[]; props: Props; place?: Placement; size?: { w: number; h: number }; via?: { x: number; y: number }[]; label?: string; rest: string[] }

/** Parse trailing items shared by nodes and edges: "label", .class, key=value, at, size, rel, via. */
function parseItems(toks: Token[], line: number, diags: Diag[]): Items {
  const it: Items = { classes: [], props: {}, rest: [] };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.key !== undefined) { it.props[t.key] = t.v; continue; }
    if (t.quoted) { if (it.label === undefined) it.label = t.v; else it.rest.push(t.v); continue; }
    const v = t.v;
    if (v.startsWith(".") && v.length > 1) { it.classes.push(v.slice(1)); continue; }
    const eq = v.indexOf("=");
    if (eq > 0) { it.props[v.slice(0, eq)] = v.slice(eq + 1); continue; }
    if (v === "at") {
      const p = toks[i + 1] && parsePair(toks[i + 1].v, ",");
      if (!p) diags.push({ severity: "error", code: "syntax", line, message: "expected `at X,Y`" });
      else it.place = { kind: "at", x: p[0], y: p[1] };
      i++; continue;
    }
    if (v === "size") {
      const p = toks[i + 1] && parsePair(toks[i + 1].v, "x");
      if (!p) diags.push({ severity: "error", code: "syntax", line, message: "expected `size WxH`" });
      else it.size = { w: p[0], h: p[1] };
      i++; continue;
    }
    if (RELS.has(v)) {
      const ref = toks[i + 1]?.v;
      if (!ref) { diags.push({ severity: "error", code: "syntax", line, message: `expected an id after ${v}` }); continue; }
      const g = toks[i + 2] ? num(toks[i + 2].v) : undefined;
      it.place = { kind: "rel", dir: v as RelDir, ref, gap: g };
      i += g === undefined ? 1 : 2; continue;
    }
    if (v === "via") {
      it.via = [];
      while (toks[i + 1] && parsePair(toks[i + 1].v, ",")) { const p = parsePair(toks[++i].v, ",")!; it.via.push({ x: p[0], y: p[1] }); }
      if (!it.via.length) diags.push({ severity: "error", code: "syntax", line, message: "expected `via X,Y [X,Y ...]`" });
      continue;
    }
    it.rest.push(v);
  }
  return it;
}

function endpoint(s: string): { id: string; side?: Side; field?: string; bad?: string } {
  // node, node.side, node.field (tables), or node.field.side; fields are checked after parsing
  const parts = s.split(".");
  if (parts.length === 1) return { id: s };
  if (parts.length === 2) { const side = SIDES[parts[1]]; return side ? { id: parts[0], side } : { id: parts[0], field: parts[1] }; }
  if (parts.length === 3) {
    const side = SIDES[parts[2]];
    if (side) return { id: parts[0], field: parts[1], side };
    return { id: parts[0], bad: `unknown side "${parts[2]}" (use top, bottom, left, right)` };
  }
  return { id: s, bad: `cannot read endpoint "${s}" (use node, node.side, table.field or table.field.side)` };
}

function parseDuration(s: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)(ms|s)?$/.exec(s);
  if (!m) return undefined;
  return m[2] === "ms" ? Number(m[1]) / 1000 : Number(m[1]);
}

type Ctx = { indent: number; kind: "root" | "zone" | "sequence" | "legend" | "table" | "queue" | "place" | "step"; id?: string };
export const FIELD_TAGS = new Set(["pk", "fk", "unique"]);
export const MAX_SLOTS = 12;

export function parse(src: string): Doc {
  const diags: Diag[] = [];
  const header: Header = { look: "hand", flow: "right", grid: 20, seed: 1, font: "hand", gap: 4, reveal: "hide", routing: "direct" };
  const doc: Doc = { header, styles: {}, nodes: new Map(), roots: [], edges: [], steps: [], diags };
  const edgeCount = new Map<string, number>();
  const placeBlock = new Map<string, { place: Placement; line: number; size?: { w: number; h: number } }>();
  const stack: Ctx[] = [{ indent: -1, kind: "root" }];
  const pendingNotes: NodeDecl[] = []; // sequence notes without an ID get one after parsing
  const rawLines = src.split(/\r?\n/);

  rawLines.forEach((raw, idx) => {
    const ln = tokenize(raw, idx + 1, diags);
    if (!ln.toks.length) return;
    while (stack.length > 1 && ln.indent <= stack[stack.length - 1].indent) stack.pop();
    const ctx = stack[stack.length - 1];
    const toks = ln.toks, head = toks[0].v, line = ln.no;
    const err = (code: string, message: string, ids?: string[]) => diags.push({ severity: "error", code, line, message, ids });

    // ---- place block: "<id> at X,Y" / "<id> right-of other 2" -------------------
    if (ctx.kind === "place") {
      const it = parseItems(toks.slice(1), line, diags);
      if (!it.place && !it.size) { err("syntax", "place lines look like `id at X,Y` or `id below other`"); return; }
      if (placeBlock.has(head)) err("duplicate-place", `"${head}" is placed twice in the place block`, [head]);
      placeBlock.set(head, { place: it.place!, line, size: it.size });
      return;
    }

    // ---- animation step body -----------------------------------------------------
    if (ctx.kind === "step") {
      const step = doc.steps[doc.steps.length - 1];
      if (head === "say") {
        if (!toks[1]?.quoted) { err("syntax", 'expected `say "text"`'); return; }
        step.actions.push({ verb: "say", text: toks[1].v, line }); return;
      }
      if (["show", "hide", "focus", "flash", "set", "token"].includes(head)) {
        // words are element refs (an arrow inside a word is an edge ref, never a prop); key=value are props
        const words: string[] = [], classes: string[] = [], props: Props = {};
        for (const t of toks.slice(1)) {
          if (t.key !== undefined) props[t.key] = t.v;
          else if (t.quoted) err("syntax", `unexpected string in ${head}`);
          else if (t.v.startsWith(".") && t.v.length > 1) classes.push(t.v.slice(1));
          else if (!OP_RE.test(t.v) && t.v.includes("=")) { const e = t.v.indexOf("="); props[t.v.slice(0, e)] = t.v.slice(e + 1); }
          else words.push(t.v);
        }
        const refs = joinRefs(words);
        if (!refs.length) err("syntax", head === "token" ? "expected edge ids after token, e.g. `token a->b b->c`" : `expected ids after ${head}`);
        if (head === "set" && !classes.length && !Object.keys(props).length) err("syntax", "set needs a .class or a paint prop, e.g. `set a stroke=red`");
        if (head === "set") for (const k of Object.keys(props)) if (!PAINT_PROPS.has(k)) err("syntax", `set can change only ${[...PAINT_PROPS].join(", ")}; "${k}" would change the layout`);
        if (head === "token") step.actions.push({ verb: "token", edges: refs, classes, props, line });
        else step.actions.push({ verb: head as "show", ids: refs, classes, props, line });
        return;
      }
      err("syntax", `unknown step action "${head}" (use show, hide, focus, flash, set, token, say)`); return;
    }

    // ---- table fields: `name [pk] [fk] [unique] [key=COLOUR|key=open] ["note"]`, or `more N` ----
    if (ctx.kind === "table") {
      const t = doc.nodes.get(ctx.id!)!;
      if (head === "more") {
        const k = num(toks[1]?.v ?? "");
        const label = toks[2];
        if (k === undefined || k < 1 || !Number.isInteger(k) || toks.length > 3 || (label && (!label.quoted || label.key !== undefined))) { err("syntax", 'write `more N` or `more N "label"` with a whole number N >= 1'); return; }
        if (t.more !== undefined) err("syntax", `table "${t.id}" already has a more row`);
        t.more = k;
        if (label) t.moreLabel = label.v;
        return;
      }
      if (toks[0].quoted || !ID_RE.test(head)) { err("syntax", 'table fields look like `name [pk] [fk] [unique] [key=blue|key=open] ["note"]`'); return; }
      if (t.fields!.some((f) => f.name === head)) { err("duplicate-field", `table "${t.id}" already has a field "${head}"`, [t.id]); return; }
      const f: FieldDecl = { name: head, tags: [], line };
      for (const tk of toks.slice(1)) {
        if (tk.key === undefined && tk.quoted) { if (f.note === undefined) f.note = tk.v; else err("syntax", "a field takes one note"); continue; }
        const eq = tk.key !== undefined ? -1 : tk.v.indexOf("=");
        const key = tk.key ?? (eq > 0 ? tk.v.slice(0, eq) : undefined), val = tk.key !== undefined ? tk.v : tk.v.slice(eq + 1);
        if (key === "key") { f.key = val; continue; }
        if (key !== undefined) { err("syntax", `unknown field option "${key}" (fields take key=COLOUR or key=open)`); continue; }
        if (FIELD_TAGS.has(tk.v)) { if (!f.tags.includes(tk.v)) f.tags.push(tk.v); continue; }
        err("syntax", `unexpected "${tk.v}" in a field (use pk, fk, unique, key=..., or a "note")`);
      }
      if (t.more !== undefined) err("syntax", "put `more N` after the last field");
      t.fields!.push(f); return;
    }

    // ---- queue slots: `slot ["label"]` or `more` -------------------------------------
    if (ctx.kind === "queue") {
      const q = doc.nodes.get(ctx.id!)!;
      if (head === "slot" && toks.length <= 2 && (toks.length === 1 || toks[1].quoted && toks[1].key === undefined)) { q.slots!.push({ label: toks[1]?.v, line }); }
      else if (head === "more" && toks.length === 1) q.slots!.push({ more: true, line });
      else { err("syntax", 'queue lines look like `slot "label"`, `slot` or `more`'); return; }
      if (q.slots!.length > MAX_SLOTS) err("syntax", `a queue shows at most ${MAX_SLOTS} slots (the "more" slot counts)`);
      if (q.props.slots !== undefined) err("syntax", `queue "${q.id}" sets slots= and also lists slot lines; use one`);
      return;
    }

    // ---- legend entries ----------------------------------------------------------
    if (ctx.kind === "legend") {
      const legend = doc.nodes.get(ctx.id!)!;
      const sp = splitOps(toks);
      const isEdge = OPS.includes(sp[0].v);
      if (!isEdge && sp[0].v !== "swatch") { err("syntax", 'legend entries look like `-> "label" .class` or `swatch "label" .class`'); return; }
      const it = parseItems(sp.slice(1), line, diags);
      const item: LegendItem = { kind: isEdge ? "edge" : "swatch", op: isEdge ? sp[0].v : "", label: it.label ?? "", classes: it.classes, props: it.props };
      legend.items!.push(item); return;
    }

    // ---- header ------------------------------------------------------------------
    const sp0 = splitOps(toks);
    const edgeLike = sp0.length > 2 && (OPS.includes(sp0[1].v) || (sp0[0].v.endsWith(":") && OPS.includes(sp0[2]?.v)));
    if (ctx.kind === "root" && !edgeLike) {
      switch (head) {
        case "title": case "desc":
          if (!toks[1]?.quoted) err("syntax", `expected ${head} "text"`); else header[head] = toks[1].v;
          return;
        case "look": if (toks[1]?.v === "hand" || toks[1]?.v === "clean") header.look = toks[1].v; else err("syntax", "look is hand or clean"); return;
        case "routing": if (toks[1]?.v === "direct" || toks[1]?.v === "avoid") header.routing = toks[1].v; else err("syntax", "routing is direct or avoid"); return;
        case "reveal": if (toks[1]?.v === "hide" || toks[1]?.v === "ghost") header.reveal = toks[1].v; else err("syntax", "reveal is hide or ghost"); return;
        case "flow": if (toks[1]?.v === "right" || toks[1]?.v === "down") header.flow = toks[1].v; else err("syntax", "flow is right or down"); return;
        case "font": if (["hand", "sans", "mono"].includes(toks[1]?.v)) header.font = toks[1].v as Header["font"]; else err("syntax", "font is hand, sans or mono"); return;
        case "grid": case "seed": case "gap": {
          const n = num(toks[1]?.v ?? "");
          if (n === undefined || n <= 0) err("syntax", `${head} needs a positive number`); else header[head] = n;
          return;
        }
        case "style": {
          const name = toks[1]?.v?.replace(/^\./, "").replace(/:$/, "");
          if (!name) { err("syntax", "expected `style name key=value ...`"); return; }
          const it = parseItems(toks.slice(2), line, diags);
          doc.styles[name] = { props: it.props, classes: it.classes, line }; return;
        }
        case "place": stack.push({ indent: ln.indent, kind: "place" }); return;
        case "step": {
          const name = toks[1]?.quoted ? toks[1].v : `step ${doc.steps.length + 1}`;
          const durTok = toks.find((t, i) => i > 0 && !t.quoted);
          let dur = durTok ? parseDuration(durTok.v) : 1.6;
          if (dur === undefined) err("syntax", `bad duration "${durTok!.v}" (use 2s or 1500ms)`);
          else if (dur < 0.2) { err("syntax", `step "${name}" is ${dur}s; steps need at least 0.2s`); dur = 0.2; }
          doc.steps.push({ name, dur: dur ?? 1.6, line, actions: [] });
          stack.push({ indent: ln.indent, kind: "step" }); return;
        }
      }
    }

    // ---- sequence note: `note [ID] over a[,b] "text" [.class ...]` ----------------------
    // `note over "label"` (a quoted string next) keeps its old meaning: a node whose ID is "over".
    if (head === "note") {
      const at = toks[1]?.v === "over" && toks[2] && !toks[2].quoted ? 1 : toks[2]?.v === "over" && !toks[1].quoted && toks[3] && !toks[3].quoted ? 2 : 0;
      if (at && !["at", "size", "right-of", "left-of", "below", "above"].includes(toks[at + 1].v)) {
        if (ctx.kind !== "sequence") { err("syntax", "`note over` works only inside a sequence block; elsewhere write `note ID \"text\"`"); return; }
        const id = at === 2 ? toks[1].v : undefined;
        if (id !== undefined && !ID_RE.test(id)) { err("bad-id", `bad id "${id}": use letters, digits, _ and single hyphens`); return; }
        if (id !== undefined && doc.nodes.has(id)) { err("duplicate-id", `duplicate id "${id}" (first defined on line ${doc.nodes.get(id)!.line})`, [id]); return; }
        let k = at + 1;
        const names: string[] = [];
        while (toks[k] && !toks[k].quoted && toks[k].key === undefined && !toks[k].v.startsWith(".")) names.push(toks[k++].v);
        const over = names.join(",").split(",").map((x) => x.trim()).filter(Boolean);
        if (!over.length || over.length > 2) { err("syntax", "write `note over a \"text\"` or `note over a,b \"text\"`"); return; }
        const it = parseItems(toks.slice(k), line, diags);
        for (const r of it.rest) err("syntax", `unexpected "${r}"`);
        if (it.place || it.size) err("syntax", "a sequence note is placed by the sequence; remove at/size");
        const key = id ?? `\u0000note${line}`;
        const n: NodeDecl = { shape: "note", id: key, label: it.label ?? "", classes: it.classes, props: it.props, children: [], line, parent: ctx.id, over };
        doc.nodes.get(ctx.id!)!.children.push(key);
        doc.nodes.set(key, n);
        if (id === undefined) pendingNotes.push(n);
        return;
      }
    }

    // ---- node --------------------------------------------------------------------
    if (SHAPES.has(head) && toks[1] && !toks[1].quoted && !OPS.includes(toks[1].v) && !OP_RE.test(toks[1].v)) {
      const id = toks[1].v;
      if (!ID_RE.test(id)) { err("bad-id", `bad id "${id}": use letters, digits, _ and single hyphens`); return; }
      if (doc.nodes.has(id)) { err("duplicate-id", `duplicate id "${id}" (first defined on line ${doc.nodes.get(id)!.line})`, [id]); return; }
      if (ctx.kind === "sequence" && CONTAINERS.has(head)) { err("syntax", `a ${head} cannot sit inside a sequence`); return; }
      const it = parseItems(toks.slice(2), line, diags);
      const auto = head === "legend" && it.rest.includes("auto");
      const autonumber = head === "sequence" && it.rest.includes("autonumber");
      for (const r of it.rest) if (!(auto && r === "auto") && !(autonumber && r === "autonumber")) err("syntax", `unexpected "${r}"`);
      const n: NodeDecl = { shape: head, id, label: it.label, classes: it.classes, props: it.props, place: it.place, placeLine: it.place ? line : undefined, size: it.size, children: [], line };
      if (head === "legend") { n.items = []; if (auto) n.auto = true; }
      if (head === "table") n.fields = [];
      if (head === "queue") {
        n.slots = [];
        const k = it.props.slots;
        if (k !== undefined && !(/^\d+$/.test(k) && +k >= 1 && +k <= MAX_SLOTS)) err("syntax", `queue "${id}": slots is a whole number from 1 to ${MAX_SLOTS}`);
      }
      if (autonumber) n.autonumber = true;
      if (ctx.kind !== "root") { n.parent = ctx.id; doc.nodes.get(ctx.id!)!.children.push(id); } else doc.roots.push(id);
      doc.nodes.set(id, n);
      if (CONTAINERS.has(head) || head === "table" || head === "queue") stack.push({ indent: ln.indent, kind: head as Ctx["kind"], id });
      return;
    }

    // ---- edge --------------------------------------------------------------------
    const sp = splitOps(toks);
    let name: string | undefined, k = 0;
    if (sp[0].v.endsWith(":") && sp.length > 1) { name = sp[0].v.slice(0, -1); k = 1; }
    if (sp[k + 1] && OPS.includes(sp[k + 1].v) && sp[k + 2]) {
      const a = endpoint(sp[k].v), b = endpoint(sp[k + 2].v);
      if (a.bad) err("syntax", a.bad); if (b.bad) err("syntax", b.bad);
      const it = parseItems(sp.slice(k + 3), line, diags);
      for (const r of it.rest) err("syntax", `unexpected "${r}"`);
      if (it.place) err("syntax", "edges cannot be placed; use `via X,Y` to route them");
      let id = name ?? `${a.id}->${b.id}`;
      if (!name) { const c = (edgeCount.get(id) ?? 0) + 1; edgeCount.set(id, c); if (c > 1) id = `${id}#${c}`; }
      else if (doc.edges.some((e) => e.id === id)) err("duplicate-id", `duplicate edge name "${id}"`, [id]);
      const e: EdgeDecl = { id, from: a.id, to: b.id, fromSide: a.side, toSide: b.side, fromField: a.field, toField: b.field, op: sp[k + 1].v, label: it.label, classes: it.classes, props: it.props, via: it.via, line };
      if (!a.field) delete e.fromField;
      if (!b.field) delete e.toField;
      if (ctx.kind === "sequence") e.seq = ctx.id;
      doc.edges.push(e);
      return;
    }

    if (SHAPES.has(head)) err("syntax", `expected \`${head} <id> "label"\``);
    else err("syntax", `cannot read this line (unknown statement "${head}")`);
  });

  // number the messages of `autonumber` sequences in source order (notes are not counted)
  for (const n of doc.nodes.values()) if (n.autonumber) {
    let k = 0;
    for (const e of doc.edges) if (e.seq === n.id) e.number = ++k;
  }

  // name notes without an ID: the first free `<seq>-note-<n>`, counted per sequence in source
  // order, never taking an ID the author used anywhere in the file
  if (pendingNotes.length) {
    const count = new Map<string, number>(), rename = new Map<string, string>();
    for (const n of pendingNotes) {
      let k = count.get(n.parent!) ?? 0, id: string;
      do id = `${n.parent}-note-${++k}`; while (doc.nodes.has(id) || [...rename.values()].includes(id));
      count.set(n.parent!, k);
      rename.set(n.id, id);
    }
    const entries = [...doc.nodes.entries()].map(([k, v]) => { const id = rename.get(k); if (id) v.id = id; return [id ?? k, v] as [string, NodeDecl]; });
    doc.nodes = new Map(entries);
    for (const v of doc.nodes.values()) v.children = v.children.map((c) => rename.get(c) ?? c);
  }

  // apply the place block (it wins over inline placement)
  for (const [id, p] of placeBlock) {
    const n = doc.nodes.get(id);
    if (!n) { diags.push({ severity: "error", code: "unknown-id", line: p.line, message: `place: no node "${id}"`, ids: [id] }); continue; }
    if (n.placeLine !== undefined && n.placeLine !== p.line && n.place)
      diags.push({ severity: "warning", code: "double-placement", line: p.line, message: `"${id}" is placed inline (line ${n.placeLine}) and in the place block; the place block wins`, ids: [id] });
    if (p.place) { n.place = p.place; n.placeLine = p.line; }
    if (p.size) n.size = p.size;
  }
  // derived legends: every style tagged legend="..." that the diagram uses, in style order,
  // before any hand-written entries. Edges get a line sample (drawn like the first edge that
  // uses the style); styles used only on nodes get a swatch.
  for (const n of doc.nodes.values()) {
    if (!n.auto) continue;
    const derived: LegendItem[] = [];
    for (const [name, st] of Object.entries(doc.styles)) {
      const text = st.props.legend;
      if (!text) continue;
      const uses = (classes: string[]) => classes.includes(name) || classes.some((c) => doc.styles[c]?.classes.includes(name));
      const edge = doc.edges.find((e) => uses(e.classes));
      const node = [...doc.nodes.values()].some((m) => m.shape !== "legend" && uses(m.classes));
      if (edge) derived.push({ kind: "edge", op: edge.op, label: text, classes: [name], props: {} });
      else if (node) derived.push({ kind: "swatch", op: "", label: text, classes: [name], props: {} });
    }
    if (!derived.length) diags.push({ severity: "warning", code: "empty-legend", line: n.line, message: `legend "${n.id}" is auto, but no used style has legend="..."`, ids: [n.id] });
    n.items = [...derived, ...n.items!];
  }
  for (const n of doc.nodes.values()) {
    const par = n.parent ? doc.nodes.get(n.parent) : undefined;
    if (par?.shape === "sequence" && (n.place || n.size)) diags.push({ severity: "warning", code: "sequence-place", line: n.placeLine ?? n.line, message: `"${n.id}" is a sequence participant; sequences place participants themselves, so this position is ignored`, ids: [n.id] });
  }
  checkRefs(doc);
  checkImages(doc);
  return doc;
}

/** Why an image `src` is not a plain relative path, or undefined when it is one. The core accepts
 *  only relative paths. Node resolvers enforce the asset root; browsers resolve against the
 *  diagram's URL. */
export function badImageSrc(src: string): string | undefined {
  if (!src) return "is empty";
  // First: the URL parser strips leading spaces and control characters, and drops tabs and
  // newlines anywhere, so " https://x" or "ht\ttps://x" would become absolute URLs.
  if (/[\u0000-\u0020\u007f]/.test(src)) return "contains a space or a control character; rename the file without spaces";
  if (src.includes("\\")) return "contains a backslash; use / between folders";
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src)) return "has a scheme; image paths must be relative (no http:, data: or file:)";
  if (src.startsWith("/")) return "is absolute; image paths must be relative to the diagram";
  return undefined;
}

export const FITS = new Set(["contain", "cover", "fill"]);

function checkImages(doc: Doc) {
  const d = doc.diags;
  for (const n of doc.nodes.values()) {
    if (n.shape !== "image") continue;
    const line = n.line, ids = [n.id];
    const src = n.props.src;
    if (src === undefined) d.push({ severity: "error", code: "image-src", line, message: `image "${n.id}" needs src="path/to/file.png"`, ids });
    else { const why = badImageSrc(src); if (why) d.push({ severity: "error", code: "image-src", line, message: `image "${n.id}": src "${src}" ${why}`, ids }); }
    if (!n.size) d.push({ severity: "error", code: "image-size", line, message: `image "${n.id}" needs \`size WxH\` (grid units); Scrawl does not read pixel sizes`, ids });
    else if (!(n.size.w > 0 && n.size.h > 0)) d.push({ severity: "error", code: "image-size", line: n.placeLine ?? line, message: `image "${n.id}": size must be positive`, ids });
    if (n.props.fit !== undefined && !FITS.has(n.props.fit)) d.push({ severity: "error", code: "syntax", line, message: `image "${n.id}": fit is contain, cover or fill`, ids });
    if (n.parent && doc.nodes.get(n.parent)?.shape !== "zone") d.push({ severity: "error", code: "syntax", line, message: `image "${n.id}" cannot sit inside a ${doc.nodes.get(n.parent)?.shape}; put it at the top level or in a zone`, ids });
    if (n.classes.length) d.push({ severity: "info", code: "image-class", line, message: `image "${n.id}": classes do nothing on an image; put it in a zone for a frame`, ids });
  }
  for (const s of doc.steps) for (const a of s.actions) if (a.verb === "set") for (const id of a.ids)
    if (doc.nodes.get(id)?.shape === "image") d.push({ severity: "error", code: "syntax", line: a.line, message: `set: image "${id}" has no paint to change; use show and hide to swap images`, ids: [id] });
}

/** Re-join animation refs written with spaces: ["a","->","b"] -> ["a->b"]. */
function joinRefs(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i].replace(/,$/, "");
    if (OPS.includes(w) && out.length && words[i + 1]) { out[out.length - 1] = `${out[out.length - 1]}->${words[++i].replace(/,$/, "")}`; continue; }
    if (w) out.push(edgeRefKey(w));
  }
  return out;
}

function checkRefs(doc: Doc) {
  const d = doc.diags;
  const edgeIds = new Set(doc.edges.map((e) => e.id));
  for (const e of doc.edges) {
    for (const end of [e.from, e.to]) if (!doc.nodes.has(end)) d.push({ severity: "error", code: "unknown-id", line: e.line, message: `edge ${e.id}: no node "${end}"`, ids: [end] });
    if (e.seq) for (const end of [e.from, e.to]) { const n = doc.nodes.get(end); if (n && (n.parent !== e.seq || n.over)) d.push({ severity: "error", code: "sequence", line: e.line, message: `message ${e.id}: "${end}" is not a participant of sequence "${e.seq}"`, ids: [end] }); }
    for (const c of e.classes) if (!doc.styles[c] && !PALETTE_NAMES.has(c)) d.push({ severity: "warning", code: "unknown-style", line: e.line, message: `unknown style ".${c}"` });
    for (const [end, field, side] of [[e.from, e.fromField, e.fromSide], [e.to, e.toField, e.toSide]] as const) {
      const n = doc.nodes.get(end);
      if (!n) continue;
      if (field !== undefined) {
        if (n.shape !== "table") d.push({ severity: "error", code: "unknown-field", line: e.line, message: `edge ${e.id}: "${end}.${field}": unknown side "${field}" (use top, bottom, left, right; fields exist only on tables)`, ids: [end] });
        else if (!n.fields!.some((f) => f.name === field)) d.push({ severity: "error", code: "unknown-field", line: e.line, message: `edge ${e.id}: table "${end}" has no field "${field}"`, ids: [end] });
        else if (side === "top" || side === "bottom") d.push({ severity: "info", code: "field-side", line: e.line, message: `edge ${e.id}: "${end}.${field}.${side}" uses the table's ${side} side, so only the key colour ties the edge to the ${field} row (exports show a plain table edge)`, ids: [end] });
      } else if (side && n.fields?.some((f) => SIDES[f.name] === side)) {
        const f = n.fields.find((x) => SIDES[x.name] === side)!;
        d.push({ severity: "warning", code: "field-shadowed", line: e.line, message: `edge ${e.id}: "${end}.${f.name}" means the ${side} side; for the field write "${end}.${f.name}.left" or ".right"`, ids: [end] });
      }
    }
  }
  for (const n of doc.nodes.values()) {
    for (const o of n.over ?? []) {
      const p = doc.nodes.get(o);
      if (!p || p.parent !== n.parent || p.over) d.push({ severity: "error", code: "unknown-id", line: n.line, message: `note over: "${o}" is not a participant of sequence "${n.parent}"`, ids: [o] });
    }
    if (n.place?.kind === "rel") {
      const r = doc.nodes.get(n.place.ref);
      if (!r) d.push({ severity: "error", code: "unknown-id", line: n.placeLine ?? n.line, message: `${n.place.dir}: no node "${n.place.ref}"`, ids: [n.place.ref] });
      else if (r.parent !== n.parent) d.push({ severity: "error", code: "rel-scope", line: n.placeLine ?? n.line, message: `"${n.id}" is ${n.place.dir} "${r.id}", but they are in different zones; relative placement needs siblings`, ids: [n.id, r.id] });
    }
    for (const c of n.classes) if (!doc.styles[c] && !PALETTE_NAMES.has(c)) d.push({ severity: "warning", code: "unknown-style", line: n.line, message: `unknown style ".${c}"` });
  }
  for (const s of doc.steps) for (const a of s.actions) {
    const refs = a.verb === "token" ? a.edges : a.verb === "say" ? [] : a.ids;
    for (const r of refs) {
      const ok = a.verb === "token" ? edgeIds.has(r) : doc.nodes.has(r) || edgeIds.has(r);
      if (!ok) d.push({ severity: "error", code: "unknown-id", line: a.line, message: `${a.verb}: no ${a.verb === "token" ? "edge" : "node or edge"} "${r}"`, ids: [r] });
    }
  }
}

export const PAINT_PROPS = new Set(["fill", "stroke", "color", "opacity", "width", "dash", "fillstyle"]);
export const PALETTE_NAMES = new Set(["blue", "green", "orange", "purple", "red", "yellow", "gray", "teal", "pink", "black", "white"]);

/** An edge's label as drawn: with its message number when its sequence uses `autonumber`. */
export function edgeLabel(e: EdgeDecl): string | undefined {
  return e.number ? `${e.number}.${e.label ? " " + e.label : ""}` : e.label;
}
