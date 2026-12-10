/* revision-parser.js — Kolslaw USPTO Form Status Checker (core)
 *
 * Converts every revision format USPTO uses into ONE canonical token: "YYYY-MM".
 * This token is the load-bearing comparison for the Current/Outdated verdict,
 * so it must never guess. Anything unrecognized returns null, and null always
 * degrades to the "Unknown" state upstream.
 *
 * Known input formats (see engineering doc §6):
 *   "(07-14)"   printed on forms          -> "2014-07"
 *   "07/2014"   USPTO page "Updated" col  -> "2014-07"
 *   "01-2021"   occasional variant        -> "2021-01"
 *   "2021-01"   already canonical         -> "2021-01"
 *   "(07-07)"   two-digit year            -> "2007-07"  (2000s assumed; USPTO
 *                                            two-digit-year forms are all post-2000)
 *
 * ES5 only: this file also runs inside the Acrobat JavaScript interpreter.
 */
(function (root) {
  "use strict";

  // Namespace. Inside Acrobat/PDF-XChange the bundle declares a global
  // `var KOLSLAW` first, so we never depend on what `this` means in a
  // folder-level script. In Node (tests) we fall back to module scope.
  var NS = (typeof KOLSLAW !== "undefined" && KOLSLAW) ? KOLSLAW
    : (root.KOLSLAW = root.KOLSLAW || {});

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  /**
   * @param {string} raw - a raw revision marker, with or without parentheses.
   * @returns {string|null} canonical "YYYY-MM", or null if not confidently parseable.
   */
  function parseRevision(raw) {
    if (typeof raw !== "string") return null;

    // Strip surrounding parentheses and whitespace: "(07-14)" -> "07-14"
    var s = raw.replace(/[()]/g, "").replace(/^\s+|\s+$/g, "");
    if (!s) return null;

    var m, year, month;

    // Already canonical: YYYY-MM
    m = s.match(/^(\d{4})-(\d{1,2})$/);
    if (m) {
      year = parseInt(m[1], 10);
      month = parseInt(m[2], 10);
      return validYearMonth(year, month) ? year + "-" + pad2(month) : null;
    }

    // MM/YYYY or MM-YYYY (page "Updated" column style)
    m = s.match(/^(\d{1,2})[\/\-](\d{4})$/);
    if (m) {
      month = parseInt(m[1], 10);
      year = parseInt(m[2], 10);
      return validYearMonth(year, month) ? year + "-" + pad2(month) : null;
    }

    // MM-YY or MM/YY (printed-on-form style, two-digit year, 2000s assumed)
    m = s.match(/^(\d{1,2})[\/\-](\d{2})$/);
    if (m) {
      month = parseInt(m[1], 10);
      year = 2000 + parseInt(m[2], 10);
      return validYearMonth(year, month) ? year + "-" + pad2(month) : null;
    }

    return null;
  }

  function validYearMonth(year, month) {
    // Sanity window: USPTO's modern forms era. Outside it => refuse to guess.
    return year >= 1990 && year <= 2099 && month >= 1 && month <= 12;
  }

  /**
   * Lexicographic compare works because both sides are zero-padded "YYYY-MM".
   * @returns {number} -1 if a older than b, 0 if equal, 1 if a newer than b.
   */
  function compareRevisions(a, b) {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  }

  NS.parseRevision = parseRevision;
  NS.compareRevisions = compareRevisions;

  /* Node/test export (ignored by Acrobat) */
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseRevision: parseRevision, compareRevisions: compareRevisions };
  }
})(this);
