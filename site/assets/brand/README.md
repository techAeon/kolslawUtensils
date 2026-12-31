# Kolslaw brand assets

Shared identity files for kolslaw.com, utensils.kolslaw.com, the Word add-ins and the
other utensils. The full rules (clear space, sizes, colour, type, do and don't) are in the
Kolslaw brand identity guide.

| Path | What |
| --- | --- |
| `tokens.json` | Source of truth for colours, fonts, sizes and spacing |
| `tokens.css` | CSS custom properties (`--kl-*`) generated from `tokens.json` |
| `logo/kolslaw-mark-*.svg` | Full mark (64 px and up, 12 mm and up) |
| `logo/kolslaw-mark-reduced-*.svg` | Reduced mark (20-63 px, 6-12 mm, emboss 15-70 mm) |
| `logo/kolslaw-mark-micro-*.svg` | Micro mark, solid disc (19 px and below) |
| `logo/kolslaw-k-*.svg` | Leaf K, the secondary logo |
| `logo/kolslaw-k-icon.svg`, `kolslaw-k-icon-round.svg` | White leaf K on green |
| `logo/kolslaw-horizontal-*.svg` | Primary lockup |
| `logo/kolslaw-pc-horizontal-*.svg` | Law-firm lockup with P.C. |
| `logo/kolslaw-utensils-*.svg` | Utensils lockups (horizontal and stacked) |
| `logo/kolslaw-stacked-*.svg` | Stacked lockup |
| `logo/tc-converter-icon.svg`, `logo/filing-logger-icon.svg`, `logo/filing-checklist-icon.svg` | App icons of single utensils |
| `png/` | Favicons (`favicon.ico` holds 16/32/48), apple-touch icon, add-in icons 16-128, 512 px mark, lockup PNGs |

Colour suffixes: `-green` full colour, `-mono` all Kolslaw Green, `-black`, `-white` (reverse).

Rebuild everything after changing `tokens.json` or the generator:

```
npm run brand -- --png   # needs Playwright + Chromium for the PNGs; drop --png for SVGs only
```

Using the tokens in a page: `<link rel="stylesheet" href="/assets/brand/tokens.css">`, then
`color: var(--kl-brand)`. Prefer the semantic names (`--kl-brand`, `--kl-text`, `--kl-surface`,
`--kl-border`) over raw scale steps.
