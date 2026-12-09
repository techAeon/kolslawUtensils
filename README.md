# Kolslaw Utensils

Free Word add-ins for patent practitioners, by Kolslaw. Your documents stay on your machine. See [ROADMAP.md](ROADMAP.md) for the plan.

```bash
npm install
npm test        # node --test suites, then the vitest parser suite
npm run build   # writes dist/, with manifest.xml (Suite) and manifests/<module>.xml
npm run dev     # build and serve dist/ on http://localhost:5500
```

Netlify builds this repo (`netlify.toml`) and serves it at https://utensils.kolslaw.com. Previews get their own add-in IDs so they can be installed beside the released add-in.

## Feedback and bug reports

Each Word pane has **Report a problem** and **Send feedback** links, and offers a report when
it shows an error or hits an unexpected one. The USPTO form checker has a **Report a problem**
toolbar button. All of them open `/feedback/` in the browser with diagnostics only (tool and
version, host app and version, platform, error type and code locations). Nothing from the
document is collected. The user sees the diagnostics, can untick them, and may paste an
example after a warning about confidential material.

The page posts to `/api/feedback` (`netlify/functions/feedback.mjs`), which files a GitHub
issue with a server-side token. It drops honeypot and instant submissions and allows 5 reports
an hour and 20 a day per connection (hashed IP, kept in Netlify Blobs). Set in Netlify:

- `FEEDBACK_REPO`: `owner/name` of the repo that receives reports.
- `FEEDBACK_GITHUB_TOKEN`: a fine-grained token limited to that repo with Issues: read and write.

Without them the function answers 503 and the page points to **Email instead**, a prefilled
email that never includes the pasted example. The address is `data-email` in
`site/feedback/index.html`.
