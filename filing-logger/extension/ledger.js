// The Excel ledger: a workbook the user picks, rewritten after every change to the log.
// Chrome's file handle lives in IndexedDB; its state (name, last write, pending) in storage as "ledger".
import {ledgerSheets, mergeBackup, readLedger} from "./core.js";
import {load, locked} from "./store.js";
import {openWorkbook, writeWorkbook} from "./xlsx.js";

const TYPES = [{description: "Excel workbook", accept: {"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"]}}];
function handles(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("filing-logger", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("handles");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("handles", mode), request = run(tx.objectStore("handles"));
      tx.oncomplete = () => { open.result.close(); resolve(request.result); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
export const ledgerState = async () => (await chrome.storage.local.get("ledger")).ledger || null;
const setState = async patch => chrome.storage.local.set({ledger: {...await ledgerState(), ...patch}});

// Reads the entries of this tool's ledger or of v0.4's, with the old details kept on a second sheet.
export async function readWorkbook(file) {
  return readLedger(await openWorkbook(await file.arrayBuffer()), (await load()).types);
}

// Whether the workbook can be reached: "none", "ok", "ask" (Chrome wants a click first) or "error" (the reason is in the state).
export async function checkLedger() {
  const l = await ledgerState();
  if (!l) return "none";
  const handle = await handles("readonly", s => s.get("ledger"));
  if (handle && await handle.queryPermission({mode: "readwrite"}) !== "granted") return "ask";
  let changed = l.pending || !handle;
  if (!changed) try { changed = (await handle.getFile()).lastModified !== l.modified; } catch { changed = true; }
  return !changed || await syncLedger() === "ok" ? "ok" : "error";
}

// Chrome never tells an extension where a file is, and Excel only opens web addresses from a link. So a
// OneDrive or SharePoint address, if the user gives one, opens the workbook; otherwise a file window opens in its folder.
export const setLedgerLink = link => locked(() => setState({link}));
export function excelLink(link) {
  let url;
  try { url = new URL(link); } catch { return ""; }
  if (url.protocol !== "https:") return "";
  return /\.xlsx$/i.test(url.pathname) ? "ms-excel:ofe|u|" + url.origin + url.pathname : url.href;
}
export async function showInFolder() {
  await showOpenFilePicker({types: TYPES, startIn: await handles("readonly", s => s.get("ledger"))});
}

// Writes the log to the workbook. Returns "none", "ok" or "pending"; the reason is in the state.
export async function syncLedger({ask = false} = {}) {
  if (!await ledgerState()) return "none";
  const handle = await handles("readonly", s => s.get("ledger"));
  const fail = async error => { await setState({pending: true, error}); return "pending"; };
  if (!handle) return fail("Chrome no longer has the file. Choose it again.");
  const mode = {mode: "readwrite"};
  let allowed = await handle.queryPermission(mode);
  if (allowed !== "granted" && ask) allowed = await handle.requestPermission(mode).catch(() => "denied");
  if (allowed !== "granted") return fail("Chrome needs your permission to write to it.");
  return locked(async () => {
    try {
      let state = await load();
      const {modified} = await ledgerState(), file = await handle.getFile();
      if (modified && file.lastModified !== modified) {
        // Changed outside the log: bring in rows added there before writing over it.
        const found = await readWorkbook(file), {deleted = []} = await chrome.storage.local.get("deleted");
        found.entries = found.entries.filter(e => !deleted.includes(e.id));
        state = mergeBackup(state, found).state;
        await chrome.storage.local.set({entries: state.entries, types: state.types, targets: state.targets});
      }
      const out = await handle.createWritable();
      await out.write(await writeWorkbook(ledgerSheets(state.entries, state.types, state.targets)));
      await out.close();
      await setState({pending: false, error: "", written: Date.now(), modified: (await handle.getFile()).lastModified});
      return "ok";
    } catch (e) {
      return fail(e.name === "NotFoundError" ? "The file was moved or deleted. Choose it again, or create a new one."
        : e.name === "NoModificationAllowedError" || e.name === "InvalidStateError" ? "It may be open in Excel. Close it there, then update."
        : "It could not be written. If it is open in Excel, close it there, then update. (" + e.message + ")");
    }
  });
}

async function connect(handle, modified) {
  await handles("readwrite", s => s.put(handle, "ledger"));
  await chrome.storage.local.set({ledger: {name: handle.name, modified, pending: true, error: ""}});
  return syncLedger({ask: true});
}
export async function createLedger() {
  return connect(await showSaveFilePicker({suggestedName: "Filing Log.xlsx", types: TYPES}), 0);
}
// Imports the workbook. Only this tool's own ledger is then written to: v0.4's also holds
// targets and history that rewriting would erase, so it stays as it is.
export async function openLedger() {
  const [handle] = await showOpenFilePicker({types: TYPES}), file = await handle.getFile(), found = await readWorkbook(file);
  const added = await locked(async () => {
    const {added, state} = mergeBackup(await load(), found);
    await chrome.storage.local.set({entries: state.entries, types: state.types, targets: state.targets});
    return added;
  });
  if (found.own) await connect(handle, file.lastModified); else await syncLedger();
  return {added, own: found.own, skipped: found.skipped};
}
export async function disconnectLedger() {
  await handles("readwrite", s => s.delete("ledger"));
  await chrome.storage.local.remove("ledger");
}
