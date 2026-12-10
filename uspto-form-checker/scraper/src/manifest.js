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
    if (!newCodes.has(oldForm.code)) {
      vanished.push(oldForm.code);
      newManifest.forms.push({ ...oldForm }); // retain, don't delete
    }
  }
  newManifest.forms.sort((a, b) => a.code.localeCompare(b.code));
  return { manifest: newManifest, vanished };
}

module.exports = { validateManifest, buildManifest, mergeWithPrevious, MIN_FORMS_FLOOR };
