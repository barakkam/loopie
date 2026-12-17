// ============================================================
//  report-recs.js  —  המלצות לשינוי הגדרות בדוח (בזאלי / CR / ISF)
//
//  עקרונות:
//   • המלצה רק כשיש מספיק נתונים ודפוס ברור. אין דפוס — אין המלצה.
//   • כל המלצה לפי טווח השעות של ההגדרה בפרופיל (כמו בלופ), עם הסבר על מה היא מבוססת.
//   • שינוי קטן בכל פעם: בזאלי ±0.05, CR ו-ISF ±10%.
//
//   בזאלי — רק משעות "צום" (בלי פחמימות ב-4 השעות הקודמות), כדי שארוחות לא יטו.
//   CR    — לפי תוצאות הארוחות (אותו סיווג כמו "זיכרון ארוחות": תקין / גבוה / נמוך).
//   ISF   — לפי בולוסי תיקון ידניים (בלי פחמימות סביבם), ירידה בפועל מול הצפוי.
//
//  הפונקציות טהורות ונבדקות ב-tests/report-recs.test.js
// ============================================================

var RR = {
    MIN_DAYS:            7,     // פחות מזה — לא ממליצים בכלל
    MIN_COVERAGE:        0.6,   // לפחות 60% מקריאות החיישן האפשריות
    FAST_GAP_H:          4,     // "צום" = בלי פחמימות 4 שעות אחורה
    BASAL_MIN_DAYS:      3,     // צום בטווח בלפחות 3 ימים שונים
    BASAL_HIGH:          180,   // ממוצע צום מעל זה → להעלות בזאלי
    BASAL_LOW_AVG:       90,    // ממוצע צום מתחת לזה...
    BASAL_LOW_PCT:       0.04,  // ...או יותר מ-4% מתחת 70 → להוריד
    CR_MIN_MEALS:        4,
    CR_HIGH_SHARE:       0.5,   // לפחות חצי מהארוחות גבוהות (ואף לא אחת נמוכה) → CR נמוך יותר
    CR_LOW_SHARE:        0.25,  // רבע מהארוחות נמוכות → CR גבוה יותר
    ISF_MIN_CORR:        3,
    ISF_WEAK:            0.7,   // ירד פחות מ-70% מהצפוי → ISF נמוך יותר (תיקון חזק יותר)
    ISF_STRONG:          1.3    // ירד יותר מ-130% מהצפוי, או היפו → ISF גבוה יותר
};

// "HH:MM" → דקות מחצות
function _rrMin(time) {
    var p = String(time || '0:0').split(':');
    return (+p[0] || 0) * 60 + (+p[1] || 0);
}
function _rrHHMM(min) {
    min = ((min % 1440) + 1440) % 1440;
    var h = Math.floor(min / 60), m = min % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

// לוח זמנים של הפרופיל → טווחים [{from, to, value, label}] (דקות מחצות)
function rrSegments(schedule) {
    if (!schedule || !schedule.length) return [];
    var s = schedule.slice().sort(function (a, b) { return _rrMin(a.time) - _rrMin(b.time); });
    return s.map(function (x, i) {
        var from = _rrMin(x.time), to = i + 1 < s.length ? _rrMin(s[i + 1].time) : 1440;
        return { from: from, to: to, value: parseFloat(x.value), label: _rrHHMM(from) + '–' + _rrHHMM(to) };
    });
}
function rrSegmentAt(segs, t) {
    var d = new Date(t), m = d.getHours() * 60 + d.getMinutes();
    for (var i = 0; i < segs.length; i++) if (m >= segs[i].from && m < segs[i].to) return i;
    return -1;
}
function _rrDay(t) { var d = new Date(t); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }

// האם יש מספיק נתונים לתת המלצות בכלל
function rrDataCheck(bg, days) {
    var expected = days * 288; // קריאה כל 5 דק'
    var coverage = bg.length / expected;
    if (days < RR.MIN_DAYS) return { ok: false, reason: 'דוח של ' + days + ' ימים קצר מדי להמלצות — צריך לפחות ' + RR.MIN_DAYS + ' ימים.' };
    if (coverage < RR.MIN_COVERAGE) return { ok: false, reason: 'חסרים נתוני חיישן (' + Math.round(coverage * 100) + '% מהזמן) — אין מספיק נתונים להמלצות.' };
    return { ok: true, coverage: coverage };
}

// ─── בזאלי ─────────────────────────────────────────────────
// bg: [{t, sgv}]  carbTimes: [t]  schedule: store.basal  step: פונקציות עיגול
function rrBasal(bg, carbTimes, schedule, up, down) {
    up = up || function (v) { return Math.round((v + 0.05) * 100) / 100; };
    down = down || function (v) { return Math.max(0, Math.round((v - 0.05) * 100) / 100); };
    var segs = rrSegments(schedule), gap = RR.FAST_GAP_H * 3600000;
    var ct = carbTimes.slice().sort(function (a, b) { return a - b; });
    var fasting = function (t) {
        for (var i = ct.length - 1; i >= 0; i--) {
            if (ct[i] > t) continue;
            return t - ct[i] >= gap;
        }
        return true;
    };
    var bySeg = segs.map(function () { return { vals: [], days: {} }; });
    bg.forEach(function (e) {
        if (!fasting(e.t)) return;
        var i = rrSegmentAt(segs, e.t);
        if (i < 0) return;
        bySeg[i].vals.push(e.sgv); bySeg[i].days[_rrDay(e.t)] = 1;
    });
    var out = [];
    segs.forEach(function (s, i) {
        var b = bySeg[i], n = b.vals.length, nDays = Object.keys(b.days).length;
        if (nDays < RR.BASAL_MIN_DAYS || n < 36) return; // לפחות 3 ימים ו-3 שעות צום בסך הכול
        var avg = b.vals.reduce(function (a, v) { return a + v; }, 0) / n;
        var lowPct = b.vals.filter(function (v) { return v < 70; }).length / n;
        var why = 'צום ב-' + nDays + ' ימים: ממוצע ' + Math.round(avg) + (lowPct ? ', ' + Math.round(lowPct * 100) + '% מתחת 70' : '');
        if (lowPct > RR.BASAL_LOW_PCT || avg < RR.BASAL_LOW_AVG)
            out.push({ kind: 'basal', dir: 'down', label: s.label, from: s.value, to: down(s.value), unit: 'U/hr', why: why });
        else if (avg > RR.BASAL_HIGH)
            out.push({ kind: 'basal', dir: 'up', label: s.label, from: s.value, to: up(s.value), unit: 'U/hr', why: why });
    });
    return out;
}

// ─── CR ────────────────────────────────────────────────────
// meals: [{t, status: ok|high|low|skip}] (מ-mmClassifyMeal)  schedule: store.carbratio
function rrCR(meals, schedule) {
    var segs = rrSegments(schedule), out = [];
    segs.forEach(function (s, i) {
        var m = meals.filter(function (x) { return x.status !== 'skip' && rrSegmentAt(segs, x.t) === i; });
        if (m.length < RR.CR_MIN_MEALS) return;
        var hi = m.filter(function (x) { return x.status === 'high'; }).length;
        var lo = m.filter(function (x) { return x.status === 'low'; }).length;
        var why = m.length + ' ארוחות: ' + hi + ' עלו מעל 180, ' + lo + ' ירדו נמוך';
        var r05 = function (v) { return Math.round(v * 2) / 2; };
        if (lo / m.length >= RR.CR_LOW_SHARE) {
            var up = r05(s.value * 1.1); if (up <= s.value) up = s.value + 0.5;
            out.push({ kind: 'cr', dir: 'up', label: s.label, from: s.value, to: up, unit: 'g/U', why: why });
        } else if (lo === 0 && hi / m.length >= RR.CR_HIGH_SHARE) {
            var dn = r05(s.value * 0.9); if (dn >= s.value) dn = s.value - 0.5;
            out.push({ kind: 'cr', dir: 'down', label: s.label, from: s.value, to: dn, unit: 'g/U', why: why });
        }
    });
    return out;
}

// ─── ISF ───────────────────────────────────────────────────
// בולוסי תיקון: ידני (לא אוטומטי של הלופ), ≥0.3U, סוכר התחלתי >180,
// בלי פחמימות שעתיים לפני ו-3 שעות אחרי. נמדד: ירידה אחרי 3 שעות מול יחידות × ISF.
function rrCorrections(bg, treatments, schedule) {
    var segs = rrSegments(schedule);
    var carbs = treatments.filter(function (t) { return t.carbs > 0; }).map(function (t) { return t.t; });
    var near = function (t, maxMs) {
        var best = null, bd = Infinity;
        bg.forEach(function (e) { var d = Math.abs(e.t - t); if (d < bd && d <= maxMs) { bd = d; best = e; } });
        return best;
    };
    var out = [];
    treatments.forEach(function (t) {
        if (!(t.insulin >= 0.3) || t.carbs > 0 || t.automatic) return;
        if (carbs.some(function (c) { return c > t.t - 2 * 3600000 && c < t.t + 3 * 3600000; })) return;
        var b0 = near(t.t, 10 * 60000), b3 = near(t.t + 3 * 3600000, 20 * 60000);
        if (!b0 || !b3 || b0.sgv <= 180) return;
        var i = rrSegmentAt(segs, t.t);
        if (i < 0) return;
        var win = bg.filter(function (e) { return e.t > t.t && e.t <= t.t + 3 * 3600000; });
        var minBg = win.length ? Math.min.apply(null, win.map(function (e) { return e.sgv; })) : b3.sgv;
        out.push({ t: t.t, seg: i, units: t.insulin, drop: b0.sgv - b3.sgv,
                   expected: t.insulin * segs[i].value, low: minBg < 70 });
    });
    return out;
}

function rrISF(corrections, schedule) {
    var segs = rrSegments(schedule), out = [];
    var r5 = function (v) { return Math.round(v / 5) * 5; };
    segs.forEach(function (s, i) {
        var c = corrections.filter(function (x) { return x.seg === i; });
        if (c.length < RR.ISF_MIN_CORR) return;
        var ratio = c.reduce(function (a, x) { return a + x.drop / x.expected; }, 0) / c.length;
        var lows = c.filter(function (x) { return x.low; }).length;
        var why = c.length + ' תיקונים: ירידה של ' + Math.round(ratio * 100) + '% מהצפוי' + (lows ? ', ' + lows + ' הסתיימו בנמוך' : '');
        if (lows >= 2 || ratio > RR.ISF_STRONG) {
            var up = r5(s.value * 1.1); if (up <= s.value) up = s.value + 5;
            out.push({ kind: 'isf', dir: 'up', label: s.label, from: s.value, to: up, unit: 'mg/dL/U', why: why });
        } else if (lows === 0 && ratio < RR.ISF_WEAK) {
            var dn = r5(s.value * 0.9); if (dn >= s.value) dn = s.value - 5;
            out.push({ kind: 'isf', dir: 'down', label: s.label, from: s.value, to: dn, unit: 'mg/dL/U', why: why });
        }
    });
    return out;
}

// ─── תצוגה ─────────────────────────────────────────────────
var RR_NAMES = { basal: 'בזאלי', cr: 'CR (יחס פחמימות)', isf: 'ISF (רגישות)' };

function rrRenderHtml(recs, info) {
    var h = '';
    if (!info.ok) {
        return "<div style='background:rgba(148,163,184,0.08);border:1px solid #475569;border-radius:10px;padding:12px;margin-bottom:14px'>" +
               'ℹ️ <b>אין המלצות</b> — ' + info.reason + '</div>';
    }
    if (!recs.length) {
        return "<div style='background:rgba(16,185,129,0.08);border:1px solid #10b981;border-radius:10px;padding:12px;margin-bottom:14px'>" +
               '✅ <b>אין שינוי מומלץ</b> — לא נמצא דפוס ברור שמצדיק שינוי בהגדרות.' +
               "<div style='font-size:11px;color:#94a3b8;margin-top:6px'>" + info.summary + '</div></div>';
    }
    h += "<div style='background:rgba(59,130,246,0.08);border:1px solid var(--blue-dim);border-radius:10px;padding:14px;margin-bottom:14px'>" +
         '<b>💡 המלצות</b>';
    ['basal', 'cr', 'isf'].forEach(function (k) {
        var r = recs.filter(function (x) { return x.kind === k; });
        if (!r.length) return;
        h += "<div style='margin-top:10px;font-weight:700'>" + RR_NAMES[k] + '</div>';
        r.forEach(function (x) {
            var ltr = function (v) { return "<bdi dir='ltr'>" + v + '</bdi>'; };
            h += "<div style='margin-top:4px'>" + (x.dir === 'up' ? '⬆️' : '⬇️') + ' <b>בשעות ' + ltr(x.label) + '</b>: ' +
                 '<b>' + ltr(x.to + ' ' + x.unit) + '</b> (במקום ' + ltr(x.from) + ')' +
                 "<div style='font-size:11px;color:#94a3b8'>" + x.why + '</div></div>';
        });
    });
    h += "<div style='font-size:11px;color:#94a3b8;margin-top:10px'>" + info.summary +
         '<br>שנו הגדרה אחת בכל פעם, וחכו כמה ימים לפני השינוי הבא.</div></div>';
    return h;
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = { RR: RR, rrSegments: rrSegments, rrDataCheck: rrDataCheck, rrBasal: rrBasal, rrCR: rrCR,
                       rrCorrections: rrCorrections, rrISF: rrISF, rrRenderHtml: rrRenderHtml };
}
