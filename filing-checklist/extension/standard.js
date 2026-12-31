// Kolslaw's standard checklists. The extension carries a copy; people who choose to can follow the published one,
// so a rule change reaches them without a new version. Only the file is requested: nothing about the user is sent.
import {compareLists, DEFAULT_LISTS, readStandard, UPDATED} from "./core.js";
export const STANDARD_URL = "https://utensils.kolslaw.com/filing-checklist/standard.json";
const DAY = 864e5;

// {follow, offer, lists, updated, checked, error, news}. The newer of the published and the built-in copy is used.
export async function loadStandard() {
  const {standard = {}} = await chrome.storage.local.get("standard");
  const published = standard.follow && standard.lists && standard.updated > UPDATED;
  return {follow: false, offer: true, news: null, error: "", ...standard, lists: published ? standard.lists : DEFAULT_LISTS, updated: published ? standard.updated : UPDATED};
}
export async function setStandard(part) {
  const {standard = {}} = await chrome.storage.local.get("standard");
  await chrome.storage.local.set({standard: {...standard, ...part}});
}
export async function refreshStandard(now = false) {
  const before = await loadStandard();
  if (!before.follow || !now && Date.now() - (before.checked || 0) < DAY) return before;
  try {
    const res = await fetch(STANDARD_URL, {cache: "no-cache", credentials: "omit"});
    if (!res.ok) throw new Error();
    const got = readStandard(await res.text()), diff = compareLists(before.lists, got.updated > before.updated ? got.lists : before.lists);
    await setStandard({...got, checked: Date.now(), error: "", news: diff.added.length || diff.changed.length || diff.removed.length ? diff : before.news});
  } catch { await setStandard({checked: Date.now(), error: "The standard checklists could not be fetched from utensils.kolslaw.com. The copy you have is still in use."}); }
  return loadStandard();
}
