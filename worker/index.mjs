// ============================================================
//  Loopie alerts worker — רץ ב-Cloudflare כל דקה, גם כשהטלפונים כבויים.
//
//  1. קורא מ-Nightscout: סוכר, מגמה, IOB, הזנות פחמימות והערות החוב של Loopie
//  2. מריץ את אותה לוגיקה בדיוק כמו האפליקציה (debtStep מ-carb-debt.js)
//  3. אם צריך — שולח התראה ל-ntfy, ורושם ב-Nightscout שנשלחה (כדי לא לחזור עליה לפני 30 דק')
//
//  הגדרות (Secrets ב-Cloudflare, נקבעים אוטומטית מ-GitHub):
//    NS_URL      כתובת Nightscout, למשל https://example.herokuapp.com
//    NS_SECRET   ה-API Secret של Nightscout
//    NTFY_TOPIC  שם הערוץ ב-ntfy (ארוך ואקראי — מי שיודע אותו יכול לקרוא את ההתראות)
//    APP_URL     (לא חובה) כתובת האפליקציה — לחיצה על ההתראה פותחת אותה
// ============================================================
import debtLib from '../carb-debt.js';

const { debtStep, debtFromTreatments, debtNote, DEBT_NOTIFIED_TAG } = debtLib;

async function sha1Hex(s) {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function runCheck(env, now = Date.now(), fetchFn = fetch) {
  const base = env.NS_URL.replace(/\/$/, '');
  const headers = { 'api-secret': await sha1Hex(env.NS_SECRET), Accept: 'application/json' };
  const get = async path => {
    const r = await fetchFn(base + path, { headers });
    if (!r.ok) throw new Error('Nightscout ' + r.status + ' ' + path);
    return r.json();
  };

  const since = new Date(now - 10 * 3600000).toISOString();
  const treatments = await get('/api/v1/treatments.json?find[created_at][$gte]=' + since + '&count=200');
  const debt = debtFromTreatments(treatments);
  if (!debt || (debt.status !== 'pending' && debt.status !== 'open')) return { action: 'none', debt };

  const [entries, ds] = await Promise.all([
    get('/api/v1/entries/sgv.json?count=3'),
    get('/api/v1/devicestatus.json?count=1').catch(() => []),
  ]);
  const e0 = entries[0], e1 = entries[1];
  const fresh = e0 && now - (e0.date || Date.parse(e0.dateString)) < 15 * 60000;
  const iobRaw = ds[0] && (ds[0].loop?.iob?.iob ?? ds[0].openaps?.iob?.iob);
  const obs = {
    sgv: fresh ? e0.sgv : 0,              // נתון ישן מ-15 דק' — לא מתריעים עליו
    trend: e0?.direction || '',
    delta: e0 && e1 ? e0.sgv - e1.sgv : null,
    iob: iobRaw != null ? +iobRaw : null,
    carbs: treatments
      .map(t => ({ t: Date.parse(t.created_at || t.timestamp), carbs: parseFloat(t.carbs) || 0 }))
      .filter(c => c.carbs > 0 && !isNaN(c.t)),
  };

  const r = debtStep(debt, now, obs);
  if (!r.notify) return { action: 'checked', status: r.debt.status };

  await fetchFn('https://ntfy.sh/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: env.NTFY_TOPIC,
      title: r.notify.title,
      message: r.notify.body,
      priority: 4,
      tags: ['shield'],
      ...(env.APP_URL ? { click: env.APP_URL } : {}),
    }),
  });
  await fetchFn(base + '/api/v1/treatments', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(debtNote(DEBT_NOTIFIED_TAG, { id: debt.id })),
  });
  return { action: 'notified', notify: r.notify };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runCheck(env).catch(e => console.error('loopie check failed:', e.message)));
  },
  // בדיקה ידנית: פתיחת כתובת ה-worker בדפדפן מחזירה את מצב הבדיקה (בלי פרטים רגישים)
  async fetch(request, env) {
    try {
      const r = await runCheck(env);
      return Response.json({ ok: true, action: r.action, status: r.status || r.debt?.status || null });
    } catch (e) {
      return Response.json({ ok: false, error: e.message }, { status: 500 });
    }
  },
};
