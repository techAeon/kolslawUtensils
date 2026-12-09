# Kolslaw Utensils

Free Word add-ins for patent practitioners, by Kolslaw. Your documents stay on your machine. See [ROADMAP.md](ROADMAP.md) for the plan.

```bash
npm install
npm test        # node --test suites, then the vitest parser suite
npm run build   # writes dist/, with manifest.xml (Suite) and manifests/<module>.xml
npm run dev     # build and serve dist/ on http://localhost:5500
```

Netlify builds this repo (`netlify.toml`) and serves it at https://utensils.kolslaw.com. Previews get their own add-in IDs so they can be installed beside the released add-in.
