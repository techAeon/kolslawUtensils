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

function load({ http, saved }) {
  const alerts = [];
  const buttons = [];
  const app = {
    trustedFunction: (f) => f, beginPriv() {}, endPriv() {},
    addToolButton: (o) => buttons.push(o), removeToolButton() {},
    setTimeOut() { return 1; }, clearTimeOut() {},
    alert: (o) => { alerts.push(o); return 3; }, launchURL() {}, activeDocs: []
  };
  const Net = { HTTP: { request: http } };
  const util = { stringFromStream: (s) => s };
  const persisted = [];
  const glob = { setPersistent: (k) => persisted.push(k) };
  if (saved) glob.kolslawFormList = saved;
  let fetches = 0;
  const countingNet = { HTTP: { request(o) { fetches++; return Net.HTTP.request(o); } } };
  const fn = new Function("app", "Net", "SOAP", "util", "console", "global", "module", "require",
    BUNDLE + "\nreturn { KOLSLAW, kolslawRunCheck, kolslawOnFocus, kolslawAutoCheck };");
  const api = fn.call({}, app, countingNet, util, util, { println() {} }, glob, undefined, undefined);
  return { ...api, alerts, buttons, glob, persisted, fetches: () => fetches };
}

const IDS_SB08 = ["Doc code: IDS PTO/SB/08 (03-26) Approved for use through 11/30/2027. OMB 0651-0031",
  "PTO/SB/08 (03-26) page 2 continued"];

test("glue: SB/08 approved through 11/30/2027 -> CURRENT without going online (rule A)", () => {
  const g = load({ http() { throw new Error("should not be called"); } });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.equal(g.fetches(), 0);
  assert.equal(g.alerts.length, 1);
  assert.match(g.alerts[0].cTitle, /^Kolslaw USPTO Form Status Checker — USPTO form PTO\/SB\/08: CURRENT$/);
  assert.match(g.alerts[0].cMsg, /Revision read from the form: 03-26 = March 2026/);
  assert.match(g.alerts[0].cMsg, /Approved for use through 11\/30\/2027, which has not passed/);
  const btn = g.buttons[g.buttons.length - 1];
  assert.equal(btn.cName, "kolslawFormStatusChecker");
  assert.equal(btn.cLabel, "USPTO Form: Current");
  assert.ok(btn.oIcon && btn.oIcon.width === 20);
});

test("glue: no approval date, fetch blocked -> built-in list decides SB/30 (11-23)", () => {
  const g = load({ http() { throw new Error("NotAllowedError"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/30 (11-23) Request for Continued Examination"]));
  assert.match(g.alerts[0].cTitle, /CURRENT$/);
  assert.match(g.alerts[0].cMsg, /built into this plugin/);
});

test("glue: a successful download is saved and used next time (local first)", () => {
  const live = JSON.stringify({ schemaVersion: 1, generatedAt: "2099-01-01T00:00:00Z", sources: ["x"],
    forms: [{ code: "SB/999", title: "t", currentRevision: "2026-05", listed: [{ revision: "2026-05", page: "post-2012" }] }] });
  // SB/999 is unknown locally -> goes online -> saved.
  const g = load({ http(o) { o.oHandler.response(live, o.cURL, undefined); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/999 (05-26) new form"]));
  assert.equal(g.fetches(), 1);
  assert.match(g.alerts[0].cTitle, /CURRENT$/);
  assert.deepEqual(g.persisted, ["kolslawFormList"]);
  // A new session with that saved list decides offline, and says it used the saved list.
  const g2 = load({ http() { throw new Error("should not be called"); }, saved: g.glob.kolslawFormList });
  g2.kolslawRunCheck(fakeDoc(["PTO/SB/999 (05-26) new form"]));
  assert.equal(g2.fetches(), 0);
  assert.match(g2.alerts[0].cMsg, /saved on this computer/);
});

test("glue: live list response is accepted", () => {
  const live = JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(),
    sources: ["x"], forms: [{ code: "SB/08 – Patent Center", title: "IDS", currentRevision: "2026-03" }] });
  const g = load({ http(o) { o.oHandler.response(live, o.cURL, undefined); } });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.match(g.alerts[0].cTitle, /CURRENT$/);
});

test("glue: Kieran's SB/08a (01-10), approved through 07/31/2012 -> OUTDATED offline (rule B)", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012. OMB 0651-0031"]));
  assert.equal(g.fetches(), 0);
  assert.match(g.alerts[0].cTitle, /OUTDATED$/);
  assert.match(g.alerts[0].cMsg, /01-10 = January 2010/);
  assert.match(g.alerts[0].cMsg, /07\/31\/2012, which has passed, and a newer revision/);
});

test("glue: an old SB/30 (07-09) -> OUTDATED via built-in list", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/30 (07-09) Request for Continued Examination"]));
  assert.match(g.alerts[0].cTitle, /OUTDATED$/);
});

test("glue: AIA/01 declaration with garbled header text -> CURRENT, not 'multiple'", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/ $,$\u0012\u0013\u0014 (06-12) Approved for use ... form PTO-2038 submitted for payment",
    "Privacy Act Statement"]));
  assert.match(g.alerts[0].cTitle, /PTO\/AIA\/01: CURRENT$/);
  assert.doesNotMatch(g.alerts[0].cMsg, /Multiple/);
});

test("glue: mixed PDF -> one line per form and a split button", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc([...IDS_SB08, "PTO/SB/30 (07-09) old RCE",
    "PTO/AIA/01 (06-12) DECLARATION ... form PTO-2038 submitted for payment", "Privacy Act Statement"]));
  assert.match(g.alerts[0].cTitle, /3 USPTO forms found: CURRENT to OUTDATED$/);
  assert.match(g.alerts[0].cMsg, /1\. PTO\/SB\/08 \(pages 1-2\)/);
  assert.match(g.alerts[0].cMsg, /3\. PTO\/AIA\/01 \(pages 4-5\)/);
  const btn = g.buttons[g.buttons.length - 1];
  assert.equal(btn.cLabel, "USPTO Forms: 3 found, 1 outdated");
});

test("glue: AIA/01 whose form number doesn't extract (PDF-XChange) -> identified by title, CURRENT", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc([
    "PTO/ \u25A1\u25A1\u25A1 (06-12) Approved for use through 11/30/2027. OMB 0651-0032 DECLARATION (37 CFR 1.63) FOR " +
    "UTILITY OR DESIGN APPLICATION USING AN APPLICATION DATA SHEET (37 CFR 1.76) ... (PTO/AIA/14 or equivalent) " +
    "form PTO-2038 submitted for payment purposes", "Privacy Act Statement PTO-9199"], "Declaration.pdf"));
  assert.match(g.alerts[0].cTitle, /PTO\/AIA\/01: CURRENT$/);
  assert.match(g.alerts[0].cMsg, /identified from its title/);
});

test("glue: button recolours for the document in focus, without a click and without network", () => {
  const g = load({ http() { throw new Error("should not be called"); } });
  const good = fakeDoc(["PTO/SB/08 (03-26) Approved for use through 11/30/2027."], "good.pdf");
  const old = fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012."], "old.pdf");
  g.kolslawOnFocus(good); g.kolslawAutoCheck();
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Form: Current");
  g.kolslawOnFocus(old); g.kolslawAutoCheck();
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Form: Outdated");
  const n = g.buttons.length;
  g.kolslawOnFocus(old);                       // same doc again: no work
  assert.equal(g.buttons.length, n);
  g.kolslawOnFocus(null); g.kolslawAutoCheck();
  assert.equal(g.buttons[g.buttons.length - 1].cLabel, "USPTO Form Check");
  assert.equal(g.fetches(), 0);
  assert.equal(g.alerts.length, 0);            // automatic checks never pop up
});
