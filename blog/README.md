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

The build finds the location's blogs itself and pulls every published post, so
there is no blog id to look up. Drafts and scheduled posts are skipped, and a
library larger than one page is paged through rather than truncated.

**2. Optional overrides.**

| Variable | Purpose |
|---|---|
| `BLOG_API` | Read one explicit URL instead of discovering blogs - a middleware endpoint, or a hand-built GHL URL. Keep `limit` in it so paging works. |
| `GHL_API_BASE` | Non-default API host. Defaults to `https://services.leadconnectorhq.com`. |
| `BLOG_API_VERSION` | GHL API version header. Defaults to `2021-07-28`. |

With nothing configured - or if the token is rejected, or the feed is
unreachable - the build writes the index in its empty state and exits 0. A blog
problem can never take the site's deploy down with it.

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

## Migrating existing posts

The GHL API can create posts programmatically, so the school's current library
can be imported rather than retyped. Preserve the existing slugs where possible
— that turns the old-URL redirect mapping into a mechanical job instead of a
manual one.
