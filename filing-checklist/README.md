# Filing Checklist

A Chrome extension that checks what is being uploaded in Patent Center against an editable checklist.

- `extension/` is the whole extension, with no build step. Load it unpacked from `chrome://extensions`.
- `extension/lists.js` holds the built-in checklists. Check the rules it cites when USPTO practice changes.
- `extension/core.js` holds the logic (word matching, detection, import) and is tested by `tests/filing-checklist.test.mjs`.
- `extension/page.js` runs in Patent Center. If uploads stop being noticed after a USPTO redesign, this is the file to fix.
- `test/e2e.mjs` runs the extension in Chromium against made-up pages: `node filing-checklist/test/e2e.mjs [screenshot folder]` (needs Playwright; not part of `npm test`).
- `npm run build` zips `extension/` to `dist/filing-checklist/kolslaw-filing-checklist.zip`.
- `extension/tokens.css` and `extension/img/` are written by `npm run brand`. Do not edit them.

## Rules

- Never fill in, click or submit anything in Patent Center, and never open an uploaded file.
- No backend or analytics. Site access stays at patentcenter.uspto.gov.
- Never say a filing is complete or ready. The panel only reports what is ticked.
- No fee amounts in the checklists: they go stale.

## How it reads the page

USPTO does not publish the page's structure, and this was built without access to a signed-in filing. So
`page.js` looks for text that is a file name, reads the row around it for the description, and also notes the
names of files the user picks or drops. It has been tested on made-up pages only. Known gap: a DOCX that
Patent Center splits into specification, claims and abstract is only matched to all three if those words are
in the same row as its name.
