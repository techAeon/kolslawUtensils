import {cleanLists, DEFAULT_LISTS, exportLists, importLists, LEVELS, mergeLists, newId} from "./core.js";
import {$, el, loadLists, saveLists} from "./store.js";

let lists = await loadLists(), current = decodeURIComponent(location.hash.slice(1)), timer = 0;
const list = () => lists.find(l => l.id === current);
// Blank rows stay on screen while they are being written; storage only ever gets complete ones.
const save = () => { clearTimeout(timer); timer = 0; return saveLists(cleanLists(lists)); };
const later = () => { clearTimeout(timer); timer = setTimeout(save, 300); };
addEventListener("pagehide", () => timer && save());

function say(text, error = false, undo) {
  $("status").replaceChildren(text); $("status").hidden = false; $("status").classList.toggle("error", error);
  if (undo) $("status").append(" ", el("button", {className: "link", textContent: "Undo", onclick: () => { undo(); save(); draw(); $("status").hidden = true; }}));
}
const undoTo = () => { const before = structuredClone(lists), at = current; return () => { lists = before; current = at; }; };

function field(item, key, label, props = {}) {
  return el("label", {}, label, el("input", {value: item[key] || "", ...props, oninput: e => { item[key] = e.target.value; later(); }}));
}
function itemCard(item) {
  const items = list().items, level = el("select", {onchange: () => { item.level = level.value; save(); draw(); }}, ...LEVELS.map(([v, t]) => el("option", {value: v, textContent: t, selected: v === item.level})));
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
function draw() {
  if (!list()) current = lists[0]?.id || "";
  const now = list();
  $("lists").replaceChildren(...lists.map(l => el("li", {}, el("button", {textContent: l.name || "Untitled", ariaPressed: String(l === now), onclick: () => { current = l.id; draw(); }}))));
  $("editor").hidden = !now;
  if (!now) return;
  $("name").value = now.name; $("words").value = now.words;
  $("up").disabled = lists[0] === now;
  $("restore").hidden = !DEFAULT_LISTS.some(l => l.id === now.id);
  $("items").replaceChildren(...LEVELS.flatMap(([level, title]) => [el("h2", {textContent: title}),
    el("ul", {className: "cards"}, ...now.items.filter(i => i.level === level).map(itemCard)),
    el("button", {className: "btn", textContent: "Add an item", onclick: () => {
      now.items.push({id: newId(), level, text: "", words: "", note: "", or: ""}); draw();
      document.querySelectorAll(".cards")[LEVELS.findIndex(l => l[0] === level)].lastChild.querySelector("input").focus();
    }})]));
}

$("name").oninput = () => { list().name = $("name").value; $("lists").querySelector("[aria-pressed=true]").textContent = $("name").value || "Untitled"; later(); };
$("words").oninput = () => { list().words = $("words").value; later(); };
function insert(l) { lists.push(l); current = l.id; save(); draw(); $("name").select(); }
$("add").onclick = () => insert({id: newId(), name: "New checklist", words: "", items: []});
$("copy").onclick = () => insert({...structuredClone(list()), id: newId(), name: list().name + " (copy)"});
$("up").onclick = () => { const i = lists.indexOf(list()); lists.splice(i - 1, 0, ...lists.splice(i, 1)); save(); draw(); };
$("delete").onclick = () => { const undo = undoTo(), name = list().name; lists = lists.filter(l => l.id !== current); save(); draw(); say(`Deleted \u201c${name}\u201d.`, false, undo); };
$("restore").onclick = () => { const undo = undoTo(); lists[lists.indexOf(list())] = structuredClone(DEFAULT_LISTS.find(l => l.id === current)); save(); draw(); say("Restored the original checklist.", false, undo); };

$("export").onclick = async () => {
  await save();
  const url = URL.createObjectURL(new Blob([exportLists(cleanLists(lists))], {type: "application/json"}));
  el("a", {href: url, download: "filing-checklists.json"}).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0]; $("file").value = "";
  if (!file) return;
  try {
    const undo = undoTo(), got = mergeLists(cleanLists(lists), importLists(await file.text()));
    lists = got.lists; save(); draw();
    const n = (count, verb) => count ? [`${verb} ${count} ${count === 1 ? "checklist" : "checklists"}.`] : [], done = [...n(got.updated, "Updated"), ...n(got.added, "Added")];
    say(done.join(" ") || "You already have all of these.", false, done.length ? undo : null);
  } catch (e) { say(e.message, true); }
};
$("button").checked = (await chrome.storage.local.get({button: true})).button;
$("button").onchange = () => chrome.storage.local.set({button: $("button").checked});
draw();
