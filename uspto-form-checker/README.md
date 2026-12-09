# KolsLaw USPTO Form Status Checker

A free plugin for **Adobe Acrobat** and **PDF-XChange Editor** that tells you
whether the USPTO form you have open is a revision USPTO currently lists.
A KolsLaw Utensil — [utensils.kolslaw.com](https://utensils.kolslaw.com).

This is a separate utensil from the Word add-ins in this repository. It
shares the repo, the CI and the Netlify site, and nothing else.

> Informational only. This tool does not file anything and does not guarantee
> form validity. Always confirm the current form against uspto.gov before filing.

**The one rule that governs everything here:** an old revision date on a USPTO
form does **not** mean it's outdated (SB/453 is `(01-21)` and current; the
printed corner expiration is an OMB/PRA artifact). The *only* negative verdict
this tool gives is "this revision is not one USPTO lists for this code, and
USPTO lists a **newer** one." Everything ambiguous is **Unknown**, on purpose.
Full rationale: `docs/engineering-doc.md` §4.

**Two pages, two answers.** USPTO keeps a second forms page for applications
filed *before* Sept 16, 2012, and it lists many of the same codes at older
revisions (SB/36 is 2023-11 on the main page and 2009-07 on the pre-2012
page). Both are usable for the right application, so the manifest keeps every
listed revision and the checker calls a form current if it matches any of
them, saying which page it matched.

## Layout

```
uspto-form-checker/
  core/        Pure ES5 logic (form-identifier, revision-parser, omb-parser,
               status-evaluator). No dependencies. Runs in Node (tests) and
               inside the Acrobat JS interpreter (deployed).
  glue/        The ONLY app-dependent file: toolbar button, trusted manifest
               fetch, verdict dialog, console diagnostic. Not testable in CI.
  scraper/     Node scraper for BOTH USPTO forms pages -> manifest.v1.json.
               Safety rails refuse to publish garbage.
  installer/   install.ps1 for Acrobat + PDF-XChange (per-user, -Silent, -Uninstall).
  build.js     core + glue -> ../site/uspto-forms/kolslaw-uspto-form-checker.js
  docs/        engineering-doc.md (the design), VERIFICATION.md (what was checked)
  RUNBOOK.md   what to do when something breaks

site/uspto-forms/      what utensils.kolslaw.com/uspto-forms/ serves:
  kolslaw-uspto-form-checker.js   built plugin (generated, committed)
  install.ps1                      copy of the installer (generated, committed)
  manifest.v1.json                 written ONLY by the weekly scraper workflow

.github/workflows/uspto-forms-scraper.yml   weekly scrape + auto-issues
```

## Maintainer quickstart

```bash
cd uspto-form-checker
npm test               # 63 tests, nothing to install
node build.js          # rebuild the plugin into ../site/uspto-forms/
npm run scrape:fixture # dry-run the scraper on the committed page snapshots
```

The repo's root `npm test` also runs these tests and `node build.js --check`,
which fails CI if you edited `core/` or `glue/` and forgot to rebuild.

Install on a machine: download `install.ps1` and `kolslaw-uspto-form-checker.js`
from utensils.kolslaw.com/uspto-forms/ into one folder, run
`powershell -ExecutionPolicy Bypass -File install.ps1`, restart the PDF app,
look for the **USPTO Form Check** button.

## Status

See `docs/VERIFICATION.md` for what has and has not been checked, and the
Phase 0 steps that need a Windows machine with Acrobat and PDF-XChange.
