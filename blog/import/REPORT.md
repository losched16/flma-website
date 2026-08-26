# WordPress import

Converted **40 posts** from the old site into `posts.json`.
Run `node blog/generate.js --file blog/import/posts.json` to read them locally
before anything is pushed to Growth Suite.

## What the conversion did

| | |
|---|---|
| Paragraph wrappers | Removed. Every paragraph was wrapped in `<span style="font-weight: 400">`, which rendered as normal text but fought the site's own typography. |
| Fake headings | `<ol><li><b>Heading</b></li></ol>` became real `<h2>`s, so the posts have an outline search engines can read. |
| Justified text | The `text-align: justify` wrappers are gone; the site sets its own measure and alignment. |
| Images | Lazy-load placeholders replaced with the real image URL. |
| Internal links | Rewritten to the new site's pages (see the table below). Links between posts point at `/blog/<slug>`. |
| Slugs | Preserved exactly, so every old URL redirects to its own post rather than to the blog index. |

## Decisions worth a look

### 1. Dates — 24 posts moved

The old site republished its whole archive in November 2022, so 35 posts
carry that one date. Most of them state their real date in the body
("Published on: 3 April 2018"). The import uses the real date and deletes the
line. Pass `--keep-wp-dates` to keep the 2022 stamp instead.

| Post | Was | Now |
|---|---|---|
| Why do babies like touch and feel books? | 2022-11-12 | 2020-03-24 |
| Montessori or Daycare – Which one would you prefer? | 2022-11-12 | 2018-04-03 |
| Vital Elements of Positive Discipline for Children | 2022-11-12 | 2018-06-01 |
| How to Manage Bedtimes Power Struggle? | 2022-11-12 | 2018-06-23 |
| Why To Consider Montessori Infant Care Program | 2022-11-12 | 2018-07-30 |
| Practical Life Lessons Given by Montessori Schools to Studen | 2022-11-12 | 2018-08-29 |
| Five Ways Parents Can Motivate Their Child to Learn | 2022-11-12 | 2018-12-22 |
| Give the Best Care for Your Child in His Early Childhood at  | 2022-11-12 | 2019-03-18 |
| Top 10 quality characteristics of Preschools in Folsom CA | 2022-11-12 | 2019-04-22 |
| A new bud into the world, baby steps to an amazing learning  | 2022-11-12 | 2019-05-20 |
| Some Worthy Advantages of Montessori Pre-School Academy | 2022-11-12 | 2019-05-22 |
| Want to give a perfect start to your child? | 2022-11-12 | 2019-07-02 |
| Get a Safe and Quality Infant Daycare Service at Folsom Lake | 2022-11-12 | 2019-07-29 |
| FOLSOM LAKE MONTESSORI ACADEMY – A PERFECT PROGRAM FOR YOUR  | 2022-11-12 | 2019-08-20 |
| EARLY CHILDCARE PROGRAMS OFFERED BY FOLSOM LAKE MONTESSORI A | 2022-11-12 | 2019-09-18 |
| MONTESSORI SACRAMENTO PRESCHOOL- ALL YOU NEED TO KNOW | 2022-11-12 | 2019-09-25 |
| Offerings by Montessori Sacramento Preschool for Infant Dayc | 2022-11-12 | 2019-10-18 |
| Infant Care Program in Folsom Lake Montessori Academy | 2022-11-12 | 2019-10-22 |
| Early Childcare Programs in Folsom CA for an Invigorating Ho | 2022-11-12 | 2019-10-25 |
| Top 7 Montessori School in El Dorado Hills | 2022-11-12 | 2019-11-20 |
| Choosing the Best Infant Day Care Program in California – Wh | 2022-11-12 | 2020-01-14 |
| Is it a Good Decision to Send Your Infants to an Infant Dayc | 2022-11-12 | 2020-01-14 |
| What Can Parents Do to Prepare his Little One to Go to A Pre | 2022-11-12 | 2020-01-24 |
| Let Your Infants Lie with the Best Hands in Town | 2022-11-10 | 2020-03-24 |

### 2. Slugs — 26 are dated junk

These carry a `2022-11-12-` prefix that the old migration added, and several
are truncated mid-word. They are ugly URLs, but they are also the URLs Google
currently has indexed. Changing one means the old URL has to redirect to the
new one — doable, just a decision per post rather than a mechanical mapping.
The import keeps them as-is.

- `2022-11-12-private-kindergarten-program-boosting-the-overall-growth-of-your-kids`
- `2022-11-12-childcare-vs-babysitter-6-ways-in-which-child-care-is-better-than-the-babysitter`
- `2022-11-12-why-do-babies-like-touch-and-feel-books`
- `2022-11-12-topmost-attributes-of-prominent-preschools`
- `2022-11-12-why-you-should-send-your-child-to-a-montessori-school`
- `2022-11-12-montessori-or-daycare-which-one-would-you-prefer`
- `2022-11-12-vital-elements-of-positive-discipline-for-children`
- `2022-11-12-how-to-manage-bedtimes-power-struggle`
- …and 18 more

### 3. Images still live on the old domain

Every featured image points at `folsomlakemontessori.org/wp-content/uploads/`.
They work while that site is up and break the day it comes down. `images.txt`
lists all of them so they can be downloaded and re-uploaded to Growth Suite
in one pass. None of them have real alt text in the export — the post title is
standing in, and should be replaced.

### 4. Content quality

The 2018–2020 posts are keyword-first: phrases like "Best Kindergarten in
Folsom CA" and "School age program in Folsom CA" repeat every few paragraphs,
in the style of the era. That reads as filler now and Google discounts it.
The conversion does not touch the words — that is an editorial call, not a
technical one. Worth deciding before the import: bring all 40 across, or pick
the ones actually worth keeping.

4 posts are under 450 words:

- 421w — Why You Should Get Your Child Enrolled at Preschools
- 447w — Practical Life Lessons Given by Montessori Schools to Students
- 443w — Five Ways Parents Can Motivate Their Child to Learn
- 374w — Let Your Infants Lie with the Best Hands in Town

1 post is over 1,400 words:

- 1563w — Academic and Extracurricular Growth with School Age Program in Folsom 

3 titles are in all caps and want retyping — they will render exactly as stored:

- FOLSOM LAKE MONTESSORI ACADEMY – A PERFECT PROGRAM FOR YOUR INFANT
- EARLY CHILDCARE PROGRAMS OFFERED BY FOLSOM LAKE MONTESSORI ACADEMY
- MONTESSORI SACRAMENTO PRESCHOOL- ALL YOU NEED TO KNOW

### 5. 3 posts worth a decision before they go live

**MONTESSORI SACRAMENTO PRESCHOOL- ALL YOU NEED TO KNOW**  
Written about "Montessori Sacramento" generally rather than about this school. Reads as SEO filler.

**Offerings by Montessori Sacramento Preschool for Infant Daycare**  
Same — Sacramento-generic, and overlaps heavily with the other infant-care posts.

**Top 7 Montessori School in El Dorado Hills**  
Names and recommends six competing Montessori schools by name. Fine as a link-bait piece in 2019; odd on the school's own blog now.

## Link rewrites

| Old site | New site |
|---|---|
| `/` | `/` |
| `/infant-care-program/` | `/programs/infant-care` |
| `/programs/infant-care-program/` | `/programs/infant-care` |
| `/preschool/` | `/programs/pre-k` |
| `/pre-k-kindergarten/` | `/programs/pre-k` |
| `/programs/kindergarten-program/` | `/programs/kindergarten` |
| `/programs/transitional-kindergarten-and-kindergarten-program/` | `/programs/kindergarten` |
| `/programs/school-age-before-after-school/` | `/programs/elementary` |
| `/programs/extracurricular-activities/` | `/programs/elementary` |
| `/programs/` | `/#programs` |
| `/montessori-method/` | `/our-approach` |
| `/contact/` | `/contact` |
| `/contact/#enquire` | `/contact#contactCard` |

## Per-post notes

- **best-kindergarten-in-folsom-ca-benefits** — a second article ("Best School Age Program Folsom: A Complete Guide for Parents", ~952 words) was pasted onto the end of this post. It is cut out and saved to orphans.json — it is not in the import.
- **school-age-program-in-folsom-ca** — removed the trailing address/phone/hours block (the site footer carries it)
- **how-flma-builds-a-future-of-inclusion** — removed the trailing address/phone/hours block (the site footer carries it)
- **2022-11-12-topmost-attributes-of-prominent-preschools** — removed a stray Elementor <style> block from the post body

## Every post

| Date | Words | Slug |
|---|---|---|
| 2026-02-16 | 1076 | `best-kindergarten-in-folsom-ca-benefits` |
| 2026-02-16 | 1563 | `school-age-program-in-folsom-ca` |
| 2025-08-01 | 697 | `how-flma-builds-a-future-of-inclusion` |
| 2025-08-01 | 787 | `the-best-infant-care-program-in-folsom` |
| 2025-08-01 | 916 | `folsom-montessori-preschool-tk` |
| 2022-11-12 | 464 | `get-the-best-for-your-baby-at-folsom-cas-day-care` |
| 2022-11-12 | 598 | `choose-the-day-care-over-a-nanny-or-a-family-baby-sitter` |
| 2022-11-12 | 421 | `why-you-should-get-your-child-enrolled-at-preschools` |
| 2022-11-12 | 544 | `public-kindergarten-or-private-kindergarten-program-which-one-to-choose` |
| 2022-11-12 | 590 | `developing-the-positive-attitude-in-your-kids` |
| 2022-11-12 | 616 | `6-reasons-day-care-is-good-choice-for-your-kids-2` |
| 2022-11-12 | 561 | `why-kindergarten-is-important-for-your-kids-before-joining-school` |
| 2022-11-12 | 555 | `2022-11-12-private-kindergarten-program-boosting-the-overall-growth-of-your-kids` |
| 2022-11-12 | 552 | `2022-11-12-childcare-vs-babysitter-6-ways-in-which-child-care-is-better-than-the-babysitter` |
| 2022-11-12 | 609 | `2022-11-12-topmost-attributes-of-prominent-preschools` |
| 2022-11-12 | 596 | `2022-11-12-why-you-should-send-your-child-to-a-montessori-school` |
| 2020-03-24 | 551 | `2022-11-12-why-do-babies-like-touch-and-feel-books` |
| 2020-03-24 | 374 | `2022-11-10-let-your-infants-lie-with-the-best-hands-in-town` |
| 2020-01-24 | 570 | `2022-11-12-what-can-parents-do-to-prepare-his-little-one-to-go-to-a-preschool` |
| 2020-01-14 | 486 | `2022-11-12-choosing-the-best-infant-day-care-program-in-california-what-to-look-out-for` |
| 2020-01-14 | 523 | `2022-11-12-is-it-a-good-decision-to-send-your-infants-to-an-infant-daycare-program` |
| 2019-11-20 | 518 | `2022-11-12-top-7-montessori-school-in-el-dorado-hills` |
| 2019-10-25 | 560 | `2022-11-12-early-childcare-programs-in-folsom-ca-for-an-invigorating-home` |
| 2019-10-22 | 553 | `2022-11-12-infant-care-program-in-folsom-lake-montessori-academy-2` |
| 2019-10-18 | 535 | `2022-11-12-offerings-by-montessori-sacramento-preschool-for-infant-daycare` |
| 2019-09-25 | 625 | `2022-11-12-montessori-sacramento-preschool-all-you-need-to-know` |
| 2019-09-18 | 781 | `2022-11-12-early-childcare-programs-offered-by-folsom-lake-montessori-academy` |
| 2019-08-20 | 570 | `2022-11-12-folsom-lake-montessori-academy-a-perfect-program-for-your-infant` |
| 2019-07-29 | 515 | `2022-11-12-get-a-safe-and-quality-infant-daycare-service-at-folsom-lake-montessori-academy` |
| 2019-07-02 | 539 | `2022-11-12-want-to-give-a-perfect-start-to-your-child` |
| 2019-05-22 | 929 | `some-worthy-advantages-of-montessori-pre-school-academy` |
| 2019-05-20 | 530 | `2022-11-12-a-new-bud-into-the-world-baby-steps-to-an-amazing-learning-experience-a-home-far-away-from-home` |
| 2019-04-22 | 557 | `top-10-quality-characteristics-of-preschools-in-folsom-ca` |
| 2019-03-18 | 502 | `2022-11-12-give-the-best-care-for-your-child-in-his-early-childhood-at-preschools-in-folsom-ca` |
| 2018-12-22 | 443 | `2022-11-12-five-ways-parents-can-motivate-their-child-to-learn` |
| 2018-08-29 | 447 | `2022-11-12-practical-life-lessons-given-by-montessori-schools-to-students-2` |
| 2018-07-30 | 458 | `2022-11-12-why-to-consider-montessori-infant-care-program` |
| 2018-06-23 | 513 | `2022-11-12-how-to-manage-bedtimes-power-struggle` |
| 2018-06-01 | 475 | `2022-11-12-vital-elements-of-positive-discipline-for-children` |
| 2018-04-03 | 495 | `2022-11-12-montessori-or-daycare-which-one-would-you-prefer` |
