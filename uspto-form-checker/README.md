# Kolslaw USPTO Form Status Checker

A free plugin for **Adobe Acrobat** and **PDF-XChange Editor** that tells you
whether the USPTO form you have open is a revision USPTO currently lists.
A Kolslaw Utensil — [utensils.kolslaw.com](https://utensils.kolslaw.com).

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

**Mixed PDFs.** The checker reads every page. Each page's first code printed
with its revision (e.g. `PTO/SB/08 (03-26)`) is that page's form; pages
without one (Privacy Act, instructions) belong to the form before them. A
combined PDF is reported form by form: code, pages, the revision read from the
form (e.g. `03-26 = March 2026`, so you can cross-check) and a verdict. Codes
mentioned in body text without a revision ("form PTO-2038") never count as a
form.

**The button shows the verdict.** After a check the toolbar button turns
green (current), red (outdated), amber (recognized but undecided) or grey (no
USPTO form). If the forms in a mixed PDF got different verdicts, the disc is
split: left = best, right = worst. The label says the same in words.

**Built-in list.** The plugin carries a snapshot of USPTO's form list
(`data/manifest-snapshot.json`, embedded at build time). It fetches the live
list from utensils.kolslaw.com first; if that fails (offline, free Reader,
PDF-XChange without `Net.HTTP`, firewall), it uses the built-in list and says
so, with its date.

**Printed revisions, not just page dates.** USPTO's "Updated" column is not
always the revision printed on the form (Dec 2026: AIA/123 is listed 06/2015,
its PDF prints 08-12; SB/08a/08b are listed 06/2015, their PDFs print 07-09).
The weekly job therefore also downloads every PDF on the forms page and
records its printed revision (listing `source: "pdf"`). When that is known,
only a revision older than USPTO's own current PDF is called OUTDATED.

**Tested on the real forms.** `uspto-forms-live-check.yml` runs the checker
on all 144 PDFs linked from the USPTO forms page (Dec 10 2026: 121 forms read
and CURRENT, 0 OUTDATED; the other 23 are guides, instructions, or print no
revision).

## Layout

```
uspto-form-checker/
  core/        Pure ES5 logic (form-identifier, revision-parser, omb-parser,
               status-evaluator). No dependencies. Runs in Node (tests) and
               inside the Acrobat JS interpreter (deployed).
  core/src/button-icon.js  the coloured / split toolbar icon (pure, tested)
  glue/        The ONLY app-dependent file: toolbar button, trusted manifest
               fetch, verdict dialog, console diagnostic. Exercised in CI
               against a fake Acrobat runtime (core/test/glue.test.js).
  data/        manifest-snapshot.json, the built-in form list.
  scripts/     live-forms-check.mjs: runs the checker on every PDF on the
               live USPTO forms page (GitHub Actions only; uspto.gov).
  scraper/     Node scraper for BOTH USPTO forms pages -> manifest.v1.json.
               Safety rails refuse to publish garbage.
  installer/   install.ps1 for Acrobat + PDF-XChange (per-user, -Silent, -Uninstall).
  build.js     core + glue -> ../site/uspto-forms/kolslaw-uspto-form-checker.js
  docs/        engineering-doc.md (the design), VERIFICATION.md (what was checked)
  RUNBOOK.md   what to do when something breaks

site/uspto-forms/      what utensils.kolslaw.com/uspto-forms/ serves:
  kolslaw-uspto-form-checker.js   built plugin (generated, committed)
  install.ps1                      copy of the installer (generated, committed)
  manifest.v1.json                 refreshed by the weekly scraper workflow
                                   (first copy committed by hand, Dec 2026)

.github/workflows/uspto-forms-scraper.yml     weekly scrape + auto-issues
.github/workflows/uspto-forms-live-check.yml  every form PDF on uspto.gov through
                                              the checker (PRs, weekly, by hand)
```

## Maintainer quickstart

```bash
cd uspto-form-checker
npm test               # unit + fake-Acrobat tests, nothing to install
node build.js          # rebuild the plugin into ../site/uspto-forms/
npm run scrape:fixture # dry-run the scraper on the committed page snapshots
npm run snapshot       # refresh the built-in list from uspto.gov + rebuild
                       # (needs uspto.gov access; or copy live-manifest.json
                       #  from the "USPTO forms live check" run's artifact)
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
