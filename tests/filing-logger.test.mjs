import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync, existsSync} from "node:fs";
import * as c from "../filing-logger/extension/core.js";
import {filesIn, zip} from "../scripts/zip.mjs";
import {inflateRawSync} from "node:zlib";
import {DOMParser} from "@xmldom/xmldom";
import {openWorkbook, writeWorkbook} from "../filing-logger/extension/xlsx.js";

const ext = new URL("../filing-logger/extension/", import.meta.url);
const read = f => readFileSync(new URL(f, ext), "utf8");
const entry = {id: "a", timestamp: "2026-12-30T19:00:00.000Z", date: "2026-12-30", applicationNumber: "18/123,456",
  attorneyDocketNumber: "ACME-1", title: "Cabbage shredder", confirmationNumber: "1234", filingDate: "03/14/2025", taskType: "IDS", hours: 0, notes: ""};
const tpl = id => c.DEFAULT_TEMPLATES.find(t => t.id === id);

test("Work type matching uses whole words", () => {
  const d = s => c.detectType(s, c.DEFAULT_TYPES);
  assert.equal(d("Resources | Principal inventor | Considers"), "");
  assert.equal(d("Request for Continued Examination (RCE) | Amendment | Information Disclosure Statement"), "RCE");
  assert.equal(d("Response After Non-Final Reject"), "Response to Non-Final OA");
  assert.equal(d("Response After Final Action"), "Response to Final OA");
  assert.equal(d("Continuation-in-part"), "CIP");
  assert.equal(d("Continuation"), "Continuation");
  assert.equal(d("Provisional Cover Sheet (SB16)"), "New Provisional Filing");
  assert.equal(d("Non-provisional application"), "New Utility Filing");
  assert.equal(d("Information Disclosure Statement (IDS) Form (SB08)"), "IDS");
  assert.equal(d(undefined), "");
});

test("A type the user adds on top wins, and odd characters in a phrase are literal", () => {
  const types = [{name: "Mine", keywords: ["fee (c++)"]}, ...c.DEFAULT_TYPES];
  assert.equal(c.detectType("Issue fee (C++)", types), "Mine");
  assert.equal(c.detectType("Issue fee", types), "Issue Fee Payment");
});

test("No work type or template suggests hours", () => {
  for (const t of c.DEFAULT_TYPES) assert.deepEqual(Object.keys(t), ["name", "code", "kind", "keywords"]);
  assert.match(read("popup.html"), /id="hours"[^>]*value="0"/);
});

test("Lines with nothing to say are left out, including hours at 0", () => {
  const none = c.fillTemplate(tpl("hours"), entry);
  assert.doesNotMatch(none.body, /Hours|Notes/);
  const some = c.fillTemplate(tpl("hours"), {...entry, hours: 1.5, notes: "Two refs"});
  assert.match(some.body, /Hours: 1\.5\nNotes: Two refs$/);
  assert.equal(some.subject, "Hours: ACME-1 - IDS (1.5h)");
  for (const t of c.DEFAULT_TEMPLATES) assert.doesNotMatch(JSON.stringify(c.fillTemplate(t, entry)), /undefined|\{\w+\}/);
});

test("Client and letter templates never mention hours", () => {
  for (const id of ["client", "letter"]) assert.doesNotMatch(JSON.stringify(c.fillTemplate(tpl(id), {...entry, hours: 7.25})), /7\.25/);
});

test("Braces in the data are not treated as placeholders; unknown ones stay visible", () => {
  assert.equal(c.fillTemplate({subject: "{title} {nope}", body: ""}, {...entry, title: "{notes} $& set"}).subject, "{notes} $& set {nope}");
});

test("mailto links encode the text and stay under the Windows limit", () => {
  const m = c.mailtoUrl({to: "a@x.com; b@x.com", cc: "", subject: "R&D 50%", body: "One\nTwo"});
  assert.equal(m.url, "mailto:a@x.com;%20b@x.com?subject=R%26D%2050%25&body=One%0D%0ATwo");
  const long = c.mailtoUrl({to: "", cc: "c@x.com", subject: "S", body: "x".repeat(3000)});
  assert.deepEqual(long, {url: "mailto:?cc=c@x.com&subject=S", bodyIncluded: false});
});

test("Dates and hours", () => {
  assert.equal(c.toIsoDate("12/30/2026 02:15:33 PM ET"), "2026-12-30");
  assert.equal(c.toIsoDate("Dec 30, 2026"), "2026-12-30");
  assert.equal(c.toIsoDate("September 5, 2026"), "2026-09-05");
  assert.equal(c.toIsoDate("2026-02-31"), "");
  assert.equal(c.toIsoDate("Not Found"), "");
  assert.deepEqual(["", "0", "1.25", ".1", "-1", "two"].map(c.parseHours), [0, 0, 1.25, 0.1, null, null]);
  assert.equal(c.sumHours([{hours: 0.1}, {hours: 0.2}, {}]), 0.3);
});

test("CSV quotes text and disarms formulas", () => {
  const row = c.toCsv([{...entry, title: 'A "b", c', notes: "=HYPERLINK(1)", hours: 2}]).split("\r\n")[1];
  assert.match(row, /"A ""b"", c",IDS,2,'=HYPERLINK\(1\)/);
});

test("A v0.3 export imports once, keeping hours and unknown work types", () => {
  const old = JSON.stringify([{id: "m1", timestamp: "2026-05-01T15:00:00.000Z", applicationNumber: "17/1", attorneyDocketNumber: "Not Found",
    title: "T", taskType: "Reissue", complexity: "substantive", hours: 3, notes: ""}, {bad: true}, null]);
  const b = c.readBackup(old), now = {entries: [entry], types: c.DEFAULT_TYPES, templates: c.DEFAULT_TEMPLATES};
  assert.equal(b.skipped, 2);
  const one = c.mergeBackup(now, b);
  assert.equal(one.added, 1);
  assert.equal(one.state.entries[1].hours, 3);
  assert.equal(one.state.entries[1].attorneyDocketNumber, "");
  assert.ok(one.state.types.some(t => t.name === "Reissue"));
  assert.equal(c.mergeBackup(one.state, b).added, 0);
  assert.throws(() => c.readBackup("{}"), /no filing log/);
  assert.throws(() => c.readBackup("nope"), /not a JSON/);
});

const now = () => ({entries: [entry], types: c.DEFAULT_TYPES, templates: c.DEFAULT_TEMPLATES});
const parse = x => new DOMParser().parseFromString(x, "application/xml");
const ledger = async name => c.readLedger(await openWorkbook(readFileSync(new URL(`fixtures/${name}.xlsx`, import.meta.url)), parse));

test("A v0.4 backup keeps actual hours, old details and voided status", () => {
  const old = {id: "entry-x", timestamp: "2026-08-12T15:00:00.000Z", updatedAt: "2026-08-12T15:00:00.000Z", taskType: "IDS", applicationNumber: "18/1",
    status: "active", actualHours: 2, hours: 2, creditValue: 5, paymentReference: "PAY-1", complexity: "formality"};
  const b = c.readBackup(JSON.stringify({schemaVersion: 4, entries: [old, {...old, id: "entry-y", status: "void", voidedAt: "2026-08-13T15:00:00.000Z"}], quarterlyTargets: [], auditEvents: []}));
  assert.deepEqual([b.entries[0].hours, b.entries[0].creditValue, b.entries[0].paymentReference, b.entries[0].status], [2, 5, "PAY-1", undefined]);
  assert.deepEqual(b.entries.map(c.isVoid), [false, true]);
  // Imported by a version that ignored voiding: importing again corrects it and keeps later edits.
  const {status, voidedAt, creditValue, ...early} = b.entries[1];
  const again = c.mergeBackup({...now(), entries: [{...early, notes: "Mine", hours: 1}]}, b);
  assert.equal(again.added, 1);
  assert.ok(c.isVoid(again.state.entries[0]));
  assert.deepEqual([again.state.entries[0].notes, again.state.entries[0].hours], ["Mine", 1]);
  // Nothing is lost through this tool's own backup.
  assert.deepEqual(c.readBackup(JSON.stringify(c.makeBackup({...now(), entries: b.entries}))).entries, b.entries);
});

test("The v0.4 Excel ledger imports every row", async () => {
  const b = await ledger("automator-v04-ledger");
  assert.deepEqual([b.entries.length, b.skipped], [3, 0]);
  assert.deepEqual(b.entries.map(e => [e.id, e.hours, c.isVoid(e)]), [["entry-a", 3.25, false], ["entry-b", 0.5, true], ["entry-c", 1, false]]);
  assert.deepEqual(b.targets, {"2026 Q3": 100});
  const a = b.entries[0];
  assert.deepEqual([a.title, a.confirmationNumber, a.notes, a.applicationNumber, a.filingDate, a.creditValue, a.paymentReference],
    ["Shredder & <Slaw> \u201cPro\u201d", "0123", "Two lines\nof notes", "18/123,456", "08/12/2026", 5, "PAY-77"]);
  const m = c.mergeBackup(now(), b);
  assert.equal(m.added, 3);
  assert.ok(m.state.types.some(t => t.name === "Reissue"));
  await assert.rejects(c.readLedger({names: ["2024 Q1", "Key"], read: async () => []}), /not a filing log/);
  await assert.rejects(openWorkbook(Buffer.from("not a zip, just some text here"), parse), /not an Excel workbook/);
});

test("A ledger edited by hand still imports, once", async () => {
  const b = await ledger("automator-v04-ledger-edited");
  assert.deepEqual([b.entries.length, b.skipped], [4, 1]); // the row with no date is reported, not guessed
  assert.equal(c.entryDate(b.entries[0]), "2026-08-12");
  assert.equal(b.entries[0].filingDate, "2026-08-12");
  assert.deepEqual([b.entries[3].attorneyDocketNumber, b.entries[3].hours, c.entryDate(b.entries[3])], ["ACME-0050-US", 0.75, "2026-11-05"]);
  const once = c.mergeBackup(now(), b).state;
  assert.equal(c.mergeBackup(once, await ledger("automator-v04-ledger-edited")).added, 0);
});

const types = c.cleanTypes([{name: "IDS", code: "Disc", kind: "S"}, {name: "Letter", kind: "F"}, {name: "Response to Non-Final OA"}]);
const written = async (list, extra = x => x) => openWorkbook(Buffer.from(await (await writeWorkbook(extra(c.ledgerSheets(list, types, {"2026 Q3": 100})))).arrayBuffer()), parse);
test("The Excel ledger is a case list by quarter and reads back the same", async () => {
  const odd = {...entry, id: "odd", title: '=1+1 & <b> "q" _x0041_ \u2019', notes: "a\nb", hours: 0.25, paymentReference: "E2026AB1234567"};
  const list = [...(await ledger("automator-v04-ledger")).entries, c.cleanEntry(entry), c.cleanEntry(odd)], book = await written(list);
  assert.deepEqual(book.names.filter(n => /^2026 Q[34]$/.test(n)), ["2026 Q4", "2026 Q3"]);
  assert.deepEqual(book.names.slice(-5), ["Totals", "Key", "Voided", "USPTO Automator data", "About"]);
  const q4 = await book.read("2026 Q4");
  assert.deepEqual(Object.keys(q4[0]).slice(0, 5), ["Case/Docket", "Date Filed", "Formal/Substantive", "Type of Work", "Hours"]);
  assert.deepEqual(Object.values(q4[1]).slice(0, 5), ["ACME-1", 46386, "S", "Disc", 0]);
  assert.ok(!Object.keys(q4[0]).some(k => /bonus/i.test(k)));
  assert.deepEqual((await book.read("Totals")).find(r => r.Quarter === "2026 Q3"), {Quarter: "2026 Q3", Entries: 1, Hours: 3.25, Formal: 0, Substantive: 1, "Target Hours": 100});
  const back = await c.readLedger(book, types), plain = l => Object.fromEntries(l.map(e => [e.id, {...e, date: c.entryDate(e)}]));
  assert.ok(back.own);
  assert.deepEqual(back.targets, {"2026 Q3": 100});
  assert.deepEqual(plain(back.entries), plain(list));
  assert.equal(c.mergeBackup({...now(), entries: list}, back).added, 0);
  assert.ok(!c.ledgerSheets([entry], types).some(s => /Voided|Automator/.test(s.name)));
});

test("The quarter summary counts hours against the target and the weekdays gone", () => {
  const e = (id, date, hours, more) => ({...entry, id, date, hours, ...more});
  const list = [e("a", "2026-07-01", 10), e("b", "2026-08-14", 20, {taskType: "Issue Fee Payment"}), e("c", "2026-08-14", 0), e("d", "2026-08-14", 50, {status: "void"}), e("f", "2026-06-30", 5)];
  const s = c.quarterStats(list, c.DEFAULT_TYPES, "2026 Q3", 66, "2026-08-14");
  // Q3 2026 has 66 weekdays, 33 of them by August 14.
  assert.deepEqual(s, {entries: 3, hours: 30, formal: 1, substantive: 2, unclaimed: 1, target: 66, elapsed: 0.5, current: true, over: false, ahead: -3, weekly: 5});
  const past = c.quarterStats(list, c.DEFAULT_TYPES, "2026 Q2", 4, "2026-08-14");
  assert.deepEqual([past.over, past.ahead, past.elapsed, past.weekly], [true, 1, 1, 0.4]);
  assert.equal(c.quarterStats(list, [], "2026 Q4", 0, "2026-08-14").ahead, null);
  assert.deepEqual(c.cleanTargets([{quarter: "2026-Q3", targetHours: 200, targetCredit: 9}, {quarter: "bad", targetHours: 1}, {quarter: "2026-Q4", targetHours: 0}]), {"2026 Q3": 200});
  // A target removed here stays removed when an old file is imported.
  const merged = c.mergeBackup({entries: [], types: [], templates: [], targets: {"2026 Q3": 0}}, {entries: [], types: [], templates: [], targets: {"2026 Q3": 200, "2026 Q2": 150}});
  assert.deepEqual(merged.state.targets, {"2026 Q3": 0, "2026 Q2": 150});
});

test("A row typed into a quarter needs only a date, and may use the short work type", async () => {
  const book = await written([entry], sheets => { sheets.find(s => s.name === "2026 Q4").rows.push(["ACME-7", {date: 46371}, "", "disc", 1.5], ["NO-DATE"]); return sheets; });
  const b = await c.readLedger(book, types), typed = b.entries.find(e => e.attorneyDocketNumber === "ACME-7");
  assert.deepEqual([b.entries.length, b.skipped, typed.date, typed.taskType, typed.hours], [2, 1, "2026-12-15", "IDS", 1.5]);
});

test("Imported work types fill blanks and never replace what is set", () => {
  const b = c.readBackup(JSON.stringify({entries: [], types: [{name: "ids", code: "D", kind: "F"}, {name: "Quayle Response", code: "Q", kind: "S"}]}));
  const t = c.mergeBackup(now(), b).state.types;
  assert.deepEqual([t.find(x => x.name === "IDS").code, t.find(x => x.name === "IDS").kind], ["D", "S"]);
  assert.equal(t.find(x => x.code === "Q").kind, "S");
  assert.equal(c.cleanTypes([{name: "RCE", keywords: []}])[0].kind, "S"); // saved before kinds existed
});

test("Duplicates: same matter, same work, within a week", () => {
  const near = {...entry, id: "n", date: "2026-12-24", attorneyDocketNumber: "Other"};
  const find = e => c.findDuplicate({...entry, ...e}, [near])?.id;
  assert.equal(find({applicationNumber: "18/123456"}), "n");
  assert.equal(find({date: "2027-01-01"}), undefined);
  assert.equal(find({taskType: "RCE"}), undefined);
  assert.equal(find({applicationNumber: "18/999,999", attorneyDocketNumber: "Other"}), undefined);
  assert.equal(find({applicationNumber: "", attorneyDocketNumber: "other"}), "n");
  assert.equal(c.findDuplicate(entry, [{...near, status: "void"}]), undefined);
});

test("A payment page takes its gaps from the last receipt, but never from another matter", () => {
  const receipt = {kind: "receipt", applicationNumber: "18/123,456", attorneyDocketNumber: "ACME-1", title: "T", text: "IDS", receiptDate: "12/30/2026", readAt: 1000};
  const page = {kind: "payment", applicationNumber: "", attorneyDocketNumber: "", title: "", text: "Paid", paymentReference: "E1"};
  const {data, used} = c.withReceipt(page, receipt);
  assert.deepEqual([used, data.attorneyDocketNumber, data.paymentReference, data.text], [true, "ACME-1", "E1", "IDS"]);
  assert.equal(c.withReceipt({...page, applicationNumber: "17/000,001"}, receipt).used, false);
  assert.equal(c.withReceipt({...page, kind: "receipt"}, receipt).used, false);
  assert.equal(c.recentReceipt(receipt, 1000 + 13 * 36e5), null);
  assert.equal(c.recentReceipt(undefined), null);
});

test("Payment page date styles and dashes from v0.4 are tidied", () => {
  const e = c.cleanEntry({timestamp: "2026-08-12T15:00:00.000Z", filingDate: "2026-08-12T00:00:00", title: "-"});
  assert.deepEqual([e.filingDate, e.title], ["08/12/2026", ""]);
});

test("Templates saved in v0.4 still fill in, without bonus credit", () => {
  const t = {subject: "{docket} ({actualHours}h)", body: "Actual Hours: {actualHours}\nBonus Credit: {creditValue}\nPayment Reference: {paymentReference}\nTask: {taskType}"};
  assert.deepEqual(c.fillTemplate(t, {...entry, hours: 2, creditValue: 5}).body, "Actual Hours: 2\nTask: IDS");
  assert.equal(c.fillTemplate(t, entry).body, "Task: IDS");
});

test("A backup round trip adds nothing, and an edited template arrives beside the current one", () => {
  const now = {entries: [entry], types: c.DEFAULT_TYPES, templates: c.DEFAULT_TEMPLATES, targets: {"2026 Q4": 150}};
  const back = c.readBackup(JSON.stringify(c.makeBackup(now)));
  assert.deepEqual(c.mergeBackup(now, back).state, now);
  back.templates[0].body = "Edited";
  const {templates} = c.mergeBackup(now, back).state;
  assert.equal(templates.length, 5);
  assert.equal(templates[4].name, "Filing report to client (imported)");
  assert.notEqual(templates[4].id, "client");
});

test("v0.3 email settings become a template", () => {
  const custom = c.migrateSettings({emailTo: "office@x.com", emailBodyTemplate: "Hi {appNumber} {complexity}"}, [{taskType: "Reissue"}]);
  assert.equal(custom.templateId, "v03");
  assert.equal(custom.templates[0].to, "office@x.com");
  assert.equal(c.fillTemplate(custom.templates[0], entry).body, "Hi 18/123,456");
  assert.ok(custom.types.some(t => t.name === "Reissue"));
  assert.equal(c.migrateSettings().templates.length, 4);
});

test("The extension asks for no site access up front and every file it names exists", () => {
  const m = JSON.parse(read("manifest.json"));
  assert.deepEqual(m.permissions, ["activeTab", "scripting", "storage"]);
  assert.deepEqual(m.optional_host_permissions, ["https://patentcenter.uspto.gov/*"]);
  for (const k of ["host_permissions", "content_scripts", "background", "key"]) assert.equal(m[k], undefined);
  assert.ok(m.description.length <= 132);
  const files = [m.action.default_popup, m.options_page, ...Object.values(m.icons), ...Object.values(m.action.default_icon)];
  for (const page of ["popup", "log", "settings"]) files.push(...[...read(page + ".html").matchAll(/(?:src|href)="(?!http)([^"]+)"/g)].map(x => x[1]));
  files.push(...[...read("ui.css").matchAll(/url\(([^)]+)\)/g)].map(x => x[1]));
  for (const f of files) assert.ok(existsSync(new URL(f, ext)), f);
  assert.equal(read("tokens.css"), readFileSync(new URL("../site/assets/brand/tokens.css", import.meta.url), "utf8"));
});

test("The zip writer stores names and contents", () => {
  const data = Buffer.from("hello hello hello"), z = zip([{name: "a/b.txt", data}]);
  const nameLength = z.readUInt16LE(26), size = z.readUInt32LE(18), at = 30 + nameLength;
  assert.equal(z.subarray(30, at).toString(), "a/b.txt");
  assert.deepEqual(inflateRawSync(z.subarray(at, at + size)), data);
  assert.ok(filesIn(new URL(ext).pathname, "x/").some(f => f.name === "x/img/icon-16.png"));
});
