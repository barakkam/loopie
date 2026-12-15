// בדיקות לשירות ההתראות בענן (worker/index.mjs) מול Nightscout מדומה.
import test from 'node:test';
import assert from 'node:assert';
import { runCheck } from '../worker/index.mjs';
import debtLib from '../carb-debt.js';

const MIN = 60000, NOW = Date.UTC(2026, 11, 15, 12, 0);
const env = { NS_URL: 'https://ns.test/', NS_SECRET: 'secret', NTFY_TOPIC: 'loopie-test' };

function fakeNS({ treatments, sgv = 150, direction = 'Flat', prevSgv = 148, sgvAgeMin = 2 }) {
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    calls.push({ url, opts });
    const json = d => ({ ok: true, status: 200, json: async () => d });
    if (url.startsWith('https://ntfy.sh')) return json({});
    if (opts.method === 'POST') return json({});
    if (url.includes('/treatments.json')) return json(treatments);
    if (url.includes('/entries/')) return json([
      { sgv, direction, date: NOW - sgvAgeMin * MIN }, { sgv: prevSgv, date: NOW - (sgvAgeMin + 5) * MIN }]);
    if (url.includes('/devicestatus')) return json([{ loop: { iob: { iob: 1.1 } } }]);
    throw new Error('unexpected ' + url);
  };
  return { fetchFn, calls };
}

const note = (tag, obj, minsAgo) => ({ ...debtLib.debtNote(tag, obj), created_at: new Date(NOW - minsAgo * MIN).toISOString() });
const debtNoteT = note(debtLib.DEBT_TAG, { id: 7, food: 'פיתה', carbs: 15, durationH: 3, fatty: false, queryT: NOW - 80 * MIN }, 80);
const meal = { created_at: new Date(NOW - 75 * MIN).toISOString(), carbs: 35 };

test('שעה ורבע אחרי פיתה, סוכר 150 → התראה ל-ntfy ורישום ב-Nightscout', async () => {
  const { fetchFn, calls } = fakeNS({ treatments: [debtNoteT, meal] });
  const r = await runCheck(env, NOW, fetchFn);
  assert.strictEqual(r.action, 'notified');
  const ntfy = calls.find(c => c.url.startsWith('https://ntfy.sh'));
  const body = JSON.parse(ntfy.opts.body);
  assert.strictEqual(body.topic, 'loopie-test');
  assert.match(body.message, /הזינו 15g ללופ/);
  const post = calls.find(c => c.opts.method === 'POST' && c.url.includes('ns.test'));
  assert.match(JSON.parse(post.opts.body).notes, /^LOOPIE_DEBT_NOTIFIED /);
  assert.strictEqual(post.opts.headers['api-secret'], 'e5e9fa1ba31ecd1ae84f75caaa474f3a663f05f4'); // sha1("secret")
});

test('כבר נשלחה התראה לפני 10 דק\' → לא שולח שוב', async () => {
  const sent = note(debtLib.DEBT_NOTIFIED_TAG, { id: 7 }, 10);
  const { fetchFn, calls } = fakeNS({ treatments: [debtNoteT, meal, sent] });
  assert.strictEqual((await runCheck(env, NOW, fetchFn)).action, 'checked');
  assert.ok(!calls.some(c => c.url.startsWith('https://ntfy.sh')));
});

test('חוב שנסגר באפליקציה → לא שולח', async () => {
  const closed = note(debtLib.DEBT_CLOSE_TAG, { id: 7, reason: 'הוזן' }, 5);
  const { fetchFn, calls } = fakeNS({ treatments: [debtNoteT, meal, closed] });
  assert.strictEqual((await runCheck(env, NOW, fetchFn)).action, 'none');
  assert.ok(!calls.some(c => c.url.startsWith('https://ntfy.sh')));
});

test('נתון סוכר ישן (חיישן מנותק) → לא שולח', async () => {
  const { fetchFn } = fakeNS({ treatments: [debtNoteT, meal], sgvAgeMin: 25 });
  assert.strictEqual((await runCheck(env, NOW, fetchFn)).action, 'checked');
});

test('לא אכל (אין הזנת פחמימות) → החוב פג, לא שולח', async () => {
  const { fetchFn } = fakeNS({ treatments: [debtNoteT] });
  const r = await runCheck(env, NOW, fetchFn);
  assert.strictEqual(r.status, 'expired');
});

test('אין חוב בכלל → לא קורא סוכר ולא שולח', async () => {
  const { fetchFn, calls } = fakeNS({ treatments: [meal] });
  assert.strictEqual((await runCheck(env, NOW, fetchFn)).action, 'none');
  assert.strictEqual(calls.length, 1);
});
