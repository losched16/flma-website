#!/usr/bin/env python3
"""Extract visible copy from each FLMA page into a structured JSON blob."""
import json
import re
import sys
from pathlib import Path

from bs4 import BeautifulSoup, Comment, NavigableString, Tag

ROOT = Path(__file__).resolve().parent.parent

PAGES = [
    ("index.html", "/", "Homepage"),
    ("our-approach/index.html", "/our-approach", "Our Approach"),
    ("programs/infant-care/index.html", "/programs/infant-care", "Programs — Infant Care"),
    ("programs/toddler/index.html", "/programs/toddler", "Programs — Toddler"),
    ("programs/pre-k/index.html", "/programs/pre-k", "Programs — Children's House (Pre-K & TK)"),
    ("programs/kindergarten/index.html", "/programs/kindergarten", "Programs — Kindergarten"),
    ("programs/elementary/index.html", "/programs/elementary", "Programs — Elementary & School-Age"),
    ("admission/index.html", "/admission", "Admission"),
    ("tuition/index.html", "/tuition", "Tuition & Financial Aid"),
    ("tour/index.html", "/tour", "Schedule a Tour"),
    ("parent-resources/index.html", "/parent-resources", "Parent Resources"),
    ("gallery/index.html", "/gallery", "Photo Gallery"),
    ("testimonials/index.html", "/testimonials", "Testimonials"),
    ("faqs/index.html", "/faqs", "FAQs"),
    ("contact/index.html", "/contact", "Contact Us"),
    ("careers/index.html", "/careers", "Careers"),
]

BLOCK_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "blockquote",
              "figcaption", "dt", "dd", "summary", "td", "th", "label",
              "a", "button", "span", "div", "strong", "em", "small", "time"}

CTA_TAGS = {"a", "button"}

# Interactive chrome rendered by JS (lightbox arrows, spinners) — not page copy.
CHROME = {"×", "‹", "›", "Loading photos…", "←", "→", "☰", "← All albums",
          "“", "”", "“", "”"}


def clean(text: str) -> str:
    text = text.replace(" ", " ")
    text = re.sub(r"\s+", " ", text).strip()
    # Inline tags (<em>, <strong>) must not leave a space before punctuation.
    return re.sub(r"\s+([,.;:!?’”)])", r"\1", text)


def inline_text(node: Tag) -> str:
    """Text of a node whose children are inline markup - no injected separators."""
    for br in node.find_all("br"):
        br.replace_with(" ")
    return clean(node.get_text(""))


def is_cta(node: Tag) -> bool:
    if node.name == "button":
        return True
    if node.name != "a":
        return False
    cls = " ".join(node.get("class") or [])
    return "btn" in cls or "button" in cls or "cta" in cls


def walk(node, out, seen_ids):
    """Depth-first walk emitting one entry per leaf-ish block of text."""
    for child in node.children:
        if isinstance(child, Comment):
            continue
        if isinstance(child, NavigableString):
            txt = clean(str(child))
            if txt and txt not in CHROME:
                out.append({"kind": "text", "text": txt})
            continue
        if not isinstance(child, Tag):
            continue
        if child.name in ("script", "style", "svg", "noscript", "template"):
            continue

        name = child.name
        txt = inline_text(child)
        if txt and txt in CHROME:
            continue

        if name == "table":
            rows = []
            for tr in child.find_all("tr"):
                cells = [inline_text(td) for td in tr.find_all(["th", "td"])]
                if any(cells):
                    rows.append(cells)
            if rows:
                out.append({"kind": "table", "rows": rows, "text": ""})
            continue

        if name in ("h1", "h2", "h3", "h4", "h5", "h6"):
            if txt:
                out.append({"kind": "heading", "level": int(name[1]), "text": txt})
            continue

        if name == "li":
            if txt and not child.find(["ul", "ol", "p", "h2", "h3", "h4"]):
                out.append({"kind": "bullet", "text": txt})
                continue

        if name == "p":
            if txt:
                out.append({"kind": "para", "text": txt})
            continue

        if name == "blockquote":
            if txt:
                out.append({"kind": "quote", "text": txt})
            continue

        if name == "figcaption":
            if txt:
                out.append({"kind": "caption", "text": txt})
            continue

        if name == "img":
            alt = clean(re.sub(r"<[^>]+>", "", child.get("alt") or ""))
            src = child.get("src") or ""
            if alt:
                out.append({"kind": "image", "text": alt, "src": src})
            continue

        # A card that links to a downloadable file: keep the copy, note the file.
        if name == "a" and (child.get("href") or "").startswith("/files/"):
            walk(child, out, seen_ids)
            out.append({"kind": "file", "text": child["href"].rsplit("/", 1)[-1],
                        "href": child["href"]})
            continue

        if is_cta(child):
            if txt:
                out.append({"kind": "cta", "text": txt, "href": child.get("href", "")})
            continue

        if name in ("summary",):
            if txt:
                out.append({"kind": "qa_q", "text": txt})
            continue

        # Leaf-ish container with no nested block content -> emit as text
        if txt and not child.find(["h1", "h2", "h3", "h4", "h5", "h6", "p", "li",
                                   "blockquote", "figcaption", "summary", "img",
                                   "table", "div", "section", "ul", "ol",
                                   "a", "button"]):
            # A strip of sibling spans (stat bars, hours) is several items, not one.
            spans = [c for c in child.find_all("span", recursive=False)
                     if inline_text(c)]
            if len(spans) > 1:
                for sp in spans:
                    st = inline_text(sp)
                    out.append({"kind": "label" if len(st) <= 60 else "para",
                                "text": st})
                continue
            kind = "label" if len(txt) <= 60 else "para"
            out.append({"kind": kind, "text": txt})
            continue

        walk(child, out, seen_ids)


def dedupe(items):
    """Collapse exact consecutive duplicates and swallow text repeated inside a neighbour."""
    result = []
    for it in items:
        if result:
            prev = result[-1]
            if prev.get("text") == it.get("text") and prev["kind"] == it["kind"]:
                continue
        result.append(it)
    return result


def extract(path: Path):
    soup = BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")
    for bad in soup.find_all(["script", "style", "svg", "noscript", "template"]):
        bad.decompose()

    meta_title = soup.title.get_text(strip=True) if soup.title else ""
    md = soup.find("meta", attrs={"name": "description"})
    meta_desc = md.get("content", "").strip() if md else ""

    site = soup.find(class_="flma-site") or soup.body

    banner_el = site.find(class_="top-banner")
    banner = ""
    if banner_el:
        banner = inline_text(banner_el)
        banner_el.decompose()

    header = site.find("header")
    footer = site.find("footer")
    nav_items = []
    if header:
        nav_list = header.find("ul", class_="nav-list")
        if nav_list:
            for li in nav_list.find_all("li", recursive=False):
                a = li.find("a", recursive=False)
                if not a:
                    continue
                nav_items.append({
                    "text": inline_text(a).rstrip(" ▾"),
                    "href": a.get("href", ""),
                    "level": 0,
                })
                for sub in li.select("ul.submenu > li > a"):
                    nav_items.append({
                        "text": inline_text(sub),
                        "href": sub.get("href", ""),
                        "level": 1,
                    })
        for btn in header.select("a.btn"):
            nav_items.append({
                "text": inline_text(btn),
                "href": btn.get("href", ""),
                "level": 0,
                "cta": True,
            })
        header.decompose()
    footer_items = []
    if footer:
        raw = []
        walk(footer, raw, set())
        footer_items = dedupe(raw)
        footer.decompose()

    body_items = []
    walk(site, body_items, set())
    body_items = dedupe(body_items)

    return {
        "banner": banner,
        "meta_title": meta_title,
        "meta_desc": meta_desc,
        "nav": nav_items,
        "body": body_items,
        "footer": footer_items,
    }


def main():
    out = []
    for rel, url, label in PAGES:
        data = extract(ROOT / rel)
        data.update({"file": rel, "url": url, "label": label})
        out.append(data)
        print(f"{label:45s} {len(data['body']):4d} blocks", file=sys.stderr)
    dest = Path(sys.argv[1] if len(sys.argv) > 1 else "content.json")
    dest.write_text(json.dumps(out, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {dest}", file=sys.stderr)


if __name__ == "__main__":
    main()
