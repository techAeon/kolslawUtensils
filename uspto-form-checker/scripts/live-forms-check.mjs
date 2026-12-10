#!/usr/bin/env node
/* live-forms-check.mjs — test the checker against the REAL forms on
 * https://www.uspto.gov/patents/apply/forms
 *
 * Downloads every PDF linked from the forms page, extracts each page's text
 * (pdf.js, with XFA support, as a stand-in for Acrobat's word extraction),
 * runs the same core the plugin runs (identifyForms + evaluateDocument)
 * against a freshly scraped manifest, and writes a report.
 *
 * Every form downloaded from USPTO's current list should come out CURRENT.
 * The run FAILS if any form comes out OUTDATED (a false alarm) or if any
 * PDF is split into several different forms (a false "mixed" result).
 * UNKNOWN results are listed for review but do not fail the run.
 *
 * Usage (needs network access to uspto.gov and `npm i pdfjs-dist`):
 *   node scripts/live-forms-check.mjs --manifest live.json --out report-dir
 * Runs in GitHub Actions: .github/workflows/uspto-forms-live-check.yml
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = path.dirname(new URL(import.meta.url).pathname);
const { identifyForms, identifyPage } = require(path.join(here, "../core/src/form-identifier.js"));
const { evaluateDocument } = require(path.join(here, "../core/src/status-evaluator.js"));
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

const FORMS_PAGE = "https://www.uspto.gov/patents/apply/forms";
const UA = "Kolslaw-Form-Status-Checker live test (+https://utensils.kolslaw.com)";
const MAX_PAGES = 60;

const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const manifest = JSON.parse(fs.readFileSync(arg("--manifest", "live-manifest.json"), "utf8"));
const outDir = arg("--out", "live-check");
const only = arg("--only", null); // optional substring filter on the PDF URL
fs.mkdirSync(outDir, { recursive: true });

async function get(url, asBuffer) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return asBuffer ? new Uint8Array(await res.arrayBuffer()) : await res.text();
    } catch (e) {
      if (attempt >= 3) throw new Error(`GET ${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

/** PDF links on the forms page, each with the code printed in its table row. */
function pdfLinks(html) {
  const links = new Map();
  const re = /href="([^"]+\.pdf)"/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let url = m[1].replace(/&amp;/g, "&");
    if (url.startsWith("/")) url = "https://www.uspto.gov" + url;
    if (!/^https:\/\/www\.uspto\.gov\//.test(url)) continue;
    if (!links.has(url)) links.set(url, null);
  }
  return [...links.keys()];
}

async function extractPages(data) {
  const doc = await pdfjs.getDocument({ data, enableXfa: true, isEvalSupported: false,
    useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  const n = Math.min(doc.numPages, MAX_PAGES);
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    pages.push(tc.items.map((it) => it.str).join(" "));
  }
  const info = { numPages: doc.numPages, xfa: !!doc.isPureXfa };
  await doc.destroy();
  return { pages, info };
}

const html = await get(FORMS_PAGE, false);
let urls = pdfLinks(html);
if (only) urls = urls.filter((u) => u.includes(only));
console.log(`${urls.length} PDF links on ${FORMS_PAGE}`);

const results = [];
let next = 0;
async function worker() {
  while (next < urls.length) {
    const url = urls[next++];
    const file = url.split("/").pop();
    const r = { file, url };
    try {
      const data = await get(url, true);
      const { pages, info } = await extractPages(data);
      Object.assign(r, info);
      const found = identifyForms(pages);
      const d = evaluateDocument(found, manifest, new Date());
      r.state = d.state;
      r.forms = d.items.map((i) => ({ code: i.code, printed: i.printedRevision,
        pages: i.pages, state: i.verdict.state, why: i.verdict.reasons.join(" ") }));
      r.unreadablePages = found.unreadablePages;
      r.mentions = found.mentions;
      r.distinctCodes = [...new Set(found.forms.map((f) => f.code))];
      r.page1Head = (pages[0] || "").slice(0, 300);
      r.page1 = identifyPage(pages[0] || "");
    } catch (e) {
      r.state = "error";
      r.error = e.message;
    }
    results.push(r);
    console.log(`${r.state.padEnd(8)} ${file} ${r.forms ? r.forms.map((f) => f.code + " (" + f.printed + ")").join(", ") : r.error || ""}`);
    if (r.state !== "current" && r.state !== "error") {
      // Enough detail in the log to debug without downloading the artifact.
      for (const f of r.forms || []) if (f.state !== "current") console.log(`    ${f.code}: ${f.why}`);
      if (r.unreadablePages && r.unreadablePages.length) console.log(`    mentions: ${r.mentions.join(", ")}`);
      console.log(`    xfa=${r.xfa} pages=${r.numPages} page1: ${JSON.stringify(r.page1Head.slice(0, 220))}`);
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
results.sort((a, b) => a.file.localeCompare(b.file));

const count = (s) => results.filter((r) => r.state === s).length;
const falseOutdated = results.filter((r) => r.forms && r.forms.some((f) => f.state === "outdated"));
const falseMixed = results.filter((r) => r.distinctCodes && r.distinctCodes.length > 1);

const md = [];
md.push(`# Form checker vs the live USPTO forms page`);
md.push(`Run ${new Date().toISOString()} against ${FORMS_PAGE}; manifest generated ${manifest.generatedAt} (${manifest.forms.length} codes).`);
md.push(`**${results.length} PDFs: ${count("current")} current, ${count("outdated")} outdated, ` +
  `${count("unknown")} unknown, ${count("none")} not a form, ${count("error")} download/parse errors.**`);
md.push(`False alarms (outdated): ${falseOutdated.length}. Single PDFs split into several forms: ${falseMixed.length}.`);
md.push("");
md.push("| PDF | Result | Forms found (revision read, pages) | Notes |");
md.push("|---|---|---|---|");
for (const r of results) {
  const forms = (r.forms || []).map((f) => `${f.code} (${f.printed}, p${f.pages[0]}${f.pages.length > 1 ? "-" + f.pages[f.pages.length - 1] : ""}) ${f.state}`).join("<br>");
  const notes = r.error ? r.error
    : r.state === "current" ? (r.xfa ? "XFA" : "")
    : [r.xfa ? "XFA" : "", r.unreadablePages && r.unreadablePages.length ? "no readable header; mentions " + r.mentions.join(", ") : "",
       (r.forms || []).filter((f) => f.state !== "current").map((f) => f.why).join(" "),
       r.state === "none" ? "page 1: " + JSON.stringify(r.page1Head.slice(0, 120)) : ""].filter(Boolean).join("; ");
  md.push(`| [${r.file}](${r.url}) | ${r.state} | ${forms} | ${notes.replace(/\|/g, "\\|")} |`);
}
fs.writeFileSync(path.join(outDir, "report.md"), md.join("\n") + "\n");
fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(results, null, 2) + "\n");
console.log(md.slice(0, 4).join("\n"));

if (falseOutdated.length || falseMixed.length) {
  console.error("FAIL: " + falseOutdated.map((r) => r.file + " outdated").concat(falseMixed.map((r) => r.file + " split into " + r.distinctCodes.join("+"))).join(", "));
  process.exit(1);
}
