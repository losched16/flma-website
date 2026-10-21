# Blog

The school writes posts in Growth Suite. This turns them into static HTML at
deploy time, so `/blog` and every post are ordinary indexable pages rather than
something the browser assembles after load.

That distinction is the whole point. The gallery fetches from Growth Suite in
the browser, which is fine for photos — nobody searches for them. Blog posts
exist to be found in search, so they are built as real HTML instead.

```
Growth Suite (school writes) → publish → deploy hook → Vercel build
  → node blog/generate.js → /blog/index.html + /blog/<slug>/index.html
```

## Local preview

```bash
node blog/generate.js --sample     # builds from posts.sample.json
npx http-server -p 8099            # then open /blog
```

`posts.sample.json` is preview-only and never deploys — the live build reads
`BLOG_API`. Generated pages are gitignored, so a stale copy can never outrank
what Growth Suite actually holds.

## Wiring it up

**1. Point it at Growth Suite.** Set two variables in Vercel
(Settings → Environment Variables), for all environments:

| Variable | Value |
|---|---|
| `GHL_LOCATION_ID` | the sub-account location id |
| `BLOG_API_TOKEN` | a Private Integration token with blog read scope (`pit-...`) |
| `GHL_BLOG` | which blog to publish, by name — **required** when the location has more than one, or the others' posts land on this site too |

The build finds the location's blogs itself and pulls every published post, so
there is no blog id to look up. Drafts and scheduled posts are skipped, and a
library larger than one page is paged through rather than truncated.

**2. Optional overrides.**

| Variable | Purpose |
|---|---|
| `BLOG_API` | Read one explicit URL instead of discovering blogs - a middleware endpoint, or a hand-built GHL URL. Keep `limit` in it so paging works. |
| `GHL_API_BASE` | Non-default API host. Defaults to `https://services.leadconnectorhq.com`. |
| `BLOG_API_VERSION` | GHL API version header. Defaults to `2021-07-28`. |

Growth Suite is the source of truth whenever it answers. When it does not -
nothing configured, a rejected token, an outage, or nothing published yet -
the build falls back to `blog/import/posts.json`, the imported library, and
says so in the build log. The fallback only kicks in when the live feed yields
*nothing*, so it can never bring back a post that was deliberately removed
upstream. Either way the build exits 0: a blog problem can never take the
site's deploy down with it, and it can never ship an empty blog either.

The token is a live credential: it belongs in Vercel's environment variables
only, never in this repo.

**3. Rebuild on publish.** Create a Vercel Deploy Hook
(Settings → Git → Deploy Hooks) and have a Growth Suite workflow POST to it when
a post is published. The school hits publish, the site rebuilds, the post is
live a minute later. Nobody touches git.

**4. Add Blog to the nav** once posts are flowing — one `<li>` in the header of
each page. Deliberately not done yet, so the nav never points at an empty blog.

## Payload shape

```json
{
  "posts": [
    {
      "slug": "what-the-pink-tower-is-actually-teaching",
      "title": "What the Pink Tower is actually teaching",
      "excerpt": "Optional. Falls back to the first ~180 characters of content.",
      "content": "<p>Post body as HTML.</p>",
      "author": "Folsom Lake Montessori",
      "category": "In the Classroom",
      "publishedAt": "2026-08-04",
      "status": "published",
      "image": "https://…",
      "imageAlt": "Describe the photo for screen readers",
      "seoTitle": "Optional, overrides title in <title>",
      "seoDescription": "Optional, overrides the excerpt in the meta description"
    }
  ]
}
```

A bare array works too. Only `slug` and `title` are required; anything else
missing is simply left out. Posts are sorted newest first, and anything whose
`status` is present and not `published` is skipped.

`slug` becomes the URL, so it must be stable — changing it later moves the post
and breaks any link to it.

`content` is injected as HTML, so whatever Growth Suite's editor produces comes
through with its formatting intact. It is not sanitised: it is trusted because
only staff can author it.

## Design

Pages inherit the site's header, footer, fonts, and tokens by cloning a real
page (`faqs/index.html`) and swapping the `<main>` block. Change the site's
header and the blog follows on the next build — there is no second copy of the
chrome to keep in sync. Blog-specific CSS lives in `BLOG_CSS` in
`generate.js`.

## Migrating the WordPress library

The school's 40 existing posts live on `folsomlakemontessori.org`. Two scripts
move them across: one converts, one pushes. They are separate on purpose — the
converted library can be read and edited before anything is written to the
client's account.

**1. Export.** Save what the old site's API returns to
`blog/import/wp-export.json` (gitignored):

```
https://folsomlakemontessori.org/wp-json/wp/v2/posts?per_page=100
```

**2. Convert.**

```bash
node blog/wp-import.js --in blog/import/wp-export.json
```

Writes `blog/import/`:

| File | |
|---|---|
| `posts.json` | the converted library, in the payload shape above |
| `REPORT.md` | what changed and what still needs a decision — read this |
| `redirects.json` | old URL → new URL, already merged into `vercel.json` |
| `images.txt` | every image still hosted on the old domain |
| `orphans.json` | content cut out of a post, kept rather than deleted |

It strips the WordPress markup (`<span style="font-weight: 400">` around every
paragraph, justified-text wrappers, faked headings, lazy-load placeholders),
rewrites internal links to this site's pages, and keeps every slug so the
redirects stay mechanical. It changes no words.

It also recovers real publication dates. The old site republished its whole
archive on 12 Nov 2022, so 24 posts state their true date in the body
("Published on: 3 April 2018") while WordPress reports 2022. The import uses the
real one and deletes the line; `--keep-wp-dates` opts out.

**3. Read it.**

```bash
node blog/generate.js --file blog/import/posts.json
npx http-server -p 8099          # then open /blog
```

**4. Push.**

```bash
export GHL_LOCATION_ID=…  BLOG_API_TOKEN=pit-…
node blog/ghl-push.js --dry-run          # prints the payloads, sends nothing
node blog/ghl-push.js --limit 1          # one post, to confirm the shape
node blog/ghl-push.js                    # the rest
```

Posts are matched by slug, so a second run updates rather than duplicates and a
partial failure is safe to retry. Nothing is ever deleted. The blog, author and
category have to exist in Growth Suite first — the script reads their ids and
fails with GHL's own message if they don't.

If the location holds more than one blog, author or category, the script stops
and lists them rather than guessing; `--blog "FLMA Blog"` (and `--author`,
`--category`) says which. Picking the first silently is how forty posts end up
somewhere nobody meant to put them.

Two things about the GHL API that cost real time, recorded so nobody pays
twice:

- **The post listing needs a `status` filter.** Without one it answers
  `{"blogs":[]}` for a blog holding forty published posts. Both scripts pass
  it now. Before they did, every run saw "nothing there" and created again.
- **The listing never includes a post's body.** `rawHTML` comes only from
  `GET /blogs/posts/{id}?locationId=…`, answered under a `blogPost` key. The
  build takes bodies for the imported library from `import/posts.json` and
  fetches each Growth-Suite-written post individually. A post with no body
  anywhere is named in the build log and not published.
- **A taken slug is not rejected — it is suffixed.** `some-post` becomes
  `some-post-5959`. That is how the bug above turned into duplicates.
  `node blog/ghl-push.js --dedupe` lists numbered copies of known posts;
  `--dedupe --yes` archives them (never deletes). The workflow has it as the
  `dedupe` input.

The images still point at the old domain and break the day it comes down.
`images.txt` lists them for a bulk download and re-upload to Growth Suite.

## Author bios

Every post ends with an "About the author" block. `blog/authors.json` maps an
author's name, exactly as Growth Suite shows it, to a bio:

```json
"Iona Thompson": {
  "role": "Director",
  "bio": "Two or three sentences in her own words.",
  "image": "/img/staff/iona-thompson.jpg",
  "url": "/contact"
}
```

An author with no entry, the school's own account included, gets the
"Folsom Lake Montessori Academy" bio. No post is ever shown with an invented
author. The same author appears in the post's BlogPosting structured data, as
a Person when they have an entry and as the school (an Organization) when not.

Posts with three or more headings get an "In this article" contents box, and
every post ends with three related posts, scored on shared title and topic
words. Both are built at deploy time; nothing to maintain.
