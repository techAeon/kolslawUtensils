# AppSource submission: Patent Claim Amendment Converter

Everything needed to list the TC Converter module (`manifests/tc-converter.xml`) in Microsoft AppSource.
Paste the text below into Partner Center. Limits are from Microsoft's listing guidance and the
commercial marketplace certification policies (sections 100, 1100 and 1120), checked December 2026.

## What Kieran still has to do

1. Create the Partner Center account and enroll in the Microsoft 365 and Copilot program. The
   publisher name must be **Kolslaw**, because the manifest's `ProviderName` is `Kolslaw` and
   reviewers reject a mismatch. (If the account has to be "Kolslaw, P.C.", change `ProviderName`
   in `site/manifest.template.xml` to match.)
2. Reserve the name **Patent Claim Amendment Converter**. It must match the manifest `DisplayName`.
3. Merge the pull request so these URLs are live (reviewers fail broken links):
   - Support: https://utensils.kolslaw.com/support/
   - Privacy: https://utensils.kolslaw.com/privacy/
   - Terms (EULA): https://utensils.kolslaw.com/terms/ (or tick Microsoft's standard contract instead)
4. Review the privacy policy and terms as counsel. They are drafts: check the entity name, add a
   governing-law clause if you want one, and confirm feedback@kolslaw.com is the right contact.
5. Validate the built manifest with the same service AppSource uses (it is blocked from the build
   container): `npx office-addin-manifest validate -p dist/manifests/tc-converter.xml`
6. Test every button in Word on Windows, Word on Mac and Word on the web, in Edge, Chrome, Firefox
   and Safari (policy 1120.3), including on a touch screen with no keyboard.
7. Take the screenshots listed below in real Word and upload the package
   (`dist/manifests/tc-converter.xml` from a production build).

## Offer setup

| Field | Value |
|---|---|
| Offer type | Office add-in (Word) |
| Pricing | Free. No in-app purchases, no external service required |
| Products | Word |
| Platforms | Windows, Mac, Web. Leave iPad off until it has been tested there |
| Languages | English (United States) |
| Cryptography | No (the add-in does not call, contain or use cryptography itself; HTTPS is handled by Office) |
| Categories | Productivity; Document management (or the nearest legal category Partner Center offers) |
| Industries | Legal / Professional services |
| Search keywords | patent, USPTO, claim amendment, tracked changes, 37 CFR 1.121 |
| Support URL | https://utensils.kolslaw.com/support/ |
| Privacy URL | https://utensils.kolslaw.com/privacy/ |
| EULA | https://utensils.kolslaw.com/terms/ |

## Name (max 50, recommended 30)

Patent Claim Amendment Converter

(32 characters. No "free", no brand in the title per policy 1100.7; Kolslaw shows as the publisher.)

## Summary (max 100)

Turn Word tracked changes into USPTO claim amendment markup and check claim status labels.

(90 characters.)

## Description (HTML, paste as is)

```html
<p>Patent Claim Amendment Converter turns Word tracked changes into USPTO amendment markup in one click, and back again. Draft your claim amendments the way you already edit, with Track Changes on, then convert them to underlined additions and struck-through or double-bracketed deletions ready for a response to an Office action.</p>
<p><b>What it does</b></p>
<ul>
<li><b>Convert Changes</b> converts the selection or the whole claim listing between Word tracked changes and USPTO markup. When a document has both, you choose the direction.</li>
<li><b>Check Statuses</b> checks that every claim is listed once and in order, and that each status identifier (Original, Currently Amended, Previously Presented, Cancelled, Withdrawn, New) matches the claim's markup under 37 CFR 1.121(c). It offers one-click fixes.</li>
<li><b>Claim Status</b> writes the claim status paragraph for your remarks, for example "Claims 1–3 and 7 are amended. Claims 5 and 6 are cancelled." It fills a placeholder in your firm's template or copies the paragraph.</li>
<li><b>Clean Preview</b> shows the clean claim set and pushes it to a new document, with statuses updated for the next response or without them for an allowed claim set.</li>
<li><b>All Claims as Markdown</b> copies the marked-up claims as Markdown, with additions in bold and deletions struck through, for email and notes.</li>
</ul>
<p><b>Built for patent practitioners</b></p>
<p>Made by a patent practitioner for attorneys, agents and paralegals who prepare amendments before the United States Patent and Trademark Office. Choose double brackets or strikethrough for short deletions, and set your own headings and claim status wording.</p>
<p><b>Your documents stay in Word</b></p>
<p>The add-in works on your document inside Word. It never sends document or claim text to us or anyone else. No account or sign-in is needed, and it is free to use.</p>
<p>Works in Word for Microsoft 365 on Windows and Mac, Word 2021 or later, and Word on the web. It is a drafting aid, not legal advice: review every result before you file.</p>
```

## Notes for certification (paste into "Notes for certification")

```
No account, sign-in, licence key or external service is needed. The add-in is free and does not send document content anywhere.

After install, the Home tab shows a "TC Converter" group.

Set up: open a blank document and type three paragraphs:
  Listing of the Claims
  1. (Original) A device comprising a sensor and a housing.
  2. (Original) The device of claim 1, wherein the housing is sealed.

Test 1, tracked changes to USPTO markup: turn on Review > Track Changes, delete "sensor" in claim 1 and type "detector". Turn Track Changes off. Select the three paragraphs and choose Home > TC Converter > Convert Changes.
Expected: the tracked changes are gone; "sensor" is struck through and "detector" is underlined.

Test 2, Check Statuses: choose Check Statuses.
Expected: a notice reports 1 status issue: claim 1 has edits under (Original).

Test 3, Clean Preview: choose Clean Preview. The pane shows the clean claims and the claim 1 issue with a fix. Apply the fix.
Expected: claim 1 now reads "(Currently Amended)". Choose "Push to new document": a new document opens with the clean claims.

Test 4, Claim Status: back in the first document choose Claim Status.
Expected: a paragraph such as "Upon entry of this amendment, claims 1 and 2 are pending. Claim 1 is amended." is copied (Word may show a small window with a Copy button).

Test 5, back to tracked changes: select the claims and choose Options > → Tracked Changes.
Expected: the markup becomes Word tracked changes again.

Test 6, Markdown: choose All Claims as Markdown.
Expected: the claims are copied with **detector** and ~~sensor~~.

Support: https://utensils.kolslaw.com/support/  Contact: feedback@kolslaw.com
```

## Images

- Logo: PNG, square, 216 to 350 px. Use `site/assets/brand/png/tc-converter-icon-128.png`
  re-rendered at 300 px (`tcApp(300)` in `scripts/brand/build-brand.mjs`), or ask for it.
- Screenshots: 1 to 5 PNGs at 1280 x 720, showing real (made-up or published) claims, no client data:
  1. Tracked changes before and after Convert Changes, side by side. Caption: "Tracked changes to USPTO markup in one click".
  2. Check Statuses notice with a fix. Caption: "Catch status labels that don't match the markup".
  3. Clean Preview pane beside the document. Caption: "Push a clean claim set to a new document".
  4. Claim Status paragraph filled into a template. Caption: "Write the claim status paragraph for you".
- Optional video: YouTube or Vimeo only.

## Manifest check against AppSource rules

| Rule | Status |
|---|---|
| Unique add-in ID; updates reuse it | OK: `ac02ec34-…`, kept in `site/modules.json` |
| `ProviderName` matches Partner Center publisher | Must be **Kolslaw** in Partner Center |
| `DisplayName` matches listing name | OK after this PR: Patent Claim Amendment Converter |
| `Description` ≤ 250 characters, close to listing | OK: module-specific, 193 characters |
| `IconUrl` 32 x 32, `HighResolutionIconUrl` 64 x 64 (mandatory) | Fixed: was the 80 px file, now `icon-tcapp-64.png` |
| `SupportUrl` is a real support page | Fixed: was the install page, now `/support/` |
| Default task pane is the module's own page | Fixed: was the Claim Tools page the module doesn't include, now `converter.html` |
| All URLs HTTPS, Office.js from the Microsoft CDN | OK (tested) |
| Latest released manifest schema (add-in only 1.1) | OK |
| Task pane add-ins support add-in commands | OK: ribbon group on Home |
| Function commands always call `event.completed()` | OK: `word/commands.js` uses `finally` |
| Requirement set matches APIs used | OK: WordApi 1.4; WordApi 1.6 and DialogApi 1.2 calls are guarded with `isSetSupported` |
| Pop-ups only on user action | OK: dialogs open only from a button |
| Version increments on every resubmission | Bump `<Version>` in `site/manifest.template.xml` each time |
| Works on web and Mac, touch-only, four browsers | To test in real Word (step 6 above) |
| No "beta"/unfinished UI in the add-in or listing | Listing text has none; site hub labels are fine |
| No up-sell to services outside the Marketplace in the listing | Listing text does not promote the firm |

Sources: [listing guidance](https://learn.microsoft.com/en-us/partner-center/marketplace-offers/create-effective-office-store-listings),
[publishing checklist](https://learn.microsoft.com/office/dev/store/checklist),
[certification policies](https://learn.microsoft.com/en-us/legal/marketplace/certification-policies),
[common validation errors](https://devblogs.microsoft.com/microsoft365dev/top-5-appsource-validation-errors-for-office-add-ins-submissions/).
