/* status-evaluator.js — Kolslaw USPTO Form Status Checker (core)
 *
 * TRAFFIC LIGHTS (Kieran, 2026-12-10). This module owns ALL user-facing
 * wording so the UI can never drift from the logic. "Latest" = the newest
 * revision USPTO currently serves as a PDF (listing source "pdf"), else the
 * newest listed.
 *
 *   state      colour  when
 *   ---------  ------  -------------------------------------------------------
 *   current    green   the printed revision is listed (the latest one) and the
 *                      form's "Approved for use through" date has not passed
 *                      (or the form prints none)
 *   attention  yellow  latest revision, approval date passed, and USPTO now
 *                      serves the same form with a later approval date
 *              yellow  latest revision, approval date passed, no newer one
 *              yellow  revision listed only for pre-Sept-16-2012 applications
 *   outdated   red     an older revision than one USPTO lists (any listing,
 *                      page date included: SB/08a (01-10) vs 06/2015)
 *   withdrawn  red X   USPTO lists the code on neither forms page AND the
 *                      approval date has passed (SB/17P through 11/30/2020)
 *   unknown    grey    not identified; not listed and not expired; printed
 *                      newer than anything listed; no list
 *
 * The OMB control NUMBER never changes the result. An old revision date on
 * its own never means red (SB/453 (01-21) is current).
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
    return colour(state, "Grey: " + reasons[0], reasons.slice(1));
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
    var expired = !!(expiry && expiry < isoDay(today));
    var printed = formId.revision;
    var approvalLine = expiry
      ? "Approved for use through " + usDate(expiry) + (expired ? " (passed)." : " (not passed).")
      : "No \"Approved for use through\" date found on the form.";
    var revLine = printed ? "Revision printed on the form: " + revShort(printed) + "." : "No revision found on the form.";

    // No list at all (should not happen: the plugin carries one).
    if (!manifest || !isUsableManifest(manifest)) {
      return colour("unknown",
        "Grey: recognized " + code + ", but no USPTO form list was available to compare it with.",
        [revLine, approvalLine], formsPageLink(code));
    }

    var staleNote = staleness(manifest, today);
    var entry = findByCode(manifest, code);
    var listNote = manifest.builtIn
      ? "Compared with the USPTO form list " + (manifest.localLabel || "built into this plugin") +
        (manifest.generatedAt ? " (" + String(manifest.generatedAt).slice(0, 10) + ")" : "") + "."
      : "Compared with the latest USPTO form list" +
        (manifest.generatedAt ? " (" + String(manifest.generatedAt).slice(0, 10) + ")" : "") + ".";
    var data = [revLine, approvalLine];
    function done(state, headline, extra, url) {
      var d = data.concat(extra || []);
      d.push(listNote);
      if (staleNote) d.push(staleNote.charAt(0).toUpperCase() + staleNote.slice(1) + ".");
      return colour(state, headline, d, url);
    }

    // RED X — USPTO no longer lists this form code at all, and its approval
    // has run out (Kieran, 2026-12-10).
    if (!entry) {
      if (expired) {
        return done("withdrawn",
          "Red X: USPTO no longer offers " + code + ". Its approval has run out and it is not on " +
            "either USPTO forms page, so it has probably been withdrawn or replaced.",
          [code + " is not listed on USPTO's forms pages."], FORMS_PAGE);
      }
      return done("unknown",
        "Grey: " + code + " is not in USPTO's form lists, so its status can't be confirmed. " +
          "That does not mean it is invalid.",
        [code + " is not listed on USPTO's forms pages."], formsPageLink(code));
    }

    var listings = listingsOf(entry);
    var link = entry.url || formsPageLink(code);
    if (!printed || listings.length === 0) {
      return done("unknown",
        "Grey: recognized " + code + ", but its revision could not be compared.", [], link);
    }

    // The latest revision: newest one USPTO currently serves as a PDF when
    // known, else the newest listed. "Older version" is judged against the
    // newest listing of any kind (a page date counts: SB/08a (01-10) is
    // older than the 06/2015 listing).
    var match = null, newest = null, newestPdf = null;
    for (var i = 0; i < listings.length; i++) {
      var l = listings[i];
      if (compareRevisions(printed, l.revision) === 0 && !match) match = l;
      if (!newest || compareRevisions(l.revision, newest.revision) > 0) newest = l;
      if (l.source === "pdf" && (!newestPdf || compareRevisions(l.revision, newestPdf.revision) > 0)) newestPdf = l;
    }
    var latest = newestPdf || newest;
    if (newestPdf && compareRevisions(newest.revision, newestPdf.revision) > 0) {
      // USPTO's page date and the revision printed on its PDF can differ
      // (SB/08a: page says 06-15, the PDF prints 07-09).
      data.push("USPTO's forms page lists " + code + " as revision " + revShort(newest.revision) +
        "; the PDF it serves prints " + revShort(newestPdf.revision) +
        (newestPdf.approvedThrough ? ", approved through " + usDate(newestPdf.approvedThrough) : "") + ".");
    } else {
      data.push("Latest revision USPTO lists for " + code + ": " + revShort(latest.revision) +
        (latest.approvedThrough ? ", approved through " + usDate(latest.approvedThrough) : "") + ".");
    }

    if (!match) {
      if (compareRevisions(printed, newest.revision) < 0) {
        return done("outdated",
          "Red: this is an older version of " + code + ". USPTO has a newer revision (" +
            revShort(newest.revision) + "). Download the current form before filing.", [], link);
      }
      return done("unknown",
        "Grey: this " + code + " (" + revShort(printed) + ") is newer than anything in our USPTO " +
          "form list, so it can't be confirmed yet.", [], link);
    }

    // Listed, but only for applications filed before Sept 16, 2012.
    if (match.page === "pre-2012" && compareRevisions(latest.revision, printed) > 0) {
      return done("attention",
        "Yellow: this " + code + " revision is only for applications filed BEFORE September 16, " +
          "2012. For later applications use revision " + revShort(latest.revision) + ".", [], link);
    }

    // The latest revision (or one USPTO still serves).
    if (!expired) {
      return done("current",
        "Green: this is the current " + code + " and its approval date has not passed.", [], link);
    }
    if (latest.approvedThrough && latest.approvedThrough > expiry) {
      return done("attention",
        "Yellow: this is the latest version of " + code + ", but this copy's approval date has " +
          "passed. USPTO now serves the same form approved through " + usDate(latest.approvedThrough) +
          ": download a fresh copy before filing.", [], link);
    }
    return done("attention",
      "Yellow: this is the latest version of " + code + ", but its approval date has passed and " +
        "USPTO has not issued a newer one yet. It can still be used; check uspto.gov if unsure.",
      [], link);
  }

  var FORMS_PAGE = "https://www.uspto.gov/patents/apply/forms";

  /** Forms page scrolled to the form's code (text fragment; Chrome/Edge). */
  function formsPageLink(code) {
    return code ? FORMS_PAGE + "#:~:text=" + encodeURIComponent(String(code)) : FORMS_PAGE;
  }

  /** "2026-03" -> "03-26 (March 2026)". */
  function revShort(rev) {
    var m = typeof rev === "string" && rev.match(/^(\d{4})-(\d{2})$/);
    return m ? m[2] + "-" + m[1].slice(2) + " (" + revisionInWords(rev) + ")" : String(rev);
  }

  /**
   * A verdict with a traffic-light state:
   *   current   green   latest revision, approval date not passed
   *   attention yellow  latest revision but approval passed, or pre-2012-only
   *   outdated  red     an older revision than USPTO's latest
   *   withdrawn red X   USPTO no longer lists the form, approval passed
   *   unknown   grey    could not decide
   */
  function colour(state, headline, data, url) {
    return {
      state: state,
      headline: headline,
      data: data,
      url: url || FORMS_PAGE,
      reasons: [headline].concat(data),
      tooltip: headline + " " + data.join(" ") + " — " + DISCLAIMER
    };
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
        out.push({ revision: r, page: src[i].page, source: src[i].source,
          approvedThrough: src[i].approvedThrough });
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
    var url = null;
    for (var i = 0; i < manifest.forms.length; i++) {
      var f = manifest.forms[i];
      if (!f || typeof f.code !== "string") continue;
      var c = f.code.toUpperCase();
      if (c !== code && c.indexOf(code + " ") !== 0) continue;
      if (c === code || !base) base = f;
      var ls = listingsOf(f);
      for (var j = 0; j < ls.length; j++) listed.push(ls[j]);
      if (!url && f.url) url = f.url;
    }
    if (!base) return null;
    return { code: code, title: base.title, currentRevision: base.currentRevision, listed: listed,
      url: base.url || url };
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

  // Higher = better. The toolbar and the popup's overall colour use the worst.
  var RANK = { withdrawn: 0, outdated: 1, unknown: 2, attention: 3, current: 4 };
  var COLOUR_WORD = { current: "green", attention: "yellow", outdated: "red",
    withdrawn: "red X", unknown: "grey" };

  /**
   * Evaluate EVERY form found in a document (identifyForms output).
   * @param {object} found - identifyForms() result (after resolveUnreadCodes).
   * @param {object|null} manifest - a USPTO form list ({builtIn:true} if local).
   * @param {Date} [today]
   * @param {function(number[]):object} [ombFor] - parseOmb() of a form's first page.
   * @returns {{state:string, best:string, worst:string, mixed:boolean,
   *            items:Array, summary:string, message:string, url:string}}
   *   state = worst item state (withdrawn < outdated < unknown < attention <
   *   current), "none" when the PDF holds no USPTO form. url = the USPTO link
   *   for the worst form (the one to fix first).
   */
  function evaluateDocument(found, manifest, today, ombFor) {
    found = found || { forms: [], unreadablePages: [], mentions: [] };
    var items = [];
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
        revision: f.revision, codeSource: f.codeSource, verdict: v });
    }
    var unread = (found.unreadablePages || []).concat(unreadExtra).sort(function (a, b) { return a - b; });

    if (!items.length && !unread.length) {
      return { state: "none", best: "none", worst: "none", mixed: false, items: [], summary: "",
        url: FORMS_PAGE,
        message: "No USPTO form found in this PDF.\n\n" + DISCLAIMER };
    }

    var best = null, worst = null, worstItem = null;
    for (var k = 0; k < items.length; k++) {
      var st = items[k].verdict.state;
      if (best === null || RANK[st] > RANK[best]) best = st;
      if (worst === null || RANK[st] < RANK[worst]) { worst = st; worstItem = items[k]; }
    }
    if (unread.length) {
      if (best === null || RANK.unknown > RANK[best]) best = "unknown";
      if (worst === null || RANK.unknown < RANK[worst]) { worst = "unknown"; worstItem = null; }
    }

    // Block per form: headline (the colour in plain words), then the data.
    function block(it, n) {
      var lines = [(n ? n + ". " : "") + printedCode(it.code) + ", " + pagesText(it.pages) + " - " +
        it.verdict.headline];
      lines.push("   What the checker read:");
      if (it.codeSource) lines.push("   - Form number not readable in this PDF; identified from its " + it.codeSource + ".");
      for (var d = 0; d < it.verdict.data.length; d++) lines.push("   - " + it.verdict.data[d]);
      return lines.join("\n");
    }

    var parts = [];
    if (items.length + (unread.length ? 1 : 0) > 1) {
      var counts = {};
      for (var c = 0; c < items.length; c++) {
        var w = COLOUR_WORD[items[c].verdict.state];
        counts[w] = (counts[w] || 0) + 1;
      }
      var bits = [];
      var order = ["red X", "red", "yellow", "grey", "green"];
      for (var o = 0; o < order.length; o++) if (counts[order[o]]) bits.push(counts[order[o]] + " " + order[o]);
      parts.push("This PDF contains " + items.length + " USPTO form" + (items.length === 1 ? "" : "s") +
        (bits.length ? " (" + bits.join(", ") + ")" : "") +
        ". The button shows the worst result on the front page and the best on the page behind.");
    }
    for (var j = 0; j < items.length; j++) parts.push(block(items[j], items.length > 1 ? j + 1 : 0));
    if (unread.length) {
      parts.push((items.length ? "Also, " : "Grey: ") + pagesText(unread) +
        ": a USPTO form number with its revision could not be read (the PDF's text may not be " +
        "extractable)." + ((found.mentions || []).length ? " The text mentions " + found.mentions.join(", ") + "." : ""));
    }

    var summary = items.length > 1
      ? items.length + " USPTO forms found"
      : (items.length === 1 ? "USPTO form " + printedCode(items[0].code) : "");
    return {
      state: worst,
      best: best,
      worst: worst,
      mixed: best !== worst,
      items: items,
      summary: summary,
      url: worstItem ? worstItem.verdict.url : FORMS_PAGE,
      message: parts.join("\n\n") + "\n\n" + DISCLAIMER
    };
  }

  /** Canonical "SB/08" -> "PTO/SB/08", as printed on the form. */
  function printedCode(code) {
    return /^(SB|AIA)\//.test(code) ? "PTO/" + code : code;
  }

  NS.evaluateDocument = evaluateDocument;
  NS.STATE_RANK = RANK;
  NS.revisionInWords = revisionInWords;
  NS.evaluate = evaluate;
  NS.DISCLAIMER = DISCLAIMER;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { evaluate: evaluate, evaluateDocument: evaluateDocument,
      revisionInWords: revisionInWords, DISCLAIMER: DISCLAIMER };
  }
})(this);
