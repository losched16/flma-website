#!/usr/bin/env node
/**
 * Find a photo that is actually licensed for the school to use.
 *
 *   node tools/find-photo.js "fruit salad"
 *   node tools/find-photo.js "fruit salad|vegetable platter|fresh berries"
 *   node tools/find-photo.js "fruit salad" --save img/menu-produce.jpg --pick 2
 *
 * Commons search ANDs every word, so short queries find more than long ones.
 * Several queries separated by | are run in one pass, because each run costs
 * a minute of someone waiting on a GitHub runner.
 *
 * Searches Wikimedia Commons, which needs no API key and states a licence for
 * every file. Only licences that permit commercial use with no share-alike
 * obligation are offered, because this is a school's marketing site: CC0,
 * public domain, and plain CC BY. Anything else is filtered out rather than
 * left for someone to notice later.
 *
 * Attribution is printed for every candidate and written next to the saved
 * file, since CC BY requires credit even when the licence is otherwise free.
 *
 * This runs from GitHub Actions, because the runners can reach the internet
 * and the dev sandbox cannot.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const query = args.find((a) => !a.startsWith('--')) || '';
const val = (n, d) => {
  const i = args.indexOf(n);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};
const SAVE = val('--save', '');
const PICK = Number(val('--pick', '0'));
const MIN_W = Number(val('--min-width', '1200'));

if (!query) {
  console.error('usage: node tools/find-photo.js "<search terms>" [--save <path>] [--pick <n>]');
  process.exit(1);
}

// Commercial use, no share-alike. Anything not matched here is dropped.
const OK_LICENCE = /^(cc0|public domain|pdm|cc by [234]\.0|cc by$)/i;

const api = 'https://commons.wikimedia.org/w/api.php';
const ua = { 'user-agent': 'flma-website-photo-search/1.0 (https://github.com/losched16/flma-website)' };

const text = (v) => String(v || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

async function search(term) {
  const url = `${api}?action=query&format=json&generator=search`
    + `&gsrsearch=${encodeURIComponent('filetype:bitmap ' + term)}`
    + '&gsrnamespace=6&gsrlimit=40'
    + '&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=1600';
  const res = await fetch(url, { headers: ua });
  if (!res.ok) throw new Error(`Commons search failed: ${res.status}`);
  const data = await res.json();
  return Object.values((data.query && data.query.pages) || {});
}

(async () => {
  const terms = query.split('|').map((t) => t.trim()).filter(Boolean);
  const pages = [];
  const seen = new Set();
  for (const t of terms) {
    const found = await search(t);
    for (const p of found) {
      if (seen.has(p.title)) continue;
      seen.add(p.title);
      p._term = t;
      pages.push(p);
    }
  }
  if (terms.length > 1) console.log(`searched ${terms.length} terms: ${terms.join(', ')}`);

  const candidates = [];
  for (const p of pages) {
    const info = (p.imageinfo || [])[0];
    if (!info) continue;
    const meta = info.extmetadata || {};
    const licence = text(meta.LicenseShortName && meta.LicenseShortName.value);
    if (!OK_LICENCE.test(licence)) continue;
    if (info.width < MIN_W) continue;
    candidates.push({
      title: p.title.replace(/^File:/, ''),
      licence,
      author: text(meta.Artist && meta.Artist.value) || 'unknown',
      credit: text(meta.Credit && meta.Credit.value),
      width: info.width,
      height: info.height,
      // thumburl is a resized render; descriptionurl is the human page.
      download: info.thumburl || info.url,
      page: info.descriptionurl,
      term: p._term,
    });
  }

  if (!candidates.length) {
    console.log(`no freely licensed candidates for "${query}" at >=${MIN_W}px wide.`);
    console.log('Commons ANDs every word, so try fewer words per query.');
    console.log('Commons is a photo archive, not a stock library, so this happens.');
    return;
  }

  candidates.forEach((c, i) => {
    console.log(`\n[${i + 1}] ${c.title}`);
    console.log(`    ${c.width}x${c.height}  ${c.licence}  by ${c.author.slice(0, 60)}  [${c.term}]`);
    console.log(`    page: ${c.page}`);
  });
  console.log(`\n${candidates.length} candidate(s). Re-run with --pick <n> --save <path> to keep one.`);

  if (!PICK) return;
  const chosen = candidates[PICK - 1];
  if (!chosen) { console.error(`no candidate ${PICK}`); process.exit(1); }
  if (!SAVE) { console.error('--pick needs --save'); process.exit(1); }

  const img = await fetch(chosen.download, { headers: ua });
  if (!img.ok) throw new Error(`download failed: ${img.status}`);
  const buf = Buffer.from(await img.arrayBuffer());
  const out = path.resolve(ROOT, SAVE);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);

  // CC BY needs credit, so the attribution travels with the file rather than
  // living only in a build log nobody reads again.
  fs.writeFileSync(out.replace(/\.[a-z0-9]+$/i, '') + '.credit.txt',
    `${chosen.title}\n${chosen.licence}\nby ${chosen.author}\n${chosen.page}\n`);

  console.log(`\nsaved ${SAVE} (${Math.round(buf.length / 1024)}KB) and its .credit.txt`);
})().catch((err) => { console.error(err.message); process.exit(1); });
