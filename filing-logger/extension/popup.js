import {cleanEntry, detectType, entryDate, fillTemplate, findDuplicate, isVoid, longDate, localDate, mailtoUrl, newId, parseHours, recentReceipt, sameMatter, sumHours, toIsoDate, withReceipt} from "./core.js";
import {ledgerState, syncLedger} from "./ledger.js";
import {$, changeEntries, el, keepWatching, load, options, save} from "./store.js";
import {readReceipt} from "./receipt.js";

const NEW = "\u0000new";
const FIELDS = ["attorneyDocketNumber", "applicationNumber", "title", "confirmationNumber", "filingDate", "paymentReference", "taskType", "date", "hours", "notes"];
const NAMES = {attorneyDocketNumber: "docket", applicationNumber: "application number", title: "title", confirmationNumber: "confirmation number"};
let state, logged = null;

const show = id => { for (const s of ["start", "form", "done"]) $(s).hidden = s !== id; };
const message = (id, text) => { $(id).textContent = text; $(id).hidden = !text; };

const matter = r => r.attorneyDocketNumber || r.applicationNumber;
const lastReceipt = async () => {
  const kept = (await chrome.storage.local.get("lastReceipt")).lastReceipt, recent = recentReceipt(kept);
  if (kept && !recent) await chrome.storage.local.remove("lastReceipt");
  return recent;
};

// Says so when the Excel ledger is behind the log, with a button to catch it up.
async function ledgerMessage(note, button, whenOk = "") {
  const l = await ledgerState();
  message(note, !l ? "" : l.pending ? `${l.name} is not up to date. ${l.error}` : whenOk);
  $(note).classList.toggle("warn", !!l?.pending);
  $(button).hidden = !l?.pending;
}
$("ledgerUpdate").onclick = async () => { await syncLedger({ask: true}); await ledgerMessage("ledgerNote", "ledgerUpdate", "Excel ledger updated."); };
$("ledgerRetry").onclick = async () => { await syncLedger({ask: true}); await ledgerMessage("ledgerDone", "ledgerRetry", "Excel ledger updated."); };

async function showStart(error = "") {
  const month = localDate(new Date()).slice(0, 7), now = state.entries.filter(e => !isVoid(e) && entryDate(e).startsWith(month));
  $("stats").replaceChildren(el("b", {textContent: now.length}), " logged this month", " \u00b7 ", el("b", {textContent: sumHours(now)}), " hours");
  message("startError", error);
  const last = await lastReceipt();
  $("last").hidden = !last;
  if (last) $("last").textContent = "Use last receipt: " + matter(last);
  await ledgerMessage("ledgerNote", "ledgerUpdate");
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
  const dupe = findDuplicate(e, state.entries);
  message("duplicate", dupe ? `Already logged: ${dupe.taskType} for ${matter(dupe)} on ${longDate(entryDate(dupe))}, ${dupe.hours ? dupe.hours + " hours" : "no hours"}.` : "");
  $("saveEmail").textContent = dupe ? "Log it again and open email" : "Log it and open email";
  $("saveOnly").textContent = dupe ? "Log it again" : "Log only";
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
$("next").onclick = async () => { await chrome.storage.session.remove("unsent"); showStart(); };
// Reads the open tab. Gives {data} or {error}.
async function readTab() {
  try {
    const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
    const host = URL.canParse(tab?.url || "") ? new URL(tab.url).hostname : "";
    if (host !== "patentcenter.uspto.gov") return {error: "This tab is not Patent Center. Open the filing receipt there, or enter it by hand."};
    const [{result: data}] = await chrome.scripting.executeScript({target: {tabId: tab.id}, func: readReceipt});
    return data ? {data} : {error: "The page could not be read. Reload the Patent Center tab and try again."};
  } catch { return {error: "The page could not be read. Reload the Patent Center tab and try again."}; }
}
$("read").onclick = async () => {
  const {data: page, error} = await readTab();
  if (error) return showStart(error);
  const {data, used} = withReceipt(page, await lastReceipt());
  if (!matter(data))
    return showStart("No filing receipt was found on this page. Wait for the receipt to finish loading, or enter it by hand.");
  if (page.kind !== "payment") await save({lastReceipt: {...page, readAt: Date.now()}}); // for the payment page
  startForm(data, used);
};
$("last").onclick = async () => startForm(await lastReceipt(), false);
function startForm(data, used) {
  const missing = Object.keys(NAMES).filter(k => !data[k]).map(k => NAMES[k]);
  const draft = {...data, taskType: detectType(data.text, state.types), date: toIsoDate(data.receiptDate) || today(), hours: 0,
    missing: [used && `Filing details come from the last receipt, ${matter(data)}. Check that this payment is for it.`,
      missing.length && "Not found on the page: " + missing.join(", ") + ". Please fill in."].filter(Boolean).join(" ")};
  showForm(draft); keepDraft();
}
$("readPayment").onclick = async () => {
  const {data, error} = await readTab(), form = formEntry();
  const other = data && matter(data) && matter(form) && !sameMatter(data, form);
  message("formError", error || (other ? `This page is for ${matter(data)}, a different matter.` : data.paymentReference ? "" : "No payment reference was found on this page."));
  if (error || other || !data.paymentReference) return;
  $("paymentReference").value = data.paymentReference; refresh(); keepDraft();
};

// ---- Save and email ----
async function openMail(template, entry) {
  const mail = fillTemplate(template, entry), {url, bodyIncluded} = mailtoUrl(mail);
  message("mailNote", "");
  if (!bodyIncluded) {
    try { await navigator.clipboard.writeText(mail.body); message("mailNote", "This email is too long to hand over whole, so its text was copied. Paste it into the new message."); }
    catch { message("mailNote", "This email is too long to hand over whole. Use Copy text, then paste it into the new message."); }
  }
  await chrome.storage.session.remove("unsent");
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
    const template = chosen("template");
    if (withEmail && template) { state.templateId = template.id; await save({templateId: template.id}); }
    await dropDraft();
    await chrome.storage.local.remove("lastReceipt");
    // Chrome may ask for permission to write the ledger, which can close this popup before the
    // email opens. Then it is offered again next time.
    if (withEmail && template) await chrome.storage.session.set({unsent: {entry, template: template.id}});
    showDone(entry, $("template").value);
    await syncLedger({ask: true});
    await ledgerMessage("ledgerDone", "ledgerRetry", "Excel ledger updated.");
    if (withEmail && template) await openMail(template, entry);
  } catch (err) {
    message("formError", "It could not be saved: " + err.message);
  } finally { $("saveEmail").disabled = $("saveOnly").disabled = false; }
}
function showDone(entry, templateId) {
  logged = entry;
  $("doneText").textContent = `${entry.taskType}, ${entry.attorneyDocketNumber || entry.applicationNumber}. ` + (entry.hours ? `${entry.hours} hours.` : "No hours claimed.");
  options($("again"), state.templates.map(t => [t.id, t.name]), templateId);
  message("mailNote", ""); message("ledgerDone", ""); $("ledgerRetry").hidden = true;
  show("done");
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
keepWatching();
const {draft, unsent} = await chrome.storage.session.get(["draft", "unsent"]);
if (draft) showForm(draft);
else if (unsent) {
  showDone(unsent.entry, unsent.template);
  message("mailNote", "This was logged, but its email was not opened. Press Open email.");
  ledgerMessage("ledgerDone", "ledgerRetry");
} else showStart();
