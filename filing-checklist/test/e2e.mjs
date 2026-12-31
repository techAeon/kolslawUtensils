// Runs the extension in Chromium against made-up Patent Center pages. Not part of `npm test` (needs Playwright).
//   node filing-checklist/test/e2e.mjs [screenshot folder]
// The panel is opened as a tab, because a script cannot open Chrome's side panel; it is told which tab is in front.
import assert from "node:assert/strict";
import {mkdirSync, mkdtempSync, readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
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
await ctx.route(/^https?:/, r => r.fulfill({contentType: "text/html", body: new URL(r.request().url()).hostname === "patentcenter.uspto.gov" ? APP : ""}));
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
assert.equal(await count(), "0 of 6 must-haves");

// 3. Uploads tick items; the declaration can be swapped for the surcharge.
await upload("Specification.docx", "ACME-42_Claims.pdf", "Abstract.docx", "ADS_signed.pdf", "lost-drawings.pdf");
await until(async () => await count() === "4 of 6 must-haves", "four must-haves");
assert.match(await row("Claims").textContent(), /ACME-42_Claims\.pdf.*non-DOCX/);
await until(async () => !/not yet seen/.test(await row("Specification").textContent()), "listed by the page");
assert.doesNotMatch(await row("Specification").textContent(), /non-DOCX/);
assert.match(await row("Drawings").textContent(), /not yet seen in Patent Center/);
assert.match(await row("Internet communications").getAttribute("class"), /^item$/); // unselected menu options do not count
await p.getByLabel("Or: Filing it later").check(); await until(async () => await count() === "5 of 6 must-haves", "surcharge");
await shot(p, "panel-new-application");
await p.getByLabel("Fees calculated").check(); await until(async () => /All must-haves/.test(await count()), "all");

// 4. A chosen description counts; removing a file unticks it; the user can overrule a match.
await upload("form.pdf"); await until(() => p.isVisible("#loose"), "unmatched file");
await site.locator("tr", {hasText: "form.pdf"}).locator("select").selectOption("Internet Communications Authorized");
await until(async () => /form\.pdf/.test(await row("Internet communications").textContent()), "description");
await site.locator("tr", {hasText: "Abstract.docx"}).getByText("Remove").click();
await until(async () => await count() === "5 of 6 must-haves", "removed");
await p.locator(".item input").first().uncheck(); await until(async () => await count() === "4 of 6 must-haves", "overruled");

// 5. Later steps without a file list keep the matches, and so does closing the panel.
await go("fees", "Utility Nonprovisional"); await p.waitForTimeout(700); assert.equal(await count(), "4 of 6 must-haves");
await p.reload(); await until(async () => await count() === "4 of 6 must-haves", "kept");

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

assert.deepEqual(errors, []);
await ctx.close();
console.log("Filing Checklist: all checks passed.");
