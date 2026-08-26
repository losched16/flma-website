#!/usr/bin/env node
/**
 * Push a converted post library into the Growth Suite (GHL) blog.
 *
 *   node blog/ghl-push.js --dry-run            # print what would be sent
 *   node blog/ghl-push.js                      # actually create them
 *   node blog/ghl-push.js --only some-slug     # one post, to test the shape
 *   node blog/ghl-push.js --limit 3            # the first few, to test the shape
 *
 * Env (same two the site build already uses, plus nothing else):
 *   GHL_LOCATION_ID   the sub-account location id
 *   BLOG_API_TOKEN    a Private Integration token with blogs read+write scope
 *   GHL_API_BASE      optional, defaults to https://services.leadconnectorhq.com
 *   BLOG_API_VERSION  optional, defaults to 2021-07-28
 *
 * It is safe to run more than once: existing posts are matched by slug and
 * updated rather than duplicated. Nothing is deleted, ever.
 *
 * Do the dry run first. It writes no data and shows the exact payload, which is
 * the cheapest way to catch a field GHL has since renamed.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};

const DRY = flag('--dry-run');
const ONLY = value('--only', '');
const LIMIT = Number(value('--limit', '0')) || 0;
const IN = path.resolve(ROOT, value('--in', 'blog/import/posts.json'));

const BASE = (process.env.GHL_API_BASE || 'https://services.leadconnectorhq.com').replace(/\/$/, '');
const LOCATION = process.env.GHL_LOCATION_ID || '';
const TOKEN = process.env.BLOG_API_TOKEN || '';
const VERSION = process.env.BLOG_API_VERSION || '2021-07-28';

const headers = {
  Authorization: `Bearer ${TOKEN}`,
  Version: VERSION,
  accept: 'application/json',
  'content-type': 'application/json',
};

// ---------- api --------------------------------------------------------------
async function api(method, pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text }; }
  if (!res.ok) {
    // GHL's own message is far more useful than anything invented here.
    const msg = (data && (data.message || data.error)) || text.slice(0, 300) || res.statusText;
    throw new Error(`${method} ${pathname} → ${res.status}: ${msg}`);
  }
  return data;
}

/** GHL wraps list results under a few different keys depending on endpoint. */
function list(data, ...keys) {
  if (Array.isArray(data)) return data;
  for (const k of [...keys, 'data', 'blogs', 'posts', 'authors', 'categories']) {
    if (data && Array.isArray(data[k])) return data[k];
  }
  if (data && data.data && !Array.isArray(data.data)) return list(data.data, ...keys);
  return [];
}

const idOf = (x) => x && (x._id || x.id);

// ---------- main -------------------------------------------------------------
(async () => {
  if (!fs.existsSync(IN)) {
    console.error(`nothing to push: ${path.relative(ROOT, IN)} does not exist`);
    console.error('run: node blog/wp-import.js --in blog/import/wp-export.json');
    process.exit(1);
  }

  const parsed = JSON.parse(fs.readFileSync(IN, 'utf8'));
  let posts = Array.isArray(parsed) ? parsed : parsed.posts || [];
  if (ONLY) posts = posts.filter((p) => p.slug === ONLY);
  if (LIMIT) posts = posts.slice(0, LIMIT);

  if (!posts.length) {
    console.error(ONLY ? `no post with slug "${ONLY}"` : 'no posts to push');
    process.exit(1);
  }

  if (!TOKEN || !LOCATION) {
    console.error('set GHL_LOCATION_ID and BLOG_API_TOKEN first.');
    console.error('the token is a live credential — export it in your shell, do not put it in a file.');
    process.exit(1);
  }

  // The blog, the author and the category all have to exist before a post can
  // reference them, and GHL wants their ids rather than their names.
  console.log(`reading the location's blog setup from ${BASE} …`);
  const sites = list(await api('GET', `/blogs/site/all?locationId=${encodeURIComponent(LOCATION)}&limit=50&skip=0`), 'sites');
  if (!sites.length) {
    console.error('this location has no blog yet. Create one in Growth Suite (Sites → Blogs) and run this again.');
    process.exit(1);
  }
  const blogId = idOf(sites[0]);
  console.log(`  blog: ${sites[0].name || blogId}${sites.length > 1 ? ` (of ${sites.length}; using the first)` : ''}`);

  const authors = list(await api('GET', `/blogs/authors?locationId=${encodeURIComponent(LOCATION)}&limit=100&offset=0`), 'authors');
  const authorId = idOf(authors[0]);
  console.log(`  author: ${authors.length ? (authors[0].name || authorId) : 'none found — posts will be sent without one'}`);

  const categories = list(await api('GET', `/blogs/categories?locationId=${encodeURIComponent(LOCATION)}&limit=100&offset=0`), 'categories');
  const categoryIds = categories.length ? [idOf(categories[0])] : [];
  console.log(`  category: ${categories.length ? (categories[0].label || categories[0].name) : 'none found — posts will be sent without one'}`);

  // Anything already there is updated in place, so a re-run never duplicates.
  const existing = new Map();
  try {
    const current = list(
      await api('GET', `/blogs/posts/all?locationId=${encodeURIComponent(LOCATION)}&blogId=${encodeURIComponent(blogId)}&limit=100&offset=0`),
      'blogs',
    );
    current.forEach((p) => { if (p && p.urlSlug) existing.set(p.urlSlug, idOf(p)); });
    console.log(`  already published: ${existing.size}`);
  } catch (err) {
    console.warn(`  could not list existing posts (${err.message}) — treating every post as new`);
  }

  const payloadFor = (p) => ({
    title: p.title,
    locationId: LOCATION,
    blogId,
    imageUrl: p.image || '',
    imageAltText: p.imageAlt || p.title,
    description: p.seoDescription || p.excerpt || '',
    rawHTML: p.content,
    status: 'PUBLISHED',
    urlSlug: p.slug,
    publishedAt: new Date(`${p.publishedAt}T09:00:00.000Z`).toISOString(),
    ...(authorId ? { author: authorId } : {}),
    ...(categoryIds.length ? { categories: categoryIds } : {}),
    tags: [],
  });

  if (DRY) {
    console.log(`\n--- dry run: ${posts.length} post(s), nothing sent ---\n`);
    posts.forEach((p) => {
      const body = payloadFor(p);
      const action = existing.has(p.slug) ? `UPDATE ${existing.get(p.slug)}` : 'CREATE';
      console.log(`${action}  ${p.slug}`);
      console.log(`  title       ${body.title}`);
      console.log(`  publishedAt ${body.publishedAt}`);
      console.log(`  imageUrl    ${body.imageUrl || '(none)'}`);
      console.log(`  description ${body.description.slice(0, 90)}`);
      console.log(`  rawHTML     ${body.rawHTML.length} chars`);
      console.log('');
    });
    console.log('re-run without --dry-run to send these.');
    return;
  }

  let created = 0; let updated = 0; const failed = [];
  for (const p of posts) {
    const body = payloadFor(p);
    try {
      if (existing.has(p.slug)) {
        await api('PUT', `/blogs/posts/${existing.get(p.slug)}`, body);
        updated += 1;
        console.log(`updated  ${p.slug}`);
      } else {
        await api('POST', '/blogs/posts', body);
        created += 1;
        console.log(`created  ${p.slug}`);
      }
    } catch (err) {
      failed.push({ slug: p.slug, error: err.message });
      console.error(`FAILED   ${p.slug}: ${err.message}`);
    }
    // GHL rate-limits per second; this keeps a 40-post run comfortably under it.
    await new Promise((r) => setTimeout(r, 250));
  }

  console.log(`\n${created} created, ${updated} updated, ${failed.length} failed`);
  if (failed.length) {
    console.log('\nrerun after fixing these — posts that succeeded will be updated, not duplicated:');
    failed.forEach((f) => console.log(`  ${f.slug}: ${f.error}`));
    process.exitCode = 1;
  }
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
