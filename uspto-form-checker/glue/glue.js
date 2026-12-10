/* glue.js — Kolslaw USPTO Form Status Checker (Acrobat/PDF-XChange glue)
 *
 * ============================  READ ME FIRST  ============================
 * This is the ONLY file that touches the PDF-app runtime, and the ONLY file
 * that cannot be unit-tested in CI. Everything decision-shaped lives in the
 * core (bundled above this file in the dist build). Keep this THIN: extract
 * strings -> call core -> show verdict. No parsing logic here, ever.
 *
 * NOT YET VALIDATED ON REAL APPS (Phase 0, doc §13):
 *   T0.1 — button registration + text extraction on Acrobat Pro AND
 *          PDF-XChange Editor
 *   T0.2 — Net.HTTP trusted fetch on Acrobat Pro; clean failure in Reader
 * Until those pass, treat every runtime call below as provisional.
 *
 * UI (v0.6): three buttons, see "Toolbar buttons". Traffic lights: green /
 * yellow / red / red X / grey, see
 * status-evaluator.js. The button recolours on its own for the document in focus
 * (local list only, no popup; see kolslawOnFocus). Clicking it checks every
 * form in the PDF and shows a
 * popup listing each form, its pages, the revision read from it and the
 * verdict. The button is then re-registered with a coloured icon (see
 * core/src/button-icon.js). Swapping icons by remove + add is the portable
 * way in Acrobat JS; if an app rejects custom icons, the button falls back
 * to a text label that carries the same verdict.
 * =========================================================================
 */

/* global app, Net, SOAP, util, event, console, global, KOLSLAW */

// ---- Trusted manifest fetch (privileged; the version check below is the only other) --
// Folder-level trusted function: HTTPS only, hard-coded host, all errors
// swallowed to null so the evaluator degrades to Unknown.
// Served by the Utensils Netlify site from site/uspto-forms/ in the
// kolslawUtensils repo (the scheduled scraper workflow updates it).
var KOLSLAW_MANIFEST_URL =
  "https://utensils.kolslaw.com/uspto-forms/manifest.v1.json";

var kolslawManifestCache = null;      // session cache
var kolslawManifestFetched = false;   // true only after a SUCCESSFUL fetch;
                                      // a failure (e.g. offline at startup)
                                      // is retried on the next click

// LOCAL-FIRST (Kieran, 2026-12-10). The plugin checks against a list it
// already has and only goes online when that cannot decide:
//   1. the list saved on this computer by the last successful download
//      (Acrobat's persistent "global" store), or
//   2. the list built into the plugin at build time (data/manifest-snapshot.json),
// whichever is newer. A form whose approval date has not passed needs no
// list at all (evaluator rule A). The live list is fetched only when a form
// stays UNKNOWN locally or the local list is over a week old, and every
// successful fetch is saved for next time.
var KOLSLAW_SAVED_KEY = "kolslawFormList";
var KOLSLAW_REFRESH_DAYS = 7;

function kolslawCopy(m, label) {
  var copy = {};
  for (var k in m) if (m.hasOwnProperty(k)) copy[k] = m[k];
  copy.builtIn = true;            // "checked against a local list" note
  copy.localLabel = label;
  return copy;
}

function kolslawSavedList() {
  try {
    var raw = global[KOLSLAW_SAVED_KEY];
    if (typeof raw !== "string" || !raw) return null;
    var m = JSON.parse(raw);
    return (m && m.schemaVersion === 1 && m.forms && m.forms.length) ? m : null;
  } catch (e) { return null; }
}

function kolslawSaveList(m) {
  try {
    // Only what the checker needs, to keep the saved copy small.
    var forms = [];
    for (var i = 0; i < m.forms.length; i++) {
      var f = m.forms[i];
      // Titles are kept: they identify forms whose number cannot be read.
      forms.push({ code: f.code, title: f.title, currentRevision: f.currentRevision, listed: f.listed });
    }
    global[KOLSLAW_SAVED_KEY] = JSON.stringify({ schemaVersion: 1, generatedAt: m.generatedAt, forms: forms });
    global.setPersistent(KOLSLAW_SAVED_KEY, true);
  } catch (e) {}
}

/** The best list available without going online. */
function kolslawLocalList() {
  var saved = kolslawSavedList();
  var snap = KOLSLAW.SNAPSHOT_MANIFEST || null;
  if (saved && (!snap || String(saved.generatedAt) > String(snap.generatedAt))) {
    return kolslawCopy(saved, "saved on this computer");
  }
  return snap ? kolslawCopy(snap, "built into this plugin") : null;
}

function kolslawListAgeDays(m) {
  var t = m ? Date.parse(m.generatedAt) : NaN;
  return isNaN(t) ? 9999 : (new Date().getTime() - t) / 86400000;
}

var kolslawPending = null;            // callback waiting for the live fetch
var kolslawTimer = null;

function kolslawFinishFetch(manifest) {
  var cb = kolslawPending;
  kolslawPending = null;
  if (kolslawTimer) { try { app.clearTimeOut(kolslawTimer); } catch (eC) {} kolslawTimer = null; }
  if (cb) cb(manifest || null);
}

// Some apps never call the response handler when a request is blocked, so
// give up on the live list after 8 seconds either way.
function kolslawFetchTimedOut() { kolslawFinishFetch(null); }

var kolslawFetchManifest = app.trustedFunction(function (onDone) {
  if (kolslawManifestFetched) { onDone(kolslawManifestCache); return; }
  kolslawPending = onDone;
  try { kolslawTimer = app.setTimeOut("kolslawFetchTimedOut()", 8000); } catch (eT) {}
  app.beginPriv();
  try {
    Net.HTTP.request({
      cVerb: "GET",
      cURL: KOLSLAW_MANIFEST_URL,
      oHandler: {
        response: function (msg, uri, err) {
          var parsed = null;
          try {
            if (err === undefined || err === null) {
              // msg is a ReadStream; convert to string then parse as JSON.
              // NEVER eval fetched data (doc §12.7).
              var raw = (typeof util !== "undefined" && util.stringFromStream)
                ? util.stringFromStream(msg, "utf-8")
                : SOAP.stringFromStream(msg);
              parsed = JSON.parse(raw);
              if (parsed && parsed.schemaVersion === 1 && parsed.forms && parsed.forms.length) {
                kolslawManifestCache = parsed;
                kolslawManifestFetched = true;
                kolslawSaveList(parsed);
              } else {
                parsed = null;
              }
            }
          } catch (e) {
            parsed = null;
          }
          kolslawFinishFetch(parsed);
        }
      }
    });
  } catch (e) {
    // Free Reader (NotAllowedError), enterprise-blocked, no Net.HTTP:
    // keep the local answer, never an error dialog (doc §12.4).
    kolslawFinishFetch(null);
  }
  app.endPriv();
});

// ---- Document text extraction (unprivileged) ------------------------------
function kolslawExtractPages(doc, maxPages) {
  // Each page's text separately, so a combined PDF can be split into its
  // forms. Capped so a 300-page file does not freeze the app.
  var pages = [];
  var count = 0;
  try { count = Math.min(doc.numPages, maxPages || 60); } catch (e0) {}
  for (var p = 0; p < count; p++) {
    var text = "";
    try {
      var n = doc.getPageNumWords(p);
      for (var w = 0; w < n; w++) {
        text += doc.getPageNthWord(p, w, false) + " ";
      }
    } catch (e) {
      // Scanned/secured pages may refuse word extraction; an empty page is
      // treated as a continuation or ignored, which is the safe outcome.
    }
    pages.push(text);
  }
  return pages;
}

function kolslawFieldNames(doc) {
  var names = [];
  try {
    for (var i = 0; i < doc.numFields; i++) names.push(String(doc.getNthFieldName(i)));
  } catch (e) {}
  return names;
}

// ---- Toolbar buttons -------------------------------------------------------
// Three buttons (Kieran, 2026-12-10):
//  1. The check button: a form page with a USPTO badge, coloured as a
//     traffic light (green check / yellow clock / red X / red crossed-out
//     page / grey "?"). A mixed PDF shows the worst result's page in front of
//     the best one's. When the PDF holds no USPTO form, or nothing is open,
//     it is a grey page with the Kolslaw mark. The Kolslaw mark is NEVER
//     shown with a result (see scripts/make-brand-icons.mjs).
//  2. "USPTO forms": opens uspto.gov. When exactly one form in the PDF is
//     outdated (red) it opens that form's current version; with several
//     outdated forms, the forms page.
//  3. "Feedback": the Kolslaw mark in a speech bubble; opens the feedback page.
var KOLSLAW_BUTTON = "kolslawFormStatusChecker";
var KOLSLAW_USPTO_BUTTON = "kolslawUsptoForms";
var KOLSLAW_FEEDBACK_BUTTON = "kolslawReportProblem";
var KOLSLAW_SITE = "utensils.kolslaw.com/uspto-forms";
var KOLSLAW_FORMS_PAGE = "https://www.uspto.gov/patents/apply/forms";

function kolslawHexStream(icon) {
  return {
    count: 0, width: icon.width, height: icon.height,
    read: function (nBytes) { return icon.hex.slice(this.count, this.count += nBytes); }
  };
}

function kolslawIconStream(best, worst) {
  return kolslawHexStream(KOLSLAW.buttonIcon(best, worst));
}

/** Register a button; an app that rejects custom icons still gets a labelled one. */
function kolslawAddButton(spec, icon) {
  try { app.removeToolButton({ cName: spec.cName }); } catch (e0) {}
  try {
    if (icon) spec.oIcon = kolslawHexStream(icon);
    app.addToolButton(spec);
  } catch (e1) {
    delete spec.oIcon;
    try { app.addToolButton(spec); } catch (e2) {}
  }
}

function kolslawSetButton(result) {
  var tip;
  if (!result) {
    tip = "Check whether the USPTO forms in this PDF are current revisions.";
  } else if (result.state === "none") {
    tip = "No USPTO form found in this PDF.";
  } else {
    tip = KOLSLAW.buttonLabel(result) + ". Click for the details.";
  }
  var update = kolslawUpdateNote();
  if (update) tip += " " + update;
  kolslawAddButton({
    cName: KOLSLAW_BUTTON,
    cLabel: KOLSLAW.buttonLabel(result),
    cTooltext: tip + " A Kolslaw Utensil (" + KOLSLAW_SITE + ")",
    cExec: "kolslawRunCheck(event.target);",
    // cEnable runs whenever the app refreshes its toolbar, including when a
    // different document comes into focus: that is what recolours the
    // button for the document in front without a click.
    cEnable: "event.rc = (event.target != null); kolslawOnFocus(event.target);",
    nPos: 0
  }, KOLSLAW.buttonIcon(result ? result.best : "idle", result ? result.worst : "idle"));
}

/**
 * Where "USPTO forms" (and Yes in the popup) goes. Pinpoint only when the
 * target is unambiguous: exactly one outdated (red) form, or a PDF holding
 * one form. Several outdated forms, or none known: the forms page.
 */
function kolslawUsptoLink(result) {
  if (!result || !result.items || !result.items.length) return KOLSLAW_FORMS_PAGE;
  var red = [];
  for (var i = 0; i < result.items.length; i++) {
    if (result.items[i].verdict.state === "outdated") red.push(result.items[i]);
  }
  if (red.length === 1) return red[0].verdict.url || KOLSLAW_FORMS_PAGE;
  if (red.length > 1) return KOLSLAW_FORMS_PAGE;
  if (result.items.length === 1) return result.items[0].verdict.url || KOLSLAW_FORMS_PAGE;
  return KOLSLAW_FORMS_PAGE;
}

function kolslawOpenUspto(targetDoc) {
  var doc = targetDoc || kolslawFocusDoc;
  var key = doc ? kolslawDocKey(doc) : null;
  var result = key ? kolslawVerdicts[key] : null;
  if (doc && !result) {
    try { result = kolslawCheckLocal(doc).result; kolslawRemember(doc, result); } catch (e) { result = null; }
  }
  app.launchURL(kolslawUsptoLink(result), true);
}

// ---- Newer plugin available --------------------------------------------------
// version.json on the Utensils site names the latest release. Checked at most
// once a day, only after a click (never in the background), and remembered,
// so the tooltip and popup can say "a newer version is available".
var KOLSLAW_VERSION_URL = "https://" + KOLSLAW_SITE + "/version.json";
var KOLSLAW_LATEST_KEY = "kolslawLatestVersion";

function kolslawCompareVersions(a, b) {
  var x = String(a || "0").split("."), y = String(b || "0").split(".");
  for (var i = 0; i < Math.max(x.length, y.length); i++) {
    var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function kolslawLatestInfo() {
  try {
    var raw = global[KOLSLAW_LATEST_KEY];
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

/** "" or one sentence telling the user a newer version exists. */
function kolslawUpdateNote() {
  var info = kolslawLatestInfo();
  if (!info || !info.version || kolslawCompareVersions(info.version, KOLSLAW.VERSION) <= 0) return "";
  return "A newer version of this checker (" + info.version + ") is available at " + KOLSLAW_SITE + ".";
}

var kolslawCheckForUpdate = app.trustedFunction(function () {
  var info = kolslawLatestInfo();
  if (info && info.checkedAt && (new Date().getTime() - info.checkedAt) < 86400000) return;
  app.beginPriv();
  try {
    Net.HTTP.request({
      cVerb: "GET",
      cURL: KOLSLAW_VERSION_URL,
      oHandler: {
        response: function (msg, uri, err) {
          try {
            if (err !== undefined && err !== null) return;
            var raw = (typeof util !== "undefined" && util.stringFromStream)
              ? util.stringFromStream(msg, "utf-8") : SOAP.stringFromStream(msg);
            var v = JSON.parse(raw); // never eval fetched data
            if (!v || typeof v.version !== "string" || !/^\d+(\.\d+)*$/.test(v.version)) return;
            global[KOLSLAW_LATEST_KEY] = JSON.stringify({ version: v.version, checkedAt: new Date().getTime() });
            global.setPersistent(KOLSLAW_LATEST_KEY, true);
          } catch (e) {}
        }
      }
    });
  } catch (e) {
    // No Net.HTTP (free Reader, blocked): silently skip.
  }
  app.endPriv();
});

// ---- The check -------------------------------------------------------------
function kolslawRunCheck(targetDoc) {
  var doc = targetDoc || null;
  if (!doc) {
    try { doc = app.activeDocs.length ? app.activeDocs[0] : null; } catch (e2) {}
  }
  if (!doc) return; // nothing open: nothing to say

  var c = kolslawCheckLocal(doc);

  var show = function (result) {
    kolslawSetButton(result);
    // No USPTO form in this PDF: the button already shows the greyed mark;
    // no popup (Kieran, 2026-12-10).
    if (result.state === "none") { kolslawCheckForUpdate(); return; }
    var name = { current: "GREEN", attention: "YELLOW", outdated: "RED", withdrawn: "RED X",
      unknown: "GREY" };
    var title = "Kolslaw USPTO Form Status Checker — " +
      (result.summary ? result.summary + ": " : "") +
      (result.mixed ? name[result.best] + " to " + name[result.worst] : name[result.state]);
    // ONE dialog (never a second one popping up): the explanation and data,
    // then Yes/No to open uspto.gov. Yes goes where the "USPTO forms"
    // button goes (kolslawUsptoLink); No just closes.
    var link = kolslawUsptoLink(result);
    var target = link === KOLSLAW_FORMS_PAGE ? "USPTO's patent forms page"
      : (result.items.length === 1 ? "the USPTO page for this form"
        : "the current version of the outdated form on uspto.gov");
    var update = kolslawUpdateNote();
    var answer = app.alert({
      cMsg: result.message +
        (update ? "\n\n" + update : "") +
        "\n\nA Kolslaw Utensil — " + KOLSLAW_SITE +
        "\n\nOpen " + target + " in your browser?",
      cTitle: title,
      nIcon: (result.state === "outdated" || result.state === "withdrawn") ? 1 : 3,
      nType: 2 // Yes/No
    });
    if (answer === 4 /* Yes */) app.launchURL(link, true);
    kolslawCheckForUpdate();
  };

  var result = c.result;
  var undecided = false;
  for (var i = 0; i < result.items.length; i++) {
    if (result.items[i].verdict.state === "unknown") undecided = true;
  }
  if (kolslawManifestFetched || (!undecided && kolslawListAgeDays(c.list) <= KOLSLAW_REFRESH_DAYS)) {
    kolslawRemember(doc, result);
    show(result);
    return;
  }
  // Undecided locally (or the local list is old): ask kolslaw.com once.
  kolslawFetchManifest(function (live) {
    var r = live ? kolslawEvaluate(c, live) : result;
    kolslawRemember(doc, r);
    show(r);
  });
}

// ---- Shared by the click and the automatic check -----------------------------
function kolslawDocKey(doc) {
  try { return String(doc.path || doc.documentFileName); } catch (e) { return null; }
}

function kolslawEvaluate(c, list) {
  // Re-identify for this list: a form whose number could not be read is
  // matched by its title against this list's titles.
  var found = KOLSLAW.identifyForms(c.pages);
  KOLSLAW.resolveUnreadCodes(found, c.pages, list || KOLSLAW.SNAPSHOT_MANIFEST, c.fileName);
  c.found = found;
  return KOLSLAW.evaluateDocument(found, list, new Date(), c.ombFor);
}

/** Read the document and judge it with the list already on this computer. */
function kolslawCheckLocal(doc) {
  var c = { pages: kolslawExtractPages(doc, 60), fileName: "" };
  try { c.fileName = String(doc.documentFileName || ""); } catch (e) {}
  c.ombFor = function (pageNums) { return KOLSLAW.parseOmb(c.pages[pageNums[0] - 1] || ""); };
  c.list = kolslawManifestFetched ? kolslawManifestCache : kolslawLocalList();
  c.result = kolslawEvaluate(c, c.list);
  return c;
}

// ---- Automatic colour for the document in focus -------------------------------
// No network here, ever: only the local list. Results are remembered per
// file, so switching back and forth between tabs is instant.
var kolslawVerdicts = {};
var kolslawFocusKey = null;
var kolslawFocusDoc = null;

function kolslawRemember(doc, result) {
  var key = kolslawDocKey(doc);
  if (key) kolslawVerdicts[key] = result;
}

function kolslawOnFocus(doc) {
  var key = doc ? kolslawDocKey(doc) : "";
  if (key === kolslawFocusKey) return;          // cheap: runs on every toolbar refresh
  kolslawFocusKey = key;
  kolslawFocusDoc = doc;
  // Re-registering the button from inside its own cEnable is not safe, so
  // do the work a moment later.
  try { app.setTimeOut("kolslawAutoCheck()", 300); } catch (e) {}
}

function kolslawAutoCheck() {
  var doc = kolslawFocusDoc;
  if (!doc) { kolslawSetButton(null); return; }
  var key = kolslawDocKey(doc);
  var result = key && kolslawVerdicts[key];
  if (!result) {
    try { result = kolslawCheckLocal(doc).result; } catch (e) { result = null; }
    if (result) kolslawRemember(doc, result);
  }
  kolslawSetButton(result);
}

// ---- Phase 0 diagnostic (run from the JavaScript console, Ctrl+J) --------
// Type  kolslawDiagnose(this)  in the console with a USPTO form open. It
// prints what the checker "sees", so a wrong verdict can be traced to text
// extraction (glue) or to logic (core) without guessing.
function kolslawDiagnose(doc) {
  doc = doc || (app.activeDocs.length ? app.activeDocs[0] : null);
  if (!doc) { console.println("No document open."); return; }
  var pages = kolslawExtractPages(doc, 60);
  console.println("Pages read: " + pages.length + " of " + doc.numPages);
  console.println("Page 1, first 400 chars:\n" + (pages[0] || "").slice(0, 400));
  for (var p = 0; p < pages.length && p < 10; p++) {
    console.println("Page " + (p + 1) + ": " + JSON.stringify(KOLSLAW.identifyPage(pages[p])));
  }
  console.println("identifyForms: " + JSON.stringify(KOLSLAW.identifyForms(pages)));
  var c = kolslawCheckLocal(doc);
  console.println("After title/file-name lookup: " + JSON.stringify(c.found));
  console.println("Verdict with the local list: " + c.result.state);
  var snap = KOLSLAW.SNAPSHOT_MANIFEST;
  var saved = kolslawSavedList();
  console.println("Built-in list: " + (snap ? (snap.forms.length + " forms, generated " + snap.generatedAt) : "none"));
  console.println("Saved list: " + (saved ? (saved.forms.length + " forms, generated " + saved.generatedAt) : "none"));
  kolslawFetchManifest(function (m) {
    console.println("Using: " + (m ? ((m.builtIn ? "BUILT-IN list, " : "LIVE list, ") +
      m.forms.length + " forms, generated " + m.generatedAt) : "NO LIST"));
  });
}

// ---- Feedback ---------------------------------------------------------------
// Opens the feedback page in the browser. Only the plugin and viewer versions and
// the platform go in the address; nothing from the open PDF is included.
function kolslawReportProblem() {
  var q = [["tool", "USPTO Form Checker"], ["version", KOLSLAW.VERSION || ""], ["kind", "bug"]];
  try {
    q.push(["host", String(app.viewerType)]);
    q.push(["hostVersion", String(app.viewerVersion)]);
    q.push(["platform", String(app.platform)]);
  } catch (e) {}
  var parts = [];
  for (var i = 0; i < q.length; i++) parts.push(q[i][0] + "=" + encodeURIComponent(q[i][1]));
  app.launchURL("https://utensils.kolslaw.com/feedback/?" + parts.join("&"), true);
}

// ---- Toolbar registration (works in Acrobat and PDF-XChange) --------------
kolslawSetButton(null);

kolslawAddButton({
  cName: KOLSLAW_USPTO_BUTTON,
  cLabel: "USPTO forms",
  cTooltext: "Open uspto.gov: the current version of the outdated form when this PDF has exactly " +
    "one, otherwise USPTO's patent forms page.",
  cExec: "kolslawOpenUspto(event.target);",
  cEnable: "event.rc = true;",
  nPos: 1
}, KOLSLAW.BRAND_ICONS && { width: 20, height: 20, hex: KOLSLAW.BRAND_ICONS.uspto });

kolslawAddButton({
  cName: KOLSLAW_FEEDBACK_BUTTON,
  cLabel: "Feedback",
  cTooltext: "Send feedback or report a problem with the USPTO form checker. A Kolslaw Utensil (" +
    KOLSLAW_SITE + ")",
  cExec: "kolslawReportProblem();",
  cEnable: "event.rc = true;",
  nPos: 2
}, KOLSLAW.BRAND_ICONS && { width: 20, height: 20, hex: KOLSLAW.BRAND_ICONS.feedback });
