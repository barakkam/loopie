// ============================================================
//  carb-debt.js  —  תזכורת "חוב פחמימות"
//
//  כשהחישוב המהיר ממליץ להזין רק חלק מהפחמימות (70% / 50%), היתרה היא "חוב".
//  זרימה:
//   1. pending — שאלתם על מאכל. מחכים לראות בלופ (Nightscout) הזנת פחמימות
//      עד 45 דק' אחרי השאלה. לא הוזן? כנראה לא אכל — החוב נמחק.
//   2. open    — הארוחה זוהתה. משעה אחריה ועד סוף זמן הספיגה + שעה:
//      אם הסוכר מעל 140 ולא יורד — תזכורת להזין את החוב ללופ. חוזרת כל 30 דק'.
//      (ההורים ביקשו לא לחכות יותר מדי מההזרקה — לכן שעה ו-140, לא שעתיים ו-150)
//   3. closed  — זוהתה בלופ הזנה נוספת בגודל החוב, או שלחצתם "הזנתי" / "לא צריך".
//      expired — עבר הזמן בלי צורך להשלים.
//
//  ⚠️ התראות מהאפליקציה עצמה עובדות רק כשהיא פתוחה. לכן החוב נשמר גם ב-Nightscout
//  (הערות LOOPIE_DEBT), ושירות בענן (worker/index.mjs) בודק כל דקה ושולח ל-ntfy.
//  כשהשירות פעיל (סימון "התראות ntfy" במסך ההתחברות) — האפליקציה לא שולחת התראה כפולה.
//  הפונקציה הטהורה debtStep נבדקת ב-tests/carb-debt.test.js
// ============================================================

var DEBT_KEY = 'active_debt';
var DEBT = {
    MATCH_BEFORE_MIN: 20,   // הזנת הארוחה בלופ: עד 20 דק' לפני השאלה...
    MATCH_AFTER_MIN:  45,   // ...ועד 45 דק' אחריה
    START_MIN:        60,   // תחילת חלון התזכורת אחרי הארוחה
    START_FATTY_MIN:  60,   // למאכל שומני
    MIN_WINDOW_H:     3.5,  // חלון מינימלי מהארוחה
    BG_THRESHOLD:     140,  // סף התזכורת — לשינוי, רק כאן
    RENOTIFY_MIN:     30,
    PAID_RATIO:       0.6   // הזנה של לפחות 60% מהחוב = שולם
};
function DEBT_START_TXT() { return DEBT.START_MIN === 60 ? 'שעה' : DEBT.START_MIN + " דק'"; }
var _DOWN_TRENDS = ['SingleDown', 'DoubleDown', 'FortyFiveDown', 'TripleDown'];

// ─── טהור ──────────────────────────────────────────────────
// obs: { sgv, trend, delta, iob, carbs: [{t, carbs}] }
// מחזיר { debt, notify: null | { title, body } }
function debtStep(debt, now, obs) {
    if (!debt || (debt.status !== 'pending' && debt.status !== 'open')) return { debt: debt, notify: null };
    var d = Object.assign({}, debt), MIN = 60000;
    var carbs = (obs && obs.carbs) || [];

    if (d.status === 'pending') {
        var meal = carbs.filter(function (c) {
            return c.t >= d.queryT - DEBT.MATCH_BEFORE_MIN * MIN && c.t <= d.queryT + DEBT.MATCH_AFTER_MIN * MIN;
        }).sort(function (a, b) { return a.t - b.t; })[0];
        if (meal) { d.status = 'open'; d.mealT = meal.t; }
        else if (now > d.queryT + DEBT.MATCH_AFTER_MIN * MIN) {
            d.status = 'expired'; d.reason = 'לא זוהתה הזנת פחמימות בלופ — כנראה לא אכל';
            return { debt: d, notify: null };
        } else return { debt: d, notify: null };
    }

    // open
    var paid = carbs.filter(function (c) {
        return c.t > d.mealT + 30 * MIN && c.t <= now && c.carbs >= d.carbs * DEBT.PAID_RATIO;
    })[0];
    if (paid) { d.status = 'closed'; d.reason = 'זוהתה הזנה של ' + paid.carbs + 'g בלופ'; return { debt: d, notify: null }; }

    var start = d.mealT + (d.fatty ? DEBT.START_FATTY_MIN : DEBT.START_MIN) * MIN;
    var end   = d.mealT + Math.max(DEBT.MIN_WINDOW_H, (d.durationH || 3) + 1) * 3600000;
    if (now > end) { d.status = 'expired'; d.reason = 'הסוכר לא דרש השלמה'; return { debt: d, notify: null }; }
    if (now < start || !obs || !(obs.sgv > 0)) return { debt: d, notify: null };

    var falling = _DOWN_TRENDS.indexOf(obs.trend) !== -1 || (obs.delta != null && obs.delta < -2);
    if (obs.sgv <= DEBT.BG_THRESHOLD || falling) return { debt: d, notify: null };
    if (d.lastNotified && now - d.lastNotified < DEBT.RENOTIFY_MIN * MIN) return { debt: d, notify: null };

    d.lastNotified = now;
    var iobTxt = obs.iob != null ? ' | IOB ' + (+obs.iob).toFixed(1) + 'U' : '';
    return { debt: d, notify: {
        title: '🛡️ חוב פחמימות — ' + d.food,
        body: 'סוכר ' + obs.sgv + iobTxt + '. הזינו ' + d.carbs + 'g ללופ ואשרו את מה שהלופ מציע.'
    } };
}

// ─── שמירה ב-Nightscout (משותף לאפליקציה ולשירות בענן) ──────
var DEBT_TAG = 'LOOPIE_DEBT', DEBT_CLOSE_TAG = 'LOOPIE_DEBT_CLOSE', DEBT_NOTIFIED_TAG = 'LOOPIE_DEBT_NOTIFIED';

function debtNote(tag, obj) {
    return { eventType: 'Note', enteredBy: 'Loopie', created_at: new Date().toISOString(),
             notes: tag + ' ' + JSON.stringify(obj) };
}

// טהור: משחזר את החוב האחרון מתוך רשומות Nightscout
function debtFromTreatments(treatments) {
    var parse = function (t, tag) {
        var n = (t && t.notes) || '';
        if (n.indexOf(tag + ' ') !== 0) return null;
        try { return JSON.parse(n.slice(tag.length + 1)); } catch (e) { return null; }
    };
    var tTime = function (t) { return new Date(t.created_at || t.timestamp).getTime(); };
    var latest = null;
    (treatments || []).forEach(function (t) {
        var d = parse(t, DEBT_TAG);
        if (d && d.id && (!latest || d.queryT > latest.queryT)) latest = d;
    });
    if (!latest) return null;
    var debt = Object.assign({ status: 'pending', mealT: null, lastNotified: null }, latest);
    (treatments || []).forEach(function (t) {
        var c = parse(t, DEBT_CLOSE_TAG);
        if (c && c.id === debt.id) { debt.status = 'closed'; debt.reason = c.reason || 'נסגר'; }
        var n = parse(t, DEBT_NOTIFIED_TAG);
        if (n && n.id === debt.id) debt.lastNotified = Math.max(debt.lastNotified || 0, tTime(t));
    });
    return debt;
}

async function _sha1Hex(s) {
    var buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

// כתיבה ל-Nightscout מהאפליקציה (לא חוסם — אם נכשל, התזכורת המקומית עדיין עובדת)
async function _nsPostNote(tag, obj) {
    try {
        if (typeof nsUrl !== 'function' || !nsUrl()) return false;
        var res = await fetch(nsUrl() + '/api/v1/treatments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'api-secret': await _sha1Hex(nsSecret()) },
            body: JSON.stringify(debtNote(tag, obj))
        });
        return res.ok;
    } catch (e) { console.warn('[Loopie] NS note failed', e); return false; }
}

function serverAlertsOn() { try { return localStorage.getItem('loopie_server_alerts') === '1'; } catch (e) { return false; } }

// ─── אחסון ─────────────────────────────────────────────────
function getDebt() { try { return JSON.parse(localStorage.getItem(DEBT_KEY) || 'null'); } catch (e) { return null; } }
function _saveDebt(d) { try { localStorage.setItem(DEBT_KEY, JSON.stringify(d)); } catch (e) {} renderDebtBanner(); }

// נקרא מהחישוב המהיר
function openDebt(food, carbs, durationH, fatty) {
    if (!(carbs > 0)) return;
    var d = { id: Date.now(), food: food, carbs: carbs, durationH: durationH || 3, fatty: !!fatty,
              queryT: Date.now(), mealT: null, status: 'pending', lastNotified: null };
    _saveDebt(d);
    _nsPostNote(DEBT_TAG, { id: d.id, food: d.food, carbs: d.carbs, durationH: d.durationH, fatty: d.fatty, queryT: d.queryT });
}

function closeDebt(reason) {
    var d = getDebt(); if (!d) return;
    d.status = 'closed'; d.reason = reason || 'נסגר ידנית';
    _saveDebt(d);
    _nsPostNote(DEBT_CLOSE_TAG, { id: d.id, reason: d.reason });
    try { closePopup(); } catch (e) {}
}

// ─── בדיקה תקופתית (מ-fetchData, כל דקה) ───────────────────
function runDebtCheck() {
    var d = getDebt();
    if (!d || (d.status !== 'pending' && d.status !== 'open')) { renderDebtBanner(); return; }
    var tr = (typeof fullHistory !== 'undefined' && fullHistory.treatments) || [];
    var obs = {
        sgv: (typeof nsData !== 'undefined' && nsData.currentSgv) || 0,
        trend: (typeof nsData !== 'undefined' && nsData.trend) || '',
        delta: typeof nsData !== 'undefined' ? parseFloat(nsData.delta) : null,
        iob: typeof nsData !== 'undefined' ? parseFloat(nsData.iob) : null,
        carbs: tr.map(function (t) { return { t: new Date(t.created_at || t.timestamp).getTime(), carbs: parseFloat(t.carbs) || 0 }; })
                 .filter(function (c) { return c.carbs > 0 && !isNaN(c.t); })
    };
    if (isNaN(obs.delta)) obs.delta = null;
    if (isNaN(obs.iob)) obs.iob = null;
    var r = debtStep(d, Date.now(), obs);
    _saveDebt(r.debt);
    if (r.notify) {
        // כשהשירות בענן פעיל — הוא שולח ל-ntfy; כאן רק חלון בתוך האפליקציה
        if (!serverAlertsOn() && typeof sendNotification === 'function')
            sendNotification(r.notify.title, r.notify.body, { tag: 'loopie-debt', requireInteraction: true });
        try {
            showPopup(r.notify.title,
                "<div style='font-size:14px;text-align:right;direction:rtl;line-height:1.8'>" + r.notify.body + '<br><br>' +
                "<button class='btn' onclick=\"closeDebt('הוזן ללופ')\">✅ הזנתי ללופ</button>" +
                "<button class='btn btn-ghost' style='margin-top:6px' onclick=\"closeDebt('לא צריך')\">לא צריך — סגור חוב</button></div>");
        } catch (e) {}
    }
}

// ─── פס במסך הבית ──────────────────────────────────────────
function renderDebtBanner() {
    var el = typeof document !== 'undefined' && document.getElementById('debt-banner');
    if (!el) return;
    var d = getDebt();
    if (!d || (d.status !== 'pending' && d.status !== 'open')) { el.innerHTML = ''; return; }
    var hhmm = function (t) { return new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false }); };
    var txt = d.status === 'pending'
        ? '🛡️ חוב ' + d.carbs + 'g מ' + d.food + ' — ממתין לזהות את הארוחה בלופ'
        : '🛡️ חוב ' + d.carbs + 'g מ' + d.food + ' — תזכורת מ-' +
          hhmm(d.mealT + (d.fatty ? DEBT.START_FATTY_MIN : DEBT.START_MIN) * 60000) + ' אם הסוכר מעל ' + DEBT.BG_THRESHOLD;
    el.innerHTML = "<div style='margin:8px 0;padding:8px 10px;border-radius:8px;background:rgba(139,92,246,0.10);border:1px solid rgba(139,92,246,0.4);font-size:12px;line-height:1.6;text-align:right;direction:rtl'>" +
        txt + "<br><small style='color:#aaa'>" + (serverAlertsOn() ? "התזכורת תגיע ב-ntfy." : "התזכורת מגיעה רק כשהאפליקציה פתוחה.") + "</small> " +
        "<a href='#' onclick=\"closeDebt('בוטל ידנית');return false\" style='color:#93c5fd;font-size:11px'>בטל חוב</a></div>";
}

// לשירות בענן (worker) ולבדיקות — בדפדפן אין module ולכן זה לא רץ
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { debtStep: debtStep, DEBT: DEBT, debtFromTreatments: debtFromTreatments, debtNote: debtNote,
                       DEBT_TAG: DEBT_TAG, DEBT_CLOSE_TAG: DEBT_CLOSE_TAG, DEBT_NOTIFIED_TAG: DEBT_NOTIFIED_TAG };
}
