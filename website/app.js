// Scrawlies showcase page logic. Every diagram is compiled in the browser from its .scrawl source
// by scrawl.web.js, the same compiler the CLI uses. EXAMPLES comes from examples.js.
/* global Scrawl, EXAMPLES */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A small .scrawl highlighter, the same one the demo page in site/ uses.
const KW = /^(title|desc|look|flow|font|grid|gap|seed|style|place|step|show|hide|focus|flash|token|say|set|reveal|routing|box|round|pill|ellipse|circle|diamond|cylinder|note|text|actor|image|zone|sequence|legend|swatch)$/;
const PLACE = /^(at|size|right-of|left-of|below|above|via)$/;
function highlight(src) {
  return src.split("\n").map((line) => {
    let out = "", i = 0;
    while (i < line.length) {
      const rest = line.slice(i);
      let m;
      if ((m = /^\s+/.exec(rest))) out += m[0];
      else if (rest[0] === "#" && (i === 0 || /\s/.test(line[i - 1]))) { out += `<span class="t-com">${esc(rest)}</span>`; break; }
      else if ((m = /^[\w-]*="(?:[^"\\]|\\.)*"/.exec(rest)) || (m = /^"(?:[^"\\]|\\.)*"?/.exec(rest))) out += `<span class="t-str">${esc(m[0])}</span>`;
      else if ((m = /^(<-->|<->|-->|==>|\.\.>|->|--)/.exec(rest))) out += `<span class="t-op">${esc(m[0])}</span>`;
      else if ((m = /^\.[A-Za-z][\w-]*/.exec(rest))) out += `<span class="t-cls">${m[0]}</span>`;
      else if ((m = /^[^\s"]+?(?=\s|$|"|->|-->|<->|==>|\.\.>)/.exec(rest)) || (m = /^[^\s"]+/.exec(rest))) {
        const w = m[0];
        const cls = KW.test(w) ? "t-kw" : PLACE.test(w) ? "t-place" : /^-?[\d.,x]+$/.test(w) ? "t-num" : /=/.test(w) ? "t-prop" : "";
        out += cls ? `<span class="${cls}">${esc(w)}</span>` : esc(w);
      } else { out += esc(rest[0]); m = [rest[0]]; }
      i += m[0].length;
    }
    return out;
  }).join("\n");
}

const findingsHtml = (diags) => {
  const shown = diags.filter((d) => d.severity !== "info");
  return shown.length
    ? shown.map((d) => `<li class="sev-${d.severity}"><b>line ${d.line}</b> ${d.severity} <code>${d.code}</code>: ${esc(d.message)}</li>`).join("")
    : `<li class="ok">scrawl lint: 0 findings</li>`;
};
const mount = (el, src, start = "playing", assetBase) =>
  Scrawl.mountPlayer(el, src, { controls: true, start, ...(assetBase ? { assetBase } : {}) });

// ---- standalone diagrams ------------------------------------------------------------
for (const el of $$("[data-diagram]")) mount(el, EXAMPLES[el.dataset.diagram], el.dataset.start);

// ---- gallery: one tab per example, source beside diagram -----------------------------
const GALLERY = [
  { name: "oxide-withdraw-checks", label: "Withdrawal checks", text: "A flowchart with auto-layout. Only the revert box is placed. The steps reveal one check at a time." },
  { name: "oxide-deposit", label: "Deposit sequence", wide: true, start: "stepping", text: "A sequence diagram. Message spacing grows to fit each label. Press next step to play one message at a time." },
  { name: "oxide-deposit-screens", label: "With app screens", wide: true, start: "stepping", assets: "examples/", text: "Image nodes put app screens beside the diagram. The screen changes in lock step with each step." },
  { name: "oxide-escrow", label: "Escrow", text: "A small graph with no coordinates at all. Auto-layout places every node." },
  { name: "oxide-flows-of-funds", label: "Flows of funds", wide: true, start: "final", text: "Re-drawn from an Excalidraw original. Its place block keeps the original positions. It opens on the final view: press play to walk each flow." },
  { name: "oxide-architecture", label: "Architecture", wide: true, text: "Edges route around nodes with routing avoid, so the file needs no waypoints." },
];
const tabs = $(".tabs"), fig = $("figure.ex");
let player;
function show(i) {
  const g = GALLERY[i], src = EXAMPLES[g.name];
  $$("button", tabs).forEach((b, k) => b.setAttribute("aria-selected", String(k === i)));
  player?.destroy();
  fig.className = `ex${g.wide ? " wide" : ""}`;
  fig.innerHTML = `<div class="src"><div class="src-head"><span>examples/${g.name}.scrawl</span><span>${src.trimEnd().split("\n").length} lines</span></div><pre><code>${highlight(src.trimEnd())}</code></pre></div>`
    + `<div><figcaption>${g.text}</figcaption><div class="paper"></div><ul class="findings"></ul></div>`;
  if (g.wide) fig.prepend(fig.lastElementChild);
  player = mount($(".paper", fig), src, g.start, g.assets);
  $("ul.findings", fig).innerHTML = findingsHtml(player.diags);
}
GALLERY.forEach((g, i) => {
  const b = document.createElement("button");
  b.type = "button"; b.role = "tab"; b.textContent = g.label; b.onclick = () => show(i);
  tabs.append(b);
});
show(0);

// ---- try it: live compile, lint, and drag-to-move ------------------------------------
const ed = $("#try"), ta = $("textarea", ed), out = $(".ed-dia", ed), list = $(".findings", ed), diff = $(".ed-diff", ed), pick = $("select", ed);
const STARTERS = { "try": "Checkout (starter)", "hero": "This page's hero", "loop": "The agent loop", "oxide-escrow": "Oxide escrow" };
pick.innerHTML = Object.entries(STARTERS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
let current;
function run() {
  try {
    current = Scrawl.compile(ta.value, { mode: "static" });
    out.innerHTML = current.svg;
    const svg = out.querySelector("svg");
    svg.removeAttribute("width"); svg.removeAttribute("height"); svg.style.width = "100%"; svg.style.height = "auto";
    list.innerHTML = findingsHtml(current.diags);
  } catch (e) { list.innerHTML = `<li class="sev-error">${esc(String(e))}</li>`; }
}
pick.onchange = () => { ta.value = EXAMPLES[pick.value]; diff.textContent = ""; run(); };
ta.addEventListener("input", run);
$(".fmt", ed).onclick = () => { ta.value = Scrawl.format(ta.value); run(); };

let drag;
out.addEventListener("pointerdown", (e) => {
  const g = e.target.closest("g.node");
  if (!g || !current) return;
  const id = g.dataset.id, n = current.layout.nodes.get(id);
  const parent = n?.decl.parent && current.doc.nodes.get(n.decl.parent);
  if (!n || (parent && parent.shape === "sequence")) return;
  const svg = out.querySelector("svg");
  const pt = (ev) => { const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); };
  drag = { id, g, n, pt, start: pt(e) };
  g.setPointerCapture(e.pointerId);
  g.classList.add("dragging");
  e.preventDefault();
});
out.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const p = drag.pt(e);
  drag.dx = p.x - drag.start.x; drag.dy = p.y - drag.start.y;
  drag.g.setAttribute("transform", `translate(${drag.dx} ${drag.dy})`);
});
out.addEventListener("pointerup", () => {
  if (!drag) return;
  const { id, n, dx = 0, dy = 0 } = drag;
  drag = undefined;
  if (Math.hypot(dx, dy) < 3) { run(); return; }
  const grid = current.doc.header.grid, f = Scrawl.frameOf(current.layout, id);
  const x = Math.round((n.box.x + dx - f[0]) / grid), y = Math.round((n.box.y + dy - f[1]) / grid);
  const before = ta.value.split("\n");
  ta.value = Scrawl.setPlacement(ta.value, id, x, y);
  const after = ta.value.split("\n");
  const changed = after.findIndex((l, i) => l !== before[i]);
  diff.innerHTML = changed < 0 ? "" : `line ${changed + 1}: <ins>${esc(after[changed].trim())}</ins>`;
  run();
});
pick.onchange();
