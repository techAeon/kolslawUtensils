/* status-evaluator.js — Kolslaw USPTO Form Status Checker (core)
 *
 * THE decision table (engineering doc §7.3). Implemented exactly; biased to
 * Unknown. Three states only. This module owns ALL user-facing wording so the
 * UI can never drift from the logic.
 *
 * | form-identifier | manifest | code in manifest | printed vs listed | state    |
 * |-----------------|----------|------------------|-------------------|----------|
 * | none / low      |    —     |        —         |         —         | unknown  |
 * | high            |   no     |        —         |         —         | unknown  |
 * | high            |   yes    |    not found     |         —         | unknown  |
 * | high            |   yes    |      found       | equals ANY listed | current  |
 * | high            |   yes    |      found       | unlisted, a newer | outdated |
 * |                 |          |                  | one is listed (*) |          |
 * | high            |   yes    |      found       | newer than ALL    | unknown  |
 * | high            |   yes    |      found       |    unparseable    | unknown  |
 *
 * (*) When the manifest has the revision printed on USPTO's current PDF of
 *     this code (listing source "pdf"), "newer" means newer than THAT. The
 *     page's "Updated" date alone is not trusted for a negative verdict then.
 *
 * APPROVAL DATE RULES (Kieran, 2026-12-10; these come BEFORE the table and
 * override the earlier "OMB date never matters" rule):
 *   A. "Approved for use through" date not yet passed -> CURRENT. Decided
 *      from the form alone: no list, no network.
 *   B. Approval date passed AND a newer revision is listed -> OUTDATED.
 *      (Here ANY newer listing counts, including the page's "Updated" date:
 *      SB/08a (01-10), approved through 07/31/2012, is outdated by the
 *      06/2015 listing.)
 *   C. Approval date passed, no newer revision listed, printed revision is
 *      listed -> CURRENT (still USPTO's newest), with a note.
 *   D. Approval date passed, nothing newer known locally -> UNKNOWN until the
 *      live list says otherwise (the glue then fetches it).
 *   E. Approval date passed and USPTO no longer lists the code at all ->
 *      OUTDATED (withdrawn or replaced form, e.g. SB/17P through 11/30/2020).
 * Forms that print no approval date use the table below.
 *
 * Non-negotiables encoded here (doc §4):
 *  - An old revision date NEVER by itself means outdated. SB/15A (07-14) and
 *    SB/453 (01-21) are current forms.
 *  - The OMB control NUMBER never changes state. The approval DATE does,
 *    only through rules A-D above.
 *  - "Not in the manifest" is Unknown — never "retired"/"withdrawn".
 *  - "Printed newer than listed" is Unknown, guarding against a stale manifest
 *    wrongly flagging a brand-new form.
 *
 * ES5 only: also runs inside the Acrobat JavaScript interpreter.
 */
(function (root) {
  "use strict";

  // Namespace. Inside Acrobat/PDF-XChange the bundle declares a global
  // `var KOLSLAW` first, so we never depend on what `this` means in a
  // folder-level script. In Node (tests) we fall back to module scope.
  var NS = (typeof KOLSLAW !== "undefined" && KOLSLAW) ? KOLSLAW
    : (root.KOLSLAW = root.KOLSLAW || {});

  var DISCLAIMER =
    "Informational only. This tool does not file anything and does not " +
    "guarantee form validity. Always confirm the current form against " +
    "uspto.gov before filing.";

  var STALE_DAYS = 30; // manifest generatedAt older than this => warn in tooltip

  function compareRevisions(a, b) {
    var cmp = NS.compareRevisions
      ? NS.compareRevisions
      : require("./revision-parser").compareRevisions;
    return cmp(a, b);
  }

  function verdict(state, reasons) {
    return {
      state: state,
      reasons: reasons,
      tooltip: reasons.join(" ") + " — " + DISCLAIMER
    };
  }

  /**
   * @param {{code:string|null, revision:string|null, confidence:string}} formId
   *        output of identifyForm().
   * @param {{ombNumber:string|null, expiryDate:string|null}|null} omb
   *        output of parseOmb(). Its expiryDate drives rules A-D.
   * @param {object|null} manifest - parsed manifest JSON, or null when
   *        offline / Reader / fetch failed / schema-invalid.
   * @param {Date} [today] - injectable clock for tests.
   * @returns {{state:"current"|"outdated"|"unknown", reasons:string[], tooltip:string}}
   */
  function evaluate(formId, omb, manifest, today) {
    today = today || new Date();

    // Row 1 — not confidently a single USPTO form.
    if (!formId || formId.confidence === "none") {
      return verdict("unknown", [
        "This document does not appear to be a USPTO form."
      ]);
    }
    if (formId.confidence === "unreadable") {
      return verdict("unknown", [
        "Could not read a form number with its revision at the top of this PDF " +
          "(its text may not be extractable)" +
          (formId.mentions && formId.mentions.length
            ? "; it only mentions " + formId.mentions.join(", ")
            : "") + ".",
        "Verify against uspto.gov."
      ]);
    }
    if (formId.confidence === "low") {
      return verdict("unknown", [
        "Multiple form codes detected (combined filing?) — cannot assess a single form.",
        "Check each form individually against uspto.gov."
      ]);
    }

    var code = formId.code;
    var expiry = omb && omb.expiryDate ? omb.expiryDate : null;

    // Rule A — approval date not yet passed: current, from the form alone.
    if (expiry && expiry >= isoDay(today)) {
      var reasonsA = [
        "Approved for use through " + usDate(expiry) + ", which has not passed, so this " +
          code + (formId.revision ? " (rev " + formId.revision + ")" : "") + " is current."
      ];
      var newerA = (manifest && isUsableManifest(manifest)) ? newestListedAbove(manifest, code, formId.revision) : null;
      if (newerA) {
        reasonsA.push("USPTO also lists a newer revision (rev " + newerA + ").");
      }
      return verdict("current", reasonsA);
    }

    // Row 2 — no usable manifest (offline / Reader / fetch failed / invalid).
    if (!manifest || !isUsableManifest(manifest)) {
      return verdict("unknown", [
        "Recognized USPTO form " + code +
          (expiry ? " (approved for use through " + usDate(expiry) + ", which has passed)" : "") +
          ", but current-form data is unavailable (offline, or this PDF app cannot fetch it).",
        "Verify against uspto.gov."
      ]);
    }

    var staleNote = staleness(manifest, today);
    var entry = findByCode(manifest, code);
    if (manifest.builtIn) {
      staleNote = (staleNote ? staleNote + "; " : "") +
        "Checked against the form list " + (manifest.localLabel || "built into this plugin") +
        (manifest.generatedAt ? " (" + String(manifest.generatedAt).slice(0, 10) + ")" : "");
    }

    // Rule E (Kieran, 2026-12-10) — approval date passed AND USPTO no longer
    // lists this form code on either forms page: outdated (withdrawn or
    // replaced, e.g. SB/17P approved through 11/30/2020).
    if (!entry && expiry) {
      return verdict("outdated", [
        "Approved for use through " + usDate(expiry) + ", which has passed, and USPTO " +
          "no longer lists " + code + " on its forms pages.",
        "It has probably been withdrawn or replaced: find the current form on uspto.gov before filing." +
          (staleNote ? " " + staleNote + "." : "")
      ]);
    }

    // Row 3 — code not listed, no approval date to go on. Unknown, NEVER "retired".
    if (!entry) {
      return verdict("unknown", [
        code + " was not found in the USPTO form lists we track.",
        "This does not mean the form is invalid — verify on uspto.gov." +
          (staleNote ? " " + staleNote + "." : "")
      ]);
    }

    var printed = formId.revision;
    var listings = listingsOf(entry);

    // Row 7 — either side unparseable.
    if (!printed || listings.length === 0) {
      return verdict("unknown", [
        "Recognized " + code + " but could not compare revisions" +
          (printed ? "" : " (no revision marker found on the form)") + ".",
        "Verify against uspto.gov."
      ]);
    }

    // newest: newest listing overall. newestRef: the newest one we may call
    // a form OUTDATED against. When we know the revision PRINTED on the PDF
    // USPTO currently serves (source "pdf"), only those count, because the
    // page's "Updated" date is not always a printed revision (AIA/123 is
    // listed 06/2015 but USPTO's own PDF prints 08-12).
    var match = null;
    var newest = null;
    var newestPdf = null;
    for (var i = 0; i < listings.length; i++) {
      var l = listings[i];
      if (compareRevisions(printed, l.revision) === 0 && !match) match = l;
      if (!newest || compareRevisions(l.revision, newest.revision) > 0) newest = l;
      if (l.source === "pdf" && (!newestPdf || compareRevisions(l.revision, newestPdf.revision) > 0)) newestPdf = l;
    }
    var newestRef = newestPdf || newest;

    // Rules B-D — approval date has passed.
    if (expiry) {
      var passed = "Approved for use through " + usDate(expiry) + ", which has passed";
      if (compareRevisions(printed, newest.revision) < 0) {
        var reasonsB = [
          passed + ", and a newer revision of " + code + " is listed on uspto.gov " +
            "(this form: rev " + printed + "; newest listed: rev " + newest.revision + ").",
          "Download the current version from uspto.gov before filing."
        ];
        if (match && match.page === "pre-2012") {
          reasonsB.push("This revision is still listed for applications filed BEFORE September 16, 2012.");
        }
        if (staleNote) reasonsB.push(staleNote + ".");
        return verdict("outdated", reasonsB);
      }
      if (match) {
        var reasonsC = [
          passed + ", but rev " + printed + " is still the newest revision USPTO lists for " + code + "."
        ];
        if (staleNote) reasonsC.push(staleNote + ".");
        return verdict("current", reasonsC);
      }
      return verdict("unknown", [
        passed + ", and rev " + printed + " of " + code + " is not in the USPTO form list" +
          (staleNote ? " (" + staleNote + ")" : "") + ".",
        "Verify against uspto.gov."
      ]);
    }

    // Row 4 — printed revision is one USPTO currently lists: current.
    if (match) {
      var reasons = [
        "Current USPTO form (" + code + ", rev " + printed + ")."
      ];
      if (match.page === "pre-2012") {
        reasons.push(
          "This revision is listed on USPTO's page for applications filed " +
          "BEFORE September 16, 2012" +
          (compareRevisions(newest.revision, printed) > 0
            ? "; a newer revision (rev " + newest.revision + ") is listed for later applications."
            : ".")
        );
      }
      if (staleNote) reasons.push(staleNote + ".");
      return verdict("current", reasons);
    }

    // Row 5 — not a listed revision AND a newer one is listed: outdated.
    // This is the ONLY path to a negative verdict.
    if (compareRevisions(printed, newestRef.revision) < 0) {
      return verdict("outdated", [
        "A newer revision of " + code + " is listed on uspto.gov " +
          "(this form: rev " + printed + "; listed: rev " + listedText(listings) + ").",
        "Download the current version from uspto.gov before filing."
      ]);
    }

    // Row 6 — printed NEWER than everything listed: our data may be stale.
    if (newestPdf) {
      return verdict("unknown", [
        "This " + code + " (rev " + printed + ") is not a listed revision, but it is " +
          "newer than the copy USPTO currently serves (rev " + newestPdf.revision + ").",
        "Verify against uspto.gov."
      ]);
    }
    return verdict("unknown", [
      "This " + code + " (rev " + printed + ") appears NEWER than the revision " +
        "in our data (rev " + newest.revision + ") — our data may be out of date.",
      "Verify against uspto.gov."
    ]);
  }

  /**
   * Every revision USPTO currently lists for this code, as
   * [{revision:"YYYY-MM", page:"post-2012"|"pre-2012"|undefined}].
   * A code can be listed twice with different revisions: once on the main
   * forms page and once on the page for applications filed before
   * Sept 16, 2012 (e.g. SB/36). Invalid tokens are dropped, never guessed.
   */
  function listingsOf(entry) {
    var out = [];
    var src = Object.prototype.toString.call(entry.listed) === "[object Array]"
      ? entry.listed
      : [{ revision: entry.currentRevision }];
    for (var i = 0; i < src.length; i++) {
      var r = src[i] && src[i].revision;
      if (typeof r === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(r)) {
        out.push({ revision: r, page: src[i].page, source: src[i].source });
      }
    }
    return out;
  }

  function listedText(listings) {
    var parts = [];
    for (var i = 0; i < listings.length; i++) {
      parts.push(listings[i].revision +
        (listings[i].page === "pre-2012" ? " for pre-Sept-2012 applications" : ""));
    }
    return parts.join(", ");
  }

  function isoDay(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  /** "2027-11-30" -> "11/30/2027", as printed on USPTO forms. */
  function usDate(iso) {
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? m[2] + "/" + m[3] + "/" + m[1] : String(iso);
  }
  /** Newest listed revision of code that is newer than rev, or null. */
  function newestListedAbove(manifest, code, rev) {
    if (!rev) return null;
    var entry = findByCode(manifest, code);
    if (!entry) return null;
    var ls = listingsOf(entry), best = null;
    for (var i = 0; i < ls.length; i++) {
      if (compareRevisions(ls[i].revision, rev) > 0 && (!best || compareRevisions(ls[i].revision, best) > 0)) best = ls[i].revision;
    }
    return best;
  }

  function isUsableManifest(m) {
    return m && m.schemaVersion === 1 && Object.prototype.toString.call(m.forms) === "[object Array]";
  }

  /**
   * The manifest entry for a code, with the listings of its qualified
   * variants folded in. USPTO lists some forms only under a qualified code,
   * e.g. "SB/08 – Patent Center" (rev 03/2026) or "SB/30 Patent Center",
   * while the PDF itself prints plain "PTO/SB/08 (03-26)". A variant is
   * "<code> <qualifier>"; the space keeps SB/08 apart from SB/08A.
   */
  function findByCode(manifest, code) {
    var base = null;
    var listed = [];
    for (var i = 0; i < manifest.forms.length; i++) {
      var f = manifest.forms[i];
      if (!f || typeof f.code !== "string") continue;
      var c = f.code.toUpperCase();
      if (c !== code && c.indexOf(code + " ") !== 0) continue;
      if (c === code || !base) base = f;
      var ls = listingsOf(f);
      for (var j = 0; j < ls.length; j++) listed.push(ls[j]);
    }
    if (!base) return null;
    return { code: code, title: base.title, currentRevision: base.currentRevision, listed: listed };
  }

  function staleness(manifest, today) {
    if (!manifest.generatedAt) return "form data age unknown";
    var t = Date.parse(manifest.generatedAt);
    if (isNaN(t)) return "form data age unknown";
    var days = (today.getTime() - t) / 86400000;
    if (days > STALE_DAYS) {
      return "form data may be out of date (last updated " +
        Math.floor(days) + " days ago)";
    }
    return null;
  }

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July",
    "August", "September", "October", "November", "December"];

  /** "2026-03" -> "March 2026" (for the popup, so users can cross-check). */
  function revisionInWords(rev) {
    var m = typeof rev === "string" && rev.match(/^(\d{4})-(\d{2})$/);
    return m ? MONTHS[parseInt(m[2], 10) - 1] + " " + m[1] : null;
  }

  function pagesText(pages) {
    if (!pages || !pages.length) return "";
    var first = pages[0], last = pages[pages.length - 1];
    return first === last ? "page " + first : "pages " + first + "-" + last;
  }

  /**
   * Evaluate EVERY form found in a document (identifyForms output), so a
   * combined PDF gets one line per form instead of a refusal.
   * @param {object} found - identifyForms() result.
   * @param {object|null} manifest - live manifest, or the built-in snapshot
   *        marked {builtIn: true}, or null.
   * @param {Date} [today]
   * @param {function(number[]):object} [ombFor] - OMB data for a form's pages
   *        (tooltip flavour only).
   * @returns {{state:"current"|"outdated"|"unknown"|"none",
   *            items: Array<{code:string, pages:number[], printedRevision:string,
   *                          revision:string|null, verdict:object}>,
   *            best:string, worst:string, mixed:boolean,
   *            summary:string, message:string}}
   *   best/worst are the best and worst item states (the toolbar icon shows
   *   both halves when they differ, so a mixed PDF with a problem is visible
   *   at a glance).
   *   state is the WORST of the items: any outdated -> outdated; all
   *   current -> current; otherwise unknown. "none" = no USPTO form at all.
   */
  function evaluateDocument(found, manifest, today, ombFor) {
    found = found || { forms: [], unreadablePages: [], mentions: [] };
    var items = [];
    var lines = [];
    // Forms whose code is still unknown (resolveUnreadCodes not run, or it
    // found nothing) are reported as unreadable, never guessed.
    var forms = [];
    var unreadExtra = [];
    for (var u = 0; u < (found.forms || []).length; u++) {
      if (found.forms[u].code) forms.push(found.forms[u]);
      else unreadExtra = unreadExtra.concat(found.forms[u].pages);
    }
    for (var i = 0; i < forms.length; i++) {
      var f = forms[i];
      var v = evaluate({ code: f.code, revision: f.revision, confidence: "high" },
        ombFor ? ombFor(f.pages) : null, manifest, today);
      items.push({ code: f.code, pages: f.pages, printedRevision: f.printedRevision,
        revision: f.revision, verdict: v });
      var words = revisionInWords(f.revision);
      lines.push(
        (forms.length > 1 ? (i + 1) + ". " : "") +
        printedCode(f.code) + " (" + pagesText(f.pages) + ")\n" +
        (f.codeSource ? "   Form number not readable in this PDF; identified from its " + f.codeSource + ".\n" : "") +
        "   Revision read from the form: " + (f.printedRevision || "none") +
        (words ? " = " + words : "") + "\n" +
        "   " + v.state.toUpperCase() + ": " + v.reasons.join(" ")
      );
    }

    var state;
    var unread = (found.unreadablePages || []).concat(unreadExtra).sort(function (a, b) { return a - b; });
    if (unread.length) {
      lines.push(
        (forms.length ? "Also: " : "") + pagesText(unread) +
        ": could not read a form number with its revision (the PDF's text may not be " +
        "extractable). Mentions " + (found.mentions || []).join(", ") +
        ". Verify against uspto.gov."
      );
    }
    if (!forms.length && !unread.length) {
      state = "none";
      lines.push("This document does not appear to be a USPTO form.");
    } else {
      var anyOutdated = false, allCurrent = !unread.length;
      for (var k = 0; k < items.length; k++) {
        if (items[k].verdict.state === "outdated") anyOutdated = true;
        if (items[k].verdict.state !== "current") allCurrent = false;
      }
      state = anyOutdated ? "outdated" : (allCurrent ? "current" : "unknown");
    }

    // Best and worst verdict among the forms, for the split toolbar icon.
    // RANK: higher = better. "unknown" covers unreadable pages too.
    var RANK = { outdated: 0, unknown: 1, current: 2 };
    var best = null, worst = null;
    for (var b = 0; b < items.length; b++) {
      var st = items[b].verdict.state;
      if (best === null || RANK[st] > RANK[best]) best = st;
      if (worst === null || RANK[st] < RANK[worst]) worst = st;
    }
    if (unread.length) {
      if (best === null || RANK.unknown > RANK[best]) best = "unknown";
      if (worst === null || RANK.unknown < RANK[worst]) worst = "unknown";
    }
    if (state === "none") { best = "none"; worst = "none"; }

    var summary = forms.length > 1
      ? forms.length + " USPTO forms found"
      : (forms.length === 1 ? "USPTO form " + printedCode(forms[0].code) : "");
    return {
      state: state,
      best: best,
      worst: worst,
      mixed: best !== worst,
      items: items,
      summary: summary,
      message: lines.join("\n\n") + "\n\n" + DISCLAIMER
    };
  }

  /** Canonical "SB/08" -> "PTO/SB/08", as printed on the form. */
  function printedCode(code) {
    return /^(SB|AIA)\//.test(code) ? "PTO/" + code : code;
  }

  NS.evaluateDocument = evaluateDocument;
  NS.revisionInWords = revisionInWords;
  NS.evaluate = evaluate;
  NS.DISCLAIMER = DISCLAIMER;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { evaluate: evaluate, evaluateDocument: evaluateDocument,
      revisionInWords: revisionInWords, DISCLAIMER: DISCLAIMER };
  }
})(this);
