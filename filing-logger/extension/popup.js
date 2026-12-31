import {cleanEntry, detectType, entryDate, fillTemplate, isVoid, localDate, mailtoUrl, newId, parseHours, sumHours, toIsoDate} from "./core.js";
import {$, changeEntries, el, load, options, save} from "./store.js";
import {readReceipt} from "./receipt.js";

const NEW = "\u0000new";
const FIELDS = ["attorneyDocketNumber", "applicationNumber", "title", "confirmationNumber", "filingDate", "taskType", "date", "hours", "notes"];
const NAMES = {attorneyDocketNumber: "docket", applicationNumber: "application number", title: "title", confirmationNumber: "confirmation number"};
let state, logged = null;

const show = id => { for (const s of ["start", "form", "done"]) $(s).hidden = s !== id; };
const message = (id, text) => { $(id).textContent = text; $(id).hidden = !text; };

function showStart(error = "") {
  const month = localDate(new Date()).slice(0, 7), now = state.entries.filter(e => !isVoid(e) && entryDate(e).startsWith(month));
  $("stats").replaceChildren(el("b", {textContent: now.length}), " logged this month", " \u00b7 ", el("b", {textContent: sumHours(now)}), " hours");
  message("startError", error);
  show("start");
}

// ---- Form ----
function fillTypes(value) {
  options($("taskType"), [["", "Choose\u2026"], ...state.types.map(t => [t.name, t.name]), [NEW, "+ Add a new work type\u2026"]], value);
  $("newTypeRow").hidden = true;
}
function showForm(data) {
  fillTypes(state.types.some(t => t.name === data.taskType) ? data.taskType : "");
  for (const f of FIELDS) if (f !== "taskType") $(f).value = data[f] ?? "";
  options($("template"), state.templates.map(t => [t.id, t.name]), "");
  const id = data.template || state.templateId;
  $("template").value = state.templates.some(t => t.id === id) ? id : state.templates[0]?.id ?? "";
  message("formError", "");
  message("missing", data.missing || "");
  refresh(); show("form");
}
const formEntry = () => ({...Object.fromEntries(FIELDS.map(f => [f, $(f).value.trim()])),
  taskType: $("taskType").value === NEW ? "" : $("taskType").value, hours: parseHours($("hours").value) ?? 0});
const chosen = id => state.templates.find(t => t.id === $(id).value);

function refresh() {
  const e = formEntry(), t = chosen("template");
  $("hoursHint").textContent = e.hours ? `${e.hours} hours will be logged.` : "0 hours: reported and logged, no hours claimed.";
  const mail = t && fillTemplate(t, e);
  $("previewBox").hidden = !mail; $("saveEmail").hidden = !mail;
  if (mail) { $("previewSubject").textContent = mail.subject; $("previewBody").textContent = mail.body; }
}
// Clicking away closes the popup, so the draft waits in memory until the browser closes.
const keepDraft = () => chrome.storage.session.set({draft: {...formEntry(), hours: $("hours").value, template: $("template").value, missing: $("missing").textContent}});
const dropDraft = () => chrome.storage.session.remove("draft");

$("form").addEventListener("input", () => { refresh(); keepDraft(); });
$("taskType").addEventListener("change", () => {
  const adding = $("taskType").value === NEW;
  $("newTypeRow").hidden = !adding;
  if (adding) { $("newType").value = ""; $("newType").focus(); }
});
async function addType() {
  const name = $("newType").value.trim();
  if (!name) return $("newType").focus();
  const have = state.types.find(t => t.name.toLowerCase() === name.toLowerCase());
  if (!have) { state.types = [{name, keywords: []}, ...state.types]; await save({types: state.types}); }
  fillTypes(have ? have.name : name);
  message("formError", ""); refresh(); keepDraft(); $("taskType").focus();
}
$("addType").onclick = addType;
$("newType").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); addType(); } };
const step = by => { $("hours").value = Math.max(0, Math.round(((parseHours($("hours").value) ?? 0) + by) * 100) / 100); refresh(); keepDraft(); };
$("less").onclick = () => step(-0.5);
$("more").onclick = () => step(0.5);

// ---- Start ----
const today = () => localDate(new Date());
$("manual").onclick = () => showForm({date: today(), hours: 0});
$("cancel").onclick = async () => { await dropDraft(); showStart(); };
$("next").onclick = () => showStart();
$("read").onclick = async () => {
  let data;
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    const host = URL.canParse(tab?.url || "") ? new URL(tab.url).hostname : "";
    if (host !== "patentcenter.uspto.gov") return showStart("This tab is not Patent Center. Open the filing receipt there, or enter it by hand.");
    [{result: data}] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: readReceipt});
  } catch { return showStart("The page could not be read. Reload the Patent Center tab and try again."); }
  if (!data || !(data.applicationNumber || data.attorneyDocketNumber))
    return showStart("No filing receipt was found on this page. Wait for the receipt to finish loading, or enter it by hand.");
  const missing = Object.keys(NAMES).filter(k => !data[k]).map(k => NAMES[k]);
  const draft = {...data, taskType: detectType(data.text, state.types), date: toIsoDate(data.receiptDate) || today(), hours: 0,
    missing: missing.length ? "Not found on the page: " + missing.join(", ") + ". Please fill in." : ""};
  showForm(draft); keepDraft();
};

// ---- Save and email ----
async function openMail(template, entry) {
  const mail = fillTemplate(template, entry), {url, bodyIncluded} = mailtoUrl(mail);
  message("mailNote", "");
  if (!bodyIncluded) {
    try { await navigator.clipboard.writeText(mail.body); message("mailNote", "This email is too long to hand over whole, so its text was copied. Paste it into the new message."); }
    catch { message("mailNote", "This email is too long to hand over whole. Use Copy text, then paste it into the new message."); }
  }
  el("a", {href: url}).click();
}
async function submit(withEmail) {
  const hours = parseHours($("hours").value), e = formEntry();
  if (!e.taskType) { message("formError", $("newTypeRow").hidden ? "Choose a work type." : "Press Add to save the new work type first."); return; }
  if (hours === null) { message("formError", "Hours must be a number, 0 or more."); return $("hours").focus(); }
  if (!e.attorneyDocketNumber && !e.applicationNumber) { message("formError", "Enter a docket or an application number."); return; }
  $("saveEmail").disabled = $("saveOnly").disabled = true;
  try {
    const entry = cleanEntry({...e, hours, id: newId(), timestamp: new Date().toISOString()});
    state.entries = await changeEntries(list => [...list, entry]);
    logged = entry;
    const template = chosen("template");
    if (withEmail && template) { state.templateId = template.id; await save({templateId: template.id}); }
    await dropDraft();
    $("doneText").textContent = `${entry.taskType}, ${entry.attorneyDocketNumber || entry.applicationNumber}. ` + (entry.hours ? `${entry.hours} hours.` : "No hours claimed.");
    options($("again"), state.templates.map(t => [t.id, t.name]), $("template").value);
    message("mailNote", "");
    show("done");
    if (withEmail && template) await openMail(template, entry);
  } catch (err) {
    message("formError", "It could not be saved: " + err.message);
  } finally { $("saveEmail").disabled = $("saveOnly").disabled = false; }
}
$("form").onsubmit = ev => { ev.preventDefault(); submit(!$("saveEmail").hidden); };
$("saveOnly").onclick = () => submit(false);
$("openAgain").onclick = () => chosen("again") && openMail(chosen("again"), logged);
$("copyAgain").onclick = async () => {
  if (!chosen("again")) return;
  const mail = fillTemplate(chosen("again"), logged);
  await navigator.clipboard.writeText(mail.subject + "\n\n" + mail.body);
  message("mailNote", "Copied.");
};

state = await load();
const {draft} = await chrome.storage.session.get("draft");
if (draft) showForm(draft); else showStart();
