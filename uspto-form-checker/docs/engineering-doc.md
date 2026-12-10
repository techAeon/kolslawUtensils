> **Update 2026-12-10 (Kieran):** the printed "Approved for use through" date
> now decides first. Not yet passed = Current (no network); passed + newer
> revision listed = Outdated; passed + still newest = Current with a note;
> passed + nothing newer known = Unknown and fetch the live list. This
> replaces the rule below that the OMB date never changes state. The plugin
> is also local-first (saved list, then built-in list, then kolslaw.com).
> See `core/src/status-evaluator.js` and the README.

# USPTO Form Status Checker — Engineering Specification

**Owner:** Kolslaw, P.C.
**Status:** v0.2 built; Phase 0 (real Acrobat / PDF-XChange) not yet run.

> **December 2026 update.** This spec was written in July 2026. Checking the
> build against the live USPTO pages on 2026-12-09 changed three things, and
> where this document and the code disagree, the code and
> `docs/VERIFICATION.md` are right:
> 1. The pre-2012 page is `https://www.uspto.gov/patents/apply/forms/pre-2012-forms`
>    and has a different layout (code first, `YYYY/MM` dates), so it has its
>    own parser and its own safety floor.
> 2. A code can be listed on BOTH pages at different revisions. The manifest
>    now keeps every listed revision (`listed`), and "current" means "matches
>    any listed revision". §7.3 row 4/5 are updated in the code.
> 3. The manifest is served from `https://utensils.kolslaw.com/uspto-forms/manifest.v1.json`.
>    `currentUrl`, `ombNumber` and `ombExpiry` were never implemented in the
>    manifest; the OMB data is read from the open PDF instead.
**Audience (two):**
1. **Implementers** — an agentic programming team building v1.0 and v1.1.
2. **Maintainer** — one lawyer / amateur programmer who will own this long-term.

Everything in this document is written so that an implementer can build it without further clarification *and* the maintainer can keep it alive without help. Where those two goals conflict, **maintainability wins**: prefer fewer moving parts, boring technology, and explicit documentation over cleverness.

---

## 0. How to use this document

This spec is structured for a phased, test-driven agentic workflow (brainstorm → plan → TDD implementation). Each work item in **§13 Implementation plan** is a discrete, independently testable unit with explicit acceptance criteria. Build them in order; do not start a phase until the previous phase's acceptance criteria pass.

**Two hard rules for every implementer:**

- **Rule A — Pure core, thin glue.** All decision logic (is this a USPTO form? which form? is it current?) lives in plain JavaScript functions that take inputs and return outputs, with **no dependency on the Acrobat/PDF-XChange runtime**. The PDF-app-specific code ("glue") only extracts strings from the open document, calls the pure core, and paints the result. This is what lets us unit-test on Node without a PDF viewer, and it is what lets one person reason about the code later.
- **Rule B — Code is not data.** The list of current USPTO forms is **data**, fetched at runtime from a manifest (see §6). It is never hardcoded into the shipped script. Changing which forms are current must never require shipping a new installer.

---

## 1. Product summary

A free utility that, when a user opens a PDF in Adobe Acrobat (Pro/Standard) or PDF-XChange Editor, tells them whether the open document is a **current** USPTO form or a **superseded/expired** one, via a toolbar icon with a clear alert state and tooltip. No accounts, no login, no document content ever leaves the machine.

The product checks **two distinct things** and must never conflate them in its UI (see §4):
- **OMB expiration:** the OMB control number + expiration date printed on the form.
- **Supersession:** whether USPTO currently publishes a newer version of that form number.

---

## 2. Scope

### In scope (v1.0)
- Single Acrobat-JavaScript codebase running in **Acrobat Pro/Standard** and **PDF-XChange Editor** (both implement the Acrobat JS API).
- Toolbar button with three states: **Current / Outdated / Unknown** (see §8).
- Embedded-data check (OMB date parsing) that works fully **offline** and in **free Reader**.
- Online supersession check via a fetched JSON manifest, when network + a paid app are available.
- Windows MSI installer that copies the script + assets into the correct folder-level locations.
- Honest disclaimer surfaced in the UI and on the download page.

### In scope (v1.1)
- Central scraper (GitHub Action) that regenerates the manifest from USPTO's forms page on a schedule and commits it / opens a PR.

### Explicitly out of scope (state this; do not silently assume)
- macOS installer (the JS core is cross-platform; only the installer is Windows-first). Note as a future item.
- Free Acrobat **Reader** network features — Reader cannot make `Net.HTTP` requests; it gets embedded-data-only mode.
- Mobile (Acrobat JS automation does not run on iOS/Android).
- Any server-side component, account system, or telemetry.

---

## 3. Technology decisions (ADR-style)

Each decision records the choice, why, and what was rejected. Implementers must not silently deviate; if a decision turns out to be wrong, update this section in the same PR.

### ADR-1 — Extension model: Acrobat JavaScript folder-level scripts
**Decision:** Build one codebase as Acrobat JavaScript "folder-level scripts" (`.js` files placed in the app's JavaScripts folder, registering a toolbar button via `app.addToolButton`).
**Why:** It is the only model that (a) targets both Acrobat *and* PDF-XChange Editor from a single codebase, because PDF-XChange implements the same Acrobat JS API; (b) is plain text — trivial to install, read, diff, and maintain by one person; (c) is cross-platform (Win/Mac) for the script itself.
**Rejected:**
- *C++ Acrobat SDK plugin* — heavyweight build toolchain, requires special signing, Acrobat-only, not maintainable by an amateur.
- *UXP plugin* — Acrobat's UXP support is not mature; not a safe base for v1.
- *Document-level scripts* — would require modifying each PDF; wrong model entirely and a security non-starter.

### ADR-2 — Code/data split via a fetched manifest
**Decision:** The set of "current" USPTO forms is a versioned static JSON file (the **manifest**, §6) hosted on Kolslaw's static site (Netlify). Clients fetch it; they never scrape USPTO directly.
**Why:** Avoids every client breaking at once when USPTO changes its page; lets the maintainer fix "the data" centrally without shipping installers; avoids pointing thousands of client requests at USPTO. A static file is not a "server" — it preserves the no-backend privacy posture.
**Rejected:** *Client-side scraping of USPTO* (the original plan) — fragile, un-fixable without a new installer, and leaks every user's traffic to USPTO.

### ADR-3 — Network is optional and gated
**Decision:** All network access goes through a single trusted function. If it is unavailable (free Reader, offline, or blocked by enterprise policy), the product silently degrades to embedded-data-only mode and shows **Unknown** for supersession rather than failing.
**Why:** `Net.HTTP.request` requires a paid Acrobat/PDF-XChange app, must be a trusted function defined at folder level (`app.beginPriv()/endPriv()`), and is commonly disabled in locked-down firm environments. The product must remain useful without it.

### ADR-4 — No installer auto-update; manifest stays fresh instead
**Decision:** The installer does not self-update. Code is intentionally stable. Only the manifest changes frequently, and that needs no client action.
**Why:** Users will not run updaters for a free utility. By keeping the volatile part (form list) in fetched data, staleness of the installed code is not a correctness problem.

---

## 4. The "expired" semantics problem (read before coding any logic)

The word "expired" is dangerous here, and getting it wrong is the single biggest correctness risk in the product. Three facts govern everything below:

1. **An old revision date does NOT mean a form is outdated, invalid, or retired.** The USPTO's own forms page states this directly: the expiration date printed in the top-right corner is an OMB/Paperwork-Reduction-Act artifact and is **not** a date beyond which the form is invalid; the "Updated" column is merely when the form was last *revised*. Many forms in active use carry decade-old revision dates — e.g. PTO/SB/15A is `(07-14)` and is the **current** form; PTO/SB/453 is `(01-21)`, COVID-era, and is **still listed as current** on the live forms page. Treating age as a signal is a bug.
2. **The live USPTO forms page is the source of truth for "current."** A form is current iff its code is listed on a current USPTO forms page *and* the form's printed revision matches the revision the page lists for that code. Outdated means exactly one thing: the form's printed revision is **older than** the revision currently listed for that code. Nothing else.
3. **"Not on the page" is NOT "retired."** A code absent from the list might be genuinely withdrawn, might live on the *other* USPTO page (pre–Sept 16, 2012 forms have their own page), or might be a scraper miss. The honest, safe result for "absent" is **Unknown**, never an assertion about the form's status. (A prior draft of this spec invented a "retired/Caution" state driven by curated guesswork; that is removed, because it mislabels live forms like SB/453. Do not reintroduce editorial status judgments — report only what the page data supports.)

**Design consequence:** the alert state is derived conservatively. **The only states we ever assert positively are "Current" and "Outdated," and both require a manifest match.** Any ambiguity → **Unknown**. We never guess. A false "Outdated" is annoying; a false "Current" is a liability; a false "Retired" is both wrong and embarrassing under the firm's name.

**Critical rule — the OMB date is NEVER load-bearing for any verdict.** Current/Outdated is determined **only** by comparing the form's printed revision against the manifest's listed revision for that code. The OMB control number and expiry are, at most, tooltip detail; they never produce a Current or Outdated assertion. This also means forms that print **no** OMB number or date at all (e.g. PTO/SB/453 — its only "OMB" text is prose in the page-2 Privacy Act Statement) are handled normally, not as errors.

**Disclaimer (must appear in tooltip + download page, non-negotiable):**
> Informational only. This tool does not file anything and does not guarantee form validity. Always confirm the current form against uspto.gov before filing.

---

## 5. Architecture overview

```
┌─────────────────────────────────────────────────────────────┐
│  PDF App (Acrobat Pro/Standard  OR  PDF-XChange Editor)       │
│                                                               │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  GLUE  (Acrobat-JS, runtime-dependent, thin)          │   │
│   │   - registers toolbar button (app.addToolButton)      │   │
│   │   - on document open / button click:                  │   │
│   │       reads text + doc fields from the open PDF       │   │
│   │       calls the trusted network function (optional)   │   │
│   │       paints icon state + tooltip                      │   │
│   └───────────────┬───────────────────────────────────────┘   │
│                   │ plain strings in / verdict out             │
│   ┌───────────────▼───────────────────────────────────────┐   │
│   │  CORE  (pure JS, NO runtime deps, 100% unit-tested)    │   │
│   │   - form-identifier:  text  -> {code, revision, conf}  │   │
│   │   - revision-parser:  raw   -> "YYYY-MM"               │   │
│   │   - omb-parser:       text  -> {ombNumber, expiryDate} │   │
│   │   - status-evaluator: (formId, manifest) -> Verdict    │   │
│   └────────────────────────────────────────────────────────┘  │
└───────────────────────────────────┬───────────────────────────┘
                                     │ HTTPS GET (gated, optional)
                                     ▼
                  Static manifest JSON  (Netlify / kolslaw.com)
                                     ▲
                                     │ regenerated on schedule
        GitHub Action scraper ──reads──► BOTH uspto.gov forms pages
```

Three deliverables, each independently testable:
- **A. Core** (pure JS library) — the brain. No PDF app needed to test it.
- **B. Glue + installer** — wires the core into the two apps and ships it.
- **C. Scraper** (GitHub Action) — keeps the manifest fresh. Ships separately, on its own schedule.

---

## 6. The manifest (data contract)

This is the contract between the scraper, the host, and the client. Lock it down early; everything depends on it.

**Location:** `https://utensils.kolslaw.com/uspto-forms/manifest.v1.json` (file `site/uspto-forms/manifest.v1.json` in kolslawUtensils, published by Netlify).
**Versioning:** the filename carries the schema version (`v1`). A breaking schema change becomes `manifest.v2.json`; old clients keep reading `v1` until they are replaced.

**Canonicalization rules (the join key between form, manifest, and scraper — pin these down before anything else):**
- **`code`** is the join key, taken from the USPTO page's "Code" column (e.g. `SB/15A`, `AIA/14`, `PTOL-85`, `PTO-2038`). The form's printed number prefixes `PTO/` onto SB/AIA codes (`PTO/SB/15A`), but `PTOL-*` and `PTO-*` codes appear without that extra prefix. Normalize both the form's printed number and the page's code to one canonical `code`: uppercase; map `PTO/SB/15A` ⇄ `SB/15A`; **preserve letter suffixes** (`SB/08a`, `SB/08b`, `SB/08c` are three *different* forms — never collapse them); and keep qualifier variants distinct (`SB/08 – Patent Center` and `SB/16 - Patent Center` are their own entries, separate from the plain PDF). Document the exact normalization with a table of real examples in code.
- **Prefix coverage:** the identifier and scraper must handle at least `PTO/SB/*`, `PTO/AIA/*`, `PTOL-*` (e.g. `PTOL-85`, `PTOL-413A`), and `PTO-*` (e.g. `PTO-2038`, `PTO-2326`, `PTO-1390`, `PTO-1595`, `PTO-2042a`). The known-prefix list is data; adding a prefix should be a one-line change.
- **`currentRevision`** is a *normalized* token, not free text. USPTO prints revisions inconsistently (`(07-14)` on the form, `07/2014` in the page's "Updated" column). Parse all known formats to canonical **`YYYY-MM`** (here, `2014-07`). Matching compares canonical tokens only, never raw strings.

**Schema (documented inline so the maintainer can edit by hand if ever needed):**

```jsonc
{
  "schemaVersion": 1,
  "generatedAt": "2026-06-05T00:00:00Z",   // when the scraper last ran (UTC)
  "sources": [                              // BOTH USPTO form pages — see note below
    "https://www.uspto.gov/patents/apply/forms",                 // filed on/after 2012-09-16
    "https://www.uspto.gov/patents/apply/forms/pre-2012-forms"   // filed before 2012-09-16
  ],
  "forms": [
    {
      "code": "SB/15A",                     // canonical join key (see rules above)
      "title": "Certification of Micro Entity Status (Gross Income Basis)",
      "currentRevision": "2014-07",         // canonical YYYY-MM — newest MAIN-page revision
      "listed": [                           // EVERY revision USPTO lists, per page (added Dec 2026)
        { "revision": "2014-07", "page": "post-2012" },
        { "revision": "2014-07", "page": "pre-2012" }
      ]
    },
    {
      "code": "SB/453",                      // COVID-era, listed as current — NOT "retired"
      "title": "Cert. & Request to Suspend 37 CFR 1.55(f)/(g) — COVID-19",
      "currentRevision": "2021-01",
      "listed": [{ "revision": "2021-01", "page": "post-2012" }]
    }
    // ... one entry per code listed on the USPTO pages. A code may appear under several
    // category headings on the page (e.g. SB/16, SB/451, SB/09, AIA/22p); the scraper
    // dedupes to ONE entry per code.
  ]
}
```

> **There is no `status` field, by design.** The manifest is a flat list of *currently listed* forms with their current revision. Presence ⇒ current; the only negative signal the product ever produces is "this code's printed revision is older than the listed revision" (Outdated) or "this code isn't in the list" (Unknown — never "retired"). Do not add editorial status fields; they invite the SB/453 mislabeling.

> **Two source pages (important):** USPTO splits forms across a page for applications filed **on/after** Sept 16, 2012 and a separate page for those filed **before**. A code absent from one page may be present on the other. The scraper must cover both `sources`; the client treats absent-from-manifest as Unknown, not Outdated.

**Client robustness requirements when consuming the manifest:**
- Validate `schemaVersion === 1`; if not, treat the manifest as unusable → Unknown mode (do not crash).
- Treat `generatedAt` older than **30 days** as "stale": still use it, but the tooltip must say "form data may be out of date." This protects users if the scraper silently dies.
- Never trust manifest fields to be present; missing field → Unknown for that dimension.
- Code not in the list → **Unknown** with a helpful reason ("not found in current USPTO lists — verify on uspto.gov"). Never an assertion that the form is withdrawn.

---

## 7. Core modules (pure JS — build & test these first)

All core modules are plain functions exported from a single library, written to run unchanged on Node (for tests) and inside the Acrobat JS interpreter (which is ECMAScript; avoid Node-only and browser-only APIs — no `require` at runtime, no `fetch`, no DOM). Bundle to a single `.js` at build time.

### 7.1 `omb-parser`
`parseOmb(documentText: string) -> { ombNumber: string|null, expiryDate: string|null }`
- Extracts the OMB control number and the printed approved-through/expiration date **only** when they appear as a real control-number construct: match the USPTO pattern `0651-NNNN` paired with an explicit "Approved for use through …" / "Expires …" phrase. **Do not** match on the bare word "OMB" — it appears in the Privacy Act Statement boilerplate (e.g. on PTO/SB/453) and would false-positive a naive grep.
- **Absent OMB data is the normal case, not an error:** many forms print neither number nor date. Return `{ null, null }` cleanly; never throw.
- Date output is canonical ISO `YYYY-MM-DD`, or `null`. Tolerate the several formats USPTO has used.
- Pure string work. Unit-tested with real captured fixtures including a no-OMB form (see §11).

### 7.1a `revision-parser`
`parseRevision(raw: string) -> string|null`  (canonical `YYYY-MM`)
- Parses every revision format USPTO uses — `(01-21)`, `01/2021`, `01-2021`, `2021-01` — to canonical `YYYY-MM`. This token is the load-bearing comparison for supersession, so it must be exhaustively tested.
- Unknown/unparseable → `null` (evaluator downgrades to Unknown rather than guessing).

### 7.2 `form-identifier`
`identifyForm(documentText: string, docFields: string[]) -> { formNumber: string|null, revision: string|null, confidence: "high"|"low"|"none" }`
- Recognizes USPTO codes across all prefixes (`PTO/SB/*`, `PTO/AIA/*`, `PTOL-*`, `PTO-*`) and **normalizes to the canonical `code` key** per §6 (so `PTO/SB/15A` and `SB/15A` resolve identically), **preserving letter suffixes** (`SB/08a` ≠ `SB/08b` ≠ `SB/08c`) and qualifier variants (`SB/08 – Patent Center`). Also extracts the raw revision marker (e.g. `(07-14)`) and runs it through `revision-parser`.
- **Conservative on combined/scanned/non-USPTO docs:** if a code appears but the document also looks like a multi-form filing (heuristics documented in code), return `confidence: "low"` so the evaluator downgrades to Unknown.
- Returns `none` for anything not plausibly a USPTO form. This is the primary guard against false alerts.

### 7.3 `status-evaluator`
`evaluate(formId, omb, manifest, today) -> Verdict`
where `Verdict = { state: "current"|"outdated"|"unknown", reasons: string[], tooltip: string }`
- **Three states only. Decision table (implement exactly; biased to Unknown). The `omb` argument never changes `state` — it is tooltip detail only:**

| form-identifier | manifest available | code in manifest | printed rev vs listed rev | → state |
|---|---|---|---|---|
| none / low confidence | — | — | — | **unknown** |
| high | no | — | — | **unknown** ("offline; can't verify against USPTO") |
| high | yes | not found | — | **unknown** ("not in current USPTO lists — verify on uspto.gov") |
| high | yes | found | equal | **current** |
| high | yes | found | printed **older** than listed | **outdated** ("a newer revision is listed on uspto.gov") |
| high | yes | found | printed **newer** than listed | **unknown** ("your form may be newer than our data — verify") |
| high | yes | found | either unparseable | **unknown** ("couldn't compare revisions") |

- **No "retired"/"caution" state.** Presence in the manifest with a matching revision is the only thing that yields **current**; an older printed revision is the only thing that yields **outdated**; everything else is **unknown**. The "printed newer than listed" row guards against a stale manifest wrongly flagging a brand-new form as outdated.
- `reasons[]` and `tooltip` are human-readable and must reflect *which* signal drove the verdict. The pure evaluator owns all wording so the UI can't drift from the logic.

---

## 8. Glue layer (Acrobat JS — runtime-dependent, keep thin)

### 8.1 Registration
- A folder-level script registers one toolbar button via `app.addToolButton` (works in Acrobat and PDF-XChange).
- Wire to: document-open event (where supported) and explicit button click. Treat the button click as the always-available path; the auto-on-open hook is best-effort.

### 8.2 Reading the document
- Extract document text and form-field names through the Acrobat JS document API and hand them, as plain strings, to the core. The glue does **no parsing logic** itself.

### 8.3 The single trusted network function (the only privileged code)
- Define **one** trusted function at folder level that performs the manifest fetch, wrapped in `app.beginPriv()/app.endPriv()`.
- It must: enforce **HTTPS only**; hard-code the manifest host (no user-supplied URLs, ever); apply a short timeout; cache the manifest in memory for the session; and **catch every error**, returning `null` so the evaluator falls to Unknown.
- If the runtime is free Reader or the call throws (`NotAllowedError`), swallow it and proceed offline. Never surface a stack trace to the user.

### 8.4 Painting state
| State | Icon | Tooltip (always ends with the §4 disclaimer line) |
|---|---|---|
| Current | green/check | "Current USPTO form ({code}, rev {revision})." |
| Outdated | red/warning | "A newer revision of {code} is listed on uspto.gov." + link |
| Unknown | grey/neutral | Reason from `reasons[]`, e.g. "Couldn't verify {code} — open uspto.gov to confirm." |
- Clicking the icon opens the browser to the form's `currentUrl` (Outdated) or the USPTO forms page (otherwise), plus a secondary link to kolslaw.com (branding, §Branding).

---

## 9. Maintenance automation — the scraper (v1.1, GitHub Action)

This is what keeps the product alive with minimal human effort. Build it as a **separate** small Node project.

- **Trigger:** scheduled (e.g. weekly) + manual dispatch.
- **Job:** fetch **every page in `sources`** — both the on/after-2012-09-16 forms page and the before-2012-09-16 page — parse the form rows, build `manifest.v1.json` to schema, validate against a JSON Schema, and **only if valid and changed**, commit it (or open a PR for the maintainer to glance at and merge).
- **Page structure to parse:** each page is a sequence of category headings (e.g. *CARES Act Relief*, *Appeal*, *Entity Status*, *Information Disclosure Statement*) followed by rows of `Description / Updated / Code`. Extract `code` (e.g. `SB/15A`, `AIA/14`, `PTOL-85`), `title` (the Description), and `currentRevision` (the "Updated" value, normalized to `YYYY-MM`). **Dedupe by `code`** — the same code legitimately appears under multiple headings (e.g. `SB/16`, `SB/451`, `SB/09`, `AIA/22p`, `SB/29`, `SB/479b`); keep one entry. Preserve suffix/qualifier distinctions (`SB/08a`/`SB/08b`/`SB/08c`, `SB/08 – Patent Center`).
- **No status/retired logic.** The scraper records what is *listed*; it never infers that anything is retired. Old "Updated" dates are normal and pass through unchanged (e.g. `SB/15A` → `2014-07`, `SB/29A` → `2007-07`).
- **Safety rails (critical, because USPTO will change their HTML someday):**
  - If parsing a page yields **zero forms** or fewer than a sane per-page floor, **abort and alert** (open an issue) — never publish a thin/empty manifest that would blank out everyone's checks.
  - If a previously-present code vanishes from *all* sources, **do not silently delete it** — retain the prior entry and flag for maintainer review (disappearance is more likely a parse break than a real removal).
  - Keep the previous manifest if validation fails. Fail loud, not silent.
- **Maintainer touchpoint:** when USPTO changes their page and the scraper breaks, the maintainer gets an automatic issue. The runbook (§14) tells them exactly what to do.

---

## 10. Degradation matrix (the contract for "never break the user")

| Environment | Reads form # + revision | Supersession verdict (needs manifest) | Net result |
|---|---|---|---|
| Acrobat Pro/Std, online | ✅ | ✅ Current/Outdated | Full function |
| Acrobat Pro/Std, offline | ✅ | ❌ → Unknown | Useful (identifies form; can't compare) |
| PDF-XChange, online | ✅ | ✅ | Full function |
| Free Acrobat **Reader** | ✅ | ❌ (no Net.HTTP) → Unknown | Useful |
| Enterprise-locked (net blocked) | ✅ | ❌ → Unknown | Useful |

The product must be *useful and never error* in every row. **Offline, it never asserts Current or Outdated** — the OMB date alone is not sufficient and is never load-bearing (§4); it identifies the form and shows Unknown for status. Unknown is a first-class, intentional state — not a failure.

---

## 11. Testing strategy (TDD)

Write tests first for the core; that is where correctness lives and where it can be tested without a PDF app.

- **Unit tests (Node, fast, run in CI):** cover `omb-parser`, `revision-parser`, `form-identifier`, `status-evaluator` exhaustively. Build a **fixtures** folder of real captured text. Every row of the §7.3 decision table needs a test.
- **Required "old date is still current" fixtures (the core lesson):** `PTO/SB/15A (07-14)` and `PTO/SB/453 (01-21)` must each be a committed fixture asserting **current** when the manifest lists that same revision — proving an old or COVID-era date never produces Outdated or any "retired" verdict. SB/453 additionally asserts (a) `omb-parser` returns `{null, null}` and does **not** false-match the word "OMB" in the page-2 Privacy Act prose, and (b) `PTO/SB/453` and `SB/453` normalize to one `code`.
- **Required prefix/suffix coverage fixtures:** a `PTOL-85` and a `PTO-2038` fixture (non-SB/AIA prefixes); and the IDS family `SB/08a` / `SB/08b` / `SB/08c` asserting they are treated as **three distinct codes** (no collapsing). Include a `revision-parser` table test: `(07-14)`→`2014-07`, `07/2014`→`2014-07`, `01/2021`→`2021-01`.
- **`status-evaluator` negative-path tests:** code-not-in-manifest → **unknown** (reason mentions verifying on uspto.gov, never "retired"); printed revision **newer** than listed → **unknown** ("may be newer than our data"); printed revision **older** than listed → **outdated**.
- **Manifest contract test:** validate sample manifests against the JSON Schema; assert the client treats stale/old/`schemaVersion`-mismatch manifests gracefully (→ Unknown, no crash).
- **Scraper test:** run the parser against saved snapshots of **both** source pages (the on/after-2012 page and the before-2012 page); assert it parses `Description/Updated/Code` rows correctly, **dedupes a code that appears under multiple headings** (e.g. `SB/16`) to one entry, preserves `SB/08a`≠`SB/08b`, and normalizes old "Updated" dates without flagging them. Assert the "too few forms → abort" and "code vanished → retain + flag" rails fire on the appropriate snapshots.
- **Manual smoke checklist (cannot be automated — document it):** install on Acrobat Pro and on PDF-XChange; open a current form, an artificially down-revved form (to force Outdated), the SB/15A old-but-current form, and a non-form PDF; confirm the **three** icon states (Current / Outdated / Unknown) and that offline mode shows Unknown — not an error.

CI (GitHub Actions) runs unit + contract + scraper tests on every PR. No merge without green.

---

## 12. Security & privacy requirements (enumerated; treat as acceptance criteria)

1. **No document content leaves the machine.** The only outbound request is a GET for the static manifest. Assert this in code review.
2. **HTTPS only**, host hard-coded, no user-supplied URLs reach the network function.
3. **Least privilege:** exactly one trusted function; everything else runs unprivileged.
4. **Fail closed to Unknown, never to a crash or an error dialog.** All network and parse errors are caught.
5. **Privacy posture, stated honestly:** fetching the manifest exposes the client's IP and timing to the host. Mitigate by serving from the static CDN with minimal/anonymized logging, and **say so plainly** on the download page rather than claiming "zero data." Do not over-claim.
6. **Installer integrity:** ship a **code-signed** MSI. An unsigned installer triggers SmartScreen and law-firm IT will refuse it. Budget for a signing certificate. If signing is not yet available, document a manual install path (copy `.js` + icon into the JavaScripts folder) as an interim.
7. **No eval of fetched data.** The manifest is parsed as JSON only — never executed.

---

## 13. Implementation plan (phased, agent-consumable)

Each task: build, test, meet acceptance criteria, then proceed. Tasks within a phase can be parallelized only where noted.

### Phase 0 — Validate-first (do before building; cheap, prevents wasted work)
- **T0.1** Confirm a folder-level script can register a toolbar button and read document text in **both** current Acrobat Pro and current PDF-XChange Editor. *Acceptance:* a "hello world" button appears and prints the open doc's text length in both apps.
- **T0.2** Confirm the trusted network function can GET an HTTPS URL in Acrobat Pro; confirm it throws (and is caught) in free Reader. *Acceptance:* manifest fetch returns JSON in Pro; returns `null` cleanly in Reader.
- **T0.3** Confirm whether Adobe Exchange will list a folder-level-script utility. *Acceptance:* a documented yes/no. (Expected: no — plan kolslaw.com as the primary channel for both versions.)

### Phase 1 — Core library (pure JS, no app) — *highest priority*
- **T1.1** `omb-parser` + fixtures + tests.
- **T1.2** `form-identifier` + fixtures + tests (incl. combined/scanned/non-USPTO → low/none).
- **T1.3** `status-evaluator` implementing the §7.3 table exactly, with full tooltip/reason wording + tests for every row.
- **T1.4** Bundle the core to a single ES3-safe `.js`. *Acceptance:* the bundle loads in the Acrobat JS console without error.

### Phase 2 — Glue + offline mode
- **T2.1** Toolbar registration + button + icon-state painting (states from the core's Verdict).
- **T2.2** Document text/field extraction → core → paint, **offline only** (no network yet). *Acceptance:* correct Current/Outdated/Unknown against a bundled sample manifest, on both apps.

### Phase 3 — Network + manifest
- **T3.1** The single trusted network function with HTTPS-only, timeout, session cache, full error catch, fail-to-Unknown.
- **T3.2** Manifest consumption: schema/version validation, 30-day staleness handling. *Acceptance:* §10 degradation matrix verified manually on both apps; §12 items 1–4,7 verified in review.

### Phase 4 — Installer & distribution
- **T4.1** Windows MSI that places script + icon into the correct JavaScripts folder for Acrobat and for PDF-XChange; supports silent install for IT (`msiexec /qn`). Document both install paths.
- **T4.2** Code-sign the MSI (or document the interim manual install). *Acceptance:* clean install + uninstall on a fresh Windows VM for both apps; SmartScreen does not block a signed build.

### Phase 5 — Scraper (v1.1)
- **T5.1** Scraper Node project + USPTO HTML fixture + manifest generation + JSON-Schema validation + "too-few-forms" abort rail + tests.
- **T5.2** GitHub Action: scheduled run, commit/PR on valid change, auto-issue on failure. *Acceptance:* dry run produces a valid manifest from the fixture; empty fixture triggers abort + issue.

---

## 14. Maintenance runbook (written FOR the lawyer/amateur maintainer)

Keep this section current; it is the thing that lets one non-engineer own this.

**"Someone says a form shows the wrong status."**
1. Open the live manifest URL in a browser. Find the form by `formNumber`. Is `currentRevision` right? Check `generatedAt` — is it recent?
2. If the manifest is wrong or stale → go to "The form data is out of date."
3. If the manifest is right but the tool still misreads → it's a parsing bug in the core. Open an issue with the exact form PDF attached; this needs a code change (a new installer), not a data fix.

**"The form data is out of date" (manifest stale / scraper stopped).**
1. Go to the scraper repo → Actions tab. Did the scheduled run fail? Open the failed run; the log says why.
2. Most common cause: USPTO changed their forms page HTML, so the parser found too few forms and **correctly refused to publish** (this is the safety rail working). The old manifest is still live, so users are not broken — they just see "data may be out of date."
3. Fix: the parser needs updating to USPTO's new page structure. This is a small code change in the scraper's parse step. If you can't do it, this is the one task to hand to a developer — attach the failing run log and a copy of the new USPTO page.
4. Re-run the Action manually (workflow dispatch). Confirm a new, valid manifest with a fresh `generatedAt`.

**"A new Acrobat / PDF-XChange version broke the button."**
1. Verify with the smoke checklist (§11) on the new app version.
2. If `app.addToolButton` or document reading changed, the glue needs an update → new installer. This is a code change; hand off with specifics.

**What never requires a new installer:** changes to *which forms are current*. That's always just the manifest, handled by the scraper.

**What always requires a new installer:** changes to the *code* — parsing logic, glue, icon behavior.

---

## 15. Branding & distribution (engineering notes only; copy lives elsewhere)

- Kolslaw mark on the toolbar icon; tooltip footer "A Kolslaw Utensil — kolslaw.com"; installer shows Kolslaw name + site. Icon click opens the relevant USPTO page; secondary tooltip link → kolslaw.com.
- **Primary distribution channel: kolslaw.com download page**, for both the Acrobat and PDF-XChange versions (same MSI). No account/registration required. Optional voluntary "notify me of updates" email field.
- Document the silent-install command for firm IT on the download page.
- **Adobe Exchange:** pursue only if Phase-0 T0.3 confirms folder-level-script utilities are listable; otherwise drop it from the plan and rely on kolslaw.com. Do not block launch on Exchange.

---

## 16. Open questions / decisions to confirm

1. **T0.3 outcome** — is Adobe Exchange actually available for this plugin type? (Likely no.) Resolve before writing marketing that promises it.
2. **OMB-expired-but-not-superseded UX** — when the manifest says a form is still current but its printed OMB date has passed, what exactly should the tooltip say? (Proposed: state "Current per USPTO; printed OMB date has lapsed — normal, USPTO renews clearances." Confirm wording with the attorney/owner.)
3. **Disclaimer text** — §4's draft needs sign-off from the owner (you), since it's the liability boundary.
4. **Signing certificate** — procure now; it's on the critical path for Phase 4 and for firm-IT adoption.
5. **macOS** — confirm Windows-only v1 is acceptable, given the JS core is already cross-platform and only the installer is Windows-specific.
6. **Two-page source coverage** — confirm the exact current URLs for both USPTO forms pages (on/after vs before Sept 16, 2012) and that between them they cover the codes your users actually open. A code missing from both shows Unknown (safe, but less useful).
7. **Revision source of truth** — confirmed by the uploaded samples that the form's printed revision (`(07-14)`) matches the page's "Updated" column (`07/2014`); revision-matching is therefore the supersession signal. If a future form ever prints a revision that disagrees with the page, the manifest's `currentUrl` (exact file) is the tiebreaker. Worth spot-checking across a handful of codes before launch.
8. **Retired/withdrawn forms (decision MADE, recorded here so it isn't relitigated):** the product does **not** assert "retired." A code absent from the live pages is Unknown. This was changed after SB/453 — listed as current with a 2021 date — showed that any age- or program-based "retired" heuristic mislabels live forms.
