# Folsom Lake Montessori — Staging Site

Static demo site for FLMA. All pages route cleanly:

- `/` — Homepage
- `/admission`
- `/programs/infant-care`
- `/programs/toddler`
- `/programs/pre-k`
- `/programs/transitional-kindergarten`
- `/programs/kindergarten`

## Deploy to Vercel (60 seconds)

```bash
cd flma-vercel
npx vercel deploy --yes
```

That's it. First time it'll ask you to log in (browser opens). Subsequent runs deploy silently.

You'll get back a preview URL like `https://flma-vercel-abc123.vercel.app` to share with the client.

To promote to production:

```bash
npx vercel deploy --prod
```

## Notes

- Images load from Unsplash CDN
- All styles scoped to `.flma-site` (won't conflict when re-pasted into GHL)
- Single static HTML files — no build step, no JS framework
