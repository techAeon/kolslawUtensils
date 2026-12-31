// Everything lives in chrome.storage.local, in this browser only.
import {cleanEntry, migrateSettings} from "./core.js";

export async function load() {
  const got = await chrome.storage.local.get(["entries", "types", "templates", "templateId"]);
  const entries = (got.entries || []).map(e => cleanEntry(e) || e); // entries left by USPTO Automator
  if (got.types && got.templates) return {templateId: "", ...got, entries};
  // First run. USPTO Automator kept its email settings in sync storage; they are copied, not removed.
  const old = await chrome.storage.sync.get(["emailTo", "emailCc", "emailSubjectTemplate", "emailBodyTemplate"]).catch(() => ({}));
  const first = migrateSettings(old, entries);
  await chrome.storage.local.set(first);
  return {...first, entries};
}
export const save = part => chrome.storage.local.set(part);

// Reads the log again just before changing it, so another open window's entries are not lost.
export async function changeEntries(fn) {
  const {entries = []} = await chrome.storage.local.get("entries");
  const next = fn(entries);
  await chrome.storage.local.set({entries: next});
  return next;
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
