#!/usr/bin/env node
/**
 * Convert the school's existing WordPress library into the blog payload shape.
 *
 *   node blog/wp-import.js --in blog/import/wp-export.json
 *
 * Input is whatever the old site's REST API returns:
 *   https://folsomlakemontessori.org/wp-json/wp/v2/posts?per_page=100
 *
 * Output (blog/import/):
 *   posts.json      the converted library, ready for generate.js or ghl-push.js
 *   REPORT.md       what changed, and what still needs a human decision
 *   redirects.json  old URL -> new URL, for vercel.json
 *   images.txt      every image the posts still point at on the old domain
 *
 * The conversion is deliberately lossless about words and aggressive about
 * markup. WordPress wrapped every paragraph in <span style="font-weight:400">
 * and faked headings with one-item <ol>s; none of that survives, and none of
 * it was content.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'import');

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};
const IN = path.resolve(ROOT, argValue('--in', 'blog/import/wp-export.json'));
// The old site republished its whole archive on one day in 2022, so every
// pre-2022 post carries the same WordPress date. Most of them state their real
// date in the body. Prefer the real one unless told otherwise.
const KEEP_WP_DATES = args.includes('--keep-wp-dates');

// Old site path -> where that page lives now. Anything unmapped is reported
// rather than guessed at.
const LINK_MAP = new Map(Object.entries({
  '/': '/',
  '/infant-care-program/': '/programs/infant-care',
  '/programs/infant-care-program/': '/programs/infant-care',
  '/preschool/': '/programs/pre-k',
  '/pre-k-kindergarten/': '/programs/pre-k',
  '/programs/kindergarten-program/': '/programs/kindergarten',
  '/programs/transitional-kindergarten-and-kindergarten-program/': '/programs/kindergarten',
  '/programs/school-age-before-after-school/': '/programs/elementary',
  '/programs/extracurricular-activities/': '/programs/elementary',
  '/programs/': '/#programs',
  '/montessori-method/': '/our-approach',
  '/contact/': '/contact',
  '/contact/#enquire': '/contact#contactCard',
}));

// One post has a second, unrelated article pasted onto the end of it — the
// kindergarten piece runs out and a school-age piece starts under its own
// title. Splitting is a content judgement, so it is written down here by name
// rather than guessed at, and the orphaned half is set aside for review
// instead of being published under someone else's headline.
const SPLIT_AT = new Map(Object.entries({
  'best-kindergarten-in-folsom-ca-benefits': 'Best School Age Program Folsom: A Complete Guide for Parents',
}));

// Read while going through the library. Nothing here is detectable from the
// markup — it is a judgement about the writing, recorded so the school can
// decide rather than discover it after the posts are live.
const FLAGGED = new Map(Object.entries({
  '2022-11-12-top-7-montessori-school-in-el-dorado-hills':
    'Names and recommends six competing Montessori schools by name. Fine as a link-bait piece in 2019; odd on the school\'s own blog now.',
  '2022-11-12-montessori-sacramento-preschool-all-you-need-to-know':
    'Written about "Montessori Sacramento" generally rather than about this school. Reads as SEO filler.',
  '2022-11-12-offerings-by-montessori-sacramento-preschool-for-infant-daycare':
    'Same — Sacramento-generic, and overlaps heavily with the other infant-care posts.',
}));

const notes = [];
const note = (slug, text) => notes.push({ slug, text });
const orphans = [];

// ---------- helpers ----------------------------------------------------------
const decode = (s = '') => String(s)
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ')
  .replace(/&hellip;/g, '…')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#0?39;|&rsquo;/g, '’')
  .replace(/&lsquo;/g, '‘')
  .replace(/&ldquo;/g, '“')
  .replace(/&rdquo;/g, '”')
  .replace(/&ndash;/g, '–')
  .replace(/&mdash;/g, '—');

const textOf = (html = '') => decode(String(html).replace(/<[^>]*>/g, ' '))
  .replace(/\s+/g, ' ').trim();

const wordCount = (html) => textOf(html).split(/\s+/).filter(Boolean).length;

/** Trim to a length search engines will actually show, at a word boundary. */
function clampMeta(text, max = 155) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = cut.lastIndexOf(' ');
  return (stop > 60 ? cut.slice(0, stop) : cut).replace(/[,;:.\s]+$/, '') + '…';
}

/** Attributes worth keeping, per tag. Everything else was WordPress chrome. */
const KEEP_ATTRS = { a: ['href'], img: ['src', 'alt'], ol: ['start'] };

function stripAttrs(html) {
  return html.replace(/<([a-zA-Z][a-zA-Z0-9]*)((?:\s[^>]*)?)(\/?)>/g, (m, tag, attrs, selfClose) => {
    const name = tag.toLowerCase();
    const keep = KEEP_ATTRS[name];
    if (!attrs || !attrs.trim()) return `<${name}${selfClose ? ' /' : ''}>`;
    if (!keep) return `<${name}${selfClose ? ' /' : ''}>`;
    const kept = [];
    const re = /([\w-]+)\s*=\s*"([^"]*)"/g;
    let a;
    while ((a = re.exec(attrs))) {
      if (keep.includes(a[1].toLowerCase())) kept.push(`${a[1].toLowerCase()}="${a[2]}"`);
    }
    return `<${name}${kept.length ? ' ' + kept.join(' ') : ''}${selfClose ? ' /' : ''}>`;
  });
}

// ---------- the conversion ---------------------------------------------------
function rewriteLinks(html, slug, slugSet) {
  return html.replace(/href="([^"]*)"/g, (m, href) => {
    const url = decode(href).trim();
    const onOldSite = /^https?:\/\/(www\.)?folsomlakemontessori\.org/i.test(url);
    if (!onOldSite) return `href="${url}"`;

    let pathname = url.replace(/^https?:\/\/(www\.)?folsomlakemontessori\.org/i, '') || '/';
    if (!pathname.startsWith('/')) pathname = '/' + pathname;

    if (LINK_MAP.has(pathname)) return `href="${LINK_MAP.get(pathname)}"`;

    // A link to another post in this same library becomes a blog link.
    const target = pathname.replace(/^\/|\/$/g, '');
    if (slugSet.has(target)) return `href="/blog/${target}"`;

    note(slug, `link to an unmapped old-site page, left pointing at the home page: ${pathname}`);
    return 'href="/"';
  });
}

function cleanContent(raw, ctx) {
  let html = String(raw || '');

  // Elementor shipped a stylesheet inside one post body.
  if (/<style/i.test(html)) {
    note(ctx.slug, 'removed a stray Elementor <style> block from the post body');
  }
  html = html.replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');

  // The real publication date, which WordPress lost when the archive was
  // republished. Pull it out, then delete the line — the template already
  // prints a date.
  // Usually an <h4>/<h5>; one post used a bold paragraph instead.
  const dateHeading = html.match(/<(h[1-6]|p)[^>]*>\s*(?:<[^>]+>\s*)*Published on:?\s*([^<]+?)\s*(?:<\/[^>]*>\s*)*<\/\1>/i);
  if (dateHeading) {
    const parsed = new Date(dateHeading[2].trim());
    if (!Number.isNaN(parsed.getTime())) ctx.originalDate = parsed.toISOString().slice(0, 10);
    html = html.replace(dateHeading[0], '');
  }

  // Images: the old site lazy-loaded, so the real URL sits in data-src and
  // src holds a base64 placeholder.
  html = html.replace(/<img[^>]*>/gi, (tag) => {
    const dataSrc = (tag.match(/data-src="([^"]+)"/i) || [])[1];
    const plainSrc = (tag.match(/\ssrc="([^"]+)"/i) || [])[1];
    const src = dataSrc || (plainSrc && !plainSrc.startsWith('data:') ? plainSrc : '');
    if (!src) {
      note(ctx.slug, 'dropped an image that had no real source (placeholder only)');
      return '';
    }
    const alt = (tag.match(/\salt="([^"]*)"/i) || [])[1] || '';
    ctx.images.push(src);
    if (!alt.trim()) note(ctx.slug, `image has no alt text: ${src}`);
    return `<img src="${src}" alt="${alt}" loading="lazy">`;
  });

  // Headings faked as a single-item ordered list: <ol><li><b>Text</b></li></ol>
  html = html.replace(
    /<ol[^>]*>\s*<li[^>]*>\s*<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>\s*<\/li>\s*<\/ol>/gi,
    (m, inner) => `<h2>${textOf(inner)}</h2>`,
  );

  // Layout wrappers. Only ever <div style="text-align: justify;">.
  html = html.replace(/<\/?div[^>]*>/gi, '');

  html = stripAttrs(html);

  html = html.replace(/<b>/gi, '<strong>').replace(/<\/b>/gi, '</strong>')
    .replace(/<i>/gi, '<em>').replace(/<\/i>/gi, '</em>')
    .replace(/<\/?u>/gi, '');

  // With their styling gone, every <span> is an empty wrapper.
  html = html.replace(/<\/?span>/gi, '');

  // A short paragraph that is nothing but bold text is a section label the old
  // editor had no heading button for. Ending in a full stop or comma means it
  // is a real sentence that happens to be bold, so that stays a paragraph.
  html = html.replace(/<p>\s*<strong>([^<]{2,70})<\/strong>\s*<\/p>/gi, (m, inner) => {
    const label = decode(inner).trim().replace(/^>+\s*/, '');
    if (/[.,]$/.test(label)) return m;
    return `<h3>${label}</h3>`;
  });

  // A heading that just repeats the post title is noise once the title is an h1.
  html = html.replace(/^\s*<h[1-6]>([\s\S]*?)<\/h[1-6]>/i, (m, inner) => {
    const a = textOf(inner).toLowerCase().replace(/[^a-z0-9]/g, '');
    const b = textOf(ctx.title).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (a && (a === b || (a.length > 20 && b.startsWith(a)))) return '';
    return m;
  });

  // The old posts ended with a hand-typed address block. The site footer
  // carries that, and a copy in every post is a copy that goes stale.
  html = html.replace(/<p>[^<]*[\u{1F4CD}\u{1F4DE}\u{1F552}][\s\S]*?<\/p>\s*$/u, (m) => {
    note(ctx.slug, 'removed the trailing address/phone/hours block (the site footer carries it)');
    return '';
  });

  html = rewriteLinks(html, ctx.slug, ctx.slugSet);

  // Cut off a second article that was pasted onto the end of this one.
  const splitHeading = SPLIT_AT.get(ctx.slug);
  if (splitHeading) {
    const marker = new RegExp(`<h[1-6]>\\s*${splitHeading.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\s*</h[1-6]>`, 'i');
    const at = html.search(marker);
    if (at > 0) {
      const tail = html.slice(at);
      html = html.slice(0, at);
      orphans.push({ fromSlug: ctx.slug, title: splitHeading, content: tail.trim(), words: wordCount(tail) });
      note(ctx.slug, `a second article ("${splitHeading}", ~${wordCount(tail)} words) was pasted onto the end of this post. It is cut out and saved to orphans.json — it is not in the import.`);
    } else {
      note(ctx.slug, `expected to split this post at "${splitHeading}" but that heading is not in the body — check it by hand.`);
    }
  }

  // Tidy: empty blocks, stray breaks, whitespace between tags.
  html = html.replace(/<p>(\s|&nbsp;|<br\s*\/?>)*<\/p>/gi, '')
    .replace(/<(h[1-6])>(\s|&nbsp;)*<\/\1>/gi, '')
    .replace(/<li>(\s|&nbsp;)*<\/li>/gi, '')
    .replace(/(<br\s*\/?>\s*){2,}/gi, '<br />')
    .replace(/>\s+</g, '>\n<')
    .replace(/\n{2,}/g, '\n')
    .trim();

  return html;
}

// ---------- per-post ---------------------------------------------------------
function convert(wp, slugSet) {
  const slug = wp.slug || '';
  const ctx = {
    slug,
    title: decode((wp.title && wp.title.rendered) || ''),
    images: [],
    originalDate: '',
    slugSet,
  };

  const content = cleanContent((wp.content && wp.content.rendered) || '', ctx);
  const seo = wp.aioseo_head_json || {};

  // AIOSEO's schema graph is where the featured image URL actually resolves;
  // featured_media is only an id, and the media endpoint was not exported.
  let image = '';
  try {
    const graph = (seo.schema && seo.schema['@graph']) || [];
    for (const node of graph) {
      const url = node && node.image && node.image.url;
      if (url) { image = url; break; }
    }
  } catch (_) { /* no schema, no image */ }
  if (!image) image = seo['og:image'] || '';
  if (image) ctx.images.push(image);

  const wpDate = (wp.date || '').slice(0, 10);
  const publishedAt = (!KEEP_WP_DATES && ctx.originalDate) ? ctx.originalDate : wpDate;

  const excerptSource = textOf((wp.excerpt && wp.excerpt.rendered) || '')
    || textOf(seo.description || '')
    || textOf(content);

  const post = {
    slug,
    title: ctx.title,
    excerpt: clampMeta(excerptSource, 200),
    content,
    author: 'Folsom Lake Montessori Academy',
    category: '',
    publishedAt,
    status: 'published',
    image,
    // Nothing in the export describes these photos; a wrong alt is worse than
    // a missing one, so the title stands in and the report asks for real ones.
    imageAlt: ctx.title,
    seoTitle: decode(seo.title || '').replace(/\s*\|\s*Folsom Lake Montessori Academy\s*$/i, '').trim(),
    seoDescription: clampMeta(decode(seo.description || '') || excerptSource, 155),
  };

  return {
    post,
    meta: {
      slug,
      oldUrl: wp.link || '',
      wpDate,
      originalDate: ctx.originalDate,
      words: wordCount(content),
      images: ctx.images,
      headings: (content.match(/<h2>/g) || []).length + (content.match(/<h3>/g) || []).length,
      seoDescriptionWasTruncated: (decode(seo.description || '')).length > 155,
      slugLooksMangled: /^\d{4}-\d{2}-\d{2}-/.test(slug),
      titleIsShouting: ctx.title.length > 12 && ctx.title === ctx.title.toUpperCase(),
      flagged: FLAGGED.get(slug) || '',
    },
  };
}

// ---------- report -----------------------------------------------------------
function buildReport(rows) {
  const L = [];
  const push = (s = '') => L.push(s);

  const mangled = rows.filter((r) => r.meta.slugLooksMangled);
  const redated = rows.filter((r) => r.meta.originalDate && r.meta.originalDate !== r.meta.wpDate);
  const thin = rows.filter((r) => r.meta.words < 450);
  const long = rows.filter((r) => r.meta.words > 1400);

  push('# WordPress import');
  push('');
  push(`Converted **${rows.length} posts** from the old site into \`posts.json\`.`);
  push('Run `node blog/generate.js --file blog/import/posts.json` to read them locally');
  push('before anything is pushed to Growth Suite.');
  push('');
  push('## What the conversion did');
  push('');
  push('| | |');
  push('|---|---|');
  push('| Paragraph wrappers | Removed. Every paragraph was wrapped in `<span style="font-weight: 400">`, which rendered as normal text but fought the site\'s own typography. |');
  push('| Fake headings | `<ol><li><b>Heading</b></li></ol>` became real `<h2>`s, so the posts have an outline search engines can read. |');
  push('| Justified text | The `text-align: justify` wrappers are gone; the site sets its own measure and alignment. |');
  push('| Images | Lazy-load placeholders replaced with the real image URL. |');
  push('| Internal links | Rewritten to the new site\'s pages (see the table below). Links between posts point at `/blog/<slug>`. |');
  push('| Slugs | Preserved exactly, so every old URL redirects to its own post rather than to the blog index. |');
  push('');

  push('## Decisions worth a look');
  push('');
  const stamped2022 = rows.filter((r) => r.meta.wpDate.startsWith('2022-11')).length;
  push(`### 1. Dates — ${redated.length} posts moved`);
  push('');
  push(`The old site republished its whole archive in November 2022, so ${stamped2022} posts`);
  push('carry that one date. Most of them state their real date in the body');
  push('("Published on: 3 April 2018"). The import uses the real date and deletes the');
  push('line. Pass `--keep-wp-dates` to keep the 2022 stamp instead.');
  push('');
  if (redated.length) {
    push('| Post | Was | Now |');
    push('|---|---|---|');
    redated.forEach((r) => push(`| ${r.post.title.slice(0, 60)} | ${r.meta.wpDate} | ${r.meta.originalDate} |`));
    push('');
  }

  push(`### 2. Slugs — ${mangled.length} are dated junk`);
  push('');
  push('These carry a `2022-11-12-` prefix that the old migration added, and several');
  push('are truncated mid-word. They are ugly URLs, but they are also the URLs Google');
  push('currently has indexed. Changing one means the old URL has to redirect to the');
  push('new one — doable, just a decision per post rather than a mechanical mapping.');
  push('The import keeps them as-is.');
  push('');
  if (mangled.length) {
    mangled.slice(0, 8).forEach((r) => push(`- \`${r.meta.slug}\``));
    if (mangled.length > 8) push(`- …and ${mangled.length - 8} more`);
    push('');
  }

  push('### 3. Images still live on the old domain');
  push('');
  push('Every featured image points at `folsomlakemontessori.org/wp-content/uploads/`.');
  push('They work while that site is up and break the day it comes down. `images.txt`');
  push('lists all of them so they can be downloaded and re-uploaded to Growth Suite');
  push('in one pass. None of them have real alt text in the export — the post title is');
  push('standing in, and should be replaced.');
  push('');

  push('### 4. Content quality');
  push('');
  push('The 2018–2020 posts are keyword-first: phrases like "Best Kindergarten in');
  push('Folsom CA" and "School age program in Folsom CA" repeat every few paragraphs,');
  push('in the style of the era. That reads as filler now and Google discounts it.');
  push('The conversion does not touch the words — that is an editorial call, not a');
  push('technical one. Worth deciding before the import: bring all 40 across, or pick');
  push('the ones actually worth keeping.');
  push('');
  if (thin.length) {
    push(`${thin.length} ${thin.length === 1 ? 'post is' : 'posts are'} under 450 words:`);
    push('');
    thin.forEach((r) => push(`- ${r.meta.words}w — ${r.post.title.slice(0, 70)}`));
    push('');
  }
  if (long.length) {
    push(`${long.length} ${long.length === 1 ? 'post is' : 'posts are'} over 1,400 words:`);
    push('');
    long.forEach((r) => push(`- ${r.meta.words}w — ${r.post.title.slice(0, 70)}`));
    push('');
  }

  const shouting = rows.filter((r) => r.meta.titleIsShouting);
  if (shouting.length) {
    push(`${shouting.length} ${shouting.length === 1 ? 'title is' : 'titles are'} in all caps and want retyping — they will render exactly as stored:`);
    push('');
    shouting.forEach((r) => push(`- ${r.post.title}`));
    push('');
  }

  const flagged = rows.filter((r) => r.meta.flagged);
  if (flagged.length) {
    push(`### 5. ${flagged.length} posts worth a decision before they go live`);
    push('');
    flagged.forEach((r) => {
      push(`**${r.post.title}**  `);
      push(`${r.meta.flagged}`);
      push('');
    });
  }

  const linkNotes = notes.filter((n) => /unmapped/.test(n.text));
  push('## Link rewrites');
  push('');
  push('| Old site | New site |');
  push('|---|---|');
  [...LINK_MAP.entries()].forEach(([from, to]) => push(`| \`${from}\` | \`${to}\` |`));
  push('');
  if (linkNotes.length) {
    push(`${linkNotes.length} link(s) pointed at old pages with no equivalent here and now point at the home page:`);
    push('');
    linkNotes.forEach((n) => push(`- ${n.slug}: ${n.text.replace(/^.*: /, '')}`));
    push('');
  }

  const other = notes.filter((n) => !/unmapped/.test(n.text));
  if (other.length) {
    push('## Per-post notes');
    push('');
    other.forEach((n) => push(`- **${n.slug}** — ${n.text}`));
    push('');
  }

  push('## Every post');
  push('');
  push('| Date | Words | Slug |');
  push('|---|---|---|');
  rows.slice().sort((a, b) => (b.post.publishedAt || '').localeCompare(a.post.publishedAt || ''))
    .forEach((r) => push(`| ${r.post.publishedAt} | ${r.meta.words} | \`${r.meta.slug}\` |`));
  push('');

  return L.join('\n');
}

// ---------- main -------------------------------------------------------------
if (!fs.existsSync(IN)) {
  console.error(`no export to read at ${IN}`);
  console.error('save the old site\'s posts there first:');
  console.error('  https://folsomlakemontessori.org/wp-json/wp/v2/posts?per_page=100');
  process.exit(1);
}

const parsed = JSON.parse(fs.readFileSync(IN, 'utf8'));
const wpPosts = (Array.isArray(parsed) ? parsed : parsed.posts || [])
  .filter((p) => p && p.slug && (p.status || 'publish') === 'publish');

const slugSet = new Set(wpPosts.map((p) => p.slug));
const rows = wpPosts.map((p) => convert(p, slugSet));

fs.mkdirSync(OUT_DIR, { recursive: true });

const posts = rows.map((r) => r.post)
  .sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
fs.writeFileSync(path.join(OUT_DIR, 'posts.json'), JSON.stringify({ posts }, null, 2) + '\n');

const redirects = rows
  .map((r) => ({ source: new URL(r.meta.oldUrl).pathname.replace(/\/$/, ''), destination: `/blog/${r.meta.slug}`, permanent: true }))
  .filter((r) => r.source);
fs.writeFileSync(path.join(OUT_DIR, 'redirects.json'), JSON.stringify(redirects, null, 2) + '\n');

const images = [...new Set(rows.flatMap((r) => r.meta.images))].sort();
fs.writeFileSync(path.join(OUT_DIR, 'images.txt'), images.join('\n') + '\n');

if (orphans.length) {
  fs.writeFileSync(path.join(OUT_DIR, 'orphans.json'), JSON.stringify(orphans, null, 2) + '\n');
}

fs.writeFileSync(path.join(OUT_DIR, 'REPORT.md'), buildReport(rows));

console.log(`converted ${posts.length} post(s)`);
console.log(`  ${images.length} image(s) still on the old domain — see import/images.txt`);
console.log(`  ${rows.filter((r) => r.meta.originalDate && r.meta.originalDate !== r.meta.wpDate).length} post(s) re-dated from the body`);
console.log(`  ${notes.length} note(s) — see import/REPORT.md`);
console.log(`wrote ${path.relative(ROOT, OUT_DIR)}/{posts.json,redirects.json,images.txt,REPORT.md}`);
