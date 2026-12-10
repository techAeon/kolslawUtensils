#!/usr/bin/env node
/* make-brand-icons.mjs — draws every toolbar icon and writes
 * core/src/brand-icons.js (20x20 ARGB hex) plus SVG copies for the install
 * page (site/uspto-forms/img/).
 *
 * The check-button and USPTO-forms icons are PIXEL ART: Acrobat shows tool
 * buttons at a fixed 20x20, where anti-aliased drawings turn to mush, so each
 * pixel is placed by hand (Kieran, 2026-12-10: "blocky", centred marks,
 * badge bottom right with no outline). The install-page SVGs are the same
 * pixels scaled up. Only the Feedback bubble is a vector drawing, rendered
 * with Playwright (Chromium).
 *
 * Check button: a form page. The large versions (install page) add a "USPTO"
 * badge at the bottom right; the 20 px toolbar icons drop it (Kieran: "for
 * the reduced versions lose the USPTO badge first").
 *   none       grey page, black badge, the Kolslaw mark (micro size) in green
 *   current    green page and badge, check
 *   attention  yellow page and badge, clock
 *   outdated   red page and badge, X
 *   withdrawn  red page and badge, one red stroke through the page AND the
 *              badge (like the end-of-village sign), with a light red
 *              shadow stroke behind it
 *   unknown    grey page, black badge, grey "?"
 *   mixed      the best result's page behind the worst result's page
 * The Kolslaw mark appears ONLY on "none" and on Feedback, never with a result.
 *
 *     node scripts/make-brand-icons.mjs [--preview out.png]
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(here, "..", "core", "src", "brand-icons.js");
const SITE_IMG = path.join(here, "..", "..", "site", "uspto-forms", "img");
const N = 20;

const GREEN = "#2d5a1b"; // Kolslaw Green (brand mark only)
const WHITE = "#FFFFFF";
const C = {
  none:      { line: "#7D858B", fill: "#E4E7EA", badge: "#1A1A1A" },
  unknown:   { line: "#7D858B", fill: "#E4E7EA", badge: "#1A1A1A", mark: "#5F676D" },
  current:   { line: "#2E7D32", fill: "#E2F2E3", badge: "#2E7D32" },
  attention: { line: "#D99100", fill: "#FFF1C2", badge: "#D99100" },
  outdated:  { line: "#C62828", fill: "#FDE1E1", badge: "#C62828" },
  withdrawn: { line: "#C62828", fill: "#FDE1E1", badge: "#C62828" },
  link:      { line: "#455A64", badge: "#1A1A1A" }
};

// ---- pixel canvas -----------------------------------------------------------
const canvas = (n = N) => Array.from({ length: n }, () => new Array(n).fill(null));
const put = (g, x, y, c) => { if (y >= 0 && y < g.length && x >= 0 && x < g.length) g[y][x] = c; };
const upscale = (g, k) => { const o = canvas(g.length * k); g.forEach((r, y) => r.forEach((c, x) => {
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) o[y * k + i][x * k + j] = c; })); return o; };
function stamp(g, rows, x0, y0, c) {
  rows.forEach((r, y) => [...r].forEach((ch, x) => { if (ch === "X") put(g, x0 + x, y0 + y, c); }));
}

// Page: outline + fill, folded corner (4 px) top right.
const FOLD = 4;
function page(g, x0, x1, y0, col, y1 = N - 1) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - (x1 - FOLD), dy = y - y0;
      if (dx > 0 && dy < dx) continue;                      // cut corner
      const edge = x === x0 || x === x1 || y === y0 || y === y1 || (dx > 0 && dy === dx);
      put(g, x, y, edge ? col.line : col.fill);
    }
  }
  // the folded flap
  for (let k = 0; k <= FOLD; k++) { put(g, x1 - FOLD, y0 + k, col.line); put(g, x1 - FOLD + k, y0 + FOLD, col.line); }
}

// Badge (large icons only; Kieran: "for the reduced versions lose the USPTO
// badge first", so the 20 px toolbar icons have none). Bottom right, no
// outline, 3x5 pixel letters, on a 40 px grid. It sticks out past the
// page's right edge (Kieran, 2026-12-10).
const FONT = {
  U: ["X.X", "X.X", "X.X", "X.X", "XXX"], S: ["XXX", "X..", "XXX", "..X", "XXX"],
  P: ["XXX", "X.X", "XXX", "X..", "X.."], T: ["XXX", ".X.", ".X.", ".X.", ".X."],
  O: ["XXX", "X.X", "X.X", "X.X", "XXX"]
};
function badge(g, color) {
  // Down to the bottom row, so no page edge shows below it; a little left of
  // the corner (Kieran, 2026-12-10).
  const n = g.length, x0 = n - 25, x1 = n - 4, y0 = n - 8;
  for (let y = y0; y < n; y++) for (let x = x0; x <= x1; x++) put(g, x, y, color);
  put(g, x0, y0, null); put(g, x1, y0, null); put(g, x0, n - 1, null); put(g, x1, n - 1, null);
  [..."USPTO"].forEach((ch, k) => stamp(g, FONT[ch], x0 + 1 + k * 4, y0 + 1, WHITE));
}

// Marks, centred in the visible page (cols 3-16, rows 1-12 -> centre 9.5, 6.5).
const MARK = {
  current: ["........XX", ".......XX.", "XX....XX..", ".XX..XX...", "..XXXX....", "...XX....."],
  outdatedSmall: ["XX..XX", "XXXXXX", ".XXXX.", ".XXXX.", "XXXXXX", "XX..XX"],
  outdated: ["XX....XX", "XXX..XXX", ".XXXXXX.", "..XXXX..", "..XXXX..", ".XXXXXX.", "XXX..XXX", "XX....XX"],
  attention: ["..XXXX..", ".X....X.", "X..X...X", "X..X...X", "X..XXX.X", "X......X", ".X....X.", "..XXXX.."],
  unknown: [".XXX.", "XX.XX", "...XX", "..XX.", "..XX.", ".....", "..XX."],
  // Kolslaw micro mark: disc with one curved white leaf ("o" = leaf).
  logo: ["..XXXXX..", ".XXXXoXX.", "XXXXoooXX", "XXXooooXX", "XXXoooXXX", "XXXoooXXX", "XXooXXXXX", ".XoXXXXX.", "..XXXXX.."]
};
function markAt(g, name, col, cx, cy) {
  const rows = MARK[name];
  const x0 = Math.round(cx - rows[0].length / 2), y0 = Math.round(cy - rows.length / 2);
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    if (ch === "X") put(g, x0 + x, y0 + y, col);
    if (ch === "o") put(g, x0 + x, y0 + y, WHITE);
  }));
}

// Blend a colour at some opacity over what is already there.
function blend(g, x, y, hex, a) {
  if (y < 0 || y >= g.length || x < 0 || x >= g.length) return;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16));
  const top = rgb(hex), under = g[y][x];
  if (!under) { g[y][x] = hex + Math.round(a * 255).toString(16).padStart(2, "0").toUpperCase(); return; }
  const ua = under.length === 9 ? parseInt(under.substr(7, 2), 16) / 255 : 1;
  const u = rgb(under), oa = a + ua * (1 - a);
  const mix = top.map((v, i) => Math.round((v * a + u[i] * ua * (1 - a)) / oa));
  g[y][x] = "#" + mix.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase() +
    (oa < 1 ? Math.round(oa * 255).toString(16).padStart(2, "0").toUpperCase() : "");
}

// End-of-village stroke: top left to bottom right, through the page and the
// badge, with a see-through red shadow right behind it (Kieran, 2026-12-10).
function strike(g, col) {
  const n = g.length, w = n / N * 2; // 2 px at 20, 4 px at 40
  for (let i = 0; i < n; i++) for (let t = 0; t < w; t++) blend(g, i + t - w, i + w / 2, col.line, 0.3);
  for (let i = 0; i < n; i++) for (let t = 0; t < w; t++) put(g, i + t, i, col.line);
}

// Toolbar size: page + mark, no badge. Large (install page): the same pixels
// doubled, the badge at the bottom right, and the stroke drawn again on top.
function stateIcon(state, large) {
  let g = canvas(); const col = C[state];
  // Large: the page moves left so the badge sticks out past its right edge.
  const x0 = large ? 1 : 3;
  page(g, x0, x0 + 13, 0, col);
  const mark = { none: "logo", current: "current", attention: "attention", outdated: "outdated", unknown: "unknown" }[state];
  if (mark) markAt(g, mark, state === "none" ? GREEN : (col.mark || col.line), x0 + 7, 10);
  if (large) { g = upscale(g, 2); badge(g, col.badge); }
  if (state === "withdrawn") strike(g, col);
  return g;
}

function mixedIcon(best, worst, large) {
  let g = canvas(); const b = C[best], w = C[worst];
  const s = large ? -1 : 0;     // large: shift left so the badge sticks out
  page(g, 5 + s, 18 + s, 0, b, 17);  // behind, up and right
  page(g, 1 + s, 14 + s, 2, w);      // front
  // Smaller X here, so it clears the folded corner.
  const mark = { current: "current", attention: "attention", outdated: "outdatedSmall", unknown: "unknown" }[worst];
  if (mark) markAt(g, mark, w.mark || w.line, 8 + s, 11);
  if (large) { g = upscale(g, 2); badge(g, w.badge); }
  if (worst === "withdrawn") strike(g, w);
  return g;
}

// USPTO forms: "open in browser" (box + arrow); the badge on the large one.
function linkIcon(large) {
  let g = canvas(); const col = C.link.line;
  stamp(g, [
    "..........XXXXXXX.",
    "...........XXXXXX.",
    "XXXXXXX.....XXXXX.",
    "XX.........XXXXXX.",
    "XX........XXX.XXX.",
    "XX.......XXX...XX.",
    "XX......XXX.....X.",
    "XX.....XXX........",
    "XX....XXX......XX.",
    "XX.............XX.",
    "XX.............XX.",
    "XX.............XX.",
    "XX.............XX.",
    "XX.............XX.",
    "XX.............XX.",
    "XXXXXXXXXXXXXXXXX.",
    "XXXXXXXXXXXXXXXXX.",
  ], large ? 0 : 1, 1, col);
  if (large) { g = upscale(g, 2); badge(g, C.link.badge); }
  return g;
}

const toHex = (g) => g.flat().map((c) => !c ? "00000000"
  : c.length === 9 ? (c.substr(7, 2) + c.substr(1, 6)).toUpperCase() : "FF" + c.slice(1).toUpperCase()).join("");
const toSvg = (g) => {
  let r = "";
  const n = g.length;
  g.forEach((row, y) => row.forEach((c, x) => {
    if (!c) return;
    const op = c.length === 9 ? ` fill-opacity="${(parseInt(c.substr(7, 2), 16) / 255).toFixed(2)}"` : "";
    r += `<rect x="${x}" y="${y}" width="1" height="1" fill="${c.slice(0, 7)}"${op}/>`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n}" height="${n}" shape-rendering="crispEdges">${r}</svg>`;
};

const grids = {};
const STATES = ["none", "current", "attention", "outdated", "withdrawn", "unknown"];
const RESULTS = ["withdrawn", "outdated", "unknown", "attention", "current"]; // worst -> best
for (const s of STATES) grids["state_" + s] = stateIcon(s);
for (let w = 0; w < RESULTS.length; w++) for (let b = w + 1; b < RESULTS.length; b++) {
  grids["mixed_" + RESULTS[b] + "_" + RESULTS[w]] = mixedIcon(RESULTS[b], RESULTS[w]);
}
grids.uspto = linkIcon();

const out = {};
for (const [k, g] of Object.entries(grids)) out[k] = toHex(g);

// Feedback: the Kolslaw mark as a speech bubble (vector, rendered).
const LEAF = "M32 79C30 56 40 34 60 17C75 38 66 64 32 79Z";
const feedbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${N}" height="${N}">` +
  `<path fill="${GREEN}" d="M50 4C76 4 96 22 96 44C96 66 76 84 50 84C44 84 38 83 33 81L8 96L16 72C8 64 4 55 4 44C4 22 24 4 50 4Z"/>` +
  `<g transform="translate(50 44) scale(0.78) translate(-50 -48)"><path fill="#ffffff" d="${LEAF}"/></g></svg>`;
const browser = await chromium.launch();
const pg = await browser.newPage();
const rgba = await pg.evaluate(async ({ svg, N }) => {
  const img = new Image();
  img.src = "data:image/svg+xml;base64," + btoa(svg);
  await img.decode();
  const c = document.createElement("canvas"); c.width = c.height = N;
  const g = c.getContext("2d"); g.drawImage(img, 0, 0, N, N);
  return Array.from(g.getImageData(0, 0, N, N).data);
}, { svg: feedbackSvg, N });
let fh = "";
for (let i = 0; i < rgba.length; i += 4) fh += [rgba[i + 3], rgba[i], rgba[i + 1], rgba[i + 2]].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
out.feedback = fh;

// Install-page copies.
fs.mkdirSync(SITE_IMG, { recursive: true });
for (const f of fs.readdirSync(SITE_IMG)) if (/^button-.*\.svg$/.test(f)) fs.unlinkSync(path.join(SITE_IMG, f));
for (const s of STATES) fs.writeFileSync(path.join(SITE_IMG, `button-${s}.svg`), toSvg(stateIcon(s, true)) + "\n");
fs.writeFileSync(path.join(SITE_IMG, "button-mixed.svg"), toSvg(mixedIcon("current", "outdated", true)) + "\n");
fs.writeFileSync(path.join(SITE_IMG, "button-uspto.svg"), toSvg(linkIcon(true)) + "\n");
fs.writeFileSync(path.join(SITE_IMG, "button-feedback.svg"), feedbackSvg + "\n");

const pi = process.argv.indexOf("--preview");
if (pi > 0) {
  const large = { state_none: toSvg(stateIcon("none", true)), state_current: toSvg(stateIcon("current", true)),
    state_attention: toSvg(stateIcon("attention", true)), state_outdated: toSvg(stateIcon("outdated", true)),
    state_withdrawn: toSvg(stateIcon("withdrawn", true)), state_unknown: toSvg(stateIcon("unknown", true)),
    mixed_current_outdated: toSvg(mixedIcon("current", "outdated", true)),
    mixed_attention_withdrawn: toSvg(mixedIcon("attention", "withdrawn", true)), uspto: toSvg(linkIcon(true)) };
  const show = [["state_none", "no form"], ["state_current", "green"], ["state_attention", "yellow"],
    ["state_outdated", "red"], ["state_withdrawn", "no longer used"], ["state_unknown", "grey ?"],
    ["mixed_current_outdated", "mixed"], ["mixed_attention_withdrawn", "mixed 2"], ["uspto", "USPTO forms"], ["feedback", "Feedback"]];
  const html = `<body style="margin:12px;font:13px sans-serif;background:#f0f0f0"><table>` +
    show.map(([k, l]) => `<tr><td style="padding:4px 12px">${l}</td>` +
      `<td><canvas data-hex="${out[k]}" width="20" height="20"></canvas></td>` +
      `<td style="background:#fff;padding:4px"><canvas data-hex="${out[k]}" width="20" height="20"></canvas></td>` +
      `<td style="padding:4px"><canvas data-hex="${out[k]}" width="20" height="20" style="width:120px;height:120px;image-rendering:pixelated"></canvas></td>` +
      `<td style="padding:4px">${large[k] ? large[k].replace(/width="40" height="40"/, 'width="120" height="120"') : ""}</td></tr>`).join("") +
    `</table></body>`;
  await pg.setContent(html);
  await pg.evaluate(() => {
    for (const c of document.querySelectorAll("canvas")) {
      const hex = c.dataset.hex, g = c.getContext("2d"), d = g.createImageData(20, 20);
      for (let i = 0; i < 400; i++) {
        const h = hex.substr(i * 8, 8);
        d.data[i * 4 + 3] = parseInt(h.substr(0, 2), 16); d.data[i * 4] = parseInt(h.substr(2, 2), 16);
        d.data[i * 4 + 1] = parseInt(h.substr(4, 2), 16); d.data[i * 4 + 2] = parseInt(h.substr(6, 2), 16);
      }
      g.putImageData(d, 0, 0);
    }
  });
  await pg.screenshot({ path: process.argv[pi + 1], fullPage: true });
}
await browser.close();

let js = `/* brand-icons.js — Kolslaw USPTO Form Status Checker (core)
 *
 * GENERATED by scripts/make-brand-icons.mjs. Do not edit by hand.
 * 20x20 ARGB hex (4 bytes per pixel, rows top to bottom) for every toolbar
 * icon: state_<result> (form page + USPTO badge), mixed_<best>_<worst>,
 * uspto (open uspto.gov, with the badge) and feedback (the Kolslaw mark in a
 * bubble). The Kolslaw mark appears only on state_none and feedback, never
 * with a result.
 *
 * ES5 only: also runs inside the Acrobat JavaScript interpreter.
 */
(function (root) {
  "use strict";
  var NS = (typeof KOLSLAW !== "undefined" && KOLSLAW) ? KOLSLAW
    : (root.KOLSLAW = root.KOLSLAW || {});
  var ICONS = {
`;
js += Object.entries(out).map(([k, v]) => `    ${k}: "${v}"`).join(",\n");
js += `
  };
  NS.BRAND_ICONS = ICONS;
  if (typeof module !== "undefined" && module.exports) module.exports = { BRAND_ICONS: ICONS };
})(this);
`;
fs.writeFileSync(OUT, js);
console.log("wrote", OUT, Object.keys(out).length, "icons");
