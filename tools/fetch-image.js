#!/usr/bin/env node
/**
 * Pull an image into the repo from a URL.
 *
 *   node tools/fetch-image.js "https://…/photo.jpg" --save img/menu-lunch.jpg
 *
 * For images the school already owns or has licensed, sitting on someone
 * else's CDN. Copying it here means the page stops depending on that CDN
 * staying up, keeping the file, or serving it to everyone.
 *
 * The bytes are checked before they are kept: an error page served with a
 * cheerful content-type is a real way to end up with a 4KB "photo", so the
 * file's magic number has to agree that it is an image, and the extension
 * follows what actually arrived rather than what the path claimed.
 *
 * Runs from GitHub Actions, because the dev sandbox has no outbound network.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith('--')) || '';
const val = (n, d) => {
  const i = args.indexOf(n);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};
const SAVE = val('--save', '');
const NOTE = val('--note', '');

if (!url || !SAVE) {
  console.error('usage: node tools/fetch-image.js "<url>" --save <path> [--note "<where it came from>"]');
  process.exit(1);
}

/** What the first bytes say the file really is. */
function sniff(buf) {
  const b = (...n) => n.every((v, i) => buf[i] === v);
  if (b(0xff, 0xd8, 0xff)) return { type: 'image/jpeg', ext: '.jpg' };
  if (b(0x89, 0x50, 0x4e, 0x47)) return { type: 'image/png', ext: '.png' };
  if (b(0x47, 0x49, 0x46, 0x38)) return { type: 'image/gif', ext: '.gif' };
  if (buf.slice(0, 4).toString('latin1') === 'RIFF'
      && buf.slice(8, 12).toString('latin1') === 'WEBP') return { type: 'image/webp', ext: '.webp' };
  if (buf.slice(4, 8).toString('latin1') === 'ftyp'
      && /avif|av01/.test(buf.slice(8, 16).toString('latin1'))) return { type: 'image/avif', ext: '.avif' };
  if (buf.slice(0, 5).toString('latin1').toLowerCase() === '<?xml'
      || buf.slice(0, 4).toString('latin1').toLowerCase() === '<svg') return { type: 'image/svg+xml', ext: '.svg' };
  return null;
}

(async () => {
  console.log(`fetching ${url}`);
  const res = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; flma-website/1.0)',
      accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
    },
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);

  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('empty response');

  const served = (res.headers.get('content-type') || '').split(';')[0].trim();
  const real = sniff(buf);
  if (!real) {
    const head = buf.slice(0, 120).toString('latin1').replace(/\s+/g, ' ');
    throw new Error(`that is not an image (served as "${served}"): ${head}`);
  }
  if (served && served !== real.type) {
    console.log(`note: served as ${served}, actually ${real.type}`);
  }

  let target = SAVE;
  if (path.extname(SAVE).toLowerCase() !== real.ext) {
    target = SAVE.replace(/\.[a-z0-9]+$/i, '') + real.ext;
    console.log(`note: saving as ${target} to match the real format`);
  }

  const out = path.resolve(ROOT, target);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  fs.writeFileSync(out.replace(/\.[a-z0-9]+$/i, '') + '.credit.txt',
    `${NOTE || 'Source'}\n${url}\nfetched ${new Date().toISOString().slice(0, 10)}\n`);

  console.log(`\nsaved ${target}  ${Math.round(buf.length / 1024)}KB  ${real.type}`);
  console.log(`wrote ${target.replace(/\.[a-z0-9]+$/i, '')}.credit.txt`);
})().catch((err) => { console.error(err.message); process.exit(1); });
