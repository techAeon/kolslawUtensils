# Snippet libraries

The Snippet Inserter (its own Word module, ribbon button **Snippets**) inserts text from two places today:

| Source | Where it lives | Updates |
| --- | --- | --- |
| **My snippets** | Copied into Word's add-in storage on one computer (imported `.docx` files, imported folders, saved selections) | Personal copies. Import the folder again to refresh them. A library never overwrites them. |
| **Libraries** | A folder of `.docx` files plus a `library.json` index on a web server your team controls | Always current: each insert downloads the latest file. Changes show an **Updated** badge with a note. |
| *(later)* SharePoint / OneDrive | Microsoft Graph | Not built yet. Needs a Microsoft Entra app registration and each firm's IT consent. |

Snippet text never passes through Kolslaw or any other third-party server. Word on each person's computer fetches the library straight from the address they add.

## Maintainers only edit the .docx files

Everything in `library.json` comes from the files themselves:

| What people see | Where it comes from |
| --- | --- |
| Title | The document Title property (File → Info → Properties), else the file name |
| Category | The subfolder: `Remarks/Closing.docx` is listed under "Remarks" |
| Updated date | The date Word last saved the file |
| Updated badge and version | Any change to the file's content |
| "What changed" note | The **Comments** property. Update it whenever you change the snippet |
| Retired | A line `Retired: reason` in Comments, or deleting the file |
| Replacement | A line `Replaced by: New closing` (file name or title) in Comments |
| Search tags | The **Tags** (Keywords) property, separated by commas |

Write placeholders as `{{Name}}` anywhere in a snippet, for example `{{Client}}` or `{{Examiner}}`. Word asks for each one on insert and keeps the snippet's formatting. `{{Date}}` and `{{Year}}` fill themselves; `{{ClaimStatus}}` is left for the Claim Status button.

## Build the index automatically

Pick the one that matches where the folder lives. Each rebuilds `library.json` from the `.docx` files, so nobody edits it by hand.

- **GitHub repository.** Copy [`snippet-library-templates/build-snippet-library.yml`](snippet-library-templates/build-snippet-library.yml) to `.github/workflows/` and set the folder and library name at the top. Every push that changes a `.docx` rebuilds and commits `library.json`. Add the library in Word with the normal `github.com/.../blob/main/snippets/library.json` link. A public repository makes the snippets public; private GitHub repositories are not supported.
- **Netlify site** (for example kolslaw.com). Use the build command and header in [`snippet-library-templates/netlify.toml`](snippet-library-templates/netlify.toml). Each deploy rebuilds the index. Without a committed `library.json`, version numbers stay at 1, but the Updated badge still works because it compares content.
- **Firm intranet or file server with no build step.** Open [utensils.kolslaw.com/snippet-library/](https://utensils.kolslaw.com/snippet-library/), choose the folder, and save the `library.json` it produces into the folder. It runs in your browser and uploads nothing. If the folder already has a `library.json`, version numbers continue from it.
- **Command line.** `node scripts/snippet-library.mjs <folder> --name "Firm snippets"` from a checkout of this repository (Node 20 or later, no install). `--check` exits 1 if `library.json` is out of date.

## Hosting requirements

Any static HTTPS server works. The server must let the add-in read the files by sending this header for the folder:

```
Access-Control-Allow-Origin: https://utensils.kolslaw.com
```

`raw.githubusercontent.com` already does. On IIS, Apache or nginx, add it for the snippet folder. If the intranet asks for the user's Windows sign-in, also send `Access-Control-Allow-Credentials: true`; the add-in then retries with the user's sign-in. An intranet address works even though Kolslaw cannot reach it, because each person's Word fetches it from inside the firm network.

## Text snippets in the index

Short snippets can also live in `library.json` itself, with no `.docx`. The builder keeps them as they are, so these are the one case where you edit the index by hand (bump `version` and `updated` when you change one).

```json
{"id": "fees/deposit-account", "title": "Fee authorization", "category": "Fees", "version": 2,
 "updated": "2026-12-09", "note": "Now covers extension fees.",
 "text": "The Director is hereby authorized to charge any fees ... to Deposit Account No. {{DepositAccount}}."}
```

`text` takes a small Markdown subset: blank line between paragraphs, `**bold**`, `*italic*`, `++underline++`, `~~strike~~`, `# Heading`, and `- ` or `1. ` lists.

## Index format (`kolslaw-snippets/1`)

| Field | Meaning |
| --- | --- |
| `name`, `updated` | Library name shown in the pane; date of the last change |
| `snippets[].id` | Stable id from the file path. Renaming or moving a file gives it a new id and retires the old one |
| `title`, `category`, `description`, `tags` | Shown in the list and used by search |
| `file` | Path of the `.docx`, relative to `library.json` (HTTPS only, 4 MB max) |
| `text` | Markdown text, instead of `file` |
| `preview`, `hash` | Plain-text preview and content fingerprint |
| `version`, `updated`, `note` | Change tracking shown to users |
| `retired`, `replacedBy` | Retirement |
| `type` | `content` (default). Reserved for later kinds, such as `instruction` snippets that an assistant applies to the document, or roles in an Office Action response builder. Set it with a `Type: instruction` line in Comments. This version lists only `content` snippets |

The Kolslaw sample library is in [`site/snippets/`](../site/snippets/) and is served at `https://utensils.kolslaw.com/snippets/library.json`.
