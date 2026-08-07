#!/usr/bin/env python3
"""Dump a .docx as text with style names, so structure can be checked without a renderer."""
import re
import sys
import zipfile

import lxml.etree as ET

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"

path = sys.argv[1]
limit = int(sys.argv[2]) if len(sys.argv) > 2 else 10**9
start = int(sys.argv[3]) if len(sys.argv) > 3 else 0

root = ET.fromstring(zipfile.ZipFile(path).read("word/document.xml"))
body = root.find(f"{W}body")


def para_text(p):
    return "".join(t.text or "" for t in p.iter(f"{W}t"))


def para_style(p):
    ppr = p.find(f"{W}pPr")
    if ppr is None:
        return ""
    st = ppr.find(f"{W}pStyle")
    if st is not None:
        return st.get(f"{W}val")
    if ppr.find(f"{W}numPr") is not None:
        return "ListBullet"
    return ""


lines = []
for el in body:
    if el.tag == f"{W}p":
        brk = "PAGEBREAK " if el.find(f".//{W}br[@{W}type='page']") is not None else ""
        txt = para_text(el)
        style = para_style(el)
        if brk:
            lines.append("--------------- PAGE BREAK ---------------")
        if txt.strip():
            lines.append(f"[{style or 'Body':11s}] {txt}")
    elif el.tag == f"{W}tbl":
        rows = []
        for tr in el.findall(f"{W}tr"):
            cells = [" ".join(para_text(p) for p in tc.findall(f"{W}p")).strip()
                     for tc in tr.findall(f"{W}tc")]
            rows.append(" | ".join(cells))
        lines.append("[TABLE      ] " + "  ||  ".join(rows))

for line in lines[start:start + limit]:
    print(line)
print(f"\n--- {len(lines)} blocks total ---", file=sys.stderr)
