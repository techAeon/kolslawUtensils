// Snippet storage in the add-in's own browser storage (IndexedDB), on this
// computer only. Two stores:
//   snippets  - the user's own snippets (imported .docx, saved selections)
//   libraries - library addresses with the last index fetched and what the
//               user has already seen, so updates can be badged
// Nothing here is sent anywhere.

const DB = "kolslaw-snippets", VERSION = 1;
let opening;
function db() {
  opening ??= new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { reject(Error("Word blocked storage for add-ins, so snippets cannot be saved on this computer.")); return; }
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("snippets")) d.createObjectStore("snippets", {keyPath: "id"});
      if (!d.objectStoreNames.contains("libraries")) d.createObjectStore("libraries", {keyPath: "url"});
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(Error("Word blocked storage for add-ins, so snippets cannot be saved on this computer."));
  });
  return opening;
}
async function run(store, mode, work) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode), s = tx.objectStore(store);
    let result;
    Promise.resolve(work(s)).then(r => { result = r; });
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () => reject(tx.error?.name === "QuotaExceededError"
      ? Error("This computer's add-in storage is full. Delete some snippets and try again.")
      : Error("Word could not save snippets on this computer."));
  });
}
const all = s => new Promise((ok, fail) => { const r = s.getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

export const listSnippets = () => run("snippets", "readonly", all);
export const putSnippets = items => run("snippets", "readwrite", s => { for (const i of items) s.put(i); });
export const deleteSnippet = id => run("snippets", "readwrite", s => { s.delete(id); });

export const listLibraries = () => run("libraries", "readonly", all);
export const putLibrary = lib => run("libraries", "readwrite", s => { s.put(lib); });
export const deleteLibrary = url => run("libraries", "readwrite", s => { s.delete(url); });

/** Asks the browser to keep snippets when storage runs low. Best effort. */
export async function persist() {
  try { await navigator.storage?.persist?.(); } catch (_) { /* Not offered in this Word. */ }
}
