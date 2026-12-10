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
const { identifyForm } = require("../src/form-identifier.js");
const { evaluate } = require("../src/status-evaluator.js");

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
    "PTO/SB/15A (07-14) certification...\n" +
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

test("form-identifier: bare codes only, several of them => low", () => {
  const r = identifyForm("Instructions: see PTO/SB/81 and PTO-2038 and PTO/AIA/14.");
  assert.equal(r.confidence, "low");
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
