# RUNBOOK — Kolslaw USPTO Form Status Checker

For the maintainer (a lawyer with amateur-programmer time budget). Each
section is a symptom → what happened → what to do.

---

## "The form data is out of date" (users report it, or a GitHub issue appeared)

The scheduled scraper failed or refused to publish. Its exit codes:

| Exit | Meaning | Your move |
|---|---|---|
| 2 | Codes vanished from USPTO pages; they were **retained** in the manifest and listed in the issue | Check each code on uspto.gov. Really gone? Delete its entry from `manifest.v1.json` by hand, commit. Still there? The parser missed it → treat as exit 3. |
| 3 | Safety rail: too few forms parsed, or schema invalid. **Nothing was published**; the old manifest stays live | USPTO changed their page structure. See "Fixing the parser" below. |
| 4 | Could not fetch the USPTO pages | Usually transient. Re-run the workflow manually (Actions → USPTO forms scraper → Run workflow). If it persists, check whether the URLs in `scraper/src/index.js` moved, or whether USPTO is blocking GitHub's servers (the log will show HTTP 403). If it is a block, see "USPTO blocks the scraper" below. |

Users are never broken during any of this: the client shows "form data may be
out of date" after 30 days and otherwise keeps working.

## Fixing the parser (USPTO changed their page)

1. The issue's log names the page that failed (each page has its own floor).
   - Main page (https://www.uspto.gov/patents/apply/forms): open it in a
     browser, select-all, copy, paste over
     `scraper/test/fixtures/forms-page-after-2012.txt`. Parser: `parsePage`.
   - Pre-2012 page (https://www.uspto.gov/patents/apply/forms/pre-2012-forms):
     save the page (Ctrl+S, "HTML only") over
     `scraper/test/fixtures/forms-page-pre-2012.html`. Parser:
     `parsePre2012Page`. Its layout is a table: code, fillable PDF, YYYY/MM,
     title.
2. `npm test` — the scraper tests now show you exactly what broke.
3. The fix is almost always in `scraper/src/parse.js`, usually only the
   `DATE_LINE` or `CODE_LINE` regex at the top. The file's header comment
   explains the parsing strategy.
4. Green tests → commit → manually run the workflow → confirm the issue
   auto-resolves (close it).

## "The plugin doesn't appear in Acrobat / PDF-XChange"

- Folder-level scripts must be in the right directory — run
  `installer/install.ps1` again and read what it prints.
- Acrobat: Edit → Preferences → JavaScript → "Enable Acrobat JavaScript"
  must be ON.
- Enterprise machines: IT may have disabled folder-level scripts by policy
  (Acrobat's `bEnableJS`/privileged locations). That's their call; the tool
  has no workaround by design.

## "It says Unknown for everything"

Expected whenever the manifest can't be fetched: free Reader (no `Net.HTTP`),
offline, corporate network blocking kolslaw.com, or the manifest URL is down.
Check `https://utensils.kolslaw.com/uspto-forms/manifest.v1.json` in a
browser. If it can't be fetched the plugin falls back to its built-in list
(and says so in the popup), so "Unknown for everything" now means the built-in
list is missing or very old: refresh `data/manifest-snapshot.json` (README,
`npm run snapshot`, or the live-check artifact), rebuild, release. Run
`kolslawDiagnose(this)` in the JS console (Ctrl+J) to see per-page codes and
which list was used.

## "It called a current form Outdated" (the serious one)

1. Open uspto.gov and check the code's row: does the "Updated" column match
   the revision printed on the form?
2. If USPTO's page shows a newer revision but the linked PDF is unchanged
   (their page and file disagree), download the PDF from the page and read
   the revision printed in its corner. The PDF wins; fix the manifest entry
   by hand and note it in the commit message.
3. Check the pre-2012 page too: a code can be listed there at an older
   revision, and the manifest's `listed` array should hold both.
4. Genuine false positive → fix the manifest entry by hand, commit, and add
   the form's text as a fixture with a test so it can't regress.

## Releasing a new plugin version

```bash
cd uspto-form-checker
npm test && node build.js
# -> ../site/uspto-forms/kolslaw-uspto-form-checker.js (this file IS the release)
```
Bump `version` in `package.json` first; the build stamps it into the file
header. Commit and merge; Netlify publishes it at
utensils.kolslaw.com/uspto-forms/. Users re-run `install.ps1` to update
(the plugin does not update itself; the form DATA updates weekly on its own).

## "A user says the button gave a wrong answer"

Ask them to open the form, press Ctrl+J (JavaScript console), type
`kolslawDiagnose(this)` and press Enter, then send you the output. It shows
the text the plugin extracted, the code and revision it found, and whether
the manifest loaded. That tells you whether to fix the glue (bad text), the
core (bad decision) or the manifest (bad data).

## USPTO blocks the scraper

uspto.gov sits behind a bot filter. If GitHub's servers get HTTP 403 every
week, the fallback is to run the scraper on your own PC, where the pages
load normally:

```bash
cd uspto-form-checker
npm run scrape     # writes ../site/uspto-forms/manifest.v1.json
git add ../site/uspto-forms/manifest.v1.json && git commit -m "chore: refresh USPTO forms manifest" && git push
```

## Firm IT deploying silently

`install.ps1 -Silent` installs for the user who runs it. Deployment tools
that run as SYSTEM install into SYSTEM's profile, which does nothing. IT
should run it in the user's context (a logon script), or copy
`kolslaw-uspto-form-checker.js` into the machine-wide Acrobat folder
(`<Acrobat install>\Acrobat\Javascripts`) or PDF-XChange's
`%PROGRAMFILES%\PDF-XChange\PDF Editor\JavaScripts`.

## Things you must never do

- Never add a "retired"/"withdrawn" state or any editorial status judgment.
  The manifest records what USPTO lists; absence = Unknown. (History: an
  early draft mislabeled the live SB/453 this way. Doc §4/§16.)
- Never let the OMB corner date influence a verdict.
- Never collapse the pre-2012 listings into the main-page ones. A form that
  matches the pre-2012 page's revision is usable for older applications.
- Never publish a manifest that fails validation — the rails exist so a bad
  scrape degrades gracefully instead of lying to users.
