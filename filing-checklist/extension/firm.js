// The firm's checklist file: where it is, and the last copy read from it. The file is only ever read.
// A picked file is remembered as a file handle (IndexedDB), so a file on a shared or synced drive can be read
// again later. An address is fetched straight from the firm's server. Nothing passes through Kolslaw.
import {combine, compareLists, print} from "./core.js";
import {readMaster} from "./master.js";
import {loadStandard} from "./standard.js";
import {loadLists} from "./store.js";

const db = (mode, work) => new Promise((done, fail) => {
  const open = indexedDB.open("firm", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("files");
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction("files", mode), req = work(tx.objectStore("files"));
    tx.oncomplete = () => { open.result.close(); done(req.result); };
    tx.onerror = () => { open.result.close(); fail(tx.error); };
  };
});
const getHandle = () => db("readonly", s => s.get("master"));

export const loadFirm = async () => (await chrome.storage.local.get("firm")).firm || null;
const saveFirm = firm => chrome.storage.local.set({firm});
// Everything the panel offers: the user's lists and the firm's, in the order they are tried.
export async function loadAll() {
  const [mine, firm, standard] = await Promise.all([loadLists(), loadFirm(), loadStandard()]);
  return {firm, standard, lists: combine(mine, firm?.lists || [], firm?.reminders !== false, standard.lists, standard.offer)};
}

async function take(firm, bytes, modified) {
  const lists = await readMaster(bytes), diff = compareLists(firm.lists || [], lists), first = !firm.lists;
  const moved = !first && (diff.added.length || diff.changed.length || diff.removed.length);
  const old = firm.news || {added: [], changed: [], removed: []}, join = k => [...new Set([...old[k], ...diff[k]])];
  return {...firm, lists, modified, checked: Date.now(), error: "", news: moved ? {added: join("added"), changed: join("changed"), removed: join("removed")} : firm.news || null};
}

// ---- Linking ----
export async function linkFile(handle) {
  const file = await handle.getFile();
  const firm = await take({name: file.name, reminders: true}, new Uint8Array(await file.arrayBuffer()), file.lastModified);
  await db("readwrite", s => s.put(handle, "master"));
  await saveFirm(firm);
  return firm;
}
export function firmUrl(text) {
  let url;
  try { url = new URL(text.trim()); } catch { throw new Error("Enter the full address of the file, starting with https://."); }
  if (url.protocol !== "https:") throw new Error("The address must start with https://.");
  if (url.username || url.password) throw new Error("Leave the user name and password out of the address.");
  const m = url.hostname === "github.com" && url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url.href;
}
// Call straight from a click: Chrome asks the user before this extension may read from that one site.
export async function linkUrl(text) {
  const url = firmUrl(text), origins = [new URL(url).origin + "/*"];
  if (!await chrome.permissions.request({origins})) throw new Error("Chrome was not allowed to read from that site, so the file was not linked.");
  const firm = await fetchFirm({url, name: decodeURIComponent(new URL(url).pathname.split("/").pop()) || new URL(url).hostname, reminders: true});
  await db("readwrite", s => s.delete("master"));
  await saveFirm(firm);
  return firm;
}
async function fetchFirm(firm) {
  let res;
  try { res = await fetch(firm.url, {cache: "no-cache", credentials: "include"}); }
  catch { throw new Error("The file could not be reached. Check the address and your connection."); }
  if (!res.ok) throw new Error(`The server did not send the file (${res.status}). You may need to sign in to it in this browser first.`);
  return take(firm, new Uint8Array(await res.arrayBuffer()), Date.parse(res.headers.get("last-modified")) || 0);
}
export async function unlink() {
  const firm = await loadFirm();
  await db("readwrite", s => s.delete("master"));
  await chrome.storage.local.remove("firm");
  if (firm?.url) await chrome.permissions.remove({origins: [new URL(firm.url).origin + "/*"]}).catch(() => {});
}

// ---- Keeping up to date ----
// Reads the file again. With ask, call it from a click, so that Chrome can ask to open the file after a restart.
// The last good copy always stays in use; "paused" means Chrome wants that click first.
let running = null;
export const refresh = (ask = false) => running ||= read(ask).finally(() => { running = null; });
async function read(ask) {
  const firm = await loadFirm();
  if (!firm) return null;
  let next;
  try {
    if (firm.url) next = await fetchFirm(firm);
    else {
      const handle = await getHandle(), mode = {mode: "read"};
      if (!handle) throw new Error("The link to the file was lost. Link it again.");
      const state = ask ? await handle.requestPermission(mode) : await handle.queryPermission(mode);
      if (state !== "granted") next = {...firm, paused: true};
      else {
        const file = await handle.getFile().catch(() => { throw new Error("The file was not found. It may have been moved, or its drive is not connected."); });
        next = file.lastModified === firm.modified && !firm.error ? {...firm, checked: Date.now(), paused: false}
          : {...await take(firm, new Uint8Array(await file.arrayBuffer()), file.lastModified), paused: false};
      }
    }
  } catch (e) { next = {...firm, error: e.message, paused: false}; }
  const now = await loadFirm(); // unlinked, linked elsewhere or changed in another window meanwhile
  if (!now || now.name !== firm.name || now.url !== firm.url) return now;
  next = {...next, reminders: now.reminders};
  await saveFirm(next);
  return next;
}
export async function setFirm(part) { const firm = await loadFirm(); if (firm) await saveFirm({...firm, ...part}); }

export function newsText(news, who = "Your firm\u2019s checklists") {
  const say = (names, verb) => names.length ? [`${verb}: ${names.join(", ")}.`] : [];
  return news ? [who + " changed.", ...say(news.changed, "Updated"), ...say(news.added, "Added"), ...say(news.removed, "Removed")].join(" ") : "";
}
export const firmChanged = (copy, firm) => { const f = firm?.lists.find(l => l.id === copy.from?.id); return !!f && print(f) !== copy.from.print; };
