#!/usr/bin/env node
/* index.js — Kolslaw USPTO Form Status Checker (scraper entrypoint)
 *
 * Usage:
 *   node scraper/src/index.js --out manifest.v1.json [--previous old.json]
 *   node scraper/src/index.js --from-files page1.html page2.html --out m.json
 *
 * Exit codes (the GitHub workflow keys off these):
 *   0 = manifest written, no anomalies
 *   2 = manifest written, but codes VANISHED (retained + listed) -> open issue
 *   3 = SAFETY RAIL tripped (floor / schema) -> nothing written -> open issue
 *   4 = fetch failed -> nothing written -> open issue
 *
 * BOTH USPTO pages are scraped (doc §6/§9): forms for applications filed
 * on/after Sept 16 2012, and the separate page for those filed before.
 */
"use strict";

const fs = require("node:fs");
const { parsePage, parsePre2012Page, combineListings } = require("./parse.js");
const { validateManifest, buildManifest, mergeWithPrevious } = require("./manifest.js");

// The two source pages, each with its own parser and its own floor.
// If USPTO moves a page, update it here AND in RUNBOOK.md.
// Both URLs were checked live on 2026-12-09 (the main page links to the
// pre-2012 page from its intro: "may be accessed here").
const SOURCES = [
  { url: "https://www.uspto.gov/patents/apply/forms",
    parse: parsePage, floor: 60 },            // 126 codes on 2026-12-09
  { url: "https://www.uspto.gov/patents/apply/forms/pre-2012-forms",
    parse: parsePre2012Page, floor: 40 }      // 99 dated rows on 2026-12-09
];

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { "user-agent": "Kolslaw-Form-Status-Checker scraper (+https://utensils.kolslaw.com)" },
    signal: AbortSignal.timeout(60000)
  });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf("--out");
  const prevIdx = args.indexOf("--previous");
  const filesIdx = args.indexOf("--from-files");
  const outPath = outIdx >= 0 ? args[outIdx + 1] : "manifest.v1.json";
  const prevPath = prevIdx >= 0 ? args[prevIdx + 1] : null;

  let pages; // [{url, body}]
  try {
    if (filesIdx >= 0) {
      const files = [];
      for (let i = filesIdx + 1; i < args.length && !args[i].startsWith("--"); i++) {
        files.push(args[i]);
      }
      // Files are matched to SOURCES by position: first file = main page,
      // second file (optional) = pre-2012 page.
      pages = files.map((f, i) => ({
        url: `file://${f}`, body: fs.readFileSync(f, "utf8"), source: SOURCES[i] || SOURCES[0]
      }));
    } else {
      pages = [];
      for (const source of SOURCES) {
        pages.push({ url: source.url, body: await fetchText(source.url), source });
      }
    }
  } catch (e) {
    console.error(`FETCH FAILED: ${e.message}`);
    process.exit(4);
  }

  let entries = [];
  for (const { url, body, source } of pages) {
    const parsed = source.parse(body, url);
    console.log(`${url}: parsed ${parsed.length} form rows`);
    // Per-page floor: if ONE page's layout changes, refuse to publish rather
    // than silently publishing a manifest that is missing that page.
    if (parsed.length < source.floor) {
      console.error(
        `SAFETY RAIL: ${url} gave only ${parsed.length} rows (floor ${source.floor}). ` +
        `USPTO probably changed that page. REFUSING to publish. See RUNBOOK.md.`
      );
      process.exit(3);
    }
    entries = entries.concat(parsed);
  }
  entries = combineListings(entries);
  console.log(`After dedupe: ${entries.length} unique codes`);

  let manifest;
  try {
    manifest = buildManifest(entries, pages.map((p) => p.url));
  } catch (e) {
    console.error(e.message);
    process.exit(3);
  }

  let vanished = [];
  if (prevPath && fs.existsSync(prevPath)) {
    const previous = JSON.parse(fs.readFileSync(prevPath, "utf8"));
    ({ manifest, vanished } = mergeWithPrevious(manifest, previous));
  }

  const errors = validateManifest(manifest);
  if (errors.length) {
    console.error("SCHEMA VALIDATION FAILED — refusing to publish:");
    errors.forEach((e) => console.error("  - " + e));
    process.exit(3);
  }

  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`Wrote ${outPath} (${manifest.forms.length} forms)`);

  if (vanished.length) {
    console.error(
      `WARNING: codes vanished from all sources (RETAINED in manifest, review needed): ` +
      vanished.join(", ")
    );
    process.exit(2);
  }
}

main();
