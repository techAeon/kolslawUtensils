import {cleanEntry, entryDate, isVoid, localDate, parseHours, quarterOf, quarterStats, sumHours, toCsv} from "./core.js";
import {createLedger, disconnectLedger, ledgerState, openLedger, syncLedger} from "./ledger.js";
import {$, changeEntries, download, el, keepWatching, load, options, save, setTarget} from "./store.js";

const EDITABLE = ["attorneyDocketNumber", "applicationNumber", "title", "taskType", "paymentReference", "date", "hours", "notes"];
let state = await load(), shown = [], editing = null;

const nameMonth = m => { const [y, n] = m.split("-"); return new Date(y, n - 1, 1).toLocaleDateString("en-US", {month: "long", year: "numeric"}); };
const shortDate = iso => { const [y, m, d] = iso.split("-"); return iso ? new Date(y, m - 1, d).toLocaleDateString("en-US", {month: "short", day: "numeric", year: "numeric"}) : ""; };

function filters() {
  const keep = id => $(id).value, unique = f => [...new Set(state.entries.map(f).filter(Boolean))].sort();
  const month = keep("month"), type = keep("type");
  options($("month"), [["", "All months"], ...unique(e => entryDate(e).slice(0, 7)).reverse().map(m => [m, nameMonth(m)])], "");
  options($("type"), [["", "All work types"], ...unique(e => e.taskType).map(t => [t, t])], "");
  $("claimed").querySelector("[value=void]").hidden = !state.entries.some(isVoid);
  if ([...$("month").options].some(o => o.value === month)) $("month").value = month;
  if ([...$("type").options].some(o => o.value === type)) $("type").value = type;
}
function render() {
  const q = $("search").value.trim().toLowerCase(), month = $("month").value, type = $("type").value, claimed = $("claimed").value;
  shown = state.entries.filter(e => isVoid(e) === (claimed === "void") && (!month || entryDate(e).startsWith(month)) && (!type || e.taskType === type)
    && (!claimed || claimed === "void" || (claimed === "yes") === e.hours > 0)
    && (!q || [e.attorneyDocketNumber, e.applicationNumber, e.title, e.notes, e.taskType, e.paymentReference].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => entryDate(b).localeCompare(entryDate(a)) || String(b.timestamp).localeCompare(String(a.timestamp)));
  const none = shown.filter(e => !(e.hours > 0)).length;
  $("stats").replaceChildren(el("b", {textContent: shown.length}), shown.length === 1 ? " entry" : " entries", " \u00b7 ", el("b", {textContent: sumHours(shown)}), " hours", ` \u00b7 ${none} with no hours claimed`);
  $("rows").replaceChildren(...shown.map(e => el("tr", {},
    el("td", {className: "nowrap", textContent: shortDate(entryDate(e))}),
    el("td", {className: "nowrap", textContent: e.attorneyDocketNumber}),
    el("td", {}, el("span", {className: "nowrap", textContent: e.applicationNumber}), el("small", {textContent: e.title})),
    el("td", {textContent: e.taskType}),
    el("td", {className: "num", textContent: e.hours > 0 ? e.hours : "\u2013", title: e.hours > 0 ? "" : "No hours claimed"}),
    el("td", {className: "notes", textContent: e.notes}),
    el("td", {className: "nowrap"}, el("button", {className: "link", textContent: "Edit", onclick: () => openEdit(e)}), " ",
      el("button", {className: "link", textContent: "Delete", onclick: () => remove(e)})))));
  $("empty").hidden = shown.length > 0;
  $("empty").textContent = state.entries.length ? "Nothing matches these filters." : "Nothing logged yet. Open a filing receipt in Patent Center and click the extension.";
  $("csv").disabled = !shown.length;
}
const update = entries => { state.entries = entries.map(e => cleanEntry(e) || e); filters(); render(); quarters(); };

// ---- Quarter summary ----
function quarters() {
  const now = quarterOf(localDate(new Date())), keep = $("quarter").value || now;
  const all = [...new Set([now, keep, ...state.entries.filter(e => !isVoid(e)).map(e => quarterOf(entryDate(e))), ...Object.keys(state.targets)])];
  options($("quarter"), all.sort().reverse().map(q => [q, q]), keep);
  showQuarter();
}
function showQuarter() {
  const q = $("quarter").value, s = quarterStats(state.entries, state.types, q, state.targets[q] || 0), percent = Math.round(s.hours / s.target * 100);
  $("target").value = s.target || "";
  const tile = (name, value, note) => el("div", {}, el("dt", {textContent: name}), el("dd", {textContent: value}), el("dd", {className: "hint", textContent: note}));
  const gap = Math.abs(s.ahead) + " h";
  $("tiles").replaceChildren(
    tile("Hours", s.hours + " h", s.target ? `${percent}% of ${s.target} h` : "Set a target to track progress"),
    !s.target ? tile("Pace", "\u2013", "Needs a target")
      : s.over ? tile("Against target", gap, s.ahead < 0 ? "Short of target" : s.ahead ? "Over target" : "Target met")
      : tile("Pace", gap, s.ahead < 0 ? "Behind an even weekday pace" : s.ahead ? "Ahead of an even weekday pace" : "On an even weekday pace"),
    tile("Weekly rate", s.weekly + " h", s.current ? "Average over the last 28 days" : "Average over the quarter"),
    tile("Entries", s.entries, `${s.formal} formal, ${s.substantive} substantive, ${s.unclaimed} with no hours`));
  $("progress").hidden = !s.target;
  $("fill").style.width = Math.min(100, percent) + "%"; $("mark").style.left = s.elapsed * 100 + "%"; $("mark").hidden = s.over;
  $("fillText").textContent = `${percent}% of target logged`; $("markText").textContent = s.over ? "Quarter finished" : `Line: ${Math.round(s.elapsed * 100)}% of the quarter\u2019s weekdays gone`;
}
$("quarter").onchange = showQuarter;
$("target").onchange = async () => {
  const q = $("quarter").value, hours = parseHours($("target").value || 0);
  if (hours === null) return showQuarter();
  state.targets = {...state.targets, [q]: hours}; showQuarter();
  await setTarget(q, hours); await written();
};

// ---- Excel ledger ----
async function showLedger(note = "") {
  const l = await ledgerState();
  $("ledgerText").textContent = [note, !l ? "Keep a copy of this log in Excel. Every entry is written to a workbook you choose."
    : l.pending ? `${l.name} is not up to date. ${l.error}`
    : `Excel ledger: ${l.name}, updated ${new Date(l.written).toLocaleString("en-US", {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"})}.`].filter(Boolean).join(" ");
  $("ledger").classList.toggle("warn", !!l?.pending); $("ledger").hidden = false;
  $("ledgerUpdate").hidden = !l?.pending; $("ledgerStop").hidden = !l;
  $("ledgerCreate").hidden = $("ledgerOpen").hidden = !!l && !(l.pending && l.error);
}
const ledgerAction = run => async () => {
  let note = "";
  try { note = await run() || ""; } catch (e) { if (e.name !== "AbortError") note = e.message; } // AbortError: the file picker was closed
  await showLedger(note);
};
$("ledgerCreate").onclick = ledgerAction(async () => { await createLedger(); });
$("ledgerUpdate").onclick = ledgerAction(async () => { await syncLedger({ask: true}); });
$("ledgerStop").onclick = ledgerAction(async () => { await disconnectLedger(); return "Disconnected. The workbook itself is unchanged."; });
$("ledgerOpen").onclick = ledgerAction(async () => {
  const {added, own, skipped} = await openLedger();
  return `Brought in ${added} ${added === 1 ? "entry" : "entries"}.` + (skipped ? ` ${skipped} had no usable date and could not be read.` : "") +
    (own ? "" : " That workbook is from USPTO Automator, so it was left as it is.");
});
const written = async () => { await syncLedger({ask: true}); await showLedger(); };

async function remove(entry) {
  const {deleted = []} = await chrome.storage.local.get("deleted");
  await save({deleted: [...deleted, entry.id].slice(-5000)}); // so its row in the ledger does not bring it back
  update(await changeEntries(list => list.filter(e => e.id !== entry.id)));
  $("undoBar").replaceChildren(`Deleted ${entry.taskType || "entry"}, ${entry.attorneyDocketNumber || entry.applicationNumber}. `,
    el("button", {className: "link", textContent: "Undo", onclick: async () => {
      update(await changeEntries(list => list.some(e => e.id === entry.id) ? list : [...list, entry]));
      await save({deleted}); $("undoBar").hidden = true; await written();
    }}));
  $("undoBar").hidden = false; await written();
}
function openEdit(entry) {
  editing = entry;
  const names = [...new Set([entry.taskType, ...state.types.map(t => t.name)])];
  options($("e-taskType"), names.map(n => [n, n]), entry.taskType);
  for (const f of EDITABLE) if (f !== "taskType") $("e-" + f).value = f === "date" ? entryDate(entry) : entry[f] ?? "";
  $("edit").returnValue = ""; $("edit").showModal();
}
$("edit").addEventListener("close", async () => {
  if ($("edit").returnValue !== "save") return;
  const change = Object.fromEntries(EDITABLE.map(f => [f, $("e-" + f).value])), id = editing.id;
  update(await changeEntries(list => list.map(e => e.id === id ? cleanEntry({...cleanEntry(e), ...change}) : e)));
  await written();
});
for (const id of ["search", "month", "type", "claimed"]) $(id).addEventListener("input", render);
// The byte order mark makes Excel read accents and symbols correctly.
$("csv").onclick = () => download(`filing-log-${$("month").value || localDate(new Date())}.csv`, "text/csv", "\ufeff" + toCsv(shown));
chrome.storage.onChanged.addListener((c, area) => { if (area !== "local") return;
  if (c.targets) state.targets = c.targets.newValue || {};
  if (c.types) state.types = c.types.newValue || [];
  if (c.entries) update(c.entries.newValue || []); else if (c.targets || c.types) quarters();
});
update(state.entries);
keepWatching();
if ((await ledgerState())?.pending) await syncLedger();
await showLedger();
