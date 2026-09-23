#!/usr/bin/env node
/**
 * Turn an Unsplash share link into a file the site can serve.
 *
 *   node tools/unsplash.js "https://unsplash.com/photos/a-tray-of-food-s4dOKRp86Ko"
 *   node tools/unsplash.js "<url>" --save img/menu-lunch.jpg --width 1600
 *
 * A share link carries the page id (the trailing token), not the CDN
 * filename, and the two cannot be derived from one another. So the page is
 * fetched and its og:image read, which is the canonical images.unsplash.com
 * URL for that photo.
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

(async () => {
  const pageUrl = /^https?:\/\//.test(input)
    ? input.split('?')[0]
    : `https://unsplash.com/photos/${input}`;

  console.log(`reading ${pageUrl}`);
  const res = await fetch(pageUrl, { headers: ua, redirect: 'follow' });
  if (!res.ok) throw new Error(`could not read the page: HTTP ${res.status}`);
  const html = await res.text();

  const og = decode(meta(html, 'og:image'));
  if (!og || !/images\.unsplash\.com/.test(og)) {
    throw new Error('no images.unsplash.com URL on that page — is the link right, and is the photo still public?');
  }

  // og:image carries Unsplash's own social-card sizing. Strip it and ask for
  // what the site actually needs.
  const base = og.split('?')[0];
  const download = `${base}?w=${WIDTH}&q=80&auto=format&fit=crop`;

  const author = decode(meta(html, 'article:author'))
    || decode(meta(html, 'twitter:title')).replace(/^Photo by /i, '')
    || 'Unsplash contributor';
  const description = decode(meta(html, 'og:description')) || decode(meta(html, 'description'));

  console.log(`\nphoto        ${base}`);
  console.log(`by           ${author.slice(0, 80)}`);
  if (description) console.log(`described as ${description.slice(0, 120)}`);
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

  const out = path.resolve(ROOT, SAVE);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  fs.writeFileSync(out.replace(/\.[a-z0-9]+$/i, '') + '.credit.txt',
    `Photo by ${author}\nUnsplash Licence\n${pageUrl}\n`);

  console.log(`\nsaved ${SAVE} (${Math.round(buf.length / 1024)}KB, ${type}) and its .credit.txt`);
})().catch((err) => { console.error(err.message); process.exit(1); });
