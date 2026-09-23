#!/usr/bin/env node
/**
 * Turn an Unsplash share link into a file the site can serve.
 *
 *   node tools/unsplash.js "https://unsplash.com/photos/a-tray-of-food-s4dOKRp86Ko"
 *   node tools/unsplash.js "<url>" --save img/menu-lunch.jpg --width 1600
 *
 * A share link carries the page id (the trailing token), not the CDN
 * filename, and the two cannot be derived from one another, so the id has to
 * be resolved against Unsplash. Three ways are tried in turn, because the
 * plain page returns 401 to datacenter addresses and these runners are
 * datacenter addresses:
 *
 *   1. oEmbed, which exists for third parties and also names the photographer
 *   2. the /download redirect, whose Location header is the CDN URL
 *   3. scraping the page's og:image, which works from a normal browser
 *
 * Whichever answers first wins, and the log says which it was.
 *
 * The file is downloaded rather than hot-linked. The photo then lives on the
 * site's own CDN, loads from the same origin, and cannot change or vanish
 * underneath the page later.
 *
 * The Unsplash Licence does not require credit, but the photographer is
 * recorded in a .credit.txt beside the image anyway: it costs nothing and it
 * means nobody has to reconstruct where a photo came from.
 *
 * Runs from GitHub Actions, because the dev sandbox has no outbound network.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const input = args.find((a) => !a.startsWith('--')) || '';
const val = (n, d) => {
  const i = args.indexOf(n);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};
const SAVE = val('--save', '');
const WIDTH = Number(val('--width', '1600'));

if (!input) {
  console.error('usage: node tools/unsplash.js "<unsplash url>" [--save <path>] [--width <px>]');
  process.exit(1);
}

const ua = {
  'user-agent': 'Mozilla/5.0 (compatible; flma-website/1.0)',
  accept: 'text/html,application/xhtml+xml',
};

const meta = (html, prop) => {
  const re = new RegExp(`<meta[^>]+(?:property|name)="${prop}"[^>]+content="([^"]+)"`, 'i');
  const alt = new RegExp(`<meta[^>]+content="([^"]+)"[^>]+(?:property|name)="${prop}"`, 'i');
  return (html.match(re) || html.match(alt) || [])[1] || '';
};

const decode = (s) => String(s || '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** oEmbed: built for third parties, and it names the photographer. */
async function viaOembed(pageUrl) {
  const res = await fetch(`https://unsplash.com/oembed?url=${encodeURIComponent(pageUrl)}&format=json`, { headers: ua });
  if (!res.ok) throw new Error(`oEmbed HTTP ${res.status}`);
  const j = await res.json();
  if (!j.thumbnail_url || !/images\.unsplash\.com/.test(j.thumbnail_url)) throw new Error('oEmbed had no image');
  return { base: j.thumbnail_url.split('?')[0], author: j.author_name || '', how: 'oEmbed' };
}

/**
 * The download endpoint redirects to the CDN, sometimes via another hop, so
 * the redirect chain is followed and the URL it lands on is what counts.
 */
async function viaDownload(id) {
  const res = await fetch(`https://unsplash.com/photos/${id}/download?force=true`, { headers: ua, redirect: 'follow' });
  const landed = res.url || '';
  if (/images\.unsplash\.com/.test(landed)) {
    return { base: landed.split('?')[0], author: '', how: 'download redirect' };
  }
  throw new Error(`download landed on ${landed || '(nowhere)'} with HTTP ${res.status}`);
}

/** source.unsplash.com, retired but still redirecting for some photos. */
async function viaSource(id) {
  const res = await fetch(`https://source.unsplash.com/${id}/1600x1000`, { headers: ua, redirect: 'follow' });
  const landed = res.url || '';
  if (/images\.unsplash\.com/.test(landed)) {
    return { base: landed.split('?')[0], author: '', how: 'source.unsplash.com' };
  }
  throw new Error(`source landed on ${landed || '(nowhere)'} with HTTP ${res.status}`);
}

/** Scraping the page. Works from a browser, 401s from a datacenter. */
async function viaPage(pageUrl) {
  const res = await fetch(pageUrl, { headers: ua, redirect: 'follow' });
  if (!res.ok) throw new Error(`page HTTP ${res.status}`);
  const html = await res.text();
  const og = decode(meta(html, 'og:image'));
  if (!og || !/images\.unsplash\.com/.test(og)) throw new Error('no og:image on the page');
  const author = decode(meta(html, 'article:author'))
    || decode(meta(html, 'twitter:title')).replace(/^Photo by /i, '');
  return { base: og.split('?')[0], author, how: 'page og:image' };
}

/**
 * Fetch the image at the size the site needs and write it, with the
 * photographer recorded beside it.
 */
async function keep(base, author, source) {
  const download = `${base}?w=${WIDTH}&q=80&auto=format&fit=crop`;
  console.log(`\nphoto        ${base}`);
  console.log(`by           ${String(author).slice(0, 80)}`);
  console.log(`use          ${download}`);

  if (!SAVE) {
    console.log('\nre-run with --save <path> to download it.');
    return;
  }

  const img = await fetch(download, { headers: { 'user-agent': ua['user-agent'] } });
  if (!img.ok) throw new Error(`download failed: HTTP ${img.status}`);
  const type = (img.headers.get('content-type') || '').split(';')[0];
  if (!type.startsWith('image/')) throw new Error(`not an image (${type})`);
  const buf = Buffer.from(await img.arrayBuffer());
  if (!buf.length) throw new Error('empty download');

  // auto=format can answer with WebP. Saving that as .jpg would leave the
  // file lying about itself, so the name follows the bytes.
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif' }[type] || '.jpg';
  let target = SAVE;
  if (path.extname(SAVE).toLowerCase() !== ext) {
    target = SAVE.replace(/\.[a-z0-9]+$/i, '') + ext;
    console.log(`note: served as ${type}, so saving as ${target}`);
  }

  const out = path.resolve(ROOT, target);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  fs.writeFileSync(out.replace(/\.[a-z0-9]+$/i, '') + '.credit.txt',
    `Photo by ${author}\nUnsplash Licence\n${source}\n`);

  console.log(`\nsaved ${target} (${Math.round(buf.length / 1024)}KB, ${type}) and its .credit.txt`);
}

(async () => {
  // Someone may hand over the CDN URL directly, in which case there is
  // nothing to resolve.
  if (/^https?:\/\/images\.unsplash\.com\//.test(input)) {
    const direct = input.split('?')[0];
    console.log(`given the CDN URL directly: ${direct}`);
    await keep(direct, 'Unsplash contributor', direct);
    return;
  }

  const pageUrl = /^https?:\/\//.test(input)
    ? input.split('?')[0]
    : `https://unsplash.com/photos/${input}`;
  // The id is the last hyphen-separated token of the slug.
  const id = pageUrl.split('/').pop().split('-').pop();
  console.log(`resolving ${pageUrl}\nphoto id     ${id}`);

  let found = null;
  const tried = [];
  for (const attempt of [() => viaDownload(id), () => viaSource(id), () => viaOembed(pageUrl), () => viaPage(pageUrl)]) {
    try { found = await attempt(); break; }
    catch (e) { tried.push(e.message); }
  }
  if (!found) {
    console.error('could not resolve that link. Tried:');
    tried.forEach((t) => console.error(`  - ${t}`));
    console.error('\nUnsplash refuses datacenter addresses, and this runs on one.');
    console.error('Open the photo in a browser, right-click the image, copy its');
    console.error('address (it starts https://images.unsplash.com/photo-...) and');
    console.error('pass that instead. It is accepted directly.');
    process.exit(1);
  }
  tried.forEach((t) => console.log(`  (skipped: ${t})`));
  console.log(`resolved by  ${found.how}`);

  await keep(found.base, found.author || 'Unsplash contributor', pageUrl);
})().catch((err) => { console.error(err.message); process.exit(1); });
