// Everything lives in chrome.storage.local, in this browser only.
import {cleanEntry, cleanTargets, cleanTypes, migrateSettings} from "./core.js";

export async function load() {
  const got = await chrome.storage.local.get(["entries", "types", "templates", "templateId", "targets", "quarterlyTargets"]);
  const entries = (got.entries || []).map(e => cleanEntry(e) || e); // entries left by USPTO Automator
  const targets = got.targets || cleanTargets(got.quarterlyTargets); // v0.4 kept them under the other name
  if (got.types && got.templates) return {templateId: "", ...got, targets, types: cleanTypes(got.types), entries};
  // First run. USPTO Automator kept its email settings in sync storage; they are copied, not removed.
  const old = await chrome.storage.sync.get(["emailTo", "emailCc", "emailSubjectTemplate", "emailBodyTemplate"]).catch(() => ({}));
  const first = migrateSettings(old, entries);
  await chrome.storage.local.set(first);
  return {...first, entries, targets};
}
export const save = part => chrome.storage.local.set(part);

// One change to the log at a time, across the popup and any open pages.
export const locked = fn => navigator.locks.request("filing-log", fn);

// Reads the log again just before changing it, so another open window's entries are not lost.
export const changeEntries = fn => locked(async () => {
  const {entries = [], ledger} = await chrome.storage.local.get(["entries", "ledger"]);
  const next = fn(entries);
  await chrome.storage.local.set({entries: next, ...(ledger && {ledger: {...ledger, pending: true}})});
  return next;
});

// The hours to reach in a quarter. 0 is kept, so an old file does not bring a removed target back.
export const setTarget = (quarter, hours) => locked(async () => {
  const {targets} = await load(), {ledger} = await chrome.storage.local.get("ledger");
  await chrome.storage.local.set({targets: {...targets, [quarter]: hours}, ...(ledger && {ledger: {...ledger, pending: true}})});
});

// ---- Remembering receipts: off unless the user turns it on in Settings ----
const SITE = {origins: ["https://patentcenter.uspto.gov/*"]}, SCRIPT = "receipts";
export async function setWatching(on) {
  if (on && !await chrome.permissions.request(SITE)) return false;
  await chrome.storage.local.set({watching: on});
  if (!on) {
    await chrome.storage.local.remove("lastReceipt");
    await chrome.scripting.unregisterContentScripts({ids: [SCRIPT]}).catch(() => {});
    await chrome.permissions.remove(SITE).catch(() => {});
  } else await keepWatching();
  return on;
}
// Chrome forgets the script when the extension is updated, so every page puts it back.
export async function keepWatching() {
  const {watching} = await chrome.storage.local.get("watching");
  if (!watching || !await chrome.permissions.contains(SITE)) return false;
  if (!(await chrome.scripting.getRegisteredContentScripts({ids: [SCRIPT]})).length)
    await chrome.scripting.registerContentScripts([{id: SCRIPT, js: ["watch.js"], matches: SITE.origins, runAt: "document_idle"}]).catch(() => {});
  return true;
}

export function feedbackLink(kind) {
  const q = new URLSearchParams({kind, tool: "Filing Receipt Logger", version: chrome.runtime.getManifest().version, host: "Chrome", platform: navigator.platform});
  return "https://utensils.kolslaw.com/feedback/?" + q;
}

export const $ = id => document.getElementById(id);
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
export const options = (select, list, value) => {
  select.replaceChildren(...list.map(([v, t]) => el("option", {value: v, textContent: t})));
  select.value = value;
};
export function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], {type}));
  el("a", {href: url, download: name}).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
for (const a of document.querySelectorAll("a[data-feedback]")) a.href = feedbackLink(a.dataset.feedback);
