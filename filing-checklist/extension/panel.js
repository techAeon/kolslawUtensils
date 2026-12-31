import {detect, LEVELS, review} from "./core.js";
import {loadAll, newsText, refresh, setFirm} from "./firm.js";
import {refreshStandard, setStandard} from "./standard.js";
import {$, el} from "./store.js";

const NO_PAGE = {filing: false, visit: 0, heads: [], application: "", files: []};
const NEW_RUN = {listId: "", auto: true, why: "", ticks: {}, visit: 0, application: ""};
let {lists, firm, standard} = await loadAll(), page = NO_PAGE, run = {...NEW_RUN}, port = null, tabId = 0, turn = 0;

const key = () => "run:" + tabId;
const keep = () => chrome.storage.session.set({[key()]: run});
const list = () => lists.find(l => l.id === run.listId);

// ---- Following the tab in front ----
async function follow() {
  const mine = ++turn;
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  // The address is only visible for Patent Center, the one site this extension may read.
  const here = !!tab?.url?.startsWith("https://patentcenter.uspto.gov/");
  const saved = here ? (await chrome.storage.session.get("run:" + tab.id))["run:" + tab.id] : null;
  if (mine !== turn) return;
  port?.disconnect(); port = null; page = NO_PAGE;
  tabId = tab?.id || 0; run = {...NEW_RUN, ...saved, ticks: {...saved?.ticks}};
  offline(here ? "" : "Open Patent Center in this tab to match your uploads. You can still pick a checklist and tick it by hand.");
  if (here) {
    const p = port = chrome.tabs.connect(tabId);
    p.onMessage.addListener(snap => { if (p === port) { page = snap; onPage(); } });
    p.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (p === port) { port = null; offline("This page is not being read. Reload the Patent Center tab to match your uploads."); }
    });
  }
  draw();
}
const offline = text => { $("offline").textContent = text; $("offline").hidden = !text; };

function onPage() {
  if (run.auto) {
    const hit = detect(page, lists);
    if (hit && hit.id !== run.listId) { run.listId = hit.id; run.ticks = {}; }
    if (hit) run.why = hit.why;
  }
  if (run.listId) { run.visit ||= page.visit; run.application ||= page.application; }
  keep(); draw();
}

// ---- Drawing ----
function choose(id) {
  run = {...run, listId: id, auto: false, why: "", ticks: {}, visit: page.visit, application: page.application};
  keep(); draw();
}
function restart() { run = {...NEW_RUN}; port?.postMessage("clear"); keep(); draw(); }
function tick(id, value) { run.ticks[id] = value; keep(); draw(); }

function fileLine(f) {
  return el("li", {}, el("span", {className: "file", textContent: f.name}), f.seen ? null : el("small", {textContent: "Chosen for upload, not yet seen in Patent Center\u2019s list"}));
}
function itemRow(i) {
  const id = "i-" + i.id, box = el("input", {type: "checkbox", id, checked: i.done, onchange: () => tick(i.id, box.checked)});
  const row = el("li", {className: "item" + (i.done ? " done" : "")}, box, el("div", {}, el("label", {htmlFor: id, textContent: i.text})));
  const body = row.lastChild;
  if (i.by === "file") body.append(el("ul", {className: "files"}, ...i.found.map(fileLine)));
  if (i.pdfOnly) body.append(el("p", {className: "warn", textContent: "No DOCX found for this. A PDF brings the non-DOCX surcharge. 37 CFR 1.16(u)."}));
  if (i.or && (!i.done || i.by === "or")) {
    const other = el("input", {type: "checkbox", checked: i.by === "or", onchange: () => tick(i.id, other.checked ? "or" : undefined)});
    body.append(el("label", {className: "or"}, other, "Or: " + i.or));
  }
  if (i.note) body.append(el("p", {className: "note", textContent: i.note}));
  return row;
}
function draw() {
  const now = list();
  $("picker").hidden = !!now; $("work").hidden = !now;
  $("edit").href = "edit.html" + (now ? "#" + encodeURIComponent(now.id) : "");
  $("choices").replaceChildren(...lists.map(l => el("li", {}, el("button", {onclick: () => choose(l.id)}, l.name, l.firm ? el("small", {textContent: "Firm"}) : null))));
  const moved = now && page.application && run.application && page.application !== run.application;
  const back = now && run.visit && page.visit > run.visit;
  $("again").hidden = !moved && !back;
  $("againText").textContent = moved ? `Patent Center now shows application ${page.application}, not ${run.application}.` : "You left the filing pages and came back. Is this a different filing?";
  $("news").hidden = !firm?.news; $("newsText").textContent = newsText(firm?.news);
  $("stdNews").hidden = !standard.news; $("stdNewsText").textContent = newsText(standard.news, "Kolslaw\u2019s standard checklists") + (standard.news?.changed.length ? " Any you edited were left alone." : "");
  $("stale").hidden = !firm || !(firm.paused || firm.error);
  $("staleText").textContent = firm?.error ? `${firm.error} Using the firm\u2019s checklists as last read on ${new Date(firm.checked).toLocaleDateString()}.`
    : "Chrome needs a click before it can look for changes in the firm\u2019s checklist file.";
  $("source").replaceChildren(...(firm ? [`Firm checklists come from ${firm.name}.`] : ["Does your firm keep a checklist in Word? ", el("a", {href: "edit.html#firm", target: "_blank", textContent: "Link the file"})]));
  if (!now) return;

  const r = review(now, page.files, run.ticks), focus = document.activeElement?.id;
  $("name").textContent = now.name;
  $("about").textContent = [now.firm ? "Firm checklist." : "", now.note].filter(Boolean).join(" "); $("about").hidden = !$("about").textContent;
  $("why").textContent = run.auto && run.why ? `Picked for you from \u201c${run.why}\u201d.` : "Picked by you.";
  $("count").textContent = r.missing.length ? `${r.done} of ${r.total} must-haves` : "All must-haves are ticked";
  $("bar").max = r.total || 1; $("bar").value = r.total ? r.done : 1;
  $("items").replaceChildren(...[...LEVELS, ["also", "Also consider, not in the firm\u2019s list"]].flatMap(([level, title]) => {
    const items = r.items.filter(i => i.level === level);
    return items.length ? [el("h3", {textContent: title}), el("ul", {className: "items"}, ...items.map(itemRow))] : [];
  }));
  $("loose").hidden = !r.unmatched.length;
  $("looseFiles").replaceChildren(...r.unmatched.map(fileLine));
  if (focus) $(focus)?.focus({preventScroll: true});
}

$("change").onclick = () => { run = {...run, listId: "", auto: false}; keep(); draw(); };
$("reset").onclick = $("restart").onclick = restart;
chrome.tabs.onActivated.addListener(follow);
chrome.tabs.onUpdated.addListener((id, info) => { if (id === tabId && info.status === "complete") follow(); });
chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove("run:" + id));
chrome.storage.onChanged.addListener(async c => { if (c.lists || c.firm || c.standard) { ({lists, firm, standard} = await loadAll()); draw(); } });
$("seen").onclick = () => setFirm({news: null});
$("stdSeen").onclick = () => setStandard({news: null});
$("recheck").onclick = () => refresh(true);
// Look for changes when the panel opens, and when the user comes back to it after ten minutes or more.
const recheck = () => { if (document.visibilityState === "visible" && Date.now() - looked > 6e5) { looked = Date.now(); if (firm) refresh(); refreshStandard(); } };
let looked = 0;
document.addEventListener("visibilitychange", recheck); addEventListener("focus", recheck);
follow(); recheck();
