#!/usr/bin/env node
/**
 * Build the School Calendar page body from tools/calendar-<years>.json.
 *
 *   node tools/build-calendar.js tools/calendar-2026-2027.json
 *
 * The month grids are computed from the dates, not transcribed, so a weekday
 * can never drift out of line with the day number. Next year this only needs a
 * new JSON file.
 *
 * Writes between the calendar:start / calendar:end markers in
 * calendar/index.html and leaves the rest of the page alone.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = process.argv[2] || 'tools/calendar-2026-2027.json';
const PAGE = path.join(ROOT, 'calendar/index.html');

const data = JSON.parse(fs.readFileSync(path.join(ROOT, DATA), 'utf8'));

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Kinds, in the order they should read within a day. */
const KINDS = {
  closure: { label: 'School closed', chip: 'closure' },
  important: { label: 'Key date', chip: 'important' },
  event: { label: 'School event', chip: 'event' },
  trip: { label: 'Field trip', chip: 'trip' },
  celebration: { label: 'Celebration', chip: 'celebration' },
  staff: { label: 'Staff development', chip: 'staff' },
};
const ORDER = Object.keys(KINDS);

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/** Dates are plain calendar days, so they are handled as numbers, never as Date
 *  objects in a time zone that could shift them across midnight. */
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const key = ({ y, m, d }) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dow = ({ y, m, d }) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/** Every day a date covers, so a conference fortnight shades its whole run. */
function span(ev) {
  const a = parse(ev.start);
  const b = ev.end ? parse(ev.end) : a;
  const out = [];
  let { y, m, d } = a;
  for (let guard = 0; guard < 400; guard += 1) {
    out.push({ y, m, d });
    if (y === b.y && m === b.m && d === b.d) break;
    d += 1;
    if (d > daysIn(y, m)) { d = 1; m += 1; }
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

function range(ev) {
  const a = parse(ev.start);
  if (!ev.end) return `${MONTHS[a.m - 1]} ${a.d}`;
  const b = parse(ev.end);
  return a.m === b.m
    ? `${MONTHS[a.m - 1]} ${a.d} to ${b.d}`
    : `${MONTHS[a.m - 1]} ${a.d} to ${MONTHS[b.m - 1]} ${b.d}`;
}

const events = data.events.slice().sort((a, b) =>
  a.start.localeCompare(b.start) || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));

// Which days carry which kinds, for shading the grids.
const marks = new Map();
for (const ev of events) {
  for (const day of span(ev)) {
    const k = key(day);
    if (!marks.has(k)) marks.set(k, new Set());
    marks.get(k).add(ev.kind);
  }
}

// The academic year runs from the first listed month to the last.
const first = parse(events[0].start);
const last = parse(events[events.length - 1].end || events[events.length - 1].start);
const months = [];
for (let y = first.y, m = first.m; y < last.y || (y === last.y && m <= last.m);) {
  months.push({ y, m });
  m += 1;
  if (m > 12) { m = 1; y += 1; }
}

function grid({ y, m }) {
  const pad = dow({ y, m, d: 1 });
  const total = daysIn(y, m);
  const cells = [];
  for (let i = 0; i < pad; i += 1) cells.push('<li class="pad" aria-hidden="true"></li>');
  for (let d = 1; d <= total; d += 1) {
    const kinds = marks.get(key({ y, m, d }));
    if (!kinds) { cells.push(`<li>${d}</li>`); continue; }
    const cls = ORDER.filter((k) => kinds.has(k)).map((k) => `is-${k}`).join(' ');
    const names = ORDER.filter((k) => kinds.has(k)).map((k) => KINDS[k].label).join(', ');
    cells.push(`<li class="marked ${cls}"><span>${d}</span><span class="vh">: ${esc(names)}</span></li>`);
  }
  return `        <ol class="cal-grid" role="list">
          <li class="dow" aria-hidden="true">S</li><li class="dow" aria-hidden="true">M</li><li class="dow" aria-hidden="true">T</li><li class="dow" aria-hidden="true">W</li><li class="dow" aria-hidden="true">T</li><li class="dow" aria-hidden="true">F</li><li class="dow" aria-hidden="true">S</li>
${cells.map((c) => `          ${c}`).join('\n')}
        </ol>`;
}

function list({ y, m }) {
  // An event belongs to the month its first day falls in.
  const mine = events.filter((ev) => { const a = parse(ev.start); return a.y === y && a.m === m; });
  if (!mine.length) {
    return '        <p class="cal-empty">No scheduled dates this month.</p>';
  }
  const rows = mine.map((ev) => {
    const a = parse(ev.start);
    const when = ev.end ? range(ev) : `${DOW[dow(a)]} ${a.d}`;
    const time = ev.time ? ` <span class="cal-time">${esc(ev.time)}</span>` : '';
    return `          <li class="is-${ev.kind}">
            <span class="cal-when">${esc(when)}</span>
            <span class="cal-what"><span class="cal-chip">${esc(KINDS[ev.kind].label)}</span> ${esc(ev.label)}${time}</span>
          </li>`;
  });
  return `        <ul class="cal-list" role="list">\n${rows.join('\n')}\n        </ul>`;
}

const legend = ORDER.map((k) =>
  `          <li class="is-${k}"><span class="dot" aria-hidden="true"></span>${esc(KINDS[k].label)}</li>`).join('\n');

const closures = events.filter((e) => e.kind === 'closure').map((e) => {
  const a = parse(e.start);
  return `          <li><span class="cal-when">${MONTHS[a.m - 1]} ${a.d}, ${a.y}</span> <span class="cal-what">${esc(e.label)}</span></li>`;
}).join('\n');

const body = `
  <section class="page-hero">
    <div class="container">
      <span class="eyebrow">School Calendar &middot; ${data.year_label}</span>
      <h1>The school year, month by month.</h1>
      <p class="lede">Every closure, celebration, conference week, and field trip for the academic year, month by month. Print it, or download the PDF to keep on the fridge.</p>
      <div class="btns" style="margin-top: 1.75rem;">
        <a href="/files/Academic-year-calendar-2026-2027.pdf" class="btn btn-primary" target="_blank" rel="noopener">Download the PDF</a>
        <a href="/parent-resources" class="btn btn-orange">All parent resources</a>
      </div>
    </div>
  </section>

  <section style="padding-block: clamp(2.5rem, 5vw, 4rem);">
    <div class="container">

      <div class="cal-closures">
        <h2>School closure dates</h2>
        <p>These are the days we are closed. Everything else on the calendar is a regular school day.</p>
        <ul class="cal-closure-list" role="list">
${closures}
        </ul>
      </div>

      <ul class="cal-legend" role="list">
${legend}
      </ul>

      <div class="cal-months">
${months.map((mo) => `        <article class="cal-month">
          <h3>${MONTHS[mo.m - 1]} <span>${mo.y}</span></h3>
${grid(mo).replace(/^ {8}/gm, '          ')}
${list(mo).replace(/^ {8}/gm, '          ')}
        </article>`).join('\n')}
      </div>

      <p class="cal-note">Dates can shift. We will post any change here and send it through Brightwheel. Questions about a date? Call <a href="tel:+19163519448">(916) 351-9448</a> or email <a href="mailto:flma2010academy@gmail.com">flma2010academy@gmail.com</a>.</p>

    </div>
  </section>

  <section class="cta-band">
    <div class="container">
      <span class="eyebrow">Connect With Us</span>
      <h2>Come see a day on the calendar.</h2>
      <p class="lede">Visit during a celebration or a regular morning, call with questions, or start an application.</p>
      <div class="btns">
        <a href="/admission" class="btn btn-primary">Visit our Admission Center</a>
        <a href="tel:+19163519448" class="btn btn-orange">Call (916) 351-9448</a>
      </div>
    </div>
  </section>
`;

const html = fs.readFileSync(PAGE, 'utf8');
const START = '  <!-- calendar:start -->';
const END = '  <!-- calendar:end -->';
const i = html.indexOf(START);
const j = html.indexOf(END);
if (i === -1 || j === -1) {
  console.error(`could not find the calendar markers in ${PAGE}`);
  process.exit(1);
}
fs.writeFileSync(PAGE, html.slice(0, i + START.length) + body + html.slice(j));

const counts = ORDER.map((k) => `${k} ${events.filter((e) => e.kind === k).length}`).join(', ');
console.log(`wrote ${months.length} months, ${events.length} dates (${counts})`);
