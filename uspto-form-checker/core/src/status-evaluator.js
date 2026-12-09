/* status-evaluator.js — KolsLaw USPTO Form Status Checker (core)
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
 * |                 |          |                  | one is listed     |          |
 * | high            |   yes    |      found       | newer than ALL    | unknown  |
 * | high            |   yes    |      found       |    unparseable    | unknown  |
 *
 * Non-negotiables encoded here (doc §4):
 *  - An old revision date NEVER by itself means outdated. SB/15A (07-14) and
 *    SB/453 (01-21) are current forms.
 *  - The OMB number/date NEVER changes state; it is tooltip flavor only.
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
   *        output of parseOmb(). NEVER affects state; may flavor the tooltip.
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
    if (formId.confidence === "low") {
      return verdict("unknown", [
        "Multiple form codes detected (combined filing?) — cannot assess a single form.",
        "Check each form individually against uspto.gov."
      ]);
    }

    var code = formId.code;

    // Row 2 — no usable manifest (offline / Reader / fetch failed / invalid).
    if (!manifest || !isUsableManifest(manifest)) {
      return verdict("unknown", [
        "Recognized USPTO form " + code + ", but current-form data is unavailable " +
        "(offline, or this PDF app cannot fetch it).",
        "Verify against uspto.gov."
      ]);
    }

    var staleNote = staleness(manifest, today);
    var entry = findByCode(manifest, code);

    // Row 3 — code not listed. Unknown, NEVER "retired".
    if (!entry) {
      return verdict("unknown", [
        code + " was not found in the USPTO form lists we track" +
          (staleNote ? " (" + staleNote + ")" : "") + ".",
        "This does not mean the form is invalid — verify on uspto.gov."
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

    var match = null;
    var newest = null;
    for (var i = 0; i < listings.length; i++) {
      var l = listings[i];
      if (compareRevisions(printed, l.revision) === 0 && !match) match = l;
      if (!newest || compareRevisions(l.revision, newest.revision) > 0) newest = l;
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
      if (omb && omb.expiryDate) {
        // PRA education, never a status signal (USPTO's own page says the
        // printed expiration is an OMB artifact, not an invalidity date).
        reasons.push(
          "The printed OMB date is a Paperwork Reduction Act artifact and " +
          "does not affect validity."
        );
      }
      return verdict("current", reasons);
    }

    // Row 5 — not a listed revision AND a newer one is listed: outdated.
    // This is the ONLY path to a negative verdict.
    if (compareRevisions(printed, newest.revision) < 0) {
      return verdict("outdated", [
        "A newer revision of " + code + " is listed on uspto.gov " +
          "(this form: rev " + printed + "; listed: rev " + listedText(listings) + ").",
        "Download the current version from uspto.gov before filing."
      ]);
    }

    // Row 6 — printed NEWER than everything listed: our data may be stale.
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
        out.push({ revision: r, page: src[i].page });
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

  function isUsableManifest(m) {
    return m && m.schemaVersion === 1 && Object.prototype.toString.call(m.forms) === "[object Array]";
  }

  function findByCode(manifest, code) {
    for (var i = 0; i < manifest.forms.length; i++) {
      var f = manifest.forms[i];
      if (f && typeof f.code === "string" && f.code.toUpperCase() === code) return f;
    }
    return null;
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

  NS.evaluate = evaluate;
  NS.DISCLAIMER = DISCLAIMER;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { evaluate: evaluate, DISCLAIMER: DISCLAIMER };
  }
})(this);
