// Draw the placeholder phone screens for examples/oxide-deposit-screens.scrawl.
// They are generic wallet mock-ups, made here from SVG with resvg, so the example needs no
// real product screenshots. Run: node scripts/make-screens.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const out = new URL("../examples/screens/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const W = 360, H = 720, INK = "#1e1e1e", MUTED = "#868e96";
const FONTS = ["/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"];

const t = (x: number, y: number, s: string, size = 18, fill = INK, weight = "normal", anchor = "start") =>
  `<text x="${x}" y="${y}" font-family="Liberation Sans" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${s}</text>`;
const card = (y: number, h: number, inner: string, fill = "#ffffff") => `<rect x="24" y="${y}" width="${W - 48}" height="${h}" rx="14" fill="${fill}" stroke="#dee2e6" stroke-width="2"/>${inner}`;
const button = (y: number, label: string, fill: string) => `<rect x="24" y="${y}" width="${W - 48}" height="56" rx="28" fill="${fill}"/>${t(W / 2, y + 36, label, 20, "#ffffff", "bold", "middle")}`;
const steps = (k: number) => [0, 1, 2, 3, 4].map((i) => `<circle cx="${W / 2 - 48 + i * 24}" cy="${H - 40}" r="6" fill="${i <= k ? "#1971c2" : "#dee2e6"}"/>`).join("");

function screen(k: number, title: string, accent: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="#f1f3f5"/>
<rect width="${W}" height="96" fill="${accent}"/>
${t(24, 44, "Oxide wallet", 16, "#ffffff")}${t(24, 76, title, 26, "#ffffff", "bold")}
${body}
${t(W / 2, H - 70, "placeholder screen", 14, MUTED, "normal", "middle")}${steps(k)}
</svg>`;
}

const amount = (y: number) => card(y, 96, t(44, y + 34, "Amount", 15, MUTED) + t(44, y + 74, "250.00 USDC", 30, INK, "bold"));
const row = (y: number, label: string, value: string, mark = "") => `${t(44, y, label, 16, MUTED)}${t(W - 44, y, value + mark, 16, INK, "bold", "end")}`;
const check = (cx: number, cy: number, colour: string) => `<circle cx="${cx}" cy="${cy}" r="44" fill="${colour}"/><path d="M${cx - 20} ${cy} l14 14 l26 -28" fill="none" stroke="#ffffff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`;
const ring = (cx: number, cy: number, colour: string) => `<circle cx="${cx}" cy="${cy}" r="40" fill="none" stroke="#dee2e6" stroke-width="10"/><path d="M${cx} ${cy - 40} A40 40 0 0 1 ${cx + 40} ${cy}" fill="none" stroke="${colour}" stroke-width="10" stroke-linecap="round"/>`;

const screens: [string, string][] = [
  ["deposit-1-form.png", screen(0, "Deposit", "#1971c2",
    amount(124) + card(240, 136, row(280, "From", "Ethereum") + row(316, "To", "Private balance") + row(352, "Fee", "0.00")) + button(404, "Deposit", "#1971c2"))],
  ["deposit-2-message.png", screen(1, "Bridging", "#e67700",
    amount(124) + ring(W / 2, 330, "#e67700") + t(W / 2, 420, "Waiting for the", 18, INK, "normal", "middle") + t(W / 2, 446, "L1-to-L2 message", 18, INK, "bold", "middle"))],
  ["deposit-3-recorded.png", screen(2, "Recorded", "#2f9e44",
    amount(124) + card(240, 136, row(280, "Deposit", "saved on device") + row(316, "Transaction", "not yet") + row(352, "Status", "pending")) + t(W / 2, 430, "Nothing is sent yet", 16, MUTED, "normal", "middle"))],
  ["deposit-4-signing.png", screen(3, "Signing", "#e8590c",
    amount(124) + ring(W / 2, 330, "#e8590c") + t(W / 2, 420, "The enclave checks", 18, INK, "normal", "middle") + t(W / 2, 446, "the message proof", 18, INK, "bold", "middle"))],
  ["deposit-5-ready.png", screen(4, "Ready", "#1971c2",
    check(W / 2, 200, "#2f9e44") + t(W / 2, 290, "250.00 USDC", 30, INK, "bold", "middle") + t(W / 2, 320, "in your private balance", 16, MUTED, "normal", "middle")
    + card(360, 84, row(396, "Notes", "2 created") + row(426, "Message", "consumed")))],
];

for (const [name, svg] of screens) {
  const png = new Resvg(svg, { font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: "Liberation Sans" } }).render().asPng();
  writeFileSync(out + name, png);
  console.error(`wrote examples/screens/${name} (${png.length} bytes)`);
}
