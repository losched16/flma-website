#!/usr/bin/env python3
"""Check every visible text run in each HTML page made it into the document.

Compares leaf text nodes (not sliding windows) so block boundaries in the
document don't register as false gaps.
"""
import json
import re
import zipfile
from pathlib import Path

import lxml.etree as ET
from bs4 import BeautifulSoup, Comment, NavigableString

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
SCRATCH = Path(__file__).resolve().parent
ROOT = SCRATCH.parent

doc = ET.fromstring(zipfile.ZipFile(SCRATCH.parent / "FLMA-Website-Content-Review.docx")
                    .read("word/document.xml"))
doc_norm = re.sub(r"[^a-z0-9]+", " ",
                  " ".join(t.text or "" for t in doc.iter(f"{W}t")).lower())

# Chrome / JS-driven UI that is intentionally excluded from the review document.
SKIP = {"loading photos", "all albums", "close", "previous photo", "next photo"}

pages = json.loads((SCRATCH / "content.json").read_text())
total_runs = missing = 0

for page in pages:
    soup = BeautifulSoup((ROOT / page["file"]).read_text(encoding="utf-8"), "html.parser")
    for bad in soup.find_all(["script", "style", "svg", "noscript", "template"]):
        bad.decompose()
    site = soup.find(class_="flma-site") or soup.body

    gaps = []
    for node in site.descendants:
        if isinstance(node, Comment) or not isinstance(node, NavigableString):
            continue
        norm = re.sub(r"[^a-z0-9]+", " ", str(node).lower()).strip()
        if len(norm.split()) < 3 or norm in SKIP:
            continue
        total_runs += 1
        if norm not in doc_norm:
            missing += 1
            gaps.append(norm)
    if gaps:
        print(f"\n{page['label']}  ({len(gaps)} missing)")
        for g in gaps[:10]:
            print("   ", g[:110])

print(f"\n=== {missing} missing of {total_runs} text runs checked "
      f"across {len(pages)} pages ===")
