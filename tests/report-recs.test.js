// בדיקות להמלצות בדוח. הרצה: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const rr = require('../report-recs.js');
const mmSrc = fs.readFileSync(path.join(__dirname, '..', 'meal-memory.js'), 'utf8');
const { mmClassifyMeal } = new Function(mmSrc + '; return { mmClassifyMeal };')();

const H = 3600000, MIN = 60000;
const DAY0 = new Date(2026, 11, 1, 0, 0).getTime();
const basal = [{ time: '00:00', value: 0.6 }, { time: '06:00', value: 0.7 }, { time: '20:00', value: 0.65 }];
const cr = [{ time: '00:00', value: 15 }, { time: '07:00', value: 12 }, { time: '12:00', value: 14 }];
const isf = [{ time: '00:00', value: 120 }, { time: '22:00', value: 140 }];

// 14 ימים של חיישן כל 5 דק', עם פונקציה לסוכר לפי (יום, שעה)
function cgm(days, fn) {
  const out = [];
  for (let t = DAY0; t < DAY0 + days * 24 * H; t += 5 * MIN) {
    const d = new Date(t); out.push({ t, sgv: Math.round(fn(Math.floor((t - DAY0) / (24 * H)), d.getHours() + d.getMinutes() / 60)) });
  }
  return out;
}

test('דוח קצר מדי או בלי חיישן — אין המלצות', () => {
  assert.strictEqual(rr.rrDataCheck(cgm(7, () => 120), 3).ok, false);
  assert.strictEqual(rr.rrDataCheck(cgm(3, () => 120), 14).ok, false); // רק 3 ימים של נתונים מ-14
  assert.strictEqual(rr.rrDataCheck(cgm(14, () => 120), 14).ok, true);
});

test('סוכר תקין — אין אף המלצה', () => {
  const bg = cgm(14, () => 130);
  assert.deepStrictEqual(rr.rrBasal(bg, [], basal), []);
  const html = rr.rrRenderHtml([], { ok: true, summary: '' });
  assert.match(html, /אין שינוי מומלץ/);
});

test('בזאלי: לילה גבוה בצום → להעלות רק את 00:00–06:00', () => {
  const bg = cgm(14, (d, h) => h < 6 ? 210 : 130);
  const r = rr.rrBasal(bg, [], basal);
  assert.strictEqual(r.length, 1);
  assert.deepStrictEqual([r[0].label, r[0].dir, r[0].from, r[0].to], ['00:00–06:00', 'up', 0.6, 0.65]);
});

test('בזאלי: גבוה רק אחרי ארוחות — לא נוגעים בבזאלי', () => {
  const meals = []; for (let d = 0; d < 14; d++) meals.push(DAY0 + d * 24 * H + 18 * H);
  const bg = cgm(14, (d, h) => (h >= 18 && h < 21) ? 240 : 130);
  assert.deepStrictEqual(rr.rrBasal(bg, meals, basal), []);
});

test('בזאלי: נמוכים בצום → להוריד', () => {
  const bg = cgm(14, (d, h) => (h >= 2 && h < 4) ? 65 : 120);
  const r = rr.rrBasal(bg, [], basal);
  assert.deepStrictEqual([r[0].label, r[0].dir, r[0].to], ['00:00–06:00', 'down', 0.55]);
});

// ארוחות בוקר: סוכר עולה ל-230 ונשאר
function mealsAt(hour, n, peak) {
  const meals = [], bgFn = [];
  for (let d = 0; d < n; d++) meals.push({ t: DAY0 + d * 24 * H + hour * H, carbs: 40 });
  const bg = cgm(n, (d, h) => (h >= hour && h < hour + 4) ? Math.min(120 + (h - hour) * 60, peak) : 120);
  return meals.map(m => mmClassifyMeal(m, [], bg.filter(e => e.t >= m.t - 20 * MIN && e.t <= m.t + 4.2 * H)));
}

test('CR: ארוחות בוקר עולות → להוריד CR רק ב-07:00–12:00, עם השעות', () => {
  const r = rr.rrCR(mealsAt(8, 6, 230), cr);
  assert.strictEqual(r.length, 1);
  assert.deepStrictEqual([r[0].label, r[0].dir, r[0].from, r[0].to], ['07:00–12:00', 'down', 12, 11]);
  assert.match(r[0].why, /6 ארוחות: 6 עלו/);
});

test('CR: מעט מדי ארוחות → אין המלצה', () => {
  assert.deepStrictEqual(rr.rrCR(mealsAt(8, 3, 230), cr), []);
});

test('CR: ארוחות תקינות → אין המלצה', () => {
  assert.deepStrictEqual(rr.rrCR(mealsAt(8, 6, 150), cr), []);
});

function corrections(n, hour, dropPerU, units = 1) {
  const tr = [], bg = [];
  for (let d = 0; d < n; d++) {
    const t = DAY0 + d * 24 * H + hour * H;
    tr.push({ t, insulin: units, carbs: 0 });
    for (let m = -15; m <= 200; m += 5) bg.push({ t: t + m * MIN, sgv: Math.round(m <= 0 ? 250 : 250 - dropPerU * units * Math.min(m, 180) / 180) });
  }
  return { tr, bg };
}

test('ISF: תיקונים בלילה מורידים רק 50% מהצפוי → ISF חזק יותר ב-22:00–00:00', () => {
  const { tr, bg } = corrections(4, 23, 70); // צפוי 140, בפועל 70
  const c = rr.rrCorrections(bg, tr, isf);
  assert.strictEqual(c.length, 4);
  const r = rr.rrISF(c, isf);
  assert.deepStrictEqual([r[0].label, r[0].dir, r[0].from, r[0].to], ['22:00–00:00', 'down', 140, 125]);
});

test('ISF: בולוס אוטומטי של הלופ או עם פחמימות לא נספר כתיקון', () => {
  const { tr, bg } = corrections(4, 10, 60);
  tr[0].automatic = true; tr[1].carbs = 20;
  assert.strictEqual(rr.rrCorrections(bg, tr, isf).length, 2);
});

test('ISF: תיקונים מדויקים → אין המלצה', () => {
  const { tr, bg } = corrections(4, 10, 120);
  assert.deepStrictEqual(rr.rrISF(rr.rrCorrections(bg, tr, isf), isf), []);
});

// ─── שינויים בהגדרות ───
const prof = (date, crEvening, basalNight) => ({
  startDate: new Date(date).toISOString(), defaultProfile: 'Default',
  store: { Default: {
    basal: [{ time: '00:00', value: basalNight }, { time: '06:00', value: 0.7 }, { time: '20:00', value: 0.65 }],
    carbratio: [{ time: '00:00', value: 15 }, { time: '07:00', value: 12 }, { time: '17:00', value: crEvening }],
    sens: [{ time: '00:00', value: 120 }] } } });

const CHANGE_T = DAY0 + 10 * 24 * H; // שינוי ביום ה-10

test('זיהוי שינויים: CR ערב 11→10 ובזאלי לילה 0.6→0.65, עם השעות', () => {
  const ch = rr.rrProfileChanges([prof(DAY0, 11, 0.6), prof(CHANGE_T, 10, 0.65)]);
  const cr = ch.find(c => c.kind === 'cr'), b = ch.find(c => c.kind === 'basal');
  assert.deepStrictEqual([cr.label, cr.old, cr.new, cr.t], ['17:00–00:00', 11, 10, CHANGE_T]);
  assert.deepStrictEqual([b.label, b.old, b.new], ['00:00–06:00', 0.6, 0.65]);
  assert.strictEqual(ch.length, 2, 'ISF לא השתנה');
});

test('אין שינוי בין גרסאות זהות', () => {
  assert.deepStrictEqual(rr.rrProfileChanges([prof(DAY0, 11, 0.6), prof(CHANGE_T, 11, 0.6)]), []);
});

test('בזאלי: נתונים מלפני השינוי לא נספרים → "מחכים" במקום המלצה', () => {
  const changes = rr.rrProfileChanges([prof(DAY0, 11, 0.6), prof(CHANGE_T, 11, 0.65)]);
  const night = [{ time: '00:00', value: 0.65 }, { time: '06:00', value: 0.7 }];
  // 14 ימים, לילות גבוהים רק לפני השינוי
  const bg = cgm(14, (d, h) => h < 6 ? (d < 10 ? 220 : 130) : 130);
  const r = rr.rrBasal(bg, [], night, null, null, changes);
  assert.strictEqual(r.length, 0, 'אחרי השינוי הלילות תקינים — אין המלצה ואין המתנה (יש 4 ימים)');
  // רק 2 ימים אחרי השינוי → מחכים
  const changes2 = rr.rrProfileChanges([prof(DAY0, 11, 0.6), prof(DAY0 + 12 * 24 * H, 11, 0.65)]);
  const r2 = rr.rrBasal(bg, [], night, null, null, changes2);
  assert.strictEqual(r2.length, 1);
  assert.ok(r2[0].waiting);
  assert.match(r2[0].why, /0\.6 → 0\.65/);
});

test('CR ערב שונה לפני כמה ימים → ארוחות ערב ישנות לא נספרות', () => {
  const sched = [{ time: '00:00', value: 15 }, { time: '07:00', value: 12 }, { time: '17:00', value: 10 }];
  const meals = mealsAt(19, 14, 230); // כל ארוחות הערב עלו — אבל רובן לפני השינוי
  // שינוי ביום 11 → 3 ארוחות ערב מאז → מחכים
  const late = rr.rrProfileChanges([prof(DAY0, 11, 0.6), prof(DAY0 + 11 * 24 * H, 10, 0.6)]);
  const r = rr.rrCR(meals, sched, late);
  assert.strictEqual(r.length, 1);
  assert.ok(r[0].waiting);
  assert.match(r[0].why, /11 → 10/);
  // שינוי ביום 10 → 4 ארוחות מאז, כולן גבוהות → המלצה שמבוססת רק עליהן
  const changes = rr.rrProfileChanges([prof(DAY0, 11, 0.6), prof(CHANGE_T, 10, 0.6)]);
  const r1 = rr.rrCR(meals, sched, changes);
  assert.ok(!r1[0].waiting);
  assert.match(r1[0].why, /^4 ארוחות \(מאז השינוי/);
  // ארוחות בוקר לא הושפעו מהשינוי — עדיין ממליצים לפי כל התקופה
  const r2 = rr.rrCR(mealsAt(8, 6, 230), sched, changes);
  assert.strictEqual(r2[0].label, '07:00–17:00');
  assert.ok(!r2[0].waiting);
});

test('תצוגה: רשימת שינויים ו"מחכים לנתונים"', () => {
  const changes = rr.rrProfileChanges([prof(DAY0, 11, 0.6), prof(CHANGE_T, 10, 0.6)]);
  assert.match(rr.rrRenderChanges(changes, DAY0), /שינויים בהגדרות/);
  const html = rr.rrRenderHtml([{ kind: 'cr', waiting: true, label: '17:00–00:00', why: 'שונה' }], { ok: true, summary: '' });
  assert.match(html, /אין שינוי מומלץ/);
  assert.match(html, /מחכים לנתונים אחרי שינוי/);
});

test('גיבוי מקומי: נשמרת גרסה רק כשמשהו השתנה', () => {
  const store = {}; global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const p1 = prof(DAY0, 11, 0.6).store.Default, p2 = prof(CHANGE_T, 10, 0.6).store.Default;
  assert.ok(rr.rrRecordSnapshot(p1, DAY0));
  assert.ok(!rr.rrRecordSnapshot(p1, DAY0 + H));
  assert.ok(rr.rrRecordSnapshot(p2, CHANGE_T));
  const ch = rr.rrProfileChanges(rr.rrSnapshots());
  assert.deepStrictEqual([ch[0].kind, ch[0].old, ch[0].new], ['cr', 11, 10]);
});
