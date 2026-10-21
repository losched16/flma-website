#!/usr/bin/env python3
"""Move the old WordPress site's photo albums into the Growth Suite gallery.

    python3 tools/migrate_old_gallery.py --dry-run      # count, upload nothing
    python3 tools/migrate_old_gallery.py                # upload
    python3 tools/migrate_old_gallery.py --events-out media/events

Runs on a GitHub Actions runner (the dev sandbox has no route to either site).

For every album linked from the old /picture-gallery/ page, in that page's
order: read its title, date and photos; fetch each photo at its largest size;
make the same two JPEGs the gallery's own browser uploader makes (full <= 1600px
at quality 82, thumb <= 500px at 80, EXIF orientation applied); and upload them
through the gallery's normal upload endpoint.

Safe to run again. An album already in the school's gallery (same slug) is
filled rather than recreated, given its id in EXISTING_ALBUM_IDS, and every photo in it is fingerprinted (a 64-bit difference hash of the
thumbnail); a new photo within a few bits of one already in that album is
skipped. Duplicates are only looked for within an album: the old site showed
some photos in more than one album, and each album should come over whole.

--events-out downloads the old /event/ posts' photos, sized the same way, plus
a manifest, for the static Events pages in this repo. It touches no gallery.
"""
import argparse
import html
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from PIL import Image, ImageOps

OLD = 'https://folsomlakemontessori.org'
GS = 'https://growth-suite-dashboards.vercel.app'
LOCATION = '4prHssBwoHXJFBApYlKy'
UA = 'Mozilla/5.0 (compatible; flma-gallery-migration/1.0)'

FULL_EDGE, FULL_Q = 1600, 82
THUMB_EDGE, THUMB_Q = 500, 80
DUP_BITS = 3              # dHash distance at or under which two photos are the same image

IMG_RE = re.compile(r'(https://folsomlakemontessori\.org)?/wp-content/uploads/[^"\'\s)<>]+?\.(?:jpe?g|png|webp)', re.I)


def fetch(url, data=None, headers=None, method=None, timeout=90, tries=3):
    h = {'User-Agent': UA}
    h.update(headers or {})
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers=h, method=method)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read(), dict(r.headers)
        except urllib.error.HTTPError as e:
            if e.code in (404, 400, 401, 403):
                return e.code, e.read(), dict(e.headers)
            last = e
        except Exception as e:  # network blips on a long run
            last = e
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f'{url}: {last}')


def page(url):
    status, body, _ = fetch(url)
    if status != 200:
        raise RuntimeError(f'{url}: HTTP {status}')
    return body.decode('utf-8', 'replace')


def photo_urls(src):
    """Every distinct upload on a page, at its original size, in page order.
    WordPress serves resized copies as name-1024x768.jpg and big originals as
    name-scaled.jpg; the bare name is the original upload."""
    seen, out = set(), []
    for m in IMG_RE.finditer(src):
        u = m.group(0)
        if u.startswith('/'):
            u = OLD + u
        low = u.lower()
        if 'logo' in low or 'favicon' in low or 'cropped-' in low:
            continue
        base = re.sub(r'-\d+x\d+(?=\.\w+$)', '', u)
        base = re.sub(r'-scaled(?=\.\w+$)', '', base)
        if base not in seen:
            seen.add(base)
            out.append((base, u))
    return out


def get_image(base, fallback):
    for u in (base, base.replace('.jpg', '-scaled.jpg').replace('.jpeg', '-scaled.jpeg'), fallback):
        status, body, _ = fetch(u)
        if status == 200 and body[:3] in (b'\xff\xd8\xff', b'\x89PN', b'RIF'):
            return u, body
    return None, None


def jpeg(im, edge, q):
    im = im.copy()
    im.thumbnail((edge, edge), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=q, optimize=True, progressive=True)
    return buf.getvalue(), im.size


def dhash(img_bytes):
    im = Image.open(io.BytesIO(img_bytes)).convert('L').resize((9, 8), Image.LANCZOS)
    px = list(im.getdata())
    bits = 0
    for row in range(8):
        for col in range(8):
            bits = (bits << 1) | (px[row * 9 + col] > px[row * 9 + col + 1])
    return bits


def is_dup(h, known):
    return any(bin(h ^ k).count('1') <= DUP_BITS for k in known)


def prepare(raw):
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
    full, fsize = jpeg(im, FULL_EDGE, FULL_Q)
    thumb, tsize = jpeg(im, THUMB_EDGE, THUMB_Q)
    return full, fsize, thumb, tsize


def multipart(fields, files):
    boundary = '----flma' + os.urandom(12).hex()
    out = io.BytesIO()
    for k, v in fields.items():
        out.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    for k, (name, data) in files.items():
        out.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\n'
                  f'Content-Type: image/jpeg\r\n\r\n'.encode())
        out.write(data)
        out.write(b'\r\n')
    out.write(f'--{boundary}--\r\n'.encode())
    return out.getvalue(), f'multipart/form-data; boundary={boundary}'


def school_cookie():
    """FLMA's school pages are open-URL (schools.require_staff_login is false),
    and loading one issues the school session cookie the gallery manager runs
    on. Uploading with it is exactly what the manager page does."""
    req = urllib.request.Request(f'{GS}/school/{LOCATION}/gallery?chrome=none', headers={'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=60) as r:
        for k, v in r.headers.items():
            if k.lower() == 'set-cookie' and v.startswith('gsd_school_session='):
                return v.split(';', 1)[0]
    raise RuntimeError('no school session cookie issued; the school may now require staff login')


def existing_albums():
    """Published albums, keyed by slug, each with its photos' fingerprints."""
    status, body, _ = fetch(f'{GS}/api/website/gallery/{LOCATION}')
    feed = json.loads(body)
    albums = {}
    for a in feed.get('albums', []):
        a['hashes'] = []
        for p in a.get('photos', []):
            st, b, _ = fetch(f"{GS}/api/website/gallery/photo/{p['id']}?size=thumb")
            if st == 200:
                a['hashes'].append(dhash(b))
        albums[a['slug']] = a
    return albums


def clean_title(t):
    """'Graduation- 2025' and 'Graduation – 2025' both become 'Graduation – 2025'."""
    t = re.sub(r'\s*[-–]\s+(?=\S)', ' – ', t)
    return re.sub(r'\s+', ' ', t).strip()


def migrate(args):
    index = page(f'{OLD}/picture-gallery/')
    slugs = []
    for m in re.finditer(r'href="https://folsomlakemontessori\.org/gallery/([a-z0-9-]+)/"', index):
        if m.group(1) not in slugs:
            slugs.append(m.group(1))
    print(f'{len(slugs)} albums on the old gallery page')

    live_albums = existing_albums()
    print(f"{sum(len(a['hashes']) for a in live_albums.values())} photos already in the school gallery, "
          f'across {len(live_albums)} published albums')
    existing_ids = json.loads(os.environ.get('EXISTING_ALBUM_IDS', '{}'))
    cookie = None if args.dry_run else school_cookie()

    report = []
    for slug in slugs:
        src = page(f'{OLD}/gallery/{slug}/')
        t = re.search(r'<h1[^>]*>(.*?)</h1>', src, re.S)
        title = clean_title(html.unescape(re.sub(r'<[^>]+>', '', t.group(1)))) if t else slug.replace('-', ' ').title()
        d = re.search(r'"datePublished":"([^"]+)"', src)
        urls = photo_urls(src)
        row = {'slug': slug, 'title': title, 'published': d.group(1)[:10] if d else None,
               'found': len(urls), 'uploaded': 0, 'duplicate': 0, 'failed': [], 'album_id': None}
        print(f'\n== {title} ({slug}): {len(urls)} photos')

        album_id = existing_ids.get(slug)
        live = live_albums.get(slug)
        if live and not album_id:
            # The public feed carries no album ids; without one this run would
            # make a second album. Pass its id in EXISTING_ALBUM_IDS.
            row['failed'].append('album already exists; add its id to EXISTING_ALBUM_IDS')
            report.append(row)
            continue
        known = list(live['hashes']) if live else []
        if not args.dry_run and not album_id:
            status, body, _ = fetch(f'{GS}/api/school/gallery/album', method='POST',
                                    data=json.dumps({'title': title}).encode(),
                                    headers={'Content-Type': 'application/json', 'Cookie': cookie})
            if status not in (200, 201):
                row['failed'].append(f'album create HTTP {status}: {body[:200]!r}')
                report.append(row)
                continue
            album = json.loads(body)['album']
            album_id = album['id']
            row['created_slug'] = album['slug']
        row['album_id'] = album_id

        for base, fallback in urls:
            try:
                used, raw = get_image(base, fallback)
                if raw is None:
                    row['failed'].append(f'download {base}')
                    continue
                full, fsize, thumb, tsize = prepare(raw)
                h = dhash(thumb)
                if is_dup(h, known):
                    row['duplicate'] += 1
                    continue
                known.append(h)
                if args.dry_run:
                    row['uploaded'] += 1
                    continue
                body, ctype = multipart(
                    {'width': fsize[0], 'height': fsize[1], 'thumb_width': tsize[0], 'thumb_height': tsize[1]},
                    {'full': ('full.jpg', full), 'thumb': ('thumb.jpg', thumb)})
                status, resp, _ = fetch(f'{GS}/api/school/gallery/album/{album_id}/photo', data=body,
                                        method='POST', headers={'Content-Type': ctype, 'Cookie': cookie})
                if status in (200, 201):
                    row['uploaded'] += 1
                else:
                    row['failed'].append(f'upload {base}: HTTP {status} {resp[:120]!r}')
            except Exception as e:
                row['failed'].append(f'{base}: {e}')
        print(f"   {'would upload' if args.dry_run else 'uploaded'} {row['uploaded']}, "
              f"skipped {row['duplicate']} already present, failed {len(row['failed'])}")
        report.append(row)

    os.makedirs(os.path.dirname(args.report) or '.', exist_ok=True)
    json.dump(report, open(args.report, 'w'), indent=1)
    tot = lambda k: sum(r[k] for r in report)
    print(f"\nTOTAL: {len(report)} albums, {tot('found')} photos found, "
          f"{tot('uploaded')} {'to upload' if args.dry_run else 'uploaded'}, {tot('duplicate')} already present, "
          f"{sum(len(r['failed']) for r in report)} failures")


def events(out_dir):
    index = page(f'{OLD}/event/')
    slugs = []
    for m in re.finditer(r'href="https://folsomlakemontessori\.org/event/([a-z0-9-]+)/"', index):
        if m.group(1) not in slugs:
            slugs.append(m.group(1))
    manifest = []
    for slug in slugs:
        src = page(f'{OLD}/event/{slug}/')
        t = re.search(r'<h4[^>]*>(.*?)</h4>', src, re.S) or re.search(r'<title>(.*?)( - |</title>)', src, re.S)
        title = html.unescape(re.sub(r'<[^>]+>', '', t.group(1))).strip()
        d = re.search(r'"datePublished":"([^"]+)"', src)
        os.makedirs(f'{out_dir}/{slug}', exist_ok=True)
        photos = []
        for n, (base, fallback) in enumerate(photo_urls(src), 1):
            used, raw = get_image(base, fallback)
            if raw is None:
                continue
            full, fsize, _, _ = prepare(raw)
            name = f'{n:02d}.jpg'
            open(f'{out_dir}/{slug}/{name}', 'wb').write(full)
            photos.append({'file': name, 'width': fsize[0], 'height': fsize[1], 'source': used})
        manifest.append({'slug': slug, 'title': title, 'date': d.group(1)[:10] if d else None, 'photos': photos})
        print(f'{slug}: {title}, {len(photos)} photo(s)')
    json.dump(manifest, open(f'{out_dir}/manifest.json', 'w'), indent=1)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--report', default='gallery-migration-report.json')
    ap.add_argument('--events-out')
    a = ap.parse_args()
    if a.events_out:
        events(a.events_out)
    else:
        migrate(a)
