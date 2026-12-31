// Runs the extension in Chromium against made-up Patent Center pages. Not part of `npm test` (needs Playwright).
//   node filing-checklist/test/e2e.mjs [screenshot folder]
// The panel is opened as a tab, because a script cannot open Chrome's side panel; it is told which tab is in front.
import assert from "node:assert/strict";
import {mkdirSync, mkdtempSync, readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {writeMaster} from "../extension/master.js";
import {DEFAULT_LISTS, publishLists} from "../extension/core.js";
const {chromium} = createRequire(import.meta.url)("playwright");

const shots = process.argv[2], dir = mkdtempSync(join(tmpdir(), "filing-checklist-")), ext = fileURLToPath(new URL("../extension", import.meta.url));
if (shots) mkdirSync(shots, {recursive: true});

// A stand-in single-page app: go(step), and a file list that the page draws itself after a pick.
const APP = `<!DOCTYPE html><style>body{font:16px system-ui;margin:0}header{background:#1a3e6f;color:#fff;padding:14px 32px}main{padding:24px 32px;max-width:900px}table{width:100%;border-collapse:collapse;margin-top:20px}td,th{border-bottom:1px solid #ccc;padding:10px;text-align:left}</style>
<header>Mock filing page (test only)</header><main id="app"></main><script>
let kind = "", rows = [];
const KINDS = ["Utility Nonprovisional", "Utility Provisional", "Design Nonprovisional", "U.S. National Stage under 35 USC 371"], app = document.getElementById("app");
const DESC = {"Specification": "Specification", "Remarks": "Applicant Arguments/Remarks", "Scan001": "Response to Election / Restriction Filed", "Scan002": "Claims"};
function draw(step) {
  if (step === "home") app.innerHTML = "<h1>Workbench</h1>";
  if (step === "menu") app.innerHTML = "<h1>New submission</h1>" + KINDS.map(k => "<p>" + k + "</p>").join("");
  if (step === "fees") app.innerHTML = "<h1>Calculate fees</h1>" + (kind ? "<p>" + kind + "</p>" : "");
  if (step === "upload") {
    app.innerHTML = "<h1>Upload documents</h1>" + (kind ? "<p>" + kind + "</p>" : "<p>Application number</p><p>18/123,456</p>") +
      "<p>Drag and drop, or</p><input type=file multiple id=f><table><tr><th>File name</th><th>Document description</th><th></th></tr></table>";
    for (const n of rows) {
      const tr = document.createElement("tr"), sel = "<select><option>Select description</option><option>Information Disclosure Statement (IDS) Form (SB08)</option><option>Internet Communications Authorized</option></select>";
      const d = DESC[n.split(".")[0]];
      tr.innerHTML = "<td></td><td>" + (d || sel) + "</td><td><button>Remove</button></td>"; tr.cells[0].textContent = n;
      tr.querySelector("button").onclick = () => { rows = rows.filter(x => x !== n); draw("upload"); };
      app.querySelector("table").tBodies[0].append(tr);
    }
    document.getElementById("f").onchange = e => { const names = [...e.target.files].map(f => f.name); setTimeout(() => { rows.push(...names.filter(n => !/^lost/.test(n))); draw("upload"); }, 500); };
  }
}
draw("home");</script>`;

const ctx = await chromium.launchPersistentContext(join(dir, "profile"), {channel: "chromium", headless: true, deviceScaleFactor: 2,
  viewport: {width: 1000, height: 760}, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`]});
const errors = [];
ctx.on("page", p => { p.on("pageerror", e => errors.push(e.message)); p.on("console", m => m.type() === "error" && errors.push(m.text())); });
let standard = null;
let master = null; // what the firm's web address serves
await ctx.route(/^https?:/, r => r.request().url().endsWith("/standard.json") ? r.fulfill(standard ? {body: standard, headers: {"access-control-allow-origin": "*"}} : {status: 404, body: ""}) : new URL(r.request().url()).hostname === "files.example.com" ? r.fulfill(master ? {body: Buffer.from(master), headers: {"access-control-allow-origin": `chrome-extension://${new URL(worker.url()).hostname}`, "access-control-allow-credentials": "true"}} : {status: 404, body: ""}) : r.fulfill({contentType: "text/html", body: new URL(r.request().url()).hostname === "patentcenter.uspto.gov" ? APP : ""}));
const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker"), url = f => `chrome-extension://${new URL(worker.url()).hostname}/${f}`;
const shot = async (p, name, full = true) => shots && p.screenshot({path: join(shots, name + ".png"), fullPage: full});

const site = await ctx.newPage();
await site.goto("https://patentcenter.uspto.gov/");
const go = (step, kind = "") => site.evaluate(([s, k]) => { kind = k; draw(s); }, [step, kind]);
const upload = (...names) => site.setInputFiles("#f", names.map(name => ({name, mimeType: "application/pdf", buffer: Buffer.from("x")})));
const button = () => site.evaluate(() => { const h = document.documentElement.lastElementChild; return h.tagName === "DIV" && !h.hidden; });
const until = async (fn, what) => { for (let i = 0; i < 50; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail(what); };

// 1. The button shows on filing pages only.
await site.waitForTimeout(700); assert.equal(await button(), false);
await go("menu"); await until(button, "button on the menu page"); await shot(site, "page-button", false);

// 2. The panel: nothing is guessed from the menu, then the kind of filing picks the list.
const p = await ctx.newPage();
await p.setViewportSize({width: 380, height: 900});
await p.addInitScript(() => {
  const query = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async () => (await query({})).filter(t => t.url?.startsWith("https://patentcenter"));
  chrome.tabs.onActivated.addListener = () => {}; // the panel sits in a tab here, so switching tabs must not count
});
const name = () => p.textContent("#name"), count = () => p.textContent("#count"), row = text => p.locator(".item", {hasText: text}).first();
const named = n => until(async () => await p.isVisible("#work") && await name() === n, "checklist " + n);
await p.goto(url("panel.html")); await p.waitForSelector("#picker:not([hidden])");
assert.equal(await p.isVisible("#offline"), false);
await until(async () => !await button(), "button gives way to the panel"); await shot(p, "panel-pick");
await go("upload", "Utility Nonprovisional"); await named("New nonprovisional application");
assert.equal(await count(), "0 of 7 must-haves");

// 3. Uploads tick items; the declaration can be swapped for the surcharge.
await upload("Specification.docx", "ACME-42_Claims.pdf", "Abstract.docx", "ADS_signed.pdf", "lost-drawings.pdf");
await until(async () => await count() === "5 of 7 must-haves", "five must-haves");
assert.match(await row("Claims").textContent(), /ACME-42_Claims\.pdf.*non-DOCX/);
await until(async () => !/not yet seen/.test(await row("Specification").textContent()), "listed by the page");
assert.doesNotMatch(await row("Specification").textContent(), /non-DOCX/);
assert.match(await row("Drawings").textContent(), /not yet seen in Patent Center/);
assert.match(await row("Internet communications").getAttribute("class"), /^item$/); // unselected menu options do not count
await p.getByLabel("Or: Filing it later").check(); await until(async () => await count() === "6 of 7 must-haves", "surcharge");
await shot(p, "panel-new-application");
await p.getByLabel("Fees calculated").check(); await until(async () => /All must-haves/.test(await count()), "all");

// 4. A chosen description counts; removing a file unticks it; the user can overrule a match.
await upload("form.pdf"); await until(() => p.isVisible("#loose"), "unmatched file");
await site.locator("tr", {hasText: "form.pdf"}).locator("select").selectOption("Internet Communications Authorized");
await until(async () => /form\.pdf/.test(await row("Internet communications").textContent()), "description");
await site.locator("tr", {hasText: "Abstract.docx"}).getByText("Remove").click();
await until(async () => await count() === "6 of 7 must-haves", "removed");
await p.locator(".item input").first().uncheck(); await until(async () => await count() === "5 of 7 must-haves", "overruled");

// 5. Later steps without a file list keep the matches, and so does closing the panel.
await go("fees", "Utility Nonprovisional"); await p.waitForTimeout(700); assert.equal(await count(), "5 of 7 must-haves");
await p.reload(); await until(async () => await count() === "5 of 7 must-haves", "kept");

// 6. Coming back to file something else asks first.
await go("home"); await p.waitForTimeout(700);
await site.evaluate(() => { rows = []; }); await go("upload"); await p.waitForSelector("#again:not([hidden])");
assert.match(await p.textContent("#againText"), /different filing/);
await shot(p, "panel-again"); await p.click("#restart"); await p.waitForSelector("#picker:not([hidden])");
await upload("Scan001.pdf", "Scan002.pdf"); await named("Restriction or election response");
assert.match(await p.textContent("#why"), /Response to Election/); await shot(p, "panel-restriction");
// 7. A wrong guess: pick by hand, and it stays picked.
await p.click("#change"); await p.getByRole("button", {name: "Information disclosure statement (IDS)"}).click(); await named("Information disclosure statement (IDS)");
await upload("more.pdf"); await p.waitForTimeout(1200); assert.equal(await name(), "Information disclosure statement (IDS)");

// 8. Editing reaches the open panel.
const e = await ctx.newPage(); await e.goto(url("edit.html#ids")); await e.waitForSelector(".card"); await shot(e, "edit", false);
assert.equal(await e.inputValue("#name"), "Information disclosure statement (IDS)");
await e.getByRole("button", {name: "Add an item"}).first().click();
await e.keyboard.type("Client approved the <b>list</b>"); await e.keyboard.press("Tab");
await until(async () => await row("Client approved the <b>list</b>").count() === 1, "new item in the panel");
await e.locator(".card").first().getByText("Remove").click(); await until(async () => !/listing/.test(await p.textContent("#items")), "removed item");
await e.click("#status button"); await until(async () => /listing/.test(await p.textContent("#items")), "undo");
const [dl] = await Promise.all([e.waitForEvent("download"), e.click("#export")]);
await e.click("#delete"); await until(() => p.isVisible("#picker"), "deleted list");
await e.setInputFiles("#file", await dl.path()); await until(async () => /Added 1 checklist/.test(await e.textContent("#status")), "import");
await e.uncheck("#button"); await p.close(); await site.bringToFront(); await site.waitForTimeout(700); assert.equal(await button(), false);
await e.check("#button"); await until(button, "button back");

// 9. The button really opens Chrome's side panel.
const spot = site.viewportSize(); await site.mouse.click(spot.width - 150, spot.height - 42);
await until(() => worker.evaluate(async () => (await chrome.runtime.getContexts({contextTypes: ["SIDE_PANEL"]})).length === 1), "side panel");

// 10. A new checklist from pasted lines.
const w = await ctx.newPage(); await w.setViewportSize({width: 1180, height: 900}); await w.goto(url("edit.html#new")); await w.waitForSelector("#new[open]");
await w.fill("#newName", "Appeal brief"); await w.fill("#newItems", "Appeal brief\nClaims appendix\nOptional: Hearing request"); await w.fill("#newWords", "appeal brief");
await shot(w, "add", false); await w.getByRole("button", {name: "Add checklist"}).click();
await until(async () => await w.inputValue("#name") === "Appeal brief" && await w.locator(".card").count() === 3, "new checklist");

// 11. A firm file: picked, copied, changed, lost. The file sits in the browser's private storage, which gives a real handle.
const firmLists = (extra = []) => [{name: "Utility application", words: "", note: "", items: [{text: "ADS", level: "must", words: "", or: "", note: "Firm number 111"}, {text: "Partner sign-off", level: "must", words: "", or: "", note: ""}, ...extra]},
  {name: "Assignments", words: "", note: "", items: [{text: "Names checked", level: "must", words: "", or: "", note: ""}]}];
const put = lists => w.evaluate(async b => {
  const f = await (await navigator.storage.getDirectory()).getFileHandle("Firm master.docx", {create: true}), s = await f.createWritable();
  await s.write(new Uint8Array(b)); await s.close(); window.showOpenFilePicker = async () => [f];
}, [...writeMaster(lists)]);
await put(firmLists()); await w.click("#pick");
await until(async () => /Linked Firm master\.docx: 2 checklists/.test(await w.textContent("#status")), "linked"); await shot(w, "firm-linked");
const q = await ctx.newPage(); await q.setViewportSize({width: 380, height: 900});
await q.addInitScript(() => { const query = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async () => (await query({})).filter(t => t.url?.startsWith("https://patentcenter")); chrome.tabs.onActivated.addListener = () => {}; });
await q.goto(url("panel.html")); await until(async () => await q.isVisible("#picker") || await q.isVisible("#work"), "panel"); if (await q.isVisible("#work")) await q.click("#change");
await until(async () => /Utility applicationFirm/.test(await q.textContent("#choices")), "firm list offered"); assert.doesNotMatch(await q.textContent("#choices"), /New nonprovisional/); await shot(q, "firm-pick");
await q.getByRole("button", {name: "Utility application"}).click(); assert.match(await q.textContent("#items"), /Firm number 111[^]*Also consider[^]*Internet communications/); assert.match(await q.textContent("#count"), /of 2/); await shot(q, "firm-panel");
await w.getByRole("button", {name: "make my own copy"}).click(); await w.locator(".card input").first().fill("My ADS item");
await until(async () => /My ADS item/.test(await (await w.evaluate(() => chrome.storage.local.get("lists").then(s => JSON.stringify(s.lists))))), "own copy saved");
await new Promise(r => setTimeout(r, 1100)); await put(firmLists([{text: "Docketing told", level: "must", words: "", or: "", note: ""}])); await w.click("#check");
await until(async () => /Updated: Utility application\.$/.test(await w.textContent("#status")), "change noticed");
await until(async () => /has changed this checklist since you copied/.test(await w.textContent("#origin")), "copy told of the change"); await shot(w, "firm-changed");
assert.equal(await w.locator(".card input").first().inputValue(), "My ADS item");
await w.getByRole("button", {name: "Go back to the firm\u2019s"}).click(); assert.match(await w.textContent("#items"), /Docketing told/);
await w.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry("Firm master.docx")); await w.click("#check");
await until(async () => /not found[^]*still in use/.test(await w.textContent("#firmError")), "missing file"); assert.match(await w.textContent("#lists"), /Assignments/);
await until(async () => /Using the firm\u2019s checklists as last read/.test(await q.textContent("#staleText")), "panel says so");
await w.click("#unlink"); await until(async () => /New nonprovisional/.test(await q.textContent("#picker")) , "built-in list back");
// 12. The same by web address. Chrome's own permission question cannot be answered from here, so it is skipped.
await w.evaluate(() => { chrome.permissions.request = async () => true; }); await w.click("#showUrl"); await w.fill("#url", "http://files.example.com/x.docx"); await w.click("#urlForm button");
await until(async () => /must start with https/.test(await w.textContent("#status")), "http refused");
await w.fill("#url", "https://files.example.com/Firm%20master.docx"); await w.click("#urlForm button"); await until(async () => /did not send the file \(404\)/.test(await w.textContent("#status")), "404");
errors.splice(0, errors.length, ...errors.filter(x => !/404/.test(x)));
master = writeMaster(firmLists()); await w.click("#urlForm button"); await until(async () => /Linked Firm master\.docx/.test(await w.textContent("#status")), "linked by address");

await w.click("#unlink"); await until(() => w.isVisible("#unlinked"), "unlinked");

// 13. The standard checklists: off by default, a failed fetch, an update that spares an edited list, and not offering them.
assert.equal(await w.isChecked("#follow"), false); await shot(w, "standard");
await w.check("#follow"); await until(async () => /could not be fetched/.test(await w.textContent("#stdError")), "fetch failed");
errors.splice(0, errors.length, ...errors.filter(x => !/404/.test(x))); await w.uncheck("#follow");
await w.locator("#lists button", {hasText: "Issue fee payment"}).click(); await w.fill("#name", "Issue fee, my way"); await w.waitForTimeout(500);
const next = JSON.parse(publishLists()); next.updated = "2099-01-01"; for (const l of next.lists) if (/^(issue|design)$/.test(l.id)) l.items[0].text = "Changed by Kolslaw";
standard = JSON.stringify(next); await w.check("#follow");
await until(async () => /Updated: Issue fee payment, New design application/.test(await w.textContent("#status")), "standard update");
await until(async () => /left alone/.test(await w.textContent("#origin")), "edited list spared"); assert.equal(await w.inputValue("#name"), "Issue fee, my way"); await shot(w, "standard-changed");
await w.locator("#lists button", {hasText: "New design application"}).click(); assert.equal(await w.locator(".card input").first().inputValue(), "Changed by Kolslaw");
await w.uncheck("#offer"); await until(async () => !/New design/.test(await q.textContent("#choices")) && /Issue fee, my way/.test(await q.textContent("#choices")) && /Appeal brief/.test(await q.textContent("#choices")), "only the user's own offered");

assert.deepEqual(errors, []);
await ctx.close();
console.log("Filing Checklist: all checks passed.");
