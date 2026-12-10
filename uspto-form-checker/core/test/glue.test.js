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

function fakeDoc(pages) {
  const words = pages.map((p) => p.split(/\s+/).filter(Boolean));
  return {
    numPages: pages.length,
    getPageNumWords: (p) => words[p].length,
    getPageNthWord: (p, w) => words[p][w]
  };
}

function load({ http }) {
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
  const fn = new Function("app", "Net", "SOAP", "util", "console", "module", "require",
    BUNDLE + "\nreturn { KOLSLAW, kolslawRunCheck };");
  const api = fn.call({}, app, Net, util, util, { println() {} }, undefined, undefined);
  return { ...api, alerts, buttons };
}

const IDS_SB08 = ["Doc code: IDS PTO/SB/08 (03-26) Approved for use through 11/30/2027. OMB 0651-0031",
  "PTO/SB/08 (03-26) page 2 continued"];

test("glue: fetch blocked (PDF-XChange case) -> built-in list verifies SB/08 (03-26) as current", () => {
  const g = load({ http() { throw new Error("NotAllowedError"); } });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.equal(g.alerts.length, 1);
  assert.match(g.alerts[0].cTitle, /^Kolslaw USPTO Form Status Checker — USPTO form PTO\/SB\/08: CURRENT$/);
  assert.match(g.alerts[0].cMsg, /Revision read from the form: 03-26 = March 2026/);
  assert.match(g.alerts[0].cMsg, /built into this plugin/);
  const btn = g.buttons[g.buttons.length - 1];
  assert.equal(btn.cName, "kolslawFormStatusChecker");
  assert.equal(btn.cLabel, "USPTO Form: Current");
  assert.ok(btn.oIcon && btn.oIcon.width === 20);
});

test("glue: live list fetched -> used, and no 'built-in' note", () => {
  const live = JSON.stringify({ schemaVersion: 1, generatedAt: new Date().toISOString(),
    sources: ["x"], forms: [{ code: "SB/08 – Patent Center", title: "IDS", currentRevision: "2026-03" }] });
  const g = load({ http(o) { o.oHandler.response(live, o.cURL, undefined); } });
  g.kolslawRunCheck(fakeDoc(IDS_SB08));
  assert.match(g.alerts[0].cTitle, /CURRENT$/);
  assert.doesNotMatch(g.alerts[0].cMsg, /built into this plugin/);
});

test("glue: SB/08a (01-10), Kieran's file -> UNKNOWN: USPTO's own PDF prints (07-09)", () => {
  const g = load({ http() { throw new Error("blocked"); } });
  g.kolslawRunCheck(fakeDoc(["PTO/SB/08a (01-10) Approved for use through 07/31/2012."]));
  assert.match(g.alerts[0].cTitle, /UNKNOWN$/);
  assert.match(g.alerts[0].cMsg, /01-10 = January 2010/);
  assert.match(g.alerts[0].cMsg, /newer than the copy USPTO currently serves \(rev 2009-07\)/);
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
