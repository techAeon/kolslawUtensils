/* parse.js — Kolslaw USPTO Form Status Checker (scraper, pure logic)
 *
 * Turns the TEXT of a USPTO forms page into manifest entries. Runs in Node
 * (GitHub Action), so modern JS is fine here — only the client core must be ES5.
 *
 * STRATEGY — text-based, not DOM-based (deliberate):
 * We strip HTML to text first, then parse the repeating pattern the page uses:
 *
 *      <one or more description lines>       <- title
 *      MM/YYYY                               <- "Updated" column
 *      CODE                                  <- "Code" column (SB/453, AIA/14,
 *                                               PTOL-85, PTO-2038, SB/64PCT,
 *                                               "SB/08 – Patent Center", ...)
 *
 * Parsing the rendered text instead of the DOM makes this resilient to markup
 * refactors (USPTO can change divs/classes freely; the visible Description /
 * Updated / Code sequence is the actual published contract). If USPTO changes
 * the *visible* structure, the safety rails in index.js catch it (min-forms
 * floor) and refuse to publish — see engineering doc §9.
 *
 * MAINTAINER NOTE: if the scraper starts failing, this file is almost always
 * the one that needs the fix, and usually only CODE_LINE or DATE_LINE below.
 */
"use strict";

/** A line that is exactly an "Updated" value: MM/YYYY. */
const DATE_LINE = /^\s*(\d{2})\/(\d{4})\s*$/;

/**
 * A line that is exactly a form code, optionally with a qualifier.
 * Families: SB/…, AIA/…, PTOL-…, PTO-…  (suffix letters allowed: 15A, 64PCT, 2042a)
 * Qualifiers seen on the live page: " – Patent Center", " - Patent Center",
 * " Translations". Qualified variants are DISTINCT entries (doc §6).
 */
const CODE_LINE =
  /^\s*((?:SB|AIA)\/\d+[A-Za-z]*|PTOL-\d+[A-Za-z]*|PTO-\d+[A-Za-z]*)(\s*(?:(?:[–-]\s*)?Patent Center|Translations))?\s*$/;
// ^ the dash before "Patent Center" is optional: the live page (Dec 2026)
//   prints "SB/08 – Patent Center", "SB/16 - Patent Center" AND
//   "SB/30 Patent Center". All three spellings map to one canonical key.

/** Strip HTML to text. Good enough for this page; entities we care about are few. */
function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|td|th|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8211;|&ndash;/g, "–")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/**
 * Canonicalize a code + optional qualifier to the manifest join key.
 *   "SB/08a"                    -> "SB/08A"
 *   "SB/08 – Patent Center"     -> "SB/08 – PATENT CENTER"?  No — keep the
 * qualifier human-readable but normalized: uppercase the code part, single
 * canonical qualifier spelling.
 */
function canonicalCode(code, qualifier) {
  let c = code.toUpperCase();
  if (qualifier) {
    const q = qualifier.replace(/\s+/g, " ").trim();
    if (/patent center/i.test(q)) c += " – Patent Center";
    else if (/translations/i.test(q)) c += " Translations";
  }
  return c;
}

/**
 * Parse one page's TEXT (or HTML — auto-detected) into entries.
 * @param {string} input - page HTML or already-plain text.
 * @param {string} sourceUrl - recorded per-entry provenance (debugging aid).
 * @returns {Array<{code:string, title:string, currentRevision:string, sourceUrl:string}>}
 */
function parsePage(input, sourceUrl) {
  const text = /<\s*html|<\s*div|<\s*td/i.test(input) ? htmlToText(input) : input;
  const lines = text.split(/\r?\n/);

  const entries = [];
  // Buffer of content lines seen since the LAST emitted entry; the entry's
  // title is chosen from this buffer (longest line wins — descriptions are
  // long, page chrome like "Updated" / "Code" / section headings is short).
  let titleBuffer = [];
  let pendingDate = null;   // canonical YYYY-MM once an "Updated" line is seen
  let linesSinceDate = 0;   // a code must follow its date within a couple lines

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const dm = line.match(DATE_LINE);
    if (dm) {
      // "Updated" value. The code line should follow within ~2 lines.
      pendingDate = `${dm[2]}-${dm[1]}`; // canonical YYYY-MM directly
      linesSinceDate = 0;
      continue;
    }

    const cm = line.match(CODE_LINE);
    if (cm && pendingDate !== null) {
      const code = canonicalCode(cm[1], cm[2]);
      entries.push({
        code,
        title: pickTitle(titleBuffer),
        currentRevision: pendingDate,
        page: "post-2012",
        sourceUrl
      });
      pendingDate = null;
      titleBuffer = [];
      continue;
    }

    // Ordinary content line.
    titleBuffer.push(line);
    if (titleBuffer.length > 8) titleBuffer.shift();

    // A date must be followed by its code almost immediately; if unrelated
    // prose intervenes, drop the pending date rather than risk mis-pairing
    // it with a later, different form's code line.
    if (pendingDate !== null) {
      linesSinceDate++;
      if (linesSinceDate > 2) pendingDate = null;
    }
  }

  return entries;
}

/** Longest non-chrome line among the LAST 3 buffer lines. The description
 * sits directly before the date (possibly followed by 1-2 sub-link lines),
 * so a short trailing window avoids picking up page intro/NOTES paragraphs. */
function pickTitle(buffer) {
  const CHROME =
    /^(Updated|Code|Select the description|Recommended:|Alternative:|Download |Instructions|Guidance |Quick Reference|See |More information|FAQs|General Information)/i;
  let best = "";
  for (const line of buffer.slice(-3)) {
    if (CHROME.test(line)) continue;
    if (line.length > best.length) best = line;
  }
  return best.slice(0, 300);
}

/**
 * Merge entries from multiple pages, DEDUPING BY CODE (first occurrence wins —
 * the same code legitimately appears under several category headings, e.g.
 * SB/16, SB/451, SB/09, AIA/22p). Doc §9.
 */
function dedupeByCode(allEntries) {
  const seen = new Map();
  for (const e of allEntries) {
    if (!seen.has(e.code)) seen.set(e.code, e);
  }
  return [...seen.values()];
}

/* ------------------------------------------------------------------ */
/* Page 2: forms for applications filed BEFORE Sept 16, 2012            */
/* https://www.uspto.gov/patents/apply/forms/pre-2012-forms             */
/* ------------------------------------------------------------------ */
/*
 * This page is laid out differently from the main page (checked live on
 * 2026-12-09). Each row is four <th> cells:
 *
 *      Form Number          PTO/SB/06(same as PTO-875)
 *      Fillable PDF         PTO/SB/06            (or empty)
 *      Last Updated         2025/01              (YYYY/MM, or empty, or
 *                                                 "discontinued 2007/02")
 *      Form Title           Patent Application Fee Determination Record
 *
 * So: code FIRST, date in YYYY/MM. A row whose date cell is empty or says
 * "discontinued" is NOT recorded: we only record revisions USPTO lists as
 * usable, and we never invent a status.
 */
const PRE_CODE_LINE =
  /^\s*(?:PTO\/)?((?:SB|AIA)\/\d+[A-Za-z]*|PTOL-\d+[A-Za-z]*|PTO-\d+[A-Za-z]*)\s*(?:\(same as [^)]*\))?\s*$/i;
const PRE_DATE_LINE = /^\s*(\d{4})\/(\d{2})\s*$/;

function parsePre2012Page(input, sourceUrl) {
  const text = /<\s*html|<\s*div|<\s*t[dh]/i.test(input) ? htmlToText(input) : input;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const entries = [];
  for (let i = 0; i < lines.length; i++) {
    const cm = lines[i].match(PRE_CODE_LINE);
    if (!cm) continue;
    const code = cm[1].toUpperCase();
    // The date is in the next few lines, after optional cells such as
    // "(same as PTO-875)", the Fillable PDF cell ("SB06", "SB/07",
    // "SB08 - Patent Center") and, for SB/08, a sentence about the Patent
    // Center version (live page, Dec 2026). Stop at the next row's code:
    // a row whose date cell is empty or "discontinued ..." is not recorded.
    let j = i + 1;
    let dm = null;
    for (; j < lines.length && j <= i + 5; j++) {
      if (PRE_CODE_LINE.test(lines[j]) && lines[j].replace(/^PTO\//i, "").toUpperCase() !== code) break;
      dm = lines[j].match(PRE_DATE_LINE);
      if (dm) break;
    }
    if (!dm) continue;
    const month = Number(dm[2]);
    if (month < 1 || month > 12) continue;
    entries.push({
      code,
      title: (lines[j + 1] || "").slice(0, 300),
      currentRevision: `${dm[1]}-${dm[2]}`,
      page: "pre-2012",
      sourceUrl
    });
    i = j;
  }
  return entries;
}

/**
 * Combine entries from all pages into ONE manifest entry per code, keeping
 * EVERY distinct revision USPTO lists for it. A code can be listed on both
 * pages with different revisions (e.g. SB/36: 2023-11 on the main page,
 * 2009-07 on the pre-2012 page) and both are legitimately usable, so both
 * must reach the client. currentRevision = newest main-page revision (or
 * newest overall when the code is only on the pre-2012 page).
 */
function combineListings(allEntries) {
  const byCode = new Map();
  for (const e of allEntries) {
    let c = byCode.get(e.code);
    if (!c) {
      c = { code: e.code, title: e.title, listed: [] };
      byCode.set(e.code, c);
    }
    if (!c.title && e.title) c.title = e.title;
    if (!c.listed.some((l) => l.revision === e.currentRevision && l.page === e.page)) {
      c.listed.push({ revision: e.currentRevision, page: e.page });
    }
  }
  for (const c of byCode.values()) {
    c.listed.sort((a, b) => (a.revision < b.revision ? 1 : a.revision > b.revision ? -1 : 0));
    const main = c.listed.filter((l) => l.page === "post-2012");
    c.currentRevision = (main[0] || c.listed[0]).revision;
  }
  return [...byCode.values()];
}

module.exports = {
  parsePage, parsePre2012Page, combineListings, dedupeByCode, canonicalCode, htmlToText
};
