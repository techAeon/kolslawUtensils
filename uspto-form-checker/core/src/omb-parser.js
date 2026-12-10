/* omb-parser.js — Kolslaw USPTO Form Status Checker (core)
 *
 * Extracts the OMB control number and printed approved-through date, ONLY when
 * they appear as a real control-number construct. Two hard rules (doc §7.1):
 *
 *  1. NEVER match on the bare word "OMB". Every USPTO form carries a Privacy
 *     Act Statement whose prose mentions "the Office of Management and Budget
 *     (OMB) for legislative coordination and clearance" — e.g. PTO/SB/453 and
 *     PTO/SB/15A. A naive grep false-positives on that. We require the
 *     "OMB No./Control No. 0651-NNNN" construct.
 *
 *  2. Absent OMB data is the NORMAL case, not an error. Many live forms print
 *     no OMB number or date at all. Return { null, null } cleanly.
 *
 * The approval date drives the evaluator's rules A-D (Kieran, 2026-12-10):
 * not yet passed = current; passed + newer revision listed = outdated.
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

  var MONTHS31 = { 1: 31, 2: 29, 3: 31, 4: 30, 5: 31, 6: 30, 7: 31, 8: 31, 9: 30, 10: 31, 11: 30, 12: 31 };

  function pad2(n) { return n < 10 ? "0" + n : String(n); }

  /**
   * @param {string} documentText - full extracted text of the PDF.
   * @returns {{ombNumber: string|null, expiryDate: string|null}}
   *          expiryDate is ISO "YYYY-MM-DD" (day defaults to last-of-month
   *          when the form prints only MM/YYYY), or null.
   */
  function parseOmb(documentText) {
    var result = { ombNumber: null, expiryDate: null };
    if (typeof documentText !== "string" || !documentText) return result;
    // Real USPTO PDFs extract as "Approved for use through   11 /3 0 /20 2 7"
    // or "A pproved ... throug h", sometimes in garbled fonts: repair those
    // (form-identifier's repairText) and close up digit runs first.
    if (NS.repairText) documentText = NS.repairText(documentText);
    else if (typeof require === "function") {
      try { documentText = require("./form-identifier.js").repairText(documentText); } catch (e) {}
    }
    documentText = documentText
      .replace(/(\d)[ \u00A0]+(?=\d)/g, "$1")
      .replace(/(\d)[ \u00A0]*\/[ \u00A0]*(?=\d)/g, "$1/")
      .replace(/A[ ]?p[ ]?p[ ]?r[ ]?o[ ]?v[ ]?e[ ]?d/gi, "Approved")
      .replace(/t[ ]?h[ ]?r[ ]?o[ ]?u[ ]?g[ ]?h/gi, "through");

    // Control number: must be the explicit "OMB <No.|Number|Control No.> 0651-NNNN"
    // construct. USPTO's agency prefix is 0651; requiring it blocks stray numbers.
    var numMatch = documentText.match(
      /OMB[\s\u00A0]*(?:Control[\s\u00A0]*)?(?:No\.?|Number|#)[\s\u00A0:]*?(0651-\d{4})/i
    );
    if (numMatch) result.ombNumber = numMatch[1];

    // Expiry: must be anchored to an explicit approval/expiry phrase.
    // Formats seen: "Approved for use through 01/31/2027", "Expires 07/2014".
    var dateMatch = documentText.match(
      /(?:Approved[\s\u00A0]+for[\s\u00A0]+use[\s\u00A0]+through|Expires?)[\s\u00A0:]*?(\d{1,2})\/(?:(\d{1,2})\/)?(\d{4})/i
    );
    if (dateMatch) {
      var month = parseInt(dateMatch[1], 10);
      var year = parseInt(dateMatch[3], 10);
      var day = dateMatch[2] ? parseInt(dateMatch[2], 10) : null;
      if (month >= 1 && month <= 12 && year >= 1990 && year <= 2099) {
        if (day === null) day = MONTHS31[month];         // MM/YYYY -> last plausible day
        if (day >= 1 && day <= MONTHS31[month]) {
          result.expiryDate = year + "-" + pad2(month) + "-" + pad2(day);
        }
      }
    }

    return result;
  }

  NS.parseOmb = parseOmb;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseOmb: parseOmb };
  }
})(this);
