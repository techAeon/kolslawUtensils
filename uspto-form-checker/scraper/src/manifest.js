/* manifest.js — Kolslaw USPTO Form Status Checker (scraper)
 *
 * Builds, validates, and safely merges manifest.v1.json. Encodes the §9
 * safety rails:
 *
 *   RAIL 1 (floor):    too few parsed forms => the page structure probably
 *                      changed => REFUSE to publish, fail loud. The previous
 *                      manifest stays live, so users see "data may be out of
 *                      date" rather than everything going Unknown.
 *
 *   RAIL 2 (vanished): a code that existed before but is now absent from ALL
 *                      sources is RETAINED (with a provenance note) and
 *                      reported for maintainer review. Disappearance is more
 *                      likely a parse break than a real USPTO removal.
 *
 *   RAIL 3 (schema):   the output must validate before it can be written.
 *
 * No status/retired logic anywhere — the manifest records what is LISTED.
 */
"use strict";

const MIN_FORMS_FLOOR = 30; // the live on/after-2012 page lists ~100 codes

/** Tiny dependency-free validator (deliberate: fewer deps = maintainable). */
function validateManifest(m) {
  const errors = [];
  if (!m || typeof m !== "object") return ["manifest is not an object"];
  if (m.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (typeof m.generatedAt !== "string" || isNaN(Date.parse(m.generatedAt)))
    errors.push("generatedAt must be an ISO datetime string");
  if (!Array.isArray(m.sources) || m.sources.length === 0)
    errors.push("sources must be a non-empty array");
  if (!Array.isArray(m.forms)) {
    errors.push("forms must be an array");
    return errors;
  }
  const seen = new Set();
  m.forms.forEach((f, i) => {
    const at = `forms[${i}]`;
    if (!f || typeof f !== "object") { errors.push(`${at} not an object`); return; }
    if (typeof f.code !== "string" || !f.code) errors.push(`${at}.code missing`);
    else if (seen.has(f.code)) errors.push(`${at}.code duplicate: ${f.code}`);
    else seen.add(f.code);
    if (typeof f.title !== "string") errors.push(`${at}.title missing`);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(f.currentRevision || ""))
      errors.push(`${at}.currentRevision not canonical YYYY-MM: ${f.currentRevision}`);
    if (f.listed !== undefined) {
      if (!Array.isArray(f.listed) || f.listed.length === 0) {
        errors.push(`${at}.listed must be a non-empty array when present`);
      } else {
        f.listed.forEach((l, j) => {
          if (!l || !/^\d{4}-(0[1-9]|1[0-2])$/.test(l.revision || ""))
            errors.push(`${at}.listed[${j}].revision not canonical YYYY-MM`);
          if (!l || !["post-2012", "pre-2012"].includes(l.page))
            errors.push(`${at}.listed[${j}].page must be post-2012 or pre-2012`);
        });
        if (!f.listed.some((l) => l && l.revision === f.currentRevision))
          errors.push(`${at}.currentRevision is not one of its listed revisions`);
      }
    }
  });
  return errors;
}

/**
 * Assemble a manifest from parsed entries.
 * @throws {Error} with .code = "FLOOR" when RAIL 1 trips.
 */
function buildManifest(entries, sources, now = new Date()) {
  if (entries.length < MIN_FORMS_FLOOR) {
    const err = new Error(
      `SAFETY RAIL: only ${entries.length} forms parsed (floor ${MIN_FORMS_FLOOR}). ` +
      `USPTO page structure likely changed. REFUSING to publish. ` +
      `Previous manifest remains live. See RUNBOOK.md.`
    );
    err.code = "FLOOR";
    throw err;
  }
  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    sources,
    forms: entries
      .map(({ code, title, currentRevision, listed }) =>
        (listed ? { code, title, currentRevision, listed } : { code, title, currentRevision }))
      .sort((a, b) => a.code.localeCompare(b.code))
  };
}

/**
 * RAIL 2 — merge against the previous manifest. Codes present before but
 * absent now are retained and reported.
 * @returns {{manifest: object, vanished: string[]}}
 */
function mergeWithPrevious(newManifest, previousManifest) {
  if (!previousManifest || !Array.isArray(previousManifest.forms)) {
    return { manifest: newManifest, vanished: [] };
  }
  const newCodes = new Set(newManifest.forms.map((f) => f.code));
  const vanished = [];
  for (const oldForm of previousManifest.forms) {
    // Entries known ONLY from USPTO's PDFs (addPdfRevisions) are rebuilt on
    // every run from the PDFs themselves; they are not page codes that vanished.
    const fromPdfOnly = Array.isArray(oldForm.listed) && oldForm.listed.length > 0 &&
      oldForm.listed.every((l) => l && l.source === "pdf");
    if (fromPdfOnly) continue;
    if (!newCodes.has(oldForm.code)) {
      vanished.push(oldForm.code);
      newManifest.forms.push({ ...oldForm }); // retain, don't delete
    }
  }
  newManifest.forms.sort((a, b) => a.code.localeCompare(b.code));
  return { manifest: newManifest, vanished };
}

/**
 * Add the revision PRINTED on each PDF that USPTO currently serves from the
 * forms page. The page's "Updated" column is not always the printed
 * revision (Dec 2026: AIA/123 is listed 06/2015 but the PDF prints (08-12);
 * SB/08a is listed 06/2015 but prints (07-09)), and some PDFs print a code
 * the page lists differently (SB/30PC vs "SB/30 Patent Center", AIA/82A-C vs
 * AIA/82). The printed revision of the live PDF is the ground truth for
 * "what a current copy looks like", so it is added as a listing with
 * source "pdf". The evaluator only calls a form OUTDATED against a newer
 * PDF-printed revision when it has one for that code.
 *
 * @param {object} manifest - a built (and validated) manifest; modified in place.
 * @param {Array<{code:string, revision:string, url?:string, approvedThrough?:string}>} pdfRevisions
 * @returns {object} the same manifest
 */
function addPdfRevisions(manifest, pdfRevisions) {
  const byCode = new Map(manifest.forms.map((f) => [f.code, f]));
  for (const { code, revision, url, approvedThrough } of pdfRevisions) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(revision || "")) continue;
    let entry = byCode.get(code);
    if (!entry) {
      entry = { code, title: `USPTO form ${code}` + (url ? ` (${url.split("/").pop()})` : ""),
        currentRevision: revision, listed: [] };
      byCode.set(code, entry);
      manifest.forms.push(entry);
    }
    if (!Array.isArray(entry.listed)) {
      entry.listed = [{ revision: entry.currentRevision, page: "post-2012" }];
    }
    // The served PDF is the pinpoint link for this form (first one wins).
    if (url && !entry.url) entry.url = url;
    let same = entry.listed.find((l) => l.revision === revision && l.page === "post-2012");
    if (same) same.source = "pdf";
    else entry.listed.push(same = { revision, page: "post-2012", source: "pdf" });
    // "Approved for use through" printed on USPTO's current copy: lets the
    // checker tell a stale copy of the latest form from the fresh one.
    if (/^\d{4}-\d{2}-\d{2}$/.test(approvedThrough || "") &&
        (!same.approvedThrough || approvedThrough > same.approvedThrough)) {
      same.approvedThrough = approvedThrough;
    }
    entry.listed.sort((a, b) => (a.revision < b.revision ? 1 : a.revision > b.revision ? -1 : 0));
  }
  manifest.forms.sort((a, b) => a.code.localeCompare(b.code));
  return manifest;
}

module.exports = { validateManifest, buildManifest, mergeWithPrevious, addPdfRevisions, MIN_FORMS_FLOOR };
