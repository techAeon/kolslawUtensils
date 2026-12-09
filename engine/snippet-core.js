// Snippet Inserter engine. Pure logic, no Word calls: reads .docx files, finds
// {{Variables}}, parses library indexes and turns simple Markdown into HTML.
// Runs in the add-in pane, in Node tests and in the browser version.

// ---------- .docx reading ----------

const decoder = new TextDecoder();

async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== "function") throw Error("This version of Word cannot read compressed files.");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Reads named entries from a ZIP archive (a .docx is one).
 * @param {Uint8Array} bytes
 * @param {(name:string)=>boolean} [want] which entries to extract
 * @returns {Promise<Map<string,Uint8Array>>}
 */
export async function readZip(bytes, want = () => true) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw Error("This is not a Word (.docx) file.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw Error("This Word file is damaged.");
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), extra = view.getUint16(at + 30, true), comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (!want(name)) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, data);
    else if (method === 8) out.set(name, await inflateRaw(data));
    else throw Error("This Word file uses an unsupported compression method.");
  }
  return out;
}

const entities = {amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'"};
function unescapeXml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : entities[e] ?? m);
}

/**
 * Plain text of a WordprocessingML body: one line per paragraph. Deleted
 * tracked text (w:delText) is left out, as Word would show the final text.
 * @param {string} xml word/document.xml
 */
export function documentText(xml) {
  const body = xml.replace(/<w:(?:footnoteReference|endnoteReference|instrText)\b[\s\S]*?(?:\/>|<\/w:(?:instrText)>)/g, "");
  const paragraphs = body.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) || [];
  return paragraphs.map(p => {
    let line = "";
    for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)) {
      if (m[2] === "tab") line += "\t";
      else if (m[2]) line += "\n";
      else line += unescapeXml(m[1]);
    }
    return line;
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Reads the text and document properties of a .docx: title, last-saved date and
 * Comments (File > Info > Properties in Word), which carry library change notes.
 * @param {Uint8Array} bytes
 * @returns {Promise<{text:string,title:string,modified:string,comments:string}>}
 */
export async function docxSummary(bytes) {
  const parts = await readZip(bytes, n => n === "word/document.xml" || n === "docProps/core.xml");
  const doc = parts.get("word/document.xml");
  if (!doc) throw Error("This file has no Word document inside. Save it as .docx and try again.");
  const core = parts.get("docProps/core.xml") ? decoder.decode(parts.get("docProps/core.xml")) : "";
  const prop = tag => unescapeXml((core.match(new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">")) || [])[1] || "").trim();
  const modified = prop("dcterms:modified");
  return {text: documentText(decoder.decode(doc)), title: prop("dc:title"), comments: prop("dc:description"), keywords: prop("cp:keywords"),
    modified: /^\d{4}-\d{2}-\d{2}/.test(modified) ? modified.slice(0, 10) : ""};
}

/**
 * Splits a snippet file's Comments property into library notes:
 *   "Retired: <reason>"           retires the snippet
 *   "Replaced by: <file or title>" points users to its replacement
 *   "Type: <type>"                 snippet type, for later kinds (default "content")
 *   anything else                  is the "what changed" note
 * @param {string} comments
 */
export function readComments(comments) {
  const out = {note: "", retired: "", replacedBy: "", type: ""}, rest = [];
  for (const line of String(comments || "").split(/\r?\n/)) {
    const m = line.match(/^\s*(retired|replaced by|type)\s*:\s*(.*)$/i);
    if (!m) { if (line.trim()) rest.push(line.trim()); continue; }
    if (/^retired$/i.test(m[1])) out.retired = m[2].trim() || "No longer maintained.";
    else if (/^type$/i.test(m[1])) out.type = m[2].trim().toLowerCase();
    else out.replacedBy = m[2].trim();
  }
  out.note = rest.join(" ").slice(0, 500);
  return out;
}

// ---------- variables ----------

/** Filled by its own ribbon button (Claim Status), so a snippet leaves it in place. */
export const RESERVED = new Set(["claimstatus"]);
const VARIABLE = /\{\{\s*([A-Za-z][A-Za-z0-9 _.-]{0,40}?)\s*\}\}/g;

/**
 * Variable names in order of first use, ignoring case and reserved names.
 * @param {string} text
 * @returns {string[]}
 */
export function variablesIn(text) {
  const seen = new Map();
  for (const [, name] of String(text).matchAll(VARIABLE)) {
    const key = name.toLowerCase();
    if (!RESERVED.has(key) && !seen.has(key)) seen.set(key, name);
  }
  return [...seen.values()];
}

/** Today's date in US style: "December 9, 2026". */
export function today(now = new Date()) {
  return now.toLocaleDateString("en-US", {year: "numeric", month: "long", day: "numeric"});
}

/**
 * Starting values for the variable form. Date and Year fill themselves; any
 * other variable keeps what the user typed earlier in this pane session.
 */
export function startingValues(names, remembered = {}, now = new Date()) {
  const auto = {date: today(now), year: String(now.getFullYear())};
  return Object.fromEntries(names.map(n => [n, remembered[n.toLowerCase()] ?? auto[n.toLowerCase()] ?? ""]));
}

/** Replaces {{Name}} in plain text. Unfilled variables stay as they are. */
export function fillText(text, values) {
  const byKey = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v]));
  return String(text).replace(VARIABLE, (m, name) => {
    const v = byKey.get(name.toLowerCase());
    return v == null || v === "" ? m : v;
  });
}

// ---------- Markdown for text snippets ----------

const escapeHtml = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function inline(s) {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<i>$2</i>")
    .replace(/(^|[^\w])_(?!\s)(.+?)_(?=[^\w]|$)/g, "$1<i>$2</i>")
    .replace(/(^|[^~])~~(.+?)~~/g, "$1<s>$2</s>")
    .replace(/\+\+(.+?)\+\+/g, "<u>$1</u>");
}

/**
 * The small Markdown subset that text snippets use: paragraphs separated by a
 * blank line, line breaks, **bold**, *italic*, ++underline++, ~~strike~~,
 * "# " headings and "- " or "1. " lists. All other text is escaped.
 * @param {string} markdown
 */
export function markdownToHtml(markdown) {
  return String(markdown).replace(/\r\n?/g, "\n").trim().split(/\n{2,}/).map(block => {
    const lines = block.split("\n");
    if (lines.every(l => /^\s*[-*] /.test(l))) return "<ul>" + lines.map(l => "<li>" + inline(l.replace(/^\s*[-*] /, "")) + "</li>").join("") + "</ul>";
    if (lines.every(l => /^\s*\d+[.)] /.test(l))) return "<ol>" + lines.map(l => "<li>" + inline(l.replace(/^\s*\d+[.)] /, "")) + "</li>").join("") + "</ol>";
    const h = block.match(/^(#{1,3}) (.+)$/);
    if (h && lines.length === 1) return "<h" + h[1].length + ">" + inline(h[2]) + "</h" + h[1].length + ">";
    return "<p>" + lines.map(inline).join("<br>") + "</p>";
  }).join("");
}

/** Markdown without its marks, for previews and search. */
export function markdownToText(markdown) {
  return String(markdown).replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1").replace(/\+\+(.+?)\+\+/g, "$1").replace(/^#{1,3} /gm, "").trim();
}

// ---------- libraries ----------

// HTTPS, or plain HTTP on this computer for local testing.
const secure = url => url.protocol === "https:" || url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);

/**
 * Normalises a library address. GitHub "blob" links become raw file links,
 * so a library kept in a GitHub repository works as pasted from the browser.
 * Only HTTPS is accepted, so snippets are never fetched in the clear.
 * @param {string} input
 */
export function libraryUrl(input) {
  let url;
  try { url = new URL(String(input).trim()); } catch (_) { throw Error("Enter the full address of the library, starting with https://."); }
  if (!secure(url)) throw Error("Libraries must use https:// so snippets are not sent in the clear.");
  if (url.username || url.password) throw Error("Leave the user name and password out of the library address.");
  if (url.hostname === "github.com") {
    const m = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
    if (m) return "https://raw.githubusercontent.com/" + m[1] + "/" + m[2] + "/" + m[3];
  }
  return url.href.replace(/#.*$/, "");
}

/**
 * @typedef {Object} Snippet
 * @property {string} id
 * @property {string} title
 * @property {string} category
 * @property {string} source      "local" or the library URL
 * @property {"docx"|"ooxml"|"markdown"} kind
 * @property {string} [text]      plain text, for preview and search
 * @property {string} [markdown]  kind "markdown"
 * @property {string} [url]       kind "docx" from a library: fetched on insert
 * @property {string} [description]
 * @property {string} type        "content" (inserted as is). Reserved for later: "instruction"
 *                                (a prompt an assistant applies to the document) and response-builder
 *                                roles such as "rejection-reply". The pane lists only types it supports.
 * @property {string[]} tags      free labels, e.g. "103", "OA-response"
 */

/** Snippet types this version can insert. Others are kept in the index but not listed. */
export const SUPPORTED_TYPES = new Set(["content"]);

const str = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
const isoDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : "";

/**
 * Parses a library index (format "kolslaw-snippets/1", see docs/snippet-libraries.md):
 *   {"name":"…","updated":"2026-12-09","snippets":[
 *     {"id":"closing","title":"…","category":"…","text":"Markdown…","version":2,"updated":"2026-12-09",
 *      "note":"Why it changed","retired":false,"replacedBy":"other-id"},
 *     {"id":"ids","title":"…","file":"remarks/ids.docx","hash":"…","version":1,"updated":"2026-11-01"}]}
 * File paths are relative to the index and must stay on HTTPS. Snippets
 * without an id get one from their position, which is not stable across edits.
 * @param {unknown} json
 * @param {string} indexUrl
 * @returns {{name:string, updated:string, snippets:Snippet[]}}
 */
export function parseLibrary(json, indexUrl) {
  if (!json || typeof json !== "object" || !Array.isArray(json.snippets))
    throw Error("This address does not hold a snippet library. A library is a JSON file with a \"snippets\" list.");
  const name = str(json.name, 80) || new URL(indexUrl).hostname;
  const snippets = [], ids = new Set();
  json.snippets.forEach((s, i) => {
    if (!s || !str(s.title, 120)) return;
    let key = str(s.id, 120) || "item-" + (i + 1);
    while (ids.has(key)) key += "+";
    ids.add(key);
    const base = {id: indexUrl + "#" + key, key, title: str(s.title, 120), source: indexUrl,
      category: str(s.category, 80), description: str(s.description, 300),
      version: Number.isInteger(s.version) && s.version > 0 ? s.version : 1,
      updated: isoDate(s.updated), note: str(s.note, 500), hash: str(s.hash, 80),
      retired: s.retired === true || typeof s.retired === "string" && s.retired.trim() !== "",
      retiredNote: typeof s.retired === "string" ? s.retired.trim().slice(0, 300) : "",
      replacedBy: str(s.replacedBy, 120),
      type: str(s.type, 40).toLowerCase() || "content",
      tags: Array.isArray(s.tags) ? s.tags.filter(t => typeof t === "string" && t.trim()).map(t => t.trim().slice(0, 40)).slice(0, 20) : []};
    if (typeof s.text === "string") {
      snippets.push({...base, kind: "markdown", markdown: s.text, text: markdownToText(s.text)});
    } else if (typeof s.file === "string") {
      let url;
      try { url = new URL(s.file, indexUrl); } catch (_) { return; }
      if (!secure(url) || !/\.docx$/i.test(url.pathname)) return;
      snippets.push({...base, kind: "docx", url: url.href, text: str(s.preview, 2000) || base.description});
    }
  });
  return {name, updated: isoDate(json.updated), snippets};
}

/** A fingerprint of a library snippet's content, for spotting updates. */
export const revision = s => [s.version, s.updated, s.hash, s.kind === "markdown" ? s.markdown : s.url, s.retired].join("|");

/**
 * Compares a fresh library with what this user last saw.
 * @param {Snippet[]} snippets fresh list
 * @param {Record<string,string>|null} seen key -> revision, from the last visit; null on first visit
 * @returns {Map<string,"new"|"updated">} by snippet id; unchanged snippets are absent
 */
export function changes(snippets, seen) {
  const out = new Map();
  if (!seen) return out; // First visit: nothing is "new" to this user yet.
  for (const s of snippets) {
    if (!(s.key in seen)) out.set(s.id, "new");
    else if (seen[s.key] !== revision(s)) out.set(s.id, "updated");
  }
  return out;
}
export const snapshot = snippets => Object.fromEntries(snippets.map(s => [s.key, revision(s)]));

// ---------- listing ----------

/**
 * Snippets whose title, category or text contain every word of the query.
 * @param {Snippet[]} list
 * @param {string} query
 */
export function search(list, query) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(s => {
    const hay = (s.title + " " + s.category + " " + (s.tags || []).join(" ") + " " + (s.text || "") + " " + (s.description || "")).toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

/** A short one-paragraph preview. */
export function preview(text, length = 160) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  return flat.length > length ? flat.slice(0, length - 1).replace(/\s+\S*$/, "") + "…" : flat;
}

/** Title from a file name: "Closing - fee authorization.docx" -> "Closing - fee authorization". */
export function titleFromFile(name) {
  return String(name).split(/[\\/]/).pop().replace(/\.docx$/i, "").replace(/_/g, " ").trim() || "Untitled snippet";
}

/** Category from a folder import path: "Team/Remarks/Closing.docx" -> "Team / Remarks". */
export function categoryFromPath(path) {
  const parts = String(path || "").split(/[\\/]/).slice(0, -1).filter(Boolean);
  return parts.join(" / ");
}

/** Skips Word lock files (~$name.docx) and anything that is not .docx. */
export function importable(name) {
  const base = String(name).split(/[\\/]/).pop();
  return /\.docx$/i.test(base) && !base.startsWith("~$") && !base.startsWith(".");
}

/** Word refuses to insert files over 4 MB. */
export const MAX_BYTES = 4 * 1024 * 1024;
