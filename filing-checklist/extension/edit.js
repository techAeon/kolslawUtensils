import {cleanLists, exportLists, importLists, itemsFromText, LEVELS, mergeLists, newId, print, standardChanged, untouched} from "./core.js";
import {firmChanged, linkFile, linkUrl, loadFirm, newsText, refresh, setFirm, unlink} from "./firm.js";
import {readMaster, writeMaster} from "./master.js";
import {loadStandard, refreshStandard, setStandard} from "./standard.js";
import {$, el, loadLists, saveLists} from "./store.js";

let lists = await loadLists(), firm = await loadFirm(), standard = await loadStandard(), current = decodeURIComponent(location.hash.slice(1)), timer = 0;
const mine = () => lists.find(l => l.id === current), theirs = () => firm?.lists.find(l => l.id === current);
// Blank rows stay on screen while they are being written; storage only ever gets complete ones.
const save = () => { clearTimeout(timer); timer = 0; return saveLists(cleanLists(lists)); };
const later = () => { clearTimeout(timer); timer = setTimeout(save, 300); };
addEventListener("pagehide", () => timer && save());

function say(text, error = false, undo) {
  $("status").replaceChildren(text); $("status").hidden = false; $("status").classList.toggle("error", error);
  if (undo) $("status").append(" ", el("button", {className: "link", textContent: "Undo", onclick: () => { undo(); save(); draw(); $("status").hidden = true; }}));
  $("status").scrollIntoView({block: "nearest"});
}
const undoTo = () => { const before = structuredClone(lists), at = current; return () => { lists = before; current = at; }; };
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

// ---- One checklist ----
function field(item, key, label, props = {}) {
  return el("label", {}, label, el("input", {value: item[key] || "", ...props, oninput: e => { item[key] = e.target.value; later(); }}));
}
function itemCard(item) {
  const items = mine().items, level = el("select", {onchange: () => { item.level = level.value; save(); draw(); }}, ...LEVELS.map(([v, t]) => el("option", {value: v, textContent: t, selected: v === item.level})));
  const peers = items.filter(i => i.level === item.level), at = peers.indexOf(item);
  const swap = by => { const a = items.indexOf(item), b = items.indexOf(peers[at + by]); [items[a], items[b]] = [items[b], items[a]]; save(); draw(); };
  return el("li", {className: "card"},
    el("div", {className: "line"}, field(item, "text", "Item", {className: "text"}), el("label", {}, "Kind", level)),
    field(item, "words", "Tick it when a file name or description says", {placeholder: "Always ticked by hand"}),
    el("details", {open: false}, el("summary", {textContent: item.note || item.or ? "Note and alternative" : "Add a note or an alternative"}),
      field(item, "or", "Or, another way to cover it", {placeholder: "For example: Entered as a Web ADS"}), field(item, "note", "Note")),
    el("div", {className: "row"},
      el("button", {className: "link", textContent: "Move up", disabled: at < 1, onclick: () => swap(-1)}),
      el("button", {className: "link", textContent: "Move down", disabled: at === peers.length - 1, onclick: () => swap(1)}),
      el("button", {className: "link", textContent: "Remove", onclick: () => { const undo = undoTo(); items.splice(items.indexOf(item), 1); save(); draw(); say(`Removed \u201c${item.text || "blank item"}\u201d.`, false, undo); }})));
}
const firmItem = i => el("li", {className: "card"}, el("b", {textContent: i.text}),
  ...[i.words && "Ticked when a file says: " + i.words, i.or && "Or: " + i.or, i.note].filter(Boolean).map(t => el("p", {className: "hint", textContent: t})));

function draw() {
  if (!mine() && !theirs()) current = firm?.lists[0]?.id || lists[0]?.id || "";
  const own = mine(), now = own || theirs();
  const names = (title, all) => all.length ? [el("h2", {textContent: title}), el("ul", {className: "picker"}, ...all.map(l => el("li", {}, el("button", {textContent: l.name || "Untitled", ariaPressed: String(l === now), onclick: () => { current = l.id; draw(); }}))))] : [];
  $("lists").replaceChildren(...(firm ? names("From your firm", firm.lists) : []), ...names(firm ? "On this computer" : "Checklists", lists));
  drawFirm();
  $("editor").hidden = !now;
  if (!now) return;
  for (const k of ["name", "words", "note"]) { $(k).value = now[k] || ""; $(k).readOnly = !own; $(k).parentElement.hidden = !own && k !== "name" && !now[k]; }
  $("tools").hidden = $("wordsHint").hidden = !own;
  $("up").disabled = lists[0] === own;
  const std = own && standard.lists.find(l => l.id === own.id);
  $("restore").hidden = !std || untouched(own);

  const origin = $("origin"), source = own?.from && firm?.lists.find(l => l.id === own.from.id), copy = !own && lists.find(l => l.from?.id === now.id);
  const stale = own && standardChanged(own, standard.lists);
  origin.hidden = !!own && !source && !stale;
  if (copy) origin.replaceChildren("You use your own copy of this checklist. ", el("button", {className: "link", textContent: "Open my copy", onclick: () => { current = copy.id; draw(); }}));
  else if (!own) origin.replaceChildren(`This comes from ${firm.name}. Edit that file to change it for everyone, or `, el("button", {className: "link", textContent: "make my own copy", onclick: copyFirm}), " to change it only here.");
  else if (source) origin.replaceChildren(firmChanged(own, firm) ? "The firm has changed this checklist since you copied it. " : "This is your own copy of a firm checklist, used in its place. ",
    el("button", {className: "link", textContent: "See the firm\u2019s", onclick: () => { current = source.id; draw(); }}), " ",
    ...(firmChanged(own, firm) ? [el("button", {className: "link", textContent: "Keep mine", onclick: () => { own.from.print = print(source); save(); draw(); }}), " "] : []),
    el("button", {className: "link", textContent: "Go back to the firm\u2019s", onclick: () => { const undo = undoTo(); lists = lists.filter(l => l !== own); current = source.id; save(); draw(); say("Your copy was removed.", false, undo); }}));

  else if (stale) origin.replaceChildren("Kolslaw has changed this standard checklist since you edited it. Yours was left alone. ",
    el("button", {className: "link", textContent: "Keep mine", onclick: () => { own.std = print(std); save(); draw(); }}), " ", el("button", {className: "link", textContent: "Use the standard one", onclick: restore}));

  $("items").replaceChildren(...LEVELS.flatMap(([level, title]) => {
    const items = now.items.filter(i => i.level === level);
    if (!own) return items.length ? [el("h2", {textContent: title}), el("ul", {className: "cards"}, ...items.map(firmItem))] : [];
    return [el("h2", {textContent: title}), el("ul", {className: "cards"}, ...items.map(itemCard)),
      el("button", {className: "btn", textContent: "Add an item", onclick: () => {
        now.items.push({id: newId(), level, text: "", words: "", note: "", or: ""}); draw();
        document.querySelectorAll(".cards")[LEVELS.findIndex(l => l[0] === level)].lastChild.querySelector("input").focus();
      }})];
  }));
}
$("name").oninput = () => { if (!mine()) return; mine().name = $("name").value; $("lists").querySelector("[aria-pressed=true]").textContent = $("name").value || "Untitled"; later(); };
for (const k of ["words", "note"]) $(k).oninput = () => { if (mine()) { mine()[k] = $(k).value; later(); } };
function insert(l) { lists.unshift(l); current = l.id; save(); draw(); }
function copyFirm() {
  const {std, ...f} = theirs();
  insert({...structuredClone(f), id: newId(), items: f.items.map(({like, ...i}) => ({...i, id: i.id})), from: {id: f.id, print: print(f)}});
  $("name").focus();
}
$("copy").onclick = () => { const {from, std, ...l} = structuredClone(mine()); insert({...l, id: newId(), name: l.name + " (copy)"}); $("name").select(); };
$("up").onclick = () => { const i = lists.indexOf(mine()); lists.splice(i - 1, 0, ...lists.splice(i, 1)); save(); draw(); };
$("delete").onclick = () => { const undo = undoTo(), name = mine().name; lists = lists.filter(l => l.id !== current); save(); draw(); say(`Deleted \u201c${name}\u201d.`, false, undo); };
function restore() {
  const undo = undoTo(), s = standard.lists.find(l => l.id === current);
  lists[lists.indexOf(mine())] = {...structuredClone(s), std: print(s)}; save(); draw(); say("Restored the standard checklist.", false, undo);
}
$("restore").onclick = restore;

// ---- Add ----
function openNew() { $("new").querySelector("form").reset(); $("new").returnValue = ""; $("new").showModal(); }
$("add").onclick = openNew;
$("new").onclose = () => {
  if ($("new").returnValue !== "add") return;
  const name = $("newName").value.trim(), items = itemsFromText($("newItems").value), undo = undoTo();
  insert({id: newId(), kind: "", name, words: $("newWords").value.trim(), note: "", items});
  say(`Added \u201c${name}\u201d with ${plural(items.length, "item")}.`, false, undo);
};

// ---- Files ----
function download(name, type, data) {
  const url = URL.createObjectURL(new Blob([data], {type}));
  el("a", {href: url, download: name}).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
$("export").onclick = async () => { await save(); download("filing-checklists.json", "application/json", exportLists(cleanLists(lists))); };
$("starter").onclick = () => { download("Firm filing checklists.docx", WORD, writeMaster(cleanLists(lists))); say("A Word file with your current checklists was downloaded. Edit it, save it where your firm can reach it, then link it here."); };
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0]; $("file").value = "";
  if (!file) return;
  try {
    // From Word, the lists come in as the user's own, beside the ones already here.
    const got = /\.docx$/i.test(file.name) ? (await readMaster(new Uint8Array(await file.arrayBuffer()))).map(({kind, std, ...l}) => ({...l, id: newId(), items: l.items.map(({like, ...i}) => i)})) : importLists(await file.text());
    const undo = undoTo(), merged = mergeLists(cleanLists(lists), got), n = (count, verb) => count ? [`${verb} ${plural(count, "checklist")}.`] : [];
    lists = merged.lists; save(); draw();
    const done = [...n(merged.updated, "Updated"), ...n(merged.added, "Added")];
    say(done.join(" ") || "You already have all of these.", false, done.length ? undo : null);
  } catch (e) { say(e.message, true); }
};

// ---- The firm's file ----
function drawFirm() {
  $("unlinked").hidden = !!firm; $("linked").hidden = !firm;
  if (!firm) return;
  $("firmState").replaceChildren(el("b", {textContent: firm.name}), ` has ${plural(firm.lists.length, "checklist")}. Last read ${new Date(firm.checked).toLocaleString([], {dateStyle: "medium", timeStyle: "short"})}.`);
  $("firmError").hidden = !firm.error; $("firmError").textContent = firm.error ? firm.error + " The copy read before is still in use." : "";
  $("reminders").checked = firm.reminders !== false;
}
// ---- Kolslaw's standard checklists ----
function drawStandard() {
  $("stdState").replaceChildren(`${plural(standard.lists.length, "checklist")} for common U.S. and PCT filings, last revised ${new Date(standard.updated + "T12:00").toLocaleDateString([], {dateStyle: "long"})}. `, el("a", {href: "https://utensils.kolslaw.com/filing-checklist/#standard", target: "_blank", textContent: "Read them on the Kolslaw site"}));
  $("stdError").hidden = !(standard.follow && standard.error); $("stdError").textContent = standard.error;
  $("offer").checked = standard.offer; $("follow").checked = standard.follow;
}
async function newStandard() { if (timer) await save(); standard = await loadStandard(); lists = await loadLists(); drawStandard(); draw(); }
$("offer").onchange = () => setStandard({offer: $("offer").checked});
$("follow").onchange = async () => {
  await setStandard({follow: $("follow").checked});
  if ($("follow").checked) {
    const got = await refreshStandard(true);
    if (!got.error) say(got.news ? newsText(got.news, "The standard checklists") : "You have the latest standard checklists, and will get updates.");
    if (got.news) await setStandard({news: null});
  }
};

async function link(work) {
  try {
    firm = await work(); current = firm.lists[0].id; draw();
    say(`Linked ${firm.name}: ${plural(firm.lists.length, "checklist")} found. Look through them below to see that each was read as you meant it.`);
  } catch (e) { if (e.name !== "AbortError") say(e.message, true); }
}
$("pick").onclick = () => link(async () => {
  const [handle] = await showOpenFilePicker({types: [{description: "Word document or exported checklists", accept: {[WORD]: [".docx"], "application/json": [".json"]}}]});
  return linkFile(handle);
});
$("showUrl").onclick = () => { $("urlForm").hidden = !$("urlForm").hidden; if (!$("urlForm").hidden) $("url").focus(); };
$("urlForm").onsubmit = e => { e.preventDefault(); link(() => linkUrl($("url").value)); };
$("check").onclick = async () => {
  firm = await refresh(true); draw();
  if (firm && !firm.error) { say(firm.paused ? "Chrome was not allowed to open the file, so nothing was checked." : newsText(firm.news) || "Nothing has changed.", !!firm.paused); if (firm.news) setFirm({news: null}); }
};
$("unlink").onclick = async () => { await unlink(); firm = null; draw(); say("The firm file is no longer linked. The file itself was not touched."); };
$("reminders").onchange = () => setFirm({reminders: $("reminders").checked});

drawStandard();
chrome.storage.onChanged.addListener(async c => {
  if (c.standard) await newStandard();
  if (c.firm) { firm = c.firm.newValue || null; if (!mine()) draw(); else drawFirm(); } });
$("button").checked = (await chrome.storage.local.get({button: true})).button;
$("button").onchange = () => chrome.storage.local.set({button: $("button").checked});
draw();
if (location.hash === "#new") openNew();
if (location.hash === "#firm") $("firm").scrollIntoView();
