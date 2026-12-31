# Filing Receipt Logger

A Chrome extension that turns a Patent Center filing receipt into a report email, a log entry and a row in an Excel ledger.
It replaces "USPTO Automator".

- `extension/` is the whole extension, with no build step. Load it unpacked from `chrome://extensions`.
- `extension/core.js` holds all the logic (work type matching, templates, CSV, backup, duplicate check, quarter summary, ledger layout) and is tested by `tests/filing-logger.test.mjs`.
- `extension/receipt.js` reads the receipt or payment page. If USPTO changes either, this is the file to fix.
- `extension/watch.js` remembers receipts automatically, only when the user turns that on in Settings.
- `extension/ledger.js` keeps the Excel file in step with the log, and `extension/xlsx.js` reads and writes `.xlsx`.
- `test/e2e.mjs` runs the extension in Chromium against made-up receipts: `node filing-logger/test/e2e.mjs [screenshot folder]` (needs Playwright; not part of `npm test`).
- `npm run build` zips `extension/` to `dist/filing-logger/kolslaw-filing-logger.zip`.
- `extension/tokens.css` and `extension/img/` are written by `npm run brand`. Do not edit them.

## Rules

- Hours always start at 0. Never prefill or suggest a figure.
- No webhook, backend or analytics. Details leave the browser only in an email, a copy or an export the user asks for.
- Required permissions stay at `activeTab`, `scripting` and `storage`. Access to patentcenter.uspto.gov is optional, off by default, and asked for only by the **Payment page** setting. Do not add others.
- Do not add a `key` to `manifest.json`: it changes the extension's ID, and people who load the folder unpacked would lose their log.

## Excel ledger

Created under Settings, Filing log, and updated after every change. The layout follows a quarterly case list: one sheet per
quarter (case, date filed, formal or substantive, type of work, hours, then the filing details), then Totals (with the quarter's target hours) and Key.
Each work type's short name and kind, set in Settings, fill the **Type of Work** and **Formal/Substantive** columns.

- Rows added in Excel are read back into the log. Edits to rows the extension wrote are not: change those in the log.
- The whole file is rewritten each time, so extra columns, sheets and formatting are lost. The About sheet says so.
- If Chrome withholds permission or the file is open in Excel, the entry is still logged and the popup offers a retry.
- The log page shows whether the file can be reached. Chrome does not give extensions a file's path or let them open its folder, so the status opens the workbook only if the user saves its OneDrive or SharePoint address. Otherwise it leads to the ledger settings, never to a file window.
- v0.4 ledgers are imported but never written to.

## Moving from USPTO Automator (v0.3 or v0.4)

Replacing the files in the same folder keeps the log and turns the saved email settings into a template.
From another folder, use **Import a file** in Settings, Backup and import, with the old JSON export (v0.3: Settings, Export All
Data; v0.4: the dashboard) or v0.4's Excel ledger, which `extension/xlsx.js` reads.

- v0.4 `actualHours` become the hours. Payment references are kept and shown. Bonus credit, complexity and file names stay with the entry, in backups and on their own sheet in the ledger, but are not shown in the extension.
- Entries voided in v0.4 are kept, left out of every total, and listed under **Voided in USPTO Automator** in the log's hours filter.
- v0.4 quarterly hour targets are imported. Its bonus credit targets and audit history are not.
