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
 * V1 UI NOTE: the engineering doc (§8.4) describes per-state icons. Dynamic
 * icon swapping in Acrobat JS is finicky across apps, so v1 shows the verdict
 * via a dialog on button click, and the doc's icon states are a Phase-2
 * refinement once T0.1 establishes what both apps support.
 * =========================================================================
 */

/* global app, Net, SOAP, util, event, KOLSLAW */

// ---- Trusted manifest fetch (the ONLY privileged code; doc §8.3) ----------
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

var kolslawFetchManifest = app.trustedFunction(function (onDone) {
  if (kolslawManifestFetched) { onDone(kolslawManifestCache); return; }
  app.beginPriv();
  try {
    Net.HTTP.request({
      cVerb: "GET",
      cURL: KOLSLAW_MANIFEST_URL,
      oHandler: {
        response: function (msg, uri, err) {
          try {
            if (err !== undefined && err !== null) {
              kolslawManifestCache = null;
            } else {
              // msg is a ReadStream; convert to string then parse as JSON.
              // NEVER eval fetched data (doc §12.7).
              // util.stringFromStream is the documented Acrobat call;
              // SOAP.stringFromStream is the older spelling. Try both.
              var raw = (typeof util !== "undefined" && util.stringFromStream)
                ? util.stringFromStream(msg, "utf-8")
                : SOAP.stringFromStream(msg);
              kolslawManifestCache = JSON.parse(raw);
              kolslawManifestFetched = true;
            }
          } catch (e) {
            kolslawManifestCache = null;
          }
          onDone(kolslawManifestCache);
        }
      }
    });
  } catch (e) {
    // Free Reader (NotAllowedError), enterprise-blocked, offline, anything:
    // fail closed to Unknown, never to an error dialog (doc §12.4).
    kolslawManifestCache = null;
    onDone(null);
  }
  app.endPriv();
});

// ---- Document text extraction (unprivileged) ------------------------------
function kolslawExtractText(doc, maxPages) {
  // The identifying header (code + revision) is on page 1 of every USPTO
  // form; we read a couple of pages so the combined-filing guard can see
  // additional codes, but we do NOT need the whole document.
  var text = "";
  try {
    var pages = Math.min(doc.numPages, maxPages || 4);
    for (var p = 0; p < pages; p++) {
      var n = doc.getPageNumWords(p);
      for (var w = 0; w < n; w++) {
        text += doc.getPageNthWord(p, w, false) + " ";
      }
      text += "\n";
    }
  } catch (e) {
    // Scanned/secured docs may refuse word extraction; core returns
    // confidence "none" for empty text, which is the correct outcome.
  }
  return text;
}

function kolslawFieldNames(doc) {
  var names = [];
  try {
    for (var i = 0; i < doc.numFields; i++) names.push(String(doc.getNthFieldName(i)));
  } catch (e) {}
  return names;
}

// ---- The check -------------------------------------------------------------
function kolslawRunCheck(targetDoc) {
  var doc = targetDoc || null;
  if (!doc) {
    try { doc = app.activeDocs.length ? app.activeDocs[0] : null; } catch (e2) {}
  }
  if (!doc) {
    app.alert({
      cMsg: "Open a PDF first, then click the Kolslaw form checker.",
      cTitle: "Kolslaw USPTO Form Status Checker", nIcon: 3
    });
    return;
  }

  var text = kolslawExtractText(doc, 4);
  var formId = KOLSLAW.identifyForm(text, kolslawFieldNames(doc));
  var omb = KOLSLAW.parseOmb(text);

  kolslawFetchManifest(function (manifest) {
    var verdict = KOLSLAW.evaluate(formId, omb, manifest);
    var icon = verdict.state === "outdated" ? 1 : 3; // 1=warning, 3=status
    var title = "Kolslaw USPTO Form Status Checker — " +
      verdict.state.toUpperCase();
    app.alert({
      cMsg: verdict.tooltip + "\n\nA Kolslaw Utensil — kolslaw.com",
      cTitle: title,
      nIcon: icon
    });
    // Offer the browser jump the doc specifies (§8.4): USPTO forms page.
    if (verdict.state === "outdated") {
      var go = app.alert({
        cMsg: "Open the USPTO forms page in your browser to download the current version?",
        cTitle: "Open uspto.gov?", nIcon: 2, nType: 2 // yes/no
      });
      if (go === 4 /* Yes */) {
        app.launchURL("https://www.uspto.gov/patents/apply/forms", true);
      }
    }
  });
}

// ---- Phase 0 diagnostic (run from the JavaScript console, Ctrl+J) --------
// Type  kolslawDiagnose(this)  in the console with a USPTO form open. It
// prints what the checker "sees", so a wrong verdict can be traced to text
// extraction (glue) or to logic (core) without guessing.
function kolslawDiagnose(doc) {
  doc = doc || (app.activeDocs.length ? app.activeDocs[0] : null);
  if (!doc) { console.println("No document open."); return; }
  var text = kolslawExtractText(doc, 4);
  console.println("Pages: " + doc.numPages + ", extracted chars: " + text.length);
  console.println("First 400 chars:\n" + text.slice(0, 400));
  console.println("Normalized: " + KOLSLAW.normalizeExtractedText(text).slice(0, 200));
  console.println("identifyForm: " + JSON.stringify(KOLSLAW.identifyForm(text)));
  console.println("parseOmb: " + JSON.stringify(KOLSLAW.parseOmb(text)));
  kolslawFetchManifest(function (m) {
    console.println("Manifest: " + (m ? ("schema " + m.schemaVersion + ", " +
      (m.forms ? m.forms.length : 0) + " forms, generated " + m.generatedAt) : "NOT AVAILABLE"));
  });
}

// ---- Report a problem -------------------------------------------------------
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
app.addToolButton({
  cName: "kolslawFormStatusChecker",
  cLabel: "USPTO Form Check",
  cTooltext: "Check whether this USPTO form is the current revision — A Kolslaw Utensil (kolslaw.com)",
  cExec: "kolslawRunCheck(event.target);",
  cEnable: "event.rc = (event.target != null);"
});

app.addToolButton({
  cName: "kolslawReportProblem",
  cLabel: "Report a problem",
  cTooltext: "Report a problem or send feedback about the Kolslaw USPTO form checker",
  cExec: "kolslawReportProblem();",
  cEnable: "event.rc = true;"
});
