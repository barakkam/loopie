// בדיקות לביטול חוג. הרצה: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const store = {};
global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
const src = fs.readFileSync(path.join(__dirname, '..', 'activity-skip.js'), 'utf8');
const m = new Function(src + '; return { parseActivitySkip, isActivitySkipped, setActivitySkipped };')();

// יום שלישי 15.12.2026 (getDay()=2)
const TUE = new Date(2026, 11, 15, 14, 0);
const football = { id: 1, name: 'כדורגל', day: 2, from: '17:00', to: '18:30', intensity: 'high' };
const swim     = { id: 2, name: 'שחייה',  day: 2, from: '19:00', to: '20:00', intensity: 'medium' };
const karate   = { id: 3, name: 'קראטה',  day: 3, from: '16:00', to: '17:00', intensity: 'medium' };
const ONE  = [football, karate];
const TWO  = [football, swim, karate];
const p = (t, acts = ONE) => m.parseActivitySkip(t, acts, TUE);

test('"היום אין חוג" עם חוג אחד היום → מבטל אותו', () => {
  const r = p('היום אין חוג');
  assert.strictEqual(r.action, 'skip');
  assert.deepStrictEqual(r.matches.map(a => a.id), [1]);
});

test('ניסוחים שונים לביטול', () => {
  for (const t of ['לא הולך לכדורגל', 'הכדורגל בוטל', 'דניאל לא הולך לחוג', 'אין אימון היום', 'החוג מבוטל', 'נשאר בבית היום, בלי חוג'])
    assert.strictEqual(p(t)?.action, 'skip', t);
});

test('שני חוגים היום: שם החוג קובע', () => {
  assert.deepStrictEqual(p('לא הולך לשחייה', TWO).matches.map(a => a.id), [2]);
});

test('שני חוגים היום בלי שם → צריך לבחור', () => {
  const r = p('היום אין חוג', TWO);
  assert.strictEqual(r.action, 'skip');
  assert.strictEqual(r.matches.length, 0);
  assert.strictEqual(r.candidates.length, 2);
});

test('"אין חוגים היום" → כל החוגים של היום', () => {
  assert.strictEqual(p('אין חוגים היום', TWO).matches.length, 2);
});

test('"מחר אין קראטה" → מחר (רביעי)', () => {
  const r = p('מחר אין קראטה');
  assert.strictEqual(r.dayOffset, 1);
  assert.deepStrictEqual(r.matches.map(a => a.id), [3]);
});

test('החזרה: "בכל זאת הולך לכדורגל"', () => {
  assert.strictEqual(p('בכל זאת הולך לכדורגל').action, 'unskip');
  assert.strictEqual(p('יש חוג היום').action, 'unskip');
});

test('לא פקודה: שאלות ומשפטים אחרים', () => {
  assert.strictEqual(p('פיתה'), null);
  assert.strictEqual(p('יש חוג היום?'), null);
  assert.strictEqual(p('האם יש חוג היום'), null);
  assert.strictEqual(p('כמה להזריק לפני חוג'), null);
  assert.strictEqual(p('הוסף חוג כדורסל יום רביעי 17:00-18:00'), null);
});

test('שמירה: מבוטל רק ביום שבוטל', () => {
  const tue = new Date(2026, 11, 15, 12), nextTue = new Date(2026, 11, 22, 12);
  m.setActivitySkipped(football, true, tue);
  assert.ok(m.isActivitySkipped(football, tue));
  assert.ok(!m.isActivitySkipped(football, nextTue), 'השבוע הבא לא מושפע');
  assert.ok(!m.isActivitySkipped(swim, tue));
  m.setActivitySkipped(football, false, tue);
  assert.ok(!m.isActivitySkipped(football, tue));
});

// ─── הפחתה בגלל חוג ───
const red = new Function(src + '; return getActivityReduction;')();
function withActs(acts, fn) {
  Object.assign(global, {
    ACTIVITIES: acts,
    SPORT_PLANS: { low: { postDurationH: 2, noBolusRule: false }, medium: { postDurationH: 3, noBolusRule: true }, high: { postDurationH: 4, noBolusRule: true } },
    INTENSITY_REDUCTION: { low: 0, medium: 25, high: 40 },
    POST_ACTIVITY_REDUCTION: { low: 10, medium: 20, high: 30 },
    PRE_ACTIVITY_REDUCTION: { low: 0, medium: 25, high: 40 },
    PRE_ACTIVITY_WINDOW_MIN: 90,
  });
  try { return fn(); } finally { delete global.ACTIVITIES; }
}
const at = (h, mi) => new Date(2026, 11, 15, h, mi);

test('הפחתה: לפני / בזמן / אחרי / רחוק', () => withActs([football], () => {
  assert.deepStrictEqual([red(at(16, 0)).phase, red(at(16, 0)).pct], ['before', 40]);
  assert.strictEqual(red(at(15, 0)).phase, null, '2 שעות לפני — מחוץ לחלון');
  assert.deepStrictEqual([red(at(17, 30)).phase, red(at(17, 30)).pct, red(at(17, 30)).noBolus], ['during', 40, true]);
  assert.deepStrictEqual([red(at(20, 0)).phase, red(at(20, 0)).pct], ['after', 30]);
  assert.strictEqual(red(at(23, 0)).phase, null, 'יותר מ-4 שעות אחרי');
}));

test('הפחתה: חוג שבוטל היום לא נספר', () => withActs([football], () => {
  m.setActivitySkipped(football, true, at(12, 0));
  assert.strictEqual(red(at(16, 30)).factor, 1);
  m.setActivitySkipped(football, false, at(12, 0));
  assert.strictEqual(red(at(16, 30)).pct, 40);
}));

test('הפחתה: חוג ביום אחר לא נספר', () => withActs([karate], () => {
  assert.strictEqual(red(at(16, 30)).factor, 1);
}));
