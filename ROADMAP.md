# Kolslaw Utensils roadmap, v2 (December 2026)

The working copy of this plan, with research and sources, is the Roadmap v2 (2026) doc. This file is the repo summary that agents and contributors follow. The v1 roadmap is kept in `legacy/ROADMAP-v1.md` for reference.

## Product structure

Utensils is a set of small Word **modules** that install on their own, plus one **Suite** that bundles them. Modules are mostly ribbon buttons that work without opening a full interface. The Suite adds the full tabbed interface and some tools that exist only in the Suite. Everything runs on one shared claim engine.

| Module | Ribbon buttons | Task pane |
| --- | --- | --- |
| TC Converter | Convert, → USPTO, → Tracked Changes, Copy Markdown, All Claims as Markdown, Check Statuses; deletion style option | Slim: clean claim set preview, Push allowed set, Push clean set |
| Claim Inspector | Check Claims | Slim, issues only: Antecedent, Structure (with Fix), Wording and grammar (§ 112(b), § 112(f), negative limitations) |
| Drafting | EP to US, Method to Apparatus | None |
| Filing | Count Claims and Fees, DOCX Preflight | None; results show in a small dialog |
| Snippet Inserter | Snippets | Search and insert snippets from the user's own .docx files and team libraries (a folder of .docx on any HTTPS server, index built from the files), with `{{Variables}}`, Updated and Retired badges. See `docs/snippet-libraries.md` |
| Suite | Every module's buttons | Full tabbed interface |

Suite-only tools, at least at first: Claims view (tree plus clean preview), Overview dashboard, term consistency and specification support, reference numerals, claim charts, Office Action response shell.

Other utensils outside Word: the **USPTO Form Status Checker**, a folder-level script for Adobe Acrobat and PDF-XChange Editor that checks whether an open USPTO form is a revision USPTO currently lists. It lives in `uspto-form-checker/`, has its own tests and runbook, and is served from `/uspto-forms/` on the same site. It shares no code with the Word engine.

The **Filing Receipt Logger** is a Chrome extension in `filing-logger/`. It reads a Patent Center filing receipt when clicked, logs the filing (hours optional, always starting at 0), keeps an Excel ledger and fills a report email from the user's templates. It has no backend and no webhook, asks for standing access to Patent Center only if the user turns on automatic receipts, and is served as a zip from `/filing-logger/`.

The **Filing Checklist** is a second Chrome extension, in `filing-checklist/`. A side panel suggests a checklist from what is being uploaded in Patent Center and ticks items as matching files appear. It may be combined with the Filing Receipt Logger later.

Snippet Inserter later: SharePoint and OneDrive team folders through Microsoft Graph (needs an Entra app registration and each firm's IT consent).

Parked: application skeleton and LLM prompt pack, and drag-to-merge in the claim tree.

## Phases

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| 0. Foundation | Move the add-in here. Shared engine with tests. CI. Current USPTO fees. Build one manifest per module, plus the Suite, from `site/modules.json` | CI green. Engine has no Word dependencies. Fees match the USPTO schedule |
| 1. TC Converter 1.0 | Ribbon buttons, slim pane, JSON manifest, with an XML manifest kept for older Word | Installs alone on Windows, Mac and web. Conversion fixtures pass both ways |
| 2. Claim Inspector beta | Issues pane; inline underlines through Word annotations (WordApi 1.7) where supported | No false positives on real, clean claim sets |
| 3. Drafting and Filing | EP to US, Method to Apparatus, claim fees, DOCX preflight | Positive, negative and edge-case tests on realistic documents |
| 4. Suite 1.0 | Full interface plus the Suite-only tools | The Suite and single modules install side by side without duplicate buttons |
| 5. Hub and launch | Install page per module, browser version, maker line and About panels, Marketplace listing | Every module installable from the hub. Call to action live |
| 6. Response shell and claim charts | Suite-only tools. The response shell builds on Snippet Inserter libraries: an Office Action is parsed, claims come from USPTO, Google Patents, a PDF or a paste, and matching snippets fill the response | Correct statutes, claims and references on sample Office Actions |
| 7. Copilot actions | Engine functions exposed as agent actions once out of preview. "Instruction" snippets (snippet `type`, reserved now) that an assistant applies to the document | No change for users without Copilot |

## Engineering rules

1. **No backend, no data leaves the machine.** Static files over HTTPS. No analytics or telemetry inside the add-ins.
2. **One engine.** Anything that understands patent text lives in `engine/`. Modules never copy parsing logic.
3. **One Word layer.** Only the Word access layer calls Office.js. Engine code stays pure and runs in Node tests and in the browser.
4. **Check for features.** WordApi 1.4 is the floor. Newer APIs, such as annotations in 1.7, are used only when Word reports support.
5. **Tests before merge.** Every engine function has positive, negative and edge-case tests in realistic claim language. CI blocks merges on failure.
6. **Findings suggest, people decide.** No tool edits the document without an explicit action from the user.

## Layout

```
engine/          shared claim engine (parser, USPTO headings, EP-to-US, fees)
word/            Word add-in pages and scripts (v2.3)
site/            hub, install page, manifest template, module list, Netlify headers
scripts/build.mjs  copies everything to dist/ and writes one manifest per module
tests/           node --test suites (*.test.cjs, *.test.mjs) and the vitest parser suite (*.test.js)
legacy/          v1 converter, v1 shared core and v1 roadmap
uspto-form-checker/  Acrobat / PDF-XChange form checker (separate utensil; see its README)
filing-logger/       Filing Receipt Logger, a Chrome extension (see its README)
filing-checklist/    Filing Checklist, a Chrome extension (see its README)
site/uspto-forms/    checker plugin, installer and weekly form list, as served
```
