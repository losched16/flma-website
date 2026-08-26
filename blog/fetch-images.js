#!/usr/bin/env node
/**
 * Pull the blog's images off the old WordPress domain and into this repo.
 *
 *   node blog/fetch-images.js                    # download + rewrite posts.json
 *   node blog/fetch-images.js --dry-run          # list what it would fetch
 *   node blog/fetch-images.js --base https://…   # absolute URLs instead of /img/blog/…
 *
 * Every post still points its featured image — and a few inline ones — at
 * folsomlakemontessori.org/wp-content/uploads/. That works only while the old
 * site is up, and it is the one part of the migration with a deadline attached.
 * This copies them into img/blog/ and repoints posts.json at the local copies,
 * so the blog stops depending on a site that is going away.
 *
 * A download that fails leaves that post's URL untouched, so a bad run is never
 * worse than not running it.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const IMG_DIR = path.join(ROOT, 'img', 'blog');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n, d) => {
  const i = args.indexOf(n);
  return i !== -1 && args[i + 1] ? args[i + 1] : d;
};

const DRY = flag('--dry-run');
const IN = path.resolve(ROOT, value('--in', 'blog/import/posts.json'));
// Relative by default: the site is the only thing that reads these, and a
// relative path survives the move to the real domain. --base makes them
// absolute for anything that insists on a full URL.
const BASE = (value('--base', '') || '').replace(/\/$/, '');
const MAX_BYTES = 8 * 1024 * 1024;

const EXT_BY_TYPE = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
};

const isRemote = (u) => /^https?:\/\//i.test(String(u || ''));

/** A stable, readable filename for a URL — no hashes unless there is a clash. */
function fileNameFor(url, taken) {
  let base = '';
  try {
    base = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
  } catch (_) { base = ''; }
  base = base.replace(/\.[a-z0-9]+$/i, '');
  base = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'image';
  if (base.length > 60) base = base.slice(0, 60).replace(/-$/, '');
  let name = base;
  let n = 2;
  while (taken.has(name)) { name = `${base}-${n}`; n += 1; }
  taken.add(name);
  return name;
}

/** Every remote image the library points at, and where each one is used. */
function collect(posts) {
  const found = new Map(); // url -> { featured: [slug], inline: [slug] }
  const add = (url, slug, where) => {
    if (!isRemote(url)) return;
    if (!found.has(url)) found.set(url, { featured: [], inline: [] });
    found.get(url)[where].push(slug);
  };
  posts.forEach((p) => {
    add(p.image, p.slug, 'featured');
    const re = /<img[^>]+src="([^"]+)"/gi;
    let m;
    while ((m = re.exec(p.content || ''))) add(m[1], p.slug, 'inline');
  });
  return found;
}

(async () => {
  if (!fs.existsSync(IN)) {
    console.error(`no library at ${path.relative(ROOT, IN)}`);
    process.exit(1);
  }

  const parsed = JSON.parse(fs.readFileSync(IN, 'utf8'));
  const posts = Array.isArray(parsed) ? parsed : parsed.posts || [];
  const found = collect(posts);

  if (!found.size) {
    console.log('no remote images left — everything is already local.');
    return;
  }

  console.log(`${found.size} remote image(s) across ${posts.length} post(s)`);

  if (DRY) {
    [...found.entries()].forEach(([url, use]) => {
      const uses = [...use.featured.map((s) => `featured:${s}`), ...use.inline.map((s) => `inline:${s}`)];
      console.log(`  ${url}\n    ${uses.join(', ')}`);
    });
    console.log('\nre-run without --dry-run to download these.');
    return;
  }

  fs.mkdirSync(IMG_DIR, { recursive: true });

  const taken = new Set(
    fs.readdirSync(IMG_DIR).map((f) => f.replace(/\.[a-z0-9]+$/i, '')),
  );
  const rewrite = new Map(); // old url -> new path
  const failed = [];
  let bytes = 0;

  for (const url of found.keys()) {
    try {
      const res = await fetch(url, {
        headers: {
          // WordPress hosts often refuse a bare programmatic request.
          'user-agent': 'Mozilla/5.0 (compatible; flma-site-migration/1.0)',
          accept: 'image/*,*/*',
          referer: 'https://folsomlakemontessori.org/',
        },
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (type && !type.startsWith('image/')) throw new Error(`not an image (${type})`);

      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) throw new Error('empty response');
      if (buf.length > MAX_BYTES) throw new Error(`${(buf.length / 1e6).toFixed(1)}MB, over the ${MAX_BYTES / 1e6}MB cap`);

      const ext = EXT_BY_TYPE[type] || (path.extname(new URL(url).pathname) || '.jpg').toLowerCase();
      const name = fileNameFor(url, taken) + ext;
      fs.writeFileSync(path.join(IMG_DIR, name), buf);
      bytes += buf.length;

      rewrite.set(url, `${BASE}/img/blog/${name}`);
      console.log(`  ok    ${name}  (${Math.round(buf.length / 1024)}KB)`);
    } catch (err) {
      failed.push({ url, error: err.message });
      console.warn(`  FAIL  ${url} — ${err.message}`);
    }
  }

  // Only URLs that actually downloaded get rewritten; the rest keep pointing at
  // the old site, which is still better than pointing at nothing.
  let changed = 0;
  posts.forEach((p) => {
    if (rewrite.has(p.image)) { p.image = rewrite.get(p.image); changed += 1; }
    if (p.content) {
      p.content = p.content.replace(/(<img[^>]+src=")([^"]+)(")/gi,
        (m, a, src, b) => (rewrite.has(src) ? `${a}${rewrite.get(src)}${b}` : m));
    }
  });

  const out = Array.isArray(parsed) ? posts : { ...parsed, posts };
  fs.writeFileSync(IN, JSON.stringify(out, null, 2) + '\n');

  console.log(`\n${rewrite.size} downloaded (${(bytes / 1e6).toFixed(1)}MB), ${failed.length} failed`);
  console.log(`${changed} post(s) repointed at local images`);
  if (failed.length) {
    console.log('\nstill pointing at the old domain:');
    failed.forEach((f) => console.log(`  ${f.url} — ${f.error}`));
  }
  console.log('\nnext: re-run the import workflow so Growth Suite gets the new URLs.');
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
