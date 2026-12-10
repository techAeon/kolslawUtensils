#!/usr/bin/env node
/* make-brand-icons.mjs — draws every toolbar icon as SVG, renders each to
 * 20x20 ARGB hex and writes core/src/brand-icons.js, plus the SVGs for the
 * install page (site/uspto-forms/img/).
 *
 * Needs Playwright (Chromium) to rasterize. The output is committed, so the
 * normal build does not need a browser. Re-run after a design change:
 *     node scripts/make-brand-icons.mjs [--preview out.png]
 *
 * Check button (Kieran, 2026-12-10): a form page with a "USPTO" badge in the
 * lower left.
 *   none       grey page, black badge, the reduced Kolslaw mark in green
 *   current    green page and badge, green check (no logo)
 *   attention  yellow page and badge, clock hands
 *   outdated   red outline and badge, red X on the page
 *   withdrawn  red outline and badge, red cross through the whole page
 *   unknown    grey page, black badge, grey "?"
 *   mixed      a second page behind, in the best result's colour; the front
 *              page shows the worst result
 * The Kolslaw mark appears ONLY on the grey "no form" icon and on Feedback:
 * never with a result.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(here, "..", "core", "src", "brand-icons.js");
const SITE_IMG = path.join(here, "..", "..", "site", "uspto-forms", "img");
const SIZE = 20;

const GREEN = "#2d5a1b"; // Kolslaw Green (brand mark only)
const LEAF = "M32 79C30 56 40 34 60 17C75 38 66 64 32 79Z"; // micro-mark leaf
// Reduced Kolslaw mark (ring + sprig on the curved stem), 100-unit grid.
const REDUCED = `<circle cx="50" cy="50" r="45" fill="none" stroke="${GREEN}" stroke-width="10"/>` +
  `<path d="M32 78.5C40 70 52 52 55 26" fill="none" stroke="${GREEN}" stroke-width="5" stroke-linecap="round"/>` +
  `<path fill="${GREEN}" d="M40.62 68.38Q47.62 79.08 59.4 71.29Q50.53 60.3 40.62 68.38ZM40.62 68.38Q49.63 59.32 39.56 49.41Q30.66 60.38 40.62 68.38ZM49.49 53.98Q57.21 61.94 65.97 53.36Q56.6 45.45 49.49 53.98ZM49.49 53.98Q55.67 44.76 45.46 37.97Q39.67 48.79 49.49 53.98ZM54.73 38.53Q62.84 43.31 68.08 34.32Q58.63 29.96 54.73 38.53ZM54.73 38.53Q57.72 29.6 47.84 26.34Q45.53 36.49 54.73 38.53ZM55.25 26.08Q59.44 19.18 51.8 14.59Q47.95 22.63 55.25 26.08Z"/>`;

// Verdict colours: [outline/mark, page fill, badge].
const C = {
  none:      { line: "#80878D", fill: "#E4E7EA", badge: "#1A1A1A" },
  unknown:   { line: "#80878D", fill: "#E4E7EA", badge: "#1A1A1A", mark: "#6B7379" },
  current:   { line: "#2E7D32", fill: "#E2F2E3", badge: "#2E7D32" },
  attention: { line: "#E09B00", fill: "#FFF3CD", badge: "#E09B00" },
  outdated:  { line: "#C62828", fill: "#FDE3E3", badge: "#C62828" },
  withdrawn: { line: "#C62828", fill: "#FDE3E3", badge: "#C62828" }
};

// Page: x 26-92, y 4-96, folded corner 20. Badge: lower left, over the page.
function page(state, o = {}) {
  const c = C[state];
  const dx = o.dx || 0, dy = o.dy || 0;
  const t = `translate(${dx} ${dy})`;
  let s = `<g transform="${t}">`;
  s += `<path d="M26 4H72L92 24V96H26Z" fill="${c.fill}" stroke="${c.line}" stroke-width="7" stroke-linejoin="round"/>`;
  s += `<path d="M70 4V26H92" fill="none" stroke="${c.line}" stroke-width="6" stroke-linejoin="round"/>`;
  // At 20 px the badge covers the bottom third, so the mark moves up.
  if (!o.backOnly) s += MICRO_MODE ? `<g transform="translate(0 -9)">${mark(state)}</g>` : mark(state);
  s += `</g>`;
  return s;
}

function mark(state) {
  const c = C[state];
  switch (state) {
    case "none": // Kolslaw mark: reduced in the large drawing, micro at 20 px (brand size rule)
      return MICRO_MODE
        ? `<circle cx="59" cy="38" r="21" fill="${GREEN}"/><g transform="translate(38 17) scale(0.42)"><path fill="#fff" d="${LEAF}"/></g>`
        : `<g transform="translate(36 15) scale(0.46)">${REDUCED}</g>`;
    case "current":
      return `<path d="M40 44L54 58L80 30" fill="none" stroke="${c.line}" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "attention":
      return `<circle cx="60" cy="42" r="19" fill="#fff" stroke="${c.line}" stroke-width="7"/>` +
        `<path d="M60 31V42L69 48" fill="none" stroke="${c.line}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`;
    case "outdated":
      return `<path d="M46 26L76 56M76 26L46 56" stroke="${c.line}" stroke-width="11" stroke-linecap="round"/>`;
    case "withdrawn": // crossed out: corner to corner, through the whole page
      return `<path d="M26 4L92 96M92 4L26 96" stroke="${c.line}" stroke-width="9" stroke-linecap="round"/>`;
    case "unknown":
      return `<text x="60" y="61" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="50" fill="${c.mark}">?</text>`;
  }
  return "";
}

function badge(state) {
  const c = C[state];
  return `<rect x="2" y="60" width="70" height="36" rx="7" fill="${c.badge}" stroke="#fff" stroke-width="3"/>` +
    `<text x="37" y="86" text-anchor="middle" textLength="60" lengthAdjust="spacingAndGlyphs" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="25" fill="#fff">USPTO</text>`;
}

let MICRO_MODE = false;
// At 20 px the badge is drawn pixel by pixel (paintBadge), so the SVG for the
// raster leaves it out; the large drawing (install page) has it as vector.
function stateIcon(state, raster) { return page(state) + (raster ? "" : badge(state)); }

// Mixed PDF: best result's page peeks out behind; the front shows the worst.
function mixedIcon(best, worst, raster) {
  return `<g transform="translate(6 -2) scale(0.92)">${page(best, { backOnly: true })}</g>` +
    `<g transform="translate(-4 6) scale(0.92)">${page(worst)}</g>` + (raster ? "" : badge(worst));
}

// 3x5 pixel letters: legible "USPTO" in a 20 px wide badge.
const FONT = {
  U: ["101", "101", "101", "101", "111"], S: ["111", "100", "111", "001", "111"],
  P: ["111", "101", "111", "100", "100"], T: ["111", "010", "010", "010", "010"],
  O: ["111", "101", "101", "101", "111"]
};
/** Paint the badge (rows 13-19, full width) into an RGBA array, in place. */
function paintBadge(rgba, color) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.substr(i, 2), 16));
  const set = (x, y, R, G, B, A) => { const i = (y * SIZE + x) * 4; rgba[i] = R; rgba[i + 1] = G; rgba[i + 2] = B; rgba[i + 3] = A; };
  for (let y = 12; y < 20; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (y === 12) { set(x, y, 255, 255, 255, 255); continue; } // white line above the badge
      const corner = (x === 0 || x === SIZE - 1) && (y === 13 || y === 19);
      set(x, y, r, g, b, corner ? 110 : 255);
    }
  }
  const word = "USPTO";
  for (let k = 0; k < word.length; k++) {
    const glyph = FONT[word[k]], x0 = k * 4 + 1;
    for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 3; gx++) {
      if (glyph[gy][gx] === "1") set(x0 + gx, 14 + gy, 255, 255, 255, 255);
    }
  }
}

const svgs = {}, rasterSvgs = {}, badgeOf = {};
const STATES = ["none", "current", "attention", "outdated", "withdrawn", "unknown"];
const RESULTS = ["withdrawn", "outdated", "unknown", "attention", "current"]; // worst -> best
for (const s of STATES) {
  svgs["state_" + s] = stateIcon(s);
  MICRO_MODE = true; rasterSvgs["state_" + s] = stateIcon(s, true); MICRO_MODE = false;
  badgeOf["state_" + s] = C[s].badge;
}
for (let w = 0; w < RESULTS.length; w++) {
  for (let b = w + 1; b < RESULTS.length; b++) {
    const k = "mixed_" + RESULTS[b] + "_" + RESULTS[w];
    svgs[k] = mixedIcon(RESULTS[b], RESULTS[w]);
    MICRO_MODE = true; rasterSvgs[k] = mixedIcon(RESULTS[b], RESULTS[w], true); MICRO_MODE = false;
    badgeOf[k] = C[RESULTS[w]].badge;
  }
}
// Feedback: the Kolslaw mark as a speech bubble.
svgs.feedback = `<path fill="${GREEN}" d="M50 4C76 4 96 22 96 44C96 66 76 84 50 84C44 84 38 83 33 81L8 96L16 72C8 64 4 55 4 44C4 22 24 4 50 4Z"/>` +
  `<g transform="translate(50 44) scale(0.78) translate(-50 -48)"><path fill="#ffffff" d="${LEAF}"/></g>`;
// USPTO forms: open in the browser (box with an arrow leaving it). Neutral slate.
svgs.uspto = `<path d="M44 14H20A8 8 0 0 0 12 22V80A8 8 0 0 0 20 88H78A8 8 0 0 0 86 80V56" fill="none" stroke="#455A64" stroke-width="9" stroke-linecap="round"/>` +
  `<path d="M60 12H88V40M86 14L46 54" fill="none" stroke="#455A64" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`;

const wrap = (body, px) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${px}" height="${px}">${body}</svg>`;

const browser = await chromium.launch();
const pg = await browser.newPage();
const out = {};
fs.mkdirSync(SITE_IMG, { recursive: true });
for (const f of fs.readdirSync(SITE_IMG)) if (/^button-.*\.svg$/.test(f)) fs.unlinkSync(path.join(SITE_IMG, f));
for (const [name, body] of Object.entries(svgs)) {
  const svg = wrap(body, SIZE);
  const rsvg = wrap(rasterSvgs[name] || body, SIZE);
  const rgba = await pg.evaluate(async ({ svg, SIZE }) => {
    const img = new Image();
    img.src = "data:image/svg+xml;base64," + btoa(svg);
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = SIZE;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, SIZE, SIZE);
    return Array.from(g.getImageData(0, 0, SIZE, SIZE).data);
  }, { svg: rsvg, SIZE });
  if (badgeOf[name]) paintBadge(rgba, badgeOf[name]);
  let hex = "";
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b, a] = rgba.slice(i, i + 4);
    hex += [a, r, g, b].map((v) => v.toString(16).padStart(2, "0").toUpperCase()).join("");
  }
  out[name] = hex;
  if (!name.startsWith("mixed_")) fs.writeFileSync(path.join(SITE_IMG, `button-${name.replace("state_", "")}.svg`), svg + "\n");
}
if (fs.existsSync(path.join(SITE_IMG, "button-none.svg"))) {
  fs.writeFileSync(path.join(SITE_IMG, "button-mixed.svg"), wrap(svgs.mixed_current_outdated, SIZE) + "\n");
}

const pi = process.argv.indexOf("--preview");
if (pi > 0) {
  const show = ["state_none", "state_current", "state_attention", "state_outdated", "state_withdrawn",
    "state_unknown", "mixed_current_outdated", "uspto", "feedback"];
  const label = { state_none: "no form", state_current: "green", state_attention: "yellow",
    state_outdated: "red", state_withdrawn: "red X", state_unknown: "grey ?",
    mixed_current_outdated: "mixed", uspto: "USPTO forms", feedback: "Feedback" };
  const html = `<body style="margin:12px;font:13px sans-serif;background:#f0f0f0"><table style="border-collapse:collapse">` +
    show.map((n) => `<tr><td style="padding:6px 12px">${label[n]}</td>` +
      `<td style="padding:6px"><img src="data:image/svg+xml;base64,${Buffer.from(wrap(svgs[n], SIZE)).toString("base64")}" style="width:20px;height:20px"></td>` +
      `<td style="padding:6px"><canvas data-hex="${out[n]}" width="20" height="20" style="width:120px;height:120px;image-rendering:pixelated"></canvas></td>` +
      `<td style="padding:6px"><img src="data:image/svg+xml;base64,${Buffer.from(wrap(svgs[n], 120)).toString("base64")}" style="width:120px;height:120px"></td></tr>`).join("") +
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
  await pg.waitForTimeout(300);
  await pg.screenshot({ path: process.argv[pi + 1], fullPage: true });
}
await browser.close();

let js = `/* brand-icons.js — Kolslaw USPTO Form Status Checker (core)
 *
 * GENERATED by scripts/make-brand-icons.mjs. Do not edit by hand.
 * 20x20 ARGB hex (4 bytes per pixel, rows top to bottom) for every toolbar
 * icon: state_<result> (form page + USPTO badge), mixed_<best>_<worst>,
 * uspto (open uspto.gov) and feedback (the Kolslaw mark in a bubble).
 * The Kolslaw mark appears only on state_none and feedback, never with a
 * result.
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
