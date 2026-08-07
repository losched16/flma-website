# Content review document

Generates `FLMA-Website-Content-Review.docx` (in the repo root) — every word of
every page, laid out for the client to comment on, edit, and approve in Google Docs.

## Regenerate after copy changes

```bash
cd content-review
npm install docx          # one-time
pip install beautifulsoup4 lxml   # one-time
python3 extract.py content.json   # pull copy out of the HTML
node build.js                     # write ../FLMA-Website-Content-Review.docx
python3 coverage.py               # verify no page text was dropped
```

`coverage.py` compares every visible text run in every page against the text in
the generated document and reports anything missing. It should print
`0 missing of N text runs`.

## Files

| File | Purpose |
|---|---|
| `extract.py` | Walks each page's HTML and emits ordered content blocks to `content.json` |
| `build.js` | Renders `content.json` into the Word document |
| `coverage.py` | Verifies the document contains all page copy |
| `dump.py` | Prints the document as text with style names (no renderer needed) |

## Adding a page

Add it to the `PAGES` list in `extract.py`. Site-wide chrome (announcement bar,
header, footer) is pulled from the homepage and printed once; per-page sections
carry the page URL, browser tab title, search description, and a sign-off row.
