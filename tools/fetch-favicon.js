#!/usr/bin/env node
/**
 * Find a site's icon-only mark.
 *
 *   node tools/fetch-favicon.js https://mybrightwheel.com
 *   node tools/fetch-favicon.js https://mybrightwheel.com --save img/portals/brightwheel.png
 *
 * A service's apple-touch-icon is its logo without the wordmark, drawn to be
 * legible at small sizes, which is exactly what a portal link in the top bar
 * needs. Cropping a full lockup would mean guessing where the mark ends.
 *
 * The page is read for <link rel="apple-touch-icon"> and friends, largest
 * first, and the well-known paths are tried if the markup declares nothing.
 * Every candidate found is printed, so the choice is visible rather than
 * implicit.
 *
 * Runs from GitHub Actions, because the dev sandbox has no outbound network.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const site = args.find((a) => !a.startsWith('--')) || '';
const val = (n, d) => {
  const i = args.indexOf(n);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};
const SAVE = val('--save', '');

if (!site) {
  console.error('usage: node tools/fetch-favicon.js <site url> [--save <path>]');
  process.exit(1);
}

const ua = {
  'user-agent': 'Mozilla/5.0 (compatible; flma-website/1.0)',
  accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
};

function sniff(buf) {
  const b = (...n) => n.every((v, i) => buf[i] === v);
  if (b(0x89, 0x50, 0x4e, 0x47)) return { type: 'image/png', ext: '.png' };
  if (b(0xff, 0xd8, 0xff)) return { type: 'image/jpeg', ext: '.jpg' };
  if (b(0x00, 0x00, 0x01, 0x00)) return { type: 'image/x-icon', ext: '.ico' };
  const head = buf.slice(0, 300).toString('latin1').toLowerCase();
  if (head.includes('<svg') || head.includes('<?xml')) return { type: 'image/svg+xml', ext: '.svg' };
  if (buf.slice(0, 4).toString('latin1') === 'RIFF') return { type: 'image/webp', ext: '.webp' };
  return null;
}

/** Biggest declared size wins; an undeclared size sorts last but still counts. */
const sizeOf = (s) => {
  const m = /(\d+)\s*x\s*(\d+)/i.exec(s || '');
  return m ? Number(m[1]) : 0;
};

(async () => {
  const origin = new URL(site).origin;
  console.log(`reading ${origin}`);

  const candidates = [];
  try {
    const res = await fetch(origin, { headers: ua, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const re = /<link\b[^>]*>/gi;
    let tag;
    while ((tag = re.exec(html))) {
      const t = tag[0];
      const rel = (/rel=["']([^"']+)["']/i.exec(t) || [])[1] || '';
      if (!/icon/i.test(rel)) continue;
      const href = (/href=["']([^"']+)["']/i.exec(t) || [])[1];
      if (!href) continue;
      const sizes = (/sizes=["']([^"']+)["']/i.exec(t) || [])[1] || '';
      candidates.push({ url: new URL(href, origin).href, rel, size: sizeOf(sizes), from: 'markup' });
    }
  } catch (err) {
    console.log(`  could not read the page (${err.message}); falling back to well-known paths`);
  }

  for (const p of ['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png', '/favicon.ico']) {
    const u = new URL(p, origin).href;
    if (!candidates.some((c) => c.url === u)) {
      candidates.push({ url: u, rel: 'well-known', size: p.includes('apple') ? 180 : 0, from: 'guess' });
    }
  }

  // Apple touch icons are square, opaque and built for small sizes. Prefer
  // them, then whatever declares the largest size.
  candidates.sort((a, b) => {
    const apple = (c) => (/apple/i.test(c.rel) || /apple/i.test(c.url) ? 1 : 0);
    return apple(b) - apple(a) || b.size - a.size;
  });

  console.log('\ncandidates, best first:');
  candidates.forEach((c, i) => console.log(`  [${i + 1}] ${c.url}  rel="${c.rel}" ${c.size || '?'}px (${c.from})`));

  for (const c of candidates) {
    try {
      const res = await fetch(c.url, { headers: { 'user-agent': ua['user-agent'], accept: 'image/*,*/*;q=0.8' }, redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const real = sniff(buf);
      if (!real) throw new Error('not an image');

      console.log(`\nusing ${c.url}  ${real.type}  ${Math.round(buf.length / 1024)}KB`);
      if (!SAVE) { console.log('re-run with --save <path> to keep it.'); return; }

      let target = SAVE;
      if (path.extname(SAVE).toLowerCase() !== real.ext) {
        target = SAVE.replace(/\.[a-z0-9]+$/i, '') + real.ext;
        console.log(`saving as ${target} to match the real format`);
      }
      const out = path.resolve(ROOT, target);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, buf);
      fs.writeFileSync(out.replace(/\.[a-z0-9]+$/i, '') + '.credit.txt',
        `Icon of ${origin}, used to label the link to that service.\n${c.url}\nfetched ${new Date().toISOString().slice(0, 10)}\n`);
      console.log(`saved ${target}`);
      return;
    } catch (err) {
      console.log(`  skip ${c.url} (${err.message})`);
    }
  }
  console.error('\nnothing usable found.');
  process.exit(1);
})().catch((err) => { console.error(err.message); process.exit(1); });
