// Pure logic for the Filing Checklist: no chrome.* calls and no DOM, so Node can test it.
import {DEFAULT_LISTS} from "./lists.js";
export {DEFAULT_LISTS};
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
// on a tie, the one with the fewest left to find.
export function detect(page, lists) {
  const sources = [...page.heads, ...page.files.flatMap(f => [...f.desc.split(" | "), f.name])];
  for (const list of lists) for (const text of sources) {
    const word = findWord(text, list.words);
    if (word) return {id: list.id, why: text.length > 70 ? word : text};
  }
  let best = null, most = 1, left = 0;
  for (const list of lists) {
    const musts = list.items.filter(i => i.level === "must"), n = musts.filter(i => page.files.some(f => covers(f, i))).length;
    if (n > most || (best && n === most && musts.length - n < left)) {
      most = n; left = musts.length - n;
      best = {id: list.id, why: `${n} of its must-haves among your files`};
    }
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
const str = (v, max) => (typeof v === "string" ? v : "").trim().slice(0, max);
export function cleanLists(input) {
  const ids = new Set(), fresh = (id, seen) => { const x = str(id, 40); const ok = x && !seen.has(x) ? x : newId(); seen.add(ok); return ok; };
  return (Array.isArray(input) ? input : []).filter(l => l && str(l.name, 120)).map(l => {
    const seen = new Set();
    return {id: fresh(l.id, ids), name: str(l.name, 120), words: str(l.words, 1000),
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
// Adds a colleague's checklists. An identical one is skipped; a changed one arrives beside yours.
export function mergeLists(mine, theirs) {
  const same = (a, b) => JSON.stringify([a.name, a.words, a.items]) === JSON.stringify([b.name, b.words, b.items]);
  const add = theirs.filter(t => !mine.some(m => same(m, t))).map(t => {
    const clash = mine.some(m => m.name === t.name);
    return {...t, id: mine.some(m => m.id === t.id) ? newId() : t.id, name: clash ? t.name + " (imported)" : t.name};
  });
  return {lists: [...mine, ...add], added: add.length};
}
