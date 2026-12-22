// Holocron page logic. Every diagram on the page is compiled in the browser from its
// .scrawl source by dist/scrawl.web.js (the same compiler the CLI uses).
/* global Scrawl, EXAMPLES */
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ---- tiny syntax highlighter for .scrawl --------------------------------------
const KW = /^(title|desc|look|flow|font|grid|gap|seed|style|place|step|show|hide|focus|flash|token|say|box|round|pill|ellipse|circle|diamond|cylinder|note|text|actor|zone|sequence|legend|swatch)$/;
const PLACE = /^(at|size|right-of|left-of|below|above|via)$/;
function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function highlight(src) {
  return src.split("\n").map((line) => {
    let out = "", i = 0;
    while (i < line.length) {
      const rest = line.slice(i);
      let m;
      if ((m = /^\s+/.exec(rest))) { out += m[0]; }
      else if (rest[0] === "#" && (i === 0 || /\s/.test(line[i - 1]))) { out += `<span class="t-com">${esc(rest)}</span>`; break; }
      else if ((m = /^[\w-]*="(?:[^"\\]|\\.)*"/.exec(rest)) || (m = /^"(?:[^"\\]|\\.)*"?/.exec(rest))) { out += `<span class="t-str">${esc(m[0])}</span>`; }
      else if ((m = /^(<-->|<->|-->|==>|\.\.>|->|--)/.exec(rest))) { out += `<span class="t-op">${esc(m[0])}</span>`; }
      else if ((m = /^\.[A-Za-z][\w-]*/.exec(rest))) { out += `<span class="t-cls">${m[0]}</span>`; }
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

// ---- render a diagram with an optional player -----------------------------------
function totalOf(c) { return c.doc.steps.reduce((s, x) => s + x.dur, 0); }
function mount(el, src, { animate = true } = {}) {
  const hasSteps = /^step\b/m.test(src);
  const mode = hasSteps && animate && !reduceMotion ? "animated" : "static";
  const c = Scrawl.compile(src, { mode });
  el.innerHTML = c.svg;
  const svg = el.querySelector("svg");
  svg.removeAttribute("width"); svg.removeAttribute("height");
  if (mode === "animated") attachPlayer(el, svg, totalOf(c));
  else if (hasSteps && reduceMotion) el.insertAdjacentHTML("beforeend", `<p class="hint">Animation is off because your system asks for reduced motion. This is the end state.</p>`);
  return c;
}
function attachPlayer(el, svg, total) {
  const bar = document.createElement("div");
  bar.className = "player";
  bar.innerHTML = `<button type="button" >Pause</button><input type="range" min="0" max="${total}" step="0.05" value="0" aria-label="Time"><span class="time">0.0s</span>`;
  el.appendChild(bar);
  const [btn, range, time] = [bar.children[0], bar.children[1], bar.children[2]];
  let playing = true;
  const tick = () => {
    const t = svg.getCurrentTime() % total;
    range.value = t; time.textContent = `${t.toFixed(1)}s`;
    if (playing) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  btn.onclick = () => {
    playing = !playing;
    if (playing) { svg.unpauseAnimations(); btn.textContent = "Pause"; requestAnimationFrame(tick); }
    else { svg.pauseAnimations(); btn.textContent = "Play"; }
  };
  range.oninput = () => {
    svg.setCurrentTime(Number(range.value));
    time.textContent = `${Number(range.value).toFixed(1)}s`;
    if (playing) btn.click();
  };
}

function findingsHtml(diags) {
  if (!diags.length) return `<li class="ok">lint: 0 findings</li>`;
  return diags.map((d) => `<li class="sev-${d.severity}"><b>line ${d.line}</b> ${d.severity} <code>${d.code}</code>: ${esc(d.message)}</li>`).join("");
}

// ---- gallery: source beside diagram -------------------------------------------
for (const fig of $$("[data-example]")) {
  const name = fig.dataset.example;
  const src = EXAMPLES[name];
  fig.innerHTML = `<div class="src"><div class="src-head"><span>examples/${name}.scrawl</span><span>${src.trimEnd().split("\n").length} lines</span></div><pre><code>${highlight(src.trimEnd())}</code></pre></div><div class="dia"></div>`;
  const c = mount($(".dia", fig), src, { animate: fig.dataset.animate !== "false" });
  const notInfo = c.diags.filter((d) => d.severity !== "info");
  $(".dia", fig).insertAdjacentHTML("beforeend", `<ul class="findings">${findingsHtml(notInfo)}</ul>`);
}
for (const el of $$("[data-diagram]")) mount(el, EXAMPLES[el.dataset.diagram], { animate: el.dataset.animate !== "false" });
for (const el of $$("[data-source]")) {
  const key = el.dataset.source, text = EXAMPLES[key].trimEnd();
  el.innerHTML = `<pre><code>${key.startsWith("compare/") ? esc(text) : highlight(text)}</code></pre>`;
}

// ---- playground ------------------------------------------------------------------
const pg = $("#playground");
if (pg) {
  const ta = $("textarea", pg), out = $(".pg-out", pg), list = $(".pg-findings", pg), diff = $(".pg-diff", pg), pick = $("select", pg);
  let current;
  const run = () => {
    try {
      current = Scrawl.compile(ta.value, { mode: "static" });
      out.innerHTML = current.svg;
      const svg = out.querySelector("svg");
      svg.removeAttribute("width"); svg.removeAttribute("height");
      list.innerHTML = findingsHtml(current.diags.filter((d) => d.severity !== "info"));
    } catch (e) { list.innerHTML = `<li class="sev-error">${esc(String(e))}</li>`; }
  };
  pick.onchange = () => { ta.value = EXAMPLES[pick.value]; diff.textContent = "Drag a box in the diagram. The changed source line shows here."; run(); };
  ta.addEventListener("input", run);
  $(".pg-fmt", pg).onclick = () => { ta.value = Scrawl.format(ta.value); run(); };
  let drag;
  out.addEventListener("pointerdown", (e) => {
    const g = e.target.closest("g.node");
    if (!g || !current) return;
    const id = g.dataset.id, n = current.layout.nodes.get(id);
    const parent = n.decl.parent && current.doc.nodes.get(n.decl.parent);
    if (parent && parent.shape === "sequence") return;
    const svg = out.querySelector("svg");
    const pt = (ev) => { const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; return p.matrixTransform(svg.getScreenCTM().inverse()); };
    drag = { id, g, pt, start: pt(e), n };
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
    const changes = [];
    for (let i = 0; i < Math.max(before.length, after.length); i++) if (before[i] !== after[i]) changes.push(i);
    diff.innerHTML = changes.length > 4
      ? `${changes.length} lines changed (new place block)`
      : changes.map((i) => `<div><span class="ln">${i + 1}</span>${before[i] !== undefined && i < before.length && after.length === before.length ? `<del>${esc(before[i])}</del>` : ""}<ins>${esc(after[i] ?? "")}</ins></div>`).join("");
    run();
    const line = changes[0];
    if (line !== undefined) {
      const start = after.slice(0, line).join("\n").length + (line ? 1 : 0);
      ta.focus({ preventScroll: true }); ta.setSelectionRange(start, start + after[line].length);
    }
  });
  pick.onchange();
}
