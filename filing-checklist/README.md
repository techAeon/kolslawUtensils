# Filing Checklist

A Chrome extension that checks what is being uploaded in Patent Center against an editable checklist.

- `extension/` is the whole extension, with no build step. Load it unpacked from `chrome://extensions`.
- `extension/lists.js` holds the built-in checklists. Check the rules it cites when USPTO practice changes.
- `npm run build` also publishes those as `/filing-checklist/standard.json`, a Word file and a readable list on the site page. Set `UPDATED` in `lists.js` when you change them: people who follow the standard checklists only take a newer date. `extension/standard.js` fetches it, off until the user turns it on.
- `extension/core.js` holds the logic (word matching, detection, import) and is tested by `tests/filing-checklist.test.mjs`.
- `extension/master.js` reads checklists out of a firm's Word file and writes the Word file to start from. `extension/firm.js` links that file and keeps it up to date.
- `extension/page.js` runs in Patent Center. If uploads stop being noticed after a USPTO redesign, this is the file to fix.
- `test/e2e.mjs` runs the extension in Chromium against made-up pages: `node filing-checklist/test/e2e.mjs [screenshot folder]` (needs Playwright; not part of `npm test`).
- `npm run build` zips `extension/` to `dist/filing-checklist/kolslaw-filing-checklist.zip`.
- `extension/tokens.css` and `extension/img/` are written by `npm run brand`. Do not edit them.

## Rules

- Never fill in, click or submit anything in Patent Center, and never open an uploaded file.
- No backend or analytics. Standing site access stays at patentcenter.uspto.gov. When a user links a firm file by web address, Chrome asks for that one site.
- The firm's file is only read. It never overwrites a user's own checklists: an edited built-in list or a copy of a firm list stays, and the user is told when the firm's changes.
- Never say a filing is complete or ready. The panel only reports what is ticked.
- No fee amounts in the checklists: they go stale.

## The firm's Word file

Each heading, or outline entry with entries under it, is a checklist. What is under it are the items, and
anything deeper becomes the item's note. A section that only groups filings ("Office Actions") is recognised by
the filings in it. An item is optional if it starts with "Optional:" or "If", or says "(if needed)" or similar.
Known filings and documents get their matching words from the built-in lists. These labels override that:
"Pick when:" under a checklist, and "Files named:", "Or:" and "Note:" under an item. The easiest start is
**Get a Word file to start from** on the checklists page.

A picked file is remembered as a file handle, so it can live on a shared or synced drive. Chrome may want one
click after a restart before it lets the extension read the file again; until then the last copy is used.

## How it reads the page

USPTO does not publish the page's structure, and this was built without access to a signed-in filing. So
`page.js` looks for text that is a file name, reads the row around it for the description, and also notes the
names of files the user picks or drops. It has been tested on made-up pages only. Known gap: a DOCX that
Patent Center splits into specification, claims and abstract is only matched to all three if those words are
in the same row as its name.
