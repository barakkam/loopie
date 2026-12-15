// בדיקות לזיכרון הארוחות. הרצה: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'meal-memory.js'), 'utf8');
const store = {};
global.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
const mm = new Function(src + '; return { mmClassifyMeal, mmRecommend, mmIsFoodMeal, MM, setFoodOverride, getFoodOverride };')();

const H = 3600000, MIN = 60000, T0 = Date.UTC(2026, 11, 1, 10, 0);

// עקומת סוכר כל 5 דק' ל-4.5 שעות, מתחילה 20 דק' לפני הארוחה
function curve(fn) {
  const out = [];
  for (let m = -20; m <= 270; m += 5) out.push({ t: T0 + m * MIN, sgv: Math.round(fn(m)) });
  return out;
}
const meal = { t: T0, carbs: 35 };
const classify = (bg, later = []) => mm.mmClassifyMeal(meal, later, bg);

test('ארוחה תקינה: עולה ויורד חזרה לטווח', () => {
  const r = classify(curve(m => m < 0 ? 110 : 110 + 60 * Math.sin(Math.min(m, 180) / 180 * Math.PI)));
  assert.strictEqual(r.status, 'ok');
});

test('גבוה: 3 שעות אחרי מעל 180 ועלה לפחות 30', () => {
  const r = classify(curve(m => m < 0 ? 120 : Math.min(120 + m, 230)));
  assert.strictEqual(r.status, 'high');
});

test('לא "גבוה" אם התחיל גבוה ולא עלה (הארוחה כוסתה)', () => {
  const r = classify(curve(() => 200));
  assert.notStrictEqual(r.status, 'high');
});

test('נמוך: ירד מתחת 70', () => {
  const r = classify(curve(m => m < 0 ? 120 : Math.max(120 - m / 2, 60)));
  assert.strictEqual(r.status, 'low');
});

test('נמוך: נדרשו פחמימות הצלה גם אם לא ירד מתחת 70', () => {
  const bg = curve(m => m < 0 ? 120 : (m < 120 ? 120 - m * 0.3 : 85));
  const r = classify(bg, [{ t: T0 + 120 * MIN, carbs: 8 }]);
  assert.strictEqual(r.status, 'low');
});

test('השלמת חוב (30%) נספרת כחלק מהארוחה', () => {
  const r = classify(curve(() => 130), [{ t: T0 + 90 * MIN, carbs: 15 }]);
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.total, 50);
});

test('ארוחה נוספת גדולה בתוך 3 שעות — לא משווים', () => {
  const r = classify(curve(() => 130), [{ t: T0 + 90 * MIN, carbs: 60 }]);
  assert.strictEqual(r.status, 'skip');
});

test('חסר חיישן — לא משווים', () => {
  const r = classify(curve(() => 130).slice(0, 8));
  assert.strictEqual(r.status, 'skip');
});

test('סוכר התחלתי נמוך — לא משווים', () => {
  const r = classify(curve(() => 65));
  assert.strictEqual(r.status, 'skip');
});

const M = s => ({ status: s, total: 50, t: 0, reason: '' });

test('המלצה: עבד בפעם הקודמת → אותו דבר', () => {
  const r = mm.mmRecommend([M('ok'), M('high')], 50);
  assert.strictEqual(r.action, 'same');
  assert.strictEqual(r.suggested, 50);
});

test('המלצה: פיתה עלתה פעמיים → 55 במקום 50', () => {
  const r = mm.mmRecommend([M('high'), M('high'), M('ok')], 50);
  assert.strictEqual(r.action, 'more');
  assert.strictEqual(r.suggested, 55);
});

test('המלצה: גבוה בודד לא מספיק להגדלה', () => {
  assert.notStrictEqual(mm.mmRecommend([M('high'), M('ok')], 50).action, 'more');
  assert.notStrictEqual(mm.mmRecommend([M('high')], 50).action, 'more');
});

test('המלצה: נמוך אחרון → פחות, ולעולם לא יותר', () => {
  const r = mm.mmRecommend([M('low'), M('high'), M('high')], 50);
  assert.strictEqual(r.action, 'less');
  assert.strictEqual(r.suggested, 45);
});

test('המלצה: נמוך בכמויות קטנות — צעד של 1g', () => {
  assert.strictEqual(mm.mmRecommend([M('low')], 8).suggested, 7);
});

test('המלצה: רק ארוחות לא תקפות → אין המלצה', () => {
  assert.strictEqual(mm.mmRecommend([M('skip'), M('skip')], 50).action, 'none');
});

test('זיהוי ארוחה לפי foodType של Loop', () => {
  assert.ok(mm.mmIsFoodMeal({ foodType: 'פיתה', created_at: T0 }, 'פיתה', []));
  assert.ok(!mm.mmIsFoodMeal({ foodType: 'פסטה', created_at: T0 }, 'פיתה', []));
});

test('זיהוי ארוחה לפי שאלה ל-Loopie לפני ההזנה', () => {
  const q = [{ food: 'פיתה', t: T0 - 10 * MIN }];
  assert.ok(mm.mmIsFoodMeal({ created_at: new Date(T0).toISOString() }, 'פיתה', q));
  assert.ok(!mm.mmIsFoodMeal({ created_at: new Date(T0 + 3 * H).toISOString() }, 'פיתה', q));
});

test('אחרי שמירת ערך אישי — ארוחות ישנות לא נספרות שוב (אין הצטברות)', () => {
  const meals = [{ ...M('high'), t: 100 }, { ...M('high'), t: 50 }];
  assert.strictEqual(mm.mmRecommend(meals, 55, 200).action, 'new-value');
  const newer = [{ ...M('ok'), t: 300 }, ...meals];
  assert.strictEqual(mm.mmRecommend(newer, 55, 200).action, 'same');
});

test('ערך אישי מוגבל ל-30% מהטבלה', () => {
  mm.setFoodOverride('פיתה', 90, 50);
  assert.strictEqual(mm.getFoodOverride('פיתה').carbs, 65);
  mm.setFoodOverride('פיתה', 10, 50);
  assert.strictEqual(mm.getFoodOverride('פיתה').carbs, 35);
  mm.setFoodOverride('פיתה', null);
  assert.strictEqual(mm.getFoodOverride('פיתה'), null);
});
