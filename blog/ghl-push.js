#!/usr/bin/env node
/**
 * Push a converted post library into the Growth Suite (GHL) blog.
 *
 *   node blog/ghl-push.js --dry-run            # print what would be sent
 *   node blog/ghl-push.js                      # actually create them
 *   node blog/ghl-push.js --only some-slug     # one post, to test the shape
 *   node blog/ghl-push.js --limit 3            # the first few, to test the shape
 *   node blog/ghl-push.js --blog "FLMA Blog"   # when the location has several
 *   node blog/ghl-push.js --audit              # what did GHL actually keep?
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
// Read the library back and report which fields survived the round trip.
const AUDIT = flag('--audit');
const ONLY = value('--only', '');
const LIMIT = Number(value('--limit', '0')) || 0;
const IN = path.resolve(ROOT, value('--in', 'blog/import/posts.json'));
// Which blog / author / category to post under, by name or id. Only needed
// when the location has more than one of something.
const BLOG = value('--blog', process.env.GHL_BLOG || '');
const AUTHOR = value('--author', process.env.GHL_AUTHOR || '');
const CATEGORY = value('--category', process.env.GHL_CATEGORY || '');

// GHL rejects any list request asking for more than 50 at a time.
const PAGE = 50;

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

/**
 * Pick one blog / author / category out of what the location has.
 *
 * Silently taking the first is how forty posts end up in the wrong blog, so
 * with more than one and no name given this stops and prints the options.
 * Matching is on name or id, case-insensitively.
 */
function choose(rows, wanted, label, nameOf, flagName) {
  if (!rows.length) {
    if (label === 'blog') {
      console.error('this location has no blog yet. Create one in Growth Suite (Sites → Blogs) and run this again.');
      process.exit(1);
    }
    console.log(`  ${label}: none found — posts will be sent without one`);
    return null;
  }

  if (wanted) {
    const want = wanted.trim().toLowerCase();
    const hit = rows.find((r) => String(nameOf(r) || '').trim().toLowerCase() === want)
      || rows.find((r) => String(idOf(r)) === wanted.trim());
    if (!hit) {
      console.error(`no ${label} called "${wanted}" on this location. Found:`);
      rows.forEach((r) => console.error(`  - ${nameOf(r) || '(unnamed)'}   ${idOf(r)}`));
      process.exit(1);
    }
    console.log(`  ${label}: ${nameOf(hit)}`);
    return hit;
  }

  if (rows.length > 1) {
    console.error(`this location has ${rows.length} ${label}s, so which one is not obvious:`);
    rows.forEach((r) => console.error(`  - ${nameOf(r) || '(unnamed)'}   ${idOf(r)}`));
    console.error(`re-run with ${flagName} "<name>" to say which.`);
    process.exit(1);
  }

  console.log(`  ${label}: ${nameOf(rows[0])}`);
  return rows[0];
}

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
  const blog = choose(sites, BLOG, 'blog', (s) => s.name, '--blog');
  const blogId = idOf(blog);

  const authors = list(await api('GET', `/blogs/authors?locationId=${encodeURIComponent(LOCATION)}&limit=${PAGE}&offset=0`), 'authors');
  const author = choose(authors, AUTHOR, 'author', (a) => a.name, '--author');
  const authorId = idOf(author);

  const categories = list(await api('GET', `/blogs/categories?locationId=${encodeURIComponent(LOCATION)}&limit=${PAGE}&offset=0`), 'categories');
  const category = choose(categories, CATEGORY, 'category', (c) => c.label || c.name, '--category');
  const categoryIds = category ? [idOf(category)] : [];

  // Anything already there is updated in place, so a re-run never duplicates.
  // This has to page: a library bigger than one page would look half-empty and
  // the missing half would be created a second time.
  const existing = new Map();
  let current = [];
  try {
    for (let offset = 0; ; offset += PAGE) {
      const page = list(
        await api('GET', `/blogs/posts/all?locationId=${encodeURIComponent(LOCATION)}`
          + `&blogId=${encodeURIComponent(blogId)}&limit=${PAGE}&offset=${offset}`),
        'blogs',
      );
      current.push(...page);
      if (page.length < PAGE) break;
    }
    current.forEach((p) => { if (p && p.urlSlug) existing.set(p.urlSlug, idOf(p)); });
    console.log(`  already published: ${existing.size}`);
  } catch (err) {
    console.warn(`  could not list existing posts (${err.message}) — treating every post as new`);
  }

  // What did GHL actually keep? Worth asking directly rather than inferring it
  // from a blank space on the rendered page.
  if (AUDIT) {
    console.log(`\n--- what Growth Suite holds: ${current.length} post(s) ---\n`);
    const missing = { imageUrl: [], description: [], publishedAt: [], rawHTML: [] };
    current.forEach((p) => {
      Object.keys(missing).forEach((f) => { if (!p[f]) missing[f].push(p.urlSlug); });
    });
    Object.entries(missing).forEach(([field, slugs]) => {
      const kept = current.length - slugs.length;
      console.log(`${field}: kept on ${kept}/${current.length}`);
      if (slugs.length) console.log(`  missing: ${slugs.slice(0, 5).join(', ')}${slugs.length > 5 ? ` …and ${slugs.length - 5} more` : ''}`);
    });
    const sample = current.find((p) => p.imageUrl);
    console.log(`\nsample imageUrl: ${sample ? sample.imageUrl : '(none stored on any post)'}`);
    return;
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
