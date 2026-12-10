#!/usr/bin/env node
/* live-forms-check.mjs — test the checker against the REAL forms on
 * https://www.uspto.gov/patents/apply/forms
 *
 * Downloads every PDF linked from the forms page, extracts each page's text
 * (pdf.js, with XFA support, as a stand-in for Acrobat's word extraction),
 * runs the same core the plugin runs (identifyForms + evaluateDocument)
 * against a freshly scraped manifest, and writes a report.
 *
 * Two passes:
 *  1. against the manifest from the forms PAGE alone, which shows where the
 *     page's "Updated" date differs from the revision printed on the PDF;
 *  2. against that manifest plus the printed revisions of the PDFs
 *     (addPdfRevisions), which is what ships. Every PDF USPTO serves must
 *     come out CURRENT or UNKNOWN there; any OUTDATED fails the run.
 *
 * Usage (needs network access to uspto.gov and `npm i pdfjs-dist`):
 *   node scripts/live-forms-check.mjs --manifest live.json --out report-dir \
 *        [--write-manifest merged.json] [--no-fail]
 * Runs in GitHub Actions: .github/workflows/uspto-forms-live-check.yml
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const here = path.dirname(new URL(import.meta.url).pathname);
const { identifyForms, identifyPage, resolveUnreadCodes } = require(path.join(here, "../core/src/form-identifier.js"));
const { evaluateDocument } = require(path.join(here, "../core/src/status-evaluator.js"));
const { addPdfRevisions, validateManifest } = require(path.join(here, "../scraper/src/manifest.js"));
const { parseOmb } = require(path.join(here, "../core/src/omb-parser.js"));
// Same as the plugin: the approval date is read from each form's first page.
const ombFor = (pages) => (pageNums) => parseOmb(pages[pageNums[0] - 1] || "");
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");

const FORMS_PAGE = "https://www.uspto.gov/patents/apply/forms";
const UA = "Kolslaw-Form-Status-Checker live test (+https://utensils.kolslaw.com)";
const MAX_PAGES = 60;

const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const manifest = JSON.parse(fs.readFileSync(arg("--manifest", "live-manifest.json"), "utf8"));
const outDir = arg("--out", "live-check");
const only = arg("--only", null); // optional substring filter on the PDF URL
const writeManifest = arg("--write-manifest", null);
const noFail = args.includes("--no-fail");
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
      // As the plugin does; the file name is NOT passed, so a header that
      // can't be read is only rescued by its title (USPTO names every file
      // after its form, which would hide extraction problems here).
      const found = resolveUnreadCodes(identifyForms(pages), pages, manifest, null);
      r.found = found;
      r.pages = pages;
      const d = evaluateDocument(found, manifest, new Date(), ombFor(pages));
      r.pageOnlyState = d.state;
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

// Pass 2: add the revision printed on each served PDF, then re-evaluate.
const pdfRevisions = [];
for (const r of results) {
  for (const f of (r.found && r.found.forms) || []) {
    if (f.revision && f.code) {
      const omb = parseOmb(r.pages[f.pages[0] - 1] || "");
      pdfRevisions.push({ code: f.code, revision: f.revision, url: r.url, approvedThrough: omb.expiryDate });
    }
  }
}
const pageOnlyOutdated = results.filter((r) => r.forms && r.forms.some((f) => f.state === "outdated"))
  .map((r) => `${r.file}: ${r.forms.filter((f) => f.state === "outdated").map((f) => f.why).join(" ")}`);
const merged = addPdfRevisions(JSON.parse(JSON.stringify(manifest)), pdfRevisions);
const errors = validateManifest(merged);
if (errors.length) { console.error("Merged manifest invalid:\n" + errors.join("\n")); process.exit(3); }
fs.writeFileSync(path.join(outDir, "manifest-with-pdf-revisions.json"), JSON.stringify(merged, null, 2) + "\n");
if (writeManifest) fs.writeFileSync(writeManifest, JSON.stringify(merged, null, 2) + "\n");
for (const r of results) {
  if (!r.found) continue;
  const d = evaluateDocument(r.found, merged, new Date(), ombFor(r.pages));
  r.state = d.state;
  r.forms = d.items.map((i) => ({ code: i.code, printed: i.printedRevision,
    pages: i.pages, state: i.verdict.state, why: i.verdict.reasons.join(" ") }));
  delete r.found;
  delete r.pages;
}

const count = (s) => results.filter((r) => r.state === s).length;
const falseOutdated = results.filter((r) => r.forms && r.forms.some((f) => f.state === "outdated" || f.state === "withdrawn"));
const multi = results.filter((r) => r.distinctCodes && r.distinctCodes.length > 1);

const md = [];
md.push(`# Form checker vs the live USPTO forms page`);
md.push(`Run ${new Date().toISOString()} against ${FORMS_PAGE}; manifest generated ${manifest.generatedAt} (${manifest.forms.length} codes).`);
md.push(`**${results.length} PDFs: ${count("current")} current, ${count("outdated")} outdated, ${count("attention")} yellow, ${count("withdrawn")} red X, ` +
  `${count("unknown")} unknown, ${count("none")} not a form, ${count("error")} download/parse errors.**`);
md.push(`False alarms (red or red X): ${falseOutdated.length}. PDFs holding several form codes: ${multi.map((r) => r.file + " (" + r.distinctCodes.join(", ") + ")").join("; ") || "none"}.`);
md.push(`Header read on ${results.filter((r) => r.forms && r.forms.length).length} of ${results.length} PDFs (the rest are guides/instructions or print no revision).`);
md.push("");
md.push(`Where USPTO's page date and the PDF's printed revision disagree (page-only manifest would say OUTDATED): ${pageOnlyOutdated.length}`);
for (const l of pageOnlyOutdated) md.push(`- ${l}`);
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

console.log(md.slice(4, 8 + pageOnlyOutdated.length).join("\n"));
console.log("Not current after pass 2:");
for (const r of results) if (r.state !== "current") {
  console.log(`  ${r.state.padEnd(8)} ${r.file} ${(r.forms || []).map((f) => f.code + " (" + f.printed + ") " + f.state + (f.state !== "current" ? ": " + f.why : "")).join(" | ")}`);
}
if (falseOutdated.length && !noFail) {
  console.error("FAIL: " + falseOutdated.map((r) => r.file + " outdated").join(", "));
  process.exit(1);
}
