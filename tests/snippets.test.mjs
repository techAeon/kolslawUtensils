import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {deflateRawSync} from "node:zlib";
import * as core from "../engine/snippet-core.js";
import {idFromPath, merge, readFiles} from "../engine/snippet-index.js";
import {build} from "../scripts/snippet-library.mjs";
import {draftDocument} from "../word/docx.js";

// A minimal ZIP writer with deflate, like Word's own .docx files.
function deflatedZip(entries) {
  const parts = [], dir = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name), raw = Buffer.from(text), data = deflateRawSync(raw);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8);
    l.writeUInt32LE(data.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(l, n, data); dir.push(c, n); offset += 30 + n.length + data.length;
  }
  const central = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, central, end]));
}
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

test("Reads text from a stored .docx (as the add-in writes them)", async () => {
  const {text, title} = await core.docxSummary(draftDocument(["Dear {{Client}},", "", "Thank you & regards."]));
  assert.equal(text, "Dear {{Client}},\n\nThank you & regards.");
  assert.equal(title, "");
});

test("Reads a deflated .docx, joins split runs, skips deleted text and reads the title", async () => {
  const doc = `<w:document ${W}><w:body><w:p><w:r><w:t>Examiner {{Exam</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>iner}}</w:t></w:r>`
    + `<w:del><w:r><w:delText>old</w:delText></w:r></w:del><w:r><w:tab/><w:t xml:space="preserve"> &amp; &#8211; done</w:t></w:r></w:p><w:p/>`
    + `<w:p><w:r><w:t>Second</w:t><w:br/><w:t>line</w:t></w:r></w:p></w:body></w:document>`;
  const core_ = `<cp:coreProperties xmlns:cp="x" xmlns:dc="y"><dc:title>Interview &amp; thanks</dc:title></cp:coreProperties>`;
  const bytes = deflatedZip([["[Content_Types].xml", "<Types/>"], ["word/document.xml", doc], ["docProps/core.xml", core_]]);
  const {text, title} = await core.docxSummary(bytes);
  assert.equal(text, "Examiner {{Examiner}}\t & – done\n\nSecond\nline");
  assert.equal(title, "Interview & thanks");
});

test("Rejects files that are not .docx", async () => {
  await assert.rejects(core.docxSummary(new TextEncoder().encode("not a zip at all, just text")), /not a Word/);
  await assert.rejects(core.docxSummary(deflatedZip([["other.xml", "<x/>"]])), /no Word document/);
});

test("Finds variables once each, in order, ignoring case and the reserved ClaimStatus", () => {
  assert.deepEqual(core.variablesIn("{{Client}} v. {{ Opponent }}; {{client}} {{ClaimStatus}} {{Date}} {not} {{1bad}}"),
    ["Client", "Opponent", "Date"]);
  assert.deepEqual(core.variablesIn("No placeholders here."), []);
});

test("Starting values fill Date and Year and reuse what the user typed", () => {
  const now = new Date(2026, 11, 9);
  assert.deepEqual(core.startingValues(["Date", "Year", "Client", "Examiner"], {client: "Acme"}, now),
    {Date: "December 9, 2026", Year: "2026", Client: "Acme", Examiner: ""});
});

test("fillText replaces filled variables and keeps empty ones", () => {
  assert.equal(core.fillText("{{Client}} and {{ examiner }} and {{Other}}", {client: "Acme", Examiner: "Smith", Other: ""}),
    "Acme and Smith and {{Other}}");
});

test("Markdown snippets become safe HTML", () => {
  assert.equal(core.markdownToHtml("**Bold** and *it* <script>\nnext line\n\n- a\n- b\n\n# Head"),
    "<p><b>Bold</b> and <i>it</i> &lt;script&gt;<br>next line</p><ul><li>a</li><li>b</li></ul><h1>Head</h1>");
  assert.equal(core.markdownToHtml("++under++ ~~gone~~ 1. not a list"), "<p><u>under</u> <s>gone</s> 1. not a list</p>");
  assert.equal(core.markdownToText("**Status** of *the* claims"), "Status of the claims");
});

test("Library addresses must be HTTPS; GitHub links become raw links", () => {
  assert.equal(core.libraryUrl(" https://github.com/acme/snips/blob/main/lib/library.json "),
    "https://raw.githubusercontent.com/acme/snips/main/lib/library.json");
  assert.equal(core.libraryUrl("https://intranet.example.com/s/library.json#x"), "https://intranet.example.com/s/library.json");
  assert.throws(() => core.libraryUrl("http://intranet/library.json"), /https/);
  assert.equal(core.libraryUrl("http://localhost:5500/snippets/library.json"), "http://localhost:5500/snippets/library.json");
  assert.throws(() => core.libraryUrl("intranet/library.json"), /full address/);
  assert.throws(() => core.libraryUrl("https://user:pw@example.com/l.json"), /password/);
});

test("Parses a library: relative HTTPS files, text snippets, versions and retirement", () => {
  const url = "https://example.com/snips/library.json";
  const lib = core.parseLibrary({name: "Firm", updated: "2026-12-09T10:00Z", snippets: [
    {id: "a", title: "Closing", category: "Remarks", text: "**Thanks**", version: 3, updated: "2026-12-01", note: "Reworded"},
    {id: "b", title: "Signature", file: "Sig/Signature%20block.docx", preview: "Respectfully"},
    {id: "c", title: "Old fee text", text: "x", retired: "Fees changed in 2025.", replacedBy: "a"},
    {title: "Bad scheme", file: "http://evil.example/x.docx"},
    {title: "Not docx", file: "x.pdf"},
    {title: ""}, null
  ]}, url);
  assert.equal(lib.name, "Firm");
  assert.equal(lib.updated, "2026-12-09");
  assert.deepEqual(lib.snippets.map(s => s.key), ["a", "b", "c"]);
  const [a, b, c] = lib.snippets;
  assert.equal(a.kind, "markdown"); assert.equal(a.text, "Thanks"); assert.equal(a.version, 3); assert.equal(a.note, "Reworded");
  assert.equal(b.kind, "docx"); assert.equal(b.url, "https://example.com/snips/Sig/Signature%20block.docx"); assert.equal(b.text, "Respectfully");
  assert.equal(c.retired, true); assert.equal(c.retiredNote, "Fees changed in 2025."); assert.equal(c.replacedBy, "a");
  assert.equal(a.type, "content"); assert.deepEqual(a.tags, []);
  const typed = core.parseLibrary({snippets: [{id: "i", title: "Tighten claim 1", type: "Instruction", tags: ["103", " ", 5], text: "Rewrite..."}]}, url).snippets[0];
  assert.deepEqual([typed.type, typed.tags, core.SUPPORTED_TYPES.has(typed.type)], ["instruction", ["103"], false]);
  assert.throws(() => core.parseLibrary({items: []}, url), /snippets/);
});

test("Duplicate ids stay distinct", () => {
  const lib = core.parseLibrary({snippets: [{id: "x", title: "One", text: "1"}, {id: "x", title: "Two", text: "2"}]}, "https://e.com/l.json");
  assert.notEqual(lib.snippets[0].id, lib.snippets[1].id);
});

test("Changes are badged only after a first visit, and only when content changes", () => {
  const url = "https://e.com/l.json";
  const v1 = core.parseLibrary({snippets: [{id: "a", title: "A", text: "one"}, {id: "b", title: "B", file: "b.docx", hash: "h1"}]}, url).snippets;
  assert.equal(core.changes(v1, null).size, 0);
  const seen = core.snapshot(v1);
  assert.equal(core.changes(v1, seen).size, 0);
  const v2 = core.parseLibrary({snippets: [{id: "a", title: "A renamed", text: "one"},
    {id: "b", title: "B", file: "b.docx", hash: "h2", version: 2}, {id: "c", title: "C", text: "new"}]}, url).snippets;
  assert.deepEqual([...core.changes(v2, seen)], [[url + "#b", "updated"], [url + "#c", "new"]]);
});

test("Search matches every word across title, category and text", () => {
  const list = [{title: "Closing", category: "Remarks", text: "condition for allowance"}, {title: "Fees", category: "Fees", text: "deposit account"}];
  assert.deepEqual(core.search(list, "remarks ALLOWANCE").map(s => s.title), ["Closing"]);
  assert.equal(core.search(list, "  ").length, 2);
  assert.equal(core.search(list, "nothing").length, 0);
});

test("File and folder helpers", () => {
  assert.equal(core.titleFromFile("Team/Remarks/Closing_paragraph.docx"), "Closing paragraph");
  assert.equal(core.categoryFromPath("Team/Remarks/Closing.docx"), "Team / Remarks");
  assert.equal(core.categoryFromPath("Closing.docx"), "");
  assert.equal(core.importable("Team/~$Closing.docx"), false);
  assert.equal(core.importable("Closing.DOCX"), true);
  assert.equal(core.importable("Closing.doc"), false);
  assert.equal(core.preview("a ".repeat(200), 20).endsWith("…"), true);
});

test("Comments carry the change note, retirement and replacement", () => {
  assert.deepEqual(core.readComments("Fee amounts updated for 2025.\nRetired: use the new form\nReplaced by: Remarks/New closing.docx"),
    {note: "Fee amounts updated for 2025.", retired: "use the new form", replacedBy: "Remarks/New closing.docx", type: ""});
  assert.deepEqual(core.readComments("RETIRED:"), {note: "", retired: "No longer maintained.", replacedBy: "", type: ""});
  assert.deepEqual(core.readComments("Type: Instruction"), {note: "", retired: "", replacedBy: "", type: "instruction"});
});

test("Index builder: everything comes from the .docx files", async () => {
  assert.equal(idFromPath("Remarks/Closing – fées & more.docx"), "remarks/closing-fees-more");
  const props = (title, modified, comments, keywords = "") => `<cp:coreProperties xmlns:cp="a" xmlns:dc="b" xmlns:dcterms="c"><dc:title>${title}</dc:title><cp:keywords>${keywords}</cp:keywords>`
    + `<dc:description>${comments}</dc:description><dcterms:modified xsi:type="dcterms:W3CDTF">${modified}</dcterms:modified></cp:coreProperties>`;
  const docx = (body, p) => deflatedZip([["word/document.xml", `<w:document ${W}><w:body><w:p><w:r><w:t>${body}</w:t></w:r></w:p></w:body></w:document>`], ["docProps/core.xml", p]]);
  const v1 = await readFiles([
    {path: "Remarks/Closing.docx", bytes: docx("Closing {{Phone}}", props("Closing paragraph", "2026-11-02T10:00:00Z", "", "OA response; closing"))},
    {path: "Remarks/Old closing.docx", bytes: docx("Old", props("", "2026-01-01T00:00:00Z", "Retired: outdated wording\nReplaced by: Closing paragraph"))},
    {path: "broken.docx", bytes: new Uint8Array([1, 2, 3])}]);
  assert.equal(v1.skipped.length, 1);
  const first = merge(null, v1.read, {name: "Firm", today: "2026-12-01"});
  const [closing, old] = first.library.snippets;
  assert.deepEqual([closing.id, closing.title, closing.category, closing.updated, closing.version], ["remarks/closing", "Closing paragraph", "Remarks", "2026-11-02", 1]);
  assert.deepEqual([old.title, old.retired, old.replacedBy], ["Old closing", "outdated wording", "remarks/closing"]);
  assert.deepEqual(first.report.retired, ["remarks/old-closing"]);
  assert.deepEqual(closing.tags, ["OA response", "closing"]);
  // Edit the closing (new content, new note), delete the old one.
  const previous = {...first.library, snippets: [...first.library.snippets, {id: "hand", title: "Hand written", text: "x"}]};
  const v2 = await readFiles([{path: "Remarks/Closing.docx", bytes: docx("Closing v2 {{Phone}}", props("Closing paragraph", "2026-12-08T09:00:00Z", "Reworded for the 2026 rules."))}]);
  const second = merge(previous, v2.read, {today: "2026-12-09"});
  const c2 = second.library.snippets.find(s => s.id === "remarks/closing");
  assert.deepEqual([c2.version, c2.updated, c2.note], [2, "2026-12-08", "Reworded for the 2026 rules."]);
  assert.deepEqual(second.report.updated, ["remarks/closing"]);
  assert.ok(second.library.snippets.some(s => s.id === "hand"));
  assert.equal(second.library.snippets.find(s => s.id === "remarks/old-closing").retired, "outdated wording");
  assert.equal(second.library.name, "Firm");
  // Same files again: nothing changes.
  const third = merge(second.library, v2.read, {today: "2026-12-10"});
  assert.equal(third.changed, false);
  assert.equal(third.library.updated, "2026-12-09");
  // A file that disappears without a Retired line is retired automatically.
  const gone = merge(second.library, [], {today: "2026-12-11"});
  assert.match(gone.library.snippets.find(s => s.id === "remarks/closing").retired, /Removed from the library on 2026-12-11/);
});

test("The sample library parses and its index is current", async () => {
  const {changed} = await build(new URL("../site/snippets", import.meta.url).pathname);
  assert.equal(changed, false, "Run: node scripts/snippet-library.mjs site/snippets");
  const json = JSON.parse(readFileSync(new URL("../site/snippets/library.json", import.meta.url), "utf8"));
  const lib = core.parseLibrary(json, "https://utensils.kolslaw.com/snippets/library.json");
  assert.ok(lib.snippets.length >= 5);
  assert.ok(lib.snippets.every(s => !s.retired));
  for (const s of lib.snippets.filter(s => s.kind === "docx")) {
    const path = decodeURIComponent(new URL(s.url).pathname.replace(/^\/snippets\//, ""));
    assert.ok(readFileSync(new URL("../site/snippets/" + path, import.meta.url)).length > 0, path);
  }
});
