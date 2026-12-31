// Checklists live in chrome.storage.local, in this browser only. Ticks last until the browser closes.
import {cleanLists, followStandard} from "./core.js";
import {loadStandard} from "./standard.js";
export async function loadLists() {
  const [{lists, known}, standard] = await Promise.all([chrome.storage.local.get(["lists", "known"]), loadStandard()]);
  return followStandard(lists && cleanLists(lists), known, standard.lists).lists;
}
export async function saveLists(lists) {
  const [{known}, standard] = await Promise.all([chrome.storage.local.get("known"), loadStandard()]);
  await chrome.storage.local.set({lists, known: followStandard(lists, known, standard.lists).known});
}
export const $ = id => document.getElementById(id);
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}
for (const a of document.querySelectorAll("a[data-feedback]")) a.href = "https://utensils.kolslaw.com/feedback/?" + new URLSearchParams({
  kind: a.dataset.feedback, tool: "Filing Checklist", version: chrome.runtime.getManifest().version, host: "Chrome", platform: navigator.platform});
