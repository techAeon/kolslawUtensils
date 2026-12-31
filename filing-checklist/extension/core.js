// Pure logic for the Filing Checklist: no chrome.* calls and no DOM, so Node can test it.
import {DEFAULT_LISTS, UPDATED} from "./lists.js";
export {DEFAULT_LISTS, UPDATED};
export const LEVELS = [["must", "Must have"], ["if", "If it applies"]];
export const newId = () => Math.random().toString(36).slice(2, 10);

// "ACME-0042_IDS2_NonFinal.pdf" -> "acme 0042 ids 2 nonfinal". Names and search words get the same
// treatment, so SB/08a, SB08a and sb-08a all read alike.
export function plain(text) {
  return String(text || "").replace(/\.(pdf|docx?|txt|xml|zip)$/i, "")
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/(\p{L})(\p{N})/gu, "$1 $2").replace(/(\p{N})(\p{L})/gu, "$1 $2")
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/\bnon (final|provisional|publication)\b/g, "non$1");
}
export const splitWords = text => [...new Set(String(text || "").split(/[,\n]/).map(plain).filter(Boolean))];
// The first of the comma-separated words found in the text, as whole words, or "".
export function findWord(text, words) {
  const t = ` ${plain(text)} `;
  return splitWords(words).find(w => t.includes(` ${w} `)) || "";
}
const covers = (file, item) => !!(findWord(file.name, item.words) || findWord(file.desc, item.words));

// Suggests a checklist: {id, why} or null. Lists are tried in order against headings, descriptions and
// file names. Failing that, the list with the most must-haves among the files, if there are at least two;
// on a tie the lowest in the order wins, because the general lists come after the special ones.
export function detect(page, lists) {
  const sources = [...page.heads, ...page.files.flatMap(f => [...f.desc.split(" | "), f.name])];
  for (const list of lists) for (const text of sources) {
    const word = findWord(text, list.words);
    if (word) return {id: list.id, why: text.length > 70 ? word : text};
  }
  let best = null, most = 2;
  for (const list of lists) if (list.words) { // a list with no words is never picked automatically
    const n = list.items.filter(i => i.level === "must" && page.files.some(f => covers(f, i))).length;
    if (n >= most) { most = n; best = {id: list.id, why: `${n} of its must-haves among your files`}; }
  }
  return best;
}

// run.ticks[itemId]: true or false = the user's own answer, which beats a file match; "or" = the alternative.
export function review(list, files, ticks = {}) {
  const used = new Set(), items = list.items.map(item => {
    const found = files.filter(f => covers(f, item)), tick = ticks[item.id];
    for (const f of found) used.add(f.name);
    const by = tick === "or" && item.or ? "or" : tick === true ? "you" : tick === false ? "" : found.length ? "file" : "";
    const pdfOnly = item.docx && by === "file" && !found.some(f => /\.docx$/i.test(f.name));
    return {...item, found, by, done: !!by, pdfOnly};
  });
  const musts = items.filter(i => i.level === "must");
  return {items, total: musts.length, done: musts.filter(i => i.done).length, missing: musts.filter(i => !i.done), unmatched: files.filter(f => !used.has(f.name))};
}

// ---- Edited and shared checklists ----
const KINDS = new Set(DEFAULT_LISTS.map(l => l.id));
// Everything that makes a list what it is. Spelled out, because chrome.storage changes the order of an object's keys.
const content = l => JSON.stringify([l.name, l.words, l.note || "", l.items.map(i => [i.id, i.level, i.text, i.words, i.note, i.or, !!i.docx])]);
const same = (a, b) => content(a) === content(b);
// list.std is the fingerprint of the standard checklist it started from, so an unedited one can be told from an edited one.
export const untouched = l => l.std ? print(l) === l.std : DEFAULT_LISTS.some(d => d.id === l.id && same(d, l));
const str = (v, max) => (typeof v === "string" ? v : "").trim().slice(0, max);
export function cleanLists(input) {
  const ids = new Set(), fresh = (id, seen) => { const x = str(id, 200); const ok = x && !seen.has(x) ? x : newId(); seen.add(ok); return ok; };
  return (Array.isArray(input) ? input : []).filter(l => l && str(l.name, 120)).map(l => {
    const seen = new Set();
    const from = l.from && str(l.from.id, 200) ? {from: {id: str(l.from.id, 200), print: str(l.from.print, 40)}} : {};
    return {id: fresh(l.id, ids), kind: KINDS.has(l.kind) ? l.kind : KINDS.has(l.id) ? l.id : "", name: str(l.name, 120), words: str(l.words, 1000), note: str(l.note, 600), ...from, ...(str(l.std, 40) ? {std: str(l.std, 40)} : {}),
      items: (Array.isArray(l.items) ? l.items : []).filter(i => i && str(i.text, 300)).map(i => ({
        id: fresh(i.id, seen), level: i.level === "must" ? "must" : "if", text: str(i.text, 300), words: str(i.words, 1000),
        note: str(i.note, 600), or: str(i.or, 300), ...(i.docx === true ? {docx: true} : {})}))};
  });
}
export const exportLists = lists => JSON.stringify({tool: "kolslaw-filing-checklist", version: 1, lists}, null, 2);
export function importLists(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("This file is not a checklist file."); }
  const lists = data?.tool === "kolslaw-filing-checklist" ? cleanLists(data.lists) : [];
  if (!lists.length) throw new Error("This file has no checklists in it.");
  return lists;
}
// Loads a colleague's checklists. An identical one is skipped. A changed version of a built-in one replaces
// yours if you never edited it; otherwise it arrives beside yours, so nothing you wrote is lost.
export function mergeLists(mine, theirs) {
  const changed = theirs.filter(t => !mine.some(m => same(m, t)));
  const plainIds = new Set(mine.filter(untouched).map(m => m.id));
  const swap = new Map(changed.filter(t => plainIds.has(t.id)).map(t => [t.id, t]));
  const add = changed.filter(t => !plainIds.has(t.id)).map(t => {
    const clash = mine.some(m => m.name === t.name);
    return {...t, id: mine.some(m => m.id === t.id) ? newId() : t.id, name: clash ? t.name + " (imported)" : t.name};
  });
  return {lists: [...mine.map(m => swap.get(m.id) || m), ...add], added: add.length, updated: swap.size};
}

// Items typed or pasted one per line. "Optional: ..." or "... (if needed)" lands under "If it applies".
export const itemsFromText = text => String(text).split(/\r?\n/).map(t => t.replace(/^\s*(?:[-*\u2022\u2610\u25a1]|\[ ?\]|\d+[.)])\s*/, "").trim()).filter(Boolean)
  .map(t => ({id: newId(), ...readLevel(t), words: "", note: "", or: ""}));
export function readLevel(text) {
  const t = text.replace(/^\s*optional\s*[:\-\u2013]\s*/i, "");
  return {level: t !== text || /^if\b|\(\s*(?:only\s+)?if\b|\boptional\b|\bif (?:necessary|needed|applicable|any|required|available|possible)\b/i.test(t) ? "if" : "must", text: t.trim()};
}

// ---- The firm's checklists together with the user's own ----
// A short fingerprint, to notice that a list changed.
export function print(list) {
  let h = 5381;
  for (const c of content(list)) h = (h * 33 ^ c.codePointAt(0)) >>> 0;
  return h.toString(36);
}
// The lists to offer, in the order they are tried. Each firm list takes the place of the built-in one of its
// kind, unless the user edited that one, in which case both stay. A user's own copy of a firm list stands in for it.
// With offer off, standard checklists the user has not edited are left out.
// With reminders on, whatever the built-in list has and the firm's lacks is added under "Also consider".
export function combine(mine, firm, reminders = true, standard = DEFAULT_LISTS, offer = true) {
  const copied = new Set(mine.map(m => m.from?.id).filter(Boolean)), left = new Set(firm.filter(f => !copied.has(f.id)));
  const show = f => {
    left.delete(f);
    const base = reminders && standard.find(d => d.id === f.kind);
    if (!base) return {...f, firm: true};
    const have = new Set(f.items.flatMap(i => i.like || [i.id])), texts = new Set(f.items.map(i => plain(i.text)));
    return {...f, firm: true, items: [...f.items, ...base.items.filter(i => !have.has(i.id) && !texts.has(plain(i.text))).map(i => ({...i, id: "also-" + i.id, level: "also"}))]};
  };
  const out = [];
  for (const m of mine) {
    const plainOne = untouched(m);
    const own = [...left].filter(f => f.kind && f.kind === m.kind && m.id === m.kind);
    out.push(...own.map(show));
    const replaced = m.id === m.kind && firm.some(f => f.kind === m.kind);
    if (!plainOne || offer && !replaced) out.push(m);
  }
  return [...[...left].map(show), ...out];
}
export function compareLists(before, after) {
  const old = new Map(before.map(l => [l.id, l])), now = new Set(after.map(l => l.id));
  return {added: after.filter(l => !old.has(l.id)).map(l => l.name), changed: after.filter(l => old.has(l.id) && print(old.get(l.id)) !== print(l)).map(l => l.name),
    removed: before.filter(l => !now.has(l.id)).map(l => l.name)};
}

// ---- Kolslaw's standard checklists ----
// The user's saved lists against the current standard ones. Unedited lists follow the standard, edited ones stay as
// they are, new standard ones are added, and one the user deleted stays away. known = standard ids seen before.
export function followStandard(saved, known, standard = DEFAULT_LISTS) {
  const std = new Map(standard.map(s => [s.id, {...structuredClone(s), std: print(s)}]));
  if (!saved) return {lists: [...std.values()], known: [...std.keys()]};
  const builtIn = new Map(DEFAULT_LISTS.map(d => [d.id, print(d)])), seen = new Set(known || builtIn.keys());
  const lists = saved.map(l => {
    const now = std.get(l.id), mark = l.std || (now || builtIn.has(l.id) ? builtIn.get(l.id) : "");
    if (!mark) return l;
    return now && print(l) === mark ? now : {...l, std: mark};
  });
  return {lists: [...lists, ...[...std.values()].filter(s => !seen.has(s.id) && !lists.some(l => l.id === s.id))], known: [...new Set([...seen, ...std.keys()])]};
}
export const standardChanged = (list, standard) => { const s = list.std && standard.find(x => x.id === list.id); return !!s && !untouched(list) && print(s) !== list.std; };
export const publishLists = () => JSON.stringify({tool: "kolslaw-filing-checklist", version: 1, updated: UPDATED, lists: DEFAULT_LISTS}, null, 1);
export function readStandard(text) {
  const lists = importLists(text), updated = JSON.parse(text).updated;
  if (!/^\d{4}-\d\d-\d\d$/.test(updated)) throw new Error("The standard checklists could not be read.");
  return {lists, updated};
}
