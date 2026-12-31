import test from "node:test";
import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import * as c from "../filing-checklist/extension/core.js";
import {readMaster, writeMaster} from "../filing-checklist/extension/master.js";
import {zip} from "../scripts/zip.mjs";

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
  assert.deepEqual(m.optional_host_permissions, ["https://*/*"]); // asked for one site at a time, when a firm file is linked by address
  assert.ok(m.description.length <= 132);
  const named = [m.background.service_worker, m.side_panel.default_path, m.options_page, ...m.content_scripts[0].js, ...Object.values(m.icons)];
  for (const p of ["panel.html", "edit.html"]) named.push(...[...read(p).matchAll(/(?:src|href)="(?!http)([^"]+)"/g)].map(x => x[1]));
  named.push(...[...read("ui.css").matchAll(/url\(([^)]+)\)/g)].map(x => x[1]));
  for (const f of named) assert.ok(existsSync(new URL(f, ext)), f);
  assert.equal(read("tokens.css"), readFileSync(new URL("../site/assets/brand/tokens.css", import.meta.url), "utf8"));
});

test("Standard checklists: unedited ones follow, edited and deleted ones are left alone, new ones arrive", () => {
  const next = structuredClone(L); next[0].items[0].text = "New rule"; next[1].name = "Renamed"; next.push({id: "appeal", kind: "", name: "Appeal", words: "", note: "", items: next[0].items});
  const start = c.followStandard(undefined, undefined, L);
  assert.deepEqual(c.cleanLists(start.lists), start.lists);
  const saved = structuredClone(start.lists); saved[1].items[0].text = "Mine"; saved.splice(2, 1);
  const got = c.followStandard(saved, start.known, next), at = id => got.lists.find(l => l.id === id);
  assert.equal(at(L[0].id).items[0].text, "New rule");
  assert.equal(at(L[1].id).items[0].text, "Mine");
  assert.ok(c.standardChanged(at(L[1].id), next) && !c.standardChanged(at(L[0].id), next) && !c.standardChanged(saved[1], L));
  assert.equal(at(L[2].id), undefined);
  assert.ok(at("appeal") && !c.followStandard(got.lists.filter(l => l.id !== "appeal"), got.known, next).lists.some(l => l.id === "appeal"));
  // Lists saved before fingerprints were kept.
  const old = structuredClone(L); old[1].items[0].text = "Mine";
  assert.deepEqual(c.followStandard(old, undefined, next).lists.slice(0, 2).map(l => l.items[0].text), ["New rule", "Mine"]);
  // Not offered: only what the user edited is left.
  assert.deepEqual(c.combine(saved, [], true, L, false).map(l => l.id), [L[1].id]);
});

test("What the site publishes is what the extension reads", () => {
  const got = c.readStandard(c.publishLists());
  assert.deepEqual([got.lists, got.updated], [L, c.UPDATED]);
  assert.throws(() => c.readStandard(c.exportLists(L)), /could not be read/);
});

// ---- The firm's Word file ----
// [level, text] = numbered outline entry; ["h1", text] = heading; ["p", text] = plain paragraph.
const doc = lines => new Uint8Array(zip([{name: "word/styles.xml", data: Buffer.from('<w:styles><w:style w:type="paragraph" w:styleId="H1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="H2"><w:name w:val="heading 2"/></w:style></w:styles>')},
  {name: "word/document.xml", data: Buffer.from("<w:document><w:body>" + lines.map(([k, t]) => `<w:p w:rsidR="1"><w:pPr>${k === "h1" ? '<w:pStyle w:val="H1"/>' : k === "h2" ? '<w:pStyle w:val="H2"/>' : k === "p" ? "" : `<w:numPr><w:ilvl w:val="${k}"/><w:numId w:val="1"/></w:numPr>`}</w:pPr>${t.startsWith("<") ? t : `<w:r><w:t>${t}</w:t></w:r>`}</w:p>`).join("") + "</w:body></w:document>")}]));
const firmOutline = [[0, "Filings"], [1, "Utility application"], [2, "MPEP 600"], [2, "ADS"], [2, "Spec, claims, abstract"], [2, "IDS (if necessary)"], [2, "NO FEES by check"], [2, "Declaration"],
  [2, "Client number"], [3, "111 &#x2013; Acme"], [3, "222 &amp; others"], [0, "Office Actions"], [1, "Non-Final"], [2, "Partner sign-off"], [1, "Final"], [2, "Partner sign-off"], [0, "Assignments"], [1, "Names checked"]];

test("An outlined Word document becomes checklists", async () => {
  const got = await readMaster(doc(firmOutline));
  assert.deepEqual(got.map(l => [l.kind, l.name]), [["utility", "Utility application"], ["oa", "Office Actions: Non-Final"], ["final", "Office Actions: Final"], ["", "Assignments"]]);
  const u = got[0], item = t => u.items.find(i => i.text === t);
  assert.deepEqual(u.items.map(i => i.text), ["ADS", "Spec", "Claims", "Abstract", "IDS (if necessary)", "NO FEES by check", "Declaration", "Client number"]);
  assert.equal(u.note, "See MPEP 600.");
  assert.deepEqual([item("ADS").level, item("IDS (if necessary)").level], ["must", "if"]);
  assert.equal(item("Client number").note, "111 \u2013 Acme; 222 & others");
  assert.match(item("Declaration").or, /surcharge/);
  assert.equal(item("NO FEES by check").words, "");
  assert.equal(got[3].words, "");
});

test("Headings, labels, plain lines and tracked deletions are read", async () => {
  const [a, b] = await readMaster(doc([["p", "Intro"], ["h1", "Responses"], ["h2", "Restriction"], [0, "Pick when: groups letter"], [0, "Must have"], [1, "Reply"], [2, "Files named: our reply"], [2, "Or: Sent by fax"], [2, "Note: Two copies"],
    [0, "If it applies"], [1, "Traverse"], ["h1", "Closing"], ["p", '<w:r><w:t>File </w:t></w:r><w:del><w:r><w:delText>old</w:delText></w:r></w:del><w:ins><w:r><w:t>closed</w:t></w:r></w:ins>'], ["p", "\u2610 Client told"]]));
  assert.deepEqual([a.name, a.kind, a.words, a.items.length], ["Responses: Restriction", "restriction", "groups letter", 2]);
  assert.deepEqual([a.items[0].words, a.items[0].or, a.items[0].note, a.items[1].level], ["our reply", "Sent by fax", "Two copies", "if"]);
  assert.deepEqual(b.items.map(i => i.text), ["File closed", "Client told"]);
});

test("The Word file to start from reads back the same", async () => {
  const order = l => [...l.items.filter(i => i.level === "must"), ...l.items.filter(i => i.level !== "must")].map(i => [i.level, i.text, c.splitWords(i.words), i.or, i.note, !!i.docx]);
  const back = await readMaster(writeMaster(L));
  assert.deepEqual(back.map(l => [l.kind, l.name, c.splitWords(l.words), order(l)]), L.map(l => [l.id, l.name, c.splitWords(l.words), order(l)]));
});

test("Files that are not checklists are refused with a reason", async () => {
  const bytes = s => new TextEncoder().encode(s);
  await assert.rejects(readMaster(bytes("<!DOCTYPE html>")), /web page/);
  await assert.rejects(readMaster(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), /older \.doc/);
  await assert.rejects(readMaster(doc([["p", "Just a letter"]])), /No checklists were found/);
  assert.equal((await readMaster(bytes(c.exportLists(L)))).length, L.length);
});

test("Firm checklists stand in for unedited built-in ones only, and add what the firm left out as reminders", async () => {
  const firm = await readMaster(doc(firmOutline)), names = (mine, f = firm, r = true) => c.combine(mine, f, r).map(l => l.name);
  let all = c.combine(L, firm);
  assert.equal(all.length, L.length + 1); // three replaced, one extra
  assert.ok(!all.some(l => l.id === "utility"));
  const also = all.find(l => l.name === "Utility application").items.filter(i => i.level === "also").map(i => i.id);
  assert.ok(also.includes("also-email") && also.includes("also-defer") && !also.includes("also-oath") && !also.includes("also-spec"));
  assert.equal(c.review(all.find(l => l.name === "Utility application"), []).total, 7);
  assert.ok(!c.combine(L, firm, false).some(l => l.items.some(i => i.level === "also")));
  assert.equal(c.detect({heads: [], files: files("Spec.docx", "Claims.docx", "Abstract.docx")}, all).id, "firm:utility-application");
  // An edited built-in list stays, after the firm's.
  const mine = structuredClone(L); mine.find(l => l.id === "utility").items[0].text = "Mine";
  const both = names(mine); assert.ok(both.indexOf("Utility application") < both.indexOf("New nonprovisional application") && both.includes("New nonprovisional application"));
  // The user's copy of a firm list is used in its place.
  const copy = {...structuredClone(firm[0]), id: "x", name: "My copy", from: {id: firm[0].id, print: c.print(firm[0])}};
  const mixed = names([copy, ...L]); assert.ok(mixed.includes("My copy") && !mixed.includes("Utility application") && !mixed.includes("New nonprovisional application"));
  assert.deepEqual(c.cleanLists([copy])[0].from, copy.from);
  assert.deepEqual(names(L, []), L.map(l => l.name));
});

test("Changes in the firm's file are named", async () => {
  const a = await readMaster(doc(firmOutline)), b = await readMaster(doc([...firmOutline.slice(0, -2), [2, "Docketing told"], [0, "Interviews"], [1, "Agenda"]]));
  assert.deepEqual(c.compareLists(a, b), {added: ["Interviews"], changed: ["Office Actions: Final"], removed: ["Assignments"]});
  const stored = a.map(l => ({...l, items: l.items.map(i => Object.fromEntries(Object.entries(i).sort()))})); // as chrome.storage gives it back
  assert.deepEqual(c.compareLists(stored, a), {added: [], changed: [], removed: []});
  assert.deepEqual(c.compareLists(a, a), {added: [], changed: [], removed: []});
});

test("Pasted lines become items", () => {
  assert.deepEqual(c.itemsFromText("\u2022 Brief\n\n2. Appendix\nOptional: Hearing request\nFee (if needed)\n[ ] Signed").map(i => [i.level, i.text]),
    [["must", "Brief"], ["must", "Appendix"], ["if", "Hearing request"], ["if", "Fee (if needed)"], ["must", "Signed"]]);
});
