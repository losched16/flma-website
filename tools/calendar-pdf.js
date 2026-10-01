#!/usr/bin/env node
/**
 * Print the School Calendar page to the PDF families download.
 *
 *   npx http-server . -p 8099 -c-1 --silent &
 *   node tools/calendar-pdf.js http://127.0.0.1:8099/calendar/
 *
 * The page is the source of truth; the PDF is printed from it so the download
 * and the site can never disagree. Run it after tools/build-calendar.js.
 *
 * The container has no LibreOffice Writer module, so a .docx cannot be
 * converted directly; this is how the PDF gets made.
 */
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');

const URL = process.argv[2] || 'http://127.0.0.1:8099/calendar/';
const OUT = path.join(__dirname, '..', process.argv[3] || 'files/Academic-year-calendar-2026-2027.pdf');

(async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'load' });
  // Wait for the web fonts, or the PDF prints in a fallback face.
  await page.evaluate(() => document.fonts.ready);
  await page.emulateMedia({ media: 'print' });
  await page.pdf({
    path: OUT,
    format: 'Letter',
    landscape: true,
    printBackground: true,
    margin: { top: '0.45in', bottom: '0.45in', left: '0.45in', right: '0.45in' },
  });
  await browser.close();
  console.log(`wrote ${OUT}`);
})().catch((err) => { console.error(err); process.exit(1); });
