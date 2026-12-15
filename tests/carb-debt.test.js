// בדיקות לתזכורת חוב הפחמימות. הרצה: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'carb-debt.js'), 'utf8');
const { debtStep, DEBT } = new Function(src + '; return { debtStep, DEBT };')();

const MIN = 60000, Q = Date.UTC(2026, 11, 15, 10, 0);
const debt = (extra = {}) => ({ food: 'פיתה', carbs: 15, durationH: 3, fatty: false, queryT: Q, mealT: null, status: 'pending', lastNotified: null, ...extra });
const open = (extra = {}) => debt({ status: 'open', mealT: Q + 5 * MIN, ...extra });
const step = (d, minsAfterQ, obs) => debtStep(d, Q + minsAfterQ * MIN, obs);

test('ממתין → נפתח כשהארוחה מוזנת בלופ', () => {
  const r = step(debt(), 10, { carbs: [{ t: Q + 5 * MIN, carbs: 35 }] });
  assert.strictEqual(r.debt.status, 'open');
  assert.strictEqual(r.debt.mealT, Q + 5 * MIN);
});

test('ממתין → נמחק אם לא הוזן כלום תוך 45 דק\'', () => {
  assert.strictEqual(step(debt(), 30, { carbs: [] }).debt.status, 'pending');
  assert.strictEqual(step(debt(), 50, { carbs: [] }).debt.status, 'expired');
});

test('סף: 140, ומשעה אחרי הארוחה', () => {
  assert.strictEqual(DEBT.BG_THRESHOLD, 140);
  assert.strictEqual(DEBT.START_MIN, 60);
});

test('לפני שעה — אין תזכורת גם בסוכר גבוה', () => {
  assert.strictEqual(step(open(), 50, { sgv: 180, trend: 'SingleUp', carbs: [] }).notify, null);
});

test('שעה ורבע אחרי, סוכר 145 ועולה → תזכורת להזין את החוב ללופ', () => {
  const r = step(open(), 80, { sgv: 145, trend: 'FortyFiveUp', iob: 1.2, carbs: [] });
  assert.ok(r.notify);
  assert.match(r.notify.body, /הזינו 15g ללופ/);
});

test('סוכר 135 — אין תזכורת', () => {
  assert.strictEqual(step(open(), 80, { sgv: 135, trend: 'Flat', carbs: [] }).notify, null);
});

test('סוכר גבוה אבל יורד — אין תזכורת', () => {
  assert.strictEqual(step(open(), 80, { sgv: 170, trend: 'SingleDown', carbs: [] }).notify, null);
  assert.strictEqual(step(open(), 80, { sgv: 170, trend: 'Flat', delta: -5, carbs: [] }).notify, null);
});

test('לא מציק: תזכורת חוזרת רק אחרי 30 דק\'', () => {
  const first = step(open(), 80, { sgv: 160, trend: 'Flat', carbs: [] });
  assert.ok(first.notify);
  assert.strictEqual(step(first.debt, 95, { sgv: 165, trend: 'Flat', carbs: [] }).notify, null);
  assert.ok(step(first.debt, 115, { sgv: 165, trend: 'Flat', carbs: [] }).notify);
});

test('נסגר כשמזוהה בלופ הזנה בגודל החוב', () => {
  const r = step(open(), 100, { sgv: 160, carbs: [{ t: Q + 90 * MIN, carbs: 15 }] });
  assert.strictEqual(r.debt.status, 'closed');
  assert.strictEqual(r.notify, null);
});

test('פחמימות הצלה קטנות לא סוגרות את החוב', () => {
  const r = step(open(), 100, { sgv: 160, carbs: [{ t: Q + 90 * MIN, carbs: 4 }] });
  assert.strictEqual(r.debt.status, 'open');
});

test('פג תוקף אחרי זמן הספיגה + שעה', () => {
  assert.strictEqual(step(open(), 5 + 4 * 60 + 5, { sgv: 120, carbs: [] }).debt.status, 'expired');
});
