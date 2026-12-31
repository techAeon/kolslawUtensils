// Runs the extension in Chromium against made-up receipts. Not part of `npm test` (needs Playwright).
//   node filing-logger/test/e2e.mjs [screenshot folder]
// The test copy gets site access to Patent Center, because a script cannot click the toolbar
// button that grants it (activeTab) in real use. All page requests are answered from here.
import assert from "node:assert/strict";
import {cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
const {chromium} = createRequire(import.meta.url)("playwright");

const shots = process.argv[2], dir = mkdtempSync(join(tmpdir(), "filing-logger-")), ext = join(dir, "ext");
if (shots) mkdirSync(shots, {recursive: true});
cpSync(fileURLToPath(new URL("../extension", import.meta.url)), ext, {recursive: true});
const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
writeFileSync(join(ext, "manifest.json"), JSON.stringify({...manifest, host_permissions: ["https://patentcenter.uspto.gov/*"]}));

const PAGES = {
  // The classes v0.3 read. Header words must not trigger a work type.
  "/known": `<nav>Resources Principal Considers</nav><h1 class="receipt-title-text">Final Amendment Shredder</h1>
    <div class="receipt-sub-header-container"><div class="col-md-3"><div>Application #</div><div class="sub-header-value">18/123,456</div></div>
    <div class="col-md-4"><div>Attorney docket #</div><div class="sub-header-value">ACME-0042-US</div></div></div>
    <div><span class="info-label">Confirmation #</span><span>1234</span></div><div><span class="info-label">Filing date</span><span>03/14/2025</span></div>
    <div><span class="info-label">Receipt date</span><span>12/29/2026 04:15:00 PM ET</span></div>
    <div class="document-description">Response After Non-Final Reject</div><div class="document-description">Information Disclosure Statement (IDS)</div>`,
  // None of the known classes: labels only, some missing.
  "/changed": `<table><tr><th>Application number:</th><td>63/555,111</td></tr><tr><th>Docket number</th><td>ACME-0050-PRO</td></tr></table><p>Provisional Cover Sheet (SB16)</p>`,
  "/payment": `<h1>Payment receipt</h1><div><span class="info-label">Payment Transaction ID</span><span>E20261234567890</span></div><div><span class="info-label">Filing date</span><span>-</span></div>`,
  "/payment-other": `<h1>Payment receipt</h1><table><tr><th>Application #</th><td>17/000,001</td></tr></table><p>Payment number: E2026999</p>`,
  "/none": `<h1>Workbench</h1><p>Nothing here</p>`,
};
const ctx = await chromium.launchPersistentContext(join(dir, "profile"), {channel: "chromium", headless: true, deviceScaleFactor: 2,
  viewport: {width: 1180, height: 860}, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`]});
const errors = [];
ctx.on("page", p => { p.on("pageerror", e => errors.push(e.message)); p.on("console", m => m.type() === "error" && errors.push(m.text())); });
await ctx.route(/^https?:/, r => {
  const u = new URL(r.request().url());
  return r.fulfill({contentType: "text/html", body: u.hostname === "patentcenter.uspto.gov" ? PAGES[u.pathname] || "" : ""});
});
const list = await ctx.newPage();
await list.goto("chrome://extensions");
const id = await list.evaluate(() => new Promise(r => chrome.developerPrivate.getExtensionsInfo({}, x => r(x[0].id))));
errors.length = 0;
const url = f => `chrome-extension://${id}/${f}`, site = await ctx.newPage();

async function popup(path = "/known", view = "#start") {
  await site.goto("https://patentcenter.uspto.gov" + path);
  const p = await ctx.newPage();
  await p.setViewportSize({width: 380, height: 600});
  await p.addInitScript(() => {
    window.mails = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { this.href.startsWith("mailto:") ? window.mails.push(this.href) : click.call(this); };
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async () => (await query({})).filter(t => t.url?.startsWith("https://patentcenter"));
  });
  await p.goto(url("popup.html"));
  await p.waitForSelector(`${view}:not([hidden]), #form:not([hidden])`);
  return p;
}
// waitForFunction does not wait for an async check's answer, so those are polled from here.
const until = async (p, check) => {
  for (let i = 0; i < 100; i++) { if (await p.evaluate(check)) return; await p.waitForTimeout(50); }
  throw Error("Timed out: " + check);
};
const shot = async (p, name, full = true) => shots && p.screenshot({path: join(shots, name + ".png"), fullPage: full});
const vals = (p, ids) => p.evaluate(l => l.map(i => document.getElementById(i).value), ids);
const mail = p => p.evaluate(() => decodeURIComponent(window.mails.at(-1) || ""));

// Data and settings left by v0.3 in the same folder.
const seed = await ctx.newPage();
await seed.goto(url("manifest.json"));
await seed.evaluate(async () => {
  await chrome.storage.local.set({entries: [{id: "old1", timestamp: "2026-11-03T15:00:00.000Z", applicationNumber: "17/900,001", attorneyDocketNumber: "BETA-7", title: "Slaw spinner", confirmationNumber: "9", filingDate: "01/02/2024", taskType: "Appeal Brief", complexity: "substantive", hours: 8, notes: ""}]});
  await chrome.storage.sync.set({emailTo: "billing@example.com"});
});
await seed.close();

// 1. Read a receipt: hours at 0, right type, right date.
let p = await popup();
await shot(p, "popup-start");
await p.click("#read"); await p.waitForSelector("#form:not([hidden])");
assert.deepEqual(await vals(p, ["applicationNumber", "attorneyDocketNumber", "title", "confirmationNumber", "filingDate", "date", "hours", "taskType"]),
  ["18/123,456", "ACME-0042-US", "Final Amendment Shredder", "1234", "03/14/2025", "2026-12-29", "0", "Response to Non-Final OA"]);
await p.click("summary"); await shot(p, "popup-form", false);
// The draft survives the popup closing.
await p.fill("#notes", "Kept"); await p.waitForTimeout(100); await p.close();
p = await popup();
assert.deepEqual(await vals(p, ["notes", "attorneyDocketNumber", "taskType"]), ["Kept", "ACME-0042-US", "Response to Non-Final OA"]);
// 2. Report without hours.
await p.click("#saveEmail"); await p.waitForSelector("#done:not([hidden])");
let m = await mail(p);
assert.match(m, /subject=ACME-0042-US: Response to Non-Final OA filed/); assert.doesNotMatch(m, /hour/i); assert.match(m, /Date: December 29, 2026/);
assert.match(await p.textContent("#doneText"), /No hours claimed/);
await shot(p, "popup-done");
// 3. A second email from another template, with the address v0.3 had saved.
await p.selectOption("#again", "hours"); await p.click("#openAgain");
assert.match(await mail(p), /^mailto:billing@example\.com\?subject=Hours: ACME-0042-US/);

// 4. A letter by hand, with a new work type and hours.
await p.click("#next"); await p.click("#manual");
await p.click("#saveOnly"); assert.match(await p.textContent("#formError"), /Choose a work type/);
await p.selectOption("#taskType", {label: "+ Add a new work type\u2026"});
await p.fill("#newType", "Client call summary"); await shot(p, "popup-new-type", false); await p.click("#addType");
assert.deepEqual(await vals(p, ["taskType", "hours"]), ["Client call summary", "0"]);
await p.fill("#attorneyDocketNumber", "ACME-9"); await p.fill("#hours", "abc"); await p.click("#saveOnly");
assert.match(await p.textContent("#formError"), /number/);
await p.fill("#hours", "0"); await p.click("#more"); await p.click("#more"); await p.click("#less");
await p.fill("#title", "<img src=x onerror=alert(1)>");
await p.click("#saveOnly"); await p.waitForSelector("#done:not([hidden])"); await p.close();

// 5. A changed layout falls back to labels and says what is missing; a page with no receipt says so.
p = await popup("/changed"); await p.click("#read"); await p.waitForSelector("#form:not([hidden])");
assert.deepEqual(await vals(p, ["applicationNumber", "attorneyDocketNumber", "taskType"]), ["63/555,111", "ACME-0050-PRO", "New Provisional Filing"]);
assert.match(await p.textContent("#missing"), /title, confirmation number/);
await p.click("#cancel"); await p.close();
p = await popup("/none"); await p.click("#read");
await p.waitForSelector("#startError:not([hidden])"); assert.match(await p.textContent("#startError"), /No filing receipt/); await p.close();

// 6. The log: old entry kept, edit, delete, undo, CSV.
p = await ctx.newPage(); await p.goto(url("log.html")); await p.waitForSelector("tbody tr");
assert.equal(await p.locator("tbody tr").count(), 3);
assert.match(await p.textContent("#stats"), /3 entries · 8\.5 hours · 1 with no hours/);
await p.locator("tr", {hasText: "ACME-9"}).getByText("Edit").click();
await p.fill("#e-hours", "0.3"); await p.fill("#e-title", "Cabbage shredder"); await shot(p, "log-edit", false);
await p.click("#editForm button[value=save]"); await p.waitForFunction(() => /8\.3 hours/.test(document.getElementById("stats").textContent));
await p.locator("tr", {hasText: "BETA-7"}).getByText("Delete").click(); await p.waitForSelector("#undoBar:not([hidden])");
assert.equal(await p.locator("tbody tr").count(), 2);
await p.click("#undoBar button"); await p.waitForFunction(() => document.querySelectorAll("tbody tr").length === 3);
await shot(p, "log");
let [dl] = await Promise.all([p.waitForEvent("download"), p.click("#csv")]);
assert.match(readFileSync(await dl.path(), "utf8"), /^\ufeffDate,Docket[^]*2026-11-03,BETA-7/);
await p.close();

// 7. Settings: templates, types, import.
p = await ctx.newPage(); await p.goto(url("settings.html")); await p.waitForSelector("#templates button"); await shot(p, "settings");
const tab = name => p.click(`.tabs a[href="#${name}"]`);
await p.click("#addTemplate"); await p.waitForFunction(() => document.querySelectorAll("#templates li").length === 5);
await p.fill("#t-name", "Partner note"); await p.fill("#t-body", "Re "); await p.getByRole("button", {name: "Title", exact: true}).click();
assert.equal(await p.inputValue("#t-body"), "Re {title}");
await p.locator("#templates button").first().click(); // switching saves the edit
await p.waitForFunction(() => document.getElementById("t-name").value === "Filing report to client");
await p.click("#deleteTemplate"); await p.click("#status button");
await p.waitForFunction(() => document.querySelectorAll("#templates li").length === 5);
await tab("work"); await shot(p, "settings-work"); await p.locator("#types input").first().fill("Client call"); await p.click("#saveTypes");
await p.setInputFiles("#file", {name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([
  {id: "old1", timestamp: "2026-11-03T15:00:00.000Z", hours: 99}, {id: "old2", timestamp: "2026-04-03T15:00:00.000Z", taskType: "Reissue", hours: 2}]))});
await p.waitForFunction(() => /Imported 1 entry\. 1 already/.test(document.getElementById("status").textContent));
const s = await p.evaluate(() => chrome.storage.local.get());
assert.equal(s.entries.find(e => e.id === "old1").hours, 8);
assert.equal(s.templates.at(-1).body, "Re {title}"); assert.equal(s.templates[0].id, "client");
assert.equal(s.types[0].name, "Client call"); assert.ok(s.types.some(t => t.name === "Reissue"));

// 8. The Excel ledger from v0.4: every row in, the voided one kept out of the totals.
await p.setInputFiles("#file", fileURLToPath(new URL("../../tests/fixtures/automator-v04-ledger.xlsx", import.meta.url)));
await p.waitForFunction(() => /Imported 3 entries\. 1 had been voided/.test(document.getElementById("status").textContent));
await p.goto(url("log.html")); await p.waitForSelector("tbody tr");
assert.match(await p.textContent("#stats"), /6 entries · 14\.55 hours/);
await p.selectOption("#claimed", "void");
assert.match(await p.textContent("tbody"), /Logged twice/); assert.equal(await p.locator("tbody tr").count(), 1);
await p.selectOption("#claimed", "");
// Editing an entry stored by v0.4 in the same folder changes its hours.
await p.evaluate(async () => { const {entries} = await chrome.storage.local.get("entries");
  await chrome.storage.local.set({entries: [...entries, {id: "v4", timestamp: "2026-09-09T15:00:00.000Z", attorneyDocketNumber: "V4-1", taskType: "IDS", status: "active", actualHours: 4, hours: 4, creditValue: 4}]}); });
await p.locator("tr", {hasText: "V4-1"}).getByText("Edit").click(); await p.fill("#e-hours", "2"); await p.click("#editForm button[value=save]");
await p.waitForFunction(() => /7 entries · 16\.55 hours/.test(document.getElementById("stats").textContent));

// The quarter summary: v0.4's target came in with its ledger, and a target set here is kept.
await p.selectOption("#quarter", "2026 Q3");
assert.equal(await p.inputValue("#target"), "100");
assert.match(await p.textContent("#tiles"), /Hours5\.25 h5% of 100 h/); await shot(p, "log-quarter", false);
await p.fill("#target", ""); await p.press("#target", "Tab"); await p.waitForFunction(() => document.getElementById("progress").hidden);
await until(p, async () => (await chrome.storage.local.get("targets")).targets["2026 Q3"] === 0);
await p.fill("#target", "7"); await p.press("#target", "Tab"); await until(p, async () => (await chrome.storage.local.get("targets")).targets["2026 Q3"] === 7);
await p.waitForFunction(() => /75% of 7 h/.test(document.getElementById("tiles").textContent));

// 9. The Excel ledger. The file picker is replaced by Chrome's private file system, which gives the same kind of handle.
const picker = () => {
  const file = async o => { window.startIn = o?.startIn; return (await navigator.storage.getDirectory()).getFileHandle("Filing Log.xlsx", {create: true}); };
  window.showSaveFilePicker = file; window.showOpenFilePicker = async o => [await file(o)];
};
await ctx.addInitScript(picker);
assert.equal(await p.textContent("#excel"), "Excel not connected");
await p.click("#excel a"); await p.waitForSelector("#log:not([hidden])"); assert.equal(await p.isVisible("#email"), false);
await shot(p, "settings-log", false);
const ready = q => q.waitForFunction(() => /Filing Log\.xlsx: connected/.test(document.getElementById("excel").textContent));
const sheet = q => q.evaluate(async () => {
  const {readWorkbook} = await import("./ledger.js");
  return (await readWorkbook(await (await (await navigator.storage.getDirectory()).getFileHandle("Filing Log.xlsx")).getFile())).entries;
});
await p.click("#ledgerCreate"); await p.waitForFunction(() => /Connected to Filing Log/.test(document.getElementById("ledgerText").textContent)); await shot(p, "settings-log-connected", false);
// The status opens the folder, or the workbook itself once it has a web address.
await p.goto(url("log.html")); await ready(p); await p.click("#excel button"); await until(p, () => window.startIn?.name === "Filing Log.xlsx");
await p.goto(url("settings.html#log")); await p.waitForSelector("#ledgerLink");
await p.fill("#ledgerLink", "C:\\Filing Log.xlsx"); await p.press("#ledgerLink", "Tab"); await p.waitForFunction(() => /not a web address/.test(document.getElementById("status").textContent));
await p.fill("#ledgerLink", "https://half-typed"); await p.evaluate(() => dispatchEvent(new Event("focus"))); await p.waitForTimeout(200);
assert.equal(await p.inputValue("#ledgerLink"), "https://half-typed"); // a refresh leaves it alone
await p.fill("#ledgerLink", "https://example.sharepoint.com/Documents/Filing%20Log.xlsx?web=1"); await p.press("#ledgerLink", "Tab"); await p.waitForFunction(() => /Link saved/.test(document.getElementById("status").textContent));
await p.goto(url("log.html")); await ready(p);
assert.equal(await p.getAttribute("#excel a", "href"), "ms-excel:ofe|u|https://example.sharepoint.com/Documents/Filing%20Log.xlsx");
// Without permission it turns red, and a click reconnects it.
await p.evaluate(() => { const ask = FileSystemHandle.prototype.queryPermission; FileSystemHandle.prototype.queryPermission = async () => "prompt";
  FileSystemHandle.prototype.requestPermission = async () => { FileSystemHandle.prototype.queryPermission = ask; return "granted"; }; dispatchEvent(new Event("focus")); });
await p.waitForSelector("#excel .off"); await shot(p, "log-disconnected", false); await p.click("#excel button"); await ready(p);
assert.equal((await sheet(p)).length, 8);
assert.equal(await p.evaluate(async () => (await (await import("./ledger.js")).readWorkbook(await (await (await navigator.storage.getDirectory()).getFileHandle("Filing Log.xlsx")).getFile())).targets["2026 Q3"]), 7);
await shot(p, "log-ledger", false);
if (shots) writeFileSync(join(shots, "Filing Log.xlsx"), Buffer.from(await p.evaluate(async () => Array.from(new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle("Filing Log.xlsx")).getFile()).arrayBuffer())))));
// A delete reaches the file; a row added to the file outside the log comes in; the deleted one stays gone.
await p.locator("tr", {hasText: "V4-1"}).getByText("Delete").click();
await p.waitForFunction(() => document.querySelectorAll("tbody tr").length === 6); await ready(p);
await until(p, async () => !(await chrome.storage.local.get("ledger")).ledger.pending);
assert.equal((await sheet(p)).length, 7);
await p.evaluate(async () => {
  const {writeWorkbook} = await import("./xlsx.js"), {ledgerSheets} = await import("./core.js"), {entries} = await chrome.storage.local.get("entries");
  const extra = [{id: "v4", timestamp: "2026-09-09T15:00:00.000Z", taskType: "IDS"}, {id: "typed", timestamp: "2026-12-01T15:00:00.000Z", attorneyDocketNumber: "TYPED-1", taskType: "Letter"}];
  const out = await (await (await navigator.storage.getDirectory()).getFileHandle("Filing Log.xlsx")).createWritable();
  await out.write(await writeWorkbook(ledgerSheets([...entries, ...extra], []))); await out.close();
});
await p.close();

// 10. Logging from the popup updates the file. A repeat is pointed out.
p = await popup(); await p.click("#read"); await p.waitForSelector("#form:not([hidden])");
assert.match(await p.textContent("#duplicate"), /Already logged: Response to Non-Final OA for ACME-0042-US on December 29, 2026, no hours/);
assert.equal(await p.textContent("#saveOnly"), "Log it again"); await shot(p, "popup-duplicate", false);
await p.selectOption("#taskType", "IDS"); assert.equal(await p.isVisible("#duplicate"), false);
await p.click("#saveEmail"); await p.waitForFunction(() => window.mails.length === 1);
assert.match(await p.textContent("#ledgerDone"), /Excel ledger updated/); await shot(p, "popup-ledger");
let rows = await sheet(p);
assert.equal(rows.length, 9); assert.ok(rows.some(e => e.id === "typed")); assert.ok(!rows.some(e => e.id === "v4"));
// Chrome withdraws permission: the entry is safe, the popup says the file is behind, and the button catches up.
await p.click("#next"); await p.click("#manual"); await p.selectOption("#taskType", "Letter"); await p.fill("#attorneyDocketNumber", "ACME-77");
await p.evaluate(() => { FileSystemHandle.prototype.queryPermission = FileSystemHandle.prototype.requestPermission = async () => "denied"; });
await p.click("#saveOnly"); await p.waitForSelector("#ledgerRetry:not([hidden])"); await shot(p, "popup-ledger-behind");
assert.match(await p.textContent("#ledgerDone"), /not up to date.*permission/);
await p.evaluate(() => { FileSystemHandle.prototype.queryPermission = async () => "granted"; });
await p.click("#ledgerRetry"); await p.waitForFunction(() => /updated/.test(document.getElementById("ledgerDone").textContent));
assert.ok((await sheet(p)).some(e => e.attorneyDocketNumber === "ACME-77"));
// The popup closed before the email opened: it is offered again.
await p.evaluate(async () => { const {entries} = await chrome.storage.local.get("entries"); await chrome.storage.session.set({unsent: {entry: entries.at(-1), template: "letter"}}); });
await p.close(); p = await popup("/none", "#done"); assert.match(await p.textContent("#mailNote"), /email was not opened/);
await p.click("#openAgain"); assert.match(await mail(p), /ACME-77: Letter/); await p.close();

// 11. The payment page. By clicking: read the receipt, then add the reference to the open form.
p = await popup("/known"); await p.click("#read"); await p.waitForSelector("#form:not([hidden])"); await p.close();
p = await popup("/payment-other"); await p.click("#readPayment"); await p.waitForSelector("#formError:not([hidden])");
assert.match(await p.textContent("#formError"), /17\/000,001, a different matter/); await p.close();
p = await popup("/payment"); await p.click("#readPayment");
await p.waitForFunction(() => document.getElementById("paymentReference").value === "E20261234567890");
await p.click("#cancel"); await p.waitForFunction(() => /ACME-0042-US/.test(document.getElementById("last").textContent));
await p.click("#read"); await p.waitForSelector("#form:not([hidden])");
assert.deepEqual(await vals(p, ["applicationNumber", "paymentReference", "filingDate", "taskType"]), ["18/123,456", "E20261234567890", "03/14/2025", "Response to Non-Final OA"]);
assert.match(await p.textContent("#missing"), /come from the last receipt, ACME-0042-US/); await shot(p, "popup-payment", false);
await p.click("#cancel"); await p.close();
// Automatically, once turned on: opening the receipt is enough.
p = await ctx.newPage(); await p.goto(url("settings.html#log")); await p.waitForSelector("#watch");
await p.evaluate(() => chrome.storage.local.remove("lastReceipt"));
await site.goto("https://patentcenter.uspto.gov/known"); await site.waitForTimeout(300);
assert.equal(await p.evaluate(async () => (await chrome.storage.local.get("lastReceipt")).lastReceipt), undefined);
await p.click("#watch"); await until(p, async () => (await chrome.scripting.getRegisteredContentScripts()).length === 1);
await site.goto("https://patentcenter.uspto.gov/known");
await until(p, async () => (await chrome.storage.local.get("lastReceipt")).lastReceipt?.attorneyDocketNumber === "ACME-0042-US");
await p.click("#watch"); await until(p, async () => !(await chrome.scripting.getRegisteredContentScripts()).length && !(await chrome.storage.local.get("lastReceipt")).lastReceipt);

assert.deepEqual(errors, []);
await ctx.close();
console.log("Filing Receipt Logger: all checks passed.");
