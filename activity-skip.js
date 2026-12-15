// ============================================================
//  activity-skip.js  —  "היום אין חוג" / "לא הולך לכדורגל"
//
//  ביטול חוג ליום מסוים (היום או מחר), בלי למחוק אותו מהלוז הקבוע.
//  חוג מבוטל לא נחשב בשום חישוב: לא בבאנר "חוג בעוד X דק'",
//  לא בהפחתות האינסולין, ולא בלוז שנשלח ל-Gemini.
//
//  פקודות לדוגמה (בתיבת השאלות):
//    "היום אין חוג" · "לא הולך לכדורגל" · "מחר אין שחייה" · "החוג בוטל"
//    "בכל זאת הולך לכדורגל" · "יש חוג היום"  ← מחזיר את החוג
//
//  הפונקציות הטהורות נבדקות ב-tests/activity-skip.test.js
// ============================================================

var SKIP_KEY = 'loopie_memory_activity_skips';

function skipDateStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

function getActivitySkips() {
    try { return JSON.parse(localStorage.getItem(SKIP_KEY) || '{}'); } catch (e) { return {}; }
}

// האם החוג מבוטל בתאריך (ברירת מחדל: היום)
function isActivitySkipped(a, d) {
    var s = getActivitySkips()[skipDateStr(d)];
    return !!(a && s && s.indexOf(a.id) !== -1);
}

function setActivitySkipped(a, skipped, d) {
    var all = getActivitySkips(), key = skipDateStr(d);
    var list = (all[key] || []).filter(function (id) { return id !== a.id; });
    if (skipped) list.push(a.id);
    if (list.length) all[key] = list; else delete all[key];
    // ניקוי תאריכים ישנים (מעל שבוע)
    var weekAgo = Date.now() - 7 * 86400000;
    Object.keys(all).forEach(function (k) {
        var p = k.split('-');
        if (new Date(+p[0], +p[1] - 1, +p[2]).getTime() < weekAgo) delete all[k];
    });
    if (typeof saveMemory === 'function') saveMemory('activity_skips', all);
    else localStorage.setItem(SKIP_KEY, JSON.stringify(all));
}

// ─── טהור: זיהוי פקודת ביטול / החזרה ────────────────────────
// מחזיר null אם זו לא פקודה כזו, אחרת:
// { action: 'skip'|'unskip', date: Date, dayOffset: 0|1, matches: [activity...], all: bool }
var _SKIP_RX   = /(אין\s+(לו\s+|לנו\s+)?(חוג|אימון|שיעור|פעילות|חוגים|אימונים)|לא\s+(הולך|הולכת|הולכים|ילך|נלך|יהיה|יהיו|מתקיים|מתקיימת|מגיע|מגיעים|נוסע|נוסעים)|בוטל|בוטלה|מבוטל|מבוטלת|ביטול|ביטלו|מבריז|מדלג|דילג|נשאר\s+בבית|חולה)/;
var _UNSKIP_RX = /(בכל\s+זאת|כן\s+(הולך|הולכת|הולכים|יש|מתקיים)|חזר|חזרה|מחזיר|יש\s+(לו\s+)?(חוג|אימון|שיעור)|מתקיים\s+כרגיל|לא\s+בוטל)/;
var _ACT_WORD  = /(חוג|אימון|שיעור|פעילות|חוגים|אימונים)/;

function parseActivitySkip(text, activities, now) {
    var t = (text || '').trim();
    if (!t || t.length > 80) return null;
    if (/\?|^(האם|מתי|איזה|מה|יש\s+היום\s+חוג\s*$)/.test(t)) return null; // שאלה, לא פקודה
    now = now || new Date();
    var tomorrow = /מחר/.test(t);
    var date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (tomorrow ? 1 : 0), 12);
    var dayActs = (activities || []).filter(function (a) { return a.day === date.getDay(); });

    var named = dayActs.filter(function (a) { return a.name && t.indexOf(a.name) !== -1; });
    // שם של חוג שקיים בלוז, אבל לא ביום הזה
    var namedOtherDay = (activities || []).some(function (a) {
        return a.name && t.indexOf(a.name) !== -1 && a.day !== date.getDay();
    });
    if (!named.length && !_ACT_WORD.test(t) && !namedOtherDay) return null;

    var action = _UNSKIP_RX.test(t) && !/לא\s+(הולך|ילך|יהיה)/.test(t) ? 'unskip'
               : (_SKIP_RX.test(t) || (named.length && /(^|\s)אין(\s|$)/.test(t))) ? 'skip' : null;
    if (!action) return null;

    var all = /חוגים|אימונים|כל\s+ה/.test(t);
    var matches = named.length ? named : (all || dayActs.length === 1 ? dayActs : []);
    return { action: action, date: date, dayOffset: tomorrow ? 1 : 0, matches: matches,
             candidates: dayActs, all: all, namedOtherDay: namedOtherDay && !named.length };
}

// ─── ממשק ──────────────────────────────────────────────────
function _skipAfterChange() {
    try { renderActivities(); } catch (e) {}
    try { checkActiveActivity(); } catch (e) {}
}

function applyActivitySkip(id, skipped, dayOffset) {
    var a = (ACTIVITIES || []).find(function (x) { return x.id === id; });
    if (!a) return;
    var n = new Date(); var d = new Date(n.getFullYear(), n.getMonth(), n.getDate() + (dayOffset || 0), 12);
    setActivitySkipped(a, skipped, d);
    _skipAfterChange();
    showPopup(skipped ? '🚫 חוג בוטל' : '✅ החוג חזר', activitySkipMessage([a], skipped, dayOffset));
}

function activitySkipMessage(acts, skipped, dayOffset) {
    var when = dayOffset ? 'מחר' : 'היום';
    var names = acts.map(function (a) { return '<b>' + a.name + '</b> ' + a.from + '–' + a.to; }).join('<br>');
    var h = "<div style='font-size:14px;line-height:1.8;text-align:right;direction:rtl'>" + names + '<br><br>';
    if (skipped) {
        h += 'בוטל ל' + when + '. מעכשיו החישובים ' + when + ' <b>לא</b> יתחשבו בחוג:<br>' +
             '• אין הפחתת אינסולין או פחמימות בגלל החוג<br>' +
             '• אין התראת "חוג בעוד X דק\'" והוראות הפחתת בזאלי<br>' +
             '• Gemini יקבל שאין חוג';
        if (typeof nsData !== 'undefined' && nsData.overrideActive && !dayOffset)
            h += "<br><br><span style='color:#f59e0b'>⚠️ יש כרגע תוכנית (Override) פעילה בלופ. אם הפעלתם אותה בשביל החוג — בטלו אותה באייפון.</span>";
        h += '<br><br><small style="color:#888">טעיתם? כתבו "בכל זאת הולך" או לחצו:</small><br>' +
             acts.map(function (a) {
                 return "<button class='btn' style='margin-top:6px;font-size:12px;padding:8px' onclick='applyActivitySkip(" + a.id + ",false," + (dayOffset || 0) + ")'>↩️ החזר את " + a.name + '</button>';
             }).join('');
    } else {
        h += 'מתקיים ' + when + ' כרגיל — החישובים יתחשבו בו שוב.';
    }
    return h + '</div>';
}

// נקרא מתיבת השאלות. מחזיר true אם טיפל בפקודה.
function handleActivitySkipCommand(text) {
    if (typeof ACTIVITIES === 'undefined') return false;
    var p = parseActivitySkip(text, ACTIVITIES);
    if (!p) return false;
    var when = p.dayOffset ? 'מחר' : 'היום';

    if (!p.candidates.length) {
        showPopup('📅 חוגים', 'אין חוגים בלוז ' + when + (p.namedOtherDay ? ' (החוג שציינת מתקיים ביום אחר)' : '') + ' — אין מה לבטל.');
        return true;
    }
    if (!p.matches.length) {
        // כמה חוגים ביום ולא ברור איזה — נותנים לבחור
        var h = "<div style='text-align:right;direction:rtl;font-size:14px'>איזה חוג " + (p.action === 'skip' ? 'מבוטל' : 'חוזר') + ' ' + when + '?</div>';
        p.candidates.forEach(function (a) {
            h += "<button class='btn' style='margin-top:8px' onclick='applyActivitySkip(" + a.id + ',' + (p.action === 'skip') + ',' + p.dayOffset + ")'>" +
                 a.name + ' ' + a.from + '–' + a.to + '</button>';
        });
        showPopup('📅 איזה חוג?', h);
        return true;
    }
    p.matches.forEach(function (a) { setActivitySkipped(a, p.action === 'skip', p.date); });
    _skipAfterChange();
    showPopup(p.action === 'skip' ? '🚫 חוג בוטל' : '✅ החוג חזר', activitySkipMessage(p.matches, p.action === 'skip', p.dayOffset));
    return true;
}


// ─── הפחתה בגלל חוג (לחישוב המהיר) ─────────────────────────
// לפני החוג (עד PRE_ACTIVITY_WINDOW_MIN דק'), בזמנו, ואחריו (postDurationH שעות).
// חוג שבוטל היום לא נספר. כשיש כמה — ההפחתה החזקה קובעת.
// מחזיר { factor, pct, phase: 'before'|'during'|'after'|null, note, act, noBolus }
function getActivityReduction(now) {
    now = now || new Date();
    var dayN = now.getDay(), nowMin = now.getHours() * 60 + now.getMinutes();
    var best = { factor: 1, pct: 0, phase: null, note: '', act: null, noBolus: false };
    var preWin = (typeof PRE_ACTIVITY_WINDOW_MIN !== 'undefined') ? PRE_ACTIVITY_WINDOW_MIN : 90;
    (typeof ACTIVITIES !== 'undefined' ? ACTIVITIES : []).forEach(function (a) {
        if (a.day !== dayN || isActivitySkipped(a, now)) return;
        var lvl = (a.intensity === 'high' || a.intensity === 'גבוהה') ? 'high'
                : (a.intensity === 'low' || a.intensity === 'נמוכה') ? 'low' : 'medium';
        var sp = SPORT_PLANS[lvl];
        var f = a.from.split(':'), t = a.to.split(':');
        var fromMin = +f[0] * 60 + +f[1], toMin = +t[0] * 60 + +t[1];
        var pct = 0, phase = null, note = '';
        if (nowMin >= fromMin && nowMin <= toMin) {
            pct = INTENSITY_REDUCTION[lvl]; phase = 'during'; note = a.name + ' עכשיו';
        } else if (nowMin < fromMin && fromMin - nowMin <= preWin) {
            pct = PRE_ACTIVITY_REDUCTION[lvl]; phase = 'before'; note = a.name + ' בעוד ' + (fromMin - nowMin) + " דק'";
        } else if (nowMin > toMin && nowMin - toMin <= sp.postDurationH * 60) {
            pct = POST_ACTIVITY_REDUCTION[lvl]; phase = 'after'; note = a.name + ' הסתיים לפני ' + (nowMin - toMin) + " דק'";
        }
        if (phase && (pct > best.pct || !best.phase)) {
            best = { factor: 1 - pct / 100, pct: pct, phase: phase, note: note, act: a,
                     noBolus: phase === 'during' && !!sp.noBolusRule };
        }
    });
    return best;
}
