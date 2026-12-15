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
