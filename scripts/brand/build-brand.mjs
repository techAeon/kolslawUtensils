// Builds the Kolslaw brand assets in site/assets/brand/ from the master mark
// (site/assets/img/kolslaw_mark.svg) and the brand typeface (Jost).
//   npm run brand          SVGs only (needs devDependencies: opentype.js, @fontsource/jost)
//   npm run brand -- --png also PNG/ICO files (needs Playwright with Chromium installed)
// The brand guide explains every file this writes. Edit values here, not in the outputs.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import opentype from "opentype.js";
import {leafK} from "./leaf-k.mjs";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const out = join(root, "site/assets/brand");
const tokens = JSON.parse(readFileSync(join(out, "tokens.json"), "utf8"));
const C = {green: tokens.color.green["700"], ink: tokens.color.neutral.ink, black: "#000000", white: "#ffffff"};
const n = v => +v.toFixed(2);

// ---- Marks -------------------------------------------------------------
// Full mark: the master artwork, cropped tight to the ring (viewBox = ring bounds).
const master = readFileSync(join(root, "site/assets/img/kolslaw_mark.svg"), "utf8");
const FULL_D = master.match(/\sd="([^"]+)"/)[1];
const FULL_BOX = [85.74, 83.71, 488, 488];
const mark = {
  full: color => ({box: FULL_BOX, body: `<path fill="${color}" d="${FULL_D}"/>`}),
  reduced: color => simplified(color, {ring: 10, scale: 0.94, nodes: [0.16, 0.4, 0.62, 0.81], tipAt: 0.84, sw: 3.4, lenBase: 27, lenTip: 15, spreadTop: 0.65}),
  micro: (color, fg = C.white) => ({box: [0, 0, 100, 100], body: `<circle cx="50" cy="50" r="50" fill="${color}"/>${microSprig(fg)}`}),
};

// One olive leaf, slim and pointed like the master's, symmetric about its midrib (base at 0,0,
// tip at 0,-1), so every copy is identical whichever side of the stem it sits on. Every
// simplified mark and icon uses only this leaf.
const UNIT_LEAF = [[0, 0], [[0.1, -0.07], [0.18, -0.22], [0.18, -0.4]], [[0.18, -0.58], [0.07, -0.82], [0, -1]],
  [[-0.07, -0.82], [-0.18, -0.58], [-0.18, -0.4]], [[-0.18, -0.22], [-0.1, -0.07], [0, 0]]];
function leafPath(x, y, deg, len, mirror = false) {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const T = ([u, v]) => { u *= len * (mirror ? -1 : 1); v *= len; return `${n(x + u * c - v * s)} ${n(y + u * s + v * c)}`; };
  return "M" + T(UNIT_LEAF[0]) + UNIT_LEAF.slice(1).map(seg => "C" + seg.map(T).join(" ")).join("") + "Z";
}

// Simplified sprig on a 100 x 100 grid: one leaf drawing, never mirrored and all the same size, in pairs on a curved stem, every leaf
// rooted on the stem's centre line. The stem keeps the master's curve (diagonal below, bending
// upright at the tip): the apostrophe of O'Leary.
const STEM = [[32, 78.5], [47, 63], [60, 40], [54, 20]];
// Micro mark (19 px and below): the same leaf alone, no stem, leaning like the stem's top half.
const LEAF_D = leafPath(40, 77, 28, 68);
// Micro: that leaf, large, on a short stem that curves the opposite way to the leaf's lean.
const microSprig = fg => `<path d="M43 72Q33 76 30 88" fill="none" stroke="${fg}" stroke-width="5.5" stroke-linecap="round"/><path fill="${fg}" d="${LEAF_D}"/>`;
function simplified(color, o) {
  const [P0, P1, P2, P3] = STEM;
  const at = t => [0, 1].map(k => (1 - t) ** 3 * P0[k] + 3 * (1 - t) ** 2 * t * P1[k] + 3 * (1 - t) * t * t * P2[k] + t ** 3 * P3[k]);
  const angle = t => {
    const [dx, dy] = [0, 1].map(k => 3 * (1 - t) ** 2 * (P1[k] - P0[k]) + 6 * (1 - t) * t * (P2[k] - P1[k]) + 3 * t * t * (P3[k] - P2[k]));
    return Math.atan2(dx, -dy) * 180 / Math.PI;
  };
  const tipT = o.tipAt || 0.86;
  let d = "";
  o.nodes.forEach((t, i) => {
    const [x, y] = at(t), a = angle(t), len = o.lenBase + (o.lenTip - o.lenBase) * (i / (o.nodes.length - 1 || 1));
    const k = 1 - (1 - (o.spreadTop || 1)) * (i / (o.nodes.length - 1 || 1));   // pairs close up towards the tip
    d += leafPath(x, y, a + (o.spreadR || 60) * k, len) + leafPath(x, y, a - (o.spreadL || 45) * k, len);
  });
  if (o.tipLen) d += leafPath(...at(tipT), angle(tipT), o.tipLen);
  const fg = o.disc || o.bare ? (o.fg || color) : color;
  const stemD = "M" + Array.from({length: 21}, (_, i) => at(i * tipT / 20).map(n).join(" ")).join("L");
  const sprig = `<path d="${stemD}" fill="none" stroke="${fg}" stroke-width="${o.sw}" stroke-linecap="round" stroke-linejoin="round"/><path fill="${fg}" d="${d}"/>`;
  const sprigG = o.scale ? `<g transform="translate(50 50) scale(${o.scale}) translate(-50 -50)">${sprig}</g>` : sprig;
  if (o.bare) return {box: [0, 0, 100, 100], body: sprigG};
  const base = o.disc ? `<circle cx="50" cy="50" r="50" fill="${color}"/>`
    : `<circle cx="50" cy="50" r="${50 - (o.ring || 13) / 2}" fill="none" stroke="${color}" stroke-width="${o.ring || 13}"/>`;
  return {box: [0, 0, 100, 100], body: base + sprigG};
}

// Filing Receipt Logger app icon: a torn-off receipt on a Kolslaw Green square, ticked with the
// brand leaf. The tick's short arm is the leaf's stem. 32 px and below drop the text lines and sit
// on whole pixels.
function filingApp(px) {
  const small = px <= 32;
  const [x, y, w, h, teeth, cut] = small ? [18.75, 6.25, 62.5, 81.25, 3, 11] : [22, 12, 56, 76, 4, 8];
  let paper = `M${x} ${y + 3}Q${x} ${y} ${x + 3} ${y}H${x + w - 3}Q${x + w} ${y} ${x + w} ${y + 3}V${y + h}`;
  for (let i = 1; i <= teeth * 2; i++) paper += `L${n(x + w - i * w / teeth / 2)} ${y + h - (i % 2 ? cut : 0)}`;
  const [tx, ty, arm, len, sw] = small ? [44, 66, 12, 48, 8.5] : [45, 73, 11, 40, 5];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="16" fill="${C.green}"/><path fill="${C.white}" d="${paper}Z"/>` +
    (small ? "" : `<path d="M33 26H67M33 37H55" stroke="${tokens.color.green["400"]}" stroke-width="5" stroke-linecap="round"/>`) +
    `<path d="M${n(tx - arm)} ${n(ty - arm)}Q${n(tx - arm * 0.3)} ${n(ty - arm * 0.75)} ${tx} ${ty}" fill="none" stroke="${C.green}" stroke-width="${sw}" stroke-linecap="round"/>` +
    `<path fill="${C.green}" d="${leafPath(tx - sw * 0.1, ty + sw * 0.4, 38, len)}"/></svg>\n`;
}

// Filing Checklist app icon: a clipboard whose last row is ticked with the brand leaf. 32 px and
// below keep only the clipboard and the leaf tick.
function checklistApp(px) {
  const small = px <= 32, [x, y, w, h] = small ? [18.75, 12.5, 62.5, 81.25] : [22, 17, 56, 71];
  const [tx, ty, arm, len, sw] = small ? [44, 80, 12, 48, 8.5] : [45, 80, 10, 36, 5];
  const row = y => `M31 ${y}l3.5 3.5l6-7M48 ${y}H69`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="16" fill="${C.green}"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${C.white}"/>` +
    `<rect x="${small ? 34.375 : 37}" y="${small ? 6.25 : 10}" width="${small ? 31.25 : 26}" height="${small ? 12.5 : 14}" rx="4" fill="${tokens.color.green["300"]}" stroke="${C.green}" stroke-width="${small ? 0 : 3}"/>` +
    (small ? "" : `<path d="${row(36)}${row(49)}" fill="none" stroke="${tokens.color.green["400"]}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`) +
    `<path d="M${n(tx - arm)} ${n(ty - arm)}Q${n(tx - arm * 0.3)} ${n(ty - arm * 0.75)} ${tx} ${ty}" fill="none" stroke="${C.green}" stroke-width="${sw}" stroke-linecap="round"/>` +
    `<path fill="${C.green}" d="${leafPath(tx - sw * 0.1, ty + sw * 0.4, 38, len)}"/></svg>\n`;
}

// ---- Wordmark ----------------------------------------------------------
// KOLSLAW in Jost Medium, tracked +200 (0.2 em), as on kolslaw.com. Converted to outlines.
const font = w => opentype.parse(readFileSync(require.resolve(`@fontsource/jost/files/jost-latin-${w}-normal.woff`)).buffer);
const jost = {300: font(300), 400: font(400), 500: font(500)};
const CAP = jost[500].tables.os2.sCapHeight / jost[500].unitsPerEm;
const pathData = cmds => cmds.map(c => c.type === "Z" ? "Z"
  : c.type + [c.x1, c.y1, c.x2, c.y2, c.x, c.y].filter(v => v !== undefined).map(n).join(" ")).join("");
function text(str, {size, weight = 500, track = 0.2, x = 0, baseline = 0, color}) {
  baseline = Math.round(baseline * 100) / 100;
  const f = jost[weight];
  let d = "", cx = Math.round(x * 100) / 100;
  x = cx;
  for (const ch of str) {
    const g = f.charToGlyph(ch);
    d += pathData(g.getPath(cx, baseline, size).commands);
    cx += g.advanceWidth / f.unitsPerEm * size + track * size;
  }
  return {svg: `<path fill="${color}" d="${d}"/>`, width: cx - x - track * size};
}

// ---- Lockups -----------------------------------------------------------
// Unit F = wordmark font size. Mark diameter = 28/15 F, gap = 10/15 F (the kolslaw.com header).
// The wordmark's cap height is centred on the mark's horizontal axis.
function horizontal({markColor, textColor, descriptor, pc}) {
  const F = 100, D = F * 28 / 15, gap = F * 10 / 15, base = D / 2 + CAP * F / 2;
  const m = mark.full(markColor);
  const s = D / m.box[2];
  let parts = `<g transform="translate(0 0) scale(${n(s)}) translate(${-m.box[0]} ${-m.box[1]})">${m.body}</g>`;
  const word = text("KOLSLAW", {size: F, x: D + gap, baseline: base, color: textColor});
  parts += word.svg;
  let right = D + gap + word.width;
  if (pc) {
    const sup = text("P.C.", {size: F * 0.6, weight: 300, track: 0.1, x: right + F * 0.2 + F * 2 / 15, baseline: base - F * 0.45, color: pc});
    parts += sup.svg; right += F * 0.2 + F * 2 / 15 + sup.width;
  }
  if (descriptor) {
    const rx = right + F * 0.55;
    parts += `<rect x="${n(rx)}" y="${n(base - CAP * F * 1.25)}" width="${n(F * 0.04)}" height="${n(CAP * F * 1.5)}" fill="${descriptor}"/>`;
    const d = text("UTENSILS", {size: F, weight: 400, x: rx + F * 0.55, baseline: base, color: descriptor});
    parts += d.svg; right = rx + F * 0.55 + d.width;
  }
  return svg([0, 0, n(right), n(D)], parts);
}
function stacked({markColor, textColor, descriptor}) {
  const F = 100, D = F * 3.2, gap = F * 0.55;
  const word = text("KOLSLAW", {size: F, color: textColor});
  const sub = descriptor ? text("UTENSILS", {size: F * 0.62, weight: 400, track: 0.35, color: descriptor}) : null;
  const W = Math.max(D, word.width, sub ? sub.width : 0);
  const m = mark.full(markColor), s = D / m.box[2];
  let parts = `<g transform="translate(${n((W - D) / 2)} 0) scale(${n(s)}) translate(${-m.box[0]} ${-m.box[1]})">${m.body}</g>`;
  let y = D + gap + CAP * F;
  parts += text("KOLSLAW", {size: F, x: (W - word.width) / 2, baseline: y, color: textColor}).svg;
  if (sub) { y += F * 0.5 + CAP * F * 0.62; parts += text("UTENSILS", {size: F * 0.62, weight: 400, track: 0.35, x: (W - sub.width) / 2, baseline: y, color: descriptor}).svg; }
  return svg([0, 0, n(W), n(y)], parts);
}
// ---- Leaf K (secondary logo) -------------------------------------------
// A standalone mark. The KOLSLAW wordmark keeps its own sans-serif K.
const kMark = color => {
  const k = leafK();
  return {box: [n(k.left), 0, n(k.right - k.left), 100], body: `<path fill="${color}" d="${k.d}"/>`};
};
const kIcon = (round = false) => {
  const k = leafK(), s = 0.64;
  return svg([0, 0, 100, 100], (round ? `<circle cx="50" cy="50" r="50" fill="${C.green}"/>` : `<rect width="100" height="100" rx="16" fill="${C.green}"/>`)
    + `<path fill="${C.white}" transform="translate(${n(50 - (k.left + k.right) / 2 * s)} ${n(50 - 50 * s)}) scale(${s})" d="${k.d}"/>`);
};
const svg = (box, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(" ")}">${body}</svg>\n`;
const markSvg = m => svg(m.box, m.body);

// ---- tokens.css ----------------------------------------------------------
function tokensCss(t) {
  const L = [];
  const add = (prefix, obj) => { for (const [k, v] of Object.entries(obj)) if (!k.startsWith("$")) L.push(`  --kl-${prefix}${k}: ${v};`); };
  add("green-", t.color.green); add("", t.color.neutral); add("", t.color.status);
  add("font-", t.font); add("size-", t.size); add("tracking-", t.tracking); add("radius-", t.radius); add("space-", t.space); add("", t.layout);
  return `/* Kolslaw design tokens. GENERATED from tokens.json by \`npm run brand\`: edit tokens.json, not this file.
   Use the semantic names (--kl-brand, --kl-text, ...) in components; the scale is for building them. */
:root {
${L.join("\n")}

  /* Semantic roles */
  --kl-brand: var(--kl-green-700);
  --kl-brand-hover: var(--kl-green-800);
  --kl-brand-soft: var(--kl-green-100);
  --kl-accent: var(--kl-green-600);
  --kl-text: var(--kl-ink);
  --kl-text-muted: var(--kl-slate);
  --kl-surface: var(--kl-base);
  --kl-surface-alt: var(--kl-mist);
  --kl-border: rgba(45, 90, 27, 0.14);
  --kl-border-warm: rgba(30, 28, 20, 0.1);
  --kl-focus: var(--kl-green-600);
  --kl-on-brand: var(--kl-white);
}
`;
}
writeFileSync(join(out, "tokens.css"), tokensCss(tokens));

// ---- Write -------------------------------------------------------------
const files = {};
const schemes = {
  green: {markColor: C.green, textColor: C.ink, descriptor: C.green, pc: C.green},
  mono: {markColor: C.green, textColor: C.green, descriptor: C.green, pc: C.green},
  black: {markColor: C.black, textColor: C.black, descriptor: C.black, pc: C.black},
  white: {markColor: C.white, textColor: C.white, descriptor: C.white, pc: C.white},
};
for (const [name, c] of Object.entries(schemes)) {
  const fill = c.markColor;
  files[`logo/kolslaw-mark-${name}.svg`] = markSvg(mark.full(fill));
  files[`logo/kolslaw-mark-reduced-${name}.svg`] = markSvg(mark.reduced(fill));
  files[`logo/kolslaw-mark-micro-${name}.svg`] = markSvg(mark.micro(fill, name === "white" ? C.green : C.white));
  files[`logo/kolslaw-k-${name}.svg`] = markSvg(kMark(fill));
  files[`logo/kolslaw-horizontal-${name}.svg`] = horizontal({...c, pc: undefined, descriptor: undefined});
  files[`logo/kolslaw-pc-horizontal-${name}.svg`] = horizontal({...c, descriptor: undefined});
  files[`logo/kolslaw-utensils-horizontal-${name}.svg`] = horizontal({...c, pc: undefined});
  files[`logo/kolslaw-stacked-${name}.svg`] = stacked({...c, descriptor: undefined});
  files[`logo/kolslaw-utensils-stacked-${name}.svg`] = stacked(c);
}
files["logo/kolslaw-k-icon.svg"] = kIcon();
files["logo/kolslaw-k-icon-round.svg"] = kIcon(true);
files["logo/filing-logger-icon.svg"] = filingApp(128);
files["logo/filing-checklist-icon.svg"] = checklistApp(128);
mkdirSync(join(out, "logo"), {recursive: true});
for (const [f, s] of Object.entries(files)) writeFileSync(join(out, f), s);
writeFileSync(join(root, "site/favicon.svg"), files["logo/kolslaw-mark-reduced-green.svg"]); // SVG favicon = reduced mark
const extensions = [["filing-logger", filingApp], ["filing-checklist", checklistApp]];
for (const [dir, icon] of extensions) {
  const extension = join(root, dir, "extension");
  writeFileSync(join(extension, "img/icon.svg"), icon(128));
  writeFileSync(join(extension, "img/kolslaw.svg"), files["logo/kolslaw-horizontal-green.svg"]);
  writeFileSync(join(extension, "tokens.css"), tokensCss(tokens)); // an extension cannot load the site's copy
}
console.log(`Wrote ${Object.keys(files).length} SVGs to site/assets/brand/logo/`);

if (process.argv.includes("--png")) {
  const {chromium} = require("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  mkdirSync(join(out, "png"), {recursive: true});
  const raster = async (svgText, w, h, file, bg = "transparent", pad = 0) => {
    const uri = "data:image/svg+xml;base64," + Buffer.from(svgText).toString("base64");
    await page.setViewportSize({width: w, height: h});
    await page.setContent(`<body style="margin:0;background:${bg}"><div style="width:${w}px;height:${h}px;display:grid;place-items:center"><img src="${uri}" style="max-width:${w - 2 * pad}px;max-height:${h - 2 * pad}px;width:100%"></div>`);
    return page.screenshot({path: join(out, file), omitBackground: bg === "transparent", clip: {x: 0, y: 0, width: w, height: h}});
  };
  // Size rules: micro <= 19 px, reduced 20-63 px, full >= 64 px.
  const pick = px => px <= 19 ? markSvg(mark.micro(C.green)) : px <= 63 ? markSvg(mark.reduced(C.green)) : markSvg(mark.full(C.green));
  const icoParts = [];
  for (const px of [16, 32, 48]) icoParts.push([px, await raster(pick(px), px, px, `png/favicon-${px}.png`)]);
  await raster(markSvg(mark.full(C.green)), 180, 180, "png/apple-touch-icon.png", tokens.color.neutral.base, 18);
  await raster(markSvg(mark.full(C.green)), 512, 512, "png/kolslaw-mark-512.png");
  await raster(files["logo/kolslaw-k-green.svg"], 512, 512, "png/kolslaw-k-512.png");
  await raster(files["logo/kolslaw-k-icon.svg"], 512, 512, "png/kolslaw-k-icon-512.png");
  // Office add-in icons (manifest IconUrl / HighResolutionIconUrl and ribbon 16/32/80).
  for (const px of [16, 32, 64, 80, 128]) await raster(pick(px), px, px, `png/addin-icon-${px}.png`);
  await raster(files["logo/kolslaw-horizontal-green.svg"], 1200, 300, "png/kolslaw-horizontal-1200.png", "transparent", 20);
  await raster(files["logo/kolslaw-utensils-horizontal-green.svg"], 1600, 300, "png/kolslaw-utensils-horizontal-1600.png", "transparent", 20);
  await browser.close();
  // favicon.ico with PNG-compressed entries (supported by every current browser).
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(icoParts.length, 4);
  let offset = 6 + 16 * icoParts.length; const dir = [];
  for (const [px, buf] of icoParts) {
    const e = Buffer.alloc(16); e.writeUInt8(px, 0); e.writeUInt8(px, 1); e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(buf.length, 8); e.writeUInt32LE(offset, 12); offset += buf.length; dir.push(e);
  }
  writeFileSync(join(out, "png/favicon.ico"), Buffer.concat([head, ...dir, ...icoParts.map(p => p[1])]));
  console.log("Wrote PNG and ICO files to site/assets/brand/png/");

  // ---- Word ribbon icons (word/icon-*.png) -------------------------------
  // Command icons are drawn on a 16 px grid with 1 px strokes on half-pixel centres, then scaled
  // whole: 16 px = 1 px stroke, 32 px = 2 px, 80 px = 5 px. Lines Green 800, one accent in Green 500.
  const LINE = tokens.color.green["800"], ACC = tokens.color.green["500"];
  const st = (d, c = LINE) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"/>`;
  const command = {
    convert: st("M2.5 5.5H13M10.5 3L13 5.5L10.5 8") + st("M13.5 10.5H3M5.5 8L3 10.5L5.5 13", ACC),
    copy: st("M1.5 11.5V1.5H10.5V3.5") + `<rect x="4.5" y="4.5" width="10" height="10" rx="1" fill="#fff" stroke="${LINE}"/>` + st("M7 12.5V7.5L9.5 10L12 7.5V12.5", ACC),
    options: st("M1.5 3.5H14.5M1.5 8H14.5M1.5 12.5H14.5") + [[5.5, 3.5], [10.5, 8], [6.5, 12.5]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.5" fill="#fff" stroke="${ACC}"/>`).join(""),
    tc: st("M11.5 6V1.5H2.5V14.5H7M4.5 4.5H9.5M4.5 7.5H8.5M4.5 10.5H6.5") + `<path d="M8.5 14.5L9 12L13.5 7.5L15 9L10.5 13.5Z" fill="${ACC}" stroke="${ACC}" stroke-width="1" stroke-linejoin="round"/>`,
    uspto: st("M4.5 2.5H2.5V13.5H4.5M11.5 2.5H13.5V13.5H11.5") + st("M5.5 4V8.5Q5.5 11.5 8 11.5Q10.5 11.5 10.5 8.5V4", ACC),
    tools: st("M9.5 1.5H2.5V14.5H13.5V5.5ZM9.5 1.5V5.5H13.5M9.5 9H11.5M9.5 12.5H11.5") + st("M4.5 9L5.5 10L7.5 8M4.5 12.5L5.5 13.5L7.5 11.5", ACC),
    snippets: `<rect x="1.5" y="3.5" width="13" height="9" rx="1" fill="none" stroke="${LINE}"/>` + st("M3.5 6.5H12.5") + st("M3.5 9.5H8.5M10.5 8V11", ACC),
  };
  const iconSvg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="geometricPrecision">${body}</svg>`;
  const rasterTo = async (svgText, px, file) => {
    const uri = "data:image/svg+xml;base64," + Buffer.from(svgText).toString("base64");
    const pg = await (await chromium.launch()).newPage();
    await pg.setViewportSize({width: px, height: px});
    await pg.setContent(`<body style="margin:0"><img src="${uri}" style="width:${px}px;height:${px}px;display:block">`);
    await pg.screenshot({path: file, omitBackground: true, clip: {x: 0, y: 0, width: px, height: px}});
    await pg.context().browser().close();
  };
  // TC Converter app icon: the sprig between double brackets [[ ]], on a Kolslaw Green square.
  const tcApp = px => {
    const sprigOpts = px <= 19 ? {nodes: [0.4], sw: 10, lenBase: 30, lenTip: 30, tipLen: 28, wide: 0.62, spreadR: 60, spreadL: 38}
      : {nodes: [0.2, 0.5, 0.78], tipAt: 0.82, sw: 5, lenBase: 32, lenTip: 20, spreadTop: 0.65};
    const sprig = simplified(C.white, {bare: true, fg: C.white, ...sprigOpts}).body;
    const w = px <= 19 ? 1 : 0.75; // bracket stroke on the 16 grid
    const br = `M3 3H1.5V13H3M5 3H3.5V13H5M11 3H12.5V13H11M13 3H14.5V13H13`;
    return iconSvg(`<rect width="16" height="16" rx="2.5" fill="${C.green}"/>` +
      `<path d="${br}" fill="none" stroke="${C.white}" stroke-width="${w}" stroke-linecap="square"/>` +
      (px <= 19 ? `<g transform="translate(2.4 2.4) scale(0.112)">${microSprig(C.white)}</g>` : `<g transform="translate(1.6 1.9) scale(0.135)">${sprig}</g>`));
  };
  const word = join(root, "word");
  for (const px of [16, 32, 80]) {
    for (const [name, body] of Object.entries(command)) await rasterTo(iconSvg(body), px, join(word, `icon-${name}-${px}.png`));
    await rasterTo(pick(px), px, join(word, `icon-${px}.png`));
    await rasterTo(tcApp(px), px, join(word, `icon-tcapp-${px}.png`));
  }
  for (const [dir, icon] of extensions) for (const px of [16, 32, 48, 128]) await rasterTo(icon(px), px, join(root, dir, `extension/img/icon-${px}.png`));
  for (const px of [64, 128]) await rasterTo(tcApp(px), px, join(out, `png/tc-converter-icon-${px}.png`));
  writeFileSync(join(out, "logo/tc-converter-icon.svg"), tcApp(32) + "\n");
  console.log("Wrote Word ribbon icons to word/");
}
