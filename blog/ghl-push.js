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
 *   node blog/ghl-push.js --dedupe [--yes]     # list / archive numbered duplicate copies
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
// Find which field the API is rejecting, by removing them one at a time.
const PROBE = flag('--probe');
// Find (and with --yes, archive) numbered duplicate copies of known posts.
const DEDUPE = flag('--dedupe');
const YES = flag('--yes');
const ONLY = value('--only', '');
const LIMIT = Number(value('--limit', '0')) || 0;
const IN = path.resolve(ROOT, value('--in', 'blog/import/posts.json'));
// Which blog / author / category to post under, by name or id. Only needed
// when the location has more than one of something.
const BLOG = value('--blog', process.env.GHL_BLOG || '');
const AUTHOR = value('--author', process.env.GHL_AUTHOR || '');
const CATEGORY = value('--category', process.env.GHL_CATEGORY || '');
// Post without an author or a category. Both are optional to GHL, and a stale
// id for either is enough to reject the whole create.
const NO_AUTHOR = flag('--no-author');
const NO_CATEGORY = flag('--no-category');
// Where the site is served from, used to turn /img/blog/… into a real URL.
const SITE = (value('--site', process.env.SITE_URL || '')).replace(/\/$/, '');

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
// The body of the most recent response, kept so an audit that finds nothing
// can show what GHL actually said rather than what this script made of it.
let lastRaw = '';

async function api(method, pathname, body) {
  const res = await fetch(`${BASE}${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  lastRaw = text;
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text }; }
  if (!res.ok) {
    // GHL's own message is far more useful than anything invented here. Its
    // top-level "message" is often generic ("Error while blog create") while
    // the real reason sits in a nested errors/details array, so keep both.
    const parts = [];
    if (data && (data.message || data.error)) parts.push(data.message || data.error);
    const detail = data && (data.errors || data.details || data.error_description);
    if (detail) parts.push(typeof detail === 'string' ? detail : JSON.stringify(detail));
    if (!parts.length) parts.push(text.slice(0, 300) || res.statusText);
    throw new Error(`${method} ${pathname} → ${res.status}: ${parts.join(' | ')}`);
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

// The images live in this repo, so posts.json stores them as /img/blog/… —
// a path that keeps working when the site moves to its real domain. GHL wants
// a real URL, so they become absolute here, at the last moment, rather than
// being written into the repo pinned to whatever host the site is on today.
function absolute(url) {
  const u = String(url || '');
  if (!u || /^https?:\/\//i.test(u)) return u;
  if (!u.startsWith('/')) return u;
  if (!SITE) return u;
  return SITE + u;
}

const rewriteBodyImages = (html) => String(html || '')
  .replace(/(<img[^>]+src=")(\/[^"]*)(")/gi, (m, a, src, b) => `${a}${absolute(src)}${b}`);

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

  // A relative imageUrl is rejected by GHL with a generic 404 on every single
  // post, which reads as a broken script rather than a missing setting. Catch
  // it here, before anything is sent.
  // Only when something would actually be sent: an audit reads, a probe
  // carries its own image, and neither needs the site's address.
  const relative = posts.filter((p) => p.image && p.image.startsWith('/'));
  if (relative.length && !SITE && !AUDIT && !PROBE) {
    console.error(`${relative.length} post(s) point at images in this repo (e.g. ${relative[0].image}).`);
    console.error('Growth Suite needs a full URL, so set SITE_URL to wherever the site is served from');
    console.error('  e.g. SITE_URL=https://flma-vercel.vercel.app');
    console.error('or pass --site https://…');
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

  let authorId = '';
  if (NO_AUTHOR) {
    console.log('  author: skipped (--no-author)');
  } else {
    const authors = list(await api('GET', `/blogs/authors?locationId=${encodeURIComponent(LOCATION)}&limit=${PAGE}&offset=0`), 'authors');
    authorId = idOf(choose(authors, AUTHOR, 'author', (a) => a.name, '--author'));
  }

  let categoryIds = [];
  if (NO_CATEGORY) {
    console.log('  category: skipped (--no-category)');
  } else {
    const categories = list(await api('GET', `/blogs/categories?locationId=${encodeURIComponent(LOCATION)}&limit=${PAGE}&offset=0`), 'categories');
    const category = choose(categories, CATEGORY, 'category', (c) => c.label || c.name, '--category');
    categoryIds = category ? [idOf(category)] : [];
  }

  // Anything already there is updated in place, so a re-run never duplicates.
  // This has to page: a library bigger than one page would look half-empty and
  // the missing half would be created a second time.
  // GHL answers {"blogs":[]} to a listing with no status filter, however many
  // posts the blog holds - which is how this script spent a week creating
  // duplicates while reporting "already published: 0". Every status is asked
  // for, so a draft with the same slug is found too and updated rather than
  // doubled.
  const existing = new Map();
  let current = [];
  try {
    for (const status of ['PUBLISHED', 'DRAFT', 'SCHEDULED', 'ARCHIVED']) {
      for (let offset = 0; ; offset += PAGE) {
        const page = list(
          await api('GET', `/blogs/posts/all?locationId=${encodeURIComponent(LOCATION)}`
            + `&blogId=${encodeURIComponent(blogId)}&status=${status}&limit=${PAGE}&offset=${offset}`),
          'blogs',
        );
        current.push(...page.map((p) => ({ ...p, status: p.status || status })));
        if (page.length < PAGE) break;
      }
    }
    current.forEach((p) => { if (p && p.urlSlug && !existing.has(p.urlSlug)) existing.set(p.urlSlug, idOf(p)); });
    console.log(`  already in the blog: ${existing.size} (${current.filter((p) => p.status === 'PUBLISHED').length} published)`);
  } catch (err) {
    console.warn(`  could not list existing posts (${err.message}) — treating every post as new`);
  }

  // Duplicates made by the bug above: GHL keeps a slug unique by appending a
  // number, so a second copy of "some-post" is "some-post-5959". A post whose
  // slug is a known slug plus such a suffix is a copy, and is archived rather
  // than deleted - archived posts never render, and nothing is destroyed.
  if (DEDUPE) {
    const known = new Set(posts.map((p) => p.slug));
    const copies = current.filter((p) => {
      const m = /^(.*)-(\d{2,6})$/.exec(p.urlSlug || '');
      return m && known.has(m[1]) && p.status !== 'ARCHIVED';
    });
    console.log(`\n--- duplicates: ${copies.length} ---\n`);
    copies.forEach((p) => console.log(`  ${p.urlSlug}   ${idOf(p)}   ${p.status}`));
    if (!copies.length) return;
    if (!YES) {
      console.log('\nre-run with --yes to archive these. Nothing is deleted.');
      return;
    }
    let archived = 0;
    for (const p of copies) {
      try {
        await api('PUT', `/blogs/posts/${idOf(p)}`, {
          title: p.title, locationId: LOCATION, blogId,
          rawHTML: p.rawHTML || '<p></p>', description: p.description || '',
          urlSlug: p.urlSlug, imageUrl: p.imageUrl || '', imageAltText: p.imageAltText || '',
          publishedAt: p.publishedAt || new Date().toISOString(),
          ...(authorId ? { author: authorId } : {}),
          ...(categoryIds.length ? { categories: categoryIds } : {}),
          status: 'ARCHIVED',
        });
        archived += 1;
        console.log(`archived ${p.urlSlug}`);
      } catch (err) {
        console.error(`FAILED   ${p.urlSlug}: ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    console.log(`\n${archived} of ${copies.length} archived`);
    return;
  }

  // What did GHL actually keep? Worth asking directly rather than inferring it
  // from a blank space on the rendered page.
  if (AUDIT) {
    console.log(`\n--- what Growth Suite holds: ${current.length} post(s) ---\n`);

    // Zero is the interesting answer: either the posts are gone, or the
    // listing is being read wrong. Only the raw body can tell those apart, so
    // show it, then ask the same question a few slightly different ways.
    if (!current.length) {
      const show = (label, raw) => console.log(`${label}\n  ${String(raw || '(empty body)').replace(/\s+/g, ' ').slice(0, 700)}\n`);
      show('raw body of the listing as sent:', lastRaw);
      const loc = encodeURIComponent(LOCATION);
      const variants = [
        ['without offset', `/blogs/posts/all?locationId=${loc}&blogId=${encodeURIComponent(blogId)}&limit=10`],
        ['with skip instead of offset', `/blogs/posts/all?locationId=${loc}&blogId=${encodeURIComponent(blogId)}&limit=10&skip=0`],
        ['with status=PUBLISHED', `/blogs/posts/all?locationId=${loc}&blogId=${encodeURIComponent(blogId)}&limit=10&offset=0&status=PUBLISHED`],
        ['without blogId', `/blogs/posts/all?locationId=${loc}&limit=10&offset=0`],
      ];
      for (const [label, url] of variants) {
        try {
          const data = await api('GET', url);
          const rows = list(data, 'blogs');
          show(`${label} → ${rows.length} post(s); raw:`, lastRaw);
        } catch (err) {
          show(`${label} → error:`, err.message);
        }
      }
    }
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

    // The listing never carries a body. The site build fetches posts one at a
    // time to get it, so show what that request actually returns.
    const one = current.find((p) => idOf(p));
    if (one) {
      try {
        const data = await api('GET', `/blogs/posts/${encodeURIComponent(idOf(one))}?locationId=${encodeURIComponent(LOCATION)}`);
        const post = data.blogPost || data.blog || data.post || data.data || data;
        const body = (post && (post.rawHTML || post.content)) || '';
        console.log(`\nGET /blogs/posts/{id} for "${one.urlSlug}":`);
        console.log(`  top-level keys: ${Object.keys(data || {}).join(', ')}`);
        console.log(`  post keys: ${Object.keys(post || {}).join(', ')}`);
        console.log(`  body: ${body ? `${body.length} chars` : 'NONE'}`);
        console.log(`  raw: ${String(lastRaw).replace(/\s+/g, ' ').slice(0, 400)}`);
      } catch (err) {
        console.log(`\nGET /blogs/posts/{id} → ${err.message}`);
      }
    }
    return;
  }

  // When every create fails on a payload that worked yesterday, the useful
  // question is which field GHL has stopped accepting. This sends the same
  // post several times with one thing removed each time and reports what got
  // through — a bisect against the live API, which beats guessing from here.
  if (PROBE) {
    console.log('\n--- resolved ids ---');
    console.log(`  blogId     ${blogId}`);
    console.log(`  authorId   ${authorId || '(none)'}`);
    console.log(`  categoryId ${categoryIds[0] || '(none)'}`);

    const base = {
      title: 'Import probe — safe to delete',
      locationId: LOCATION,
      blogId,
      rawHTML: '<p>Created by the import probe to test which fields the API accepts. Safe to delete.</p>',
      description: 'Created by the import probe. Safe to delete.',
      status: 'PUBLISHED',
      publishedAt: '2026-01-01T09:00:00.000Z',
      imageUrl: 'https://folsomlakemontessori.org/wp-content/uploads/2022/11/IMG_7804.jpg',
      imageAltText: 'probe',
      ...(authorId ? { author: authorId } : {}),
      ...(categoryIds.length ? { categories: categoryIds } : {}),
    };

    const drop = (obj, ...fields) => {
      const copy = { ...obj };
      fields.forEach((f) => delete copy[f]);
      return copy;
    };

    const variants = [
      ['everything, as the real push sends it', base],
      ['without categories', drop(base, 'categories')],
      ['without author', drop(base, 'author')],
      ['without author or categories', drop(base, 'author', 'categories')],
      ['without imageUrl', drop(base, 'imageUrl', 'imageAltText')],
      ['without publishedAt', drop(base, 'publishedAt')],
      ['bare minimum', drop(base, 'author', 'categories', 'imageUrl', 'imageAltText', 'publishedAt', 'description')],
    ];

    console.log('\n--- probing ---\n');
    for (let i = 0; i < variants.length; i += 1) {
      const [label, payload] = variants[i];
      try {
        await api('POST', '/blogs/posts', { ...payload, urlSlug: `zz-import-probe-${i + 1}` });
        console.log(`  OK    ${label}`);
      } catch (err) {
        console.log(`  fail  ${label}`);
        console.log(`          ${err.message.replace('POST /blogs/posts → ', '')}`);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    console.log('\nThe first OK line names the field to drop. Delete any zz-import-probe-* '
      + 'posts from the blog afterwards.');
    return;
  }

  const payloadFor = (p) => ({
    title: p.title,
    locationId: LOCATION,
    blogId,
    imageUrl: absolute(p.image),
    imageAltText: p.imageAlt || p.title,
    description: p.seoDescription || p.excerpt || '',
    rawHTML: rewriteBodyImages(p.content),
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
