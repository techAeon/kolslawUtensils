import {cleanTemplates, cleanTypes, fillTemplate, isVoid, localDate, makeBackup, mergeBackup, newId, PLACEHOLDERS, readBackup} from "./core.js";
import {checkLedger, createLedger, disconnectLedger, excelLink, ledgerState, openLedger, readWorkbook, setLedgerLink, syncLedger} from "./ledger.js";
import {$, changeEntries, download, el, keepWatching, load, options, save, setWatching} from "./store.js";

const SAMPLE = {attorneyDocketNumber: "ACME-0042-US", applicationNumber: "18/123,456", title: "Self-Dressing Cabbage Shredder",
  confirmationNumber: "1234", filingDate: "03/14/2025", taskType: "Response to Non-Final OA", date: localDate(new Date()), hours: 0, paymentReference: "E20261234567", notes: "Sample note."};
const T = ["name", "to", "cc", "subject", "body"];
let state = await load(), current = state.templates[0]?.id, dirty = false, typesDirty = false, focus = $("t-body");

function say(text, error = false) {
  $("status").textContent = text; $("status").hidden = false; $("status").classList.toggle("error", error);
  scrollTo({top: 0, behavior: "smooth"});
}

// ---- Pages ----
const pages = [...document.querySelectorAll("main > section")];
function showPage() {
  const page = pages.find(s => "#" + s.id === location.hash) || pages[0];
  for (const s of pages) s.hidden = s !== page;
  for (const a of document.querySelectorAll(".tabs a")) a.toggleAttribute("aria-current", a.hash === "#" + page.id);
  $("status").hidden = true; scrollTo(0, 0);
}
addEventListener("hashchange", showPage);

// ---- Templates ----
const draft = () => Object.fromEntries(T.map(k => [k, $("t-" + k).value]));
function preview() {
  const mail = fillTemplate(draft(), SAMPLE);
  $("previewSubject").textContent = mail.subject; $("previewBody").textContent = mail.body;
}
function showTemplates() {
  const t = state.templates.find(x => x.id === current) || state.templates[0];
  current = t?.id; dirty = false;
  $("templates").replaceChildren(...state.templates.map(x => el("li", {}, el("button", {textContent: x.name, ariaPressed: String(x.id === current),
    onclick: async () => { if (await keepEdits()) { current = x.id; showTemplates(); } }}))));
  $("editor").hidden = !t;
  if (t) { for (const k of T) $("t-" + k).value = t[k]; preview(); }
}
// Moving to another template saves the open one, so an edit is never dropped silently.
async function keepEdits() {
  if (!dirty || !current) return true;
  if (!$("t-name").value.trim()) { say("Give the template a name first.", true); $("t-name").focus(); return false; }
  state.templates = cleanTemplates(state.templates.map(t => t.id === current ? {id: t.id, ...draft()} : t));
  await save({templates: state.templates}); dirty = false;
  return true;
}
async function addTemplate(t) {
  if (!await keepEdits()) return;
  current = newId(); state.templates = [...state.templates, {id: current, ...t}];
  await save({templates: state.templates}); showTemplates(); $("t-name").select();
}
$("addTemplate").onclick = () => addTemplate({name: "New template", to: "", cc: "", subject: "{docket}: {workType}", body: "Hello,\n\n"});
$("copyTemplate").onclick = () => { const d = draft(); addTemplate({...d, name: (d.name.trim() || "Template") + " (copy)"}); };
$("saveTemplate").onclick = async () => { dirty = true; if (await keepEdits()) { showTemplates(); say("Template saved."); } };
$("deleteTemplate").onclick = async () => {
  const at = state.templates.findIndex(t => t.id === current), gone = state.templates[at];
  state.templates = state.templates.filter(t => t.id !== current);
  await save({templates: state.templates}); showTemplates();
  say(`Deleted \u201c${gone.name}\u201d. `);
  $("status").append(el("button", {className: "link", textContent: "Undo", onclick: async () => {
    state.templates.splice(at, 0, gone); await save({templates: state.templates}); current = gone.id; showTemplates(); $("status").hidden = true;
  }}));
};
$("editor").addEventListener("input", () => { dirty = true; preview(); });
for (const k of ["subject", "body"]) $("t-" + k).addEventListener("focus", ev => { focus = ev.target; });
$("chips").append(...PLACEHOLDERS.map(([key, label]) => el("button", {textContent: label, title: `{${key}}`, onclick: () => {
  focus.setRangeText(`{${key}}`, focus.selectionStart, focus.selectionEnd, "end"); focus.focus(); dirty = true; preview();
}})));

// ---- Work types ----
const kindSelect = kind => { const s = el("select", {ariaLabel: "Formal or substantive"}); options(s, [["", "\u2013"], ["F", "Formal"], ["S", "Substantive"]], kind); return s; };
const typeRow = t => {
  const row = el("tr", {}, el("td", {}, el("input", {value: t.name, ariaLabel: "Work type name"})),
    el("td", {}, el("input", {value: t.code, ariaLabel: "Short name in Excel", placeholder: "Same as name"})),
    el("td", {}, kindSelect(t.kind)),
    el("td", {}, el("input", {value: t.keywords.join(", "), ariaLabel: "Phrases, separated by commas", placeholder: "Never suggested"})),
    el("td", {className: "nowrap"}, el("button", {className: "link", textContent: "Move up", onclick: () => { row.previousElementSibling?.before(row); typesDirty = true; }}), " ",
      el("button", {className: "link", textContent: "Remove", onclick: () => { row.remove(); typesDirty = true; }})));
  return row;
};
const showTypes = () => { typesDirty = false; $("types").replaceChildren(...state.types.map(typeRow)); };
$("types").addEventListener("input", () => { typesDirty = true; });
$("addType").onclick = () => { const row = typeRow({name: "", code: "", kind: "", keywords: []}); $("types").prepend(row); row.querySelector("input").focus(); };
$("saveTypes").onclick = async () => {
  const types = cleanTypes([...$("types").rows].map(r => { const [name, code, kind, keywords] = r.querySelectorAll("input, select"); return {name: name.value, code: code.value, kind: kind.value, keywords: keywords.value}; }));
  if (!types.length) return say("Keep at least one work type.", true);
  state.types = types; await save({types}); showTypes(); say("Work types saved."); syncLedger({ask: true});
};

// ---- Excel ledger ----
let asked = 0, shownLink = "";
async function showLedger() {
  const turn = ++asked, status = await checkLedger(), l = await ledgerState();
  if (turn !== asked) return; // a newer check is under way
  $("ledgerText").textContent = status === "none" ? "Keep a copy of the log in Excel. Every entry is written to a workbook you choose, with one sheet for each quarter. If you already have a ledger, choose Use an existing one: creating a new one over it erases it."
    : status === "ok" ? `Connected to ${l.name}. Every entry is written to it.`
    : `${l.name} is disconnected. ${status === "ask" ? "Chrome needs your permission to use it again." : l.error}`;
  $("ledgerUpdate").hidden = status === "none" || status === "ok"; $("ledgerStop").hidden = $("linkRow").hidden = $("linkHint").hidden = status === "none";
  $("ledgerCreate").hidden = $("ledgerOpen").hidden = status === "ok" || status === "ask";
  // Only when the saved link changed: this also runs on returning to the window, perhaps mid-paste.
  if (shownLink !== (l?.link || "")) $("ledgerLink").value = shownLink = l?.link || "";
}
const ledgerAction = run => async () => {
  try { const note = await run(); $("status").hidden = true; if (note) say(note); }
  catch (e) { if (e.name !== "AbortError") say(e.message, true); } // AbortError: the file window was closed
  await showLedger();
};
$("ledgerCreate").onclick = ledgerAction(async () => { await createLedger(); });
$("ledgerUpdate").onclick = ledgerAction(async () => { await syncLedger({ask: true}); });
$("ledgerStop").onclick = ledgerAction(async () => { await disconnectLedger(); return "Disconnected. The workbook itself is unchanged."; });
$("ledgerOpen").onclick = ledgerAction(async () => {
  const {added, own, skipped} = await openLedger(), next = await load();
  state = {...state, entries: next.entries, ...(!typesDirty && {types: next.types})};
  if (!typesDirty) showTypes();
  return `Brought in ${added} ${added === 1 ? "entry" : "entries"}.` + (skipped ? ` ${skipped} had no usable date and could not be read.` : "") +
    (own ? "" : " That workbook is from USPTO Automator, so it was left as it is. Now create a new Excel ledger.");
});
$("ledgerLink").onchange = ledgerAction(async () => {
  const link = $("ledgerLink").value.trim().replace(/^"|"$/g, "");
  if (link && !excelLink(link)) throw Error("That is not a web address. It must start with https://. A path on this computer cannot be opened from Chrome.");
  await setLedgerLink(link); return link ? "Link saved." : "Link removed.";
});

// ---- Backup ----
$("backup").onclick = async () => {
  if (!await keepEdits()) return;
  download(`filing-logger-backup-${localDate(new Date())}.json`, "application/json", JSON.stringify(makeBackup(await load()), null, 2));
};
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0]; $("file").value = "";
  if (!file || !await keepEdits()) return;
  if (typesDirty) return say("Save your work type changes first, then import.", true);
  try {
    const excel = /\.xlsx$/i.test(file.name);
    const backup = excel ? await readWorkbook(file) : readBackup(await file.text());
    const {added, state: next} = mergeBackup(await load(), backup);
    await changeEntries(() => next.entries); await save({types: next.types, templates: next.templates, targets: next.targets}); await syncLedger({ask: true});
    state = {...state, ...next}; showTemplates(); showTypes();
    const already = backup.entries.length - added, voided = backup.entries.filter(isVoid).length;
    say(`Imported ${added} ${added === 1 ? "entry" : "entries"}.` + (already ? ` ${already} already in the log.` : "") + (voided ? ` ${voided} had been voided, so ${voided === 1 ? "it is" : "they are"} kept out of your totals.` : "") + (backup.skipped ? ` ${backup.skipped} had no usable date and could not be read.` : ""));
  } catch (e) { say(e.message, true); }
};
$("watch").onchange = async () => { $("watch").checked = await setWatching($("watch").checked); };
$("watch").checked = await keepWatching();
addEventListener("focus", showLedger);
addEventListener("beforeunload", e => { if (dirty || typesDirty) e.preventDefault(); });
showTemplates(); showTypes(); showPage(); await showLedger();
