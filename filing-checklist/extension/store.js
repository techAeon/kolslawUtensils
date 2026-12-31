// Checklists live in chrome.storage.local, in this browser only. Ticks last until the browser closes.
import {cleanLists, DEFAULT_LISTS} from "./core.js";
export async function loadLists() {
  const {lists} = await chrome.storage.local.get("lists");
  return lists ? cleanLists(lists) : structuredClone(DEFAULT_LISTS);
}
export const saveLists = lists => chrome.storage.local.set({lists});
export const $ = id => document.getElementById(id);
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}
for (const a of document.querySelectorAll("a[data-feedback]")) a.href = "https://utensils.kolslaw.com/feedback/?" + new URLSearchParams({
  kind: a.dataset.feedback, tool: "Filing Checklist", version: chrome.runtime.getManifest().version, host: "Chrome", platform: navigator.platform});
