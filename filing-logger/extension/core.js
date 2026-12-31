// Pure logic for the Filing Receipt Logger: no chrome.* calls and no DOM, so Node can test it.

// ---- Work types ----------------------------------------------------------
// Name, formal (F) or substantive (S), and the phrases that suggest it. Order matters: when a receipt matches several types, the highest one in the list is suggested.
export const DEFAULT_TYPES = [
  ["RCE", "S", "request for continued examination, rce"],
  ["Appeal Brief", "S", "appeal brief"],
  ["Notice of Appeal", "S", "notice of appeal"],
  ["Response to Final OA", "S", "response after final, after final, response to final"],
  ["Response to Non-Final OA", "S", "response after non-final, non-final, response to office action"],
  ["Restriction Response", "S", "response to election, restriction requirement, response to restriction"],
  ["Issue Fee Payment", "F", "issue fee"],
  ["Maintenance Fee", "F", "maintenance fee"],
  ["PCT National Phase Entry", "F", "national stage, national phase, u.s. national stage under 35 usc 371"],
  ["CIP", "S", "continuation-in-part, continuation in part, cip"],
  ["Divisional", "S", "divisional"],
  ["Continuation", "S", "continuation"],
  ["Track One Request", "F", "track one, prioritized examination"],
  ["New Provisional Filing", "F", "provisional, provisional application, provisional cover sheet"],
  ["New Utility Filing", "F", "new application, application data sheet, nonprovisional application, non-provisional application"],
  ["Preliminary Amendment", "S", "preliminary amendment"],
  ["Terminal Disclaimer", "F", "terminal disclaimer"],
  ["Amendment", "S", "amendment, supplemental amendment"],
  ["IDS", "S", "information disclosure statement, information disclosure, ids"],
  ["Extension of Time", "F", "extension of time"],
  ["Assignment", "F", "assignment"],
  ["Office Action Report", "S", ""],
  ["Notice of Allowance Report", "S", ""],
  ["Letter", "", ""],
  ["Other", "", ""],
].map(([name, kind, k]) => ({name, code: "", kind, keywords: splitKeywords(k)}));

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
  ["confirmation", "Confirmation number"], ["paymentReference", "Payment reference"], ["hours", "Hours"], ["notes", "Notes"],
];
const MATTER = "Docket: {docket}\nApplication no.: {appNumber}\nTitle: {title}";
export const DEFAULT_TEMPLATES = [
  {id: "client", name: "Filing report to client", to: "", cc: "", subject: "{docket}: {workType} filed",
    body: `Hello,\n\nThe following has been filed with the USPTO.\n\n${MATTER}\nFiled: {workType}\nDate: {date}\nConfirmation no.: {confirmation}\n\nPlease let us know if you have any questions.`},
  {id: "letter", name: "Letter or other report", to: "", cc: "", subject: "{docket}: {workType}",
    body: `Hello,\n\nWe are reporting the following in this matter.\n\n${MATTER}\nRe: {workType}\nDate: {date}\n\n{notes}\n\nPlease let us know if you have any questions.`},
  {id: "docketing", name: "Docketing notice", to: "", cc: "", subject: "Docket: {docket} - {workType} - {date}",
    body: `Please docket the following.\n\n${MATTER}\nConfirmation no.: {confirmation}\nApplication filing date: {filingDate}\nWork: {workType}\nDate: {date}\nPayment reference: {paymentReference}\nNotes: {notes}`},
  {id: "hours", name: "Hours report", to: "", cc: "", subject: "Hours: {docket} - {workType} ({hours}h)",
    body: `${MATTER}\nWork: {workType}\nDate: {date}\nHours: {hours}\nNotes: {notes}`},
];

export function templateValues(entry) {
  return {
    docket: entry.attorneyDocketNumber, appNumber: entry.applicationNumber, title: entry.title,
    workType: entry.taskType, taskType: entry.taskType, date: longDate(entryDate(entry)),
    filingDate: entry.filingDate, confirmation: entry.confirmationNumber,
    hours: String(entry.hours || 0), notes: entry.notes, paymentReference: entry.paymentReference,
    // Placeholders from USPTO Automator, so templates saved there still work.
    actualHours: String(entry.hours || 0), complexity: entry.complexity, creditValue: "",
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

// ---- Matching filings -----------------------------------------------------
const plain = v => String(v || "").replace(/[^a-z0-9]/gi, "").toUpperCase();
// By application number when both have one, else by docket.
export function sameMatter(a, b) {
  for (const f of ["applicationNumber", "attorneyDocketNumber"]) if (plain(a[f]) && plain(b[f])) return plain(a[f]) === plain(b[f]);
  return false;
}
// The same work on the same matter within a week is probably the same filing.
export function findDuplicate(entry, entries) {
  const day = s => new Date(entryDate(s) + "T12:00:00").getTime();
  return entry.taskType ? entries.findLast(e => !isVoid(e) && e.taskType === entry.taskType && sameMatter(e, entry) && Math.abs(day(e) - day(entry)) < 7.5 * 864e5) : undefined;
}

// A payment page often names little of the filing. Its gaps are filled from the last receipt,
// unless the two name different matters.
export const RECEIPT_HOURS = 12;
export const recentReceipt = (r, now = Date.now()) => r && now - r.readAt < RECEIPT_HOURS * 36e5 ? r : null;
export function withReceipt(page, receipt) {
  const names = page.applicationNumber || page.attorneyDocketNumber;
  if (page.kind !== "payment" || !receipt || (names && !sameMatter(page, receipt))) return {data: page, used: false};
  return {data: {...receipt, ...Object.fromEntries(Object.entries(page).filter(([, v]) => v)), text: receipt.text, receiptDate: receipt.receiptDate || page.receiptDate}, used: true};
}

// ---- Entries, CSV, backup ------------------------------------------------
const TEXT_FIELDS = ["applicationNumber", "attorneyDocketNumber", "title", "confirmationNumber", "filingDate", "taskType", "notes", "paymentReference"];
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const text = v => { const s = String(v ?? "").trim(); return /^(Not Found|-+)$/.test(s) ? "" : s; };
// Details only USPTO Automator recorded. They are kept with the entry and in backups, but not shown or edited.
const OLD_FIELDS = ["complexity", "acknowledgementFile", "paymentFile", "sourcePageType", "voidedAt"];
// v0.4 voided entries instead of deleting them. They must never count as filings or hours.
export const isVoid = e => e.status === "void";

// The same row always gets the same ID, so importing a file twice does not double it.
function rowId(raw) {
  let h = 5381;
  for (const c of JSON.stringify([raw.timestamp, ...TEXT_FIELDS.slice(0, 7).map(f => raw[f]), raw.actualHours ?? raw.hours])) h = (h * 33 ^ c.charCodeAt(0)) >>> 0;
  return "row-" + h.toString(36);
}
export function cleanEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const time = [raw.timestamp, raw.updatedAt].filter(Boolean).map(t => new Date(t)).find(t => !isNaN(t));
  if (!time) return null;
  const e = {id: text(raw.id) || rowId(raw), timestamp: time.toISOString()};
  if (toIsoDate(raw.date)) e.date = toIsoDate(raw.date);
  for (const f of TEXT_FIELDS) e[f] = text(raw[f]);
  e.filingDate = e.filingDate.replace(/^(\d{4})-(\d\d)-(\d\d)T.*/, "$2/$3/$1"); // the payment page gives 2026-08-12T00:00:00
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
    Number(e.hours) || 0, e.notes, e.confirmationNumber, e.filingDate, e.paymentReference, e.timestamp]);
  return [["Date", "Docket", "Application no.", "Title", "Work type", "Hours", "Notes", "Confirmation no.", "Application filing date", "Payment reference", "Logged at"], ...rows]
    .map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

const defaultKind = name => DEFAULT_TYPES.find(t => t.name === name)?.kind || ""; // types saved before kinds existed
export const cleanTypes = list => {
  const seen = new Set(), out = [];
  for (const t of Array.isArray(list) ? list : []) {
    const name = text(t?.name), key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({name, code: text(t.code), kind: /^[FS]$/.test(t.kind) ? t.kind : t.kind === undefined ? defaultKind(name) : "", keywords: splitKeywords(Array.isArray(t.keywords) ? t.keywords.join(",") : t.keywords)});
  }
  return out;
};
export const cleanTemplates = list => (Array.isArray(list) ? list : []).filter(t => t && typeof t === "object" && text(t.name))
  .map(t => ({id: text(t.id) || newId(), name: text(t.name), to: text(t.to), cc: text(t.cc), subject: text(t.subject), body: String(t.body ?? "")}));

// Hours to reach in each quarter, as {"2026 Q3": 200}. v0.4 kept a list and wrote 2026-Q3.
export function cleanTargets(raw) {
  const list = Array.isArray(raw) ? raw.map(t => [t?.quarter, t?.targetHours]) : Object.entries(raw || {}), out = {};
  for (const [q, h] of list) {
    const m = /^(\d{4})[- ]Q([1-4])$/.exec(text(q)), hours = parseHours(h);
    if (m && hours > 0) out[`${m[1]} Q${m[2]}`] = hours;
  }
  return out;
}

export const makeBackup = ({entries, types, templates, targets}) =>
  ({app: "kolslaw-filing-logger", version: 1, exportedAt: new Date().toISOString(), entries, types, templates, targets});

// Accepts this tool's backup, the v0.4 backup, or the v0.3 export (a bare array of entries).
export function readBackup(json) {
  let data;
  try { data = JSON.parse(json); } catch { throw Error("That file is not a JSON backup."); }
  const list = Array.isArray(data) ? data : data?.entries;
  if (!Array.isArray(list)) throw Error("That file has no filing log in it.");
  const entries = list.map(cleanEntry).filter(Boolean);
  return {entries, skipped: list.length - entries.length, types: cleanTypes(data.types), templates: cleanTemplates(data.templates), targets: cleanTargets(data.targets || data.quarterlyTargets)};
}

// ---- Excel ledger ----
// Laid out as a case list: one sheet a quarter, then totals and a key to the work types.
const COLUMNS = [["Case/Docket", "attorneyDocketNumber", 26], ["Date Filed", "date", 12], ["Formal/Substantive", "formal", 19], ["Type of Work", "short", 26],
  ["Hours", "hours", 8], ["Application Number", "applicationNumber", 20], ["Title", "title", 40], ["Notes", "notes", 40], ["Payment Reference", "paymentReference", 20],
  ["Confirmation Number", "confirmationNumber", 20], ["Application Filing Date", "filingDate", 22], ["Work Type", "taskType", 28], ["Logged At", "timestamp", 26], ["Entry ID", "id", 26]];
const OLD_COLUMNS = [["Entry ID", "id", 26], ["Bonus Credit", "creditValue", 14], ["Complexity", "complexity", 14], ["Source Page", "sourcePageType", 30],
  ["Acknowledgement File", "acknowledgementFile", 30], ["Payment File", "paymentFile", 30], ["Voided At", "voidedAt", 26]];
const VOIDED = "Voided", OLD_DATA = "USPTO Automator data", LEDGER_NOTE = "Written by Kolslaw Filing Receipt Logger";
export const quarterOf = iso => { const [y, m] = iso.split("-"); return y ? `${y} Q${Math.ceil(m / 3)}` : ""; };

// v0.4 recorded the kind with each entry; it stands in for types that have none.
const kindOf = (e, type) => type.get(e.taskType)?.kind || ({formality: "F", substantive: "S"})[e.complexity] || "";

// How a quarter is going, as v0.4's dashboard showed it, but counted in hours.
const DAY = 864e5, utc = iso => { const [y, m, d] = iso.split("-"); return Date.UTC(y, m - 1, d); };
function weekdays(from, to) {
  let n = 0;
  for (let t = from; t <= to; t += DAY) if (new Date(t).getUTCDay() % 6) n++;
  return n;
}
export function quarterStats(entries, types, quarter, target = 0, today = localDate(new Date())) {
  const type = new Map(types.map(t => [t.name, t])), live = entries.filter(e => !isVoid(e)), list = live.filter(e => quarterOf(entryDate(e)) === quarter);
  const [y, q] = quarter.split(" Q").map(Number), start = Date.UTC(y, q * 3 - 3, 1), end = Date.UTC(y, q * 3, 0), now = utc(today);
  const elapsed = now < start ? 0 : weekdays(start, Math.min(now, end)) / weekdays(start, end);
  const hours = sumHours(list), current = quarterOf(today) === quarter, round = n => Math.round(n * 10) / 10;
  const recent = live.filter(e => { const t = utc(entryDate(e)); return t > now - 28 * DAY && t <= now; });
  return {entries: list.length, hours, formal: list.filter(e => kindOf(e, type) === "F").length, substantive: list.filter(e => kindOf(e, type) === "S").length,
    unclaimed: list.filter(e => !(e.hours > 0)).length, target, elapsed, current, over: now > end,
    ahead: !target ? null : now > end ? Math.round((hours - target) * 100) / 100 : round(hours - target * elapsed), // against an even spread over the quarter's weekdays
    weekly: round(current ? sumHours(recent) / 4 : hours / ((end - start + DAY) / DAY / 7))};
}

export function ledgerSheets(entries, types, targets = {}) {
  const type = new Map(types.map(t => [t.name, t])), day = iso => { const [y, m, d] = iso.split("-"); return y ? {date: Math.round(Date.UTC(y, m - 1, d) / 864e5) + 25569} : ""; };
  const formal = e => kindOf(e, type);
  const value = (e, key) => key === "date" ? day(entryDate(e)) : key === "hours" ? Number(e.hours) || 0 : key === "formal" ? formal(e)
    : key === "short" ? type.get(e.taskType)?.code || e.taskType : e[key] ?? "";
  const sheet = (name, columns, list) => ({name, widths: columns.map(c => c[2]), rows: [columns.map(c => c[0]), ...list.map(e => columns.map(c => value(e, c[1])))]});
  const sorted = [...entries].sort((a, b) => entryDate(a).localeCompare(entryDate(b)) || String(a.timestamp).localeCompare(String(b.timestamp)));
  const live = sorted.filter(e => !isVoid(e)), voided = sorted.filter(isVoid), old = sorted.filter(e => OLD_COLUMNS.slice(1).some(c => e[c[1]]));
  const quarters = [...new Set([quarterOf(localDate(new Date())), ...live.map(e => quarterOf(entryDate(e))), ...Object.keys(cleanTargets(targets))])].sort().reverse();
  const inQuarter = q => live.filter(e => quarterOf(entryDate(e)) === q);
  return [...quarters.map(q => sheet(q, COLUMNS, inQuarter(q))),
    {name: "Totals", widths: [12, 10, 10, 10, 14, 14], rows: [["Quarter", "Entries", "Hours", "Formal", "Substantive", "Target Hours"], ...quarters.map(q => {
      const list = inQuarter(q), count = k => list.filter(e => formal(e) === k).length;
      return [q, list.length, sumHours(list), count("F"), count("S"), targets[q] || ""];
    })]},
    {name: "Key", widths: [26, 32, 19], rows: [["Key", "Description", "Formal/Substantive"], ...types.map(t => [t.code || t.name, t.name, t.kind || ""])]},
    ...(voided.length ? [sheet(VOIDED, COLUMNS, voided)] : []), ...(old.length ? [sheet(OLD_DATA, OLD_COLUMNS, old)] : []),
    {name: "About", widths: [100], rows: [["About this workbook"], [LEDGER_NOTE],
      ["The extension rewrites this file whenever the log changes. Change entries in the extension, not here."],
      ["A row added to a quarter with a date is brought into the log. Edits to existing rows are replaced."],
      ["Keep invoices, fees, formulas and charts in another workbook that points to this one."],
      ["To rebuild the log after reinstalling: open Settings, Filing log, then choose Use an existing one."]]}];
}

// Reads this tool's ledger, or v0.4's with its single "Work Log" sheet. book is from openWorkbook.
const V04 = {id: "Entry ID", timestamp: "Logged At", updatedAt: "Updated At", status: "Status", voidedAt: "Voided At", sourcePageType: "Source Page",
  applicationNumber: "Application Number", attorneyDocketNumber: "Attorney Docket Number", title: "Title", confirmationNumber: "Confirmation Number",
  filingDate: "Filing Date", paymentReference: "Payment Reference", taskType: "Task Type", complexity: "Complexity", actualHours: "Actual Hours",
  creditValue: "Bonus Credit", acknowledgementFile: "Acknowledgement File", paymentFile: "Payment File", notes: "Notes"};
const OWN = Object.fromEntries([...OLD_COLUMNS, ...COLUMNS].map(([header, key]) => [key, header]));
// Excel turns a date someone types into a day count.
const excelDate = v => { const d = new Date(1899, 11, 30 + Math.floor(v)); d.setSeconds(Math.round(v % 1 * 86400)); return d; };
export async function readLedger(book, types = []) {
  const own = book.names.includes("About") && (await book.read("About")).some(r => Object.values(r).includes(LEDGER_NOTE));
  if (!own && !book.names.includes("Work Log")) throw Error("That workbook is not a filing log from this extension or USPTO Automator.");
  const old = new Map(own && book.names.includes(OLD_DATA) ? (await book.read(OLD_DATA)).map(r => [r["Entry ID"], r]) : []);
  const byCode = new Map(types.filter(t => t.code).map(t => [t.code.toLowerCase(), t.name]));
  const entries = [];
  let skipped = 0;
  for (const name of own ? book.names.filter(n => n === VOIDED || /^\d{4} Q[1-4]$/.test(n)) : ["Work Log"]) for (const cells of await book.read(name)) {
    const row = {...old.get(cells["Entry ID"]), ...cells};
    const raw = Object.fromEntries(Object.entries(own ? OWN : V04).map(([k, h]) => [k, row[h]]));
    for (const k of ["timestamp", "updatedAt", "voidedAt"]) if (typeof raw[k] === "number") raw[k] = excelDate(raw[k]).toISOString();
    for (const k of ["filingDate", "date"]) if (typeof raw[k] === "number") raw[k] = localDate(excelDate(raw[k]));
    if (own) {
      if (name === VOIDED) raw.status = "void";
      // A row typed in by hand has no log time and only the short work type.
      if (!raw.timestamp && toIsoDate(raw.date)) raw.timestamp = new Date(toIsoDate(raw.date) + "T12:00:00").toISOString();
      raw.taskType = raw.taskType || byCode.get(text(raw.short).toLowerCase()) || raw.short;
    }
    const e = cleanEntry(raw);
    if (e) entries.push(e); else skipped++;
  }
  const goals = own ? "Totals" : "Quarterly Targets";
  const targets = cleanTargets(book.names.includes(goals) ? (await book.read(goals)).map(r => ({quarter: r.Quarter, targetHours: r["Target Hours"]})) : []);
  return {entries, skipped, own, targets, types: [], templates: []};
}

// Adds what is missing and never overwrites what is already here. An entry already here only
// gains old details it lacks, such as having been voided.
export function mergeBackup(current, backup) {
  const ids = new Map(current.entries.map((e, i) => [e.id, i])), entries = [...current.entries], added = [];
  for (const e of backup.entries) {
    if (!ids.has(e.id)) { ids.set(e.id, entries.length); entries.push(e); added.push(e); continue; }
    const at = ids.get(e.id), old = Object.fromEntries([...OLD_FIELDS, "paymentReference", "creditValue", "status"].filter(f => e[f] && !entries[at][f]).map(f => [f, e[f]]));
    entries[at] = {...entries[at], ...old};
  }
  const usedTypes = added.map(e => ({name: e.taskType, keywords: []}));
  // A type already here keeps what it has and takes the rest from the file.
  const fillType = t => {
    const b = backup.types.find(x => x.name.toLowerCase() === t.name.toLowerCase());
    return b ? {...t, code: t.code || b.code, kind: t.kind || b.kind, keywords: t.keywords.length ? t.keywords : b.keywords} : t;
  };
  const templateIds = new Set(current.templates.map(t => t.id));
  // A built-in template edited in the backup arrives as a copy beside the one here.
  const same = t => current.templates.some(c => ["name", "to", "cc", "subject", "body"].every(k => c[k] === t[k]));
  const templates = backup.templates.filter(t => !same(t)).map(t => templateIds.has(t.id) ? {...t, id: newId(), name: t.name + " (imported)"} : t);
  return {added: added.length, state: {
    entries,
    types: cleanTypes([...current.types.map(fillType), ...backup.types, ...usedTypes]),
    templates: [...current.templates, ...templates],
    targets: {...backup.targets, ...current.targets},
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
