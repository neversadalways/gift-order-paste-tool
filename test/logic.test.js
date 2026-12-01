'use strict';
// Run: node --test

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');

const T = '\t';
const row = (...cells) => cells.join(T);

const HEADER = row('שם המוצר', "מס' פנימי", "מק''ט", 'כמות', 'מחיר ליחידה', 'מחיר*כמות', 'קטגוריה', 'סוג משלוח', 'קבוצת מוצרים');

const GOLDEN_INPUT = [
  HEADER,
  row('תיק צידנית עם 3 מיכלי זכוכית ושולחן פיקניק מתקפל עם משחקים', '28', '0028247 + 0028505', '1', '100', '100', '', 'חייב', 'פינוקי השקה'),
  row("שלישיית מגבות ידיים 'טוליפ'", '24', '0022364*3', '1', '100', '100', '', 'חייב', 'פינוקי השקה'),
  row('סט סלסלת פיקניק מתקפלת ושמיכת פיקניק', '27', '0027506', '1', '100', '100', '', 'חייב', 'פינוקי השקה'),
  row('סט 5 קופסאות אחסון', '25', '0023486', '1', '100', '100', '', 'חייב', 'פינוקי השקה'),
].join('\n');

// Header lines (0008227) are always last (CONFIG.headerLinePosition = 'end').
const GOLDEN_OUTPUT = [
  ['0028247', '', '1'],
  ['0028505', '', '1'],
  ['0001397', 'אריזה', '1'],
  ['0022364', '', '3'],
  ['0001397', 'אריזה', '1'],
  ['0027506', '', '1'],
  ['0001397', 'אריזה', '1'],
  ['0023486', '', '1'],
  ['0001397', 'אריזה', '1'],
  ['0014956', 'הובלה עד הבית עד 200₪', '4'],
  ['0008227', '**28**-תיק צידנית עם 3 מיכלי זכוכית ושולחן פיקניק מתקפל עם משחקים*', '1', '100.00'],
  ['0008227', "**24**-שלישיית מגבות ידיים 'טוליפ'*", '1', '100.00'],
  ['0008227', '**27**-סט סלסלת פיקניק מתקפלת ושמיכת פיקניק*', '1', '100.00'],
  ['0008227', '**25**-סט 5 קופסאות אחסון*', '1', '100.00'],
].map((cells) => cells.join(T)).join('\r\n');

/** One item row with overrides. */
function item(o) {
  const v = Object.assign({ name: 'מוצר', internal: '1', sku: '0000001', qty: '1', price: '100', total: '', cat: '', delivery: 'חייב', group: '' }, o);
  return row(v.name, v.internal, v.sku, v.qty, v.price, v.total, v.cat, v.delivery, v.group);
}
const run = (rows) => L.processInput([HEADER].concat(rows).join('\n'));
const shipping = (res) => res.lines.filter((l) => l.type === 'shipping').map((l) => [l.code, l.qty]);
const messages = (res) => res.warnings.map((w) => w.message);

// ---------------------------------------------------------------------------

test('golden sample reproduces SAP order 2140 exactly', () => {
  const res = L.processInput(GOLDEN_INPUT);
  assert.deepEqual(res.warnings, []);
  assert.equal(L.formatTsv(res.lines), GOLDEN_OUTPUT);
  assert.equal(res.stats.itemRows, 4);
  assert.equal(res.stats.gifts, 4);
  assert.equal(res.stats.outputLines, 14);
});

test('golden sample with image column, report top rows, totals row and CRLF (as copied from the real xlsx)', () => {
  const lines = GOLDEN_INPUT.split('\n');
  const text = [
    row('קורקט מתנות', '', '', 'SAP', '', '', 'מתאריך  - 18/10/2026  עד תאריך - 24/10/2026 '),
    '',
    row('שם החברה:', 'לקוח לדוגמה', 'כתובת:', '', 'אתר:', 'לקוח לדוגמה 2026'),
    row('', 'כמות', 'סהכ לתשלום'),
    row('סהכ מוצרים', '4', '400'),
    '',
    'תמונת המוצר' + T + lines[0],
    'e9497bb1.jpg' + T + lines[1],
    '' + T + lines[2],
    '' + T + lines[3],
    '' + T + lines[4],
    row('', 'סך הכל בקטגוריה', '', '', '4', '', '', 'קולקציית הפרסים', '', ''),
    '',
  ].join('\r\n');
  const res = L.processInput(text);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.headerRow, 7);
  assert.equal(L.formatTsv(res.lines), GOLDEN_OUTPUT);
});

test('header columns are mapped by name, not position', () => {
  const text = [
    row('סוג משלוח', "מק''ט", 'מחיר ליחידה', 'כמות', "מס' פנימי", 'שם המוצר'),
    row('חייב', '0027506', '100', '1', '27', 'סט'),
  ].join('\n');
  const res = L.processInput(text);
  assert.deepEqual(res.warnings, []);
  assert.equal(L.formatTsv(res.lines).split('\r\n').at(-1), row('0008227', '**27**-סט*', '1', '100.00'));
});

test('SKU header variants and normalization (gershayim, geresh, NBSP, bidi marks)', () => {
  for (const sku of ["מק''ט", 'מק"ט', 'מקט', "מק'ט", 'מק״ט', 'מק׳ט', '‏מק"ט ']) {
    const text = [row('שם המוצר', 'מס׳ פנימי', sku, 'כמות', 'מחיר ליחידה', 'סוג משלוח'), row('סט', '27', '0027506', '1', '100', 'חייב')].join('\n');
    const res = L.processInput(text);
    assert.deepEqual(res.warnings, [], `variant ${JSON.stringify(sku)}`);
    assert.equal(res.items.length, 1);
  }
});

test('missing header row -> error, no output', () => {
  const res = L.processInput(row('סט', '27', '0027506', '1', '100'));
  assert.equal(res.lines.length, 0);
  assert.equal(res.warnings.length, 1);
  assert.equal(res.warnings[0].level, 'error');
});

test('missing required column -> error, no output', () => {
  const text = [row('שם המוצר', "מק''ט", 'כמות', 'מחיר ליחידה', 'סוג משלוח'), row('סט', '0027506', '1', '100', 'חייב')].join('\n');
  const res = L.processInput(text);
  assert.equal(res.lines.length, 0);
  assert.ok(messages(res).some((m) => m.includes("מס' פנימי")));
});

test('empty input -> empty result, no warnings', () => {
  const res = L.processInput('  \n\n');
  assert.deepEqual(res.lines, []);
  assert.deepEqual(res.warnings, []);
});

// --- SKU grammar ------------------------------------------------------------

test('SKU grammar: single, +, *n, combos, spaces, x and ×', () => {
  const codes = (s) => L.parseSku(s).components.map((c) => [c.code, c.qty]);
  assert.deepEqual(codes('0027506'), [['0027506', 1]]);
  assert.deepEqual(codes('0028247 + 0028505'), [['0028247', 1], ['0028505', 1]]);
  assert.deepEqual(codes('0028247+0028505'), [['0028247', 1], ['0028505', 1]]);
  assert.deepEqual(codes('0022364*3'), [['0022364', 3]]);
  assert.deepEqual(codes('0022364 * 3'), [['0022364', 3]]);
  assert.deepEqual(codes('0000001*2 + 0000002'), [['0000001', 2], ['0000002', 1]]);
  assert.deepEqual(codes(' 0000001 x 2 +0000002×4 + 0000003X5 '), [['0000001', 2], ['0000002', 4], ['0000003', 5]]);
  assert.deepEqual(L.parseSku('0000001*2 + 0000002').problems, []);
});

test('SKU grammar: bad codes are warned but still output', () => {
  let r = L.parseSku('27506');
  assert.deepEqual(r.components.map((c) => [c.code, c.qty, c.problem]), [['27506', 1, true]]);
  assert.match(r.problems[0], /אפסים מובילים/);

  r = L.parseSku('ABC1234 + 0000002');
  assert.equal(r.components.length, 2);
  assert.equal(r.problems.length, 1);

  r = L.parseSku('0000001*abc');
  assert.deepEqual(r.components.map((c) => [c.code, c.qty]), [['0000001*abc', null]]);
  assert.equal(r.problems.length, 1);

  r = L.parseSku('0000001 + ');
  assert.equal(r.components.length, 1);
  assert.equal(r.problems.length, 1);
});

test('SKU problems surface as warnings and flagged cells, with source row', () => {
  const res = run([item({ sku: '27506' })]);
  const comp = res.lines.find((l) => l.type === 'component');
  assert.equal(comp.code, '27506');
  assert.equal(comp.flags.code, true);
  assert.equal(res.warnings.length, 1);
  assert.equal(res.warnings[0].row, 2);
});

// --- Parsing details ----------------------------------------------------------

test('leading zeros are preserved everywhere', () => {
  const res = run([item({ sku: '0000123*2 + 0012345', internal: '007' })]);
  const tsv = L.formatTsv(res.lines).split('\r\n');
  assert.equal(tsv.at(-1).split(T)[1], '**007**-מוצר*');
  assert.equal(tsv[0], row('0000123', '', '2'));
  assert.equal(tsv[1], row('0012345', '', '1'));
});

test('quoted TSV cells (Excel clipboard): embedded quotes, tabs and newlines', () => {
  assert.deepEqual(L.parseTsv('"a ""b"" c"\td\r\n"x\ny"\t"t\tu"\n'), [['a "b" c', 'd'], ['x\ny', 't\tu']]);
  // Malformed / unbalanced quotes are taken literally.
  assert.deepEqual(L.parseTsv('"Best" mug\tx\n"open\ty'), [['"Best" mug', 'x'], ['"open', 'y']]);
  // Quote in the middle of a cell is literal.
  assert.deepEqual(L.parseTsv('הובלה ע"י קורקט\t1'), [['הובלה ע"י קורקט', '1']]);
  // Trailing empty cells kept.
  assert.deepEqual(L.parseTsv('a\t\t\n'), [['a', '', '']]);

  const res = run([item({ name: '"מארז ""יוקרה""\nחדש"' })]);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.lines.at(-1).description, '**1**-מארז "יוקרה"\nחדש*');
  // Tabs/newlines never leak into the clipboard TSV.
  assert.equal(L.formatTsv(res.lines).split('\r\n').at(-1), row('0008227', '**1**-מארז "יוקרה" חדש*', '1', '100.00'));
});

test('totals row is skipped; totals mismatch -> warning', () => {
  let res = run([item({}), item({ qty: '2' }), row('סך הכל בקטגוריה', '', '', '3', '', '', 'קולקציה', '', '')]);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.items.length, 2);

  res = run([item({}), row('סך הכל בקטגוריה', '', '', '5', '', '', '', '', '')]);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0].message, /סך הכמות/);
});

test('blank rows skipped silently; other unparseable rows warn (never silently dropped)', () => {
  const res = run(['', T + T + T, item({}), row('שורה מוזרה', '', '', '', '', '', '', '', '')]);
  assert.equal(res.items.length, 1);
  assert.equal(res.warnings.length, 1);
  assert.equal(res.warnings[0].row, 5);
  assert.match(res.warnings[0].message, /ללא מק"ט/);
});

test('invalid quantity -> row skipped with error', () => {
  for (const q of ['', '0', '-1', '1.5', 'abc']) {
    const res = run([item({ qty: q })]);
    assert.equal(res.items.length, 0, `qty ${q}`);
    assert.equal(res.warnings[0].level, 'error');
  }
});

test('invalid price -> header price blank & flagged, no shipping, warnings', () => {
  const res = run([item({ price: 'abc' })]);
  assert.equal(res.lines.at(-1).price, null);
  assert.equal(res.lines.at(-1).flags.price, true);
  assert.deepEqual(shipping(res), []);
  assert.equal(L.formatTsv(res.lines).split('\r\n').at(-1), row('0008227', '**1**-מוצר*', '1'));
  assert.ok(res.warnings.length >= 2);
});

test('number formats: currency sign, thousands separator', () => {
  assert.equal(L.parseNumber('₪ 1,234.50'), 1234.5);
  assert.equal(L.parseNumber('100 ש"ח'), 100);
  assert.equal(L.parseNumber('100'), 100);
  assert.equal(L.parseNumber('1,5'), null);
  assert.equal(L.parseNumber(''), null);
});

test('line total mismatch -> warning', () => {
  const res = run([item({ qty: '2', price: '100', total: '150' })]);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0].message, /מחיר\*כמות/);
});

// --- Prices & VAT -----------------------------------------------------------

test('header price is the gross unit price from the table, unchanged (default)', () => {
  const res = run([item({ price: '250' }), item({ price: '99.9' }), item({ price: '₪ 1,234.50', total: '' })]);
  assert.deepEqual(res.lines.filter((l) => l.type === 'header').map((l) => L.formatPrice(l.price)), ['250.00', '99.90', '1234.50']);
});

test("headerPriceMode 'exVat': price / 1.18 (original spec)", () => {
  const cfg = Object.assign({}, L.CONFIG, { headerPriceMode: 'exVat' });
  const res = L.processInput(GOLDEN_INPUT, cfg);
  assert.deepEqual(res.lines.filter((l) => l.type === 'header').map((l) => L.formatPrice(l.price)), ['84.75', '84.75', '84.75', '84.75']);
});

test('VAT rounding (exVat mode helper)', () => {
  assert.equal(L.toExVat(100, 0.18), 84.75);
  assert.equal(L.toExVat(250, 0.18), 211.86);
  assert.equal(L.formatPrice(L.toExVat(118, 0.18)), '100.00');
  assert.equal(L.formatPrice(L.toExVat(0, 0.18)), '0.00');
  assert.equal(L.round2(1.005), 1.01);
});

// --- Shipping ----------------------------------------------------------------

test('shipping tier boundaries', () => {
  const tier = (p) => L.shippingTierFor(p).code;
  assert.equal(tier(0), '0014956');
  assert.equal(tier(200), '0014956');
  assert.equal(tier(200.01), '0020303');
  assert.equal(tier(300), '0020303');
  assert.equal(tier(300.01), '0020304');
  assert.equal(tier(500), '0020304');
  assert.equal(tier(500.01), '0020305');
  assert.equal(tier(600), '0020305');
  assert.equal(tier(600.01), '0023185');
  assert.equal(tier(5000), '0023185');
});

test('shipping lines: one per tier used, qty = units, ordered by tier table, 0018889 never used', () => {
  const res = run([
    item({ price: '650' }),
    item({ price: '150', qty: '2' }),
    item({ price: '250' }),
    item({ price: '200' }),
  ]);
  assert.deepEqual(shipping(res), [['0014956', 3], ['0020303', 1], ['0023185', 1]]);
  assert.ok(!res.lines.some((l) => l.code === '0018889'));
  const last = L.formatTsv(res.lines).split('\r\n').slice(-8, -5); // shipping lines come right before the 5 header lines (one item has qty 2)
  assert.deepEqual(last, [row('0014956', 'הובלה עד הבית עד 200₪', '3'), row('0020303', 'הובלה עד הבית 200 עד 300₪', '1'), row('0023185', 'הובלה עד הבית מעל ל 600₪', '1')]);
});

test('unknown or empty delivery type -> warning, no shipping (item lines still output)', () => {
  let res = run([item({ delivery: 'איסוף עצמי' })]);
  assert.deepEqual(shipping(res), []);
  assert.equal(res.lines.length, 3);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0].message, /איסוף עצמי/);

  res = run([item({ delivery: '' })]);
  assert.deepEqual(shipping(res), []);
  assert.equal(res.warnings.length, 1);
});

// --- Quantity > 1 (OPEN-4) ------------------------------------------------------

test('quantity N expands into N blocks of qty 1 (default)', () => {
  const res = run([item({ qty: '3', sku: '0000001*2 + 0000002', price: '100', total: '300' })]);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.stats.gifts, 3);
  assert.equal(res.lines.filter((l) => l.type === 'header').length, 3);
  assert.deepEqual(res.lines.filter((l) => l.type === 'component').map((l) => l.qty), [2, 1, 2, 1, 2, 1]);
  assert.deepEqual(shipping(res), [['0014956', 3]]);
});

test("quantityMode 'single': one block with qty N", () => {
  const cfg = Object.assign({}, L.CONFIG, { quantityMode: 'single' });
  const text = [HEADER, item({ qty: '3', sku: '0000001*2 + 0000002' })].join('\n');
  const res = L.processInput(text, cfg);
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(res.lines.map((l) => [l.type, l.qty]), [
    ['component', 6], ['component', 3], ['packaging', 3], ['shipping', 3], ['header', 3],
  ]);
});

test('no recipient lines are output', () => {
  const res = L.processInput(GOLDEN_INPUT);
  assert.ok(!res.lines.some((l) => l.code === '9999999' || l.type === 'recipient'));
});

// --- Ignored item codes (9999999) ---------------------------------------------------

test('row whose SKU is 9999999 is skipped entirely: no lines, no shipping, no warning', () => {
  const res = run([item({ internal: '28' }), item({ sku: '9999999', internal: '99', price: '100' }), item({ sku: '9999999*2', qty: '2' })]);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.stats.itemRows, 1);
  assert.equal(res.stats.ignoredRows, 2);
  assert.ok(!res.lines.some((l) => l.code === '9999999'));
  assert.equal(res.lines.filter((l) => l.type === 'header').length, 1);
  assert.deepEqual(shipping(res), [['0014956', 1]]);
});

test('6-digit 999999 is ignored too, with no "not 7 digits" warning', () => {
  const res = run([item({}), item({ sku: '999999' }), item({ sku: '0028247 + 999999' }), item({ sku: ' 999999 * 2 ' })]);
  assert.deepEqual(res.warnings, []);
  assert.ok(!res.lines.some((l) => /^9{6,7}$/.test(l.code)));
  assert.equal(res.stats.ignoredRows, 2);
  assert.equal(res.stats.itemRows, 2);
});

test('9999999 combined with other codes is dropped from the components only', () => {
  const res = run([item({ sku: '0028247 + 9999999' })]);
  assert.deepEqual(res.warnings, []);
  assert.deepEqual(res.lines.filter((l) => l.type === 'component').map((l) => l.code), ['0028247']);
  assert.equal(res.stats.ignoredRows, 0);
});

test('ignored rows still count toward the totals-row check', () => {
  const res = run([item({}), item({ sku: '9999999' }), row('סך הכל בקטגוריה', '', '', '2', '', '', '', '', '')]);
  assert.deepEqual(res.warnings, []);
});

test('only ignored rows -> empty output, no "no items" error', () => {
  const res = run([item({ sku: '9999999' })]);
  assert.deepEqual(res.lines, []);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.stats.ignoredRows, 1);
});

// --- Output format (OPEN-7) -----------------------------------------------------

test('copyColumns is configurable', () => {
  const res = L.processInput(GOLDEN_INPUT);
  const cfg = Object.assign({}, L.CONFIG, { copyColumns: ['code', 'qty', '', 'price'], trimTrailingEmptyCells: false, lineSeparator: '\n' });
  const out = L.formatTsv(res.lines, cfg).split('\n');
  assert.equal(out.at(-1), row('0008227', '1', '', '100.00'));
  assert.equal(out[0], row('0028247', '1', '', ''));
});

test('header lines (0008227) are always last, in item order, also with qty > 1', () => {
  const res = run([item({ internal: '1', qty: '2', total: '200' }), item({ internal: '2', price: '700' })]);
  const types = res.lines.map((l) => l.type);
  const firstHeader = types.indexOf('header');
  assert.ok(types.slice(firstHeader).every((t) => t === 'header'));
  assert.deepEqual(res.lines.slice(firstHeader).map((l) => l.description), ['**1**-מוצר*', '**1**-מוצר*', '**2**-מוצר*']);
  assert.deepEqual(types.slice(0, firstHeader).at(-1), 'shipping');
});

test('splitOutput: header table has only 0008227 lines, the other table everything else, order kept', () => {
  const res = L.processInput(GOLDEN_INPUT);
  const { headerLines, otherLines } = L.splitOutput(res.lines);
  const golden = GOLDEN_OUTPUT.split('\r\n');
  assert.equal(L.formatTsv(otherLines), golden.slice(0, 10).join('\r\n'));
  assert.equal(L.formatTsv(headerLines), golden.slice(10).join('\r\n'));
  assert.ok(headerLines.every((l) => l.code === '0008227'));
  assert.ok(!otherLines.some((l) => l.code === '0008227'));
});

test("headerLinePosition 'block': header is the first line of each block (original spec)", () => {
  const cfg = Object.assign({}, L.CONFIG, { headerLinePosition: 'block' });
  const res = L.processInput(GOLDEN_INPUT, cfg);
  assert.deepEqual(res.lines.map((l) => l.type).slice(0, 5), ['header', 'component', 'component', 'packaging', 'header']);
  assert.equal(res.lines.at(-1).type, 'shipping');
});
