#!/usr/bin/env node
/**
 * Build the blog into static HTML.
 *
 * Posts are authored in Growth Suite. This reads them from the website API
 * (same host the gallery already uses) and writes real HTML files, so every
 * post is a normal indexable page rather than something assembled in the
 * browser after load.
 *
 *   node blog/generate.js                 # live: reads BLOG_API
 *   node blog/generate.js --sample        # local preview from posts.sample.json
 *
 * Env:
 *   BLOG_API         full URL returning the posts payload (see README.md)
 *   BLOG_API_TOKEN   optional bearer token, for reading the GHL API directly
 *   BLOG_API_VERSION optional GHL API version header (default 2021-07-28)
 *
 * With no BLOG_API and no --sample, it writes the index in its empty state
 * and exits 0, so a deploy never fails just because the feed is unreachable.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = __dirname;
const SHELL = path.join(ROOT, 'faqs', 'index.html');
// GHL rejects any list request asking for more than 50 at a time.
const PAGE = 50;
// Canonical URLs must name the real production domain. Vercel provides it at
// build time; SITE_URL overrides. Guessing here would be worse than omitting
// the tag, so when neither is set no canonical is written at all.
const SITE = (() => {
  const explicit = process.env.SITE_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel.replace(/^https?:\/\//, '').replace(/\/$/, '')}` : '';
})();

const args = process.argv.slice(2);
const useSample = args.includes('--sample');
// Read a payload off disk instead of the network — how the WordPress import is
// checked over before any of it reaches Growth Suite.
const fileArg = (() => {
  const i = args.indexOf('--file');
  return i !== -1 && args[i + 1] ? path.resolve(ROOT, args[i + 1]) : '';
})();

// ---------- helpers ----------------------------------------------------------
const esc = (s = '') => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const stripTags = (s = '') => String(s).replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ').trim();

function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });
}

function excerptOf(post) {
  if (post.excerpt) return stripTags(post.excerpt);
  const text = stripTags(post.content || '');
  return text.length > 180 ? text.slice(0, 177).trimEnd() + '…' : text;
}

// ---------- page shell -------------------------------------------------------
// Reuse a real page so the blog inherits the site's header, footer, fonts and
// tokens verbatim, and keeps inheriting them whenever those change.
const shellHtml = fs.readFileSync(SHELL, 'utf8');

const BLOG_CSS = `
/* ---- blog ---- */
.flma-site .post-grid {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 1.75rem;
  max-width: 1100px;
  margin-inline: auto;
}
.flma-site .post-card {
  width: calc((100% - 2 * 1.75rem) / 3);
  background: var(--white);
  border: 1px solid var(--rule);
  border-radius: var(--r-md);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  text-decoration: none;
  color: inherit;
  transition: all .2s;
}
@media (max-width: 980px) { .flma-site .post-card { width: calc((100% - 1.75rem) / 2); } }
@media (max-width: 640px) { .flma-site .post-card { width: 100%; } }
.flma-site .post-card:hover {
  border-color: var(--green);
  transform: translateY(-2px);
  box-shadow: 0 15px 30px -15px rgba(134,189,64,0.3);
}
.flma-site .post-card-art { aspect-ratio: 16 / 10; overflow: hidden; background: var(--green-tint); }
.flma-site .post-card-art img { width: 100%; height: 100%; object-fit: cover; }
.flma-site .post-card-body { padding: 1.5rem 1.6rem; display: flex; flex-direction: column; flex: 1; }
.flma-site .post-meta {
  font-size: 0.7rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  font-weight: 700;
  color: var(--orange);
  margin-bottom: 0.6rem;
}
.flma-site .post-meta .sep { color: var(--rule); margin: 0 0.45rem; }
.flma-site .post-meta .post-date { color: var(--text-muted); white-space: nowrap; }
.flma-site .post-card h2 { font-size: 1.3rem; line-height: 1.2; margin-bottom: 0.5rem; }
.flma-site .post-card p { font-size: 0.95rem; line-height: 1.6; color: var(--text); flex: 1; }
.flma-site .post-card .post-cue { font-size: 0.85rem; font-weight: 600; color: var(--green-darker); margin-top: 0.9rem; }

.flma-site .post-empty {
  max-width: 34em;
  margin-inline: auto;
  text-align: center;
  color: var(--text-muted);
}

.flma-site .post-header { max-width: 42em; margin-inline: auto; text-align: center; }
.flma-site .post-header h1 { font-size: clamp(2.1rem, 4.4vw, 3.4rem); margin-bottom: 1rem; }
.flma-site .post-byline { color: var(--text-muted); font-size: 0.95rem; }
.flma-site .post-hero-img {
  max-width: 900px;
  margin: 2.5rem auto 0;
  border-radius: var(--r-md);
  overflow: hidden;
}
.flma-site .post-body { max-width: 38em; margin-inline: auto; }
.flma-site .post-body p { font-size: 1.08rem; line-height: 1.75; color: var(--text); margin-bottom: 1.3rem; }
.flma-site .post-body h2 { font-size: clamp(1.6rem, 3vw, 2.2rem); margin-top: 2.5rem; margin-bottom: 1rem; }
.flma-site .post-body h3 { font-size: 1.3rem; margin-top: 2rem; margin-bottom: 0.7rem; }
.flma-site .post-body ul, .flma-site .post-body ol { margin: 0 0 1.3rem 1.3rem; }
.flma-site .post-body li { margin-bottom: 0.5rem; line-height: 1.7; }
.flma-site .post-body img { border-radius: var(--r-md); margin: 2rem 0; }
.flma-site .post-body blockquote {
  border-left: 3px solid var(--green);
  padding-left: 1.3rem;
  margin: 2rem 0;
  font-family: var(--display);
  font-style: italic;
  font-size: 1.2rem;
  color: var(--ink);
}
.flma-site .post-back { text-align: center; margin-top: 3rem; }
`;

function renderShell({ title, description, canonical, main }) {
  let html = shellHtml;

  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`);
  html = html.replace(/<meta name="description" content="[\s\S]*?">/,
    `<meta name="description" content="${esc(description)}">`);
  html = html.replace(/<meta property="og:title" content="[\s\S]*?">/,
    `<meta property="og:title" content="${esc(title)}">`);
  html = html.replace(/<meta property="og:description" content="[\s\S]*?">/,
    `<meta property="og:description" content="${esc(description)}">`);
  if (canonical) {
    html = html.replace('<meta property="og:type" content="website">',
      `<meta property="og:type" content="website">\n<link rel="canonical" href="${esc(canonical)}">`);
  }

  html = html.replace('</style>', `${BLOG_CSS}\n</style>`);

  // The shell's own nav highlight belongs to the page it came from; these
  // pages are the blog, so mark that instead.
  html = html.replace(/ class="active"/g, '');
  // Both header lists - the desktop nav and the mobile menu - but not the
  // footer, which has no active state. Blog sits under Parent Resources now,
  // so its parent highlights too, the way every other nested page does.
  html = html.replace(/<header class="site-header">[\s\S]*?<\/header>/, (header) => header
    .split('<li><a href="/blog">Blog</a></li>')
    .join('<li><a href="/blog" class="active">Blog</a></li>')
    .split('<li class="sub"><a href="/blog">Blog</a></li>')
    .join('<li class="sub"><a href="/blog" class="active">Blog</a></li>')
    .split('<a href="/parent-resources">Parent Resources <span class="caret">&#9662;</span></a>')
    .join('<a href="/parent-resources" class="active">Parent Resources <span class="caret">&#9662;</span></a>')
    .split('<li><a href="/parent-resources">Parent Resources</a></li>\n        <li class="sub"><a href="/blog" class="active">Blog</a></li>')
    .join('<li><a href="/parent-resources" class="active">Parent Resources</a></li>\n        <li class="sub"><a href="/blog" class="active">Blog</a></li>'));

  const start = html.indexOf('<main>');
  const end = html.indexOf('</main>');
  if (start === -1 || end === -1) throw new Error('shell has no <main> block');
  return html.slice(0, start + '<main>'.length) + '\n' + main + '\n  ' + html.slice(end);
}

// ---------- page bodies ------------------------------------------------------
const CTA_BAND = `
  <section class="cta-band">
    <div class="container">
      <span class="eyebrow">Connect With Us</span>
      <h2>Come see it in person.</h2>
      <p class="lede">Reading about a Montessori classroom only goes so far. Visit us, call with questions, or start an application.</p>
      <div class="btns">
        <a href="/admission" class="btn btn-primary">Visit our Admission Center</a>
        <a href="tel:+19163519448" class="btn btn-orange">Call (916) 351-9448</a>
      </div>
    </div>
  </section>`;

function renderIndex(posts) {
  const cards = posts.map((p) => `
        <a href="/blog/${esc(p.slug)}" class="post-card">
          ${p.image ? `<div class="post-card-art"><img src="${esc(p.image)}" alt="${esc(p.imageAlt || '')}" loading="lazy"></div>` : ''}
          <div class="post-card-body">
            <div class="post-meta">${p.category ? esc(p.category) : 'Notes'}<span class="sep">·</span><span class="post-date">${esc(formatDate(p.publishedAt))}</span></div>
            <h2>${esc(p.title)}</h2>
            <p>${esc(excerptOf(p))}</p>
            <span class="post-cue">Read more &rarr;</span>
          </div>
        </a>`).join('\n');

  const body = posts.length ? `
      <div class="post-grid">
${cards}
      </div>` : `
      <div class="post-empty">
        <p>New posts are on the way. In the meantime, the best look at our classrooms is an in-person visit.</p>
        <a href="/admission" class="btn btn-primary" style="margin-top:1rem;">Visit our Admission Center</a>
      </div>`;

  return `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">From Our Classrooms</span>
      <h1>Notes from Folsom Lake Montessori</h1>
      <p class="lede">Montessori explained by the people who practice it every day &mdash; what the materials do, how children grow into them, and what it looks like at home.</p>
    </div>
  </section>

  <section style="padding-top: clamp(2.5rem, 5vw, 4rem);">
    <div class="container">${body}
    </div>
  </section>
${CTA_BAND}`;
}

function renderPost(post) {
  return `
  <section class="page-hero">
    <div class="container">
      <div class="post-header">
        <div class="post-meta">${post.category ? esc(post.category) : 'Notes'}<span class="sep">·</span><span class="post-date">${esc(formatDate(post.publishedAt))}</span></div>
        <h1>${esc(post.title)}</h1>
        ${post.author ? `<p class="post-byline">By ${esc(post.author)}</p>` : ''}
      </div>
      ${post.image ? `<div class="post-hero-img"><img src="${esc(post.image)}" alt="${esc(post.imageAlt || '')}"></div>` : ''}
    </div>
  </section>

  <section style="padding-top: clamp(2rem, 4vw, 3rem);">
    <div class="container">
      <div class="post-body">
${post.content || ''}
      </div>
      <div class="post-back"><a href="/blog" class="btn btn-secondary">&larr; All posts</a></div>
    </div>
  </section>
${CTA_BAND}`;
}

// ---------- normalising ------------------------------------------------------
// GHL names its blog fields differently (urlSlug, rawHTML, imageUrl…), so accept
// either its shape or the plain one documented in README.md.

// Filled in from /blogs/authors and /blogs/categories before any post is
// normalised. GHL stores both as ids on the post itself.
const AUTHOR_NAMES = new Map();
const CATEGORY_NAMES = new Map();

// A GHL id is a long run of letters and digits with no spaces. A person's name
// or a category label is not. Printing an id where a name belongs puts
// "By 68f3a1c9d2e4b5…" under every post, so anything id-shaped is dropped.
const looksLikeId = (s) => /^[A-Za-z0-9_-]{16,}$/.test(String(s || ''));

/** A display name for an id, a nested object, or a plain string. */
function nameOf(value, lookup) {
  if (!value) return '';
  if (typeof value === 'string') {
    if (lookup.has(value)) return lookup.get(value);
    return looksLikeId(value) ? '' : value;
  }
  const id = value._id || value.id;
  if (id && lookup.has(id)) return lookup.get(id);
  const label = value.name || value.label || '';
  return looksLikeId(label) ? '' : label;
}

function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const status = String(raw.status || 'published').toLowerCase();
  const categories = Array.isArray(raw.categories) ? raw.categories : [];
  const categoryName = categories
    .map((c) => nameOf(c, CATEGORY_NAMES))
    .find(Boolean) || (looksLikeId(raw.category) ? '' : raw.category) || '';

  return {
    id: raw._id || raw.id || '',
    slug: raw.urlSlug || raw.slug || '',
    title: raw.title || '',
    content: raw.rawHTML || raw.content || '',
    excerpt: raw.excerpt || raw.description || '',
    author: nameOf(raw.author, AUTHOR_NAMES),
    category: categoryName,
    publishedAt: raw.publishedAt || raw.publishedDate || raw.updatedAt || '',
    status,
    image: raw.imageUrl || raw.image || '',
    imageAlt: raw.imageAltText || raw.imageAlt || '',
    seoTitle: raw.seoTitle || (raw.seo && raw.seo.title) || '',
    seoDescription: raw.seoDescription || (raw.seo && raw.seo.description) || raw.description || '',
  };
}

// GHL nests the array under a few different keys depending on endpoint.
function unwrap(data) {
  if (Array.isArray(data)) return data;
  for (const key of ['posts', 'blogs', 'blogPosts', 'authors', 'categories', 'data']) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  if (Array.isArray(data?.data?.posts)) return data.data.posts;
  return [];
}

// ---------- fetch ------------------------------------------------------------
async function fetchPage(url, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 200)}` : ''}`);
  }
  return unwrap(await res.json());
}

async function fetchAllPages(api, headers) {
  const url = new URL(api);
  const limit = Number(url.searchParams.get('limit')) || 0;
  let offset = Number(url.searchParams.get('offset')) || 0;
  const collected = [];

  // GHL caps each response at `limit`; keep paging while it returns full ones
  // so post 11 onward doesn't quietly vanish from the site.
  for (let page = 0; page < 20; page++) {
    if (limit) url.searchParams.set('offset', String(offset));
    const batch = await fetchPage(url.toString(), headers);
    collected.push(...batch);
    if (!limit || batch.length < limit) break;
    offset += limit;
  }
  return collected;
}

// Connection details, kept once the feed is configured so single posts can be
// fetched later in the build.
const GHL = { headers: null, base: '' };

// The listing carries everything about a post except its body, so each post
// that needs one is asked for on its own. Best effort: a post that cannot be
// fetched is left bodiless, and the caller decides what that means.
async function fetchBodies(list) {
  if (!list.length || !GHL.headers) return;
  let got = 0;
  let firstFailure = '';
  for (const p of list) {
    if (!p.id) continue;
    try {
      // The id is in the path, and GHL still insists on the location as a query.
      const res = await fetch(
        `${GHL.base}/blogs/posts/${encodeURIComponent(p.id)}?locationId=${encodeURIComponent(process.env.GHL_LOCATION_ID || '')}`,
        { headers: GHL.headers },
      );
      const text = await res.text();
      if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 160)}`);
      const data = JSON.parse(text);
      const post = data.blogPost || data.blog || data.post || data.data || data;
      const body = post && (post.rawHTML || post.content || '');
      if (stripTags(body)) { p.content = body; got += 1; }
    } catch (err) {
      if (!firstFailure) firstFailure = err.message;
    }
  }
  console.log(`fetched bodies for ${got} of ${list.length} post(s) written in Growth Suite`);
  if (firstFailure) console.warn(`  first failure: ${firstFailure}`);
}

// Find the location's blogs, so nobody has to look up a blog id by hand and
// paste it into an environment variable.
async function discoverGhlPosts(headers) {
  const base = process.env.GHL_API_BASE || 'https://services.leadconnectorhq.com';
  const location = process.env.GHL_LOCATION_ID;

  const sites = await fetchAllPages(
    `${base}/blogs/site/all?locationId=${encodeURIComponent(location)}&limit=50&skip=0`,
    headers,
  );
  // A location can hold more than one blog, and the others are not this site's
  // — GHL_BLOG names the one to publish. Without it every blog is read, which
  // is right for the common case of exactly one.
  const wanted = (process.env.GHL_BLOG || '').trim().toLowerCase();
  const chosen = wanted
    ? sites.filter((b) => String(b && b.name || '').trim().toLowerCase() === wanted
      || String(b && (b._id || b.id)) === process.env.GHL_BLOG.trim())
    : sites;

  if (wanted && !chosen.length) {
    console.warn(`no blog called "${process.env.GHL_BLOG}" on this location. Found: `
      + `${sites.map((b) => b && b.name).filter(Boolean).join(', ') || '(none named)'}`);
    return [];
  }

  const blogIds = chosen.map((b) => b && (b._id || b.id)).filter(Boolean);

  if (!blogIds.length) {
    console.warn('no blogs found on this location — create one in Growth Suite under Sites → Blogs.');
    return [];
  }
  console.log(`reading ${blogIds.length} of ${sites.length} blog(s) on location ${location}`
    + `${wanted ? `: ${process.env.GHL_BLOG}` : ''}`);

  // Posts carry author and category ids, not names. Resolve them once here so
  // the templates have something to print. A failure is not fatal: the byline
  // and the category label are decoration, and losing them beats losing the
  // deploy.
  await Promise.all([
    ['/blogs/authors', AUTHOR_NAMES],
    ['/blogs/categories', CATEGORY_NAMES],
  ].map(async ([endpoint, into]) => {
    try {
      const rows = await fetchAllPages(
        `${base}${endpoint}?locationId=${encodeURIComponent(location)}&limit=${PAGE}&offset=0`,
        headers,
      );
      rows.forEach((row) => {
        const id = row && (row._id || row.id);
        const name = row && (row.name || row.label);
        if (id && name) into.set(id, name);
      });
      console.log(`resolved ${into.size} ${endpoint.split('/').pop()}`);
    } catch (err) {
      console.warn(`could not read ${endpoint} (${err.message}) — posts will show no `
        + `${endpoint.includes('authors') ? 'byline' : 'category'}`);
    }
  }));

  const posts = [];
  for (const blogId of blogIds) {
    // Without a status filter the listing answers {"blogs":[]} for a blog
    // that holds forty published posts. Learned the hard way.
    posts.push(...await fetchAllPages(
      `${base}/blogs/posts/all?locationId=${encodeURIComponent(location)}`
      + `&blogId=${encodeURIComponent(blogId)}&status=PUBLISHED&limit=${PAGE}&offset=0`,
      headers,
    ));
  }
  return posts;
}

async function loadPosts() {
  if (useSample || fileArg) {
    const file = fileArg || path.join(__dirname, 'posts.sample.json');
    console.log('reading posts from', path.relative(ROOT, file));
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : data.posts || [];
  }

  const api = process.env.BLOG_API;
  const token = process.env.BLOG_API_TOKEN;
  const location = process.env.GHL_LOCATION_ID;

  if (!api && !(token && location)) {
    console.warn('no blog source configured — set GHL_LOCATION_ID and BLOG_API_TOKEN '
      + '(or BLOG_API).');
    return [];
  }

  const headers = { accept: 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    headers.Version = process.env.BLOG_API_VERSION || '2021-07-28';
  }
  GHL.headers = headers;
  GHL.base = process.env.GHL_API_BASE || 'https://services.leadconnectorhq.com';

  try {
    // An explicit BLOG_API wins, so a middleware endpoint or a hand-built GHL
    // URL can still override the discovery path.
    const posts = api
      ? await fetchAllPages(api, headers)
      : await discoverGhlPosts(headers);
    console.log(`fetched ${posts.length} post(s)`);
    return posts;
  } catch (err) {
    // A broken feed must not take the whole site's deploy down with it.
    console.error('could not read the blog feed:', err.message);
    return [];
  }
}

// ---------- main -------------------------------------------------------------
(async () => {
  const publishable = (list) => list
    .map(normalize).filter(Boolean)
    .filter((p) => p.slug && p.title)
    .filter((p) => p.status === 'published')
    .sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));

  let all = await loadPosts();
  let posts = publishable(all);

  // Growth Suite is the source of truth when it answers. When it does not -
  // missing variables, a rejected token, an outage, or simply nothing
  // published yet - the imported library is a known-good baseline, and a blog
  // with forty posts in it must never deploy as an empty page because of a
  // build-time hiccup. It is only used when the live feed yields nothing, so
  // it can never resurrect a post that was deliberately removed upstream.
  const baseline = path.join(__dirname, 'import', 'posts.json');
  const haveBaseline = !useSample && !fileArg && fs.existsSync(baseline);
  if (!posts.length && haveBaseline) {
    console.warn(`the live feed yielded no published posts — falling back to ${path.relative(ROOT, baseline)}`);
    all = JSON.parse(fs.readFileSync(baseline, 'utf8')).posts || [];
    posts = publishable(all);
  } else if (haveBaseline) {
    // GHL's listing carries everything about a post except its body. For the
    // imported library the body is in the baseline, keyed by slug, so take the
    // live feed's word on title, image, date and status, and its body from
    // here. A post with no body anywhere is not published: an empty page is
    // worse than a missing one.
    const bodies = new Map(
      (JSON.parse(fs.readFileSync(baseline, 'utf8')).posts || [])
        .map(normalize).filter(Boolean).map((p) => [p.slug, p]),
    );

    // Posts written in Growth Suite have no baseline. Their body has to come
    // from GHL itself, one request per post, before the baseline is consulted.
    await fetchBodies(posts.filter((p) => !stripTags(p.content) && !bodies.has(p.slug)));

    let filled = 0;
    const dropped = [];
    posts = posts.filter((p) => {
      if (stripTags(p.content)) return true;
      const b = bodies.get(p.slug);
      if (b && stripTags(b.content)) {
        p.content = b.content;
        p.excerpt = p.excerpt || b.excerpt;
        p.seoDescription = p.seoDescription || b.seoDescription;
        filled += 1;
        return true;
      }
      dropped.push(p.slug);
      return false;
    });
    if (filled) console.log(`${filled} post(s) took their body from ${path.relative(ROOT, baseline)}`);
    if (dropped.length) {
      console.warn(`${dropped.length} post(s) have no body in the live feed or the baseline and were not published: ${dropped.join(', ')}`);
    }
  }

  if (all.length !== posts.length) {
    console.log(`skipped ${all.length - posts.length} post(s): unpublished, or missing a slug or title`);
  }

  // Drop previously generated post pages first, so a post unpublished or
  // renamed in Growth Suite doesn't leave its old URL live.
  for (const entry of fs.readdirSync(OUT, { withFileTypes: true })) {
    if (entry.isDirectory() && fs.existsSync(path.join(OUT, entry.name, 'index.html'))) {
      fs.rmSync(path.join(OUT, entry.name), { recursive: true, force: true });
    }
  }

  fs.writeFileSync(path.join(OUT, 'index.html'), renderShell({
    title: 'Blog — Folsom Lake Montessori Academy',
    description: 'Montessori explained by the guides who practice it — the materials, the classrooms, and what it looks like at home.',
    canonical: SITE ? `${SITE}/blog` : '',
    main: renderIndex(posts),
  }));

  for (const post of posts) {
    const dir = path.join(OUT, post.slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), renderShell({
      title: `${post.seoTitle || post.title} — Folsom Lake Montessori Academy`,
      description: post.seoDescription || excerptOf(post),
      canonical: SITE ? `${SITE}/blog/${post.slug}` : '',
      main: renderPost(post),
    }));
  }

  console.log(`wrote /blog and ${posts.length} post page(s)`);
})();
