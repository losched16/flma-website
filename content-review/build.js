// Build the FLMA website content review document (.docx) from content.json
const fs = require('fs');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType,
  Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle,
  PageBreak, LevelFormat, convertInchesToTwip, PageOrientation,
} = require('docx');

const data = JSON.parse(fs.readFileSync(__dirname + '/content.json', 'utf8'));

// Editor's notes for pages whose content is not fully contained in the page itself.
const NOTES = {
  '/gallery': 'Note: the photo albums on this page are pulled in automatically from Growth Suite, so the individual photos and album names are not listed here. Only the page copy around them is shown.',
  '/tour': 'Note: the booking calendar on this page is an embedded Growth Suite scheduler, so its internal wording is controlled there rather than on the page.',
};
data.forEach((p) => { if (NOTES[p.url]) p.note = NOTES[p.url]; });

const INK = '1F2D40';
const MUTED = '6B7B8F';
const GREEN = '557E1F';
const ORANGE = 'C23A00';
const RULE = 'D8DFE8';

const PAGE_W = 12240, PAGE_H = 15840, MARGIN = 1080; // US Letter, 0.75in margins
const CONTENT_W = PAGE_W - MARGIN * 2; // 10080 dxa

const P = (opts) => new Paragraph(opts);

function body(text, extra = {}) {
  return P({
    spacing: { after: 140, line: 300 },
    children: [new TextRun({ text, size: 22, color: INK, ...extra })],
  });
}

function meta(text, extra = {}) {
  return P({
    spacing: { after: 120 },
    children: [new TextRun({ text, size: 19, color: MUTED, italics: true, ...extra })],
  });
}

function tag(label, text, color) {
  return P({
    spacing: { after: 140 },
    children: [
      new TextRun({ text: label + '  ', size: 18, color, bold: true, allCaps: true }),
      new TextRun({ text, size: 22, color: INK }),
    ],
  });
}

function hr() {
  return P({
    spacing: { before: 60, after: 200 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: RULE, space: 6 } },
    children: [],
  });
}

// ---- Per-page metadata + sign-off block -------------------------------------
function cell(children, { width, shading, bold, span } = {}) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    columnSpan: span,
    shading: shading ? { type: ShadingType.CLEAR, fill: shading, color: 'auto' } : undefined,
    margins: { top: 90, bottom: 90, left: 130, right: 130 },
    children,
  });
}

function infoRow(label, value, widths) {
  return new TableRow({
    children: [
      cell([P({ children: [new TextRun({ text: label, size: 18, bold: true, color: MUTED, allCaps: true })] })],
        { width: widths[0], shading: 'F4F7FA' }),
      cell([P({ children: [new TextRun({ text: value, size: 20, color: INK })] })], { width: widths[1] }),
    ],
  });
}

function pageInfoTable(page) {
  const widths = [2100, CONTENT_W - 2100];
  return new Table({
    columnWidths: widths,
    width: { size: CONTENT_W, type: WidthType.DXA },
    borders: allBorders(RULE),
    rows: [
      infoRow('Page URL', page.url, widths),
      infoRow('Browser tab title', page.meta_title, widths),
      infoRow('Search description', page.meta_desc || '—', widths),
      new TableRow({
        children: [
          cell([P({ children: [new TextRun({ text: 'Client sign-off', size: 18, bold: true, color: MUTED, allCaps: true })] })],
            { width: widths[0], shading: 'F4F7FA' }),
          cell([
            P({
              spacing: { after: 60 },
              children: [new TextRun({ text: '☐  Approved as written        ☐  Approved with the edits marked below        ☐  Needs rewrite', size: 20, color: INK })],
            }),
            P({ children: [new TextRun({ text: 'Notes:', size: 20, color: MUTED, italics: true })] }),
          ], { width: widths[1] }),
        ],
      }),
    ],
  });
}

function allBorders(color) {
  const b = { style: BorderStyle.SINGLE, size: 4, color };
  return { top: b, bottom: b, left: b, right: b, insideHorizontal: b, insideVertical: b };
}

// ---- Content tables (tuition rates) -----------------------------------------
function contentTable(rows) {
  const cols = Math.max(...rows.map((r) => r.length));
  const first = Math.round(CONTENT_W * 0.4);
  const rest = Math.floor((CONTENT_W - first) / (cols - 1));
  const widths = [first + (CONTENT_W - first - rest * (cols - 1))];
  for (let i = 1; i < cols; i++) widths.push(rest);

  return new Table({
    columnWidths: widths,
    width: { size: CONTENT_W, type: WidthType.DXA },
    borders: allBorders(RULE),
    rows: rows.map((cells, ri) =>
      new TableRow({
        tableHeader: ri === 0,
        children: Array.from({ length: cols }, (_, ci) =>
          cell([P({
            children: [new TextRun({
              text: cells[ci] || '',
              size: 20,
              bold: ri === 0,
              color: ri === 0 ? INK : INK,
            })],
          })], { width: widths[ci], shading: ri === 0 ? 'F4F7FA' : undefined })
        ),
      })
    ),
  });
}

// ---- Block renderer ----------------------------------------------------------
function renderBlock(b) {
  switch (b.kind) {
    case 'heading':
      return [P({
        heading: b.level <= 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
        spacing: { before: 260, after: 120 },
        children: [new TextRun({ text: b.text, color: INK })],
      })];
    case 'para':
    case 'text':
      return [body(b.text)];
    case 'label':
      return [tag('Label', b.text, MUTED)];
    case 'bullet':
      return [P({
        numbering: { reference: 'flma-bullets', level: 0 },
        spacing: { after: 80, line: 300 },
        children: [new TextRun({ text: b.text, size: 22, color: INK })],
      })];
    case 'quote':
      return [P({
        indent: { left: convertInchesToTwip(0.35) },
        spacing: { before: 100, after: 100, line: 300 },
        border: { left: { style: BorderStyle.SINGLE, size: 12, color: GREEN, space: 12 } },
        children: [new TextRun({ text: b.text, size: 22, color: INK, italics: true })],
      })];
    case 'caption':
      return [meta(b.text)];
    case 'cta':
      return [tag('Button', b.text + (b.href ? '   →  ' + b.href : ''), ORANGE)];
    case 'qa_q':
      return [P({
        heading: HeadingLevel.HEADING_3,
        spacing: { before: 240, after: 100 },
        children: [new TextRun({ text: b.text, color: INK })],
      })];
    case 'image':
      return [tag('Image', b.text, GREEN)];
    case 'file':
      return [tag('Downloads', b.text, ORANGE)];
    case 'table':
      return [contentTable(b.rows), P({ spacing: { after: 160 }, children: [] })];
    default:
      return [body(b.text)];
  }
}

// ---- Document assembly -------------------------------------------------------
const children = [];

// Cover
children.push(
  P({ spacing: { before: 1400, after: 60 }, children: [new TextRun({ text: 'FOLSOM LAKE MONTESSORI ACADEMY', size: 20, bold: true, color: GREEN, allCaps: true })] }),
  P({ heading: HeadingLevel.TITLE, spacing: { after: 160 }, children: [new TextRun({ text: 'Website Content Review', color: INK })] }),
  P({ spacing: { after: 400 }, children: [new TextRun({ text: 'Every word on every page, laid out for your review, edits, and approval.', size: 24, color: MUTED, italics: true })] }),
  hr(),
  body('This document contains the complete copy from all 15 pages of the new FLMA website, in the order it appears on each page. Images, buttons, and labels are marked so you can see what each piece of text does.'),
  P({ heading: HeadingLevel.HEADING_2, spacing: { before: 260, after: 120 }, children: [new TextRun({ text: 'How to review this', color: INK })] }),
  body('1.  Upload to Google Docs. In Google Drive, choose New › File upload, then open the file and select Open with › Google Docs.'),
  body('2.  To comment: highlight any text and press Ctrl+Alt+M (Cmd+Option+M on Mac), or use Insert › Comment.'),
  body('3.  To suggest an edit: switch the mode selector in the top right from Editing to Suggesting, then type. Your changes appear in color and nothing is overwritten.'),
  body('4.  To approve a page: tick a box in the Client sign-off row at the top of each page section and add any notes.'),
  P({ spacing: { before: 260, after: 140 }, children: [new TextRun({ text: 'How to read the labels', size: 22, bold: true, color: INK })] }),
  tag('Button', 'Text that appears on a clickable button, with the page it links to.', ORANGE),
  tag('Image', 'The description of a photo in that spot. Photos are not shown in this document.', GREEN),
  tag('Label', 'A small line of text above a heading, or a short caption or tag on a card.', MUTED),
  tag('Downloads', 'The PDF file that a download card opens.', ORANGE),
  meta('Everything else is regular page copy: headings appear in bold, body text in plain paragraphs, quotes with a green bar, and pricing in tables.'),
);

// Contents list
children.push(
  P({ children: [new PageBreak()] }),
  P({ heading: HeadingLevel.HEADING_1, spacing: { after: 160 }, children: [new TextRun({ text: 'Contents', color: INK })] }),
  body('Site-wide elements (header, footer) — appears on every page'),
);
data.forEach((p, i) => children.push(body(`${i + 1}.  ${p.label}  —  ${p.url}`)));

// Site-wide elements
const home = data[0];
children.push(
  P({ children: [new PageBreak()] }),
  P({ heading: HeadingLevel.HEADING_1, spacing: { after: 60 }, children: [new TextRun({ text: 'Site-wide elements', color: INK })] }),
  meta('The announcement bar, header, and footer below are identical on all 15 pages, so they are listed once here rather than repeated.'),
  hr(),
  P({ heading: HeadingLevel.HEADING_2, spacing: { before: 120, after: 120 }, children: [new TextRun({ text: 'Announcement bar', color: INK })] }),
  meta('The green strip across the very top of every page.'),
  body(home.banner),
  P({ heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 120 }, children: [new TextRun({ text: 'Header navigation', color: INK })] }),
);
children.push(meta('Items indented below a menu name appear in that menu\'s dropdown.'));
home.nav.forEach((n) => {
  const label = n.text + (n.href ? '   →  ' + n.href : '');
  if (n.cta) {
    children.push(tag('Button', label, ORANGE));
  } else if (n.level === 1) {
    children.push(P({
      indent: { left: convertInchesToTwip(0.35) },
      spacing: { after: 140 },
      children: [
        new TextRun({ text: 'Menu item  ', size: 18, color: MUTED, bold: true, allCaps: true }),
        new TextRun({ text: label, size: 22, color: INK }),
      ],
    }));
  } else {
    children.push(tag('Menu item', label, MUTED));
  }
});
children.push(P({ heading: HeadingLevel.HEADING_2, spacing: { before: 280, after: 120 }, children: [new TextRun({ text: 'Footer', color: INK })] }));
home.footer.forEach((b) => renderBlock(b).forEach((el) => children.push(el)));

// Pages
data.forEach((page, idx) => {
  children.push(
    P({ children: [new PageBreak()] }),
    P({ spacing: { after: 40 }, children: [new TextRun({ text: `PAGE ${idx + 1} OF ${data.length}`, size: 18, bold: true, color: GREEN, allCaps: true })] }),
    P({ heading: HeadingLevel.HEADING_1, spacing: { after: 160 }, children: [new TextRun({ text: page.label, color: INK })] }),
    pageInfoTable(page),
    P({ spacing: { after: 200 }, children: [] }),
  );
  if (page.note) children.push(meta(page.note));
  page.body.forEach((b) => renderBlock(b).forEach((el) => children.push(el)));
});

const doc = new Document({
  creator: 'Folsom Lake Montessori Academy',
  title: 'FLMA Website Content Review',
  description: 'Full page-by-page website copy for client review and approval',
  styles: {
    default: {
      document: { run: { font: 'Calibri', size: 22, color: INK } },
      title: { run: { font: 'Georgia', size: 56, bold: true, color: INK } },
      heading1: { run: { font: 'Georgia', size: 36, bold: true, color: INK }, paragraph: { spacing: { before: 320, after: 160 } } },
      heading2: { run: { font: 'Georgia', size: 27, bold: true, color: INK }, paragraph: { spacing: { before: 280, after: 120 } } },
      heading3: { run: { font: 'Georgia', size: 23, bold: true, color: INK }, paragraph: { spacing: { before: 240, after: 100 } } },
    },
  },
  numbering: {
    config: [{
      reference: 'flma-bullets',
      levels: [{
        level: 0,
        format: LevelFormat.BULLET,
        text: '•',
        alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: convertInchesToTwip(0.35), hanging: convertInchesToTwip(0.2) } } },
      }],
    }],
  },
  sections: [{
    properties: {
      page: {
        size: { width: PAGE_W, height: PAGE_H, orientation: PageOrientation.PORTRAIT },
        margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
      },
    },
    children,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  const out = process.argv[2] || __dirname + '/../FLMA-Website-Content-Review.docx';
  fs.writeFileSync(out, buf);
  console.log('wrote', out, (buf.length / 1024).toFixed(1) + ' KB');
});
