/* form-identifier.js — Kolslaw USPTO Form Status Checker (core)
 *
 * Identifies which USPTO form (if any) the open document is, and extracts its
 * printed revision. Output "code" is the canonical join key shared with the
 * manifest (doc §6):
 *
 *   printed on form        canonical code
 *   ---------------        --------------
 *   PTO/SB/15A (07-14)  -> SB/15A     rev 2014-07
 *   PTO/AIA/14 (01-22)  -> AIA/14     rev 2022-01
 *   PTOL-85  (03-26)    -> PTOL-85    rev 2026-03
 *   PTO-2038 (11-23)    -> PTO-2038   rev 2023-11
 *
 * Canonicalization rules:
 *  - uppercase everywhere ("PTO-2042a" -> "PTO-2042A"; page's "SB/08a" -> "SB/08A")
 *  - the PTO/ prefix on SB and AIA codes is stripped (PTO/SB/15A == SB/15A)
 *  - letter suffixes are PRESERVED: SB/08A, SB/08B, SB/08C are three different
 *    forms and must never collapse
 *  - PTOL-* and PTO-* are distinct families and keep their prefixes
 *
 * Confidence is CONSERVATIVE (doc §7.2): more than one distinct form HEADER
 * (a code printed with its revision, like "PTO/SB/30 (11-23)") suggests a
 * combined multi-form filing -> "low", which the evaluator turns into
 * Unknown. Cross-references in instructions ("use form PTO-2038") have no
 * revision marker and do not count. Zero codes -> "none". This is the
 * primary guard against false alerts, which erode trust faster than no tool.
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

  // One pattern per code family. Each captures (code, optional "(rev)") pairs.
  // Suffix letters like 15A / 64PCT are part of the code and captured.
  var FAMILY_PATTERNS = [
    // PTO/SB/15A (07-14)   also matches bare "SB/15A" as printed on some pages
    /(?:PTO\/)?(SB|AIA)\/(\d+[A-Za-z]*)\s*(\(\s*\d{1,2}[\/\-]\d{2,4}\s*\))?/g,
    // PTOL-85 (03-26), PTOL-413A
    /(PTOL)-(\d+[A-Za-z]*)\s*(\(\s*\d{1,2}[\/\-]\d{2,4}\s*\))?/g,
    // PTO-2038 (11-23), PTO-1595, PTO-2042a  (but NOT "PTO/SB/..", handled above;
    // the [^\/] guard below prevents matching the "PTO" inside "PTO/SB/")
    /(PTO)-(\d+[A-Za-z]*)\s*(\(\s*\d{1,2}[\/\-]\d{2,4}\s*\))?/g
  ];

  /**
   * @param {string} documentText - full extracted text of the PDF.
   * @param {string[]} [docFields] - form field names (reserved for future
   *        heuristics; accepted so the glue's call signature is stable).
   * @returns {{code: string|null, revision: string|null,
   *            confidence: "high"|"low"|"none"}}
   *          revision is canonical "YYYY-MM" via revision-parser, or null.
   */
  /**
   * Undo the spacing that PDF word extraction adds. Acrobat's
   * getPageNthWord() can split "PTO/SB/15A (07-14)" into separate words, and
   * the glue joins words with spaces, giving e.g. "PTO/ SB/ 15A ( 07- 14)".
   * We close up spaces around "/" and "-" and inside parentheses so the
   * family patterns see one token again. Pure function, unit-tested.
   */
  function normalizeExtractedText(text) {
    return text
      .replace(/[\u00A0\t ]+/g, " ")
      .replace(/ ?([\/\-\u2010\u2011\u2013]) ?/g, function (all, dash) {
        return dash === "/" ? "/" : "-";
      })
      .replace(/\( ?/g, "(")
      .replace(/ ?\)/g, ")");
  }

  /**
   * @param {string} documentText - full extracted text of the PDF.
   * @param {string[]} [docFields] - form field names (reserved for future
   *        heuristics; accepted so the glue's call signature is stable).
   * @returns {{code: string|null, revision: string|null,
   *            confidence: "high"|"low"|"none"}}
   *          revision is canonical "YYYY-MM" via revision-parser, or null.
   *
   * How confidence is decided:
   *  - A code printed WITH a revision marker, like "PTO/SB/30 (11-23)", is a
   *    form header. A code WITHOUT one, like "attach form PTO-2038", is
   *    usually a cross-reference in the instructions, so it does not count
   *    as a second form.
   *  - Exactly one distinct header code -> "high".
   *  - Two or more distinct header codes -> "low" (combined filing).
   *  - No header code but exactly one bare code -> "high" with revision null
   *    (the evaluator then says it cannot compare revisions).
   *  - No header code and several bare codes -> "low".
   */
  function identifyForm(documentText, docFields) {
    var none = { code: null, revision: null, confidence: "none" };
    if (typeof documentText !== "string" || !documentText) return none;

    var parseRevision = NS.parseRevision
      ? NS.parseRevision
      : require("./revision-parser").parseRevision; // Node test path

    var text = normalizeExtractedText(documentText);

    var headers = {};      // code -> raw revision marker (first seen)
    var headerOrder = [];  // header codes in order of position in the text
    var bare = {};         // codes seen without a revision marker
    var bareOrder = [];
    var hits = [];         // {pos, code, rev} for every match, all families

    for (var p = 0; p < FAMILY_PATTERNS.length; p++) {
      var re = FAMILY_PATTERNS[p];
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(text)) !== null) {
        var family = m[1].toUpperCase();
        // The bare "PTO-" pattern must not re-capture the "PTO" that begins
        // "PTO/SB/..." (the "/" breaks "-\d" already; this is belt and braces).
        if (family === "PTO" && text.charAt(m.index + 3) === "/") continue;
        var number = m[2].toUpperCase();
        var code = (family === "SB" || family === "AIA")
          ? family + "/" + number
          : family + "-" + number;
        hits.push({ pos: m.index, code: code, rev: m[3] || null });
      }
    }
    // Process in reading order so "first seen" means first on the page,
    // not first in the list of patterns.
    hits.sort(function (a, b) { return a.pos - b.pos; });

    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      if (h.rev) {
        if (!headers.hasOwnProperty(h.code)) {
          headers[h.code] = h.rev;
          headerOrder.push(h.code);
        }
      } else if (!bare.hasOwnProperty(h.code)) {
        bare[h.code] = true;
        bareOrder.push(h.code);
      }
    }

    if (headerOrder.length > 0) {
      var code1 = headerOrder[0];
      return {
        code: code1,
        revision: parseRevision(headers[code1]),
        confidence: headerOrder.length === 1 ? "high" : "low"
      };
    }
    if (bareOrder.length === 0) return none;
    return {
      code: bareOrder[0],
      revision: null,
      confidence: bareOrder.length === 1 ? "high" : "low"
    };
  }

  NS.identifyForm = identifyForm;
  NS.normalizeExtractedText = normalizeExtractedText;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { identifyForm: identifyForm, normalizeExtractedText: normalizeExtractedText };
  }
})(this);
