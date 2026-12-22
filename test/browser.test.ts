// Browser checks for image loading, in headless Chrome over the DevTools protocol. Skipped when
// no Chrome is installed (set SCRAWL_CHROME to a binary to choose one).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";

const CHROME = [process.env.SCRAWL_CHROME, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]), crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
function png(): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.alloc(14, 0x80))), chunk("IEND", Buffer.alloc(0))]);
}

test("browser: watchAssets reveals the placeholder, reports a failure once, retries on redraw; refuses a cross-origin image; two identical players share no ids", { skip: !CHROME && "no Chrome", timeout: 60_000 }, async () => {
  const { build } = await import("esbuild");
  const bundle = (await build({
    stdin: { contents: `import "./src/web.ts"; export { watchAssets, assetWatch } from "./src/player.ts";`, resolveDir: new URL("..", import.meta.url).pathname, loader: "ts" },
    bundle: true, write: false, format: "iife", globalName: "ScrawlTest", platform: "browser", logLevel: "silent",
  })).outputFiles[0].text;
  let available = false;
  const src = `title "T"\nimage s "Late screen" src="img/late.png" size 4x4`;
  const page = `<!doctype html><html><body>
<script>window.errs = []; document.addEventListener("scrawl-asset-error", (e) => errs.push(e.detail));</script>
<script src="/bundle.js" defer></script>
<scrawl-diagram id="a" static asset-base="/d/x.scrawl">${src}</scrawl-diagram>
<scrawl-diagram id="c" static asset-base="http://localhost:OTHER/d/x.scrawl">title "C"\nimage s "Elsewhere" src="img/x.png" size 4x4</scrawl-diagram>
<scrawl-diagram id="p1" controls start="final">box a\nbox b\na -> b\nstep "x" 1s\n  focus a</scrawl-diagram>
<scrawl-diagram id="p2" controls start="final">box a\nbox b\na -> b\nstep "x" 1s\n  focus a</scrawl-diagram>
</body></html>`;
  // A second server on another port is another origin (localhost vs 127.0.0.1, too).
  const hits: string[] = [], otherHits: string[] = [];
  const other: Server = createServer((req, res) => { otherHits.push(req.url!); res.writeHead(200, { "content-type": "image/png" }); res.end(png()); });
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  const otherPort = (other.address() as { port: number }).port;
  const server: Server = createServer((req, res) => {
    hits.push(req.url!);
    const h = { "cache-control": "no-store" };
    if (req.url === "/") { res.writeHead(200, { ...h, "content-type": "text/html" }); res.end(page.replace("OTHER", String(otherPort))); }
    else if (req.url === "/bundle.js") { res.writeHead(200, { ...h, "content-type": "text/javascript" }); res.end(bundle); }
    else if (req.url === "/d/img/late.png" && available) { res.writeHead(200, { ...h, "content-type": "image/png" }); res.end(png()); }
    else { res.writeHead(404, h); res.end(); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const profile = mkdtempSync(join(tmpdir(), "scrawl-chrome-"));
  let chrome: ChildProcess | undefined;
  try {
    chrome = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
    let log = "";
    const wsUrl = await new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Chrome did not start: ${log}`)), 20_000);
      chrome!.stderr!.on("data", (d) => { log += d; const m = /DevTools listening on (ws:\S+)/.exec(log); if (m) { clearTimeout(t); resolve(m[1]); } });
    });
    const http = wsUrl.replace(/^ws:\/\/([^/]+).*/, "http://$1");
    const target = (await (await fetch(`${http}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[]).find((x) => x.type === "page")!;
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener("open", r));
    let id = 0;
    const pending = new Map<number, (v: unknown) => void>();
    ws.addEventListener("message", (m) => { const d = JSON.parse(String(m.data)); pending.get(d.id)?.(d); pending.delete(d.id); });
    const send = (method: string, params = {}) => new Promise<{ result?: { result?: { value?: unknown }; exceptionDetails?: unknown } }>((r) => { const i = ++id; pending.set(i, r as (v: unknown) => void); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async <T>(expression: string): Promise<T> => {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
      return r.result!.result!.value as T;
    };
    const until = async (expr: string, what: string) => { for (let i = 0; i < 50; i++) { if (await ev<boolean>(expr)) return; await sleep(100); } assert.fail(`timed out waiting for ${what}`); };
    await send("Page.enable");
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await until(`!!document.querySelector("#a svg") && !!document.querySelector("#p2 svg")`, "the diagrams");
    const placeholderShown = `(() => { const g = document.querySelector("#a [data-scrawl-placeholder]"); return !!g && !g.hasAttribute("display"); })()`;

    // 1. a missing image: placeholder shown, one event, with the resolved href
    assert.equal(await ev<string>(`document.querySelector("#a image").getAttribute("href")`), `http://127.0.0.1:${port}/d/img/late.png`);
    await until(placeholderShown, "the placeholder");
    assert.deepEqual(await ev(`errs.filter((e) => e.src === "img/late.png")`), [{ src: "img/late.png", href: `http://127.0.0.1:${port}/d/img/late.png`, reason: "load failed" }]);
    // 2. a redraw while it still fails: placeholder again, no second event
    await ev(`document.querySelector("#a").setAttribute("asset-base", "/d/x.scrawl?1"), document.querySelector("#a").setAttribute("asset-base", "/d/x.scrawl")`);
    await sleep(500);
    await until(placeholderShown, "the placeholder after a redraw");
    assert.equal(await ev<number>(`errs.filter((e) => e.src === "img/late.png").length`), 1, "the same failure is reported once");
    // 3. the file appears; the next redraw retries it, and the placeholder stays hidden
    available = true;
    await ev(`document.querySelector("#a").source = document.querySelector("#a").source`);
    await sleep(800);
    assert.equal(await ev<boolean>(placeholderShown), false);
    assert.equal(await ev<number>(`errs.filter((e) => e.src === "img/late.png").length`), 1);
    assert.ok(hits.includes("/d/img/late.png"), "a same-origin image is fetched");
    // 5. a cross-origin base: refused, placeholder shown, one event with the reason, no request
    const x = await ev<{ src: string; href: string; reason: string }[]>(`errs.filter((e) => e.src === "img/x.png")`);
    assert.deepEqual(x, [{ src: "img/x.png", href: `http://localhost:${otherPort}/d/img/x.png`, reason: "cross-origin image refused" }]);
    assert.equal(await ev<number>(`document.querySelectorAll("#c image").length`), 0);
    assert.equal(await ev<boolean>(`!!document.querySelector('#c [data-scrawl-refused="img/x.png"]')`), true, "the placeholder shows");
    assert.deepEqual(otherHits, [], "nothing was fetched from the other origin");
    // 4. two players of the same diagram share no ids
    const ids = await ev<string[]>(`[...document.querySelectorAll("#p1 [id], #p2 [id]")].map((e) => e.id)`);
    assert.ok(ids.length >= 4, ids.join(","));
    assert.equal(new Set(ids).size, ids.length, `duplicate ids: ${ids}`);
    ws.close();
  } finally {
    if (chrome?.pid) { chrome.kill("SIGTERM"); await new Promise((r) => chrome!.once("exit", r)); }
    server.close();
    other.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
