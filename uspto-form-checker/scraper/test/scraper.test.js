/* scraper.test.js — tests for parse + manifest safety rails.
 *
 * The main fixture is the REAL rendered text of the USPTO forms page
 * (on/after Sept 16 2012), captured 2026-07. NOTE: it is a snapshot; e.g. the
 * live page listed SB/15A at 11/2026 by Dec 2026, but this file says 07/2014.
 * Tests assert against the snapshot, not the live page. If USPTO changes their page and
 * the scraper breaks, refresh this fixture from the live page and adjust
 * parse.js — see RUNBOOK.md "The form data is out of date".
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { parsePage, parsePre2012Page, combineListings, dedupeByCode, canonicalCode, htmlToText } =
  require("../src/parse.js");
const { validateManifest, buildManifest, mergeWithPrevious, MIN_FORMS_FLOOR } =
  require("../src/manifest.js");

const PAGE = fs.readFileSync(
  path.join(__dirname, "fixtures", "forms-page-after-2012.txt"), "utf8"
);
const URL1 = "https://www.uspto.gov/patents/apply/forms";

function byCode(entries, code) {
  return entries.find((e) => e.code === code);
}

/* ------------------------------------------------------------------ */
/* parsePage against the real page                                     */
/* ------------------------------------------------------------------ */

test("parsePage: parses well above the safety floor from the real page", () => {
  const entries = parsePage(PAGE, URL1);
  assert.ok(entries.length >= MIN_FORMS_FLOOR,
    `parsed ${entries.length}, floor ${MIN_FORMS_FLOOR}`);
});

test("parsePage: SB/453 — COVID-era form, listed as CURRENT with its 2021 date (doc §11 required)", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  const e = byCode(entries, "SB/453");
  assert.ok(e, "SB/453 must be present");
  assert.equal(e.currentRevision, "2021-01");
});

test("parsePage: SB/15A — decade-old date passes through unflagged (doc §11 required)", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  const e = byCode(entries, "SB/15A");
  assert.ok(e, "SB/15A must be present");
  assert.equal(e.currentRevision, "2014-07");
});

test("parsePage: non-SB/AIA prefixes — PTOL-85, PTOL-413A, PTO-2038, PTO-2326, PTO-1595, PTO-2042A", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  assert.equal(byCode(entries, "PTOL-85").currentRevision, "2026-03");
  assert.ok(byCode(entries, "PTOL-413A"));
  assert.equal(byCode(entries, "PTO-2038").currentRevision, "2023-11");
  assert.ok(byCode(entries, "PTO-2326"));
  assert.ok(byCode(entries, "PTO-1595"));
  assert.ok(byCode(entries, "PTO-2042A"), "PTO-2042a must uppercase to PTO-2042A");
});

test("parsePage: SB/08 family stays distinct — A, B, C, and Patent Center variant (doc §11 required)", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  const a = byCode(entries, "SB/08A");
  const b = byCode(entries, "SB/08B");
  const c = byCode(entries, "SB/08C");
  const pc = byCode(entries, "SB/08 – Patent Center");
  assert.ok(a && b && c && pc, "all four SB/08 variants must exist");
  assert.equal(a.currentRevision, "2015-06");
  assert.equal(b.currentRevision, "2015-06");
  assert.equal(c.currentRevision, "2025-01");
  assert.equal(pc.currentRevision, "2026-03");
});

test("parsePage: letter-run suffix SB/64PCT survives; SB/64 and SB/64A distinct", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  assert.ok(byCode(entries, "SB/64PCT"));
  assert.ok(byCode(entries, "SB/64"));
  assert.ok(byCode(entries, "SB/64A"));
});

test("parsePage: codes repeated under multiple headings dedupe to ONE entry (doc §11 required)", () => {
  const raw = parsePage(PAGE, URL1);
  for (const dup of ["SB/451", "SB/09", "AIA/22P", "SB/479B", "SB/16"]) {
    const count = raw.filter((e) => e.code === dup).length;
    assert.ok(count >= 2, `${dup} should appear multiple times pre-dedupe (got ${count})`);
  }
  const deduped = dedupeByCode(raw);
  for (const dup of ["SB/451", "SB/09", "AIA/22P", "SB/479B", "SB/16"]) {
    const count = deduped.filter((e) => e.code === dup).length;
    assert.equal(count, 1, `${dup} must dedupe to exactly 1`);
  }
});

test("parsePage: prose mentioning a code (e.g. 'Who may sign the SB/15A and SB/15B?') is not a form row", () => {
  // That prose line precedes SB/15A's real date+code pair; if it were parsed
  // as a code row we'd get phantom or mispaired entries. Assert exact revs.
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  assert.equal(byCode(entries, "SB/15A").currentRevision, "2014-07");
  assert.equal(byCode(entries, "SB/15B").currentRevision, "2014-07");
});

test("parsePage: titles are picked and are description-like, not chrome", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  const e = byCode(entries, "SB/453");
  assert.match(e.title, /COVID-19/);
  assert.doesNotMatch(e.title, /^(Updated|Code)$/);
});

test("canonicalCode: normalization table", () => {
  assert.equal(canonicalCode("SB/08a"), "SB/08A");
  assert.equal(canonicalCode("pto-2042a"), "PTO-2042A");
  assert.equal(canonicalCode("SB/08", " – Patent Center"), "SB/08 – Patent Center");
  assert.equal(canonicalCode("SB/16", " - Patent Center"), "SB/16 – Patent Center");
});

/* ------------------------------------------------------------------ */
/* manifest build + rails                                              */
/* ------------------------------------------------------------------ */

test("buildManifest + validateManifest: real page yields a valid manifest", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  const m = buildManifest(entries, [URL1]);
  assert.deepEqual(validateManifest(m), []);
  assert.equal(m.schemaVersion, 1);
});

test("RAIL 1: floor — thin parse REFUSES to publish (doc §11 required)", () => {
  assert.throws(
    () => buildManifest([{ code: "SB/453", title: "x", currentRevision: "2021-01" }], [URL1]),
    (err) => err.code === "FLOOR"
  );
});

test("RAIL 1: empty page (structure change) trips the floor", () => {
  const entries = parsePage("<html><body>We moved! Forms are now elsewhere.</body></html>", URL1);
  assert.throws(() => buildManifest(entries, [URL1]), (err) => err.code === "FLOOR");
});

test("RAIL 2: vanished code is RETAINED and reported, never silently dropped (doc §11 required)", () => {
  const entries = dedupeByCode(parsePage(PAGE, URL1));
  const fresh = buildManifest(entries, [URL1]);
  const previous = {
    schemaVersion: 1,
    generatedAt: "2026-06-01T00:00:00Z",
    sources: [URL1],
    forms: [
      ...fresh.forms,
      { code: "SB/999", title: "Hypothetical form no longer listed", currentRevision: "2020-01" }
    ]
  };
  const { manifest, vanished } = mergeWithPrevious(buildManifest(entries, [URL1]), previous);
  assert.deepEqual(vanished, ["SB/999"]);
  assert.ok(manifest.forms.find((f) => f.code === "SB/999"), "vanished code retained");
  assert.deepEqual(validateManifest(manifest), []);
});

test("validateManifest: catches duplicates, bad revisions, wrong schema version", () => {
  const bad = {
    schemaVersion: 2,
    generatedAt: "not-a-date",
    sources: [],
    forms: [
      { code: "SB/1", title: "a", currentRevision: "2021-01" },
      { code: "SB/1", title: "dup", currentRevision: "2021-01" },
      { code: "SB/2", title: "b", currentRevision: "13/2021" }
    ]
  };
  const errors = validateManifest(bad);
  assert.ok(errors.some((e) => /schemaVersion/.test(e)));
  assert.ok(errors.some((e) => /generatedAt/.test(e)));
  assert.ok(errors.some((e) => /sources/.test(e)));
  assert.ok(errors.some((e) => /duplicate/.test(e)));
  assert.ok(errors.some((e) => /currentRevision/.test(e)));
});

/* ------------------------------------------------------------------ */
/* Added Dec 2026 after running against the live USPTO pages            */
/* ------------------------------------------------------------------ */

const PRE = fs.readFileSync(path.join(__dirname, "fixtures", "forms-page-pre-2012.html"), "utf8");
const URL2 = "https://www.uspto.gov/patents/apply/forms/pre-2012-forms";

test("live-page shape: all three 'Patent Center' spellings parse (SB/30 has no dash)", () => {
  // Real rows from the main page on 2026-12-09, in its <td> markup.
  const html = `<html><body><table>
    <tr><td><a>Request for Continued Examination (RCE) Transmittal (Submitted Only via Patent Center)</a></td><td>03/2026</td><td>SB/30 Patent Center</td></tr>
    <tr><td><a>Information Disclosure Statement (IDS) Filed via Patent Center</a></td><td>03/2026</td><td>SB/08 &ndash; Patent Center</td></tr>
    <tr><td><a>Provisional Application for Patent Cover Sheet (Patent Center)</a></td><td>01/2025</td><td>SB/16 - Patent Center</td></tr>
  </table></body></html>`;
  const codes = parsePage(html, URL1).map((e) => e.code);
  assert.deepEqual(codes, ["SB/30 – Patent Center", "SB/08 – Patent Center", "SB/16 – Patent Center"]);
});

test("htmlToText: <th> cells end a line (the pre-2012 page uses <th> for data)", () => {
  assert.equal(htmlToText("<tr><th>PTO-2038</th><th>2023/11</th></tr>").split("\n").filter((l) => l.trim()).length, 2);
});

test("pre-2012 page: every dated row parses; undated and 'discontinued' rows are NOT recorded", () => {
  const e = parsePre2012Page(PRE, URL2);
  assert.equal(e.length, 99); // 101 rows on 2026-12-09, minus PTO-2042a (no date) and SB/95 (discontinued)
  assert.equal(e.find((x) => x.code === "SB/95"), undefined);
  assert.equal(e.find((x) => x.code === "PTO-2042A"), undefined);
  assert.ok(e.every((x) => x.page === "pre-2012"));
});

test("pre-2012 page: '(same as PTO-875)' suffix and lower-case suffixes canonicalize", () => {
  const e = parsePre2012Page(PRE, URL2);
  assert.equal(e.find((x) => x.code === "SB/06").currentRevision, "2025-01");
  assert.equal(e.find((x) => x.code === "SB/08").currentRevision, "2025-01");
  assert.equal(e.find((x) => x.code === "SB/64PCT").currentRevision, "2025-01");
  assert.equal(e.find((x) => x.code === "SB/03A").currentRevision, "2007-07");
  assert.equal(e.find((x) => x.code === "PTOL-85B").title,
    "Fee Transmittal (Part B) of the Notice of Allowance and Fee(s) Due form");
});

test("combineListings: a code on both pages keeps BOTH revisions; currentRevision is the main-page one", () => {
  const all = parsePage(PAGE, URL1).concat(parsePre2012Page(PRE, URL2));
  const c = combineListings(all);
  const sb36 = c.find((x) => x.code === "SB/36");
  assert.deepEqual(sb36.listed, [
    { revision: "2023-11", page: "post-2012" },
    { revision: "2009-07", page: "pre-2012" }
  ]);
  assert.equal(sb36.currentRevision, "2023-11");
  // Only on the pre-2012 page:
  const sb02 = c.find((x) => x.code === "SB/02");
  assert.equal(sb02.currentRevision, "2017-02");
  // Same code repeated under several main-page headings collapses to one listing.
  const sb16 = c.find((x) => x.code === "SB/16");
  assert.equal(sb16.listed.filter((l) => l.page === "post-2012").length, 1);
  assert.equal(new Set(c.map((x) => x.code)).size, c.length);
});

test("combined manifest from both pages validates", () => {
  const all = combineListings(parsePage(PAGE, URL1).concat(parsePre2012Page(PRE, URL2)));
  const m = buildManifest(all, [URL1, URL2]);
  assert.deepEqual(validateManifest(m), []);
});

test("validateManifest: listed[] must hold canonical revisions, a known page, and include currentRevision", () => {
  const m = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), sources: [URL1],
    forms: [
      { code: "SB/36", title: "x", currentRevision: "2023-11", listed: [{ revision: "2009-07", page: "pre-2012" }] },
      { code: "SB/37", title: "x", currentRevision: "2012-07", listed: [{ revision: "July 2012", page: "moon" }] }
    ]
  };
  const errs = validateManifest(m).join("\n");
  assert.match(errs, /forms\[0\]\.currentRevision is not one of its listed revisions/);
  assert.match(errs, /forms\[1\]\.listed\[0\]\.revision/);
  assert.match(errs, /forms\[1\]\.listed\[0\]\.page/);
});

test("CLI: both fixtures -> exit 0 and a manifest; thin pre-2012 page -> exit 3, nothing written", () => {
  const { spawnSync } = require("node:child_process");
  const os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kolslaw-scrape-"));
  const cli = path.join(__dirname, "..", "src", "index.js");
  const main = path.join(__dirname, "fixtures", "forms-page-after-2012.txt");
  const pre = path.join(__dirname, "fixtures", "forms-page-pre-2012.html");

  const out1 = path.join(dir, "m.json");
  const ok = spawnSync(process.execPath, [cli, "--from-files", main, pre, "--out", out1], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  const m = JSON.parse(fs.readFileSync(out1, "utf8"));
  assert.ok(m.forms.find((f) => f.code === "SB/36").listed.length === 2);

  const thin = path.join(dir, "thin.html");
  fs.writeFileSync(thin, "<html><body><table><tr><th>PTO-2038</th><th>2023/11</th><th>x</th></tr></table></body></html>");
  const out2 = path.join(dir, "m2.json");
  const bad = spawnSync(process.execPath, [cli, "--from-files", main, thin, "--out", out2], { encoding: "utf8" });
  assert.equal(bad.status, 3);
  assert.equal(fs.existsSync(out2), false);
});

test("pre-2012 page, live layout (Dec 2026): fillable cell 'SB06', '(same as …)' on its own line", () => {
  const { parsePre2012Page } = require("../src/parse.js");
  const text = [
    "PTO/SB/06", "(same as PTO-875)", "SB06", "2025/01", "Patent Application Fee Determination Record",
    "PTO/SB/07", "(same as PTO-1360)", "SB/07", "2007/07", "Multiple Dependent Claim Fee Calculation Sheet",
    "PTO/SB/08", "(same as PTO-1449)", "SB08 - Patent Center",
    "This Patent Center version of the SB/08 is the  RECOMMENDED  version", "2025/01",
    "Information Disclosure Statement by Applicant [2 pages].",
    "PTO/SB/02B", "SB02B", "discontinued 2007/02", "Old form",
    "PTO/SB/09", "SB09", "2025/01", "Certification and Request for Consideration"
  ].join("\n");
  const rows = parsePre2012Page(text, "x");
  assert.deepEqual(rows.map((r) => [r.code, r.currentRevision]),
    [["SB/06", "2025-01"], ["SB/07", "2007-07"], ["SB/08", "2025-01"], ["SB/09", "2025-01"]]);
});

test("addPdfRevisions: printed PDF revisions become 'pdf' listings; PDF-only codes don't 'vanish'", () => {
  const { addPdfRevisions } = require("../src/manifest.js");
  const m = { schemaVersion: 1, generatedAt: new Date().toISOString(), sources: ["x"], forms: [
    { code: "AIA/123", title: "Change of address", currentRevision: "2015-06",
      listed: [{ revision: "2015-06", page: "post-2012" }] }] };
  addPdfRevisions(m, [{ code: "AIA/123", revision: "2012-08" }, { code: "SB/30PC", revision: "2026-03", url: "https://x/sb0030pc.pdf" }]);
  assert.deepEqual(validateManifest(m), []);
  const a = m.forms.find((f) => f.code === "AIA/123");
  assert.deepEqual(a.listed.map((l) => [l.revision, l.source]), [["2015-06", undefined], ["2012-08", "pdf"]]);
  assert.ok(m.forms.find((f) => f.code === "SB/30PC"));
  const next = { schemaVersion: 1, generatedAt: new Date().toISOString(), sources: ["x"],
    forms: [{ code: "AIA/123", title: "t", currentRevision: "2015-06" }] };
  const { vanished } = mergeWithPrevious(next, m);
  assert.deepEqual(vanished, []);
});

test("addPdfRevisions keeps the PDF link and the served copy's approval date", () => {
  const { addPdfRevisions } = require("../src/manifest.js");
  const m = { schemaVersion: 1, generatedAt: new Date().toISOString(), sources: ["x"], forms: [
    { code: "SB/21", title: "Transmittal", currentRevision: "2009-07", listed: [{ revision: "2009-07", page: "post-2012" }] }] };
  addPdfRevisions(m, [{ code: "SB/21", revision: "2009-07", url: "https://x/sb0021.pdf", approvedThrough: "2027-11-30" }]);
  assert.deepEqual(validateManifest(m), []);
  assert.equal(m.forms[0].url, "https://x/sb0021.pdf");
  assert.deepEqual(m.forms[0].listed, [{ revision: "2009-07", page: "post-2012", source: "pdf", approvedThrough: "2027-11-30" }]);
});
