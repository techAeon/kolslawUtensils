/* form-identifier.js — Kolslaw USPTO Form Status Checker (core)
 *
 * Identifies which USPTO form(s) the open document contains, and the printed
 * revision of each. Output "code" is the canonical join key shared with the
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
 * HEADERS vs MENTIONS. A form identifies itself with a code printed WITH its
 * revision, like "PTO/SB/30 (11-23)", at the top of each page: a "header".
 * A code WITHOUT a revision ("use form PTO-2038", "PTO/AIA/14 or
 * equivalent") is a cross-reference: a "mention". Mentions never identify a
 * form and never count as a second form.
 *
 * PAGES. identifyForms() works page by page: the FIRST header on a page is
 * that page's form. Consecutive pages with the same header (or with no
 * header at all, like a Privacy Act page) belong to one form. A different
 * header on a later page starts a new form, so a combined PDF (IDS + ADS +
 * declaration) is reported form by form instead of being refused.
 *
 * Some USPTO PDFs embed the header in a font whose text cannot be extracted
 * cleanly (e.g. PTO/AIA/01 extracts as "PTO/$,$ (06-12)"). Then there is no
 * header to read, only mentions. That is reported as "unreadable" — never as
 * a combined filing, and never as the mentioned form.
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
    // PTO-2038 (11-23), PTO-1595, PTO-2042a  (but NOT "PTO/SB/..", handled above)
    /(PTO)-(\d+[A-Za-z]*)\s*(\(\s*\d{1,2}[\/\-]\d{2,4}\s*\))?/g
  ];

  function revisionParser() {
    return NS.parseRevision
      ? NS.parseRevision
      : require("./revision-parser").parseRevision; // Node test path
  }

  /**
   * Undo the spacing that PDF word extraction adds. Acrobat's
   * getPageNthWord() can split "PTO/SB/15A (07-14)" into separate words, and
   * the glue joins words with spaces, giving e.g. "PTO/ SB/ 15A ( 07- 14)".
   * We close up spaces around "/" and "-" and inside parentheses so the
   * family patterns see one token again. Pure function, unit-tested.
   */
  function normalizeExtractedText(text) {
    return text
      .replace(/[ \t ]+/g, " ")
      .replace(/ ?([\/\-‐‑–]) ?/g, function (all, dash) {
        return dash === "/" ? "/" : "-";
      })
      .replace(/\( ?/g, "(")
      .replace(/ ?\)/g, ")");
  }

  /**
   * Repair the two kinds of broken text USPTO PDFs produce, seen on the live
   * forms (Dec 2026) and mimicked by Acrobat-style extraction:
   *
   *  1. Glyph-index fonts: each character comes out 29 code points too low
   *     ("PTO/$,$\u0012\u0013\u0014 (06-12)" is "PTO/AIA/01 (06-12)").
   *     Control characters (never real text) are shifted back everywhere;
   *     the printable but wrong family letters ("$,$" = "AIA", "6%" = "SB")
   *     are shifted back only right after "PTO/".
   *  2. Word-export fonts whose digits come out as Greek/Coptic letters
   *     ("PTO/SB/ Ϯϵ ( ϭϭ Ͳ Ϯ ϯ )" is "PTO/SB/29 (11-23)").
   *
   * Then every header-shaped run is closed up: extraction often splits
   * "PTO/AIA/33 (11-23)" into "PTO/ AIA /3 3 ( 11 - 23 )" or
   * "PTO/SB/08 a ( 0 7 -0 9 )". A run is only closed up when the result is a
   * complete code + revision, so body text is never glued together.
   */
  function repairText(text) {
    var t = text
      .replace(/[\u0003-\u0008\u000B\u000E-\u001F]/g, function (c) {
        return String.fromCharCode(c.charCodeAt(0) + 29);
      })
      .replace(/[\u03EC-\u03F5]/g, function (c) {
        return String.fromCharCode(c.charCodeAt(0) - 0x3EC + 48);
      })
      .replace(/[\u0372\u2010\u2011\u2012\u2013\u2212]/g, "-");
    // Garbled family letters right after "PTO/": "$,$" -> "AIA", "6%" -> "SB".
    t = t.replace(/PTO\/\s*([$,6%]{2,3})(?=\s*\/?\s*\d)/g, function (all, fam) {
      var out = "";
      for (var i = 0; i < fam.length; i++) out += String.fromCharCode(fam.charCodeAt(i) + 29);
      return /^(AIA|SB)$/.test(out) ? "PTO/" + out : all;
    });
    // Close up header-shaped runs.
    return t.replace(/((?:PTOL?|SB|AIA)\s*[\/\-][^()\n\f]{0,24}?)\(([^()\n\f]{3,24})\)/g,
      function (all, pre, rev) {
        // "PTOL-85 Part B (08-25)" is printed for PTOL-85B.
        var code = pre.replace(/\s+/g, "").replace(/^(PTOL-\d+)Part([A-Z])$/i, "$1$2");
        var r = rev.replace(/\s+/g, "").replace(/^Rev\.?/i, "");
        if (!/^(?:PTO\/)?(?:SB|AIA)\/\d+[A-Za-z]{0,4}$|^PTOL?-\d+[A-Za-z]{0,4}$/.test(code)) return all;
        if (!/^\d{1,2}[\/\-]\d{2,4}$/.test(r)) return all;
        return code + " (" + r + ") ";
      });
  }

  /** Every code hit in reading order: {pos, code, rawRevision|null}. */
  function scanCodes(text) {
    var hits = [];
    for (var p = 0; p < FAMILY_PATTERNS.length; p++) {
      var re = FAMILY_PATTERNS[p];
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(text)) !== null) {
        var family = m[1].toUpperCase();
        if (family === "PTO" && text.charAt(m.index + 3) === "/") continue;
        var number = m[2].toUpperCase();
        var code = (family === "SB" || family === "AIA")
          ? family + "/" + number
          : family + "-" + number;
        hits.push({ pos: m.index, code: code, rawRevision: m[3] || null });
      }
    }
    hits.sort(function (a, b) { return a.pos - b.pos; });
    return hits;
  }

  /** "(03- 26 )" -> "03-26": the revision exactly as printed, for display. */
  function cleanRaw(raw) {
    return raw ? raw.replace(/[()\s]/g, "") : null;
  }

  function pushUnique(list, item) {
    for (var i = 0; i < list.length; i++) if (list[i] === item) return;
    list.push(item);
  }

  /**
   * One page: its header (first code printed with a revision) and the
   * codes it merely mentions.
   * @returns {{header: {code:string, revision:string|null, printedRevision:string}|null,
   *            mentions: string[]}}
   */
  function identifyPage(pageText) {
    var out = { header: null, mentions: [], formSign: false };
    if (typeof pageText !== "string" || !pageText) return out;
    var text = normalizeExtractedText(repairText(pageText));
    // Wording printed on USPTO forms themselves (OMB box, Paperwork Reduction
    // Act notice). A page that only CITES a form number (an office action, a
    // letter) has none of it and is not a USPTO form (Kieran, 2026-12-10:
    // "if it's not a USPTO form it shouldn't say unknown").
    out.formSign = /OMB0651|APPROVEDFORUSETHROUGH|PAPERWORKREDUCTIONACT|PATENTANDTRADEMARKOFFICEUSDEPARTMENTOFCOMMERCE/
      .test(text.toUpperCase().replace(/[^A-Z0-9]/g, ""));
    var hits = scanCodes(text);
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      if (h.rawRevision && !out.header) {
        out.header = {
          code: h.code,
          revision: revisionParser()(h.rawRevision),
          printedRevision: cleanRaw(h.rawRevision)
        };
      } else if (!h.rawRevision) {
        pushUnique(out.mentions, h.code);
      }
    }
    if (!out.header) {
      // The form number may be in a font that does not extract at all, while
      // the revision right before "Approved for use through" does (AIA/01 in
      // PDF-XChange, Dec 2026). Keep the revision; the code is filled in
      // later from the form's title or file name (resolveUnreadCodes).
      var m = text.match(/\((\d{1,2})[\-\/](\d{2})\)\s*Approved\s*for\s*use\s*through/i);
      if (m) {
        var raw = "(" + m[1] + "-" + m[2] + ")";
        out.header = { code: null, revision: revisionParser()(raw), printedRevision: m[1] + "-" + m[2] };
      }
    }
    return out;
  }

  /** "Declaration (37 CFR 1.63) For ..." -> "DECLARATION37CFR163FOR..." */
  function squash(t) {
    return String(t).replace(/\[[^\]]*\]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  }

  /** "aia0001.pdf" -> "AIA/01", "sb0008a.pdf" -> "SB/08A", "pto2038.pdf" -> "PTO-2038". */
  function codeFromFileName(name) {
    var m = String(name || "").toLowerCase().match(/(?:^|[\/\\])(aia|sb)0*(\d+)([a-z]*)(?:[ _\-(].*)?\.pdf$/);
    if (m) {
      var n = m[2].length < 2 ? "0" + m[2] : m[2];
      return m[1].toUpperCase() + "/" + n + m[3].toUpperCase();
    }
    m = String(name || "").toLowerCase().match(/(?:^|[\/\\])(ptol?)-?(\d+)([a-z]*)(?:[ _\-(].*)?\.pdf$/);
    return m ? m[1].toUpperCase() + "-" + m[2] + m[3].toUpperCase() : null;
  }

  /**
   * Fill in forms whose revision was read but whose code was not
   * (code === null), in this order:
   *   1. the form's title printed on its first page, matched against the
   *      titles in the form list (longest matching title wins; titles under
   *      25 letters are ignored as too generic);
   *   2. the PDF's file name, when it follows USPTO's naming (aia0001.pdf).
   * Forms that stay unresolved are moved to unreadablePages.
   * @param {object} found - identifyForms() result; modified in place.
   * @param {string[]} pageTexts
   * @param {object|null} manifest - a form list with titles.
   * @param {string} [fileName]
   */
  function resolveUnreadCodes(found, pageTexts, manifest, fileName) {
    var forms = found.forms, keep = [];
    for (var i = 0; i < forms.length; i++) {
      var f = forms[i];
      if (f.code) { keep.push(f); continue; }
      var page = squash(pageTexts[f.pages[0] - 1] || "");
      var best = null, bestLen = 0;
      var list = manifest && manifest.forms ? manifest.forms : [];
      for (var j = 0; j < list.length; j++) {
        var t = list[j] && list[j].title ? squash(list[j].title) : "";
        if (t.length < 25 || /^USPTOFORM/.test(t)) continue;
        if (t.length > bestLen && page.indexOf(t) >= 0) {
          best = String(list[j].code).replace(/ .*$/, "").toUpperCase(); // "SB/08 – Patent Center" -> "SB/08"
          bestLen = t.length;
        }
      }
      if (best) { f.code = best; f.codeSource = "title"; keep.push(f); continue; }
      var fromName = codeFromFileName(fileName);
      if (fromName && i === 0) { f.code = fromName; f.codeSource = "file name"; keep.push(f); continue; }
      for (var k = 0; k < f.pages.length; k++) found.unreadablePages.push(f.pages[k]);
    }
    found.forms = keep;
    found.unreadablePages.sort(function (a, b) { return a - b; });
    return found;
  }

  /**
   * Split a document into the USPTO forms it contains.
   * @param {string[]} pageTexts - extracted text of each page, in order.
   * @returns {{forms: Array<{code:string, revision:string|null,
   *              printedRevision:string, pages:number[]}>,
   *            unreadablePages: number[], mentions: string[]}}
   *   pages are 1-based. unreadablePages are pages that come BEFORE any
   *   header, mention USPTO codes AND carry form wording (OMB box,
   *   Paperwork Reduction Act): a form whose own header could not be read.
   *   A page that only cites a form number is not a form. Pages with no codes at all and no form before them are ignored.
   */
  function identifyForms(pageTexts) {
    var result = { forms: [], unreadablePages: [], mentions: [] };
    if (Object.prototype.toString.call(pageTexts) !== "[object Array]") return result;
    var current = null;
    for (var p = 0; p < pageTexts.length; p++) {
      var page = identifyPage(pageTexts[p]);
      for (var k = 0; k < page.mentions.length; k++) pushUnique(result.mentions, page.mentions[k]);
      var h = page.header;
      if (h && current && (current.code === h.code || h.code === null) &&
          current.printedRevision === h.printedRevision) {
        current.pages.push(p + 1);
      } else if (h) {
        current = { code: h.code, revision: h.revision, printedRevision: h.printedRevision, pages: [p + 1] };
        result.forms.push(current);
      } else if (current) {
        current.pages.push(p + 1); // continuation page (instructions, Privacy Act)
      } else if (page.mentions.length && page.formSign) {
        result.unreadablePages.push(p + 1);
      }
    }
    return result;
  }

  /**
   * Single-form view of a document, kept for the diagnostic and for callers
   * that pass one string. Pages may be separated by "\f".
   * @returns {{code: string|null, revision: string|null,
   *            confidence: "high"|"low"|"unreadable"|"none"}}
   *  - exactly one form           -> "high"
   *  - several different forms    -> "low" (code = the first)
   *  - only mentions, on a page with form wording -> "unreadable" (code null)
   *  - nothing                    -> "none"
   */
  function identifyForm(documentText, docFields) {
    var none = { code: null, revision: null, confidence: "none" };
    if (typeof documentText !== "string" || !documentText) return none;
    var r = identifyForms(documentText.split("\f"));
    resolveUnreadCodes(r, documentText.split("\f"), null, null);
    if (r.forms.length === 0) {
      return r.unreadablePages.length
        ? { code: null, revision: null, confidence: "unreadable", mentions: r.mentions }
        : none;
    }
    var codes = [];
    for (var i = 0; i < r.forms.length; i++) pushUnique(codes, r.forms[i].code);
    return {
      code: r.forms[0].code,
      revision: r.forms[0].revision,
      printedRevision: r.forms[0].printedRevision,
      confidence: codes.length === 1 ? "high" : "low"
    };
  }

  NS.identifyForm = identifyForm;
  NS.identifyForms = identifyForms;
  NS.identifyPage = identifyPage;
  NS.resolveUnreadCodes = resolveUnreadCodes;
  NS.codeFromFileName = codeFromFileName;
  NS.normalizeExtractedText = normalizeExtractedText;
  NS.repairText = repairText;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      identifyForm: identifyForm, identifyForms: identifyForms,
      identifyPage: identifyPage, normalizeExtractedText: normalizeExtractedText,
      resolveUnreadCodes: resolveUnreadCodes, codeFromFileName: codeFromFileName,
      repairText: repairText
    };
  }
})(this);
