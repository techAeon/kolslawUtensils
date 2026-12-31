import test from "node:test";
import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import * as c from "../filing-checklist/extension/core.js";

const ext = new URL("../filing-checklist/extension/", import.meta.url);
const read = f => readFileSync(new URL(f, ext), "utf8");
const L = c.DEFAULT_LISTS, by = id => L.find(l => l.id === id);
const files = (...names) => names.map(n => Array.isArray(n) ? {name: n[0], desc: n[1], seen: true} : {name: n, desc: "", seen: true});
const pick = (names, heads = []) => c.detect({heads, files: files(...names)}, L)?.id;

test("Names and search words are read alike", () => {
  assert.equal(c.plain("ACME-0042_IDS2_NonFinal.pdf"), "acme 0042 ids 2 nonfinal");
  for (const n of ["SB08a.pdf", "sb-08a.pdf", "PTO_SB_08.pdf"]) assert.equal(c.findWord(n, "SB/08"), "sb 08", n);
  assert.equal(c.findWord("Resources considered", "rce, ids"), "");
  assert.equal(c.findWord("Non-provisional", "provisional"), "");
  assert.equal(c.findWord("anything", ""), "");
});

test("The filing is worked out from names, descriptions and headings", () => {
  assert.equal(pick(["Response to Restriction Requirement.pdf"]), "restriction");
  assert.equal(pick([["a.pdf", "Response to Election / Restriction Filed"]]), "restriction");
  assert.equal(pick([["a.pdf", "Amendment/Req. Reconsideration-After Non-Final Reject"], ["i.pdf", "Information Disclosure Statement (IDS) Form (SB08)"]]), "oa");
  assert.equal(pick([["a.pdf", "Response After Final Action"]]), "final");
  assert.equal(pick(["RCE.pdf", "OA response.pdf", "IDS.pdf"]), "rce");
  assert.equal(pick(["ACME_IDS.pdf", "Smith 2019 NPL.pdf"]), "ids");
  assert.equal(pick(["IDS.pdf"], ["Utility Nonprovisional"]), "utility");
  assert.equal(pick(["Spec.docx"], ["Utility Provisional"]), "provisional");
  assert.equal(pick(["Spec.docx"], ["Design Nonprovisional"]), "design");
  assert.equal(pick(["Spec.docx"], ["National Stage under 35 USC 371"]), "national");
  assert.equal(pick(["Description.pdf"], ["International PCT Application"]), "pct");
  assert.equal(pick(["PCT_RO_101.pdf", "Claims.pdf"]), "pct");
});

test("A plain set of application files is recognised, and a final draft is not an after-final reply", () => {
  assert.equal(pick(["Specification_FINAL.docx", "Claims FINAL.docx", "Abstract.docx"]), "utility");
  assert.equal(pick(["Spec.docx"]), undefined);
  assert.equal(pick([]), undefined);
});

test("Files tick items, and a declaration can be swapped for the surcharge", () => {
  const f = files("Spec.docx", "Claims.docx", "Abstract.docx", "ADS signed.pdf", "Smith thesis.pdf");
  let r = c.review(by("utility"), f);
  assert.deepEqual(r.missing.map(i => i.id), ["drawings", "oath", "fees"]);
  assert.deepEqual(r.unmatched.map(x => x.name), ["Smith thesis.pdf"]);
  r = c.review(by("utility"), f, {drawings: "or", oath: "or", fees: true});
  assert.deepEqual([r.missing.length, r.done, r.total], [0, 7, 7]);
  assert.equal(c.review(by("utility"), [...f, ...files("Declaration.pdf")]).items.find(i => i.id === "oath").by, "file");
});

test("The user's answer beats a match, and one file can cover several items", () => {
  const f = files(["app.docx", "Specification | Claims | Abstract"]);
  assert.equal(c.review(by("utility"), f).done, 3);
  assert.equal(c.review(by("utility"), f, {claims: false}).done, 2);
});

test("A PDF specification is flagged only where the surcharge applies", () => {
  const spec = (id, ...n) => c.review(by(id), files(...n)).items.find(i => i.id === "spec").pdfOnly;
  assert.equal(spec("utility", "Spec.pdf"), true);
  assert.equal(spec("utility", "Spec.pdf", "Spec.docx"), false);
  for (const id of ["provisional", "design"]) assert.ok(!spec(id, "Spec.pdf"));
});

test("Built-in checklists are well formed and carry no fee amounts", () => {
  assert.deepEqual(c.cleanLists(L), L);
  for (const l of L) {
    assert.ok(l.words && l.items.some(i => i.level === "must"), l.id);
    for (const i of l.items) assert.doesNotMatch(i.text + i.note + i.or, /\$|undefined/);
  }
  for (const id of ["utility", "restriction", "oa", "ids"]) assert.ok(by(id));
});

test("Export, import and merge", () => {
  assert.deepEqual(c.mergeLists(L, c.importLists(c.exportLists(L))).added, 0);
  const theirs = structuredClone(L); theirs[0].items[0].text = "Ours differs";
  const swapped = c.mergeLists(L, theirs); // never edited here, so replaced in place
  assert.deepEqual([swapped.added, swapped.updated, swapped.lists.length, swapped.lists[0].items[0].text], [0, 1, L.length, "Ours differs"]);
  const mine = structuredClone(L); mine[0].items[0].text = "My own edit";
  const {lists, added} = c.mergeLists(mine, theirs);
  assert.equal(added, 1);
  assert.equal(lists[0].items[0].text, "My own edit");
  assert.equal(lists.at(-1).name, L[0].name + " (imported)");
  assert.equal(new Set(lists.map(l => l.id)).size, lists.length);
  assert.throws(() => c.importLists("nope"), /not a checklist file/);
  assert.throws(() => c.importLists('{"lists":[]}'), /no checklists/);
  assert.equal(c.cleanLists([{name: "A", items: [{text: ""}, null, {text: "x", level: "odd"}]}])[0].items[0].level, "if");
});

test("Access stays at Patent Center and every file named exists", () => {
  const m = JSON.parse(read("manifest.json"));
  assert.deepEqual(m.permissions, ["sidePanel", "storage"]);
  assert.deepEqual(m.host_permissions, ["https://patentcenter.uspto.gov/*"]);
  assert.deepEqual(m.content_scripts[0].matches, m.host_permissions);
  assert.ok(m.description.length <= 132);
  const named = [m.background.service_worker, m.side_panel.default_path, m.options_page, ...m.content_scripts[0].js, ...Object.values(m.icons)];
  for (const p of ["panel.html", "edit.html"]) named.push(...[...read(p).matchAll(/(?:src|href)="(?!http)([^"]+)"/g)].map(x => x[1]));
  named.push(...[...read("ui.css").matchAll(/url\(([^)]+)\)/g)].map(x => x[1]));
  for (const f of named) assert.ok(existsSync(new URL(f, ext)), f);
  assert.equal(read("tokens.css"), readFileSync(new URL("../site/assets/brand/tokens.css", import.meta.url), "utf8"));
});
