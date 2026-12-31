// Pure logic for the Filing Receipt Logger: no chrome.* calls and no DOM, so Node can test it.

// ---- Work types ----------------------------------------------------------
// Order matters: when a receipt matches several types, the highest one in the list is suggested.
export const DEFAULT_TYPES = [
  ["RCE", "request for continued examination, rce"],
  ["Appeal Brief", "appeal brief"],
  ["Notice of Appeal", "notice of appeal"],
  ["Response to Final OA", "response after final, after final, response to final"],
  ["Response to Non-Final OA", "response after non-final, non-final, response to office action"],
  ["Restriction Response", "response to election, restriction requirement, response to restriction"],
  ["Issue Fee Payment", "issue fee"],
  ["Maintenance Fee", "maintenance fee"],
  ["PCT National Phase Entry", "national stage, national phase, u.s. national stage under 35 usc 371"],
  ["CIP", "continuation-in-part, continuation in part, cip"],
  ["Divisional", "divisional"],
  ["Continuation", "continuation"],
  ["Track One Request", "track one, prioritized examination"],
  ["New Provisional Filing", "provisional, provisional application, provisional cover sheet"],
  ["New Utility Filing", "new application, application data sheet, nonprovisional application, non-provisional application"],
  ["Preliminary Amendment", "preliminary amendment"],
  ["Terminal Disclaimer", "terminal disclaimer"],
  ["Amendment", "amendment, supplemental amendment"],
  ["IDS", "information disclosure statement, information disclosure, ids"],
  ["Extension of Time", "extension of time"],
  ["Assignment", "assignment"],
  ["Office Action Report", ""],
  ["Notice of Allowance Report", ""],
  ["Letter", ""],
  ["Other", ""],
].map(([name, k]) => ({name, keywords: splitKeywords(k)}));

export function splitKeywords(text) {
  return [...new Set(String(text || "").split(/[,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean))];
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Whole words only, and a hyphen counts as part of a word: "rce" is not in "Resources",
// and "provisional" is not in "non-provisional".
export function hasPhrase(text, phrase) {
  const p = escapeRe(phrase.trim()).replace(/\s+/g, "\\s+");
  return !!p && new RegExp(`(?<![\\p{L}\\p{N}-])${p}(?![\\p{L}\\p{N}-])`, "iu").test(text);
}

// Returns a type name, or "" when nothing matches. The user always has the last word.
export function detectType(text, types) {
  const hit = types.find(t => t.keywords.some(k => hasPhrase(text || "", k)));
  return hit ? hit.name : "";
}

// ---- Dates and hours -----------------------------------------------------
const pad = n => String(n).padStart(2, "0");
export const localDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// "12/30/2026 02:15:33 PM ET", "December 30, 2026" or "2026-12-30" -> "2026-12-30"; else "".
export function toIsoDate(text) {
  const s = String(text || "").trim();
  let y, m, d, x;
  if ((x = s.match(/\b(\d{4})-(\d{2})-(\d{2})/))) [, y, m, d] = x;
  else if ((x = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/))) [, m, d, y] = x;
  else if ((x = s.match(/\b([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})\b/))) {
    m = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(x[1].toLowerCase()) / 3 + 1; d = x[2]; y = x[3];
  } else return "";
  const date = new Date(+y, +m - 1, +d);
  return date.getMonth() === +m - 1 && date.getDate() === +d ? localDate(date) : "";
}
export function longDate(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number);
  return y && m && d ? new Date(y, m - 1, d).toLocaleDateString("en-US", {year: "numeric", month: "long", day: "numeric"}) : "";
}
// Date an entry counts under. Entries from v0.3 only have a timestamp.
export function entryDate(e) {
  if (e.date) return e.date;
  const t = new Date(e.timestamp);
  return isNaN(t) ? "" : localDate(t);
}
export function parseHours(value) {
  const n = Number(String(value ?? "").trim() || 0);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
export const sumHours = entries => Math.round(entries.reduce((s, e) => s + (Number(e.hours) || 0), 0) * 100) / 100;

// ---- Email templates -----------------------------------------------------
export const PLACEHOLDERS = [
  ["docket", "Attorney docket number"], ["appNumber", "Application number"], ["title", "Title"],
  ["workType", "Work type"], ["date", "Date filed or sent"], ["filingDate", "Application filing date"],
  ["confirmation", "Confirmation number"], ["hours", "Hours"], ["notes", "Notes"],
];
const MATTER = "Docket: {docket}\nApplication no.: {appNumber}\nTitle: {title}";
export const DEFAULT_TEMPLATES = [
  {id: "client", name: "Filing report to client", to: "", cc: "", subject: "{docket}: {workType} filed",
    body: `Hello,\n\nThe following has been filed with the USPTO.\n\n${MATTER}\nFiled: {workType}\nDate: {date}\nConfirmation no.: {confirmation}\n\nPlease let us know if you have any questions.`},
  {id: "letter", name: "Letter or other report", to: "", cc: "", subject: "{docket}: {workType}",
    body: `Hello,\n\nWe are reporting the following in this matter.\n\n${MATTER}\nRe: {workType}\nDate: {date}\n\n{notes}\n\nPlease let us know if you have any questions.`},
  {id: "docketing", name: "Docketing notice", to: "", cc: "", subject: "Docket: {docket} - {workType} - {date}",
    body: `Please docket the following.\n\n${MATTER}\nConfirmation no.: {confirmation}\nApplication filing date: {filingDate}\nWork: {workType}\nDate: {date}\nNotes: {notes}`},
  {id: "hours", name: "Hours report", to: "", cc: "", subject: "Hours: {docket} - {workType} ({hours}h)",
    body: `${MATTER}\nWork: {workType}\nDate: {date}\nHours: {hours}\nNotes: {notes}`},
];

export function templateValues(entry) {
  return {
    docket: entry.attorneyDocketNumber, appNumber: entry.applicationNumber, title: entry.title,
    workType: entry.taskType, taskType: entry.taskType, date: longDate(entryDate(entry)),
    filingDate: entry.filingDate, confirmation: entry.confirmationNumber,
    hours: String(entry.hours || 0), notes: entry.notes,
    // Placeholders from USPTO Automator, so templates saved there still work.
    actualHours: String(entry.hours || 0), complexity: entry.complexity, paymentReference: entry.paymentReference, creditValue: "",
  };
}
const TOKEN = /\{(\w+)\}/g;
// Fills one pass only, so braces inside a title or note are never treated as placeholders.
// In the body, a line whose placeholders are all empty is left out: no "Notes:" with nothing
// after it, and no "Hours: 0" on a filing reported without hours.
export function fillTemplate(template, entry) {
  const v = templateValues(entry);
  const known = k => Object.hasOwn(v, k);
  const fill = s => s.replace(TOKEN, (m, k) => known(k) ? String(v[k] ?? "") : m);
  const empty = k => !v[k] || (/^(hours|actualHours)$/.test(k) && !entry.hours);
  const body = String(template.body || "").split(/\r?\n/).filter(line => {
    const keys = [...line.matchAll(TOKEN)].map(m => m[1]).filter(known);
    return !keys.length || !keys.every(empty);
  }).map(fill).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return {to: (template.to || "").trim(), cc: (template.cc || "").trim(),
    subject: fill(String(template.subject || "")).replace(/\s+/g, " ").trim(), body};
}

// Windows hands mailto links to the mail app through a command line of about 2,000 characters.
// Longer emails open with the subject only, and the caller copies the body to the clipboard.
export const MAILTO_MAX = 1900;
export function mailtoUrl(email) {
  const addr = s => encodeURIComponent(s).replace(/%40/g, "@").replace(/%2C/g, ",").replace(/%3B/g, ";");
  const build = body => "mailto:" + addr(email.to) + "?" + [
    email.cc && "cc=" + addr(email.cc), "subject=" + encodeURIComponent(email.subject),
    body && "body=" + encodeURIComponent(body.replace(/\r?\n/g, "\r\n")),
  ].filter(Boolean).join("&");
  const url = build(email.body);
  return url.length <= MAILTO_MAX ? {url, bodyIncluded: true} : {url: build(""), bodyIncluded: false};
}

// ---- Entries, CSV, backup ------------------------------------------------
const TEXT_FIELDS = ["applicationNumber", "attorneyDocketNumber", "title", "confirmationNumber", "filingDate", "taskType", "notes"];
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const text = v => { const s = String(v ?? "").trim(); return s === "Not Found" ? "" : s; };
// Details only USPTO Automator recorded. They are kept with the entry and in backups, but not shown or edited.
const OLD_FIELDS = ["complexity", "paymentReference", "acknowledgementFile", "paymentFile", "sourcePageType", "voidedAt"];
// v0.4 voided entries instead of deleting them. They must never count as filings or hours.
export const isVoid = e => e.status === "void";

// The same row always gets the same ID, so importing a file twice does not double it.
function rowId(raw) {
  let h = 5381;
  for (const c of JSON.stringify([raw.timestamp, ...TEXT_FIELDS.map(f => raw[f]), raw.actualHours ?? raw.hours])) h = (h * 33 ^ c.charCodeAt(0)) >>> 0;
  return "row-" + h.toString(36);
}
export function cleanEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const time = [raw.timestamp, raw.updatedAt].filter(Boolean).map(t => new Date(t)).find(t => !isNaN(t));
  if (!time) return null;
  const e = {id: text(raw.id) || rowId(raw), timestamp: time.toISOString()};
  if (toIsoDate(raw.date)) e.date = toIsoDate(raw.date);
  for (const f of TEXT_FIELDS) e[f] = text(raw[f]);
  e.hours = parseHours(raw.actualHours ?? raw.hours) ?? 0; // v0.4 called them actualHours
  for (const f of OLD_FIELDS) if (text(raw[f])) e[f] = text(raw[f]);
  if (Number(raw.creditValue)) e.creditValue = Number(raw.creditValue);
  if (text(raw.status).toLowerCase() === "void") e.status = "void";
  return e;
}

// Spreadsheets run cells that start with = + - @ as formulas, so those get a leading apostrophe.
const cell = v => {
  let s = String(v ?? "");
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
export function toCsv(entries) {
  const rows = entries.map(e => [entryDate(e), e.attorneyDocketNumber, e.applicationNumber, e.title, e.taskType,
    Number(e.hours) || 0, e.notes, e.confirmationNumber, e.filingDate, e.timestamp]);
  return [["Date", "Docket", "Application no.", "Title", "Work type", "Hours", "Notes", "Confirmation no.", "Application filing date", "Logged at"], ...rows]
    .map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export const cleanTypes = list => {
  const seen = new Set(), out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const name = text(t?.name), key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({name, keywords: splitKeywords(Array.isArray(t.keywords) ? t.keywords.join(",") : t.keywords)});
  }
  return out;
};
export const cleanTemplates = list => (Array.isArray(list) ? list : []).filter(t => t && typeof t === "object" && text(t.name))
  .map(t => ({id: text(t.id) || newId(), name: text(t.name), to: text(t.to), cc: text(t.cc), subject: text(t.subject), body: String(t.body ?? "")}));

export const makeBackup = ({entries, types, templates}) =>
  ({app: "kolslaw-filing-logger", version: 1, exportedAt: new Date().toISOString(), entries, types, templates});

// Accepts this tool's backup, the v0.4 backup, or the v0.3 export (a bare array of entries).
export function readBackup(json) {
  let data;
  try { data = JSON.parse(json); } catch { throw Error("That file is not a JSON backup."); }
  const list = Array.isArray(data) ? data : data?.entries;
  if (!Array.isArray(list)) throw Error("That file has no filing log in it.");
  const entries = list.map(cleanEntry).filter(Boolean);
  return {entries, skipped: list.length - entries.length, types: cleanTypes(data.types), templates: cleanTemplates(data.templates)};
}

// Rows of the "Work Log" sheet in v0.4's Excel ledger. Excel turns a date someone retypes into a day count.
const LEDGER = {id: "Entry ID", timestamp: "Logged At", updatedAt: "Updated At", status: "Status", voidedAt: "Voided At", sourcePageType: "Source Page",
  applicationNumber: "Application Number", attorneyDocketNumber: "Attorney Docket Number", title: "Title", confirmationNumber: "Confirmation Number",
  filingDate: "Filing Date", paymentReference: "Payment Reference", taskType: "Task Type", complexity: "Complexity", actualHours: "Actual Hours",
  creditValue: "Bonus Credit", acknowledgementFile: "Acknowledgement File", paymentFile: "Payment File", notes: "Notes"};
const excelDate = v => { const d = new Date(1899, 11, 30 + Math.floor(v)); d.setSeconds(Math.round(v % 1 * 86400)); return d; };
export function readLedger(rows) {
  if (!rows) throw Error("That workbook has no Work Log sheet.");
  const entries = rows.map(row => {
    const raw = Object.fromEntries(Object.entries(LEDGER).map(([k, h]) => [k, row[h]]));
    for (const k of ["timestamp", "updatedAt", "voidedAt"]) if (typeof raw[k] === "number") raw[k] = excelDate(raw[k]).toISOString();
    if (typeof raw.filingDate === "number") raw.filingDate = localDate(excelDate(raw.filingDate));
    return cleanEntry(raw);
  }).filter(Boolean);
  return {entries, skipped: rows.length - entries.length, types: [], templates: []};
}

// Adds what is missing and never overwrites what is already here. An entry already here only
// gains old details it lacks, such as having been voided.
export function mergeBackup(current, backup) {
  const ids = new Map(current.entries.map((e, i) => [e.id, i])), entries = [...current.entries], added = [];
  for (const e of backup.entries) {
    if (!ids.has(e.id)) { ids.set(e.id, entries.length); entries.push(e); added.push(e); continue; }
    const at = ids.get(e.id), old = Object.fromEntries([...OLD_FIELDS, "creditValue", "status"].filter(f => e[f] !== undefined).map(f => [f, e[f]]));
    entries[at] = {...old, ...entries[at]};
  }
  const usedTypes = added.map(e => ({name: e.taskType, keywords: []}));
  const templateIds = new Set(current.templates.map(t => t.id));
  // A built-in template edited in the backup arrives as a copy beside the one here.
  const same = t => current.templates.some(c => ["name", "to", "cc", "subject", "body"].every(k => c[k] === t[k]));
  const templates = backup.templates.filter(t => !same(t)).map(t => templateIds.has(t.id) ? {...t, id: newId(), name: t.name + " (imported)"} : t);
  return {added: added.length, state: {
    entries,
    types: cleanTypes([...current.types, ...backup.types, ...usedTypes]),
    templates: [...current.templates, ...templates],
  }};
}

// First run after USPTO Automator in the same folder: keep its email settings as templates.
export function migrateSettings(old = {}, entries = []) {
  const templates = DEFAULT_TEMPLATES.map(t => ({...t}));
  const hours = templates.find(t => t.id === "hours");
  hours.to = text(old.emailTo); hours.cc = text(old.emailCc);
  let templateId = "client";
  if (text(old.emailSubjectTemplate) || text(old.emailBodyTemplate)) {
    templates.unshift({...hours, id: "v03", name: "My earlier email",
      subject: text(old.emailSubjectTemplate) || hours.subject, body: text(old.emailBodyTemplate) || hours.body});
    templateId = "v03";
  }
  const types = cleanTypes([...DEFAULT_TYPES, ...entries.map(e => ({name: e.taskType, keywords: []}))]);
  return {templates, types, templateId};
}
