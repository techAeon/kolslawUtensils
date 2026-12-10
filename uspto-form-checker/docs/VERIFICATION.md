# What has been verified (and what has not)

Last updated 2026-12-09. Update this file whenever you check something on a
real machine, so the next person knows where things stand.

## Verified on 2026-12-09

| What | How | Result |
|---|---|---|
| Unit tests as delivered in July | `npm test` | 47 / 47 passed |
| Unit tests after the fixes below | `npm test` | 63 / 63 passed |
| Bundle loads with no `require`, no `module`, and `this` not the global | `node build.js` sanity check | OK, toolbar button registers, one real verdict computed |
| Main-page parser on the **live** HTML | Ran `parsePage` against https://www.uspto.gov/patents/apply/forms in a browser, compared to the page's own table rows | 133 rows / 126 codes parsed out of 134 / 127. Every parsed revision matched the table. The one miss was `SB/30 Patent Center` (no dash); fixed |
| Pre-2012 page URL | Followed the main page's "here" link | It is `/patents/apply/forms/pre-2012-forms`. The URL in the July build (`/forms-applications-filed-september-16-2012`) returns **404**, so the weekly scrape would have failed every week |
| Pre-2012 page layout | Read the live table | Different layout: code first, `YYYY/MM` dates, `<th>` cells, "(same as PTO-875)" suffixes, one "discontinued 2007/02" row. The July parser read 0 rows from it. New `parsePre2012Page`: 99 of 101 rows (the 2 skipped have no date or say discontinued) |
| Codes on both pages | Compared the two live pages | 43 codes appear on both; 19 at **different** revisions (e.g. SB/36 2023-11 vs 2009-07; SB/2048A is newer on the pre-2012 page). The July design kept only the first one seen, which would have called a valid pre-2012 form Outdated |
| SB/15A "old date, still current" example | Live page | SB/15A is now **11/2026** on the main page (07/2014 remains on the pre-2012 page). The principle still holds (SB/453 01/2021 is still current); the example changed |
| Real form PDFs are static, not XFA | Fetched 12 forms from uspto.gov (SB/453, AIA/14, SB/15A, SB/07, SB/17, PTO-2038, SB/08a, AIA/01, AIA/82, SB/16, SB/30, SB/44) and checked for XFA | None are XFA. This matters: dynamic XFA forms would show the plugin a "Please wait" page instead of the form text |
| PDF-XChange folder-level script path | PDF-XChange forum and v11 SysAdmin manual | v11: `%APPDATA%\PDF-XChange\PDF Editor\JavaScripts`; v10: `%APPDATA%\Tracker Software\PDF Editor\JavaScripts`. The July installer used `...\PDFXEditor\3.0\Javascripts`, which is the settings folder; fixed, still needs a real-machine check |

## Verified on 2026-12-10

- Kieran in PDF-XChange: SB/08 (03-26) and SB/08a (01-10) recognized, but
  UNKNOWN because the live manifest had never been published; a single
  AIA/01 (06-12) was called "multiple form codes". All three fixed in PR #12.
- GitHub Actions (`uspto-forms-live-check.yml`): the checker core on all 144
  PDFs linked from https://www.uspto.gov/patents/apply/forms, text extracted
  with pdf.js (XFA enabled). 121 forms read and CURRENT, 0 OUTDATED; 20
  UNKNOWN (guides/instructions, PTOL-85B whose revision digits don't
  extract, SB/2048A which prints no revision), 3 not a form.
- Header text in the real PDFs is often split or garbled (glyph-index and
  Greek-digit fonts); `repairText()` handles every pattern seen.
- Fake Acrobat runtime (`core/test/glue.test.js`): blocked fetch falls back
  to the built-in list; mixed PDFs; button icon + label.

## NOT verified (needs Kieran's Windows machine, in this order)

0. The coloured / split toolbar icon (`oIcon`, remove + re-add button) and
   `app.setTimeOut` in Acrobat and PDF-XChange. Fallback is a text label.

1. **T0.1 Text extraction.** Open each of the 12 forms above in Acrobat Pro
   and in PDF-XChange, press Ctrl+J, run `kolslawDiagnose(this)`. Expect the
   code and revision (e.g. `{"code":"SB/30","revision":"2023-11","confidence":"high"}`).
   Paste the output into this file. I could not extract the forms' text here
   (the fonts need a real PDF engine), so this is the first real test of
   `identifyForm` on USPTO PDFs. Watch for `confidence: "low"`: one raw
   stream in sb0030.pdf contains "PTO/SB/08A (06-02)", which may or may not
   be visible text.
2. **T0.1 Button.** Install with `install.ps1`, restart, confirm the "USPTO
   Form Check" button appears in both apps.
3. **T0.2 Network.** On Acrobat Pro and PDF-XChange, confirm the manifest
   loads (diagnostic prints "Manifest: schema 1 ..."). On free Reader,
   confirm it says "NOT AVAILABLE" and the button still answers Unknown
   without an error box.
4. **Scraper from GitHub.** After merge, run Actions, "USPTO forms scraper",
   "Run workflow". The proxy here blocked uspto.gov, so the scraper has never
   fetched the pages itself; only the parsing was tested on live HTML. If
   GitHub's servers get HTTP 403, use the RUNBOOK fallback (run it on your PC).
5. **Silent IT install** (`-Silent` as SYSTEM): see RUNBOOK "Firm IT deploying silently".

## Known gaps left open on purpose

- No code-signing. Windows SmartScreen and Mark-of-the-Web will warn on a
  downloaded `.ps1`. Fine for early users; needed before firm-wide rollout.
- No auto-update of the plugin itself; the form data updates weekly.
- The verdict is a dialog, not a coloured toolbar icon (doc §8.4). Revisit
  after T0.1 shows what both apps support.
- No "open this exact PDF" link: the manifest does not store each form's
  URL yet. The Outdated dialog opens the USPTO forms page instead.
