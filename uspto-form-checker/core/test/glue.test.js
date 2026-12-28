/* glue.test.js — runs the BUILT plugin (site/uspto-forms/kolslaw-uspto-form-checker.js)
 * against a fake Acrobat/PDF-XChange runtime, to check the click path end to end:
 * text extraction per page -> forms -> live list or built-in list -> popup + button.
 */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const BUNDLE = fs.readFileSync(
  path.join(__dirname, "..", "..", "..", "site", "uspto-forms", "kolslaw-uspto-form-checker.js"), "utf8");

function fakeDoc(pages, name) {
  const words = pages.map((p) => p.split(/\s+/).filter(Boolean));
  return {
    path: "/C/forms/" + (name || "doc.pdf"), documentFileName: name || "doc.pdf",
    numPages: pages.length,
    getPageNumWords: (p) => words[p].length,
    getPageNthWord: (p, w) => words[p][w]
  };
}

// Fixed "today" for the plugin under test: the day the built-in list was made.
const NOW = Date.parse("2026-12-10T12:00:00Z");
function fixedDate(now) {
  return class FixedDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  };
}

function load({ http, saved, now }) {
  const alerts = [];
  const buttons = [];
  const launched = [];
  let api = {};
  const app = {
    trustedFunction: (f) => f, beginPriv() {}, endPriv() {},
    addToolButton: (o) => buttons.push(o), removeToolButton() {},
    setTimeOut() { return 1; }, clearTimeOut() {},
    alert: (o) => { alerts.push(o); return api.answer || 3; }, launchURL: (u) => launched.push(u), activeDocs: []
  };
  const Net = { HTTP: { request: http } };
  const util = { stringFromStream: (s) => s };
  const persisted = [];
  const glob = { setPersistent: (k) => persisted.push(k) };
  if (saved) glob.kolslawFormList = saved;
  let fetches = 0;
  const versionChecks = [];
  const countingNet = { HTTP: { request(o) {
    if (/version\.json$/.test(o.cURL)) versionChecks.push(o.cURL); else fetches++;
    return Net.HTTP.request(o);
  } } };
  // The plugin runs on a fixed clock, so verdicts do not change as real
  // approval dates pass and the built-in list ages.
  const fn = new Function("app", "Net", "SOAP", "util", "console", "global", "module", "require", "Date",
    BUNDLE + "\nreturn { KOLSLAW, kolslawRunCheck, kolslawOnFocus, kolslawAutoCheck, kolslawOpenUspto };");
  Object.assign(api, fn.call({}, app, countingNet, util, util, { println() {} }, glob, undefined, undefined, fixedDate(now || NOW)),
    { alerts, buttons, glob, persisted, launched, versionChecks, fetches: () => fetches,
      button: (name) => buttons.filter((b) => b.cName === name).pop() });
  return api;
}

// The plugin goes online when its local list is over a week old, so a test
// that must stay offline gives it a list saved "today" (on the fixed clock).
function freshSaved() {
  const snap = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "data", "manifest-snapshot.json"), "utf8"));
  return JSON.stringify(Object.assign(snap, { generatedAt: new Date(NOW).toISOString() }));
}

const IDS_SB08 = ["Doc code: IDS PTO/SB/08 (03-26) Approved for use through 11/30/2027. OMB 0651-0031",
  "PTO/SB/08 (03-26) page 2 continued"];

test("glue: SB/08 (03-26), approval not passed -> GREEN, offline, with a link offer", () => {
  const g = load({ http() { throw new Error("should not be called"); }, saved: freshSaved() });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.equal(g.fetches(), 0);
  assert.equal(g.alerts.length, 1);
  const a = g.alerts[0];
  assert.equal(a.cTitle, "Kolslaw USPTO Form Status Checker — USPTO form PTO/SB/08: GREEN");
  assert.match(a.cMsg, /^PTO\/SB\/08, pages 1-2 - Green: this is the current SB\/08/);
  assert.match(a.cMsg, /Revision printed on the form: 03-26 \(March 2026\)/);
  assert.match(a.cMsg, /A Kolslaw Utensil — utensils\.kolslaw\.com\/uspto-forms/);
  assert.match(a.cMsg, /Open the USPTO page for this form in your browser\?$/);
  assert.equal(a.nType, 2);
  const btn = g.buttons[g.buttons.length - 1];
  assert.equal(btn.cName, "kolslawFormStatusChecker");
  assert.equal(btn.cLabel, "USPTO Form: Green");
  assert.ok(btn.oIcon && btn.oIcon.width === 20);
});

test("glue: answering Yes opens the form's own USPTO PDF", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.answer = 4;
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.match(g.launched[0], /^https:\/\/www\.uspto\.gov\/sites\/default\/files\/documents\/sb0008pc\.pdf$/);
});

test("glue: Kieran's SB/08a (01-10) -> RED (older version), offline", () => {
  const g = load({ http() { throw new Error("blocked"); }, saved: freshSaved() });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012. OMB 0651-0031"]));
  assert.equal(g.fetches(), 0);
  assert.match(g.alerts[0].cTitle, /: RED$/);
  assert.match(g.alerts[0].cMsg, /Red: this is an older version of SB\/08A/);
});

test("glue: SB/17P (approved through 11/30/2020, no longer listed) -> RED X", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/17p (10-20) Approved for use through 11/30/2020. OMB 0651-0059"]));
  assert.match(g.alerts[0].cTitle, /: RED X$/);
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Form: Red X");
});

test("glue: SB/21 (07-09) approved through 11/30/2020 -> YELLOW (USPTO serves a newer-dated copy)", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/21 (07-09) Approved for use through 11/30/2020. OMB 0651-0031"]));
  assert.match(g.alerts[0].cTitle, /: YELLOW$/);
});

test("glue: undecided locally -> asks kolslaw.com once and saves the list for next time", () => {
  const live = JSON.stringify({ schemaVersion: 1, generatedAt: "2099-01-01T00:00:00Z", sources: ["x"],
    forms: [{ code: "SB/999", title: "t", currentRevision: "2026-05", listed: [{ revision: "2026-05", page: "post-2012" }] }] });
  const g = load({ http(o) { o.oHandler.response(live, o.cURL, undefined); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/999 (05-26) new form"]));
  assert.equal(g.fetches(), 1);
  assert.match(g.alerts[0].cTitle, /GREEN$/);
  assert.deepEqual(g.persisted, ["kolslawFormList"]);
  const g2 = load({ http() { throw new Error("should not be called"); }, saved: g.glob.kolslawFormList });
  g2.kolslawRunCheck(fakeDoc(["PTO/SB/999 (05-26) new form"]));
  assert.equal(g2.fetches(), 0);
  assert.match(g2.alerts[0].cMsg, /saved on this computer/);
});

test("glue: AIA/01 with garbled or unreadable form number -> identified, GREEN, never 'multiple'", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/ $,$\u0012\u0013\u0014 (06-12) Approved for use through 11/30/2027. ... form PTO-2038 submitted",
    "Privacy Act Statement"]));
  assert.match(g.alerts[0].cTitle, /PTO\/AIA\/01: GREEN$/);
  const g2 = load({ http() { throw new Error("blocked"); } });
  g2.kolslawRunCheck(fakeDoc([
    "PTO/ □□□ (06-12) Approved for use through 11/30/2027. OMB 0651-0032 DECLARATION (37 CFR 1.63) FOR " +
    "UTILITY OR DESIGN APPLICATION USING AN APPLICATION DATA SHEET (37 CFR 1.76) ... (PTO/AIA/14 or equivalent)",
    "Privacy Act Statement PTO-9199"], "Declaration.pdf"));
  assert.match(g2.alerts[0].cTitle, /PTO\/AIA\/01: GREEN$/);
  assert.match(g2.alerts[0].cMsg, /identified from its title/);
});

test("glue: mixed PDF -> colour summary first, one block per form, split button", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc([...IDS_SB08, "PTO/SB/08a (01-10) Approved for use through 07/31/2012.",
    "PTO/SB/17p (10-20) Approved for use through 11/30/2020.", "Privacy Act Statement"]));
  const a = g.alerts[0];
  assert.match(a.cTitle, /3 USPTO forms found: GREEN to RED X$/);
  assert.match(a.cMsg, /^This PDF contains 3 USPTO forms \(1 red X, 1 red, 1 green\)/);
  assert.match(a.cMsg, /1\. PTO\/SB\/08, pages 1-2 - Green/);
  assert.match(a.cMsg, /3\. PTO\/SB\/17P, pages 4-5 - Red X/);
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Forms: 3 found, Green to Red X");
});

test("glue: button recolours for the document in focus, without a click and without network", () => {
  const g = load({ http() { throw new Error("should not be called"); } });
  const good = fakeDoc(["PTO/SB/08 (03-26) Approved for use through 11/30/2027."], "good.pdf");
  const old = fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012."], "old.pdf");
  g.kolslawOnFocus(good); g.kolslawAutoCheck();
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Form: Green");
  g.kolslawOnFocus(old); g.kolslawAutoCheck();
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Form: Red");
  const n = g.buttons.length;
  g.kolslawOnFocus(old);
  assert.equal(g.buttons.length, n);
  g.kolslawOnFocus(null); g.kolslawAutoCheck();
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Form Check");
  assert.equal(g.fetches(), 0);
  assert.equal(g.alerts.length, 0);
});

// ---- v0.6: three buttons, greyed mark, one popup, update notice ----------------

test("glue: registers the check, USPTO forms and Feedback buttons, with icons", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  assert.deepEqual(g.buttons.map((b) => b.cName),
    ["kolslawFormStatusChecker", "kolslawUsptoForms", "kolslawReportProblem"]);
  const fb = g.button("kolslawReportProblem");
  assert.equal(fb.cLabel, "Feedback");
  assert.ok(fb.oIcon && fb.oIcon.width === 20);
  assert.equal(g.button("kolslawUsptoForms").cLabel, "USPTO forms");
  // Nothing checked yet: the greyed Kolslaw mark.
  const check = g.button("kolslawFormStatusChecker");
  assert.equal(check.oIcon.read(99999), g.KOLSLAW.BRAND_ICONS.state_none);
});

test("glue: a PDF with no USPTO form -> greyed mark, no popup, never 'unknown'", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["Office Action. The IDS (PTO/SB/08) filed 3/1/2026 has been considered."]));
  assert.equal(g.alerts.length, 0);
  const b = g.button("kolslawFormStatusChecker");
  assert.equal(b.cLabel, "USPTO Form Check: no USPTO form");
  assert.match(b.cTooltext, /^No USPTO form found in this PDF\./);
  assert.equal(b.oIcon.read(99999), g.KOLSLAW.BRAND_ICONS.state_none);
});

test("glue: the Kolslaw mark is never a traffic light", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  const logo = g.KOLSLAW.BRAND_ICONS.state_none;
  for (const s of ["current", "attention", "outdated", "withdrawn", "unknown"]) {
    assert.notEqual(g.KOLSLAW.buttonIcon(s).hex, logo, s);
  }
  assert.notEqual(g.KOLSLAW.buttonIcon("current", "outdated").hex, logo);
});

test("glue: red form -> one popup with Yes/No; Yes opens the current version of that form", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.answer = 4;
  g.kolslawRunCheck(fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012. OMB 0651-0031"]));
  assert.equal(g.alerts.length, 1);
  assert.equal(g.alerts[0].nType, 2);
  assert.match(g.launched[0], /sb0008a\.pdf$/);
});

test("glue: answering No opens nothing", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.answer = 3;
  g.kolslawRunCheck(fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012. OMB 0651-0031"]));
  assert.equal(g.alerts.length, 1);
  assert.equal(g.launched.length, 0);
});

test("glue: USPTO forms button pinpoints the one outdated form, else the forms page", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  const one = fakeDoc([...IDS_SB08, "PTO/SB/08a (01-10) Approved for use through 07/31/2012."], "one.pdf");
  g.kolslawOpenUspto(one);
  assert.match(g.launched.pop(), /sb0008a\.pdf$/);
  const two = fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012.",
    "PTO-2038 (03-2020) Approved for use through 03/31/2021."], "two.pdf");
  g.kolslawOpenUspto(two);
  assert.equal(g.launched.pop(), "https://www.uspto.gov/patents/apply/forms");
  g.kolslawOpenUspto(fakeDoc(["Just a letter."], "letter.pdf"));
  assert.equal(g.launched.pop(), "https://www.uspto.gov/patents/apply/forms");
});

test("glue: newer plugin available -> saved after a click, then shown in the popup and tooltip", () => {
  const g = load({ http(o) {
    if (/version\.json$/.test(o.cURL)) o.oHandler.response(JSON.stringify({ version: "9.9.9" }), o.cURL, undefined);
    else throw new Error("blocked");
  } });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.equal(g.versionChecks.length, 1);
  assert.ok(g.persisted.includes("kolslawLatestVersion"));
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.equal(g.versionChecks.length, 1, "checked at most once a day");
  assert.match(g.alerts[1].cMsg, /A newer version of this checker \(9\.9\.9\) is available at utensils\.kolslaw\.com\/uspto-forms\./);
  assert.match(g.button("kolslawFormStatusChecker").cTooltext, /newer version/);
});

test("glue: same or older version on the site -> no update notice", () => {
  const g = load({ http(o) {
    if (/version\.json$/.test(o.cURL)) o.oHandler.response(JSON.stringify({ version: "0.1.0" }), o.cURL, undefined);
    else throw new Error("blocked");
  } });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.doesNotMatch(g.alerts[1].cMsg, /newer version/);
});

test("glue: local list over a week old -> one refresh attempt; blocked network keeps the local answer", () => {
  // Ten days after the built-in list was made, with nothing saved since.
  const g = load({ http() { throw new Error("blocked"); }, now: NOW + 10 * 86400000 });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.equal(g.fetches(), 1);
  assert.match(g.alerts[0].cTitle, /: GREEN$/);
});
