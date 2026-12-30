# Filing Receipt Logger

A Chrome extension that turns a Patent Center filing receipt into a report email and a log entry.
It replaces "USPTO Automator" v0.3.

- `extension/` is the whole extension, with no build step. Load it unpacked from `chrome://extensions`.
- `extension/core.js` holds all the logic (work type matching, templates, CSV, backup) and is tested by `tests/filing-logger.test.mjs`.
- `extension/receipt.js` is injected into the Patent Center tab when the user clicks. If USPTO changes the receipt page, this is the file to fix.
- `test/e2e.mjs` runs the extension in Chromium against made-up receipts: `node filing-logger/test/e2e.mjs [screenshot folder]` (needs Playwright; not part of `npm test`).
- `npm run build` zips `extension/` to `dist/filing-logger/kolslaw-filing-logger.zip`.
- `extension/tokens.css` and `extension/img/` are written by `npm run brand`. Do not edit them.

## Rules

- Hours always start at 0. Never prefill or suggest a figure.
- No webhook, backend or analytics. Details leave the browser only in an email, a copy or an export the user asks for.
- Permissions stay at `activeTab`, `scripting` and `storage`. Do not add host permissions.
- Do not add a `key` to `manifest.json`: it changes the extension's ID, and people who load the folder unpacked would lose their log.

## Moving from USPTO Automator v0.3

Entries use the same storage key and fields. Replacing the files in the same folder keeps the log and
turns the saved email settings into a template. From another folder, use **Export All Data** in the old
settings and **Import a file** in the new ones.
