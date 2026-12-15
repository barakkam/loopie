// ============================================================
//  meal-memory.js  —  זיכרון ארוחות: "מה קרה בפעם הקודמת?"
//
//  כשמזינים מאכל, בודק ב-Nightscout את הפעמים הקודמות שהוא נאכל:
//  כמה פחמימות הוזנו ללופ, ומה קרה לסוכר ב-4 השעות שאחרי.
//  לפי זה ממליץ: אותו דבר / קצת יותר / קצת פחות.
//
//  זיהוי ארוחה קודמת של אותו מאכל:
//   1. שם המאכל מופיע ב-foodType או ב-notes של רשומת הפחמימות (Loop / NS)
//   2. או: שאלתם את Loopie על המאכל עד 20 דק' לפני / 60 דק' אחרי הזנת הפחמימות
//
//  כללי בטיחות:
//   • שינוי מוצע רק ב-10%, ורק אחרי שהאפליקציה רואה דפוס (לא מארוחה בודדת לכיוון "יותר")
//   • נמוך אחד מספיק כדי להמליץ "פחות" — ולעולם לא "יותר" כשהיה נמוך לאחרונה
//   • ערך אישי חדש נשמר רק כשלוחצים על הכפתור — אף פעם לא אוטומטית
//
//  הפונקציות הטהורות (mmClassifyMeal, mmRecommend) נבדקות ב-tests/meal-memory.test.js
// ============================================================

var MM = {
    LOOKBACK_DAYS: 60,
    MAX_MEALS:     5,
    LOW:           70,    // מתחת = היפו
    LOW_3H:        80,    // סוכר 3ש' אחרי מתחת לזה = נתנו יותר מדי
    HIGH_3H:       180,   // סוכר 3ש' אחרי מעל לזה...
    HIGH_RISE:     30,    // ...וגם עלה לפחות כך מההתחלה = נתנו מעט מדי
    RESCUE_BG:     90,    // פחמימות שהוזנו כשהסוכר מתחת לזה = פחמימות הצלה
    STEP:          0.10   // גודל שינוי מוצע
};

// ─── שאלות ששאלתם את Loopie (לזיהוי ארוחות) ────────────────
function mmLogQuery(foodKey) {
    if (!foodKey) return;
    try {
        var q = JSON.parse(localStorage.getItem('loopie_meal_queries') || '[]');
        q.unshift({ food: foodKey, t: Date.now() });
        localStorage.setItem('loopie_meal_queries', JSON.stringify(q.slice(0, 500)));
    } catch (e) {}
}
function mmQueries() {
    try { return JSON.parse(localStorage.getItem('loopie_meal_queries') || '[]'); } catch (e) { return []; }
}

// ─── ערכים אישיים (פחמימות ליחידה) ──────────────────────────
function getFoodOverrides() {
    try { return JSON.parse(localStorage.getItem('loopie_memory_food_overrides') || '{}'); } catch (e) { return {}; }
}
function getFoodOverride(key) {
    var o = getFoodOverrides()[key];
    return o && o.carbs > 0 ? o : null;
}
var MM_MAX_DRIFT = 0.30; // ערך אישי לא יתרחק יותר מ-30% מערך הטבלה

function setFoodOverride(key, carbsPerUnit, tableCarbs) {
    var all = getFoodOverrides();
    if (carbsPerUnit != null && tableCarbs > 0) {
        carbsPerUnit = Math.min(Math.max(carbsPerUnit, tableCarbs * (1 - MM_MAX_DRIFT)), tableCarbs * (1 + MM_MAX_DRIFT));
        carbsPerUnit = Math.round(carbsPerUnit * 10) / 10;
    }
    if (carbsPerUnit == null) delete all[key];
    else all[key] = { carbs: carbsPerUnit, date: new Date().toISOString() };
    if (typeof saveMemory === 'function') saveMemory('food_overrides', all); // גם שומר ב-localStorage
    else localStorage.setItem('loopie_memory_food_overrides', JSON.stringify(all));
}

// ─── עזרי זמן ──────────────────────────────────────────────
function _mmTime(x) {
    if (x == null) return NaN;
    if (typeof x === 'number') return x;
    return new Date(x).getTime();
}
function _mmNorm(s) {
    s = (s || '').toString();
    if (typeof normalizeFood === 'function') return normalizeFood(s);
    return s.toLowerCase().replace(/['"׳`]/g, '');
}

// ─── טהור: האם רשומת פחמימות היא ארוחה של המאכל הזה? ────────
function mmIsFoodMeal(treatment, foodKey, queries) {
    var fk = _mmNorm(foodKey);
    if (!fk) return false;
    var label = _mmNorm((treatment.foodType || '') + ' ' + (treatment.notes || ''));
    if (label.indexOf(fk) !== -1) return true;
    var t = _mmTime(treatment.created_at || treatment.date || treatment.timestamp);
    return (queries || []).some(function (q) {
        return _mmNorm(q.food) === fk && t - q.t >= -20 * 60000 && t - q.t <= 60 * 60000;
    });
}

// ─── טהור: סיווג ארוחה אחת ──────────────────────────────────
// meal: { t, carbs }  later: רשומות פחמימות אחרות [{t, carbs}]  bg: [{t, sgv}]
function mmClassifyMeal(meal, later, bg) {
    var M = meal.t;
    var nearest = function (target, maxDiff) {
        var best = null, bd = Infinity;
        bg.forEach(function (e) { var d = Math.abs(e.t - target); if (d < bd && d <= maxDiff) { bd = d; best = e; } });
        return best;
    };
    var before = nearest(M, 15 * 60000);
    var res = { t: M, carbs: meal.carbs, total: meal.carbs };
    if (!before) return Object.assign(res, { status: 'skip', reason: 'אין נתוני סוכר בזמן הארוחה' });
    res.bgBefore = before.sgv;
    if (before.sgv < MM.LOW || before.sgv > 250)
        return Object.assign(res, { status: 'skip', reason: 'סוכר התחלתי חריג (' + before.sgv + ')' });

    // פחמימות נוספות ב-3 השעות שאחרי: הצלה / השלמת "חוב" / ארוחה אחרת
    var rescue = 0, extra = 0;
    (later || []).forEach(function (c) {
        if (c.t <= M + 10 * 60000 || c.t > M + 3 * 3600000) return;
        var b = nearest(c.t, 15 * 60000);
        if (b && b.sgv < MM.RESCUE_BG) rescue += c.carbs; else extra += c.carbs;
    });
    if (extra > meal.carbs) return Object.assign(res, { status: 'skip', reason: 'ארוחה נוספת בתוך 3 שעות' });
    res.total = meal.carbs + extra; // כולל השלמת החוב

    var win = bg.filter(function (e) { return e.t >= M && e.t <= M + 4 * 3600000; });
    var at3 = nearest(M + 3 * 3600000, 30 * 60000);
    if (!at3 || win.length < 12) return Object.assign(res, { status: 'skip', reason: 'חסרים נתוני חיישן אחרי הארוחה' });
    res.bg3h  = at3.sgv;
    res.minBg = Math.min.apply(null, win.map(function (e) { return e.sgv; }));
    res.maxBg = Math.max.apply(null, win.map(function (e) { return e.sgv; }));

    if (res.minBg < MM.LOW) return Object.assign(res, { status: 'low', reason: 'ירד ל-' + res.minBg });
    if (rescue > 0)         return Object.assign(res, { status: 'low', reason: 'נדרשו ' + rescue + 'g פחמימות הצלה' });
    if (res.bg3h < MM.LOW_3H) return Object.assign(res, { status: 'low', reason: '3 שעות אחרי: ' + res.bg3h });
    if (res.bg3h > MM.HIGH_3H && res.bg3h - res.bgBefore >= MM.HIGH_RISE)
        return Object.assign(res, { status: 'high', reason: '3 שעות אחרי: ' + res.bg3h + ' (התחיל ב-' + res.bgBefore + ')' });
    return Object.assign(res, { status: 'ok', reason: 'נשאר בטווח (' + res.bgBefore + ' → ' + res.bg3h + ')' });
}

// ─── טהור: המלצה מתוך הארוחות (החדשה ראשונה) ───────────────
// מחזיר { action: 'none'|'same'|'more'|'less'|'mixed', factor, valid, ... }
function _mmRound(g) { return g >= 20 ? Math.round(g / 5) * 5 : Math.round(g); }

// since (אופציונלי): להתעלם מארוחות לפני תאריך זה — אחרי שינוי ערך אישי,
// הארוחות הישנות נאכלו עם הערך הקודם ואסור לספור אותן שוב (אחרת השינוי יצטבר).
function mmRecommend(meals, baseCarbs, since) {
    var valid = meals.filter(function (m) { return m.status !== 'skip' && !(since && m.t <= since); }).slice(0, MM.MAX_MEALS);
    var out = { valid: valid, factor: 1 };
    if (!valid.length) return Object.assign(out, { action: since ? 'new-value' : 'none' });

    var recent = valid.slice(0, 3);
    var lows  = valid.filter(function (m) { return m.status === 'low'; }).length;
    var highs = valid.filter(function (m) { return m.status === 'high'; }).length;
    var oks   = valid.filter(function (m) { return m.status === 'ok'; }).length;

    if (recent.some(function (m) { return m.status === 'low'; }) || (lows > oks && lows > highs)) {
        out.action = 'less'; out.factor = 1 - MM.STEP;
    } else if (highs >= 2 && highs > oks && valid[0].status === 'high') {
        out.action = 'more'; out.factor = 1 + MM.STEP;
    } else if (valid[0].status === 'ok') {
        out.action = 'same';
    } else {
        out.action = 'mixed';
    }
    if (baseCarbs > 0) {
        out.suggested = out.factor === 1 ? baseCarbs : _mmRound(baseCarbs * out.factor);
        // לפחות צעד של 5g / 1g, כדי שהשינוי יהיה מורגש אבל קטן
        if (out.action === 'more' && out.suggested <= baseCarbs) out.suggested = baseCarbs + (baseCarbs >= 20 ? 5 : 1);
        if (out.action === 'less' && out.suggested >= baseCarbs) out.suggested = Math.max(0, baseCarbs - (baseCarbs >= 20 ? 5 : 1));
    }
    return out;
}

// ─── שליפה מ-Nightscout ─────────────────────────────────────
async function mmLoadMeals(foodKey) {
    var since = new Date(Date.now() - MM.LOOKBACK_DAYS * 86400000).toISOString();
    var r = await nsGet('/api/v1/treatments.json?find[created_at][$gte]=' + since + '&find[carbs][$gt]=0&count=1000');
    var treats = (await r.json()) || [];
    var carbs = treats.map(function (t) {
        return { t: _mmTime(t.created_at || t.timestamp), carbs: parseFloat(t.carbs) || 0, raw: t };
    }).filter(function (c) { return c.carbs > 0 && !isNaN(c.t); });
    carbs.sort(function (a, b) { return b.t - a.t; });

    var queries = mmQueries();
    var meals = carbs.filter(function (c) { return mmIsFoodMeal(c.raw, foodKey, queries); })
                     .filter(function (c) { return c.t < Date.now() - 3.5 * 3600000; }) // צריך 3.5ש' אחרי
                     .slice(0, MM.MAX_MEALS + 3);

    var out = [];
    for (var i = 0; i < meals.length; i++) {
        var m = meals[i];
        var from = m.t - 20 * 60000, to = m.t + 4 * 3600000 + 10 * 60000;
        var er = await nsGet('/api/v1/entries.json?find[date][$gte]=' + from + '&find[date][$lte]=' + to + '&count=100');
        var bg = ((await er.json()) || []).map(function (e) { return { t: _mmTime(e.date || e.dateString), sgv: e.sgv }; })
                                          .filter(function (e) { return e.sgv > 0 && !isNaN(e.t); });
        var later = carbs.filter(function (c) { return c !== m && c.t > m.t && c.t <= m.t + 3 * 3600000; });
        out.push(mmClassifyMeal({ t: m.t, carbs: m.carbs }, later, bg));
    }
    return out;
}

// ─── תצוגה ─────────────────────────────────────────────────
var _mmToken = 0;

// foodKey: שם המאכל. calc (אופציונלי): { baseCarbs, perUnit, qty } מהחישוב המקומי
async function mealMemoryAppend(foodKey, calc) {
    if (!foodKey) return;
    var token = ++_mmToken;
    var body = document.getElementById('popup-body');
    if (!body) return;
    var box = document.createElement('div');
    box.id = 'meal-memory-box';
    box.style.cssText = 'margin-top:12px;padding:12px;border-radius:10px;background:rgba(245,158,11,0.07);' +
                        'border:1px solid rgba(245,158,11,0.35);font-size:13px;line-height:1.7;text-align:right;direction:rtl';
    box.innerHTML = '🧠 <b>בודק מה קרה בפעמים הקודמות...</b>';
    body.appendChild(box);

    var meals;
    try { meals = await mmLoadMeals(foodKey); }
    catch (e) { if (token === _mmToken) box.innerHTML = '🧠 לא הצלחתי לבדוק היסטוריה: ' + e.message; return; }
    if (token !== _mmToken || !document.body.contains(box)) return;

    var base = calc && calc.baseCarbs;
    var ovr = calc && calc.override ? getFoodOverride(foodKey) : null;
    var rec = mmRecommend(meals, base, ovr ? new Date(ovr.date).getTime() : null);
    box.innerHTML = mmRenderHtml(foodKey, rec, meals, calc);
}

function mmRenderHtml(foodKey, rec, meals, calc) {
    var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
    var fmt = function (t) {
        var d = new Date(t);
        return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }) + ' ' +
               d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });
    };
    var icon = { ok: '✅', high: '⬆️', low: '⬇️', skip: '➖' };
    var h = '<div style="font-weight:700;margin-bottom:6px">🧠 זיכרון: ' + esc(foodKey) + '</div>';

    if (rec.action === 'new-value') {
        h += '<div>משתמש בערך אישי <b>' + calc.perUnit + 'g</b> ליחידה (בטבלה: ' + calc.tableCarbs + 'g), שנשמר ב-' +
             new Date(getFoodOverride(foodKey).date).toLocaleDateString('he-IL') + '.<br>' +
             '<small style="color:#aaa">עוד אין ארוחות מאז השינוי — אבדוק שוב בפעם הבאה אם הוא עובד.</small></div>' +
             '<a href="#" onclick="setFoodOverride(' + JSON.stringify(foodKey).replace(/"/g, '&quot;') + ',null);this.outerHTML=\'הוחזר לערך הטבלה\';return false" style="color:#93c5fd;font-size:11px">חזרה לערך הטבלה</a>';
        return h;
    }
    if (rec.action === 'none') {
        h += '<div style="color:#aaa">' + (meals.length
            ? 'נמצאו ' + meals.length + ' ארוחות, אבל אף אחת לא מתאימה להשוואה (' + esc(meals[0].reason) + ').'
            : 'לא מצאתי ארוחה קודמת של המאכל הזה ב-' + MM.LOOKBACK_DAYS + ' הימים האחרונים.') +
             '<br><small>מהיום אזכור ששאלתם על ' + esc(foodKey) + ', ואבדוק בפעם הבאה.</small></div>';
        return h;
    }

    var base = calc && calc.baseCarbs, sug = rec.suggested;
    var msg = {
        same:  '✅ <b>בפעם הקודמת זה עבד</b> — הזינו את אותה כמות.',
        more:  '⬆️ <b>בפעמים האחרונות הסוכר עלה אחרי המאכל הזה</b> — כדאי להזין קצת יותר.',
        less:  '⬇️ <b>לאחרונה הסוכר ירד נמוך אחרי המאכל הזה</b> — כדאי להזין קצת פחות.',
        mixed: '〰️ <b>התוצאות הקודמות לא אחידות</b> — השאירו את הכמות הרגילה ועקבו.'
    }[rec.action];
    h += '<div style="margin-bottom:6px">' + msg + '</div>';

    if (base && (rec.action === 'more' || rec.action === 'less')) {
        h += '<div style="font-size:22px;font-weight:800;color:#f59e0b">' + sug + 'g <span style="font-size:13px;color:#aaa;font-weight:400">במקום ' + base + 'g</span></div>';
        if (calc.perUnit) {
            var tc = calc.tableCarbs || calc.perUnit;
            var newPer = Math.round(Math.min(Math.max(calc.perUnit * rec.factor, tc * (1 - MM_MAX_DRIFT)), tc * (1 + MM_MAX_DRIFT)) * 10) / 10;
            if (newPer === calc.perUnit) {
                h += '<div style="margin-top:6px;font-size:12px;color:#f59e0b">הערך האישי כבר רחוק 30% מהטבלה — זה הגבול. כדאי להתייעץ עם הצוות המטפל.</div>';
            } else
            h += '<button class="btn" style="margin-top:6px;font-size:12px;padding:8px" ' +
                 'onclick="setFoodOverride(' + JSON.stringify(foodKey).replace(/"/g, '&quot;') + ',' + newPer + ',' + tc + ');' +
                 'this.outerHTML=\'<div style=&quot;color:#10b981;margin-top:6px&quot;>✔ נשמר: ' + newPer + 'g ליחידה מהפעם הבאה</div>\'">' +
                 '💾 לשמור ' + newPer + 'g כערך הקבוע של ' + esc(foodKey) + ' (במקום ' + calc.perUnit + 'g)</button>';
        }
    } else if (!base && (rec.action === 'more' || rec.action === 'less')) {
        h += '<div>' + (rec.action === 'more' ? 'הוסיפו כ-10%' : 'הפחיתו כ-10%') + ' לכמות שחושבה למעלה.</div>';
    }
    if (calc && calc.override) {
        h += '<div style="margin-top:6px;font-size:11px;color:#aaa">משתמש בערך אישי: ' + calc.perUnit + 'g ליחידה (מקורי: ' + calc.tableCarbs + 'g). ' +
             '<a href="#" onclick="setFoodOverride(' + JSON.stringify(foodKey).replace(/"/g, '&quot;') + ',null);this.outerHTML=\'הוחזר לערך הטבלה\';return false" style="color:#93c5fd">חזרה לערך הטבלה</a></div>';
    }

    h += '<div style="margin-top:8px;font-size:11px;color:#aaa">';
    meals.slice(0, MM.MAX_MEALS + 3).forEach(function (m) {
        h += icon[m.status] + ' ' + fmt(m.t) + ' — הוזנו ' + m.total + 'g · ' + esc(m.reason) + '<br>';
    });
    h += '</div><div style="margin-top:6px;font-size:10px;color:#777">שינוי מוצע של 10% לכל היותר. בדקו מול המלצת הלופ ושיקול דעתכם.</div>';
    return h;
}
