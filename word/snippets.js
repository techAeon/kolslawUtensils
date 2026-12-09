// Snippet Inserter pane. Lists the user's own snippets and those of each library,
// inserts them with formatting and fills {{Variables}}. Word calls go through
// word-runtime.js (window.KolslawWord); parsing lives in engine/snippet-core.js.
import * as core from "../engine/snippet-core.js?v=240";
import * as store from "./snippet-store.js?v=240";
import {installFeedback} from "./feedback.js?v=240";

const word = window.KolslawWord, el = id => document.getElementById(id);
const SAMPLE = new URL("/snippets/library.json", location.href).href;
const FLAG_DAYS = 30;
let own = [], libraries = [], busy = false;
const remembered = {}; // Variable values typed in this pane session. Never stored.

function status(text, error = false) { el("status").className = error ? "error" : ""; el("status").textContent = text; }
function make(tag, className = "", text = "") { const n = document.createElement(tag); if (className) n.className = className; if (text) n.textContent = text; return n; }
const todayIso = () => new Date().toISOString().slice(0, 10);
function toBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(binary);
}
async function act(work) {
  if (busy) return;
  busy = true; document.body.classList.add("busy"); status("");
  try { await work(); }
  catch (e) { status(e.message || "Word could not complete this operation.", true); }
  finally { busy = false; document.body.classList.remove("busy"); }
}

// ---------- libraries ----------

async function fetchJson(url) {
  let res = await fetch(url, {cache: "no-cache", credentials: "omit"});
  // An intranet server that wants the user's Windows sign-in answers 401 first.
  if (res.status === 401 || res.status === 403) res = await fetch(url, {cache: "no-cache", credentials: "include"});
  if (!res.ok) throw Error("The library answered " + res.status + ".");
  try { return await res.json(); } catch (_) { throw Error("The library address does not return JSON."); }
}
async function fetchBytes(url) {
  let res = await fetch(url, {cache: "no-cache", credentials: "omit"});
  if (res.status === 401 || res.status === 403) res = await fetch(url, {cache: "no-cache", credentials: "include"});
  if (!res.ok) throw Error("The library could not send this snippet (" + res.status + ").");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > core.MAX_BYTES) throw Error("This snippet is over 4 MB, which Word cannot insert.");
  return bytes;
}
const reachError = e => e instanceof TypeError
  ? "Could not reach the library. Check the address, your network, and that the server allows the add-in to read it (see How to publish a library)."
  : e.message;

// Fetch one library, badge what changed since the user last looked, and keep a copy for offline use.
async function check(lib) {
  try {
    const json = await fetchJson(lib.url);
    const parsed = core.parseLibrary(json, lib.url);
    const flags = {...(lib.flags || {})};
    for (const [id, type] of core.changes(parsed.snippets, lib.seen || null)) {
      const key = parsed.snippets.find(s => s.id === id).key;
      flags[key] = {type, since: todayIso()};
    }
    const cutoff = new Date(Date.now() - FLAG_DAYS * 864e5).toISOString().slice(0, 10);
    for (const [k, f] of Object.entries(flags)) if (f.since < cutoff || !parsed.snippets.some(s => s.key === k)) delete flags[k];
    Object.assign(lib, {name: parsed.name, json, seen: core.snapshot(parsed.snippets), flags, checked: new Date().toISOString(), error: ""});
  } catch (e) {
    lib.error = reachError(e);
  }
  await store.putLibrary(lib);
  return lib;
}
function libSnippets(lib) {
  if (!lib.json) return [];
  try {
    return core.parseLibrary(lib.json, lib.url).snippets.filter(s => core.SUPPORTED_TYPES.has(s.type)).map(s => ({...s, flag: lib.flags?.[s.key]?.type || "", libraryName: lib.name}));
  } catch (_) { return []; }
}

// ---------- listing ----------

function allSnippets() {
  return [...own.map(s => ({...s, libraryName: "My snippets"})), ...libraries.flatMap(libSnippets)];
}
function render() {
  const filter = el("source").value, query = el("query").value;
  const pool = allSnippets().filter(s => !filter || s.source === filter);
  const found = core.search(pool, query).sort((a, b) =>
    (Number(!!a.retired) - Number(!!b.retired)) || a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
  const list = el("list");
  list.replaceChildren();
  el("empty").hidden = allSnippets().length > 0;
  el("count").textContent = pool.length ? found.length + " of " + pool.length : "";
  let group = null;
  for (const s of found) {
    const heading = s.retired ? "Retired" : s.category || "General";
    if (heading !== group) { group = heading; list.append(make("h2", "group", heading)); }
    list.append(card(s));
  }
  if (pool.length && !found.length) list.append(make("p", "muted", "No snippets match your search."));
  // Source filter and category suggestions.
  const sel = el("source"), keep = sel.value;
  sel.replaceChildren(new Option("All sources", ""), new Option("My snippets", "local"),
    ...libraries.map(l => new Option(l.name || l.url, l.url)));
  sel.value = [...sel.options].some(o => o.value === keep) ? keep : "";
  el("categories").replaceChildren(...[...new Set(own.map(s => s.category).filter(Boolean))].map(c => new Option(c)));
}
function card(s) {
  const box = make("div", "snippet" + (s.retired ? " retired" : ""));
  const top = make("div", "snippet-top");
  top.append(make("strong", "", s.title));
  if (s.retired) top.append(make("span", "badge cancelled", "Retired"));
  else if (s.flag === "updated") top.append(make("span", "badge amended", "Updated"));
  else if (s.flag === "new") top.append(make("span", "badge new", "New"));
  box.append(top);
  const meta = [s.libraryName, s.updated ? "updated " + s.updated : "", s.version > 1 ? "v" + s.version : ""].filter(Boolean).join(" · ");
  box.append(make("small", "muted", meta));
  if (s.retired) {
    const replacement = s.replacedBy && allSnippets().find(o => o.source === s.source && o.key === s.replacedBy);
    box.append(make("p", "note", (s.retiredNote || "No longer maintained.") + (replacement ? " Use “" + replacement.title + "” instead." : "")));
  } else if (s.flag === "updated" && s.note) box.append(make("p", "note", "What changed: " + s.note));
  const text = core.preview(s.text || s.description);
  if (text) box.append(make("p", "snippet-text", text));
  const actions = make("div", "actions");
  const insert = make("button", s.retired ? "" : "primary", s.retired ? "Insert anyway" : "Insert");
  insert.onclick = () => act(() => begin(s, box));
  actions.append(insert);
  if (s.source === "local") {
    const del = make("button", "", "Delete");
    del.onclick = () => act(async () => {
      if (del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "Confirm delete"; return; }
      await store.deleteSnippet(s.id); own = await store.listSnippets(); render(); status("Deleted “" + s.title + "”.");
    });
    actions.append(del);
  }
  box.append(actions);
  return box;
}

// ---------- inserting ----------

// Turn a snippet into something Word can insert, and find its variables in the full text.
async function prepare(s) {
  if (s.kind === "markdown") return {content: {kind: "markdown", markdown: s.markdown}, text: s.markdown};
  if (s.kind === "ooxml") return {content: {kind: "ooxml", ooxml: s.ooxml}, text: s.text};
  if (s.source === "local") return {content: {kind: "docx", base64: s.base64}, text: s.text};
  const bytes = await fetchBytes(s.url).catch(e => { throw Error(reachError(e)); });
  let text = s.text;
  try { text = (await core.docxSummary(bytes)).text; } catch (_) { /* Insert anyway; Word reads the file itself. */ }
  return {content: {kind: "docx", base64: toBase64(bytes)}, text};
}
async function begin(s, box) {
  box.querySelector(".vars")?.remove();
  status("Preparing “" + s.title + "”…");
  const ready = await prepare(s);
  const names = core.variablesIn(ready.text);
  if (!names.length) return finish(s, ready, {});
  status("");
  const values = core.startingValues(names, remembered);
  const form = make("form", "vars");
  form.append(make("h2", "", "Fill in"));
  for (const name of names) {
    const id = "v-" + Math.random().toString(36).slice(2);
    const label = make("label", "", name); label.htmlFor = id;
    const input = make("input"); input.id = id; input.name = name; input.value = values[name]; input.autocomplete = "off";
    form.append(label, input);
  }
  const row = make("div", "grid");
  const go = make("button", "primary", "Insert"); go.type = "submit";
  const cancel = make("button", "", "Cancel"); cancel.type = "button";
  cancel.onclick = () => form.remove();
  row.append(go, cancel); form.append(row);
  form.append(make("small", "muted", "Leave a field empty to keep the {{placeholder}} in the text."));
  form.onsubmit = e => {
    e.preventDefault();
    const filled = Object.fromEntries(names.map(n => [n, form.elements[n].value.trim()]));
    for (const [n, v] of Object.entries(filled)) if (v) remembered[n.toLowerCase()] = v;
    act(async () => { await finish(s, ready, filled); form.remove(); });
  };
  box.append(form);
  form.querySelector("input").focus();
}
async function finish(s, {content}, values) {
  const payload = content.kind === "markdown"
    ? {kind: "html", html: core.markdownToHtml(content.markdown)}
    : content;
  const filled = await word.insertSnippet(payload, values);
  const left = Object.values(values).filter(v => !v).length;
  status("Inserted “" + s.title + "”." + (filled ? " Filled " + filled + (filled === 1 ? " placeholder." : " placeholders.") : "")
    + (left ? " " + left + (left === 1 ? " field was" : " fields were") + " left as a placeholder." : ""));
  // Inserting a flagged snippet counts as having seen the change.
  const lib = libraries.find(l => l.url === s.source);
  if (lib?.flags?.[s.key]) { delete lib.flags[s.key]; await store.putLibrary(lib); render(); }
}

// ---------- adding ----------

async function importFiles(files) {
  const picked = [...files].filter(f => core.importable(f.webkitRelativePath || f.name));
  if (!picked.length) throw Error("No .docx files were found. Word templates (.dotx) and older .doc files must be saved as .docx first.");
  const items = [], skipped = [];
  for (const f of picked) {
    if (f.size > core.MAX_BYTES) { skipped.push(f.name + " (over 4 MB)"); continue; }
    const bytes = new Uint8Array(await f.arrayBuffer());
    let summary;
    try { summary = await core.docxSummary(bytes); } catch (e) { skipped.push(f.name + " (" + e.message + ")"); continue; }
    const path = f.webkitRelativePath || f.name;
    items.push({id: "local:" + path.toLowerCase(), source: "local", kind: "docx", base64: toBase64(bytes),
      title: summary.title || core.titleFromFile(path), category: core.categoryFromPath(path), text: summary.text,
      updated: todayIso(), path});
  }
  if (items.length) await store.putSnippets(items);
  own = await store.listSnippets(); render();
  status("Imported " + items.length + (items.length === 1 ? " snippet." : " snippets.") + (skipped.length ? " Skipped: " + skipped.join("; ") + "." : ""), !items.length);
}
async function saveSelection() {
  const title = el("saveTitle").value.trim();
  if (!title) { el("saveTitle").focus(); throw Error("Give the snippet a title."); }
  const {ooxml, text} = await word.selectionSnippet();
  const category = el("saveCategory").value.trim();
  await store.putSnippets([{id: "local:sel:" + Date.now(), source: "local", kind: "ooxml", ooxml, title, category, text, updated: todayIso()}]);
  own = await store.listSnippets(); render();
  el("saveTitle").value = "";
  status("Saved “" + title + "”." + (core.variablesIn(text).length ? " Its {{variables}} will be asked for on insert." : ""));
}
async function addLibrary(input) {
  const url = core.libraryUrl(input);
  if (libraries.some(l => l.url === url)) throw Error("That library is already added.");
  status("Checking the library…");
  const lib = await check({url, added: new Date().toISOString()});
  if (lib.error) { await store.deleteLibrary(url); throw Error(lib.error); }
  libraries.push(lib); renderLibraries(); render();
  el("libUrl").value = "";
  status("Added “" + lib.name + "” with " + libSnippets(lib).length + " snippets.");
}
function renderLibraries() {
  const box = el("libraries"); box.replaceChildren();
  for (const lib of libraries) {
    const row = make("div", "library");
    row.append(make("strong", "", lib.name || lib.url), make("small", "muted", lib.url));
    const when = lib.checked ? "Checked " + new Date(lib.checked).toLocaleString() : "Not checked yet";
    row.append(make("small", lib.error ? "error-text" : "muted", lib.error ? lib.error + (lib.json ? " Showing the copy from " + new Date(lib.checked).toLocaleDateString() + "." : "") : when));
    const remove = make("button", "link", "Remove");
    remove.onclick = () => act(async () => {
      await store.deleteLibrary(lib.url); libraries = libraries.filter(l => l !== lib); renderLibraries(); render();
      status("Removed the library.");
    });
    row.append(remove); box.append(row);
  }
  el("addSample").hidden = libraries.some(l => l.url === SAMPLE);
}
async function refresh() {
  if (!libraries.length) return;
  status("Checking libraries…");
  await Promise.all(libraries.map(check));
  renderLibraries(); render();
  const updated = libraries.reduce((n, l) => n + Object.keys(l.flags || {}).length, 0);
  const failed = libraries.filter(l => l.error);
  status(failed.length ? failed.map(l => (l.name || l.url) + ": " + l.error).join(" ")
    : updated ? updated + (updated === 1 ? " snippet is" : " snippets are") + " new or updated." : "Libraries are up to date.", failed.length > 0);
}

// ---------- start ----------

Office.onReady(async info => {
  installFeedback({tool: "Snippet Inserter", version: "2.4"});
  if (info.host !== Office.HostType.Word) { status("Open Snippets from the Word ribbon."); return; }
  try {
    [own, libraries] = await Promise.all([store.listSnippets(), store.listLibraries()]);
    store.persist();
  } catch (e) { status(e.message, true); return; }
  status("");
  renderLibraries(); render();
  if (!own.length && !libraries.length) el("addBox").open = true;
  el("query").oninput = render;
  el("source").onchange = render;
  el("refresh").onclick = () => act(refresh);
  el("importFiles").onclick = () => el("fileInput").click();
  el("importFolder").onclick = () => el("folderInput").click();
  if (!("webkitdirectory" in el("folderInput"))) el("importFolder").hidden = true;
  for (const input of [el("fileInput"), el("folderInput")])
    input.onchange = () => act(async () => { await importFiles(input.files); input.value = ""; });
  el("saveSelection").onclick = () => act(saveSelection);
  el("addLibrary").onclick = () => act(() => addLibrary(el("libUrl").value));
  el("libUrl").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); el("addLibrary").click(); } };
  el("addSample").onclick = () => act(() => addLibrary(SAMPLE));
  act(refresh);
});
