// ============================================================
//  loopie-ai.js  —  LOOPIE AI Core  (v1.0 Modular)
//  אחראי: ניתוח אוכל + חוק ה-3 (70/30) בלבד.
//  מניח שהמשתנה הגלובלי `state` קיים ב-nightscout.js.
//  מניח שהקבועים NS_URL, NS_TOKEN, GEMINI_KEY קיימים גלובלית.
// ============================================================

/* SYSTEM_PROMPT הישן הוסר — לא היה בשימוש, והכיל טבלת מאכלים שסתרה את FOOD_DB.
   ההנחיות בפועל ל-Gemini נבנות ב-ui.js (buildGeminiSystemPrompt), והטבלה נלקחת מ-FOOD_DB. */


/* ─── triggerLoopieAI ────────────────────────────────────────
   הפונקציה הציבורית היחידה של המודול.
   קוראת: userInput (שם/תיאור האוכל).
   עושה: פנייה ישירה ל-Gemini generateContent + מציגה Modal.
─────────────────────────────────────────────────────────────*/
async function triggerLoopieAI(userInput) {
  if (!userInput || !userInput.trim()) return;
  // מפנה ל-askGeminiAdvisor שמכיל את כל הלוגיקה הנכונה עם buildGeminiPrompt
  if (typeof askGeminiAdvisor === 'function') {
    askGeminiAdvisor(userInput);
  }
}



/* ─── _aiShowModal (פנימי) ──────────────────────────────────
   מציג Modal משולב:
   • שורה עליונה — המלצת משאבה (JavaScript, מ-state.recommendedBolus)
   • גוף — פלט חוק ה-3 מג'מיני
─────────────────────────────────────────────────────────────*/
function _aiShowModal(foodInput, aiText, pumpBolus, loading) {
  const MODAL_ID = 'loopie-ai-modal';
  let modal = document.getElementById(MODAL_ID);

  // צור Modal אם לא קיים
  if (!modal) {
    modal = document.createElement('div');
    modal.id = MODAL_ID;
    modal.style.cssText = `
      position:fixed; inset:0; z-index:9999;
      display:flex; align-items:center; justify-content:center;
      background:rgba(0,0,0,0.65); backdrop-filter:blur(4px);
    `;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.remove();
    });
    document.body.appendChild(modal);
  }

  // בנה פס המשאבה — רק אם הלופ ממליץ על הזרקה חיובית
  const pumpVal = parseFloat(pumpBolus);
  let pumpBar = '';
  if (!isNaN(pumpVal) && pumpVal > 0) {
    pumpBar = `
      <div style="
        padding:10px 14px;
        background:rgba(59,130,246,0.1);
        border-right:4px solid #3b82f6;
        border-radius:8px;
        font-size:13px; font-weight:600;
        text-align:right; direction:rtl;
        margin-bottom:14px;
      ">💉 הלופ ממליץ: <b style="color:#3b82f6">${pumpVal}U</b> — אשר באייפון</div>`;
  }

  // בנה גוף תוכן
  let body = '';
  if (loading) {
    body = `<div style="text-align:center; padding:20px; color:#94a3b8; font-size:14px;">
              ⏳ מנתח עם Gemini AI...
            </div>`;
  } else {
    // המר줄 מעבר שורה ל-HTML
    const formatted = (aiText || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>');
    body = `<div style="
              font-size:14px; line-height:1.75;
              color:#e2e8f0; direction:rtl; text-align:right;
            ">${formatted}</div>`;
  }

  modal.innerHTML = `
    <div style="
      background:#1e293b;
      border:1px solid rgba(255,255,255,0.1);
      border-radius:16px;
      padding:20px 20px 16px;
      width:min(420px,92vw);
      max-height:80vh;
      overflow-y:auto;
      box-shadow:0 25px 60px rgba(0,0,0,0.5);
      position:relative;
    ">
      <!-- כותרת -->
      <div style="
        display:flex; justify-content:space-between; align-items:center;
        margin-bottom:14px; direction:rtl;
      ">
        <span style="font-size:15px; font-weight:700; color:#f1f5f9;">
          🤖 LOOPIE AI — ${_escapeHtml(foodInput)}
        </span>
        <button onclick="document.getElementById('${MODAL_ID}').remove()"
          style="background:none;border:none;color:#94a3b8;font-size:20px;cursor:pointer;line-height:1;">
          ×
        </button>
      </div>

      <!-- פס המשאבה -->
      ${pumpBar}

      <!-- פלט Gemini -->
      ${body}

      <!-- כפתור סגירה תחתון -->
      <div style="text-align:center; margin-top:16px;">
        <button onclick="document.getElementById('${MODAL_ID}').remove()"
          style="
            padding:8px 28px; border-radius:8px; border:none; cursor:pointer;
            background:rgba(99,102,241,0.2); color:#818cf8;
            font-size:13px; font-weight:600;
          ">סגור</button>
      </div>
    </div>`;
}


/* ─── עזר HTML Escape ───────────────────────────────────────*/
function _escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
