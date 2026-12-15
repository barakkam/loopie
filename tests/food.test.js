// בדיקות לחישוב הפחמימות המקומי. הרצה: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'ui.js'), 'utf8');
const end = src.indexOf('// === פחמימות חילוץ');

function load(hourIso) {
  const RealDate = Date;
  const FakeDate = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [hourIso])); }
    static now() { return new RealDate(hourIso).getTime(); }
  };
  const ctx = { window: { loopieGlobalState: { cr: 15, iob: 0 } }, Date: FakeDate };
  const fn = new Function('window', 'Date',
    src.slice(0, end) + '; return { FOOD_DB, calc: _calcFoodLocally, table: foodTableForPrompt };');
  return fn(ctx.window, ctx.Date);
}

function parse(html) {
  if (!html) return null;
  return {
    total: parseFloat(html.match(/סך פחמימות: ([\d.]+)g/)[1]),
    enter: parseFloat(html.match(/>(\d+)g <span/)[1]),
  };
}

const NOON = '2026-12-15T13:00:00';
const { FOOD_DB, calc, table } = load(NOON);
const at = (q, iso = NOON) => parse(load(iso).calc(q));

test('ערכים שאושרו על ידי ההורים', () => {
  assert.strictEqual(FOOD_DB['המבורגר'].carbs, 50);
  assert.strictEqual(FOOD_DB['פיצה מסעדה'].carbs, 35);
  assert.strictEqual(FOOD_DB['פיצה פיצרייה'].carbs, 35);
  assert.strictEqual(FOOD_DB['פיצה ביתית'].carbs, 25);
  assert.strictEqual(FOOD_DB['פסטה'].carbs, 30);
  assert.strictEqual(FOOD_DB['גלוקוז'].carbs, 15);
  assert.strictEqual(FOOD_DB['שניצל'].carbs, 10);
  assert.strictEqual(FOOD_DB['חלב סויה'].carbs, 5);
  assert.strictEqual(FOOD_DB['אורז'].carbs, 5);
  assert.strictEqual(FOOD_DB["צ'יפס"].carbs * 10, 15);
  assert.strictEqual(FOOD_DB['קרואסון'], undefined, 'קרואסון עובר ל-Gemini');
});

test('טבלת Gemini נבנית מאותה טבלה', () => {
  const t = table();
  assert.match(t, /המבורגר=50g/);
  assert.match(t, /שניצל=10g/);
  assert.doesNotMatch(t, /קרואסון/);
});

test('פיצול: רגיל 70%, שומני 50%', () => {
  assert.deepStrictEqual(at('פיתה'), { total: 50, enter: 35 });
  assert.deepStrictEqual(at('המבורגר'), { total: 50, enter: 25 });
  assert.deepStrictEqual(at('פיצה ביתית 2'), { total: 50, enter: 25 });
});

test('חלב סויה לא מתבלבל עם חלב רגיל', () => {
  assert.strictEqual(at('חלב סויה').total, 5);
  assert.strictEqual(at('חלב').total, 12);
});

test("10 צ'יפס = 15g", () => {
  assert.strictEqual(at("10 צ'יפס").total, 15);
});

test('בוקר 06-09: 100% מראש', () => {
  assert.deepStrictEqual(at('פיתה', '2026-12-15T07:30:00'), { total: 50, enter: 50 });
});

test('לילה: לא מחושב מקומית', () => {
  assert.strictEqual(at('פיתה', '2026-12-15T23:00:00'), null);
});

test('גרמים אינם יחידות — עובר ל-Gemini', () => {
  assert.strictEqual(at("ג'חנון 150 גרם"), null);
  assert.strictEqual(at('פסטה 200g'), null);
  assert.strictEqual(at('חלב 250 מ"ל'), null);
});

test('כמויות לא סבירות — עובר ל-Gemini', () => {
  assert.strictEqual(at('פיתה 50'), null);
  assert.strictEqual(at('פיתה 4'), null); // 200g > 150g
});

test('קרואסון לא מחושב מקומית', () => {
  assert.strictEqual(at('קרואסון'), null);
});

test('חוג: מפחית את הכמות להזין עכשיו, החוב לא משתנה', () => {
  global.getActivityReduction = () => ({ factor: 0.6, pct: 40, phase: 'before', note: 'כדורגל בעוד 30 דק\'' });
  try {
    const html = load(NOON).calc('פיתה');
    assert.deepStrictEqual(parse(html), { total: 50, enter: 21 }); // 50 × 70% × 0.6
    assert.match(html, /כדורגל בעוד 30 דק/);
    assert.match(html, /15g<\/b> חוב/);
  } finally { delete global.getActivityReduction; }
});

test('בלי חוג — אין שינוי', () => {
  global.getActivityReduction = () => ({ factor: 1, pct: 0, phase: null });
  try { assert.deepStrictEqual(at('פיתה'), { total: 50, enter: 35 }); }
  finally { delete global.getActivityReduction; }
});
