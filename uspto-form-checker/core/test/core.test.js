/* core.test.js — unit tests for the Kolslaw USPTO Form Status Checker core.
 *
 * Run:  node --test core/test/   (no dependencies; uses Node's built-in runner)
 *
 * These tests encode the engineering doc's §11 requirements. If you change the
 * decision table, change the doc FIRST, then these tests, then the code.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { parseRevision, compareRevisions } = require("../src/revision-parser.js");
const { parseOmb } = require("../src/omb-parser.js");
const { identifyForm, identifyForms } = require("../src/form-identifier.js");
const { evaluate, evaluateDocument, revisionInWords } = require("../src/status-evaluator.js");

const FIX = (name) =>
  fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");

const SB453_TEXT = FIX("sb0453.txt");
const SB15A_TEXT = FIX("sb0015a.txt");

/** A minimal valid manifest for evaluator tests. */
function manifest(forms, generatedAt) {
  return {
    schemaVersion: 1,
    generatedAt: generatedAt || new Date().toISOString(),
    sources: ["https://www.uspto.gov/patents/apply/forms"],
    forms: forms
  };
}
const TODAY = new Date("2026-07-03T00:00:00Z");

/* ------------------------------------------------------------------ */
/* revision-parser: the load-bearing token                             */
/* ------------------------------------------------------------------ */

test("revision-parser: canonical table (doc §11)", () => {
  // form-printed style
  assert.equal(parseRevision("(07-14)"), "2014-07");
  assert.equal(parseRevision("(01-21)"), "2021-01");
  assert.equal(parseRevision("(07-07)"), "2007-07"); // SB/29A era
  // page "Updated" column style
  assert.equal(parseRevision("07/2014"), "2014-07");
  assert.equal(parseRevision("01/2021"), "2021-01");
  assert.equal(parseRevision("11/2023"), "2023-11");
  // variants
  assert.equal(parseRevision("01-2021"), "2021-01");
  assert.equal(parseRevision("2021-01"), "2021-01");
  assert.equal(parseRevision(" (03-26) "), "2026-03");
});

test("revision-parser: refuses to guess", () => {
  assert.equal(parseRevision("13/2021"), null);  // month 13
  assert.equal(parseRevision("garbage"), null);
  assert.equal(parseRevision(""), null);
  assert.equal(parseRevision(null), null);
  assert.equal(parseRevision("00-21"), null);    // month 0
});

test("revision-parser: comparison is lexicographic on zero-padded tokens", () => {
  assert.equal(compareRevisions("2014-07", "2014-07"), 0);
  assert.equal(compareRevisions("2014-07", "2023-11"), -1);
  assert.equal(compareRevisions("2026-03", "2023-11"), 1);
});

/* ------------------------------------------------------------------ */
/* omb-parser: Privacy Act trap + absent-OMB-is-normal                 */
/* ------------------------------------------------------------------ */

test("omb-parser: SB/453 fixture — no false match on Privacy Act 'OMB' prose (doc §11 required)", () => {
  const r = parseOmb(SB453_TEXT);
  assert.equal(r.ombNumber, null);
  assert.equal(r.expiryDate, null);
});

test("omb-parser: SB/15A fixture — also prints no OMB construct; nulls, no throw", () => {
  const r = parseOmb(SB15A_TEXT);
  assert.equal(r.ombNumber, null);
  assert.equal(r.expiryDate, null);
});

test("omb-parser: extracts a real OMB construct when present", () => {
  const text =
    "PTO/SB/06 (01-25)\nApproved for use through 01/31/2027. OMB No. 0651-0032\n" +
    "Patent Application Fee Determination Record";
  const r = parseOmb(text);
  assert.equal(r.ombNumber, "0651-0032");
  assert.equal(r.expiryDate, "2027-01-31");
});

test("omb-parser: MM/YYYY expiry gets a last-of-month day", () => {
  const r = parseOmb("Expires 07/2014. OMB Number 0651-0012");
  assert.equal(r.expiryDate, "2014-07-31");
  assert.equal(r.ombNumber, "0651-0012");
});

test("omb-parser: non-0651 numbers are not USPTO OMB numbers", () => {
  const r = parseOmb("OMB No. 1234-5678 Approved for use through 01/31/2027");
  assert.equal(r.ombNumber, null);
  // the expiry phrase is still a real construct; it may parse — but state
  // never depends on it, so we only pin the number behavior here.
});

/* ------------------------------------------------------------------ */
/* form-identifier: canonical codes, suffixes, prefixes, confidence    */
/* ------------------------------------------------------------------ */

test("form-identifier: SB/453 fixture — PTO/SB/453 normalizes to SB/453, rev 2021-01 (doc §11 required)", () => {
  const r = identifyForm(SB453_TEXT);
  assert.equal(r.code, "SB/453");
  assert.equal(r.revision, "2021-01");
  assert.equal(r.confidence, "high");
});

test("form-identifier: SB/15A fixture — suffix preserved, rev 2014-07 (doc §11 required)", () => {
  const r = identifyForm(SB15A_TEXT);
  assert.equal(r.code, "SB/15A");
  assert.equal(r.revision, "2014-07");
  assert.equal(r.confidence, "high");
});

test("form-identifier: bare page-style code (no PTO/ prefix) resolves identically", () => {
  const a = identifyForm("PTO/SB/453 (01-21) some form text");
  const b = identifyForm("SB/453 (01-21) some form text");
  assert.equal(a.code, b.code);
});

test("form-identifier: PTOL- and PTO- prefixes (doc §11 required)", () => {
  const ptol = identifyForm("PTOL-85 (03-26)\nIssue Fee Transmittal (Part B)");
  assert.equal(ptol.code, "PTOL-85");
  assert.equal(ptol.revision, "2026-03");

  const pto = identifyForm("PTO-2038 (11-23)\nCredit Card Payment Form");
  assert.equal(pto.code, "PTO-2038");
  assert.equal(pto.revision, "2023-11");

  const lower = identifyForm("PTO-2042a (01-19)\nPatent Electronic System Verification Form");
  assert.equal(lower.code, "PTO-2042A"); // uppercased canonical
});

test("form-identifier: SB/08A / SB/08B / SB/08C are three distinct codes (doc §11 required)", () => {
  const a = identifyForm("PTO/SB/08a (06-15) IDS page 1");
  const b = identifyForm("PTO/SB/08b (06-15) IDS page 2");
  const c = identifyForm("PTO/SB/08c (01-25) IDS size fee assertion");
  assert.equal(a.code, "SB/08A");
  assert.equal(b.code, "SB/08B");
  assert.equal(c.code, "SB/08C");
  assert.notEqual(a.code, b.code);
  assert.notEqual(b.code, c.code);
});

test("form-identifier: letter-run suffix like SB/64PCT survives", () => {
  const r = identifyForm("PTO/SB/64PCT (01-25) Petition for Revival of an International Application");
  assert.equal(r.code, "SB/64PCT");
});

test("form-identifier: multiple distinct codes => low confidence (combined filing guard)", () => {
  const text =
    "PTO/SB/15A (07-14) certification...\f" +
    "PTO/AIA/14 (01-22) application data sheet...\n";
  const r = identifyForm(text);
  assert.equal(r.confidence, "low");
});

test("form-identifier: same code repeated across pages stays high confidence", () => {
  const text = "PTO/SB/453 (01-21) page one...\nPTO/SB/453 (01-21) page two...";
  const r = identifyForm(text);
  assert.equal(r.confidence, "high");
  assert.equal(r.code, "SB/453");
});

test("form-identifier: non-USPTO document => none", () => {
  const r = identifyForm("This is a lease agreement between the parties dated July 1.");
  assert.equal(r.confidence, "none");
  assert.equal(r.code, null);
});

/* ------------------------------------------------------------------ */
/* status-evaluator: EVERY row of the §7.3 decision table              */
/* ------------------------------------------------------------------ */

const SB453_ID = { code: "SB/453", revision: "2021-01", confidence: "high" };
const NO_OMB = { ombNumber: null, expiryDate: null };

test("evaluator row 1a: confidence none => unknown", () => {
  const v = evaluate({ code: null, revision: null, confidence: "none" }, NO_OMB, manifest([]), TODAY);
  assert.equal(v.state, "unknown");
});

test("evaluator row 1b: confidence low => unknown", () => {
  const v = evaluate({ code: "SB/15A", revision: "2014-07", confidence: "low" }, NO_OMB, manifest([]), TODAY);
  assert.equal(v.state, "unknown");
  assert.match(v.tooltip, /Multiple form codes/);
});

test("evaluator row 2: no manifest (offline/Reader) => unknown, never current/outdated", () => {
  const v = evaluate(SB453_ID, NO_OMB, null, TODAY);
  assert.equal(v.state, "unknown");
  assert.match(v.tooltip, /unavailable/);
});

test("evaluator row 3: code not in manifest => unknown, wording never says retired/withdrawn (doc §11 required)", () => {
  const v = evaluate(SB453_ID, NO_OMB, manifest([
    { code: "SB/15A", title: "x", currentRevision: "2014-07" }
  ]), TODAY);
  assert.equal(v.state, "unknown");
  assert.match(v.tooltip, /verify on uspto\.gov/i);
  assert.doesNotMatch(v.tooltip, /retired|withdrawn|discontinued/i);
});

test("evaluator row 4: SB/453 old COVID-era date, listed with same rev => CURRENT (doc §11 required)", () => {
  const v = evaluate(SB453_ID, NO_OMB, manifest([
    { code: "SB/453", title: "COVID cert", currentRevision: "2021-01" }
  ]), TODAY);
  assert.equal(v.state, "current");
});

test("evaluator row 4: SB/15A (07-14), decade-old date, listed same rev => CURRENT (doc §11 required)", () => {
  const v = evaluate(
    { code: "SB/15A", revision: "2014-07", confidence: "high" },
    NO_OMB,
    manifest([{ code: "SB/15A", title: "Micro entity GIB", currentRevision: "2014-07" }]),
    TODAY
  );
  assert.equal(v.state, "current");
});

test("evaluator row 5: printed OLDER than listed => outdated", () => {
  const v = evaluate(
    { code: "SB/30", revision: "2019-05", confidence: "high" },
    NO_OMB,
    manifest([{ code: "SB/30", title: "RCE Transmittal", currentRevision: "2023-11" }]),
    TODAY
  );
  assert.equal(v.state, "outdated");
  assert.match(v.tooltip, /newer revision/i);
});

test("evaluator row 6: printed NEWER than listed => unknown (stale-manifest guard, doc §11 required)", () => {
  const v = evaluate(
    { code: "SB/30", revision: "2026-06", confidence: "high" },
    NO_OMB,
    manifest([{ code: "SB/30", title: "RCE Transmittal", currentRevision: "2023-11" }]),
    TODAY
  );
  assert.equal(v.state, "unknown");
  assert.match(v.tooltip, /newer than.*our data/i);
});

test("evaluator row 7: unparseable revision on either side => unknown", () => {
  const noRev = evaluate(
    { code: "SB/30", revision: null, confidence: "high" },
    NO_OMB,
    manifest([{ code: "SB/30", title: "x", currentRevision: "2023-11" }]),
    TODAY
  );
  assert.equal(noRev.state, "unknown");

  const badListed = evaluate(
    { code: "SB/30", revision: "2023-11", confidence: "high" },
    NO_OMB,
    manifest([{ code: "SB/30", title: "x", currentRevision: "eleven" }]),
    TODAY
  );
  assert.equal(badListed.state, "unknown");
});

test("evaluator: OMB data NEVER changes state (doc §4 critical rule)", () => {
  const pastOmb = { ombNumber: "0651-0031", expiryDate: "2015-01-31" }; // long past
  const v = evaluate(
    { code: "SB/15A", revision: "2014-07", confidence: "high" },
    pastOmb,
    manifest([{ code: "SB/15A", title: "x", currentRevision: "2014-07" }]),
    TODAY
  );
  assert.equal(v.state, "current"); // an expired OMB date does not demote
});

test("evaluator: stale manifest (>30 days) still evaluates but warns", () => {
  const old = new Date(TODAY.getTime() - 45 * 86400000).toISOString();
  const v = evaluate(SB453_ID, NO_OMB, manifest(
    [{ code: "SB/453", title: "x", currentRevision: "2021-01" }], old
  ), TODAY);
  assert.equal(v.state, "current");
  assert.match(v.tooltip, /out of date/i);
});

test("evaluator: schemaVersion mismatch => treated as no manifest => unknown", () => {
  const bad = { schemaVersion: 2, forms: [{ code: "SB/453", currentRevision: "2021-01" }] };
  const v = evaluate(SB453_ID, NO_OMB, bad, TODAY);
  assert.equal(v.state, "unknown");
});

test("evaluator: every verdict carries the disclaimer", () => {
  const states = [
    evaluate(SB453_ID, NO_OMB, null, TODAY),
    evaluate(SB453_ID, NO_OMB, manifest([{ code: "SB/453", title: "x", currentRevision: "2021-01" }]), TODAY),
    evaluate(SB453_ID, NO_OMB, manifest([{ code: "SB/453", title: "x", currentRevision: "2024-05" }]), TODAY)
  ];
  for (const v of states) {
    assert.match(v.tooltip, /Always confirm the current form against/);
  }
});

/* ------------------------------------------------------------------ */
/* end-to-end through the pure core (no PDF app): fixture -> verdict   */
/* ------------------------------------------------------------------ */

test("e2e: SB/15A text through identify->parseOmb->evaluate => current", () => {
  const id = identifyForm(SB15A_TEXT);
  const omb = parseOmb(SB15A_TEXT);
  const v = evaluate(id, omb, manifest([
    { code: "SB/15A", title: "Certification of Micro Entity Status (Gross Income Basis)", currentRevision: "2014-07" }
  ]), TODAY);
  assert.equal(v.state, "current");
});

test("e2e: SB/453 text against a manifest listing a hypothetical newer rev => outdated", () => {
  const id = identifyForm(SB453_TEXT);
  const v = evaluate(id, parseOmb(SB453_TEXT), manifest([
    { code: "SB/453", title: "COVID cert", currentRevision: "2024-05" }
  ]), TODAY);
  assert.equal(v.state, "outdated");
});

/* ------------------------------------------------------------------ */
/* Added Dec 2026 after checking the live USPTO pages                   */
/* ------------------------------------------------------------------ */

const { normalizeExtractedText } = require("../src/form-identifier.js");

test("form-identifier: Acrobat-style word splitting is closed up", () => {
  // getPageNthWord() can return "PTO/", "SB/", "15A", "(", "07-", "14)" as
  // separate words; the glue joins them with spaces.
  const split = "Doc Code: PTO/ SB/ 15A ( 07- 14) Approved for use through";
  assert.match(normalizeExtractedText(split), /PTO\/SB\/15A \(07-14\)/);
  const r = identifyForm(split);
  assert.equal(r.code, "SB/15A");
  assert.equal(r.revision, "2014-07");
  assert.equal(r.confidence, "high");
});

test("form-identifier: en dash in revision marker is read as a hyphen", () => {
  const r = identifyForm("PTO/SB/30 (11–23) Request for Continued Examination");
  assert.equal(r.code, "SB/30");
  assert.equal(r.revision, "2023-11");
});

test("form-identifier: cross-references without a revision do not demote confidence", () => {
  // Fee transmittals tell you to use PTO-2038; declarations point to SB/81.
  const text =
    "PTO/SB/17 (01-25) Fee Transmittal ... If paying by credit card, " +
    "use form PTO-2038. To appoint an attorney, use form PTO/SB/81.";
  const r = identifyForm(text);
  assert.equal(r.code, "SB/17");
  assert.equal(r.revision, "2025-01");
  assert.equal(r.confidence, "high");
});

test("form-identifier: the form's own header wins even if a PTOL/PTO code is matched by a later pattern", () => {
  const r = identifyForm("PTOL-85B (11-23) Part B fee transmittal ... see PTO/SB/08a");
  assert.equal(r.code, "PTOL-85B");
  assert.equal(r.confidence, "high");
});

test("form-identifier: bare codes only => unreadable, never a combined filing", () => {
  const r = identifyForm("Instructions: see PTO/SB/81 and PTO-2038 and PTO/AIA/14.");
  assert.equal(r.confidence, "unreadable");
  assert.equal(r.code, null);
});

const BOTH_PAGES = (rows) => manifest(rows);

test("evaluator: code listed on BOTH pages, form matches the pre-2012 revision => current with a pre-2012 note", () => {
  const v = evaluate(
    { code: "SB/36", revision: "2009-07", confidence: "high" },
    NO_OMB,
    BOTH_PAGES([{ code: "SB/36", title: "x", currentRevision: "2023-11",
      listed: [{ revision: "2023-11", page: "post-2012" }, { revision: "2009-07", page: "pre-2012" }] }]),
    TODAY
  );
  assert.equal(v.state, "current");
  assert.match(v.tooltip, /BEFORE September 16, 2012/);
  assert.match(v.tooltip, /2023-11/);
});

test("evaluator: code listed on both pages, form matches neither and is older than the newest => outdated", () => {
  const v = evaluate(
    { code: "SB/15A", revision: "2020-01", confidence: "high" },
    NO_OMB,
    BOTH_PAGES([{ code: "SB/15A", title: "x", currentRevision: "2026-11",
      listed: [{ revision: "2026-11", page: "post-2012" }, { revision: "2014-07", page: "pre-2012" }] }]),
    TODAY
  );
  assert.equal(v.state, "outdated");
  assert.match(v.tooltip, /2014-07 for pre-Sept-2012 applications/);
});

test("evaluator: invalid entries inside listed[] are ignored, not guessed", () => {
  const v = evaluate(
    { code: "SB/30", revision: "2023-11", confidence: "high" },
    NO_OMB,
    manifest([{ code: "SB/30", title: "x", currentRevision: "2023-11",
      listed: [{ revision: "discontinued" }, { revision: "2023-11", page: "post-2012" }] }]),
    TODAY
  );
  assert.equal(v.state, "current");
});

/* ------------------------------------------------------------------ */
/* Bugs Kieran hit in PDF-XChange (Dec 2026) + mixed PDFs              */
/* ------------------------------------------------------------------ */

// Rows as they are on the live USPTO page (Dec 2026): the recommended SB/08
// is listed ONLY as "SB/08 – Patent Center", but the PDF prints PTO/SB/08.
const IDS_MANIFEST = manifest([
  { code: "SB/08 – Patent Center", title: "IDS - Patent Center", currentRevision: "2026-03",
    listed: [{ revision: "2026-03", page: "post-2012" }] },
  { code: "SB/08A", title: "IDS page 1", currentRevision: "2015-06",
    listed: [{ revision: "2015-06", page: "post-2012" }] },
  { code: "AIA/01", title: "Declaration", currentRevision: "2012-06",
    listed: [{ revision: "2012-06", page: "post-2012" }] },
  { code: "SB/30 Patent Center", title: "RCE", currentRevision: "2023-11",
    listed: [{ revision: "2023-11", page: "post-2012" }] }
], "2026-12-09T06:17:00Z");
const DEC = new Date("2026-12-10T00:00:00Z");

test("SB/08 (03-26) matches USPTO's 'SB/08 – Patent Center' row => current", () => {
  const id = identifyForm("Doc code: IDS PTO/SB/08 (03-26) Approved for use through 11/30/2027.");
  assert.equal(id.code, "SB/08");
  const v = evaluate(id, NO_OMB, IDS_MANIFEST, DEC);
  assert.equal(v.state, "current");
});

test("a qualified row never matches a longer code (SB/08 row does not cover SB/08A)", () => {
  const v = evaluate({ code: "SB/08A", revision: "2010-01", confidence: "high" }, NO_OMB, IDS_MANIFEST, DEC);
  assert.equal(v.state, "outdated"); // SB/08a (01-10): 06/2015 is listed
});

test("AIA/01 with a cross-reference to PTO-2038 is ONE form, not a combined filing", () => {
  const page1 = "PTO/AIA/01 (06-12) Approved for use through 11/30/2027. OMB 0651-0032 " +
    "DECLARATION (37 CFR 1.63) ... (other than a check or credit card authorization form " +
    "PTO-2038 submitted for payment purposes) ... application data sheet (PTO/AIA/14 or equivalent)";
  const page2 = "Privacy Act Statement ... Office of Management and Budget (OMB) ...";
  const r = identifyForms([page1, page2]);
  assert.equal(r.forms.length, 1);
  assert.deepEqual(r.forms[0].pages, [1, 2]);
  const d = evaluateDocument(r, IDS_MANIFEST, DEC);
  assert.equal(d.state, "current");
  assert.doesNotMatch(d.message, /Multiple|combined/i);
});

test("AIA/01 whose header font does not extract => unknown 'could not read', not 'multiple'", () => {
  // What text extraction actually returns for the live aia0001.pdf header.
  const page1 = "PTO/$,$ (06-12) Approved for use through /3/20. ... Use an additional " +
    "PTO/A,$ form ... (PTO/$,$/14 or equivalent) ... form PTO-2038 submitted for payment";
  const r = identifyForms([page1]);
  assert.equal(r.forms.length, 1);
  assert.equal(r.forms[0].code, null);       // revision read, code not
  assert.equal(r.forms[0].printedRevision, "06-12");
  const d = evaluateDocument(r, IDS_MANIFEST, DEC);
  assert.equal(d.state, "unknown");
  assert.match(d.message, /could not read a form number/i);
  assert.doesNotMatch(d.message, /Multiple|combined/i);
});

test("mixed PDF: each form gets its own line with pages and the revision read", () => {
  const pages = [
    "PTO/SB/08 (03-26) IDS page one", "PTO/SB/08 (03-26) IDS page two",
    "PTO/SB/08a (01-10) old IDS", "PTO/AIA/01 (06-12) Declaration", "Privacy Act Statement"
  ];
  const r = identifyForms(pages);
  assert.deepEqual(r.forms.map((f) => [f.code, f.printedRevision, f.pages.join(",")]), [
    ["SB/08", "03-26", "1,2"], ["SB/08A", "01-10", "3"], ["AIA/01", "06-12", "4,5"]
  ]);
  const d = evaluateDocument(r, IDS_MANIFEST, DEC);
  assert.equal(d.state, "outdated"); // worst wins
  assert.deepEqual(d.items.map((i) => i.verdict.state), ["current", "outdated", "current"]);
  assert.match(d.message, /PTO\/SB\/08 \(pages 1-2\)/);
  assert.match(d.message, /Revision read from the form: 03-26 = March 2026/);
  assert.match(d.message, /PTO\/SB\/08A \(page 3\)/);
  assert.match(d.message, /Revision read from the form: 01-10 = January 2010/);
  assert.equal(d.summary, "3 USPTO forms found");
});

test("evaluateDocument: all current => current; no forms => none", () => {
  const ok = evaluateDocument(identifyForms(["PTO/SB/08 (03-26) IDS"]), IDS_MANIFEST, DEC);
  assert.equal(ok.state, "current");
  const none = evaluateDocument(identifyForms(["A lease agreement."]), IDS_MANIFEST, DEC);
  assert.equal(none.state, "none");
});

test("evaluateDocument: no manifest at all => unknown (never current)", () => {
  const d = evaluateDocument(identifyForms(["PTO/SB/08 (03-26) IDS"]), null, DEC);
  assert.equal(d.state, "unknown");
});

test("built-in snapshot is used and SAID to be used", () => {
  const snap = Object.assign({}, IDS_MANIFEST, { builtIn: true });
  const v = evaluate({ code: "SB/08", revision: "2026-03", confidence: "high" }, NO_OMB, snap, DEC);
  assert.equal(v.state, "current");
  assert.match(v.tooltip, /built into this plugin \(2026-12-09\)/);
});

test("revisionInWords", () => {
  assert.equal(revisionInWords("2026-03"), "March 2026");
  assert.equal(revisionInWords(null), null);
});

test("evaluateDocument: best and worst verdict for the split button", () => {
  const mixed = evaluateDocument(identifyForms(["PTO/SB/08 (03-26)", "PTO/SB/08a (01-10)"]), IDS_MANIFEST, DEC);
  assert.equal(mixed.best, "current");
  assert.equal(mixed.worst, "outdated");
  assert.equal(mixed.mixed, true);
  const same = evaluateDocument(identifyForms(["PTO/SB/08 (03-26)", "PTO/AIA/01 (06-12)"]), IDS_MANIFEST, DEC);
  assert.equal(same.mixed, false);
  assert.equal(same.best, "current");
});

test("PDF-printed revision decides OUTDATED when known (USPTO page date != printed date)", () => {
  // Live Dec 2026: page lists SB/08a as 06/2015, but USPTO's PDF prints (07-09).
  const m = manifest([{ code: "SB/08A", title: "IDS p1", currentRevision: "2015-06", listed: [
    { revision: "2015-06", page: "post-2012" },
    { revision: "2009-07", page: "post-2012", source: "pdf" }] }], "2026-12-09T06:17:00Z");
  const served = evaluate({ code: "SB/08A", revision: "2009-07", confidence: "high" }, NO_OMB, m, DEC);
  assert.equal(served.state, "current");
  const newerThanServed = evaluate({ code: "SB/08A", revision: "2010-01", confidence: "high" }, NO_OMB, m, DEC);
  assert.equal(newerThanServed.state, "unknown");
  assert.match(newerThanServed.tooltip, /newer than the copy USPTO currently serves \(rev 2009-07\)/);
  const older = evaluate({ code: "SB/08A", revision: "2007-01", confidence: "high" }, NO_OMB, m, DEC);
  assert.equal(older.state, "outdated");
});

const { repairText } = require("../src/form-identifier.js");
test("header text as extracted from the live USPTO PDFs (Dec 2026)", () => {
  const cases = [
    ["PTO/ $,$\u0012\u0013\u0014   (06-12) Approved for use", "AIA/01", "06-12"],  // aia0001.pdf
    ["PTO/SB/ Ϯϵ   ( ϭϭ Ͳ Ϯ ϯ ) Approved", "SB/29", "11-23"],                     // sb0029.pdf
    ["PTO/ AIA /3 3   ( 11 - 23 ) Approved", "AIA/33", "11-23"],                   // aia0033.pdf
    ["PTO/AIA/31   ( 11 ‐ 2 3 )  A pproved", "AIA/31", "11-23"],              // aia0031.pdf
    ["PTO/SB/08 a   ( 0 7 -0 9 )  Approved", "SB/08A", "07-09"],                   // sb0008a.pdf
    ["USPTO/SB/460 (0 7 -2 6 )  NOTIFICATION", "SB/460", "07-26"],                // sb0460.pdf
    ["PTO/ A IA / 11   (06-1 2)  Approved", "AIA/11", "06-12"],                    // aia0011.pdf
    ["PTO-1390 (0 \u0014 -2 \u0018 ) Approved", "PTO-1390", "01-25"],              // pto1390.pdf
    ["Form   PTO-1595   ( Rev . 6 -18 )  O M B", "PTO-1595", "6-18"],             // pto1595.pdf
    ["Page 2 of 3 PTOL-85 Part B (08/25) Approved for use", "PTOL-85B", "08/25"]   // ptol85b.pdf footer
  ];
  for (const [text, code, rev] of cases) {
    const r = identifyForms([text]);
    assert.equal(r.forms.length, 1, text);
    assert.equal(r.forms[0].code, code, text);
    assert.equal(r.forms[0].printedRevision, rev, text);
  }
  // Body text is never glued into a code.
  assert.equal(identifyForms(["use form PTO/SB/81 in 37 CFR 1.32(01-25)"]).forms.length, 0);
  assert.equal(typeof repairText("x"), "string");
});

/* ------------------------------------------------------------------ */
/* Approval-date rules A-D (Kieran, 2026-12-10)                        */
/* ------------------------------------------------------------------ */
const SNAP = manifest([
  { code: "SB/08 – Patent Center", title: "IDS PC", currentRevision: "2026-03",
    listed: [{ revision: "2026-03", page: "post-2012" }] },
  { code: "SB/08A", title: "IDS p1", currentRevision: "2015-06", listed: [
    { revision: "2015-06", page: "post-2012" }, { revision: "2009-07", page: "post-2012", source: "pdf" }] },
  { code: "SB/17", title: "Fee transmittal", currentRevision: "2025-01",
    listed: [{ revision: "2025-01", page: "post-2012", source: "pdf" }] }
], "2026-12-10T06:00:00Z");

// Text exactly as pdf.js extracts Kieran's two uploaded IDS files.
const KIERAN_SB08 = "PTO/SB/08 (03-26) Approved for use through 11/30/2027. OMB 0651-0031   U.S. Patent and Trademark Office";
const KIERAN_SB08A = "PTO/SB/08a (01-10) Approved for use through 07/31/2012. OMB 0651-0031 U.S. Patent and Trademark Office";

test("rule A: SB/08 approved through 11/30/2027 => CURRENT with NO list at all", () => {
  const d = evaluateDocument(identifyForms([KIERAN_SB08]), null, DEC, (p) => parseOmb(KIERAN_SB08));
  assert.equal(d.state, "current");
  assert.match(d.message, /Approved for use through 11\/30\/2027, which has not passed/);
});

test("rule B: SB/08a (01-10) approved through 07/31/2012 + newer listed => OUTDATED", () => {
  const d = evaluateDocument(identifyForms([KIERAN_SB08A]), SNAP, DEC, () => parseOmb(KIERAN_SB08A));
  assert.equal(d.state, "outdated");
  assert.match(d.message, /07\/31\/2012, which has passed, and a newer revision of SB\/08A is listed/);
});

test("rule C: approval passed but still USPTO's newest revision => CURRENT with note", () => {
  const omb = { ombNumber: null, expiryDate: "2026-09-01" };
  const v = evaluate({ code: "SB/17", revision: "2025-01", confidence: "high" }, omb, SNAP, DEC);
  assert.equal(v.state, "current");
  assert.match(v.tooltip, /09\/01\/2026, which has passed, but rev 2025-01 is still the newest/);
});

test("rule D: approval passed, no list available => UNKNOWN (glue then fetches the live list)", () => {
  const omb = { ombNumber: null, expiryDate: "2026-09-01" };
  const v = evaluate({ code: "SB/17", revision: "2025-01", confidence: "high" }, omb, null, DEC);
  assert.equal(v.state, "unknown");
  assert.match(v.tooltip, /which has passed/);
});

test("parseOmb reads approval dates as extracted from real USPTO PDFs", () => {
  assert.equal(parseOmb("Approved for use through   11 /3 0 /20 2 7 . OMB 0651-0031").expiryDate, "2027-11-30");
  assert.equal(parseOmb("A pproved for use through   1 0 /31/202 6 . OMB 0651-00 6 3").expiryDate, "2026-10-31");
  assert.equal(parseOmb("Approved for use through   \u0014\u0014 /3 \u0013 /20 \u0015 \u001a . OMB").expiryDate, "2027-11-30");
});

const { resolveUnreadCodes, codeFromFileName } = require("../src/form-identifier.js");
const FULL_SNAPSHOT = require("../../data/manifest-snapshot.json");

// What PDF-XChange gives for aia0001.pdf (Dec 2026): the form number's font
// does not extract, the revision, approval line and title do.
const AIA01_XCHANGE = "PTO/ ☐☐☐☐☐☐ (06-12) Approved for use through 11/30/2027. OMB 0651-0032 " +
  "U.S. Patent and Trademark Office; U.S. DEPARTMENT OF COMMERCE ... DECLARATION (37 CFR 1.63) FOR " +
  "UTILITY OR DESIGN APPLICATION USING AN APPLICATION DATA SHEET (37 CFR 1.76) Title of Invention ... " +
  "application data sheet (PTO/AIA/14 or equivalent) ... form PTO-2038 submitted for payment purposes";

test("AIA/01 with unreadable form number: identified from its printed title", () => {
  const pages = [AIA01_XCHANGE, "Privacy Act Statement"];
  const r = resolveUnreadCodes(identifyForms(pages), pages, FULL_SNAPSHOT, "Declaration.pdf");
  assert.equal(r.forms.length, 1);
  assert.equal(r.forms[0].code, "AIA/01");   // not AIA/01 Translations, not AIA/08
  assert.equal(r.forms[0].codeSource, "title");
  const d = evaluateDocument(r, FULL_SNAPSHOT, DEC, () => parseOmb(AIA01_XCHANGE));
  assert.equal(d.state, "current");
  assert.match(d.message, /identified from its title/);
  assert.match(d.message, /Revision read from the form: 06-12 = June 2012/);
});

test("unreadable form number and no title match: falls back to USPTO file name, else unreadable", () => {
  const page = "PTO/ ☐☐☐ (06-12) Approved for use through 11/30/2027. Something untitled";
  const a = resolveUnreadCodes(identifyForms([page]), [page], FULL_SNAPSHOT, "C:\\x\\aia0001.pdf");
  assert.equal(a.forms[0].code, "AIA/01");
  assert.equal(a.forms[0].codeSource, "file name");
  const b = resolveUnreadCodes(identifyForms([page]), [page], FULL_SNAPSHOT, "my declaration.pdf");
  assert.equal(b.forms.length, 0);
  assert.deepEqual(b.unreadablePages, [1]);
});

test("codeFromFileName follows USPTO's file naming", () => {
  assert.equal(codeFromFileName("aia0001.pdf"), "AIA/01");
  assert.equal(codeFromFileName("sb0008a.pdf"), "SB/08A");
  assert.equal(codeFromFileName("aia0123.pdf"), "AIA/123");
  assert.equal(codeFromFileName("sb0008pc (2).pdf"), "SB/08PC");
  assert.equal(codeFromFileName("updated_IDS.pdf"), null);
});

test("rule E: approval passed and USPTO no longer lists the code (SB/17P) => OUTDATED", () => {
  const omb = { ombNumber: null, expiryDate: "2020-11-30" };
  const v = evaluate({ code: "SB/17P", revision: "2020-10", confidence: "high" }, omb, SNAP, DEC);
  assert.equal(v.state, "outdated");
  assert.match(v.tooltip, /no longer lists SB\/17P/);
  // Without an approval date, an unlisted code stays UNKNOWN (never "retired").
  const v2 = evaluate({ code: "SB/17P", revision: "2020-10", confidence: "high" }, NO_OMB, SNAP, DEC);
  assert.equal(v2.state, "unknown");
});
