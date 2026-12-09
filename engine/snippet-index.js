// Builds a snippet library index (library.json) from a folder of .docx files.
// Maintainers only edit the .docx files; everything in the index comes from them:
//   title      - File > Info > Title, else the file name
//   category   - the subfolder
//   updated    - the date Word last saved the file
//   version    - goes up by one whenever the file's content changes
//   note       - the Comments property ("what changed")
//   retired    - a "Retired: <reason>" line in Comments, or deleting the file
//   replacedBy - a "Replaced by: <file name or title>" line in Comments
//   tags       - the Keywords property, split on commas or semicolons
//   type       - a "Type: <type>" line in Comments (default "content"; see snippet-core.js)
// Used by scripts/snippet-library.mjs (Node, CI) and site/snippet-library/ (browser).
// Pure apart from crypto.subtle, which Node and browsers both provide.
import {categoryFromPath, docxSummary, MAX_BYTES, readComments, titleFromFile} from "./snippet-core.js";

export const FORMAT = "kolslaw-snippets/1";

/** Stable id from a path: "Remarks/Closing - fees.docx" -> "remarks/closing-fees". */
export function idFromPath(path) {
  return String(path).replace(/\.docx$/i, "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .split("/").map(p => p.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).filter(Boolean).join("/");
}

async function fingerprint(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Reads each file into the facts the index needs.
 * @param {{path:string, bytes:Uint8Array}[]} files paths use "/" and are relative to the library folder
 * @returns {Promise<{read:object[], skipped:string[]}>}
 */
export async function readFiles(files) {
  const read = [], skipped = [];
  for (const {path, bytes} of files) {
    if (bytes.length > MAX_BYTES) { skipped.push(path + ": over 4 MB, which Word cannot insert"); continue; }
    try {
      const s = await docxSummary(bytes);
      read.push({path, hash: await fingerprint(bytes), title: s.title || titleFromFile(path), modified: s.modified, keywords: s.keywords,
        preview: s.text.slice(0, 600), ...readComments(s.comments)});
    } catch (e) { skipped.push(path + ": " + e.message); }
  }
  return {read, skipped};
}

/**
 * Merges the files found now with the previous index, if there is one.
 * Without a previous index (a fresh CI build) every version starts at 1; the
 * add-in still spots changes because the date and fingerprint change.
 * @param {object|null} previous parsed library.json
 * @param {object[]} files from readFiles()
 * @param {{name?:string, today:string}} options today is "YYYY-MM-DD"
 */
export function merge(previous, files, {name, today}) {
  const old = new Map((previous?.snippets || []).map(s => [s.id, s]));
  const report = {added: [], updated: [], retired: [], removed: []};
  const byPath = new Map(files.map(f => [f.path.replace(/\.docx$/i, "").toLowerCase(), idFromPath(f.path)]));
  const byName = new Map(files.map(f => [f.path.split("/").pop().replace(/\.docx$/i, "").toLowerCase(), idFromPath(f.path)]));
  const byTitle = new Map(files.map(f => [f.title.toLowerCase(), idFromPath(f.path)]));
  const resolve = ref => {
    const key = ref.replace(/\.docx$/i, "").replace(/\\/g, "/").trim().toLowerCase();
    return byPath.get(key) || byName.get(key) || byTitle.get(key) || "";
  };
  const seen = new Set();
  const snippets = files.map(f => {
    const id = idFromPath(f.path), before = old.get(id);
    seen.add(id);
    const changed = before && before.hash && before.hash !== f.hash;
    const entry = {id, title: f.title, category: categoryFromPath(f.path),
      file: f.path.split("/").map(encodeURIComponent).join("/"), hash: f.hash,
      version: (before?.version || 1) + (changed ? 1 : 0),
      updated: f.modified || (changed || !before ? today : before.updated || today), preview: f.preview};
    if (f.note) entry.note = f.note;
    if (f.type && f.type !== "content") entry.type = f.type;
    const tags = String(f.keywords || "").split(/[,;]/).map(t => t.trim()).filter(Boolean);
    if (tags.length) entry.tags = tags;
    if (f.retired) { entry.retired = f.retired; report.retired.push(id); }
    if (f.replacedBy) entry.replacedBy = resolve(f.replacedBy) || f.replacedBy;
    if (!before) report.added.push(id);
    else if (changed) report.updated.push(id);
    return entry;
  });
  for (const s of previous?.snippets || []) {
    if (seen.has(s.id)) continue;
    if (typeof s.text === "string" || s.retired) { snippets.push(s); continue; } // Hand-written, or already retired.
    snippets.push({...s, retired: "Removed from the library on " + today + ".", updated: today});
    report.removed.push(s.id);
  }
  const changed = report.added.length + report.updated.length + report.removed.length > 0
    || JSON.stringify(snippets) !== JSON.stringify(previous?.snippets || null);
  const library = {format: FORMAT, name: name || previous?.name || "Snippet library",
    updated: changed ? today : previous?.updated || today, snippets};
  return {library, report, changed};
}
