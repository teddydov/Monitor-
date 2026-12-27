// ==UserScript==
// @name         COTK HP Monitor (Mobile)
// @namespace    playcotk-hp-monitor
// @version      4.19
// @description  מוניטור חיים צף + תיקון בחירת 'מקסימום ×50' בשיקוי ההתעלות (מניעת דריסת כפתורים ע״י div עוטף, גיבוי סליידר אוטומטי ומניעת שתייה של ×1 בטעות)
// @match        https://www.playcotk.com/*
// @match        https://playcotk.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

try {
(function mobHpOverlay() {
  if (window.__mobHpOverlay) window.__mobHpOverlay.destroy(true);

  var MAX_MOBS = 8;
  var MAX_HERD_COUNT = 5000;
  var cachedFiberKey = null;
  var lastBsRaw = '';
  var lastBsLen = 0;
  var lastBsObj = null;
  var lastBsCtxDiff = '';
  var bsHint = null;

  // ── זיהוי דרגת קרב (רגיל / סיוט / גיהנום / מגה מוות) – ללא XPath וללא Reflow ──
  var DIFF_MEGA = 'מגה מוות';
  var DIFF_HELL = 'גיהנום';
  var DIFF_NIGHT = 'סיוט';
  var DIFF_NORM = 'רגיל';
  var DIFF_SUFFIX_RE = /\s*\((רגיל|סיוט|גיהנום|מגה מוות)\)\s*$/;

  var MEGA_WORDS_RE = /מגה[\s\-–—"'״·•]*מוות|mega[\s\-–—_]*death/i;
  var HELL_WORDS_RE = /גיהי?נום|\bhell\b/i;
  var NIGHT_WORDS_RE = /סיוט|\bnightmare\b/i;

  var MULT_TOK = '(?:(?:פי|x|×)\\s*\\d+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?\\s*[x×])';
  var GAP_TOK = '[^\\n\\r]{0,16}?';
  var MEGA_BADGE_RE = new RegExp('(?:מגה[\\s\\-–—"\'״·•]*מוות|mega[\\s\\-–—_]*death)' + GAP_TOK + MULT_TOK + '|' + MULT_TOK + GAP_TOK + '(?:מגה[\\s\\-–—"\'״·•]*מוות|mega[\\s\\-–—_]*death)', 'i');
  var HELL_BADGE_RE = new RegExp('(?:גיהי?נום|\\bhell\\b)' + GAP_TOK + MULT_TOK + '|' + MULT_TOK + GAP_TOK + '(?:גיהי?נום|\\bhell\\b)', 'i');
  var NIGHT_BADGE_RE = new RegExp('(?:סיוט|\\bnightmare\\b)' + GAP_TOK + MULT_TOK + '|' + MULT_TOK + GAP_TOK + '(?:סיוט|\\bnightmare\\b)', 'i');

  var PILL_MEGA_RE = /^(?:(?:מצב|דרגת|רמת|קושי)\s+)?(?:מגה[\s\-–—"'״·•]*מוות|mega[\s\-–—_]*death)(?:\s*[:·•\-–—()\[\]]*\s*(?:פי\s*\d+(?:[.,]\d+)?|[x×]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*[x×]))?$/i;
  var PILL_HELL_RE = /^(?:(?:מצב|דרגת|רמת|קושי)\s+)?(?:גיהי?נום|hell)(?:\s*[:·•\-–—()\[\]]*\s*(?:פי\s*\d+(?:[.,]\d+)?|[x×]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*[x×]))?$/i;
  var PILL_NIGHT_RE = /^(?:(?:מצב|דרגת|רמת|קושי)\s+)?(?:סיוט|nightmare)(?:\s*[:·•\-–—()\[\]]*\s*(?:פי\s*\d+(?:[.,]\d+)?|[x×]\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*[x×]))?$/i;
  var DIFF_CHAT_SKIP_RE = /שידור|מלחמת טירות|מציאה נדירה|ניצח את|הביס את|נכנס ל|יצא לקרב|שיגר על|הפרס\s+כמו\s+בגיהי?נום|תגמול\s+כמו\s+בגיהי?נום|בזמן שלא היית/i;

  var diffCacheKey = '';
  var diffCacheVal = DIFF_NORM;
  var diffRetryAt = 0;
  var lastDiffWasFresh = false;
  var lastBsCtxDiffKeys = null;

  function normDiffVal(v) {
    if (typeof v !== 'string') return '';
    if (v.length > 48) return '';
    if (MEGA_WORDS_RE.test(v)) return DIFF_MEGA;
    if (HELL_WORDS_RE.test(v)) return DIFF_HELL;
    if (NIGHT_WORDS_RE.test(v)) return DIFF_NIGHT;
    if (/רגיל|\bnormal\b/i.test(v)) return DIFF_NORM;
    return '';
  }

  function detectDifficultyFromUrl() {
    try {
      var u = (window.location.search || '') + ' ' + (window.location.hash || '');
      if (!u || u.length < 3) return '';
      var decoded = u;
      try { decoded = decodeURIComponent(u); } catch (e0) {}
      if (/(?:diff|difficulty|mode|tier)=[^&]*?(?:mega|מגה)/i.test(decoded) || /[?&#](?:mega|megadeath|mega_death)=(?:1|true)/i.test(decoded)) return DIFF_MEGA;
      if (/(?:diff|difficulty|mode|tier)=[^&]*?(?:hell|גיהי?נום)/i.test(decoded) || /[?&#](?:hell|isHell)=(?:1|true)/i.test(decoded)) return DIFF_HELL;
      if (/(?:diff|difficulty|mode|tier)=[^&]*?(?:nightmare|סיוט)/i.test(decoded) || /[?&#](?:nightmare|isNightmare)=(?:1|true)/i.test(decoded)) return DIFF_NIGHT;
    } catch (e) {}
    return '';
  }

  function detectDifficultyFromObj(obj, collectKeys) {
    if (!obj || typeof obj !== 'object') return '';
    var priorityKeys = [
      'difficulty', 'battle_difficulty', 'battleDifficulty', 'combat_difficulty', 'combatDifficulty',
      'fight_difficulty', 'fightDifficulty', 'zone_difficulty', 'desert_difficulty', 'forest_difficulty',
      'map_difficulty', 'selected_difficulty', 'selectedDifficulty', 'difficulty_mode', 'difficultyMode',
      'battle_mode', 'battleMode', 'diff', 'mode', 'tier'
    ];
    for (var i = 0; i < priorityKeys.length; i++) {
      var pk = priorityKeys[i];
      if (pk in obj) {
        if (collectKeys) collectKeys[pk] = obj[pk];
        var d = normDiffVal(obj[pk]);
        if (d) return d;
      }
    }
    if (obj.isMegaDeath === true || obj.megaDeath === true || obj.mega_death === true || obj.megadeath === true) return DIFF_MEGA;
    if (obj.isHell === true || obj.hell === true || obj.hell_mode === true || obj.hellMode === true) return DIFF_HELL;
    if (obj.isNightmare === true || obj.nightmare === true || obj.nightmare_mode === true || obj.nightmareMode === true) return DIFF_NIGHT;

    // סריקת מפתחות נוספים באובייקט (עד 45 מפתחות) למקרה שהמשחק שינה שם שדה
    var ks = Object.keys(obj);
    var maxK = Math.min(ks.length, 45);
    for (var j = 0; j < maxK; j++) {
      var k = ks[j];
      if (k === 'log' || k === 'battle_state' || k === 'visited_memories' || k === 'regular_items') continue;
      if (!/diff|tier|hell|night|mega|death|battle.?mode|hard/i.test(k)) continue;
      var v = obj[k];
      if (collectKeys && (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number')) {
        collectKeys[k] = v;
      }
      if (typeof v === 'string') {
        var dv = normDiffVal(v);
        if (dv) return dv;
      } else if (v === true) {
        if (/mega|death/i.test(k)) return DIFF_MEGA;
        if (/hell/i.test(k)) return DIFF_HELL;
        if (/night/i.test(k)) return DIFF_NIGHT;
      }
    }
    return '';
  }

  function cleanPillText(raw) {
    return String(raw || '')
      .replace(/[\u200e\u200f\u00a0\uFE0F]/g, ' ')
      .replace(/[^\u0590-\u05FFA-Za-z0-9xX×·•\-–—:()\[\]\s.,]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchDiffInText(tc, allowBareMega) {
    if (!tc) return '';
    if (MEGA_BADGE_RE.test(tc)) return DIFF_MEGA;
    if (allowBareMega && MEGA_WORDS_RE.test(tc) && !DIFF_CHAT_SKIP_RE.test(tc)) return DIFF_MEGA;
    if (HELL_BADGE_RE.test(tc)) return DIFF_HELL;
    if (NIGHT_BADGE_RE.test(tc)) return DIFF_NIGHT;
    return '';
  }

  function matchStandalonePill(tc) {
    if (!tc || tc.length > 48) return '';
    if (DIFF_CHAT_SKIP_RE.test(tc)) return '';
    var cl = cleanPillText(tc);
    if (!cl || cl.length > 36) return '';
    if (PILL_MEGA_RE.test(cl)) return DIFF_MEGA;
    if (PILL_HELL_RE.test(cl)) return DIFF_HELL;
    if (PILL_NIGHT_RE.test(cl)) return DIFF_NIGHT;
    return '';
  }

  function isInsidePickerMenu(el) {
    var p = el && el.parentElement;
    for (var up = 0; p && p !== document.body && up < 3; up++, p = p.parentElement) {
      var pt = p.textContent || '';
      if (pt.length > 180) break;
      var kinds = 0;
      if (MEGA_WORDS_RE.test(pt)) kinds++;
      if (HELL_WORDS_RE.test(pt)) kinds++;
      if (NIGHT_WORDS_RE.test(pt)) kinds++;
      if (/רגיל|\bnormal\b/i.test(pt)) kinds++;
      if (kinds >= 2) return true;
    }
    return false;
  }

  function isActiveButtonPill(el) {
    var b = el.tagName === 'BUTTON' ? el : (el.closest ? el.closest('button, [role="button"]') : null);
    if (!b) return true; // לא בתוך כפתור — תגית תצוגה רגילה
    if (b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true' ||
        b.getAttribute('data-active') === 'true' || b.getAttribute('data-selected') === 'true') {
      return true;
    }
    return false;
  }

  // סריקת תגיות דרגת קרב מהירה ומדויקת (ללא זיהוי שגוי מצ׳אט או מתפריט בחירת דרגה)
  function scanDifficultyNearBar(firstBar, collectDebug) {
    var urlDiff = detectDifficultyFromUrl();
    if (urlDiff && !collectDebug) return urlDiff;

    // 1. חיפוש תגית עם מכפיל ("פי 5" / "×10" וכו׳) בסביבת סרגל החיים
    if (firstBar) {
      var n = firstBar;
      for (var up = 0; n && n !== document.body && up < 10; up++, n = n.parentElement) {
        if (n.getAttribute && n.getAttribute('data-cotkhp')) continue;
        var tc = n.textContent || '';
        if (tc.length > 25000) break;
        var cleanedBlock = tc.replace(/הפרס\s+כמו\s+בגיהי?נום/gi, ' ');
        var hit = matchDiffInText(cleanedBlock, false);
        if (hit && !collectDebug) return hit;
      }
    }

    // 2. סריקת תגיות/כותרות קצרות על המסך (תופס גם "☠️ מגה מוות" או "🔥 גיהנום" בלי המילה "פי")
    var appRoot = document.getElementById('root') || document.getElementById('app') || document.body;
    var bestDiff = urlDiff || '';
    var bestScore = urlDiff ? 90 : 0;
    if (appRoot && appRoot.querySelectorAll) {
      var nodes = appRoot.querySelectorAll('span, div, p, small, strong, b, h1, h2, h3, button');
      var maxScan = Math.min(nodes.length, 650);
      for (var i = 0; i < maxScan; i++) {
        var el = nodes[i];
        if (!el || el.childElementCount > 3) continue;
        if (el.closest && el.closest('[data-cotkhp]')) continue;
        var raw = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (raw.length < 3 || raw.length > 64) continue;
        if (!MEGA_WORDS_RE.test(raw) && !HELL_WORDS_RE.test(raw) && !NIGHT_WORDS_RE.test(raw)) continue;
        if (collectDebug && collectDebug.length < 18) {
          collectDebug.push({ tag: el.tagName, text: raw, picker: isInsidePickerMenu(el) });
        }
        if (DIFF_CHAT_SKIP_RE.test(raw)) continue;
        if (el.closest && el.closest('[class*="chat"], [class*="Chat"], [class*="broadcast"], [class*="Broadcast"], [class*="ticker"], [class*="Ticker"]')) continue;
        if (isInsidePickerMenu(el)) continue;
        if (!isActiveButtonPill(el)) continue;

        var badgeHit = matchDiffInText(raw, false);
        var pillHit = badgeHit ? '' : matchStandalonePill(raw);
        var cand = badgeHit || pillHit;
        if (!cand) continue;

        var score = badgeHit ? 80 : 50;
        if (cand === DIFF_MEGA) score += 15;
        else if (cand === DIFF_HELL) score += 10;
        else if (cand === DIFF_NIGHT) score += 5;

        if (score > bestScore) {
          bestScore = score;
          bestDiff = cand;
          if (score >= 95 && !collectDebug) break;
        }
      }
    }
    return bestDiff || DIFF_NORM;
  }

  function getBattleDifficulty(firstBar, bs, battleKey, force) {
    lastDiffWasFresh = false;
    var fromObj = detectDifficultyFromObj(bs) || lastBsCtxDiff || detectDifficultyFromUrl();
    if (fromObj) {
      diffCacheKey = battleKey;
      diffCacheVal = fromObj;
      diffRetryAt = 0;
      lastDiffWasFresh = true;
      return fromObj;
    }

    var now = Date.now();
    if (!force && battleKey && battleKey === diffCacheKey) {
      // אם כבר זיהינו דרגה לא-רגילה, מחזירים מהקאש; אם עדיין 'רגיל', בודקים מחדש כל 450ms
      if (diffCacheVal !== DIFF_NORM || now < diffRetryAt) {
        return diffCacheVal;
      }
    } else {
      diffCacheKey = battleKey;
    }

    lastDiffWasFresh = true;
    var found = scanDifficultyNearBar(firstBar);
    diffCacheVal = found;
    diffRetryAt = (found === DIFF_NORM) ? (now + 450) : 0;
    return found;
  }

  function getFiberKey(el) {
    if (cachedFiberKey && (cachedFiberKey in el)) return cachedFiberKey;
    var ks = Object.keys(el);
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (k.indexOf('__reactFiber$') === 0 || k.indexOf('__reactInternalInstance$') === 0) {
        cachedFiberKey = k;
        return k;
      }
    }
    return null;
  }

  var detectedCharName = '';
  var lastBannerName = '';
  var lastBannerScan = 0;

  function parseCachedBs(raw, ctxObj) {
    if (typeof raw !== 'string' || raw.length <= 2) return null;
    if (ctxObj) {
      var dbgCtx = {};
      lastBsCtxDiff = detectDifficultyFromObj(ctxObj, dbgCtx) || '';
      lastBsCtxDiffKeys = dbgCtx;
      if (typeof ctxObj.name === 'string' && ctxObj.name.trim()) {
        detectedCharName = ctxObj.name.trim();
      }
    }
    if (raw.length === lastBsLen && raw === lastBsRaw) return lastBsObj;
    try {
      lastBsObj = JSON.parse(raw);
      lastBsRaw = raw;
      lastBsLen = raw.length;
      return lastBsObj;
    } catch (e) {
      return null;
    }
  }

  function cleanEncounterTitle(s) {
    if (!s) return '';
    var t = String(s)
      .replace(/[\u200e\u200f\u00a0]/g, ' ')
      .replace(/\s*[-–—]\s*(?:קרב\s*רב|קרב\s*עדר|קרב\s*בוס|קרב|עדר|בוס|battle|boss|horde|swarm)\s*$/i, '')
      .replace(/\s*\[(?:מגה[\s\-–—]*מוות|סיוט|גיהי?נום|רגיל|mega[\s\-–—]*death|nightmare|hell|normal)\]\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    return t;
  }

  function cleanExtractedLabel(s) {
    if (!s) return '';
    var t = String(s)
      .replace(/[\u200e\u200f\u00a0]/g, ' ')
      .replace(/[·•\-–—]*\s*(?:נותרו|remaining)\s*:?\s*\d*/gi, ' ')
      .replace(/שריון\s*[+\-]?\d+/g, ' ')
      .replace(/armor\s*[+\-]?\d+/gi, ' ')
      .replace(/[·•:]+\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return t;
  }

  // חילוץ שם רקורסיבי גם מתוך אלמנטים מקוננים (אייקונים + <span> כמו "🧚 פיות היער")
  function collectReactText(node, depth) {
    if (!node || depth > 6) return '';
    if (typeof node === 'string') return node;
    if (typeof node === 'number') return String(node);
    if (Array.isArray(node)) {
      var parts = [];
      for (var i = 0; i < node.length; i++) {
        var pt = collectReactText(node[i], depth + 1);
        if (pt) parts.push(pt);
      }
      return parts.join(' ');
    }
    if (typeof node === 'object') {
      var p = node.props;
      if (!p) return '';
      if (p.character && typeof p.character.name === 'string' && p.character.name.trim()) {
        return p.character.name;
      }
      if (typeof p.title === 'string' && p.title.trim()) return p.title;
      if (typeof p.name === 'string' && p.name.trim()) return p.name;
      if (p.children !== undefined) return collectReactText(p.children, depth + 1);
    }
    return '';
  }

  function extractName(lbl) {
    if (!lbl) return '???';
    if (typeof lbl === 'string') return cleanExtractedLabel(lbl) || '???';
    if (typeof lbl !== 'object') return String(lbl);
    var p = lbl.props;
    if (!p) return '???';
    var ch = p.children;
    if (ch && ch.props && ch.props.character && ch.props.character.name) {
      return ch.props.character.name;
    }
    var txt = cleanExtractedLabel(collectReactText(lbl, 0));
    if (txt && /[A-Za-z\u0590-\u05FF]/.test(txt)) return txt;
    if (typeof p.title === 'string' && p.title.trim()) return p.title.trim();
    if (typeof p.name === 'string' && p.name.trim()) return p.name.trim();
    return '???';
  }

  function getBaseName(label) {
    var s = cleanExtractedLabel(label);
    if (!s) return '???';
    var m = s.match(/^(.+?)\s*\d+\/\d+$/);
    return m ? m[1].trim() : s.replace(/\s*\d+$/, '').trim();
  }

  function isTruncatedName(s) {
    return !s || s === '???' || /\.{2,}$|…$/.test(s);
  }

  var BANNER_BAD_RE = /שידור|בזמן שלא היית|לא היית כאן|מלחמת טירות|מציאה נדירה|רפא הכל|גלגל יוזמה|עצור אוטומטי|המתן לתורך|ברח|שריון|קרבות|ניסיון|זהב|Level|HP Monitor|מעקב AFK|מגה[\s\-–—]*מוות\s*פי|גיהי?נום פי|סיוט פי|נכנס ל|יצא לקרב|שיגר על/i;

  function findEncounterNameFromBs(bs) {
    if (!bs || typeof bs !== 'object') return '';
    var keys = ['encounterName', 'battleName', 'monsterName', 'enemyName', 'bossName', 'targetName', 'areaName', 'zoneName', 'locationName', 'title', 'name'];
    for (var i = 0; i < keys.length; i++) {
      var v = bs[keys[i]];
      if (typeof v === 'string') {
        var c = cleanEncounterTitle(v);
        if (c.length >= 2 && c.length <= 42 && /[A-Za-z\u0590-\u05FF]/.test(c) && !BANNER_BAD_RE.test(c)) {
          return c;
        }
      }
    }
    return '';
  }

  // קריאת שם האויב/המפגש המלא מכותרת הקרב העליונה (למשל "פיות היער - קרב רב" ← "פיות היער")
  function readTopEncounterTitle(force) {
    var now = Date.now();
    if (!force && now - lastBannerScan < 2000) return lastBannerName;
    lastBannerScan = now;
    var best = '';
    var bestScore = -1;
    try {
      var nodes = document.querySelectorAll('h1, h2, h3, header span, header div, [class*="title"], [class*="Title"], [class*="header"], [class*="Header"], [class*="zone"], [class*="Zone"], [class*="battle"], [class*="Battle"]');
      var maxCheck = Math.min(nodes.length, 80);
      for (var i = 0; i < maxCheck; i++) {
        var el = nodes[i];
        if (!el || (el.closest && el.closest('[data-cotkhp]'))) continue;
        if (el.children && el.children.length > 2) continue;
        var raw = (el.textContent || '').replace(/[\u200e\u200f\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();
        if (raw.length < 2 || raw.length > 46) continue;
        if (BANNER_BAD_RE.test(raw)) continue;
        if (!/[A-Za-z\u0590-\u05FF]/.test(raw)) continue;
        if (/^\d+[\d.,:/%\s]*$/.test(raw)) continue;
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!rect || rect.height <= 0 || rect.width <= 30 || rect.top < 0 || rect.top > 135) continue;
        var score = 10;
        if (/[-–—]\s*(?:קרב|עדר|בוס)/.test(raw)) score += 30;
        if (rect.top >= 10 && rect.top <= 95) score += 15;
        if (rect.left > 30 && rect.right < window.innerWidth - 30) score += 10;
        if (score > bestScore) {
          var cleaned = cleanEncounterTitle(raw);
          if (cleaned.length >= 2) {
            bestScore = score;
            best = cleaned;
          }
        }
      }
    } catch (e) {}
    lastBannerName = best;
    return best;
  }

  function mobMaxHp(m) {
    if (!m || typeof m !== 'object') return 0;
    return m.maxHP || m.maxHp || m.startHp || m.max_hp || m.hpMax || m.hp || 0;
  }

  function mobAlive(m) {
    if (!m || typeof m !== 'object') return false;
    return ('alive' in m) ? (!!m.alive && m.hp > 0) : (m.hp > 0);
  }

  function tryBsHint(rootF) {
    if (!bsHint) return null;
    var f = rootF;
    for (var i = 0; i < bsHint.depth && f; i++) f = f.return;
    if (!f) return null;
    if (bsHint.pass === 1) {
      var p = f.memoizedProps || f.pendingProps;
      var v = p && p.value;
      if (!v || typeof v !== 'object') return null;
      if (bsHint.field === 'spec' && v.spectatedCharacter && typeof v.spectatedCharacter.battle_state === 'string') {
        return parseCachedBs(v.spectatedCharacter.battle_state, v.spectatedCharacter);
      }
      if (bsHint.field === 'char' && v.character && typeof v.character.battle_state === 'string') {
        return parseCachedBs(v.character.battle_state, v.character);
      }
      if (bsHint.field === 'direct' && typeof v.battle_state === 'string') {
        return parseCachedBs(v.battle_state, v);
      }
      return null;
    }
    var hook = f.memoizedState;
    for (var h = 0; h < bsHint.hookIdx && hook; h++) hook = hook.next;
    var ms = hook && hook.memoizedState;
    if (!ms || typeof ms !== 'object' || Array.isArray(ms)) return null;
    if (bsHint.subKey === '') {
      return typeof ms.battle_state === 'string' ? parseCachedBs(ms.battle_state, ms) : null;
    }
    var sub = ms[bsHint.subKey];
    return (sub && typeof sub === 'object' && typeof sub.battle_state === 'string') ? parseCachedBs(sub.battle_state, sub) : null;
  }

  function findBattleState(firstBar) {
    var el = firstBar || document.querySelector('[data-hp]');
    if (!el) return null;
    var fk = getFiberKey(el);
    if (!fk || !el[fk]) return null;
    var rootF = el[fk];

    // ניסיון ראשון מהיר לפי המסלול השמור (צעד אחד בלבד!)
    if (bsHint) {
      var hit = tryBsHint(rootF);
      if (hit) return hit;
      bsHint = null;
    }

    // מעבר 1: בדיקת Context Providers בלבד (ללא הקצאות Object.keys)
    var f = rootF;
    for (var i = 0; i < 40 && f; i++) {
      var p = f.memoizedProps || f.pendingProps;
      if (p && p.value && typeof p.value === 'object') {
        var v = p.value;
        if (v.spectatedCharacter && typeof v.spectatedCharacter.battle_state === 'string') {
          var r1 = parseCachedBs(v.spectatedCharacter.battle_state, v.spectatedCharacter);
          if (r1) { bsHint = { pass: 1, depth: i, field: 'spec' }; return r1; }
        }
        if (v.character && typeof v.character.battle_state === 'string') {
          var r2 = parseCachedBs(v.character.battle_state, v.character);
          if (r2) { bsHint = { pass: 1, depth: i, field: 'char' }; return r2; }
        }
        if (typeof v.battle_state === 'string') {
          var r3 = parseCachedBs(v.battle_state, v);
          if (r3) { bsHint = { pass: 1, depth: i, field: 'direct' }; return r3; }
        }
      }
      f = f.return;
    }

    // מעבר 2 (רק אם לא נמצא ב-Context): חיפוש ב-hooks
    f = rootF;
    for (var j = 0; j < 40 && f; j++) {
      var hook = f.memoizedState;
      var hi = 0;
      while (hook && hi < 24) {
        var ms = hook.memoizedState;
        if (ms && typeof ms === 'object' && !Array.isArray(ms)) {
          if (typeof ms.battle_state === 'string') {
            var r4 = parseCachedBs(ms.battle_state, ms);
            if (r4) { bsHint = { pass: 2, depth: j, hookIdx: hi, subKey: '' }; return r4; }
          }
          if (ms.character && typeof ms.character.battle_state === 'string') {
            var r5 = parseCachedBs(ms.character.battle_state, ms.character);
            if (r5) { bsHint = { pass: 2, depth: j, hookIdx: hi, subKey: 'character' }; return r5; }
          }
          if (ms.spectatedCharacter && typeof ms.spectatedCharacter.battle_state === 'string') {
            var r6 = parseCachedBs(ms.spectatedCharacter.battle_state, ms.spectatedCharacter);
            if (r6) { bsHint = { pass: 2, depth: j, hookIdx: hi, subKey: 'spectatedCharacter' }; return r6; }
          }
          var ks = Object.keys(ms);
          if (ks.length <= 16) {
            for (var ki = 0; ki < ks.length; ki++) {
              var val = ms[ks[ki]];
              if (val && typeof val === 'object' && typeof val.battle_state === 'string') {
                var r7 = parseCachedBs(val.battle_state, val);
                if (r7) { bsHint = { pass: 2, depth: j, hookIdx: hi, subKey: ks[ki] }; return r7; }
              }
            }
          }
        }
        hook = hook.next;
        hi++;
      }
      f = f.return;
    }
    return null;
  }

  function findMonsterArray(bs) {
    if (!bs || typeof bs !== 'object') return null;
    var skip = { log: 1, usedOnce: 1, atk: 1, initRolls: 1, riderStrikes: 1, party: 1, allies: 1, players: 1, companions: 1 };
    var found = null;
    var ks = Object.keys(bs);
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (skip[k]) continue;
      var v = bs[k];
      if (Array.isArray(v) && v.length > 0 && v[0] && typeof v[0] === 'object' &&
          typeof v[0].hp === 'number' && ('alive' in v[0] || typeof v[0].maxHP === 'number' || typeof v[0].maxHp === 'number' || typeof v[0].startHp === 'number')) {
        if (!found || v.length > found.arr.length) {
          found = { key: k, arr: v, activeIndex: bs.activeIndex };
        }
      }
    }
    return found;
  }

  function findHerdUnitHp(bs, domMx) {
    if (!bs || typeof bs !== 'object') return null;
    var skip = { log: 1, usedOnce: 1, atk: 1, initRolls: 1, riderStrikes: 1, party: 1, allies: 1, players: 1, player: 1, character: 1, hero: 1, companions: 1 };
    var hpKeys = ['unitHp', 'unitHP', 'mobHp', 'mobHP', 'enemyHp', 'enemyHP', 'monsterHp', 'monsterHP', 'singleHp', 'currentHp', 'curHp', 'eachHp', 'hpPerUnit', 'hpPerMob', 'hp'];
    var mxKeys = ['unitMaxHp', 'unitMaxHP', 'mobMaxHp', 'mobMaxHP', 'enemyMaxHp', 'enemyMaxHP', 'monsterMaxHp', 'monsterMaxHP', 'singleMaxHp', 'eachMaxHp', 'hpPerUnit', 'hpPerMob', 'eachHp', 'maxHP', 'maxHp', 'startHp', 'max_hp', 'hpMax'];

    function checkObj(obj) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
      var uHp = null, uMx = null;
      for (var i = 0; i < hpKeys.length; i++) {
        if (typeof obj[hpKeys[i]] === 'number' && obj[hpKeys[i]] >= 0) { uHp = obj[hpKeys[i]]; break; }
      }
      for (var j = 0; j < mxKeys.length; j++) {
        if (typeof obj[mxKeys[j]] === 'number' && obj[mxKeys[j]] > 0) { uMx = obj[mxKeys[j]]; break; }
      }
      if (uMx && uMx !== domMx) {
        return { hp: uHp !== null ? Math.max(0, uHp) : uMx, mx: uMx };
      }
      if (uHp && uHp > 0 && uHp !== domMx) {
        return { hp: uHp, mx: uHp };
      }
      return null;
    }

    var direct = checkObj(bs);
    if (direct) return direct;

    var ks = Object.keys(bs);
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (skip[k]) continue;
      var v = bs[k];
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        var r = checkObj(v);
        if (r) return r;
      }
    }
    return null;
  }

  function getHpBars(needDetails) {
    var first = document.querySelector('[data-hp]');
    if (!first) return { enemies: [], party: [], herd: null, diff: '' };
    var bars = document.querySelectorAll('[data-hp]');
    var enemies = [], party = [];
    var baseName = '???';

    for (var bi = 0; bi < bars.length; bi++) {
      var el = bars[bi];
      var fk = getFiberKey(el);
      var label = '???', cur = 0, mx = 0;
      if (fk && el[fk]) {
        var f = el[fk];
        for (var i = 0; i < 12 && f; i++) {
          var p = f.memoizedProps || f.pendingProps;
          if (p && typeof p.current === 'number' && typeof p.max === 'number') {
            label = extractName(p.label); cur = p.current; mx = p.max; break;
          }
          f = f.return;
        }
      }
      if (mx === 0) {
        var s = el.getAttribute('data-hp');
        if (s) { var pts = s.split('/'); cur = parseInt(pts[0], 10) || 0; mx = parseInt(pts[1], 10) || 0; }
      }
      var tone = el.getAttribute('data-tone');
      if (!tone) {
        if (label === '???') {
          var domTxt = cleanExtractedLabel(el.textContent || '');
          if (domTxt && /[A-Za-z\u0590-\u05FF]/.test(domTxt)) label = domTxt;
        }
        baseName = getBaseName(label);
        enemies.push({ n: label, hp: cur, mx: mx, a: cur > 0 });
      } else {
        party.push({ n: label, hp: cur, mx: mx, a: cur > 0 });
      }
    }

    var domEnemy = enemies.length === 1 ? enemies[0] : null;
    var battleKey = baseName + '|' + (domEnemy ? domEnemy.mx : enemies.length);

    // אם השם מהסרגל התחתון חסר או קטוע ("פיות ה..."), קוראים את השם המלא מכותרת הקרב העליונה
    if (enemies.length && isTruncatedName(baseName)) {
      var topTitle = readTopEncounterTitle(false);
      if (topTitle) {
        baseName = topTitle;
        if (domEnemy) domEnemy.n = topTitle;
      }
    }

    // כשהמוניטור כבוי או מכווץ – קוראים battle_state רק אם הדרגה עדיין לא זוהתה לקרב הזה
    if (!needDetails) {
      var lightBs = (enemies.length && (battleKey !== diffCacheKey || diffCacheVal === DIFF_NORM)) ? findBattleState(first) : lastBsObj;
      var lightDiff = enemies.length ? getBattleDifficulty(first, lightBs, battleKey, false) : '';
      return { enemies: enemies, party: party, herd: null, diff: lightDiff, diffFresh: lastDiffWasFresh };
    }

    var bs = findBattleState(first);
    if (isTruncatedName(baseName)) {
      var bsName = findEncounterNameFromBs(bs) || readTopEncounterTitle(false);
      if (bsName) {
        baseName = bsName;
        if (domEnemy) domEnemy.n = bsName;
      }
    }
    var mobData = findMonsterArray(bs);
    var herd = null;
    var isHerdLabel = !!(domEnemy && /עדר|horde|swarm|pack/i.test(domEnemy.n));
    var hasGroupSlash = !!(domEnemy && /\d+\/\d+/.test(domEnemy.n));
    var domIsCountBar = !!(domEnemy && domEnemy.mx > 1 && domEnemy.mx <= MAX_HERD_COUNT);
    var domIsSingleHpBar = !!(domEnemy && !isHerdLabel && !hasGroupSlash && domEnemy.mx > MAX_HERD_COUNT);

    if (mobData && mobData.arr.length > MAX_MOBS && !domIsSingleHpBar) {
      var arr = mobData.arr;
      var total = arr.length;
      var rem = 0, firstAlive = null, damagedAlive = null;
      for (var ai = 0; ai < total; ai++) {
        var mItem = arr[ai];
        if (mobAlive(mItem)) {
          rem++;
          if (!firstAlive) firstAlive = mItem;
          if (!damagedAlive && mItem.hp < mobMaxHp(mItem)) damagedAlive = mItem;
        }
      }
      if (domIsCountBar && domEnemy.mx > total) {
        rem = domEnemy.hp;
        total = domEnemy.mx;
      }
      var curMob = null;
      if (typeof mobData.activeIndex === 'number' && arr[mobData.activeIndex] && mobAlive(arr[mobData.activeIndex])) {
        curMob = arr[mobData.activeIndex];
      }
      if (!curMob) curMob = damagedAlive || firstAlive || arr[0];
      herd = {
        name: baseName !== '???' ? baseName : mobData.key,
        rem: rem,
        total: total,
        unitHp: curMob ? Math.max(0, curMob.hp) : 0,
        unitMax: curMob ? mobMaxHp(curMob) : 0
      };
      enemies = [];
    } else if (mobData && mobData.arr.length > 1 && mobData.arr.length <= MAX_MOBS &&
               (!domEnemy || hasGroupSlash || Math.abs(domEnemy.mx - mobMaxHp(mobData.arr[0])) <= 2)) {
      enemies = [];
      var bn = baseName !== '???' ? baseName : mobData.key;
      var tot = mobData.arr.length;
      for (var mi = 0; mi < tot; mi++) {
        var mm = mobData.arr[mi];
        enemies.push({
          n: bn + ' ' + (tot - mi),
          hp: Math.max(0, mm.hp),
          mx: mobMaxHp(mm),
          a: mobAlive(mm),
          active: mi === mobData.activeIndex
        });
      }
    } else if (domEnemy && isHerdLabel && domIsCountBar) {
      if (mobData && mobData.arr.length === 1) {
        var one = mobData.arr[0];
        herd = {
          name: baseName !== '???' ? baseName : mobData.key,
          rem: domEnemy.hp,
          total: domEnemy.mx,
          unitHp: Math.max(0, one.hp),
          unitMax: mobMaxHp(one)
        };
        enemies = [];
      } else {
        var u = findHerdUnitHp(bs, domEnemy.mx);
        herd = {
          name: baseName !== '???' ? baseName : domEnemy.n,
          rem: domEnemy.hp,
          total: domEnemy.mx,
          unitHp: u ? u.hp : 0,
          unitMax: u ? u.mx : 0
        };
        enemies = [];
      }
    }

    // מפתח קרב כולל גם את חיי האויב האמיתיים (400k vs 1000k vs 2000k) כדי לתפוס החלפת דרגה מיד
    var realMx = herd ? (herd.unitMax || herd.total) : (enemies.length ? enemies[0].mx : 0);
    var fullKey = baseName + '|' + realMx;
    var diff = (enemies.length || herd) ? getBattleDifficulty(first, bs, fullKey, false) : '';

    return { enemies: enemies, party: party, herd: herd, diff: diff, diffFresh: lastDiffWasFresh };
  }

  // ════════════════════════════════════════════════════════════
  //  v4.19: תיקון בחירת 'מקסימום ×50' בשיקוי ההתעלות: חסימת div עוטף מדריסת כפתורי המודאל, התאמה מדויקת לכפתור מקסימום, גיבוי הזזת סליידר ל-50 ומניעת שתיית ×1 אם לא נבחר מקסימום
  // ════════════════════════════════════════════════════════════
  var VERSION = '4.19';
  var LS = 'cotkhp_';
  function lsGet(k, d) {
    try { var v = localStorage.getItem(LS + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; }
  }
  function lsSet(k, v) { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) {} }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  try {
    localStorage.removeItem(LS + 'netlog');
    localStorage.removeItem(LS + 'netver');
    localStorage.removeItem(LS + 'elixir_imgs');
  } catch (e) {}

  var enabled = lsGet('enabled', true);
  var collapsed = lsGet('collapsed', false);
  var sortMode = lsGet('sort', 'xp');
  var diffFilter = lsGet('dfilt', 'all');

  // ── CSS (בידוד layout+paint למניעת כל השפעה על רינדור המשחק) ──
  var styleEl = document.createElement('style');
  styleEl.id = 'cotkhp-style';
  styleEl.textContent = [
    '#mob-hp-overlay{position:fixed;top:8px;left:8px;z-index:99999;background:rgba(10,8,5,.88);',
    'border:1px solid rgba(212,175,55,.4);border-radius:6px;padding:2px 6px 4px;',
    'font-family:system-ui,sans-serif;font-size:11px;color:#e8dcc8;min-width:185px;max-width:255px;',
    'pointer-events:none;user-select:none;-webkit-user-select:none;contain:layout style paint;',
    'direction:ltr;text-align:left}',
    '#mob-hp-overlay .T{pointer-events:auto;touch-action:none;cursor:move;font-size:11px;',
    'color:rgba(212,175,55,.8);padding:5px 0;display:flex;justify-content:space-between;align-items:center}',
    '#mob-hp-overlay .X{cursor:pointer;padding:0 10px;font-size:18px;line-height:1;opacity:.8}',
    '#mob-hp-overlay.C #mho-c{display:none}',
    '#mob-hp-overlay .S{margin-bottom:5px;padding-bottom:3px;border-bottom:1px solid rgba(212,175,55,.15)}',
    '#mob-hp-overlay .S:last-child{margin-bottom:0;padding-bottom:0;border-bottom:none}',
    '#mob-hp-overlay .L{font-size:10px;color:rgba(212,175,55,.6);margin-bottom:2px;text-transform:uppercase;letter-spacing:.4px;display:flex;justify-content:space-between;align-items:center;gap:6px}',
    '#mob-hp-overlay .H{direction:rtl;text-align:right;font-size:11px;color:#f5e6c8;margin:2px 0 4px;line-height:1.35}',
    '#mob-hp-overlay .H b{color:#f0c040}',
    '#mob-hp-overlay .R{display:flex;align-items:center;gap:5px;margin-bottom:2px}',
    '#mob-hp-overlay .R.A{outline:1px solid rgba(212,175,55,.3);outline-offset:1px;border-radius:3px}',
    '#mob-hp-overlay .N{flex:0 0 auto;max-width:74px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}',
    '#mob-hp-overlay .W{flex:1;height:9px;background:rgba(255,255,255,.08);border-radius:3px;overflow:hidden}',
    '#mob-hp-overlay .F{height:100%;border-radius:3px}',
    '#mob-hp-overlay .hh{background:#34d399}',
    '#mob-hp-overlay .hm{background:#eab308}',
    '#mob-hp-overlay .hl{background:#ef4444}',
    '#mob-hp-overlay .hd{background:#333;width:0!important}',
    '#mob-hp-overlay .hp{background:#3b82f6}',
    '#mob-hp-overlay .V{flex:0 0 auto;font-size:10px;color:#aaa;min-width:52px;text-align:left;font-variant-numeric:tabular-nums}',
    '#mob-hp-overlay .D .N{color:#666;text-decoration:line-through}',
    '#mob-hp-overlay .D .V{color:#555}',
    '.cx-db{display:inline-block;padding:1px 5px;border-radius:8px;font-size:9px;font-weight:bold;letter-spacing:0;text-transform:none;vertical-align:middle;margin-right:3px}',
    '.cx-db-mega{background:rgba(136,19,55,.55);color:#fde047;border:1px solid #f43f5e;box-shadow:0 0 5px rgba(244,63,94,.45)}',
    '.cx-db-hell{background:rgba(239,68,68,.24);color:#fca5a5;border:1px solid rgba(239,68,68,.55)}',
    '.cx-db-night{background:rgba(168,85,247,.24);color:#d8b4fe;border:1px solid rgba(168,85,247,.55)}',
    '.cx-db-norm{background:rgba(255,255,255,.09);color:#bbb;border:1px solid rgba(255,255,255,.22)}',
    '#cotkhp-dock{position:fixed;top:8px;left:8px;z-index:100000;display:flex;align-items:center;gap:5px;padding:3px;',
    'border-radius:24px;background:rgba(0,0,0,.35);touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab;contain:layout style paint}',
    '#cotkhp-dock.min{background:transparent;padding:0;gap:0}',
    '#cotkhp-dock .cx-b{width:34px;height:34px;border-radius:50%;background:rgba(10,8,5,.92);',
    'border:2px solid #4ade80;display:flex;align-items:center;justify-content:center;font-size:16px;line-height:1}',
    '#cotkhp-dock .cx-b.off{border-color:rgba(212,175,55,.35);opacity:.45}',
    '#cotkhp-dock .cx-b[data-a=tbl]{border-color:rgba(212,175,55,.6)}',
    '#cotkhp-dock .cx-b[data-a=acc]{border-color:rgba(192,132,252,.8)}',
    '#cotkhp-dock .cx-b[data-a=auto]{border-color:rgba(250,204,21,.75)}',
    '#cotkhp-dock .cx-b[data-a=auto].run{border-color:#ef4444;background:rgba(127,29,29,.92);box-shadow:0 0 10px rgba(239,68,68,.7)}',
    '#cotkhp-dock .cx-b[data-a=ref]{border-color:rgba(96,165,250,.75)}',
    '#cotkhp-dock .cx-b[data-a=dmin]{width:28px;height:28px;font-size:15px;font-weight:bold;color:#e8dcc8;border:1.5px solid rgba(212,175,55,.55);background:rgba(10,8,5,.82)}',
    '#cotkhp-dock.min .cx-b:not([data-a=dmin]){display:none}',
    '#cotkhp-dock.min .cx-b[data-a=dmin]{width:32px;height:32px;font-size:15px;opacity:.75;border-color:rgba(212,175,55,.7);box-shadow:0 2px 8px rgba(0,0,0,.45)}',
    '#cotkhp-dock.min.autorun .cx-b[data-a=dmin]{border-color:#ef4444;background:rgba(127,29,29,.9);color:#fff;opacity:.95;box-shadow:0 0 8px rgba(239,68,68,.7)}',
    '#cotkhp-auto{position:fixed;left:8px;right:8px;bottom:10px;max-height:70vh;overflow:auto;z-index:100002;',
    'background:rgba(10,8,5,.97);border:1px solid rgba(250,204,21,.65);border-radius:10px;padding:10px;',
    'font:12px system-ui,sans-serif;color:#e8dcc8;direction:rtl;text-align:right;contain:layout style;display:none}',
    '#cotkhp-auto .cx-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:14px;color:#fde68a}',
    '#cotkhp-auto .cx-x{padding:2px 10px;cursor:pointer;font-size:16px;color:#e8dcc8}',
    '#cotkhp-auto .cx-st{padding:7px 9px;border-radius:8px;background:rgba(255,255,255,.05);border:1px solid rgba(212,175,55,.22);margin-bottom:8px;font-size:12px;line-height:1.45}',
    '#cotkhp-auto .cx-row{margin:7px 0;display:flex;align-items:center;flex-wrap:wrap;gap:6px}',
    '#cotkhp-auto .cx-lbl{font-size:11px;color:#bbb;min-width:84px}',
    '#cotkhp-auto .cx-opt{display:inline-block;padding:5px 10px;border-radius:12px;font-size:11px;cursor:pointer;border:1px solid rgba(212,175,55,.35);background:rgba(255,255,255,.04);color:#ddd}',
    '#cotkhp-auto .cx-opt.on{border-color:#facc15;background:rgba(250,204,21,.25);color:#fff;font-weight:bold}',
    '#cotkhp-auto .cx-go{display:inline-block;padding:9px 16px;border-radius:16px;font-size:13px;font-weight:bold;cursor:pointer;border:1px solid #4ade80;background:rgba(34,197,94,.25);color:#fff;margin-left:8px}',
    '#cotkhp-auto .cx-stop{display:inline-block;padding:9px 16px;border-radius:16px;font-size:13px;font-weight:bold;cursor:pointer;border:1px solid #f87171;background:rgba(239,68,68,.28);color:#fff;margin-left:8px}',
    '#cotkhp-auto .cx-note{font-size:10px;color:#999;margin-top:8px;line-height:1.45}',
    '#cotkhp-auto .cx-tabs{display:flex;gap:6px;margin-bottom:8px;border-bottom:1px solid rgba(212,175,55,.22);padding-bottom:6px}',
    '#cotkhp-auto .cx-tab{flex:1;text-align:center;padding:6px 8px;border-radius:10px;font-size:12px;cursor:pointer;border:1px solid rgba(212,175,55,.25);background:rgba(255,255,255,.04);color:#ccc}',
    '#cotkhp-auto .cx-tab.on{border-color:#facc15;background:rgba(250,204,21,.22);color:#fff;font-weight:bold}',
    '#cotkhp-auto .cx-sum{padding:8px 9px;border-radius:8px;background:rgba(212,175,55,.09);border:1px solid rgba(212,175,55,.35);margin-bottom:8px;font-size:11px;line-height:1.55}',
    '#cotkhp-auto .cx-sum b{color:#fde68a}',
    '#cotkhp-auto .cx-loglist{max-height:36vh;overflow:auto;margin-top:6px;padding-left:2px}',
    '#cotkhp-auto .cx-lrow{padding:7px 8px;margin-bottom:6px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid rgba(212,175,55,.18);font-size:11px;line-height:1.45}',
    '#cotkhp-auto .cx-lrow.spec{border-color:rgba(192,132,252,.6);background:rgba(168,85,247,.09)}',
    '#cotkhp-auto .cx-ltop{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px}',
    '#cotkhp-auto .cx-lloot{color:#e8dcc8;font-size:11px}',
    '#cotkhp-auto .cx-lgear{margin-top:4px;display:flex;flex-wrap:wrap;gap:4px}',
    '#cotkhp-auto .cx-gbadge{display:inline-block;padding:2px 7px;border-radius:10px;font-size:10px;background:rgba(192,132,252,.22);border:1px solid rgba(192,132,252,.55);color:#f3e8ff;font-weight:bold}',
    '#cotkhp-auto .cx-ldel{cursor:pointer;padding:0 6px;opacity:.75}',
    '#cotkhp-auto .cx-fbar{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}',
    '#cotkhp-auto .cx-rtbl{width:100%;border-collapse:collapse;margin:6px 0}',
    '#cotkhp-auto .cx-rtbl th,#cotkhp-auto .cx-rtbl td{padding:5px 3px;border-bottom:1px solid rgba(212,175,55,.16);font-size:10.5px;text-align:center}',
    '#cotkhp-auto .cx-rtbl th:first-child,#cotkhp-auto .cx-rtbl td:first-child{text-align:right}',
    '#cotkhp-auto .cx-rtbl th{color:rgba(212,175,55,.85);font-weight:normal}',
    '#cotkhp-auto .cx-rtbl tr.cx-rg{cursor:pointer}',
    '#cotkhp-auto .cx-rtbl tr.best td{color:#9be28b}',
    '#cotkhp-auto .cx-rtbl tr.rsub td{background:rgba(255,255,255,.05);font-size:10px;color:#ccc;text-align:right;line-height:1.5}',
    '#cotkhp-auto .cx-cmp{margin-top:5px;padding-top:5px;border-top:1px dashed rgba(212,175,55,.28);font-size:10.5px;line-height:1.5}',
    '#cotkhp-auto .cx-win{color:#4ade80;font-weight:bold}',
    '#cotkhp-auto .cx-lose{color:#fca5a5;font-weight:bold}',
    '#cotkhp-autobadge{position:fixed;left:50%;top:50px;transform:translateX(-50%);max-width:94vw;z-index:100000;',
    'background:rgba(10,8,5,.92);border:1px solid #facc15;border-radius:14px;padding:4px 9px;',
    'font:11px system-ui,sans-serif;color:#fde68a;direction:rtl;display:none;align-items:center;gap:6px;white-space:nowrap;box-shadow:0 2px 10px rgba(0,0,0,.6)}',
    '#cotkhp-ab-txt{overflow:hidden;text-overflow:ellipsis;max-width:64vw}',
    '#cotkhp-autobadge .cx-bs{padding:2px 8px;border-radius:10px;background:rgba(239,68,68,.35);border:1px solid #f87171;color:#fff;font-size:10px;cursor:pointer}',
    '#cotkhp-autobadge .cx-bd{padding:2px 7px;border-radius:10px;background:rgba(99,102,241,.32);border:1px solid #818cf8;color:#e0e7ff;font-size:11px;cursor:pointer}',
    '#cotkhp-blackout{position:fixed;left:0;top:0;right:0;bottom:0;z-index:100010;background:rgba(0,0,0,.96);',
    'display:none;align-items:center;justify-content:center;flex-direction:column;',
    'color:#555;font:13px/1.6 system-ui,sans-serif;direction:rtl;text-align:center;',
    'user-select:none;-webkit-user-select:none;touch-action:none}',
    '#cotkhp-blackout .cx-bo-box{padding:16px 20px;max-width:86%;pointer-events:none;transition:transform .8s ease}',
    '#cotkhp-blackout .cx-bo-t{font-size:15px;color:#666;margin-bottom:4px}',
    '#cotkhp-blackout .cx-bo-s{font-size:12px;color:#4a4a4a}',
    '#cotkhp-blackout .cx-bo-h{font-size:11px;color:#3d3d3d;margin-top:10px}',
    '.cx-tapring{position:fixed;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:2px solid #facc15;',
    'background:rgba(250,204,21,.22);z-index:100005;pointer-events:none;transition:transform .35s ease,opacity .35s ease}',
    '#cotkhp-acc{position:fixed;left:8px;right:8px;bottom:14%;max-height:70vh;overflow:auto;z-index:100002;',
    'background:rgba(10,8,5,.97);border:1px solid rgba(192,132,252,.65);border-radius:10px;padding:10px;',
    'font:13px system-ui,sans-serif;color:#e8dcc8;direction:rtl;text-align:right;contain:layout style;display:none}',
    '#cotkhp-acc .cx-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:14px;color:#e9d5ff}',
    '#cotkhp-acc .cx-x{padding:2px 10px;cursor:pointer;font-size:16px;color:#e8dcc8}',
    '#cotkhp-acc .cx-arow{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 10px;',
    'margin-bottom:6px;border-radius:8px;border:1px solid rgba(212,175,55,.28);background:rgba(255,255,255,.04);cursor:pointer}',
    '#cotkhp-acc .cx-arow.act{border-color:#4ade80;background:rgba(74,222,128,.12)}',
    '#cotkhp-acc .cx-arow.bg{border-color:rgba(56,189,248,.55);background:rgba(56,189,248,.07)}',
    '#cotkhp-acc .cx-aname{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:bold}',
    '#cotkhp-acc .cx-atag{font-size:10px;color:#4ade80;margin-right:6px;font-weight:normal}',
    '#cotkhp-acc .cx-atag-bg{font-size:10px;color:#38bdf8;margin-right:6px;font-weight:normal}',
    '#cotkhp-acc .cx-aact{display:flex;align-items:center;gap:4px}',
    '#cotkhp-acc .cx-abtn{padding:4px 8px;border-radius:8px;background:rgba(255,255,255,.07);font-size:13px;cursor:pointer}',
    '#cotkhp-acc .cx-add{display:inline-block;padding:8px 14px;margin-top:6px;border-radius:16px;',
    'border:1px solid rgba(192,132,252,.7);background:rgba(192,132,252,.22);color:#fff;font-size:12px;cursor:pointer}',
    '#cotkhp-acc .cx-note{font-size:10px;color:#999;margin-top:8px;line-height:1.4}',
    '#cotkhp-tbl{position:fixed;left:4px;right:4px;bottom:4px;max-height:72vh;overflow:auto;z-index:100001;',
    'background:rgba(10,8,5,.97);border:1px solid rgba(212,175,55,.5);border-radius:8px;padding:8px;',
    'font:12px system-ui,sans-serif;color:#e8dcc8;direction:rtl;text-align:right;contain:layout style}',
    '#cotkhp-tbl .cx-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:14px}',
    '#cotkhp-tbl .cx-x{padding:2px 10px;cursor:pointer;font-size:16px}',
    '#cotkhp-tbl .cx-c,#cotkhp-ask .cx-c,#cotkhp-edit .cx-c{display:inline-block;padding:6px 12px;margin:6px 0 0 8px;border:1px solid rgba(212,175,55,.4);',
    'border-radius:14px;font-size:11px;cursor:pointer}',
    '#cotkhp-tbl .cx-c.on{background:rgba(212,175,55,.3);color:#fff}',
    '#cotkhp-tbl .cx-n{font-size:10px;color:#999;margin:0 0 6px}',
    '#cotkhp-ask{position:fixed;left:6px;right:6px;bottom:80px;z-index:100003;background:rgba(10,8,5,.97);',
    'border:1px solid #f0c040;border-radius:8px;padding:8px 10px;font:12px/1.5 system-ui,sans-serif;color:#e8dcc8;',
    'direction:rtl;text-align:right;display:none}',
    '#cotkhp-ask .cx-t{color:#f0c040;font-size:13px;margin-bottom:2px}',
    '#cotkhp-ask .cx-y,#cotkhp-edit .cx-y{background:rgba(212,175,55,.3);color:#fff}',
    '#cotkhp-tbl .cx-dfbar{display:flex;flex-wrap:wrap;gap:5px;margin:2px 0 4px}',
    '#cotkhp-tbl .cx-df{display:inline-block;padding:4px 10px;border-radius:12px;font-size:11px;cursor:pointer;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.05);color:#ccc}',
    '#cotkhp-tbl .cx-df.on{border-color:#f0c040;background:rgba(212,175,55,.28);color:#fff;font-weight:bold}',
    '#cotkhp-tbl .cx-df[data-v="סיוט"].on{border-color:#c084fc;background:rgba(168,85,247,.32);color:#f3e8ff}',
    '#cotkhp-tbl .cx-df[data-v="גיהנום"].on{border-color:#f87171;background:rgba(239,68,68,.32);color:#fee2e2}',
    '#cotkhp-tbl .cx-df[data-v="מגה מוות"].on{border-color:#f43f5e;background:rgba(136,19,55,.65);color:#fde047}',
    '#cotkhp-tbl .cx-pos{color:#4ade80}',
    '#cotkhp-tbl .cx-neg{color:#f87171}',
    '#cotkhp-edit{position:fixed;left:8px;right:8px;bottom:10px;max-height:62vh;overflow:auto;z-index:100004;background:rgba(14,11,7,.98);',
    'border:1px solid #f0c040;border-radius:10px;padding:12px;font:13px system-ui,sans-serif;color:#e8dcc8;',
    'direction:rtl;text-align:right;display:none}',
    '#cotkhp-edit .cx-t{color:#f0c040;font-size:14px;font-weight:bold;margin-bottom:4px}',
    '#cotkhp-edit .cx-s{font-size:11px;color:#bbb;margin-bottom:8px;line-height:1.4}',
    '#cotkhp-edit .cx-sub2{font-size:11px;color:#999;margin-top:8px}',
    '#cotkhp-edit input{width:100%;box-sizing:border-box;padding:9px 10px;border-radius:6px;',
    'border:1px solid rgba(212,175,55,.5);background:#1b1610;color:#fff;font:15px system-ui,sans-serif;outline:none}',
    '#cotkhp-edit .cx-sug{margin-top:4px;display:flex;flex-wrap:wrap;gap:6px}',
    '#cotkhp-edit .cx-chip{padding:6px 11px;border-radius:14px;background:rgba(212,175,55,.15);',
    'border:1px solid rgba(212,175,55,.35);font-size:12px;cursor:pointer}',
    '#cotkhp-edit .cx-dbar{margin-top:7px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '#cotkhp-edit .cx-dchip{padding:4px 10px;border-radius:12px;font-size:11px;cursor:pointer}',
    '#cotkhp-tbl tr.sub-bar td{background:rgba(212,175,55,.08);text-align:right;padding:5px 6px}',
    '#cotkhp-tbl .cx-rnm{display:inline-block;padding:4px 11px;border-radius:12px;border:1px solid rgba(212,175,55,.5);',
    'color:#f0c040;font-size:11px;cursor:pointer}',
    '#cotkhp-tbl table{width:100%;border-collapse:collapse}',
    '#cotkhp-tbl th,#cotkhp-tbl td{padding:6px 3px;border-bottom:1px solid rgba(212,175,55,.15);font-size:11px;text-align:center}',
    '#cotkhp-tbl th:first-child,#cotkhp-tbl td:first-child{text-align:right}',
    '#cotkhp-tbl th{color:rgba(212,175,55,.8);font-weight:normal}',
    '#cotkhp-tbl tr.cx-g{cursor:pointer}',
    '#cotkhp-tbl tr.best td{color:#9be28b}',
    '#cotkhp-tbl tr.sub td{background:rgba(255,255,255,.05);font-size:10px;color:#bbb;text-align:right}',
    '#cotkhp-tbl .cx-d{cursor:pointer;padding:0 8px}',
    '#cotkhp-tbl .cx-e{padding:14px 4px;color:#aaa;line-height:1.5}',
    '#cotkhp-tbl .cx-f{margin-top:8px}',
    '#cotkhp-toast{position:fixed;left:50%;bottom:76px;transform:translateX(-50%);max-width:92%;z-index:100002;',
    'background:rgba(10,8,5,.95);border:1px solid rgba(212,175,55,.6);border-radius:8px;padding:8px 12px;',
    'font:12px system-ui,sans-serif;color:#e8dcc8;direction:rtl;text-align:center;pointer-events:none;display:none}'
  ].join('');
  document.head.appendChild(styleEl);

  // ── מוניטור החיים ──
  var o = document.createElement('div');
  o.id = 'mob-hp-overlay';
  o.setAttribute('data-cotkhp', '1');
  o.style.display = 'none';
  o.innerHTML = '<div class="T"><span>HP Monitor <span style="opacity:.45;font-size:9px">v' + VERSION + '</span></span><span class="X">\u2013</span></div><div id="mho-c"></div>';
  document.body.appendChild(o);
  var T = o.querySelector('.T');
  var X = o.querySelector('.X');
  var ct = o.querySelector('#mho-c');
  function applyCollapsed() {
    if (collapsed) o.classList.add('C'); else o.classList.remove('C');
    X.textContent = collapsed ? '+' : '\u2013';
  }
  applyCollapsed();

  // ── הודעה קצרה ──
  var tt = document.createElement('div');
  tt.id = 'cotkhp-toast';
  tt.setAttribute('data-cotkhp', '1');
  document.body.appendChild(tt);
  var ttT = 0;
  function toast(msg, ms) {
    tt.textContent = msg;
    tt.style.display = 'block';
    clearTimeout(ttT);
    ttT = setTimeout(function () { tt.style.display = 'none'; }, ms || 3500);
  }

  // ── מיקום זכור + גרירה (עכבר/מגע) ──
  function setPos(el, x, y) {
    var w = el.offsetWidth || 40, h = el.offsetHeight || 40;
    x = Math.max(0, Math.min(window.innerWidth - w, x));
    y = Math.max(0, Math.min(window.innerHeight - h, y));
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.right = 'auto';
    el.style.bottom = 'auto';
  }
  function savePos(el, key) {
    lsSet('pos_' + key, { x: parseFloat(el.style.left) || 0, y: parseFloat(el.style.top) || 0 });
  }
  function restorePos(el, key) {
    var p = lsGet('pos_' + key, null);
    if (p && typeof p.x === 'number' && typeof p.y === 'number') setPos(el, p.x, p.y);
  }
  // ── הגנה נגד זליגת לחיצות (Ghost Click) למשחק אחרי מזעור/הרחבה או גרירה ──
  var ghostShield = null;
  function armGhostClickShield(x, y) {
    ghostShield = { x: x, y: y, at: Date.now(), until: Date.now() + 450 };
  }
  function onGhostShield(e) {
    if (!ghostShield) return;
    if (Date.now() > ghostShield.until) { ghostShield = null; return; }
    if (e && e.isTrusted === false) return;
    var t = e && e.target;
    if (t && t.closest && t.closest('[data-cotkhp]')) return;
    var cx = (e && typeof e.clientX === 'number') ? e.clientX : -9999;
    var cy = (e && typeof e.clientY === 'number') ? e.clientY : -9999;
    if (cx === -9999 && e && e.changedTouches && e.changedTouches.length) {
      cx = e.changedTouches[0].clientX;
      cy = e.changedTouches[0].clientY;
    }
    if (Math.abs(cx - ghostShield.x) <= 36 && Math.abs(cy - ghostShield.y) <= 36) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    }
  }
  document.addEventListener('click', onGhostShield, true);
  document.addEventListener('mousedown', onGhostShield, true);
  document.addEventListener('mouseup', onGhostShield, true);
  document.addEventListener('touchend', onGhostShield, { capture: true, passive: false });

  function makeDrag(el, handle, key, onTap) {
    var s = null;
    function blockThru(e) {
      e.preventDefault();
      e.stopPropagation();
    }
    handle.addEventListener('pointerdown', function (e) {
      var r = el.getBoundingClientRect();
      s = { sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, moved: false, t: e.target };
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      e.stopPropagation();
    });
    handle.addEventListener('pointermove', function (e) {
      if (!s) return;
      if (!s.moved && Math.abs(e.clientX - s.sx) + Math.abs(e.clientY - s.sy) > 8) s.moved = true;
      if (s.moved) setPos(el, e.clientX - s.ox, e.clientY - s.oy);
      e.preventDefault();
      e.stopPropagation();
    });
    function end(tap, e) {
      if (!s) return;
      var d = s; s = null;
      var gx = (e && typeof e.clientX === 'number') ? e.clientX : d.sx;
      var gy = (e && typeof e.clientY === 'number') ? e.clientY : d.sy;
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      armGhostClickShield(gx, gy);
      if (d.moved) savePos(el, key);
      else if (tap && onTap) onTap(d.t);
    }
    handle.addEventListener('pointerup', function (e) { end(true, e); });
    handle.addEventListener('pointercancel', function (e) { end(false, e); });
    handle.addEventListener('touchstart', blockThru, { passive: false });
    handle.addEventListener('touchend', blockThru, { passive: false });
    handle.addEventListener('mousedown', blockThru);
    handle.addEventListener('mouseup', blockThru);
    handle.addEventListener('click', blockThru);
  }

  makeDrag(o, T, 'mon', function (t) {
    if (t && t.classList && t.classList.contains('X')) {
      collapsed = !collapsed;
      lsSet('collapsed', collapsed);
      applyCollapsed();
      if (!collapsed) scheduleUpd(60);
    }
  });

  // ── הכפתורים הצפים (כולל כפתור מזעור/פתיחה מהירה לכפתור קומפקטי אחד) ──
  var hasAccBridge = !!(window.CotkAccounts && typeof window.CotkAccounts.getState === 'function');
  var hasKeepAliveBridge = !!(window.CotkAccounts && typeof window.CotkAccounts.isActiveProfile === 'function');
  function isProfileForeground() {
    if (!hasKeepAliveBridge) return true;
    try { return !!window.CotkAccounts.isActiveProfile(); } catch (e) { return true; }
  }
  var dockMin = !!lsGet('dockmin', false);
  var dock = document.createElement('div');
  dock.id = 'cotkhp-dock';
  dock.setAttribute('data-cotkhp', '1');
  dock.innerHTML =
    '<div class="cx-b" data-a="dmin" title="מזער/פתח אייקונים">\u2013</div>' +
    '<div class="cx-b" data-a="mon" title="הפעל/כבה מוניטור">\u2764\uFE0F</div>' +
    '<div class="cx-b" data-a="tbl" title="טבלת AFK">\uD83D\uDCCA</div>' +
    (hasAccBridge ? '<div class="cx-b" data-a="acc" title="החלפת משתמשים">\uD83D\uDC65</div>' : '') +
    '<div class="cx-b" data-a="auto" title="מסלול לחיצות אוטומטי">\u25B6\uFE0F</div>' +
    '<div class="cx-b" data-a="ref" title="רענון דף">\uD83D\uDD04</div>';
  document.body.appendChild(dock);
  var dockMinBtn = dock.querySelector('[data-a=dmin]');
  var dockMon = dock.querySelector('[data-a=mon]');
  var dockAuto = dock.querySelector('[data-a=auto]');
  function applyEnabled() {
    if (enabled) dockMon.classList.remove('off'); else dockMon.classList.add('off');
  }
  function applyDockMin(keepEdge) {
    var prevR = keepEdge ? dock.getBoundingClientRect() : null;
    if (dockMin) {
      dock.classList.add('min');
      dockMinBtn.textContent = '\u2630';
      dockMinBtn.title = 'פתח סרגל אייקונים';
    } else {
      dock.classList.remove('min');
      dockMinBtn.textContent = '\u2013';
      dockMinBtn.title = 'מזער סרגל אייקונים';
    }
    if (prevR) {
      var onRight = (prevR.left + prevR.width / 2) > (window.innerWidth / 2);
      var newX = onRight ? (prevR.right - (dock.offsetWidth || 36)) : prevR.left;
      setPos(dock, newX, prevR.top);
      savePos(dock, 'dock');
    }
  }
  applyEnabled();
  applyDockMin(false);
  var pd = lsGet('pos_dock', null);
  if (pd && typeof pd.x === 'number') setPos(dock, pd.x, pd.y);
  else setPos(dock, window.innerWidth - dock.offsetWidth - 8, 8);

  var shown = false;
  function showMon() { if (!shown) { shown = true; o.style.display = ''; restorePos(o, 'mon'); } }
  function hideMon() { if (shown) { shown = false; o.style.display = 'none'; } }

  function act(a) {
    if (a === 'dmin') {
      dockMin = !dockMin;
      lsSet('dockmin', dockMin);
      applyDockMin(true);
    } else if (a === 'mon') {
      enabled = !enabled;
      lsSet('enabled', enabled);
      applyEnabled();
      if (!enabled) hideMon();
      else scheduleUpd(60);
      toast(enabled ? 'מוניטור חיים פעיל – יופיע בזמן קרב' : 'מוניטור חיים כבוי – לא יופיע עד שתלחץ שוב', 2200);
    } else if (a === 'tbl') {
      toggleTbl();
    } else if (a === 'acc') {
      toggleAcc();
    } else if (a === 'auto') {
      if (autoRun) stopAuto('נעצר על ידך');
      else if (elixirRun) stopElixir('נעצר על ידך');
      else toggleAuto();
    } else if (a === 'ref') {
      toast('מרענן דף...', 1500);
      setTimeout(function () { window.location.reload(); }, 150);
    }
  }
  makeDrag(dock, dock, 'dock', function (t) {
    var b = t && t.closest ? t.closest('.cx-b') : null;
    if (b) act(b.getAttribute('data-a'));
  });

  function onResize() {
    if (shown) setPos(o, parseFloat(o.style.left) || 8, parseFloat(o.style.top) || 8);
    setPos(dock, parseFloat(dock.style.left) || 0, parseFloat(dock.style.top) || 8);
  }
  window.addEventListener('resize', onResize);

  // ── מתן עדיפות מוחלטת ללחיצות המשתמש (מתעלם מלחיצות אוטומטיות – גם DOM וגם native tap) ──
  var lastTouch = Date.now();
  var ignoreTouchUntil = 0;
  var lastTileImgUrl = '';
  var lastTileImgAt = 0;
  var lastTileEl = null;
  function extractElemImgUrl(el) {
    if (!el || el === document.body) return '';
    try {
      if (el.tagName === 'IMG' && el.src) return el.src;
      var cur = el;
      for (var up = 0; cur && cur !== document.body && up < 4; up++, cur = cur.parentElement) {
        if (cur.getAttribute && cur.getAttribute('data-cotkhp')) return '';
        var r = cur.getBoundingClientRect ? cur.getBoundingClientRect() : null;
        if (r && r.width > 160 && r.height > 160) break;
        if (cur.querySelector) {
          var im = cur.querySelector('img');
          if (im && im.src) return im.src;
        }
        try {
          var bg = window.getComputedStyle(cur).backgroundImage || '';
          var m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
          if (m && m[1]) return m[1];
        } catch (e1) {}
      }
    } catch (e2) {}
    return '';
  }
  function onTouch(e) {
    if (e && e.isTrusted === false) return;
    if (Date.now() < ignoreTouchUntil) return;
    var now = Date.now();
    lastTouch = now;
    var t = e && e.target;
    if (t && !(t.closest && t.closest('[data-cotkhp]'))) {
      if (ghostShield && (now - ghostShield.at) > 60) ghostShield = null;
      var imgU = extractElemImgUrl(t);
      if (imgU) {
        var candTile = promoteToInventoryTile(t);
        if (candTile) {
          var cr = candTile.getBoundingClientRect ? candTile.getBoundingClientRect() : null;
          var cTxt = normBtnTxt(candTile);
          if (cr && cr.width >= 38 && cr.height >= 38 && cr.width <= 155 && cr.height <= 155 &&
              !/שתה|לשתות|סגור|מקסימום|כן|לא עכשיו/.test(cTxt)) {
            lastTileImgUrl = imgU;
            lastTileImgAt = now;
            lastTileEl = candTile;
          }
        }
      }
    }
  }
  document.addEventListener('pointerdown', onTouch, { passive: true, capture: true });

  // ── עזרי תצוגה ──
  function hc(p) { return p <= 0 ? 'hd' : p <= 25 ? 'hl' : p <= 60 ? 'hm' : 'hh'; }
  function diffBadgeHtml(diff) {
    if (diff === DIFF_MEGA) return '<span class="cx-db cx-db-mega">\u2620\uFE0F ' + DIFF_MEGA + '</span>';
    if (diff === DIFF_HELL) return '<span class="cx-db cx-db-hell">\uD83D\uDD25 ' + DIFF_HELL + '</span>';
    if (diff === DIFF_NIGHT) return '<span class="cx-db cx-db-night">\uD83D\uDC80 ' + DIFF_NIGHT + '</span>';
    if (diff === DIFF_NORM) return '<span class="cx-db cx-db-norm">' + DIFF_NORM + '</span>';
    return '';
  }
  function formatSrcHtml(src) {
    var m = String(src || '').match(/^(.+?)\s*\((רגיל|סיוט|גיהנום|מגה מוות)\)$/);
    if (!m) return esc(src);
    return esc(m[1]) + ' ' + diffBadgeHtml(m[2]);
  }
  function fmtOne(n) {
    n = Math.round(n || 0);
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
    return String(n);
  }
  function fmt(h, m) {
    if (m >= 1e9) return (h / 1e9).toFixed(2) + 'B/' + (m / 1e9).toFixed(2) + 'B';
    if (m >= 1e6) return (h / 1e6).toFixed(2) + 'M/' + (m / 1e6).toFixed(2) + 'M';
    if (m >= 10000) return (h / 1000).toFixed(1) + 'k/' + (m / 1000).toFixed(1) + 'k';
    return Math.round(h) + '/' + Math.round(m);
  }
  function bar(e) {
    var p = e.mx > 0 ? Math.max(0, Math.min(100, e.hp / e.mx * 100)) : 0;
    var dead = !e.a || e.hp <= 0;
    var cls = dead ? 'hd' : (e.party ? 'hp' : hc(p));
    return '<div class="R' + (dead ? ' D' : '') + (e.active ? ' A' : '') + '">' +
      '<span class="N" title="' + esc(e.n) + '">' + esc(e.n) + '</span>' +
      '<div class="W"><div class="F ' + cls + '" style="width:' + p + '%"></div></div>' +
      '<span class="V">' + (dead ? 'DEAD' : fmt(e.hp, e.mx)) + '</span></div>';
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtN(n) {
    n = Math.round(n || 0);
    var sign = n < 0 ? '-' : '';
    var a = Math.abs(n);
    if (a >= 1e9) return sign + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return sign + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e4) return sign + (a / 1e3).toFixed(1) + 'k';
    return sign + String(a);
  }
  function fmtSignedN(n) {
    n = Math.round(n || 0);
    return (n > 0 ? '+' : '') + fmtN(n);
  }
  function fmtD(s) {
    var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    if (m === 60) { h++; m = 0; }
    return h > 0 ? h + "ש׳ " + m + "ד׳" : m + "ד׳";
  }
  function fmtDate(t) {
    var d = new Date(t);
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  // ── העתקת מצב קרב ──
  function dumpBattleState() {
    var dom = [];
    document.querySelectorAll('[data-hp]').forEach(function (el) {
      dom.push({ hp: el.getAttribute('data-hp'), tone: el.getAttribute('data-tone'), text: (el.textContent || '').trim().slice(0, 80) });
    });
    var first = document.querySelector('[data-hp]');
    var bs = findBattleState(first);
    var cleanBs = null;
    if (bs && typeof bs === 'object') {
      cleanBs = {};
      Object.keys(bs).forEach(function (k) {
        if (k === 'log') { cleanBs.log = '[len:' + (Array.isArray(bs.log) ? bs.log.length : 0) + ']'; return; }
        var v = bs[k];
        if (Array.isArray(v) && v.length > 5) {
          cleanBs[k] = { _len: v.length, first3: v.slice(0, 3), last: v[v.length - 1] };
        } else {
          cleanBs[k] = v;
        }
      });
    }
    var afkEl = findReportRoot();
    var diffPills = [];
    var bsDiffKeys = {};
    if (bs) detectDifficultyFromObj(bs, bsDiffKeys);
    var scannedDiff = scanDifficultyNearBar(first, diffPills);
    return JSON.stringify({
      version: VERSION,
      url: String(window.location.href || ''),
      detectedDiff: getBattleDifficulty(first, bs, 'dump', true),
      scannedDiff: scannedDiff,
      lastBsCtxDiff: lastBsCtxDiff,
      ctxDiffKeys: lastBsCtxDiffKeys,
      bsDiffKeys: bsDiffKeys,
      diffPills: diffPills,
      topTitle: readTopEncounterTitle(true),
      charName: detectedCharName,
      afkFound: !!afkEl,
      battle: battle,
      dom: dom,
      battleState: cleanBs
    }, null, 1);
  }

  // ── שמות: ניקוי, כינויים (כולל תמיכה אוטומטית בדרגת קרב), שמות קיימים ──
  function cleanName(s) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, 48); }
  function stripDiffSuffix(s) { return String(s || '').replace(DIFF_SUFFIX_RE, '').trim(); }
  function applyDiffToName(name, diff) {
    var base = stripDiffSuffix(name);
    if (!base) return '';
    return diff ? (base + ' (' + diff + ')') : base;
  }
  function goodName(b) { return !!b && b !== '???' && !/^(mobs?|monsters?|enemies|enemy|foes?|units?|npcs?)$/i.test(b); }
  function aliasOf(sig) {
    if (!sig) return '';
    var al = lsGet('alias', {});
    if (al[sig]) return al[sig];
    var m = sig.match(/^(.+?)\s*\((רגיל|סיוט|גיהנום|מגה מוות)\)$/);
    if (m && al[m[1]]) {
      var mapped = al[m[1]];
      return DIFF_SUFFIX_RE.test(mapped) ? mapped : (mapped + ' (' + m[2] + ')');
    }
    return sig;
  }
  function knownNames() {
    var last = {}, order = [];
    lsGet('runs', []).forEach(function (r) {
      if (!r.src) return;
      if (!(r.src in last)) order.push(r.src);
      if (!last[r.src] || r.t > last[r.src]) last[r.src] = r.t;
    });
    order.sort(function (a, b) { return last[b] - last[a]; });
    return order;
  }

  // ── זיהוי הקרב הנוכחי (כולל דרגת קרב: רגיל / סיוט / גיהנום / מגה מוות) ──
  var battle = lsGet('battle', { sig: '', base: '', diff: '', first: 0, last: 0 });
  var battleSaved = 0;
  var downgradeMisses = 0;
  function noteBattle(data) {
    if (!data.enemies.length && !data.herd) return;
    var seenN = {}, names = [];
    if (data.herd) {
      var hb = stripDiffSuffix(getBaseName(data.herd.name));
      if (goodName(hb)) { seenN[hb] = 1; names.push(hb); }
    } else {
      for (var i = 0; i < data.enemies.length; i++) {
        var b = stripDiffSuffix(getBaseName(data.enemies[i].n));
        if (goodName(b) && !seenN[b]) { seenN[b] = 1; names.push(b); }
      }
    }
    var baseSig = names.join(' + ');
    var now = Date.now();
    if (!baseSig) {
      if (battle.sig) { battle = { sig: '', base: '', diff: '', first: now, last: now }; lsSet('battle', battle); battleSaved = now; }
      else battle.last = now;
      return;
    }

    var diff = data.diff || DIFF_NORM;
    if (battle.base === baseSig && battle.diff && battle.diff !== DIFF_NORM && diff === DIFF_NORM) {
      if (data.diffFresh) downgradeMisses++;
      if (downgradeMisses < 4) diff = battle.diff;
    } else {
      downgradeMisses = 0;
    }

    var sig = baseSig + ' (' + diff + ')';
    if (sig !== battle.sig) {
      battle = { sig: sig, base: baseSig, diff: diff, first: now, last: now };
      lsSet('battle', battle);
      battleSaved = now;
    } else {
      battle.last = now;
      if (now - battleSaved > 10000) { lsSet('battle', battle); battleSaved = now; }
    }
  }

  // ── ניתוח הודעת AFK ──
  var UNITS = [
    [/(\d+(?:[.,]\d+)?)\s*(?:ימים|יום|days?\b)/gi, 86400],
    [/(\d+(?:[.,]\d+)?)\s*(?:שעות|שעה|hours?\b|hrs?\b)/gi, 3600],
    [/(\d+(?:[.,]\d+)?)\s*(?:דקות|דקה|minutes?\b|mins?\b)/gi, 60],
    [/(\d+(?:[.,]\d+)?)\s*(?:שניות|שנייה|שניה|seconds?\b|secs?\b)/gi, 1]
  ];
  var XP_RE = /ניסיון|\bxp\b|\bexp\b|experience/i;
  var GOLD_RE = /זהב|\bgold\b|מטבעות|מטבע|\bcoins?\b/i;
  var FIGHT_RE = /קרבות|\bfights?\b|\bbattles?\b/i;
  var CANON = [['xp', XP_RE], ['gold', GOLD_RE], ['fights', FIGHT_RE]];
  var NUM_SPLIT = /([+\-]?\d[\d,]*(?:\.\d+)?\s*(?:[kKmM]\b|אלף|מיליון)?)/;
  var TITLE = 'שלא היית כאן';

  function parseDur(txt) {
    var sec = 0, rest = txt;
    UNITS.forEach(function (u) {
      rest = rest.replace(u[0], function (m, a) { sec += parseFloat(String(a).replace(',', '.')) * u[1]; return ' '; });
    });
    if (/שעתיים/.test(rest)) { sec += 7200; rest = rest.replace(/שעתיים/g, ' '); }
    if (sec === 0) {
      rest = rest.replace(/\b(\d{1,3}):(\d{2}):(\d{2})\b/, function (m, h, mi, s) {
        sec = (+h) * 3600 + (+mi) * 60 + (+s); return ' ';
      });
    }
    rest = rest.replace(/(^|\s)(שעה|דקה)(?=\s+ו-?\s*\d)/g, function (m, pre, w) {
      sec += w === 'שעה' ? 3600 : 60; return pre;
    });
    if (sec === 0) {
      rest = rest.replace(/(^|\s)(שעה|דקה|שנייה|שניה)(?=[\s.,]|$)/, function (m, pre, w) {
        sec = w === 'שעה' ? 3600 : w === 'דקה' ? 60 : 1; return pre;
      });
    }
    return { sec: Math.round(sec), rest: rest };
  }
  function toNum(s) {
    var m = String(s).match(/(\d[\d,]*(?:\.\d+)?)\s*(k|m|אלף|מיליון)?/i);
    if (!m) return 0;
    var v = parseFloat(m[1].replace(/,/g, ''));
    var u = (m[2] || '').toLowerCase();
    if (u === 'k' || u === 'אלף') v *= 1e3; else if (u === 'm' || u === 'מיליון') v *= 1e6;
    return v;
  }
  function lastIdx(re, s) {
    var r = new RegExp(re.source, 'gi'), m, i = -1;
    while ((m = r.exec(s))) { i = m.index; if (m[0].length === 0) r.lastIndex++; }
    return i;
  }
  function canon(s, side) {
    if (!s) return null;
    s = side === 'before' ? s.slice(-30) : s.slice(0, 30);
    var best = null, bi = side === 'before' ? -1 : 1e9;
    CANON.forEach(function (c) {
      var i = side === 'before' ? lastIdx(c[1], s) : s.search(c[1]);
      if (i < 0) return;
      if (side === 'before' ? i > bi : i < bi) { bi = i; best = c[0]; }
    });
    return best;
  }
  function cleanLabel(s) {
    return String(s).replace(/[:：+×*()\[\]|•·\-–—.]/g, ' ').replace(/\s[xX]\s*$/, ' ').replace(/\s+/g, ' ').trim();
  }
  function genericLabel(s, side) {
    var lines = String(s).split(/\n/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!lines.length) return '';
    var l = cleanLabel(side === 'before' ? lines[lines.length - 1] : lines[0]);
    var w = l.split(' ');
    if (w.length > 3) l = (side === 'before' ? w.slice(-3) : w.slice(0, 3)).join(' ');
    return l.slice(0, 28);
  }

  function parseReport(txt) {
    var d = parseDur(txt);
    var out = { dur: d.sec, xp: null, gold: null, fights: null, other: {} };
    var pendLabel = '', pendNum = null;
    function assign(label, val, key) {
      val = Math.abs(val);
      if (key && out[key] === null) out[key] = val;
      else if (label && !key) out.other[label] = (out.other[label] || 0) + val;
    }
    d.rest.split(/[\n\r]+|[\u00B7\u2022|]/).forEach(function (seg) {
      seg = seg.trim();
      if (!seg) return;
      var parts = seg.split(NUM_SPLIT);
      if (parts.length === 1) {
        var lab = cleanLabel(seg);
        if (pendNum !== null) { assign(lab, pendNum, canon(lab, 'after')); pendNum = null; pendLabel = ''; }
        else pendLabel = lab;
        return;
      }
      var texts = [], nums = [];
      for (var i = 0; i < parts.length; i++) (i % 2 ? nums : texts).push(parts[i]);
      if (nums.length === 1 && !texts[0].trim() && !texts[1].trim()) {
        var v = toNum(nums[0]);
        if (pendLabel) { assign(pendLabel, v, canon(pendLabel, 'before')); pendLabel = ''; }
        else pendNum = v;
        return;
      }
      var used = [];
      nums.forEach(function (ns, i) {
        var before = used[i] ? '' : texts[i], after = texts[i + 1] || '';
        var val = toNum(ns), k;
        if ((k = canon(before, 'before'))) { used[i] = true; assign('', val, k); }
        else if ((k = canon(after, 'after'))) { used[i + 1] = true; assign('', val, k); }
        else {
          var g = '';
          if (!used[i] && before.trim()) { g = genericLabel(before, 'before'); used[i] = true; }
          else if (after.trim()) { g = genericLabel(after, 'after'); used[i + 1] = true; }
          assign(g, val, null);
        }
      });
      pendLabel = ''; pendNum = null;
    });
    return out;
  }

  // ── שמירת ריצות ──
  function dbg(txt, why) {
    var a = lsGet('debug', []);
    a.push({ t: Date.now(), why: why, text: txt.slice(0, 900) });
    lsSet('debug', a.slice(-6));
  }
  var WINDOW = 4, CHANGE_RATIO = 2;
  function byT(a, b) { return a.t - b.t; }
  function makeRun(rep, raw) {
    var now = Date.now();
    return {
      id: now.toString(36) + Math.random().toString(36).slice(2, 6),
      t: now, dur: rep.dur, xp: rep.xp || 0, gold: rep.gold || 0, fights: rep.fights || 0, other: rep.other,
      src: aliasOf(battle.sig), raw: raw.slice(0, 600)
    };
  }
  function sameRun(a, b) { return a.dur === b.dur && a.xp === b.xp && a.gold === b.gold; }
  function isDup(run) {
    var all = lsGet('runs', []).concat(lsGet('pending', []).map(function (p) { return p.run; }))
      .concat(lsGet('nameq', []).map(function (p) { return p.run; }));
    for (var i = 0; i < all.length; i++) {
      if (run.t - all[i].t < 600000 && sameRun(run, all[i])) return true;
    }
    return false;
  }
  function wRate(list, k) {
    var d = 0, v = 0;
    list.forEach(function (r) { d += r.dur; v += (r[k] || 0); });
    return d > 0 ? v / d * 3600 : 0;
  }
  function detectChange(run, runs) {
    if (!run.src || run.dur <= 0) return null;
    var prev = runs.filter(function (r) { return r.src === run.src; }).sort(byT).slice(-WINDOW);
    if (!prev.length) return null;
    var diffs = [];
    [['xp', 'ניסיון'], ['gold', 'זהב']].forEach(function (m) {
      var before = wRate(prev, m[0]), now = wRate([run], m[0]);
      if (before <= 0) return;
      var ratio = now / before;
      if (ratio >= CHANGE_RATIO || ratio <= 1 / CHANGE_RATIO) diffs.push({ label: m[1], before: before, now: now, ratio: ratio });
    });
    return diffs.length ? { diffs: diffs, prevN: prev.length } : null;
  }
  function addRun(run) {
    var runs = lsGet('runs', []);
    runs.push(run);
    lsSet('runs', runs.slice(-300));
  }
  function finalizeRun(run) {
    var ch = detectChange(run, lsGet('runs', []));
    if (ch) {
      var q = lsGet('pending', []);
      q.push({ run: run, ch: ch });
      lsSet('pending', q);
      return 'pending';
    }
    addRun(run);
    return 'saved';
  }
  function handleReport(rep, raw) {
    // אם אין שם אויב עדכני מהסרגל, מנסים לשלוף מיד מכותרת הקרב העליונה + הדרגה שעל המסך
    if (!battle.sig || (Date.now() - battle.last) > rep.dur * 1000 + 600000) {
      var banner = readTopEncounterTitle(true);
      if (banner && goodName(banner)) {
        var dNow = getBattleDifficulty(document.querySelector('[data-hp]'), null, 'afk|' + banner, true) || DIFF_NORM;
        var nowT = Date.now();
        battle = { sig: banner + ' (' + dNow + ')', base: banner, diff: dNow, first: nowT, last: nowT };
        lsSet('battle', battle);
        battleSaved = nowT;
      }
    }
    var run = makeRun(rep, raw);
    if (isDup(run)) return 'dup';
    var sure = !!run.src && (Date.now() - battle.last) <= run.dur * 1000 + 600000;
    if (!sure) {
      var curDiff = getBattleDifficulty(document.querySelector('[data-hp]'), null, 'askdiff', true) || DIFF_NORM;
      var q = lsGet('nameq', []);
      q.push({ run: run, guess: run.src, diff: curDiff });
      lsSet('nameq', q);
      return 'name';
    }
    return finalizeRun(run);
  }

  // ── זיהוי הודעת "בזמן שלא היית כאן" – ללא XPath, תומך ב-Portals ובכל עומק DOM ──
  function findReportRoot() {
    var best = null, bestLen = 1e9;
    function descend(el, depth) {
      if (!el || depth > 50) return;
      var tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG') return;
      if (el.getAttribute && el.getAttribute('data-cotkhp')) return;
      var tc = el.textContent || '';
      if (tc.indexOf(TITLE) === -1) return;
      if (!el.__cotkhpDone && tc.length <= 4500 && tc.length < bestLen && /\d/.test(tc) && (XP_RE.test(tc) || GOLD_RE.test(tc))) {
        best = el;
        bestLen = tc.length;
      }
      var ch = el.children;
      if (!ch || !ch.length) return;
      for (var i = 0; i < ch.length; i++) {
        descend(ch[i], depth + 1);
      }
    }
    var top = document.body ? document.body.children : [];
    for (var t = 0; t < top.length; t++) {
      descend(top[t], 0);
    }
    return best;
  }

  var failTxt = '', failN = 0, activeReportEl = null, pendingSig = '', pendingFirstAt = 0;
  function processReportRoot(root) {
    if (!root || root.__cotkhpDone) return 0;
    var tc = root.textContent || '';
    var txt = (typeof root.innerText === 'string' && root.innerText ? root.innerText : tc).replace(/\u00a0/g, ' ');
    var rep = parseReport(txt);
    if (rep.dur <= 0 || (rep.xp === null && rep.gold === null)) {
      if (txt === failTxt) failN++; else { failTxt = txt; failN = 1; }
      if (failN === 3) { dbg(txt, 'title found, parse failed'); toast('זוהתה הודעת AFK אבל לא הצלחתי לקרוא אותה – פתח 📊 ← העתק טקסט גולמי', 6000); }
      return 1200;
    }
    var sig = rep.dur + '|' + (rep.xp || 0) + '|' + (rep.gold || 0);
    var now = Date.now();
    if (sig !== pendingSig) {
      pendingSig = sig;
      pendingFirstAt = now;
      activeReportEl = root;
      scheduleUpd(80);
      return 1500;
    }
    var left = 1400 - (now - pendingFirstAt);
    if (left > 0) {
      activeReportEl = root;
      return left + 100;
    }
    root.__cotkhpDone = true;
    activeReportEl = null;
    pendingSig = '';
    pendingFirstAt = 0;
    var res = handleReport(rep, txt);
    if (res === 'saved') {
      var savedSrc = aliasOf(battle.sig);
      toast('נשמר: ' + fmtD(rep.dur) + ' · ' + fmtN(rep.xp) + ' ניסיון · ' + fmtN(rep.gold) + ' זהב' +
        (savedSrc ? ' · ' + savedSrc : ''), 5000);
      if (tblOpen) renderTbl();
    } else if (res === 'pending') {
      renderAsk();
    } else if (res === 'name') {
      showNextNameAsk();
    }
    return 0;
  }
  var errShown = false;
  function reportErr(e) {
    if (errShown) return;
    errShown = true;
    try { toast('שגיאת סקריפט: ' + (e && e.message ? e.message : e), 9000); } catch (x) {}
  }

  var tmAfk = 0, destroyed = false;
  function scheduleAfk(ms, immediate) {
    if (destroyed) return;
    clearTimeout(tmAfk);
    tmAfk = setTimeout(function () { runAfkCheck(!!immediate); }, ms);
  }
  function runAfkCheck(immediate) {
    tmAfk = 0;
    if (destroyed || document.hidden) return;
    // בזמן לחיצות פעילות – דוחים מעט רק כשאין הודעת AFK שממתינה לשמירה
    if (!immediate && !activeReportEl && Date.now() - lastTouch < 1200) {
      scheduleAfk(1300, false);
      return;
    }
    var nextMs = 3000;
    try {
      var root = (activeReportEl && document.body.contains(activeReportEl) && !activeReportEl.__cotkhpDone) ? activeReportEl : findReportRoot();
      if (root) {
        var waitMs = processReportRoot(root);
        if (waitMs > 0) nextMs = waitMs;
      } else {
        activeReportEl = null;
      }
    } catch (e) { reportErr(e); }
    scheduleAfk(nextMs, false);
  }
  scheduleAfk(1500, true);

  // ── ניהול והחלפת משתמשים (פרופילים מבודדים באפליקציית האנדרואיד) ──
  var accEl = document.createElement('div');
  accEl.id = 'cotkhp-acc';
  accEl.setAttribute('data-cotkhp', '1');
  document.body.appendChild(accEl);
  var accOpen = false, delAccArmId = '', delAccArmAt = 0;

  function getAccState() {
    if (!hasAccBridge) return null;
    try { return JSON.parse(window.CotkAccounts.getState()); } catch (e) { return null; }
  }
  var autoNamedForId = '';
  function isDefaultAccName(name) {
    var s = String(name || '').trim();
    return !s || s === 'ראשי' || /^משתמש\s*\d+$/.test(s);
  }
  function tryAutoNameAccount(party) {
    if (!hasAccBridge) return;
    var cand = detectedCharName;
    if (!cand && party && party.length > 0 && goodName(party[0].n)) {
      cand = cleanName(party[0].n);
    }
    if (!cand || cand.length < 2 || isDefaultAccName(cand)) return;
    var st = getAccState();
    if (!st || !st.accounts || !st.activeId) return;
    if (autoNamedForId === st.activeId) return;
    for (var i = 0; i < st.accounts.length; i++) {
      var a = st.accounts[i];
      if (a.id === st.activeId) {
        if (isDefaultAccName(a.name)) {
          try {
            window.CotkAccounts.renameAccount(a.id, cand);
            autoNamedForId = st.activeId;
            if (accOpen) renderAcc();
          } catch (e) {}
        } else {
          autoNamedForId = st.activeId;
        }
        break;
      }
    }
  }
  function getActiveAccLabel() {
    var st = getAccState();
    if (!st || !st.accounts || st.accounts.length < 2) return '';
    for (var i = 0; i < st.accounts.length; i++) {
      if (st.accounts[i].id === st.activeId) return st.accounts[i].name || '';
    }
    return '';
  }
  function renderAcc() {
    var st = getAccState();
    var h = '<div class="cx-h"><b>\uD83D\uDC65 החלפת משתמשים</b><span class="cx-x" data-a="aclose">\u2715</span></div>';
    if (!st || !st.supported) {
      h += '<div class="cx-note" style="font-size:12px;color:#fca5a5">המכשיר שלך לא תומך בפרופילים מרובים ב-WebView. עדכן את "Android System WebView" בחנות Google Play ונסה שוב.</div>';
      accEl.innerHTML = h;
      return;
    }
    var liveIds = Array.isArray(st.liveIds) ? st.liveIds : [];
    var canCloseBg = !!(window.CotkAccounts && typeof window.CotkAccounts.closeAccountTab === 'function');
    var list = st.accounts || [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      var isAct = a.id === st.activeId;
      var isDef = a.id === 'Default';
      var isLiveBg = !isAct && (!!a.live || liveIds.indexOf(a.id) !== -1);
      var tagHtml = isAct
        ? '<span class="cx-atag">\u25CF פעיל</span>'
        : (isLiveBg ? '<span class="cx-atag-bg">\u25CF מחובר ברקע</span>' : '');
      h += '<div class="cx-arow' + (isAct ? ' act' : (isLiveBg ? ' bg' : '')) + '" data-a="asw" data-v="' + esc(a.id) + '">' +
        '<div class="cx-aname">' + esc(a.name) + tagHtml + '</div>' +
        '<div class="cx-aact">' +
          ((isLiveBg && canCloseBg) ? '<span class="cx-abtn" data-a="aclosebg" data-v="' + esc(a.id) + '" title="נתק מהרקע">\u23F9</span>' : '') +
          '<span class="cx-abtn" data-a="arnm" data-v="' + esc(a.id) + '" title="שנה שם">\u270F\uFE0F</span>' +
          (!isDef ? '<span class="cx-abtn" data-a="adel" data-v="' + esc(a.id) + '" title="מחק משתמש">\uD83D\uDDD1</span>' : '') +
        '</div></div>';
    }
    h += '<div><span class="cx-add" data-a="aadd">+ הוסף משתמש חדש</span></div>';
    if (!hasKeepAliveBridge) {
      h += '<div class="cx-note" style="color:#fca5a5">\u26A0 כדי שהדמויות יישארו מחוברות ברקע במעבר ביניהן, יש לעדכן גם את build-apk.yml ולהתקין את ה-APK החדש.</div>';
    }
    h += '<div class="cx-note">כל דמות שנפתחה נשארת מחוברת ברקע בלי להתנתק ובלי לטעון מחדש במעבר ביניהן. לחיצה על \u23F9 מנתקת דמות מהרקע בלבד בלי למחוק אותה.</div>';
    accEl.innerHTML = h;
  }
  function toggleAcc() {
    if (!hasAccBridge) { toast('החלפת משתמשים זמינה באפליקציית האנדרואיד בלבד', 3000); return; }
    if (tblOpen) { tblOpen = false; tb.style.display = 'none'; }
    if (autoOpen) { autoOpen = false; autoEl.style.display = 'none'; }
    accOpen = !accOpen;
    accEl.style.display = accOpen ? 'block' : 'none';
    if (accOpen) renderAcc();
  }
  accEl.addEventListener('click', function (e) {
    e.stopPropagation();
    var el = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    if (!el) return;
    var a = el.getAttribute('data-a'), v = el.getAttribute('data-v');
    if (a === 'aclose') {
      toggleAcc();
    } else if (a === 'aadd') {
      var st = getAccState();
      var nextNum = (st && st.accounts ? st.accounts.length : 1) + 1;
      openEdit({
        title: 'הוספת משתמש חדש',
        sub: 'ייפתח מסך התחברות נקי למשתמש החדש. המשתמש הנוכחי יישאר מחובר ברקע.',
        value: 'משתמש ' + nextNum,
        okLabel: 'צור ועבור אליו',
        skipLabel: 'ביטול',
        hideDiff: true,
        hideSug: true,
        onOk: function (name) {
          accOpen = false;
          accEl.style.display = 'none';
          toast('פותח משתמש חדש: ' + name + '...', 3000);
          if (autoRun && !hasKeepAliveBridge) stopAuto('החלפת משתמש');
          if (elixirRun && !hasKeepAliveBridge) stopElixir('החלפת משתמש');
          window.CotkAccounts.addAccount(name);
        }
      });
    } else if (a === 'arnm') {
      var st2 = getAccState();
      var curName = '';
      if (st2 && st2.accounts) {
        for (var i = 0; i < st2.accounts.length; i++) {
          if (st2.accounts[i].id === v) { curName = st2.accounts[i].name; break; }
        }
      }
      openEdit({
        title: 'שינוי שם משתמש',
        sub: 'השם מוצג רק בתפריט החלפת המשתמשים ואינו משנה את שם הדמות במשחק.',
        value: curName,
        okLabel: 'שמור',
        skipLabel: 'ביטול',
        hideDiff: true,
        hideSug: true,
        onOk: function (name) {
          window.CotkAccounts.renameAccount(v, name);
          toast('השם עודכן ל-' + name, 2200);
          renderAcc();
        }
      });
    } else if (a === 'adel') {
      var now = Date.now();
      if (delAccArmId === v && now - delAccArmAt < 3500) {
        delAccArmId = '';
        delAccArmAt = 0;
        var st3 = getAccState();
        var deletingActive = !!(st3 && st3.activeId === v);
        if (deletingActive && autoRun) stopAuto('מחיקת משתמש');
        if (deletingActive && elixirRun) stopElixir('מחיקת משתמש');
        window.CotkAccounts.deleteAccount(v);
        if (deletingActive) {
          accOpen = false;
          accEl.style.display = 'none';
          toast('המשתמש נמחק – חוזר למשתמש הראשי...', 3000);
        } else {
          toast('המשתמש נמחק', 2200);
          renderAcc();
        }
      } else {
        delAccArmId = v;
        delAccArmAt = now;
        toast('לחץ שוב על 🗑 תוך 3 שניות למחיקת המשתמש והנתונים שלו', 3200);
      }
    } else if (a === 'aclosebg') {
      if (window.CotkAccounts && typeof window.CotkAccounts.closeAccountTab === 'function') {
        window.CotkAccounts.closeAccountTab(v);
        toast('הדמות נותקה מהרקע (ההתחברות השמורה נשארת)', 2400);
        setTimeout(function () { if (accOpen) renderAcc(); }, 260);
      }
    } else if (a === 'asw') {
      var st4 = getAccState();
      if (st4 && st4.activeId === v) {
        toast('אתה כבר במשתמש הזה', 1800);
        return;
      }
      var targetName = '';
      if (st4 && st4.accounts) {
        for (var j = 0; j < st4.accounts.length; j++) {
          if (st4.accounts[j].id === v) { targetName = st4.accounts[j].name; break; }
        }
      }
      accOpen = false;
      accEl.style.display = 'none';
      if (!hasKeepAliveBridge) {
        toast('עובר אל ' + (targetName || 'המשתמש') + '...', 3000);
        if (autoRun) stopAuto('החלפת משתמש');
        if (elixirRun) stopElixir('החלפת משתמש');
      }
      window.CotkAccounts.switchAccount(v);
    }
  });

  // ── מסלול לחיצות קבוע + יומן סבבים מפורט (זמן, זהב, ניסיון, שלל וציוד מיוחד) ──
  var autoEl = document.createElement('div');
  autoEl.id = 'cotkhp-auto';
  autoEl.setAttribute('data-cotkhp', '1');
  document.body.appendChild(autoEl);

  var autoBadge = document.createElement('div');
  autoBadge.id = 'cotkhp-autobadge';
  autoBadge.setAttribute('data-cotkhp', '1');
  autoBadge.innerHTML = '<span id="cotkhp-ab-txt"></span><span class="cx-bd" data-a="abdim" title="החשך מסך">\uD83C\uDF19</span><span class="cx-bs" data-a="abstop">עצור</span>';
  document.body.appendChild(autoBadge);
  var autoBadgeTxt = autoBadge.querySelector('#cotkhp-ab-txt');

  var AUTO_RESUME_TTL = 180000;
  var MAX_ROUNDS_LOG = 200;
  var autoOpen = false;
  var autoRun = false;
  var autoTm = 0;
  var autoTab = lsGet('autotab', 'ctrl'); // ctrl | elixir | log
  if (['ctrl', 'elixir', 'log'].indexOf(autoTab) === -1) autoTab = 'ctrl';
  var elixirRun = false;
  var elixirTm = 0;
  var elixirCfg = lsGet('elixircfg', { stepMs: 450, limit: 0 });
  if (!elixirCfg || typeof elixirCfg !== 'object') elixirCfg = { stepMs: 450, limit: 0 };
  if ([250, 450, 800].indexOf(elixirCfg.stepMs) === -1) elixirCfg.stepMs = 450;
  if (typeof elixirCfg.limit !== 'number' || elixirCfg.limit < 0) elixirCfg.limit = 0;
  var elixirHeroImg = lsGet('elixir_hero_v18', '') || '';
  var elixirTileImg = lsGet('elixir_tile_v18', '') || '';
  var elixirStatus = 'כבוי';
  var elixirCycles = 0;
  var elixirDrunk = 0;
  var elixirBagRem = -1;
  var elixirPhase = 'idle';
  var elixirPhaseAt = 0;
  var elixirTapTries = 0;
  var elixirMaxTries = 0;
  var elixirLastBatch = 50;
  var elixirMissingCnt = 0;
  var elixirWrongModalAt = 0;
  var autoLogFilter = lsGet('autologf', 'all'); // all | session | gear
  if (['all', 'session', 'gear'].indexOf(autoLogFilter) === -1) autoLogFilter = 'all';
  var autoLogView = lsGet('autologv', 'grp'); // grp | list
  var autoLogSort = lsGet('autologs', 'xp'); // xp | gold | dur
  var openRoundGrp = null;
  var autoCfg = lsGet('autocfg', { mult: 1, waitMs: 1500, limit: 0, keepAwake: true, dimSec: 30 });
  if (!autoCfg || typeof autoCfg !== 'object') autoCfg = { mult: 1, waitMs: 1500, limit: 0, keepAwake: true, dimSec: 30 };
  if ([1, 5, 60].indexOf(autoCfg.mult) === -1) autoCfg.mult = 1;
  if (typeof autoCfg.waitMs !== 'number' || autoCfg.waitMs < 500) autoCfg.waitMs = 1500;
  if (typeof autoCfg.limit !== 'number' || autoCfg.limit < 0) autoCfg.limit = 0;
  if (typeof autoCfg.keepAwake !== 'boolean') autoCfg.keepAwake = true;
  if ([0, 15, 30, 60].indexOf(autoCfg.dimSec) === -1) autoCfg.dimSec = 30;

  // ── מסך שחור חסכוני: מעדיף שכבת אנדרואיד חיצונית (מחוץ ל-WebView) כדי שהמשחק והלחיצות ירוצו חלק לגמרי ──
  var hasNativeDim = !!(window.CotkAccounts && typeof window.CotkAccounts.setNativeDim === 'function');
  var blackoutEl = document.createElement('div');
  blackoutEl.id = 'cotkhp-blackout';
  blackoutEl.setAttribute('data-cotkhp', '1');
  blackoutEl.innerHTML = '<div class="cx-bo-box"><div class="cx-bo-t">\uD83C\uDF19 מצב חיסכון בסוללה</div><div class="cx-bo-s" id="cotkhp-bo-s"></div><div class="cx-bo-h">גע במסך להארה מיידית</div></div>';
  document.body.appendChild(blackoutEl);
  var blackoutBox = blackoutEl.querySelector('.cx-bo-box');
  var blackoutSub = blackoutEl.querySelector('#cotkhp-bo-s');
  var blackoutOn = false;
  var blackoutShiftAt = 0;
  var lastDimStatusSent = '';

  function getBlackoutStatusText() {
    if (elixirRun) {
      var remTxt = elixirBagRem >= 0 ? (' · נותרו ~' + elixirBagRem.toLocaleString()) : '';
      return '\uD83E\uDDEA ' + elixirStatus + ' · נשתו: ' + elixirDrunk.toLocaleString() + remTxt;
    }
    var limStr = autoCfg.limit > 0 ? '/' + autoCfg.limit : '';
    return autoRun
      ? (autoStatus + ' · סבבים: ' + autoCycles + limStr)
      : 'המשחק פעיל ברקע';
  }

  function setScreenDimNative(dim, statusTxt) {
    try {
      if (hasNativeDim) {
        window.CotkAccounts.setNativeDim(!!dim, typeof statusTxt === 'string' ? statusTxt : getBlackoutStatusText());
      } else if (window.CotkAccounts && typeof window.CotkAccounts.setScreenDim === 'function') {
        window.CotkAccounts.setScreenDim(!!dim);
      }
    } catch (e) {}
  }

  function updateBlackoutText() {
    if (!blackoutOn) return;
    var txt = getBlackoutStatusText();
    if (hasNativeDim) {
      if (txt !== lastDimStatusSent) {
        lastDimStatusSent = txt;
        try {
          if (typeof window.CotkAccounts.setDimStatus === 'function') {
            window.CotkAccounts.setDimStatus(txt);
          }
        } catch (e) {}
      }
      return;
    }
    blackoutSub.textContent = txt;
    var now = Date.now();
    if (now - blackoutShiftAt > 45000) {
      blackoutShiftAt = now;
      var ox = Math.round((Math.random() - 0.5) * 44);
      var oy = Math.round((Math.random() - 0.5) * 90);
      blackoutBox.style.transform = 'translate(' + ox + 'px,' + oy + 'px)';
    }
  }

  function setBlackout(on) {
    on = !!on;
    if (on && !isProfileForeground()) return;
    if (on === blackoutOn) {
      if (on) updateBlackoutText();
      return;
    }
    blackoutOn = on;
    if (on) {
      if (autoOpen) { autoOpen = false; autoEl.style.display = 'none'; }
      if (tblOpen) { tblOpen = false; tb.style.display = 'none'; }
      if (accOpen) { accOpen = false; accEl.style.display = 'none'; }
      var stTxt = getBlackoutStatusText();
      lastDimStatusSent = stTxt;
      if (hasNativeDim) {
        blackoutEl.style.display = 'none';
        setScreenDimNative(true, stTxt);
      } else {
        blackoutShiftAt = 0;
        blackoutEl.style.display = 'flex';
        updateBlackoutText();
        setScreenDimNative(true, stTxt);
      }
    } else {
      lastDimStatusSent = '';
      blackoutEl.style.display = 'none';
      setScreenDimNative(false, '');
    }
    saveAutoPersist(true);
  }

  window.__cotkOnScreenWake = function () {
    lastTouch = Date.now();
    blackoutOn = false;
    lastDimStatusSent = '';
    blackoutEl.style.display = 'none';
    if (!autoRun && !elixirRun) setScreenAwake(false);
    saveAutoPersist(true);
    if (autoRun && !autoTm && !destroyed) scheduleAuto(250);
    if (elixirRun && !elixirTm && !destroyed) scheduleElixir(250);
  };

  window.__cotkOnProfileFocus = function () {
    lastTouch = Date.now();
    if (accOpen) renderAcc();
    if (autoRun && !autoTm && !destroyed) scheduleAuto(200);
    if (elixirRun && !elixirTm && !destroyed) scheduleElixir(200);
    scheduleUpd(120);
    scheduleAfk(500, true);
  };

  window.__cotkOnProfileBlur = function () {
    if (accOpen) { accOpen = false; accEl.style.display = 'none'; }
    if (blackoutOn) {
      blackoutOn = false;
      lastDimStatusSent = '';
      blackoutEl.style.display = 'none';
      saveAutoPersist(true);
    }
  };

  blackoutEl.addEventListener('pointerdown', function (e) {
    if (e && e.isTrusted === false) return;
    e.preventDefault();
    e.stopPropagation();
    lastTouch = Date.now();
    setBlackout(false);
  });

  var autoState = 'idle';
  var autoStatus = 'כבוי';
  var autoCycles = 0;
  var autoLoggedCount = 0;
  var autoSessionId = '';
  var awaitingRoundResult = false;
  var roundStartAt = 0;
  var battleRareFinds = [];
  var lastLoggedVicSig = '';
  var clearRoundsArm = 0;
  var vicStableText = '';
  var vicStableSince = 0;
  var vicNotReadySince = 0;
  var autoPhaseAt = 0;
  var lastClickedVicSig = '';
  var sawVictoryGone = true;
  var autoTapAttempts = 0;
  var lastAutoSaveAt = 0;

  function fmtDurSec(s) {
    s = Math.max(0, Math.round(s || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    if (h > 0) return h + ':' + pad(m) + ':' + pad(sec);
    return pad(m) + ':' + pad(sec);
  }

  function saveAutoPersist(force) {
    var now = Date.now();
    if (!force && now - lastAutoSaveAt < 4000) return;
    lastAutoSaveAt = now;
    lsSet('autostate', {
      run: !!autoRun,
      state: autoState,
      cycles: autoCycles,
      logged: autoLoggedCount,
      sid: autoSessionId,
      awaiting: !!awaitingRoundResult,
      rStart: roundStartAt,
      rares: battleRareFinds.slice(0, 12),
      lastVic: lastClickedVicSig,
      lastLogSig: lastLoggedVicSig,
      sawGone: !!sawVictoryGone,
      blackout: !!blackoutOn,
      phaseAt: autoPhaseAt,
      hb: now
    });
  }

  function setScreenAwake(on) {
    try {
      if (window.CotkAccounts && typeof window.CotkAccounts.setKeepScreenOn === 'function') {
        window.CotkAccounts.setKeepScreenOn(!!on);
      }
    } catch (e) {}
  }

  function normBtnTxt(el) {
    if (!el) return '';
    return String(el.textContent || '')
      .replace(/[\u200e\u200f\u00a0\uFE0F]/g, ' ')
      .replace(/[^\u0590-\u05FFA-Za-z0-9xX×✕✖⨯*\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function hasReactClick(el) {
    if (!el) return false;
    var fk = getFiberKey(el);
    if (!fk || !el[fk]) return false;
    var p = el[fk].memoizedProps || el[fk].pendingProps;
    return !!(p && (typeof p.onClick === 'function' || typeof p.onPointerDown === 'function' || typeof p.onTouchEnd === 'function'));
  }

  function isVisibleClickable(el) {
    if (!el || !el.getBoundingClientRect) return false;
    if (el.closest && el.closest('[data-cotkhp]')) return false;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    var r = el.getBoundingClientRect();
    if (r.width < 22 || r.height < 16) return false;
    if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) return false;
    try {
      var st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') return false;
      if (parseFloat(st.opacity || '1') < 0.45) return false;
    } catch (e) {}
    return true;
  }

  function promoteToClickable(el) {
    var cur = el;
    for (var up = 0; cur && cur !== document.body && up < 5; up++, cur = cur.parentElement) {
      var tag = cur.tagName;
      if (tag === 'BUTTON' || tag === 'A' || cur.getAttribute('role') === 'button' || hasReactClick(cur)) {
        return isVisibleClickable(cur) ? cur : el;
      }
      try {
        if (window.getComputedStyle(cur).cursor === 'pointer' && isVisibleClickable(cur)) {
          var tc = normBtnTxt(cur);
          if (tc.length <= 28) return cur;
        }
      } catch (e) {}
    }
    return isVisibleClickable(el) ? el : null;
  }

  function getCandidateButtons() {
    var seen = [];
    var out = [];
    function add(el) {
      if (!el || seen.indexOf(el) !== -1) return;
      if (!isVisibleClickable(el)) return;
      seen.push(el);
      out.push(el);
    }

    var primary = document.querySelectorAll('button, [role="button"], a');
    for (var i = 0; i < primary.length; i++) add(primary[i]);

    var extras = document.querySelectorAll('div, span');
    var maxScan = Math.min(extras.length, 2500);
    for (var j = 0; j < maxScan; j++) {
      var nd = extras[j];
      if (!nd || nd.childElementCount > 4) continue;
      if (nd.closest && nd.closest('[data-cotkhp]')) continue;
      var rawTc = nd.textContent;
      if (!rawTc || rawTc.length > 32) continue;
      var txt = normBtnTxt(nd);
      if (!txt || txt.length > 22) continue;
      if (/^(?:אוטומט|auto|ביטול|cancel|הילחם שוב|afk)$/i.test(txt) ||
          /(?:^|\s)(?:[x×✕✖⨯*]\s*(?:1|5|60)|(?:1|5|60)\s*[x×✕✖⨯*])(?:\s|$)/i.test(txt)) {
        add(promoteToClickable(nd));
      }
    }
    return out;
  }

  function showTapRing(x, y) {
    try {
      var ring = document.createElement('div');
      ring.className = 'cx-tapring';
      ring.setAttribute('data-cotkhp', '1');
      ring.style.left = Math.round(x) + 'px';
      ring.style.top = Math.round(y) + 'px';
      document.body.appendChild(ring);
      setTimeout(function () {
        ring.style.transform = 'scale(1.65)';
        ring.style.opacity = '0';
      }, 20);
      setTimeout(function () { if (ring.remove) ring.remove(); }, 400);
    } catch (e) {}
  }

  function performTap(el, useNativeFallback) {
    if (!el || !isVisibleClickable(el)) return false;
    var r = el.getBoundingClientRect();
    var jx = (Math.random() - 0.5) * Math.min(8, r.width * 0.14);
    var jy = (Math.random() - 0.5) * Math.min(6, r.height * 0.14);
    var cx = Math.max(2, Math.min(window.innerWidth - 2, r.left + r.width / 2 + jx));
    var cy = Math.max(2, Math.min(window.innerHeight - 2, r.top + r.height / 2 + jy));
    if (!blackoutOn) showTapRing(cx, cy);

    // לחיצת אנדרואיד אמיתית ישירות על ה-WebView (עובדת גם מתחת לשכבת ההחשכה החיצונית בלי להעיר אותה)
    var canNative = useNativeFallback && isProfileForeground() && (!blackoutOn || hasNativeDim) &&
      window.CotkAccounts && typeof window.CotkAccounts.tap === 'function' &&
      window.innerWidth > 0 && window.innerHeight > 0;
    if (canNative) {
      try {
        var hit = document.elementFromPoint(cx, cy);
        var clear = !hit || hit === el || el.contains(hit) || (hit.contains && hit.contains(el));
        if (clear && !(hit && hit.closest && hit.closest('[data-cotkhp]'))) {
          ignoreTouchUntil = Date.now() + 300;
          window.CotkAccounts.tap(cx / window.innerWidth, cy / window.innerHeight);
          return true;
        }
      } catch (e) {}
    }

    var clicked = false;
    try {
      var evOpts = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0 };
      try { el.dispatchEvent(new PointerEvent('pointerdown', evOpts)); } catch (e1) {}
      try { el.dispatchEvent(new MouseEvent('mousedown', evOpts)); } catch (e2) {}
      try { el.dispatchEvent(new PointerEvent('pointerup', evOpts)); } catch (e3) {}
      try { el.dispatchEvent(new MouseEvent('mouseup', evOpts)); } catch (e4) {}
      if (typeof el.click === 'function') {
        el.click();
        clicked = true;
      } else {
        el.dispatchEvent(new MouseEvent('click', evOpts));
        clicked = true;
      }
    } catch (e5) {}

    if (!clicked || useNativeFallback) {
      try {
        var fk = getFiberKey(el);
        var p = fk && el[fk] && (el[fk].memoizedProps || el[fk].pendingProps);
        if (p && typeof p.onClick === 'function') {
          p.onClick({ preventDefault: function () {}, stopPropagation: function () {}, target: el, currentTarget: el });
          clicked = true;
        }
      } catch (e6) {}
    }
    return clicked;
  }

  // ── קליטת הודעות "מציאה נדירה" בזמן קרב (לצירוף לסבב הנוכחי) ──
  function scanRareDropBanner() {
    try {
      var appRoot = document.getElementById('root') || document.body;
      if (!appRoot) return;
      var full = appRoot.textContent || '';
      if (full.indexOf('מציאה נדירה') === -1 && full.indexOf('ציוד מיוחד') === -1 && full.indexOf('חפץ נדיר') === -1) return;
      var nodes = appRoot.querySelectorAll('div, span');
      var maxN = Math.min(nodes.length, 600);
      for (var i = 0; i < maxN; i++) {
        var el = nodes[i];
        if (!el || (el.closest && el.closest('[data-cotkhp]'))) continue;
        var tc = (el.textContent || '').replace(/[\u200e\u200f\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();
        if (tc.length < 8 || tc.length > 120) continue;
        if (tc.indexOf('מציאה נדירה') === -1 && tc.indexOf('חפץ נדיר') === -1) continue;
        var cleaned = tc.replace(/^מציאה נדירה\s*[:\-–—]?\s*/, '').replace(/^מצאת\s+/, '').trim();
        if (cleaned.length >= 2 && cleaned.length <= 80 && battleRareFinds.indexOf(cleaned) === -1) {
          battleRareFinds.push(cleaned);
          saveAutoPersist(true);
        }
        break;
      }
    } catch (e) {}
  }

  // ── ניתוח מלא של מסך הניצחון: זמן קרב, אויב, ניסיון, זהב, שלל נוסף וציוד מיוחד ──
  var VIC_NOISE_RE = /^(?:ניצחון!?|victory!?|שלל(?:\s+[\u0590-\u05FF\s]{1,24})?|אסוף(?:\s+את)?\s+השלל.*|הילחם שוב|אוטומט|auto|afk|ביטול|המשך|סגור|שופר.*|מתוכם.*|מתכונת\s+הזהב.*|בונוס.*|עלית\s+לרמה.*|רמה\s*\d+.*|level\s*\d+.*|ציוד\s+שנמצא:?|ציוד\s+חדש:?|ציוד\s+מיוחד:?|שלל\s+מיוחד:?|חפצים\s+שנמצאו:?|מציאה\s+נדירה:?|טוען.*|loading.*|[✨✦✧◆♦★☆•·.\-–—…]+)$/i;
  var VIC_PURE_NUM_RE = /^[+\-]?\s*\d[\d,]*(?:\.\d+)?\s*(?:[kKmMbB]|אלף|מיליון)?$/;
  var VIC_PCT_RE = /^[\s()\[\]+\-]*\d+(?:[.,]\d+)?\s*%[\s()\[\]]*$/;
  var VIC_XP_LBL_RE = /^(?:נקודות\s*)?(?:ניסיון|xp|exp|experience)$/i;
  var VIC_GOLD_LBL_RE = /^(?:זהב|gold|מטבעות)$/i;
  var VIC_GEAR_KW_RE = /ציוד|חפץ|נדיר|אפי|אגדי|מיתי|עתיק|ייחודי|סט|נשק|שריון|חרב|גרזן|קשת|מטה|מגן|קסדה|מגפיים|כפפות|טבעת|שרשרת|תליון|חגורה|גלימה|מגילה|מפתח|תיבת\s+אוצר|אבן|רליק|שריד|תכשיט|כובע|מכנס|rare|epic|legendary|mythic|unique|weapon|armor|ring|amulet|helm|shield|boots|gloves|scroll|relic|equipment|item/i;
  var VIC_LOADING_RE = /[•·]{3}|\.{3}|…|טוען|loading/i;
  var VIC_DEFEATED_LINE_RE = /(?:^|\s)(?:הובסו|הובס|נוצחו|נוצח|defeated)(?:[\s!.,:]|$)/i;
  var VIC_TIME_LINE_RE = /^(?:זמן הקרב|battle time)(?:[\s:：]|$)/i;
  var VIC_FROM_LINE_RE = /^מתוכם(?:[\s:：]|$)/i;
  var VIC_PENALTY_RE = /(?:ניצחת\s+לפני|לפני\s+\d+\s*(?:דקות|דקה|שניות|שנייה|שניה)\s*מהיוזמה|הפרס\s+כמו\s+ב|תגמול\s+כמו\s+ב|won\s+before\s+\d+|reward\s+(?:like|capped))/i;

  function parseVictoryLoot(container, previewOnly) {
    var raw = '';
    try {
      raw = (typeof container.innerText === 'string' && container.innerText) ? container.innerText : (container.textContent || '');
    } catch (e) {
      raw = (container && container.textContent) || '';
    }
    raw = raw.replace(/\u00a0/g, ' ').replace(/[\u200e\u200f]/g, '');
    if (!previewOnly) {
      lsSet('autovicraw', { t: Date.now(), text: raw.slice(0, 1400) });
    }

    var vicDiffHint = '';
    if (MEGA_WORDS_RE.test(raw) || /הפרס\s+כמו\s+בגיהי?נום/i.test(raw)) vicDiffHint = DIFF_MEGA;
    else if (HELL_BADGE_RE.test(raw)) vicDiffHint = DIFF_HELL;
    else if (NIGHT_BADGE_RE.test(raw)) vicDiffHint = DIFF_NIGHT;

    var out = {
      enemyBase: '',
      diffHint: vicDiffHint,
      dur: 0,
      xp: 0,
      gold: 0,
      other: {},
      items: [],
      isLoading: VIC_LOADING_RE.test(raw),
      raw: raw.slice(0, 900)
    };

    // חילוץ שם אויב מהשורה "<שם> הובסו / הובס"
    var defM = raw.match(/(?:^|[\n\r])\s*([^\n\r]{2,42}?)\s+(?:הובסו|הובס|נוצחו|נוצח|defeated)(?:[\s!.,:\n\r]|$)/i);
    if (defM) {
      var candEnemy = cleanEncounterTitle(defM[1].replace(/[•·✨✦✧◆♦★☆]/g, ' ').trim());
      if (candEnemy.length >= 2 && candEnemy.length <= 40 && !/ניצחון|שלל/.test(candEnemy)) {
        out.enemyBase = candEnemy;
      }
    }

    // חילוץ זמן הקרב (זמן הקרב: 00:41 או 01:02:15)
    var tmM = raw.match(/(?:זמן הקרב|battle time)\s*:?\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})/i) ||
              raw.match(/\b(?:(\d{1,2}):)?(\d{2}):(\d{2})\b/);
    if (tmM) {
      var hh = tmM[1] ? parseInt(tmM[1], 10) : 0;
      var mm = parseInt(tmM[2], 10) || 0;
      var ss = parseInt(tmM[3], 10) || 0;
      out.dur = hh * 3600 + mm * 60 + ss;
    }

    // פירוק שורות וניקוי שורות בונוס ("מתוכם ..."), זמן קרב, כותרת ניצחון ואחוזים
    var rawLines = raw.split(/[\n\r]+/);
    var lines = [];
    for (var i = 0; i < rawLines.length; i++) {
      var ln = rawLines[i].replace(/[•·✨✦✧◆♦★☆…]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!ln) continue;
      if (VIC_FROM_LINE_RE.test(ln)) continue;
      if (VIC_TIME_LINE_RE.test(ln)) continue;
      if (VIC_PENALTY_RE.test(ln)) continue;
      if (VIC_DEFEATED_LINE_RE.test(ln) && ln.length < 52) continue;
      if (VIC_PCT_RE.test(ln)) continue;
      if (VIC_NOISE_RE.test(ln)) continue;
      lines.push(ln);
    }

    var pendNum = null;
    var pendLbl = '';

    function assignLoot(lbl, val) {
      var cl = cleanLabel(lbl);
      val = Math.round(Math.abs(val || 0));
      if (!cl || val <= 0) return false;
      if (VIC_XP_LBL_RE.test(cl) || XP_RE.test(cl)) {
        if (!out.xp) out.xp = val;
        return true;
      }
      if (VIC_GOLD_LBL_RE.test(cl) || GOLD_RE.test(cl)) {
        if (!out.gold) out.gold = val;
        return true;
      }
      out.other[cl] = (out.other[cl] || 0) + val;
      return true;
    }

    function addSpecialItem(txt, fromExplicit) {
      var c = String(txt || '').replace(/[•·✨✦✧◆♦★☆…]/g, ' ').replace(/\s+/g, ' ').trim();
      if (c.length < 2 || c.length > 85) return;
      if (VIC_NOISE_RE.test(c) || VIC_PCT_RE.test(c) || VIC_PURE_NUM_RE.test(c)) return;
      if (VIC_TIME_LINE_RE.test(c) || VIC_DEFEATED_LINE_RE.test(c) || VIC_FROM_LINE_RE.test(c) || VIC_PENALTY_RE.test(c)) return;
      if (VIC_XP_LBL_RE.test(c) || VIC_GOLD_LBL_RE.test(c)) return;
      if (/\(\s*[+\-]?\d+(?:\.\d+)?%\s*\)/.test(c) && !VIC_GEAR_KW_RE.test(c)) return;
      if (/^(?:קופסאות מתנה|יהלומי יצירה|יהלומים ירוקים|יהלומים|שיקויים|שיקויים שהוצאו|קרבות|זמן הקרב|בונוסים?)$/i.test(c)) return;
      if (!/[A-Za-z\u0590-\u05FF]/.test(c)) return;
      if (!fromExplicit && !VIC_GEAR_KW_RE.test(c) && c.length < 4) return;
      if (out.items.indexOf(c) === -1) out.items.push(c);
    }

    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      var isNum = VIC_PURE_NUM_RE.test(line);
      if (isNum) {
        var nv = toNum(line);
        if (pendLbl) {
          assignLoot(pendLbl, nv);
          pendLbl = '';
        } else {
          pendNum = nv;
        }
        continue;
      }

      var numStartM = line.match(/^[+\-]?\s*(\d[\d,]*(?:\.\d+)?\s*(?:[kKmM]\b|אלף|מיליון)?)\s+([^\d%].+)$/);
      var numEndM = !numStartM && line.match(/^([^\d%]+?)\s*[:：]?\s*[+\-]?\s*(\d[\d,]*(?:\.\d+)?\s*(?:[kKmM]\b|אלף|מיליון)?)$/);
      if (numStartM && !VIC_GEAR_KW_RE.test(line)) {
        if (pendLbl) { addSpecialItem(pendLbl); pendLbl = ''; }
        pendNum = null;
        assignLoot(numStartM[2], toNum(numStartM[1]));
        continue;
      }
      if (numEndM && !VIC_GEAR_KW_RE.test(line)) {
        if (pendLbl) { addSpecialItem(pendLbl); pendLbl = ''; }
        pendNum = null;
        assignLoot(numEndM[1], toNum(numEndM[2]));
        continue;
      }

      if (pendNum !== null) {
        if (VIC_GEAR_KW_RE.test(line)) {
          addSpecialItem(line + (pendNum > 1 ? ' ×' + pendNum : ''), true);
        } else {
          assignLoot(line, pendNum);
        }
        pendNum = null;
        continue;
      }

      if (pendLbl) {
        addSpecialItem(pendLbl);
        pendLbl = '';
      }

      if (VIC_GEAR_KW_RE.test(line)) {
        addSpecialItem(line, true);
      } else {
        pendLbl = line;
      }
    }
    if (pendLbl) addSpecialItem(pendLbl);

    // סריקה משלימה של תגיות title / alt של חפצי ציוד בתוך חלון הניצחון
    if (!previewOnly) {
      try {
        if (container && container.querySelectorAll) {
          var titled = container.querySelectorAll('[title], img[alt]');
          for (var ti = 0; ti < Math.min(titled.length, 40); ti++) {
            var attr = (titled[ti].getAttribute('title') || titled[ti].getAttribute('alt') || '').trim();
            if (attr && VIC_GEAR_KW_RE.test(attr)) addSpecialItem(attr, true);
          }
        }
      } catch (e2) {}
    }

    // צירוף מציאות נדירות שנקלטו במהלך הקרב
    for (var ri = 0; ri < battleRareFinds.length; ri++) {
      addSpecialItem(battleRareFinds[ri], true);
    }

    return out;
  }

  function resolveRoundSource(parsed) {
    var livePageDiff = '';
    if (!(parsed && parsed.diffHint)) {
      var pgD = detectDifficultyFromUrl() || detectDifficultyFromObj(lastBsObj) || lastBsCtxDiff || scanDifficultyNearBar(null);
      if (pgD && pgD !== DIFF_NORM) livePageDiff = pgD;
    }
    var recentBattleDiff = (battle && (Date.now() - battle.last) < 600000 && battle.diff) ? battle.diff : '';
    var diff = (parsed && parsed.diffHint) ||
      livePageDiff ||
      (recentBattleDiff && recentBattleDiff !== DIFF_NORM ? recentBattleDiff : '') ||
      (diffCacheVal && diffCacheVal !== DIFF_NORM ? diffCacheVal : '') ||
      recentBattleDiff || DIFF_NORM;
    if (parsed.enemyBase && goodName(parsed.enemyBase)) {
      return aliasOf(parsed.enemyBase + ' (' + diff + ')');
    }
    if (battle && battle.sig && (Date.now() - battle.last) < 600000) {
      return aliasOf(battle.sig);
    }
    var topT = readTopEncounterTitle(false);
    if (topT && goodName(topT)) return aliasOf(topT + ' (' + diff + ')');
    return 'לא ידוע';
  }

  function recordVictoryRound(vic) {
    if (!vic || !vic.container) return null;
    if (vic.sig && vic.sig === lastLoggedVicSig) return null;
    var parsed = parseVictoryLoot(vic.container, false);
    var now = Date.now();
    var wallDur = roundStartAt > 0 ? Math.max(1, Math.round((now - roundStartAt) / 1000)) : 0;
    var dur = parsed.dur > 0 ? parsed.dur : wallDur;
    var src = resolveRoundSource(parsed);

    var rounds = lsGet('autorounds', []);
    var cycSec = 0;
    if (rounds.length) {
      var prev = rounds[rounds.length - 1];
      if (now - prev.t < 15000 && prev.xp === parsed.xp && prev.gold === parsed.gold && prev.dur === dur && (parsed.xp > 0 || parsed.gold > 0)) {
        lastLoggedVicSig = vic.sig;
        return null;
      }
      var gapSec = Math.round((now - prev.t) / 1000);
      var maxGap = Math.max(600, dur * 3 + 180);
      if (prev.src === src && gapSec >= Math.max(1, dur) && gapSec <= maxGap) {
        cycSec = gapSec;
      }
    }

    autoLoggedCount++;
    var rec = {
      id: now.toString(36) + Math.random().toString(36).slice(2, 6),
      sid: autoSessionId || 'auto',
      num: autoLoggedCount,
      mult: autoCfg.mult || 1,
      t: now,
      src: src,
      dur: dur,
      wall: wallDur,
      cyc: cycSec,
      xp: parsed.xp || 0,
      gold: parsed.gold || 0,
      other: parsed.other || {},
      items: parsed.items || []
    };
    rounds.push(rec);
    lsSet('autorounds', rounds.slice(-MAX_ROUNDS_LOG));
    lastLoggedVicSig = vic.sig;
    battleRareFinds = [];
    roundStartAt = 0;

    if (rec.items.length > 0) {
      toast('\u2728 נפל ציוד/מציאה מיוחדת: ' + rec.items.join(' · '), 5000);
    }
    return rec;
  }

  function findVictoryScreen() {
    var btns = getCandidateButtons();
    var autoBtn = null;
    for (var i = 0; i < btns.length; i++) {
      var t = normBtnTxt(btns[i]);
      if (/^(?:אוטומט|auto)$/i.test(t)) {
        autoBtn = btns[i];
        break;
      }
    }
    if (!autoBtn) return null;

    var container = null;
    for (var up = 0, n = autoBtn.parentElement; n && n !== document.body && up < 14; up++, n = n.parentElement) {
      var tc = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (tc.length > 6000) break;
      if (/ניצחון|victory/i.test(tc)) {
        container = n;
        if (/זמן הקרב|battle time|ניסיון|זהב/i.test(tc)) break;
      }
    }
    if (!container) return null;

    var cText = (container.textContent || '').replace(/\s+/g, ' ').trim();
    var hasVictory = /ניצחון|victory/i.test(cText);
    var hasTime = /זמן הקרב|battle time|\b\d{1,2}:\d{2}\b/i.test(cText);
    var hasOtherBtn = /הילחם שוב|AFK|אסוף את השלל|fight again/i.test(cText);
    var preview = parseVictoryLoot(container, true);
    var isLoading = preview.isLoading;
    var hasLoadedLoot = (preview.xp > 0 || preview.gold > 0 || Object.keys(preview.other).length > 0 || preview.items.length > 0);
    var ready = hasVictory && hasTime && hasOtherBtn && !isLoading && hasLoadedLoot;

    return {
      btn: autoBtn,
      container: container,
      ready: ready,
      isLoading: isLoading,
      hasLoadedLoot: hasLoadedLoot,
      sig: cText.slice(0, 1200)
    };
  }

  function findCountPickerBtn(mult) {
    var btns = getCandidateButtons();
    var hasCancel = false;
    var hasOtherMult = false;
    var targetBtn = null;
    var targetRe = new RegExp('(?:^|\\s)(?:[x×✕✖⨯*]\\s*' + mult + '|' + mult + '\\s*[x×✕✖⨯*])(?:\\s|$)', 'i');
    var anyMultRe = /(?:^|\s)(?:[x×✕✖⨯*]\s*(?:1|5|60)|(?:1|5|60)\s*[x×✕✖⨯*])(?:\s|$)/i;

    for (var i = 0; i < btns.length; i++) {
      var el = btns[i];
      var r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * 0.4) continue;
      var t = normBtnTxt(el);
      if (/^(?:ביטול|cancel)$/i.test(t)) hasCancel = true;
      else if (anyMultRe.test(t)) {
        if (targetRe.test(t)) targetBtn = el;
        else hasOtherMult = true;
      }
    }
    return (targetBtn && (hasCancel || hasOtherMult)) ? targetBtn : null;
  }

  function hasDefeatScreen() {
    var btns = getCandidateButtons();
    for (var i = 0; i < btns.length; i++) {
      var t = normBtnTxt(btns[i]);
      if (!/הילחם שוב|חזור|אסוף|נסה שוב|אישור|ok|retry|return/i.test(t)) continue;
      var p = btns[i].parentElement;
      for (var up = 0, n = p; n && n !== document.body && up < 5; up++, n = n.parentElement) {
        var tc = n.textContent || '';
        if (tc.length > 1500) break;
        if (/שידור/.test(tc)) continue;
        if (/(?:^|\s)(?:תבוסה!?|הובסת!?|defeat!?)(?:\s|$)/i.test(tc) && !/ניצחון|victory/i.test(tc)) return true;
      }
    }
    return false;
  }

  function dumpAutoDebug() {
    var btns = getCandidateButtons();
    var list = [];
    for (var i = 0; i < Math.min(btns.length, 30); i++) {
      var r = btns[i].getBoundingClientRect();
      list.push({
        tag: btns[i].tagName,
        raw: (btns[i].textContent || '').trim().slice(0, 40),
        norm: normBtnTxt(btns[i]),
        top: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
        rc: hasReactClick(btns[i])
      });
    }
    var vic = findVictoryScreen();
    var cnt = findCountPickerBtn(autoCfg.mult);
    return JSON.stringify({
      version: VERSION,
      autoRun: autoRun,
      autoState: autoState,
      autoStatus: autoStatus,
      savedState: lsGet('autostate', null),
      roundsCount: lsGet('autorounds', []).length,
      mult: autoCfg.mult,
      victoryFound: !!vic,
      victoryReady: !!(vic && vic.ready),
      victoryParsed: vic ? parseVictoryLoot(vic.container) : null,
      countBtnFound: !!cnt,
      defeatFound: hasDefeatScreen(),
      buttons: list
    }, null, 1);
  }

  function filterAutoRounds(all) {
    if (autoLogFilter === 'session') {
      var sid = autoSessionId || (all.length ? all[all.length - 1].sid : '');
      return sid ? all.filter(function (r) { return r.sid === sid; }) : [];
    }
    if (autoLogFilter === 'gear') {
      return all.filter(function (r) { return r.items && r.items.length > 0; });
    }
    return all;
  }

  // חישוב זמן סבב אמיתי (כולל טעינה והלחיצות בין סבבים רצופים של האוטומט)
  function computeEffectiveCycles(list) {
    var sorted = list.slice().sort(byT);
    var map = {};
    var overheadByKey = {};

    for (var i = 0; i < sorted.length; i++) {
      var r = sorted[i];
      var dur = Math.max(1, r.dur || r.wall || 0);
      var key = r.src || 'לא ידוע';
      var cyc = 0;
      if (r.cyc && r.cyc >= dur) {
        cyc = r.cyc;
      } else if (i > 0) {
        var prev = sorted[i - 1];
        var pKey = prev.src || 'לא ידוע';
        var gap = Math.round(((r.t || 0) - (prev.t || 0)) / 1000);
        var maxGap = Math.max(600, dur * 3 + 180);
        if (pKey === key && gap >= dur && gap <= maxGap) {
          cyc = gap;
        }
      }
      if (cyc > 0) {
        map[r.id] = cyc;
        if (!overheadByKey[key]) overheadByKey[key] = { sum: 0, n: 0 };
        overheadByKey[key].sum += Math.max(0, cyc - dur);
        overheadByKey[key].n++;
      }
    }

    for (var j = 0; j < sorted.length; j++) {
      var r2 = sorted[j];
      if (map[r2.id]) continue;
      var dur2 = Math.max(1, r2.dur || r2.wall || 0);
      var key2 = r2.src || 'לא ידוע';
      var oh = overheadByKey[key2];
      if (oh && oh.n > 0) {
        map[r2.id] = Math.round(dur2 + oh.sum / oh.n);
      } else if (r2.wall && r2.wall >= dur2 && r2.wall <= Math.max(600, dur2 * 3 + 180)) {
        map[r2.id] = r2.wall;
      } else {
        map[r2.id] = dur2;
      }
    }
    return map;
  }

  function summarizeRounds(list, cycMap) {
    var cm = cycMap || computeEffectiveCycles(list);
    var s = { n: list.length, dur: 0, realDur: 0, xp: 0, gold: 0, other: {}, items: [] };
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var d = r.dur || r.wall || 0;
      s.dur += d;
      s.realDur += (cm[r.id] || d || 0);
      s.xp += r.xp || 0;
      s.gold += r.gold || 0;
      var oks = Object.keys(r.other || {});
      for (var j = 0; j < oks.length; j++) {
        s.other[oks[j]] = (s.other[oks[j]] || 0) + (r.other[oks[j]] || 0);
      }
      var its = r.items || [];
      for (var k = 0; k < its.length; k++) {
        s.items.push({ t: r.t, src: r.src, name: its[k] });
      }
    }
    return s;
  }

  // שליפת שיאי ה-AFK השמורים (מטבלת 📊) להשוואה ישירה מול האוטומט ×1
  function getBestAfkBenchmarks() {
    var gs = groups();
    if (!gs || !gs.length) return null;
    var bestXp = null, bestGold = null;
    for (var i = 0; i < gs.length; i++) {
      var g = gs[i];
      if (!g || g.dur <= 0) continue;
      var xRate = rate(g, 'xp');
      var gRate = rate(g, 'gold');
      if (xRate > 0 && (!bestXp || xRate > bestXp.rate)) {
        bestXp = { src: g.src, rate: xRate };
      }
      if (gRate > 0 && (!bestGold || gRate > bestGold.rate)) {
        bestGold = { src: g.src, rate: gRate };
      }
    }
    if (!bestXp && !bestGold) return null;
    return { xp: bestXp, gold: bestGold };
  }

  function formatCmpPct(autoVal, afkVal) {
    if (!afkVal || afkVal <= 0) return '';
    var pct = Math.round(((autoVal - afkVal) / afkVal) * 100);
    return (pct >= 0 ? '+' : '') + pct + '%';
  }

  function buildAfkCompareHtml(xpHr, goldHr, afkBench) {
    if (!afkBench) {
      return '<div class="cx-cmp" style="color:#999">\u2696\uFE0F להשוואה מול AFK: בצע ריצת AFK אחת שתישמר בטבלת \uD83D\uDCCA.</div>';
    }
    var lines = [];
    if (afkBench.xp && xpHr > 0) {
      var xWin = xpHr >= afkBench.xp.rate;
      var xPct = Math.round(Math.abs((xpHr - afkBench.xp.rate) / afkBench.xp.rate) * 100);
      lines.push('\u2696\uFE0F ניסיון מול AFK מוביל (' + formatSrcHtml(afkBench.xp.src) + ' · ' + fmtN(afkBench.xp.rate) + "/ש׳): " +
        (xWin
          ? ('<span class="cx-win">עדיף אוטומט ב-+' + xPct + '%</span>')
          : ('<span class="cx-lose">עדיף AFK ב-+' + Math.round(((afkBench.xp.rate - xpHr) / xpHr) * 100) + '%</span>')));
    }
    if (afkBench.gold && goldHr > 0) {
      var gWin = goldHr >= afkBench.gold.rate;
      var gPct = Math.round(Math.abs((goldHr - afkBench.gold.rate) / afkBench.gold.rate) * 100);
      lines.push('\u2696\uFE0F זהב מול AFK מוביל (' + formatSrcHtml(afkBench.gold.src) + ' · ' + fmtN(afkBench.gold.rate) + "/ש׳): " +
        (gWin
          ? ('<span class="cx-win">עדיף אוטומט ב-+' + gPct + '%</span>')
          : ('<span class="cx-lose">עדיף AFK ב-+' + Math.round(((afkBench.gold.rate - goldHr) / goldHr) * 100) + '%</span>')));
    }
    return lines.length ? ('<div class="cx-cmp">' + lines.join('<br>') + '</div>') : '';
  }

  // קיבוץ סבבי האוטומט לפי יצור ודרגה – כמו טבלת ה-AFK
  function groupAutoRounds(list, cycMap) {
    var cm = cycMap || computeEffectiveCycles(list);
    var map = {}, arr = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var src = r.src || 'לא ידוע';
      var g = map[src];
      if (!g) {
        g = map[src] = {
          key: src, src: src, n: 0,
          dur: 0, realDur: 0, xp: 0, gold: 0, other: {}, items: 0, last: 0
        };
        arr.push(g);
      }
      var d = r.dur || r.wall || 0;
      g.n++;
      g.dur += d;
      g.realDur += (cm[r.id] || d || 0);
      g.xp += r.xp || 0;
      g.gold += r.gold || 0;
      if (r.t > g.last) g.last = r.t;
      if (r.items && r.items.length) g.items += r.items.length;
      var oks = Object.keys(r.other || {});
      for (var j = 0; j < oks.length; j++) {
        g.other[oks[j]] = (g.other[oks[j]] || 0) + (r.other[oks[j]] || 0);
      }
    }
    for (var m = 0; m < arr.length; m++) {
      var x = arr[m];
      var basis = x.realDur > 0 ? x.realDur : x.dur;
      x.avgDur = x.n > 0 ? x.dur / x.n : 0;
      x.avgReal = x.n > 0 ? basis / x.n : 0;
      x.runsHr = basis > 0 ? (x.n / basis * 3600) : 0;
      x.xpHr = basis > 0 ? (x.xp / basis * 3600) : 0;
      x.goldHr = basis > 0 ? (x.gold / basis * 3600) : 0;
      x.avgXp = x.n > 0 ? x.xp / x.n : 0;
      x.avgGold = x.n > 0 ? x.gold / x.n : 0;
    }
    arr.sort(function (a, b) {
      if (autoLogSort === 'gold') return b.goldHr - a.goldHr;
      if (autoLogSort === 'dur') return a.avgReal - b.avgReal;
      return b.xpHr - a.xpHr;
    });
    return arr;
  }

  function formatGroupedItems(items, maxDistinct) {
    var order = [], counts = {};
    for (var i = 0; i < items.length; i++) {
      var nm = items[i] && items[i].name ? items[i].name : String(items[i] || '');
      if (!nm) continue;
      if (!(nm in counts)) { counts[nm] = 0; order.push(nm); }
      counts[nm]++;
    }
    var lim = maxDistinct || 12;
    var shown = order.slice(-lim).map(function (nm) {
      return counts[nm] > 1 ? (nm + ' ×' + counts[nm]) : nm;
    });
    return shown.join(', ');
  }

  // ניקוי חד-פעמי: הסרת ריצות ידניות ישנות והודעות פרס מופחת שנרשמו בטעות כציוד מיוחד
  (function cleanLegacyRounds() {
    try {
      var rounds = lsGet('autorounds', []);
      if (!Array.isArray(rounds) || !rounds.length) return;
      var changed = false;
      var cleaned = [];
      for (var i = 0; i < rounds.length; i++) {
        var r = rounds[i];
        if (!r || r.man) { changed = true; continue; }
        if (Array.isArray(r.items) && r.items.length) {
          var hadMegaPenalty = false;
          var kept = [];
          for (var j = 0; j < r.items.length; j++) {
            var it = String(r.items[j] || '');
            if (VIC_PENALTY_RE.test(it)) {
              changed = true;
              if (/הפרס\s+כמו\s+בגיהי?נום/i.test(it)) hadMegaPenalty = true;
            } else {
              kept.push(it);
            }
          }
          if (kept.length !== r.items.length) {
            r.items = kept;
            if (hadMegaPenalty && typeof r.src === 'string' && /\(רגיל\)$/.test(r.src)) {
              r.src = r.src.replace(/\(רגיל\)$/, '(' + DIFF_MEGA + ')');
            }
          }
        }
        cleaned.push(r);
      }
      if (changed) lsSet('autorounds', cleaned);
    } catch (e) {}
  })();

  function formatRoundsTextExport(list) {
    var cm = computeEffectiveCycles(list);
    var sum = summarizeRounds(list, cm);
    var basis = sum.realDur > 0 ? sum.realDur : sum.dur;
    var xpHrVal = basis > 0 ? (sum.xp / basis * 3600) : 0;
    var goldHrVal = basis > 0 ? (sum.gold / basis * 3600) : 0;
    var rGroups = groupAutoRounds(list, cm);
    var afkBench = getBestAfkBenchmarks();
    var out = [];
    out.push('=== יומן סבבים אוטומט COTK (v' + VERSION + ') ===');
    out.push('סבבים: ' + sum.n + ' | זמן בפועל: ' + fmtDurSec(basis) +
      (sum.n ? (' (ממוצע ' + fmtDurSec(basis / sum.n) + '/סבב · קרב נטו ' + fmtDurSec(sum.dur / sum.n) + ')') : ''));
    out.push('אם משאירים לשעה בפועל: ' + (basis > 0 ? (Math.round(sum.n / basis * 3600) + ' ריצות/ש׳ · ' + fmtN(xpHrVal) + ' ניסיון/ש׳ · ' + fmtN(goldHrVal) + ' זהב/ש׳') : '0'));
    out.push('סה״כ: ' + fmtN(sum.xp) + ' ניסיון · ' + fmtN(sum.gold) + ' זהב');
    if (afkBench && afkBench.xp && xpHrVal > 0) {
      out.push('השוואת ניסיון מול AFK מוביל (' + afkBench.xp.src + ' · ' + fmtN(afkBench.xp.rate) + '/ש׳): ' + formatCmpPct(xpHrVal, afkBench.xp.rate));
    }
    if (afkBench && afkBench.gold && goldHrVal > 0) {
      out.push('השוואת זהב מול AFK מוביל (' + afkBench.gold.src + ' · ' + fmtN(afkBench.gold.rate) + '/ש׳): ' + formatCmpPct(goldHrVal, afkBench.gold.rate));
    }
    var oks = Object.keys(sum.other);
    if (oks.length) {
      out.push('שלל נוסף: ' + oks.map(function (k) {
        var perHr = basis > 0 ? (' (' + fmtN(sum.other[k] / basis * 3600) + '/ש׳)') : '';
        return k + ': ' + fmtN(sum.other[k]) + perHr;
      }).join(' · '));
    }
    if (sum.items.length) {
      out.push('ציוד מיוחד/מציאות (' + sum.items.length + '): ' + formatGroupedItems(sum.items, 30));
    }
    if (rGroups.length) {
      out.push('');
      out.push('--- ממוצע לפי יצור (לשעה בפועל) ---');
      rGroups.forEach(function (g) {
        var cmpStr = (afkBench && afkBench.xp && g.xpHr > 0) ? (' | מול AFK: ' + formatCmpPct(g.xpHr, afkBench.xp.rate)) : '';
        out.push(g.src + ' (' + g.n + ') | ממוצע ' + fmtDurSec(g.avgReal) + '/סבב (קרב ' + fmtDurSec(g.avgDur) + ') | ' +
          Math.round(g.runsHr) + ' ריצות/ש׳ | ' + fmtN(g.xpHr) + ' ניסיון/ש׳ | ' + fmtN(g.goldHr) + ' זהב/ש׳' + cmpStr);
      });
    }
    out.push('');
    list.slice().reverse().forEach(function (r, idx) {
      var numLbl = '#' + (r.num > 0 ? r.num : (list.length - idx));
      var cSec = cm[r.id] || r.dur || 0;
      var durTxt = cSec > (r.dur || 0) + 1 ? (fmtDurSec(r.dur) + ' / סבב ' + fmtDurSec(cSec)) : fmtDurSec(r.dur);
      var line = numLbl + ' | ' + fmtDate(r.t) + ' | ' + (r.src || 'לא ידוע') + ' | זמן ' + durTxt +
        ' | +' + fmtN(r.xp) + ' ניסיון | +' + fmtN(r.gold) + ' זהב';
      var rOks = Object.keys(r.other || {});
      if (rOks.length) line += ' | ' + rOks.map(function (k) { return fmtN(r.other[k]) + ' ' + k; }).join(', ');
      if (r.items && r.items.length) line += ' | ציוד מיוחד: ' + r.items.join(', ');
      out.push(line);
    });
    return out.join('\n');
  }

  function updateAutoUi() {
    var anyRun = autoRun || elixirRun;
    if (dock) {
      if (anyRun) dock.classList.add('autorun'); else dock.classList.remove('autorun');
    }
    if (dockAuto) {
      if (anyRun) {
        dockAuto.classList.add('run');
        dockAuto.textContent = '\u23F9\uFE0F';
        dockAuto.title = elixirRun ? 'עצור שתיית שיקויים' : 'עצור מסלול לחיצות';
      } else {
        dockAuto.classList.remove('run');
        dockAuto.textContent = '\u25B6\uFE0F';
        dockAuto.title = 'מסלול לחיצות, שיקויים ויומן סבבים';
      }
    }
    if (elixirRun) {
      var remStr = elixirBagRem >= 0 ? (' · נותרו ~' + elixirBagRem.toLocaleString()) : '';
      autoBadgeTxt.textContent = '\uD83E\uDDEA ' + elixirStatus + ' · נשתו: ' + elixirDrunk.toLocaleString() + remStr;
      autoBadge.style.display = 'flex';
    } else if (autoRun) {
      var limStr = autoCfg.limit > 0 ? '/' + autoCfg.limit : '';
      autoBadgeTxt.textContent = '\u25B6\uFE0F ' + autoStatus + ' · סבבים: ' + autoCycles + limStr;
      autoBadge.style.display = 'flex';
    } else {
      autoBadge.style.display = 'none';
    }
    if (blackoutOn) updateBlackoutText();
    if (autoOpen) renderAuto();
  }

  function renderAuto() {
    var allRounds = lsGet('autorounds', []);
    var gearTotal = 0;
    for (var gi = 0; gi < allRounds.length; gi++) {
      if (allRounds[gi].items && allRounds[gi].items.length) gearTotal++;
    }

    var h = '<div class="cx-h"><b>\u25B6\uFE0F מסלול לחיצות ויומן סבבים (v' + VERSION + ')</b><span class="cx-x" data-a="autoclose">\u2715</span></div>';
    h += '<div class="cx-tabs">' +
      '<span class="cx-tab' + (autoTab === 'ctrl' ? ' on' : '') + '" data-a="atab" data-v="ctrl">\u2699\uFE0F קרבות</span>' +
      '<span class="cx-tab' + (autoTab === 'elixir' ? ' on' : '') + '" data-a="atab" data-v="elixir">\uD83E\uDDEA שיקויים</span>' +
      '<span class="cx-tab' + (autoTab === 'log' ? ' on' : '') + '" data-a="atab" data-v="log">\uD83D\uDCCB יומן (' + allRounds.length + ')</span>' +
      '</div>';

    if (autoTab === 'elixir') {
      var liveMod = findElixirModal();
      var liveSlot = liveMod ? null : findElixirSlot();
      var liveElixSee = liveMod
        ? ('חלון שיקוי ההתעלות פתוח (' + (liveMod.bagCount >= 0 ? (liveMod.bagCount.toLocaleString() + ' בתרמיל') : liveMod.stage) + ') \u2705')
        : (liveSlot
          ? 'שיקוי ההתעלות זוהה בתרמיל \u2705'
          : ((elixirHeroImg || elixirTileImg)
            ? 'פתח את התרמיל (או את שיקוי ההתעלות)'
            : 'פתח פעם אחת את שיקוי ההתעלות בתרמיל לזיהוי אוטומטי'));
      var elixLimStr = elixirCfg.limit > 0 ? (' / ' + elixirCfg.limit.toLocaleString()) : '';
      var elixBagStr = elixirBagRem >= 0 ? (' · <b>נותרו:</b> ~' + elixirBagRem.toLocaleString()) : '';

      h += '<div class="cx-st"><b>מסלול:</b> שיקוי ההתעלות \u2190 <b>מקסימום \u00D750</b> \u2190 <b>שתה \u00D750</b> \u2190 <b>כן, לשתות</b> \u2190 <b>סגור</b> (עד שנגמר)<br>' +
        '<b>מצב:</b> ' + esc(elixirStatus) + ' · <b>נשתו:</b> ' + elixirDrunk.toLocaleString() + elixLimStr + elixBagStr + '<br>' +
        '<b>מזהה כרגע על המסך:</b> ' + esc(liveElixSee) + '</div>';

      h += '<div class="cx-row"><span class="cx-lbl">מהירות לחיצות:</span>';
      [[250, 'מהיר'], [450, 'רגיל'], [800, 'איטי']].forEach(function (sp) {
        h += '<span class="cx-opt' + (elixirCfg.stepMs === sp[0] ? ' on' : '') + '" data-a="esp" data-v="' + sp[0] + '">' + sp[1] + '</span>';
      });
      h += '</div>';

      h += '<div class="cx-row"><span class="cx-lbl">עצור אחרי:</span>';
      [[0, 'עד שנגמר'], [500, '500'], [1000, '1,000'], [5000, '5,000']].forEach(function (lm) {
        h += '<span class="cx-opt' + (elixirCfg.limit === lm[0] ? ' on' : '') + '" data-a="elim" data-v="' + lm[0] + '">' + lm[1] + '</span>';
      });
      h += '</div>';

      h += '<div class="cx-row"><span class="cx-lbl">החשכה אוטומטית:</span>';
      [[0, 'ידני בלבד'], [15, '15 שנ׳'], [30, '30 שנ׳'], [60, '60 שנ׳']].forEach(function (d) {
        h += '<span class="cx-opt' + (autoCfg.dimSec === d[0] ? ' on' : '') + '" data-a="adim" data-v="' + d[0] + '">' + d[1] + '</span>';
      });
      h += '</div>';

      h += '<div class="cx-row" style="margin-top:10px">';
      if (elixirRun) {
        h += '<span class="cx-stop" data-a="estop">\u23F9 עצור שתיית שיקויים</span>';
      } else {
        h += '<span class="cx-go" data-a="estart">\u25B6 התחל שתיית שיקויים</span>';
      }
      h += '<span class="cx-opt" data-a="adimnow">\uD83C\uDF19 החשך מסך</span>';
      h += '<span class="cx-opt" data-a="erst">אפס זיהוי</span>';
      h += '<span class="cx-opt" data-a="edbg">אבחון</span></div>';
      h += '<div class="cx-note">בטיחות: המערכת מוודאת בכל סבב שמדובר ב"שיקוי ההתעלות" (Elixir of Life) בלבד, ועוצרת אוטומטית ברגע שהשיקויים נגמרים בתרמיל.</div>';
      autoEl.innerHTML = h;
      return;
    }

    if (autoTab === 'log') {
      var filtered = filterAutoRounds(allRounds);
      var cycMap = computeEffectiveCycles(filtered);
      var sum = summarizeRounds(filtered, cycMap);
      var afkBench = getBestAfkBenchmarks();
      var sesCount = allRounds.filter(function (r) {
        var sid = autoSessionId || (allRounds.length ? allRounds[allRounds.length - 1].sid : '');
        return sid && r.sid === sid;
      }).length;

      h += '<div class="cx-row" style="margin-top:0">' +
        '<span class="cx-opt' + (autoLogFilter === 'all' ? ' on' : '') + '" data-a="alf" data-v="all">הכל (' + allRounds.length + ')</span>' +
        '<span class="cx-opt' + (autoLogFilter === 'session' ? ' on' : '') + '" data-a="alf" data-v="session">סשן אחרון (' + sesCount + ')</span>' +
        '<span class="cx-opt' + (autoLogFilter === 'gear' ? ' on' : '') + '" data-a="alf" data-v="gear">\u2728 ציוד מיוחד (' + gearTotal + ')</span>' +
        '</div>';

      if (!filtered.length) {
        h += '<div class="cx-note" style="font-size:12px;padding:12px 2px;color:#bbb">' +
          (allRounds.length
            ? 'אין סבבים התואמים לסינון הזה. לחץ על "הכל" לצפייה בכל הסבבים.'
            : 'עדיין לא תועדו סבבים. הפעל את מסלול האוטומט (\u00D7' + autoCfg.mult + ') וכאן יחושבו זמן הסבב, הרווח לשעה בפועל והשוואה ישירה מול ה-AFK הטוב ביותר.') +
          '</div>';
      } else {
        var basis = sum.realDur > 0 ? sum.realDur : sum.dur;
        var avgReal = sum.n > 0 ? Math.round(basis / sum.n) : 0;
        var avgBattle = sum.n > 0 ? Math.round(sum.dur / sum.n) : 0;
        var runsHr = basis > 0 ? Math.round(sum.n / basis * 3600) : 0;
        var xpHrVal = basis > 0 ? (sum.xp / basis * 3600) : 0;
        var goldHrVal = basis > 0 ? (sum.gold / basis * 3600) : 0;
        var oks = Object.keys(sum.other);

        h += '<div class="cx-sum">' +
          '<b>אם משאירים לשעה בפועל (' + sum.n + ' סבבים):</b> <b>' + runsHr + ' ריצות/ש׳</b> · ממוצע <b>' + fmtDurSec(avgReal) + '</b>/סבב' +
          (avgReal > avgBattle + 1 ? (' (קרב נטו ' + fmtDurSec(avgBattle) + ')') : '') + '<br>' +
          '\u2B50 ניסיון: <b>' + fmtN(xpHrVal) + "/ש׳</b> (סה״כ " + fmtN(sum.xp) + ') · \uD83E\uDE99 זהב: <b>' + fmtN(goldHrVal) + "/ש׳</b> (סה״כ " + fmtN(sum.gold) + ')';
        if (oks.length) {
          h += '<br>\uD83C\uDF81 שלל/ש׳: ' + oks.slice(0, 5).map(function (k) {
            var rateK = basis > 0 ? fmtN(sum.other[k] / basis * 3600) : '0';
            return esc(k) + ': <b>' + rateK + "/ש׳</b> (" + fmtN(sum.other[k]) + ')';
          }).join(' · ');
        }
        if (sum.items.length) {
          h += '<br>\u2728 ציוד מיוחד/מציאות (' + sum.items.length + '): <b>' + esc(formatGroupedItems(sum.items, 8)) + '</b>';
        }
        h += buildAfkCompareHtml(xpHrVal, goldHrVal, afkBench);
        h += '</div>';

        h += '<div class="cx-row" style="margin:4px 0">' +
          '<span class="cx-opt' + (autoLogView === 'grp' ? ' on' : '') + '" data-a="alv" data-v="grp">\uD83D\uDCCA ממוצע לפי יצור</span>' +
          '<span class="cx-opt' + (autoLogView === 'list' ? ' on' : '') + '" data-a="alv" data-v="list">\uD83D\uDCDD רשימת סבבים (' + filtered.length + ')</span>' +
          (autoLogView === 'grp'
            ? ('<span class="cx-opt' + (autoLogSort === 'xp' ? ' on' : '') + '" data-a="als" data-v="xp">ניסיון</span>' +
               '<span class="cx-opt' + (autoLogSort === 'gold' ? ' on' : '') + '" data-a="als" data-v="gold">זהב</span>' +
               '<span class="cx-opt' + (autoLogSort === 'dur' ? ' on' : '') + '" data-a="als" data-v="dur">מהירות</span>')
            : '') +
          '</div>';

        if (autoLogView === 'grp') {
          var rGroups = groupAutoRounds(filtered, cycMap);
          var cmpKey = autoLogSort === 'gold' ? 'gold' : 'xp';
          var benchRef = afkBench && afkBench[cmpKey] ? afkBench[cmpKey] : null;
          h += '<table class="cx-rtbl"><tr><th>יצור ודרגה</th><th>סבב</th><th>ניסיון/ש׳</th><th>זהב/ש׳</th><th>מול AFK</th></tr>';
          for (var gi2 = 0; gi2 < rGroups.length; gi2++) {
            var g = rGroups[gi2];
            var isBest = gi2 === 0;
            var cmpCell = '—';
            if (benchRef && benchRef.rate > 0) {
              var gVal = cmpKey === 'gold' ? g.goldHr : g.xpHr;
              var pctTxt = formatCmpPct(gVal, benchRef.rate);
              cmpCell = '<span class="' + (gVal >= benchRef.rate ? 'cx-win' : 'cx-lose') + '">' + pctTxt + '</span>';
            }
            h += '<tr class="cx-rg' + (isBest ? ' best' : '') + '" data-a="algrp" data-v="' + esc(g.key) + '">' +
              '<td>' + (isBest ? '\u2605 ' : '') + formatSrcHtml(g.src) + ' (' + g.n + ')</td>' +
              '<td>' + fmtDurSec(g.avgReal) + '</td>' +
              '<td>' + fmtN(g.xpHr) + '</td>' +
              '<td>' + fmtN(g.goldHr) + '</td>' +
              '<td>' + cmpCell + '</td></tr>';
            if (openRoundGrp === g.key) {
              var gOks = Object.keys(g.other || {});
              var gBasis = g.realDur > 0 ? g.realDur : g.dur;
              var extraDet = gOks.slice(0, 5).map(function (k) {
                var avgK = g.n > 0 ? fmtN(g.other[k] / g.n) : '0';
                var hrK = gBasis > 0 ? fmtN(g.other[k] / gBasis * 3600) : '0';
                return esc(k) + ': <b>' + avgK + '</b>/סבב (' + hrK + "/ש׳)";
              }).join(' · ');
              h += '<tr class="rsub"><td colspan="5">' +
                'ממוצע לסבב: <b>' + fmtDurSec(g.avgReal) + '</b> (קרב נטו ' + fmtDurSec(g.avgDur) + ') · <b>' + Math.round(g.runsHr) + " ריצות/ש׳</b><br>" +
                '\u2B50 ' + fmtN(g.avgXp) + '/סבב · \uD83E\uDE99 ' + fmtN(g.avgGold) + '/סבב' +
                (extraDet ? ('<br>\uD83C\uDF81 ' + extraDet) : '') +
                (g.items > 0 ? (' · \u2728 ' + g.items + ' ציוד מיוחד') : '') +
                buildAfkCompareHtml(g.xpHr, g.goldHr, afkBench) +
                '</td></tr>';
            }
          }
          h += '</table>';
        } else {
          h += '<div class="cx-loglist">';
          var rev = filtered.slice().reverse().slice(0, 100);
          for (var i = 0; i < rev.length; i++) {
            var r = rev[i];
            var hasGear = r.items && r.items.length > 0;
            var rNum = '#' + (r.num > 0 ? r.num : (filtered.length - i));
            var rOks = Object.keys(r.other || {});
            var cSec = cycMap[r.id] || r.dur || 0;
            var durBadge = cSec > (r.dur || 0) + 1
              ? (fmtDurSec(r.dur) + ' <span style="opacity:.7">(סבב ' + fmtDurSec(cSec) + ')</span>')
              : fmtDurSec(r.dur);
            h += '<div class="cx-lrow' + (hasGear ? ' spec' : '') + '">' +
              '<div class="cx-ltop"><span><b>' + esc(rNum) + '</b> · ' + fmtDate(r.t) + ' · ' + formatSrcHtml(r.src) + '</span>' +
              '<span>\u23F1 ' + durBadge + '<span class="cx-ldel" data-a="aldel" data-v="' + esc(r.id) + '">\uD83D\uDDD1</span></span></div>' +
              '<div class="cx-lloot">\u2B50 +' + fmtN(r.xp) + ' ניסיון · \uD83E\uDE99 +' + fmtN(r.gold) + ' זהב' +
              (rOks.length ? (' · ' + rOks.slice(0, 5).map(function (k) { return '+' + fmtN(r.other[k]) + ' ' + esc(k); }).join(' · ')) : '') +
              '</div>';
            if (hasGear) {
              h += '<div class="cx-lgear">';
              for (var k = 0; k < r.items.length; k++) {
                h += '<span class="cx-gbadge">\u2728 ' + esc(r.items[k]) + '</span>';
              }
              h += '</div>';
            }
            h += '</div>';
          }
          h += '</div>';
        }
      }

      h += '<div class="cx-fbar">' +
        '<span class="cx-opt" data-a="alcopy">העתק סיכום</span>' +
        '<span class="cx-opt" data-a="aljson">העתק JSON</span>' +
        '<span class="cx-opt" data-a="alraw">טקסט ניצחון אחרון</span>' +
        '<span class="cx-opt" data-a="alclr">נקה יומן</span></div>';
      autoEl.innerHTML = h;
      return;
    }

    // ── לשונית הפעלה והגדרות ──
    var limStr = autoCfg.limit > 0 ? ' מתוך ' + autoCfg.limit : '';
    var liveVic = findVictoryScreen();
    var liveCnt = findCountPickerBtn(autoCfg.mult);
    var liveSee = liveCnt
      ? ('מסך 2: כפתור \u00D7' + autoCfg.mult + ' זוהה \u2705')
      : (liveVic
        ? (liveVic.ready ? 'מסך ניצחון מלא + שלל זוהו \u2705' : (liveVic.isLoading ? 'מסך ניצחון טוען שלל (•••)...' : 'מסך ניצחון ממתין לנתוני שלל...'))
        : 'לא זוהה כרגע מסך ניצחון או \u00D7' + autoCfg.mult);

    h += '<div class="cx-st"><b>מסלול:</b> מסך ניצחון (תיעוד שלל + המתנה) \u2190 <b>אוטומט</b> \u2190 <b>\u00D7' + autoCfg.mult + '</b> \u2190 קרב הבא<br>' +
      '<b>מצב:</b> ' + esc(autoStatus) + ' · <b>סבבים בסשן:</b> ' + autoCycles + limStr + '<br>' +
      '<b>מזהה כרגע על המסך:</b> ' + esc(liveSee) + '</div>';

    h += '<div class="cx-row"><span class="cx-lbl">כפתור במסך 2:</span>';
    [1, 5, 60].forEach(function (m) {
      h += '<span class="cx-opt' + (autoCfg.mult === m ? ' on' : '') + '" data-a="amult" data-v="' + m + '">\u00D7' + m + '</span>';
    });
    h += '</div>';

    h += '<div class="cx-row"><span class="cx-lbl">המתנה במסך 3:</span>';
    [[1000, '1 שנ׳'], [1500, '1.5 שנ׳'], [2500, '2.5 שנ׳'], [4000, '4 שנ׳']].forEach(function (w) {
      h += '<span class="cx-opt' + (autoCfg.waitMs === w[0] ? ' on' : '') + '" data-a="await" data-v="' + w[0] + '">' + w[1] + '</span>';
    });
    h += '</div>';

    h += '<div class="cx-row"><span class="cx-lbl">מגבלת סבבים:</span>';
    [[0, 'ללא הגבלה'], [10, '10'], [25, '25'], [50, '50'], [100, '100']].forEach(function (l) {
      h += '<span class="cx-opt' + (autoCfg.limit === l[0] ? ' on' : '') + '" data-a="alim" data-v="' + l[0] + '">' + l[1] + '</span>';
    });
    h += '</div>';

    h += '<div class="cx-row"><span class="cx-lbl">החשכה אוטומטית:</span>';
    [[0, 'ידני בלבד'], [15, '15 שנ׳'], [30, '30 שנ׳'], [60, '60 שנ׳']].forEach(function (d) {
      h += '<span class="cx-opt' + (autoCfg.dimSec === d[0] ? ' on' : '') + '" data-a="adim" data-v="' + d[0] + '">' + d[1] + '</span>';
    });
    h += '</div>';
    if (hasAccBridge && !hasNativeDim) {
      h += '<div class="cx-note" style="color:#fca5a5;margin:2px 0 4px">\u26A0 להחשכת מסך חיצונית מלאה יש לעדכן גם את build-apk.yml ולהתקין את ה-APK החדש.</div>';
    }

    if (hasAccBridge) {
      h += '<div class="cx-row"><span class="cx-lbl">מסך בזמן ריצה:</span>' +
        '<span class="cx-opt' + (autoCfg.keepAwake ? ' on' : '') + '" data-a="aawake">השאר מסך דולק: ' + (autoCfg.keepAwake ? 'פעיל' : 'כבוי') + '</span></div>';
    }

    h += '<div class="cx-row" style="margin-top:10px">';
    if (autoRun) {
      h += '<span class="cx-stop" data-a="astop">\u23F9 עצור מסלול</span>';
    } else {
      h += '<span class="cx-go" data-a="astart">\u25B6 הפעל מסלול עכשיו</span>';
    }
    h += '<span class="cx-opt" data-a="adimnow">\uD83C\uDF19 החשך מסך</span>';
    h += '<span class="cx-opt" data-a="adbg">העתק אבחון</span></div>';
    h += '<div class="cx-note">כל סבב שמסתיים נרשם אוטומטית בלשונית "יומן סבבים" עם זמן הקרב, זהב, ניסיון, יהלומים, קופסאות וציוד מיוחד.</div>';
    autoEl.innerHTML = h;
  }

  function toggleAuto() {
    if (tblOpen) { tblOpen = false; tb.style.display = 'none'; }
    if (accOpen) { accOpen = false; accEl.style.display = 'none'; }
    autoOpen = !autoOpen;
    autoEl.style.display = autoOpen ? 'block' : 'none';
    if (autoOpen) renderAuto();
  }

  function scheduleAuto(ms) {
    clearTimeout(autoTm);
    if (!autoRun || destroyed) return;
    autoTm = setTimeout(stepAuto, ms);
  }

  function startAuto() {
    if (autoRun) return;
    if (elixirRun) stopElixir('');
    var startedOnVic = !!findVictoryScreen();
    autoRun = true;
    autoOpen = false;
    autoEl.style.display = 'none';
    autoCycles = 0;
    autoLoggedCount = 0;
    vicNotReadySince = 0;
    autoSessionId = Date.now().toString(36);
    awaitingRoundResult = !startedOnVic;
    roundStartAt = startedOnVic ? 0 : Date.now();
    battleRareFinds = [];
    autoState = 'scan';
    autoStatus = 'מחפש מסך ניצחון או ×' + autoCfg.mult + '...';
    vicStableText = '';
    vicStableSince = 0;
    lastClickedVicSig = '';
    sawVictoryGone = true;
    autoTapAttempts = 0;
    autoPhaseAt = Date.now();
    lastTouch = autoPhaseAt;
    saveAutoPersist(true);
    if (autoCfg.keepAwake) setScreenAwake(true);
    updateAutoUi();
    toast('מסלול הלחיצות הופעל (אוטומט ← ×' + autoCfg.mult + ')', 2400);
    scheduleAuto(220);
  }

  function stopAuto(reason) {
    var wasRunning = autoRun;
    autoRun = false;
    clearTimeout(autoTm);
    autoTm = 0;
    autoState = 'idle';
    autoStatus = reason ? ('נעצר (' + reason + ')') : 'כבוי';
    awaitingRoundResult = false;
    setBlackout(false);
    saveAutoPersist(true);
    setScreenAwake(false);
    updateAutoUi();
    if (wasRunning && reason) toast('מסלול הלחיצות נעצר: ' + reason, 3200);
  }

  function resumeAutoIfNeeded() {
    var nativeDimmed = false;
    try {
      if (window.CotkAccounts && typeof window.CotkAccounts.isScreenDimmed === 'function') {
        nativeDimmed = !!window.CotkAccounts.isScreenDimmed();
      }
    } catch (e) {}

    var saved = lsGet('autostate', null);
    if (!saved || !saved.run) {
      if (nativeDimmed) {
        blackoutOn = true;
        setBlackout(false);
        setScreenAwake(false);
      }
      return;
    }
    var age = Date.now() - (saved.hb || 0);
    if (age < 0 || age > AUTO_RESUME_TTL) {
      lsSet('autostate', { run: false, hb: Date.now() });
      if (nativeDimmed) {
        blackoutOn = true;
        setBlackout(false);
        setScreenAwake(false);
      }
      return;
    }
    autoRun = true;
    autoCycles = saved.cycles || 0;
    autoLoggedCount = saved.logged || 0;
    vicNotReadySince = 0;
    autoSessionId = saved.sid || Date.now().toString(36);
    awaitingRoundResult = !!saved.awaiting;
    roundStartAt = saved.rStart || 0;
    battleRareFinds = Array.isArray(saved.rares) ? saved.rares.slice(0, 12) : [];
    autoState = saved.state || 'scan';
    lastClickedVicSig = saved.lastVic || '';
    lastLoggedVicSig = saved.lastLogSig || '';
    sawVictoryGone = saved.sawGone !== false;
    autoPhaseAt = saved.phaseAt || Date.now();
    autoStatus = 'ממשיך אחרי טעינת קרב...';
    if (autoCfg.keepAwake) setScreenAwake(true);
    var shouldDim = hasNativeDim ? nativeDimmed : !!saved.blackout;
    if (shouldDim) {
      setBlackout(true);
    } else {
      blackoutOn = false;
      saveAutoPersist(true);
    }
    updateAutoUi();
    scheduleAuto(350);
  }

  function stepAuto() {
    autoTm = 0;
    if (!autoRun || destroyed) return;
    try {
      stepAutoInner();
    } catch (e) {
      reportErr(e);
      if (autoRun && !destroyed) scheduleAuto(900);
    }
  }

  function stepAutoInner() {
    if (document.hidden) { scheduleAuto(1000); return; }

    saveAutoPersist(false);

    if (editCfg || tblOpen || accOpen) {
      autoStatus = 'מושהה (תפריט פתוח)';
      updateAutoUi();
      scheduleAuto(700);
      return;
    }

    if (isProfileForeground() && !blackoutOn && !autoOpen && autoCfg.dimSec > 0 && (Date.now() - lastTouch) >= autoCfg.dimSec * 1000) {
      setBlackout(true);
    }

    if (hasDefeatScreen()) {
      stopAuto('זוהתה תבוסה');
      return;
    }

    var now = Date.now();
    var countBtn = findCountPickerBtn(autoCfg.mult);
    var vic = countBtn ? null : findVictoryScreen();

    // ── שלב 2: כפתור ×1 / ×5 / ×60 מופיע על המסך ──
    if (countBtn) {
      sawVictoryGone = true;
      if (autoState !== 'after_count') {
        if (autoState !== 'ready_count') {
          autoState = 'ready_count';
          autoPhaseAt = now;
          autoTapAttempts = 0;
          autoStatus = 'מסך 2: מזהה ×' + autoCfg.mult + '...';
          saveAutoPersist(true);
          updateAutoUi();
          scheduleAuto(400 + Math.round(Math.random() * 160));
          return;
        }
        if (now - autoPhaseAt >= 360) {
          var useNative2 = autoTapAttempts > 0;
          autoCycles++;
          autoState = 'after_count';
          autoPhaseAt = now;
          autoTapAttempts++;
          awaitingRoundResult = true;
          roundStartAt = now;
          battleRareFinds = [];
          saveAutoPersist(true);
          if (performTap(countBtn, useNative2)) {
            autoStatus = 'נלחץ ×' + autoCfg.mult + ' – מתחיל סבב #' + autoCycles;
            updateAutoUi();
            scheduleAuto(850);
            return;
          } else {
            autoCycles = Math.max(0, autoCycles - 1);
            autoState = 'ready_count';
            saveAutoPersist(true);
          }
        }
        scheduleAuto(300);
        return;
      } else {
        if (now - autoPhaseAt > 3000) {
          autoState = 'ready_count';
          autoPhaseAt = now - 400;
          autoCycles = Math.max(0, autoCycles - 1);
          saveAutoPersist(true);
        }
        scheduleAuto(450);
        return;
      }
    }

    // כפתור ×1 נעלם אחרי לחיצה – הקרב יצא לדרך
    if (autoState === 'after_count') {
      autoTapAttempts = 0;
      if (autoCfg.limit > 0 && autoCycles >= autoCfg.limit) {
        autoState = 'in_battle_last';
        autoStatus = 'סבב אחרון (' + autoCycles + '/' + autoCfg.limit + ')...';
      } else {
        autoState = 'in_battle';
        autoStatus = 'בקרב – ממתין למסך ניצחון...';
      }
      vicStableText = '';
      vicStableSince = 0;
      saveAutoPersist(true);
      updateAutoUi();
      scheduleAuto(700);
      return;
    }

    // אין מסך ניצחון על המסך (אנחנו בקרב או במעבר)
    if (!vic) {
      sawVictoryGone = true;
      vicStableText = '';
      vicStableSince = 0;
      vicNotReadySince = 0;
      autoTapAttempts = 0;
      scanRareDropBanner();
      if (autoState === 'after_auto' && now - autoPhaseAt < 5000) {
        autoStatus = 'ממתין לכפתור ×' + autoCfg.mult + '...';
      } else if (autoState === 'in_battle_last') {
        autoStatus = 'סבב אחרון (' + autoCycles + '/' + autoCfg.limit + ')...';
      } else {
        if (autoState !== 'in_battle') {
          autoState = 'in_battle';
          saveAutoPersist(true);
        }
        autoStatus = 'בקרב – ממתין למסך ניצחון...';
      }
      updateAutoUi();
      scheduleAuto(600);
      return;
    }

    // ── שלב 1 / 3: מסך ניצחון נמצא על המסך ──
    if (autoState === 'in_battle_last') {
      if (vic.ready) {
        if (vic.sig !== vicStableText) {
          vicStableText = vic.sig;
          vicStableSince = now;
          scheduleAuto(450);
          return;
        }
        if (now - vicStableSince < 700) {
          scheduleAuto(350);
          return;
        }
        if (awaitingRoundResult) {
          recordVictoryRound(vic);
          awaitingRoundResult = false;
        }
        stopAuto('הושלמו ' + autoCycles + ' סבבים (תועדו ביומן)');
        return;
      }
      scheduleAuto(500);
      return;
    }

    if (autoState === 'after_auto') {
      if (now - autoPhaseAt < 2800) {
        autoStatus = 'ממתין למעבר למסך 2...';
        updateAutoUi();
        scheduleAuto(400);
        return;
      }
      autoState = 'scan';
      sawVictoryGone = true;
      saveAutoPersist(true);
    }

    if (!sawVictoryGone && vic.sig === lastClickedVicSig) {
      scheduleAuto(550);
      return;
    }

    if (!vic.ready) {
      if (!vicNotReadySince) vicNotReadySince = now;
      var maxWaitLoot = vic.isLoading ? 20000 : 12000;
      if (now - vicNotReadySince < maxWaitLoot) {
        vicStableText = '';
        vicStableSince = 0;
        autoState = 'wait_victory';
        autoStatus = vic.isLoading
          ? 'מסך ניצחון: טוען שלל (•••)...'
          : 'מסך ניצחון: ממתין לנתוני ניסיון/זהב...';
        updateAutoUi();
        scheduleAuto(380);
        return;
      }
    } else {
      vicNotReadySince = 0;
    }

    if (vic.sig !== vicStableText) {
      vicStableText = vic.sig;
      vicStableSince = now;
      autoState = 'wait_victory';
      autoStatus = 'מסך ניצחון נטען – ממתין ' + (autoCfg.waitMs / 1000).toFixed(1) + ' שנ׳...';
      updateAutoUi();
      scheduleAuto(380);
      return;
    }

    var waitNeed = autoCfg.waitMs + Math.round(Math.random() * 180);
    var waited = now - vicStableSince;
    if (waited < waitNeed) {
      var remSec = ((waitNeed - waited) / 1000).toFixed(1);
      autoStatus = 'הכל הופיע – לוחץ אוטומט בעוד ' + remSec + ' שנ׳';
      updateAutoUi();
      scheduleAuto(Math.min(380, Math.max(120, waitNeed - waited)));
      return;
    }

    // מתעד את הסבב שהסתיים (לאחר שהמסך התייצב במלואו) לפני הלחיצה על "אוטומט"
    if (awaitingRoundResult) {
      recordVictoryRound(vic);
      awaitingRoundResult = false;
    }

    var useNative1 = autoTapAttempts > 0;
    lastClickedVicSig = vic.sig;
    sawVictoryGone = false;
    autoState = 'after_auto';
    autoPhaseAt = now;
    autoTapAttempts++;
    vicStableText = '';
    vicStableSince = 0;
    saveAutoPersist(true);
    if (performTap(vic.btn, useNative1)) {
      autoStatus = 'נלחץ אוטומט – ממתין ל-×' + autoCfg.mult + '...';
      updateAutoUi();
      scheduleAuto(500);
    } else {
      autoState = 'scan';
      sawVictoryGone = true;
      saveAutoPersist(true);
      scheduleAuto(500);
    }
  }

  // ── מנוע שתייה אוטומטית לשיקוי ההתעלות (Elixir of Life) עד שנגמרים השיקויים ──
  var ELIXIR_TITLE_RE = /שיקוי\s+ההתעלות|elixir\s+of\s+life/i;
  var ELIXIR_IMG_KW_RE = /elixir[_\-\s]?of[_\-\s]?life|elixiroflife|ascen|התעלות/i;
  var lockedElixirTileEl = null;
  var lastElixirSlotInfo = null;

  function normImgKey(src) {
    if (!src) return '';
    var s = String(src).trim();
    if (s.indexOf('data:') === 0) {
      return s.length > 180 ? (s.slice(0, 120) + '|' + s.length + '|' + s.slice(-40)) : s;
    }
    return s.split('?')[0].split('#')[0].trim();
  }

  function imgKeysEqual(a, b) {
    var ka = normImgKey(a), kb = normImgKey(b);
    if (!ka || !kb) return false;
    if (ka === kb) return true;
    if (ka.indexOf('data:') !== 0 && kb.indexOf('data:') !== 0) {
      var ta = ka.split('/').pop();
      var tb2 = kb.split('/').pop();
      if (ta && tb2 && ta.length > 5 && ta === tb2) return true;
    }
    return false;
  }

  function matchesElixirImg(src) {
    if (!src) return false;
    if (elixirTileImg && imgKeysEqual(src, elixirTileImg)) return true;
    if (elixirHeroImg && imgKeysEqual(src, elixirHeroImg)) return true;
    return false;
  }

  function getBgImgUrl(el) {
    try {
      var bg = window.getComputedStyle(el).backgroundImage || '';
      if (!bg || bg === 'none' || bg.indexOf('url(') === -1) return '';
      var m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
      return (m && m[1]) ? m[1] : '';
    } catch (e) { return ''; }
  }

  // טיפוס מוגבל גודל עבור אריח בתרמיל – לעולם לא מטפס לשורה שלמה או לכל הגריד!
  function promoteToInventoryTile(el) {
    var cur = el;
    var best = null;
    for (var up = 0; cur && cur !== document.body && up < 5; up++, cur = cur.parentElement) {
      if (cur.getAttribute && cur.getAttribute('data-cotkhp')) return null;
      var r = cur.getBoundingClientRect ? cur.getBoundingClientRect() : null;
      if (!r || r.width < 22 || r.height < 22) continue;
      if (r.width > 155 || r.height > 155) break;
      if (!isVisibleClickable(cur)) continue;
      var tag = cur.tagName;
      if (tag === 'BUTTON' || tag === 'A' || cur.getAttribute('role') === 'button' || hasReactClick(cur)) {
        return cur;
      }
      try {
        if (window.getComputedStyle(cur).cursor === 'pointer') {
          best = cur;
        }
      } catch (e) {}
      if (!best && r.width >= 42 && r.height >= 42) best = cur;
    }
    return best || (isVisibleClickable(el) ? el : null);
  }

  // טיפוס מוגבל גודל עבור כפתור בתוך חלון השיקוי – לעולם לא מטפס לכרטיס המודאל או לרקע!
  function promoteToModalBtn(el, container) {
    var cur = el;
    var best = null;
    for (var up = 0; cur && cur !== container && cur !== document.body && up < 5; up++, cur = cur.parentElement) {
      var r = cur.getBoundingClientRect ? cur.getBoundingClientRect() : null;
      if (!r || r.width < 22 || r.height < 16) continue;
      if (r.height > 96) break;
      var tc = normBtnTxt(cur);
      if (tc.length > 32) break;
      if (!isVisibleClickable(cur)) continue;
      var tag = cur.tagName;
      if (tag === 'BUTTON' || tag === 'A' || cur.getAttribute('role') === 'button' || hasReactClick(cur)) {
        return cur;
      }
      try {
        if (window.getComputedStyle(cur).cursor === 'pointer') best = cur;
      } catch (e) {}
    }
    return best || (isVisibleClickable(el) ? el : null);
  }

  function fiberHasElixir(el) {
    var fk = getFiberKey(el);
    if (!fk || !el[fk]) return false;
    var f = el[fk];
    for (var i = 0; i < 10 && f; i++) {
      var p = f.memoizedProps || f.pendingProps;
      if (p && typeof p === 'object') {
        var checkObjs = [p, p.item, p.slot, p.data, p.entry, p.potion, p.itemData, p.info];
        for (var ci = 0; ci < checkObjs.length; ci++) {
          var o2 = checkObjs[ci];
          if (!o2 || typeof o2 !== 'object') continue;
          var ks = ['name', 'title', 'label', 'id', 'key', 'type', 'itemId', 'itemKey', 'slug', 'heName', 'enName', 'subtitle'];
          for (var ki = 0; ki < ks.length; ki++) {
            var val = o2[ks[ki]];
            if (typeof val === 'string' && (ELIXIR_TITLE_RE.test(val) || /elixir_of_life|elixirOfLife/i.test(val))) {
              return true;
            }
          }
        }
      }
      f = f.return;
    }
    return false;
  }

  function isOnInventoryScreen() {
    try {
      var tc = document.body ? (document.body.textContent || '') : '';
      return /יהלומים/.test(tc) && (/אבני חן/.test(tc) || /מסחר ונכסים/.test(tc) || /תרמיל/.test(tc));
    } catch (e) { return false; }
  }

  function parseDrinkButtonText(t) {
    if (!t) return null;
    if (/כן|כמה|שתית|לשתות|מתי/.test(t)) return null;
    var m1 = t.match(/^(?:שתה|drink)(?:\s*(?:[x×✕✖⨯*]\s*(\d+)|(\d+)\s*[x×✕✖⨯*]|(\d+)))?$/i);
    if (m1) return parseInt(m1[1] || m1[2] || m1[3] || '1', 10) || 1;
    var m2 = t.match(/^(?:[x×✕✖⨯*]\s*(\d+)|(\d+)\s*[x×✕✖⨯*])\s*(?:שתה|drink)$/i);
    if (m2) return parseInt(m2[1] || m2[2] || '1', 10) || 1;
    return null;
  }

  function isRealModalBtn(el) {
    if (!el) return false;
    var tag = el.tagName;
    return tag === 'BUTTON' || tag === 'A' || el.getAttribute('role') === 'button' || hasReactClick(el);
  }

  function findModalClickables(container) {
    var seen = [];
    var out = [];
    function add(el) {
      if (!el || seen.indexOf(el) !== -1) return;
      if (!isVisibleClickable(el)) return;
      var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (!r || r.height > 96) return;
      seen.push(el);
      out.push(el);
    }
    var primary = container.querySelectorAll('button, [role="button"], a');
    for (var i = 0; i < primary.length; i++) add(primary[i]);

    // סריקה משלימה רק לאלמנטים שאינם בתוך כפתור קיים ואינם עוטפים כפתורים קיימים
    var nodes = container.querySelectorAll('div, span');
    var maxN = Math.min(nodes.length, 350);
    for (var j = 0; j < maxN; j++) {
      var nd = nodes[j];
      if (!nd || nd.childElementCount > 4) continue;
      if (nd.closest && nd.closest('button, [role="button"], a')) continue;
      if (nd.querySelector && nd.querySelector('button, [role="button"], a')) continue;
      var raw = nd.textContent || '';
      if (!raw || raw.length > 36) continue;
      var t = normBtnTxt(nd);
      if (!t || t.length > 26) continue;
      if (/מקסימום|max|שתה|drink|כן\s+לשתות|yes\s+drink|סגור|close|לא\s+עכשיו/i.test(t)) {
        var promoted = promoteToModalBtn(nd, container);
        if (promoted && !(promoted.querySelector && promoted.querySelector('button, [role="button"], a'))) {
          add(promoted);
        }
      }
    }
    return out;
  }

  function isMaxPresetText(t) {
    if (!t || t.length > 22) return false;
    return /^(?:מקסימום|max)(?:\s*[x×✕✖⨯*]?\s*\d+)?$|^(?:[x×✕✖⨯*]?\s*\d+\s*[x×✕✖⨯*]?\s*)(?:מקסימום|max)$/i.test(t);
  }

  function extractModalButtons(container) {
    var btns = findModalClickables(container);
    var closeBtn = null, confirmBtn = null, drinkBtn = null, maxBtn = null;
    var drinkBtnQty = 0, maxCap = 50;

    function pickBetter(cur, cand) {
      if (!cur) return cand;
      if (!isRealModalBtn(cur) && isRealModalBtn(cand)) return cand;
      return cur;
    }

    for (var bi = 0; bi < btns.length; bi++) {
      var b = btns[bi];
      var t = normBtnTxt(b);
      if (!t) continue;
      if (/^(?:סגור|close)$/i.test(t)) {
        closeBtn = pickBetter(closeBtn, b);
      } else if (/^כן\s+לשתות$|^yes\s+drink$/i.test(t)) {
        confirmBtn = pickBetter(confirmBtn, b);
      } else if (isMaxPresetText(t)) {
        maxBtn = pickBetter(maxBtn, b);
        var mm = t.match(/(\d+)/);
        if (mm) maxCap = parseInt(mm[1], 10) || 50;
      } else {
        var dq = parseDrinkButtonText(t);
        if (dq !== null) {
          var prevD = drinkBtn;
          drinkBtn = pickBetter(drinkBtn, b);
          if (drinkBtn === b || !prevD) drinkBtnQty = dq;
        }
      }
    }
    return {
      btns: btns,
      closeBtn: closeBtn,
      confirmBtn: confirmBtn,
      drinkBtn: drinkBtn,
      maxBtn: maxBtn,
      drinkBtnQty: drinkBtnQty,
      maxCap: maxCap
    };
  }

  // גיבוי ישיר לסליידר הכמות במודאל (React controlled input) במקרה שכפתור המקסימום לא הגיב
  function setElixirSliderToMax(container, targetQty) {
    try {
      if (!container) return false;
      var rng = container.querySelector('input[type="range"], input[type="number"]');
      if (!rng) return false;
      var maxAttr = parseInt(rng.max || '0', 10);
      var desired = maxAttr > 0 ? Math.min(targetQty, maxAttr) : targetQty;
      if (desired <= 1) return false;
      var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      if (setter && setter.set) setter.set.call(rng, String(desired));
      else rng.value = String(desired);
      try { rng.dispatchEvent(new Event('input', { bubbles: true })); } catch (e1) {}
      try { rng.dispatchEvent(new Event('change', { bubbles: true })); } catch (e2) {}
      try {
        var fk = getFiberKey(rng);
        var p = fk && rng[fk] && (rng[fk].memoizedProps || rng[fk].pendingProps);
        if (p && typeof p.onChange === 'function') {
          p.onChange({ target: rng, currentTarget: rng });
        }
      } catch (e3) {}
      return true;
    } catch (e) { return false; }
  }

  // למידה מדויקת של תמונת הבקבוק המרכזית בלבד (מעל כותרת 'שיקוי ההתעלות', מרובעת, ממורכזת ולא בתוך כפתור)
  function learnElixirHeroFromModal(container, titleEl) {
    try {
      var modR = container.getBoundingClientRect ? container.getBoundingClientRect() : null;
      var titR = titleEl.getBoundingClientRect ? titleEl.getBoundingClientRect() : null;
      if (!modR || !titR) return;
      var modMidX = modR.left + modR.width / 2;
      var bestUrl = '';
      var bestArea = 0;

      var imgs = container.querySelectorAll('img');
      for (var i = 0; i < imgs.length; i++) {
        var im = imgs[i];
        if (!im.src) continue;
        if (im.closest && im.closest('button, [role="button"]')) continue;
        var r = im.getBoundingClientRect ? im.getBoundingClientRect() : null;
        if (!r || r.width < 40 || r.height < 40 || r.width > 175 || r.height > 175) continue;
        var ratio = r.width / r.height;
        if (ratio < 0.7 || ratio > 1.4) continue;
        if (r.bottom > titR.top + 28) continue;
        if (Math.abs((r.left + r.width / 2) - modMidX) > modR.width * 0.28) continue;
        var area = r.width * r.height;
        if (area > bestArea) {
          bestArea = area;
          bestUrl = im.src;
        }
      }

      if (!bestUrl) {
        var bgs = container.querySelectorAll('div, span');
        for (var j = 0; j < Math.min(bgs.length, 60); j++) {
          var el = bgs[j];
          if (el.closest && el.closest('button, [role="button"]')) continue;
          var br = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          if (!br || br.width < 40 || br.height < 40 || br.width > 175 || br.height > 175) continue;
          var bratio = br.width / br.height;
          if (bratio < 0.7 || bratio > 1.4) continue;
          if (br.bottom > titR.top + 28) continue;
          if (Math.abs((br.left + br.width / 2) - modMidX) > modR.width * 0.28) continue;
          var bgu = getBgImgUrl(el);
          if (bgu && !/frame|border|btn|button|ornament|corner|close/i.test(bgu)) {
            var ba = br.width * br.height;
            if (ba > bestArea) {
              bestArea = ba;
              bestUrl = bgu;
            }
          }
        }
      }

      if (bestUrl) {
        var hk = normImgKey(bestUrl);
        if (hk && hk !== elixirHeroImg) {
          elixirHeroImg = hk;
          lsSet('elixir_hero_v18', elixirHeroImg);
        }
      }

      // אם המשתמש נגע באריח בתרמיל ממש לפני שהחלון נפתח (עד 4 שניות) – שומרים גם את תמונת האריח
      if (lastTileImgUrl && (Date.now() - lastTileImgAt) < 4000) {
        var tk = normImgKey(lastTileImgUrl);
        if (tk && tk !== elixirTileImg) {
          elixirTileImg = tk;
          lsSet('elixir_tile_v18', elixirTileImg);
        }
        if (lastTileEl) lockedElixirTileEl = lastTileEl;
      }
    } catch (e) {}
  }

  function findElixirModal() {
    var root = document.body;
    if (!root || !root.querySelectorAll) return null;
    var nodes = root.querySelectorAll('h1, h2, h3, div, span, p');
    var titleEl = null;
    // סריקה מהסוף להתחלה – חלונות קופצים/Portals של React תמיד נמצאים בסוף ה-DOM
    for (var i = nodes.length - 1; i >= 0; i--) {
      var el = nodes[i];
      if (!el || el.childElementCount > 2) continue;
      if (el.closest && el.closest('[data-cotkhp]')) continue;
      var raw = (el.textContent || '').trim();
      if (raw.length < 6 || raw.length > 48) continue;
      if (ELIXIR_TITLE_RE.test(raw)) {
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (r && r.width > 20 && r.height > 8 && r.bottom > 0 && r.top < window.innerHeight) {
          titleEl = el;
          break;
        }
      }
    }
    if (!titleEl) return null;

    var container = null;
    var bestInfo = null;
    var n = titleEl.parentElement;
    for (var up = 0; n && n !== document.body && up < 12; up++, n = n.parentElement) {
      var tc = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (tc.length > 3500) break;
      if (/שתה|לשתות|סגור|מקסימום|בתרמיל|שתית/.test(tc)) {
        var info = extractModalButtons(n);
        container = n;
        bestInfo = info;
        if (info.closeBtn || info.confirmBtn || (info.drinkBtn && (info.maxBtn || /כמה לשתות|בתרמיל/.test(tc)))) {
          break;
        }
      }
    }
    if (!container || !bestInfo) return null;

    learnElixirHeroFromModal(container, titleEl);

    var cText = (container.textContent || '').replace(/\u00a0/g, ' ').replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
    var bagCount = -1;
    var bagM = cText.match(/[×x]?\s*([\d,]+)\s*[×x]?\s*בתרמיל|בתרמיל\s*[×x]?\s*([\d,]+)/i);
    if (bagM) {
      bagCount = parseInt(String(bagM[1] || bagM[2]).replace(/,/g, ''), 10);
      if (isNaN(bagCount)) bagCount = -1;
    }

    var closeBtn = bestInfo.closeBtn;
    var confirmBtn = bestInfo.confirmBtn;
    var drinkBtn = bestInfo.drinkBtn;
    var maxBtn = bestInfo.maxBtn;
    var drinkBtnQty = bestInfo.drinkBtnQty;
    var maxCap = bestInfo.maxCap;

    var stage = 'unknown';
    var drunkNow = 0;
    if (closeBtn && (/שתית|עודכן במסך התכונות/i.test(cText) || (!confirmBtn && !drinkBtn))) {
      stage = 'done';
      var dnM = cText.match(/שתית\s*([\d,]+)\s*שיקוי/);
      if (dnM) drunkNow = parseInt(dnM[1].replace(/,/g, ''), 10) || 0;
    } else if (confirmBtn) {
      stage = 'confirm';
    } else if (drinkBtn) {
      stage = 'select';
    }

    var curQty = drinkBtnQty || 1;
    if (stage === 'select' && curQty <= 1) {
      var rng = container.querySelector('input[type="range"], input[type="number"]');
      if (rng && rng.value) {
        var rv = parseInt(rng.value, 10);
        if (rv > 1) curQty = rv;
      }
    }
    var targetQty = bagCount > 0 ? Math.min(maxCap, bagCount) : maxCap;

    return {
      container: container,
      stage: stage,
      bagCount: bagCount,
      curQty: curQty,
      targetQty: targetQty,
      drunkNow: drunkNow,
      closeBtn: closeBtn,
      confirmBtn: confirmBtn,
      drinkBtn: drinkBtn,
      maxBtn: maxBtn,
      btnTexts: bestInfo.btns.slice(0, 12).map(normBtnTxt)
    };
  }

  function isValidInventoryTileRect(tile) {
    if (!tile || !isVisibleClickable(tile)) return false;
    var r = tile.getBoundingClientRect ? tile.getBoundingClientRect() : null;
    if (!r || r.width < 38 || r.height < 38 || r.width > 155 || r.height > 155) return false;
    var ratio = r.width / r.height;
    if (ratio < 0.65 || ratio > 1.55) return false;
    var txt = (tile.textContent || '').trim();
    if (/^[xX×✕✖]$/.test(txt)) return false;
    if (/יהלומים|אבני חן|מסחר ונכסים/.test(txt)) return false;
    return true;
  }

  function scoreInventoryTile(tile, baseScore) {
    var sc = baseScore;
    var txt = (tile.textContent || '').replace(/\s+/g, ' ').trim();
    if (/^\+\d+$/.test(txt)) sc -= 30;
    else if (/\d+\s*[kKmM]|\b\d{2,}\b/.test(txt)) sc += 8;
    return sc;
  }

  function findElixirSlot() {
    if (!isOnInventoryScreen()) return null;
    var root = document.body;
    if (!root || !root.querySelectorAll) return null;
    var imgs = root.querySelectorAll('img');
    var bestTile = null;
    var bestScore = 0;
    var bestMeta = null;

    for (var i = 0; i < imgs.length; i++) {
      var im = imgs[i];
      if (!im || (im.closest && im.closest('[data-cotkhp]'))) continue;
      var ir = im.getBoundingClientRect ? im.getBoundingClientRect() : null;
      if (!ir || ir.width < 24 || ir.height < 24 || ir.width > 140 || ir.height > 140) continue;
      if (ir.bottom <= 0 || ir.top >= window.innerHeight || ir.right <= 0 || ir.left >= window.innerWidth) continue;

      var tile = promoteToInventoryTile(im);
      if (!isValidInventoryTileRect(tile)) continue;

      var sc = 0, tier = '';
      if (fiberHasElixir(tile) || fiberHasElixir(im)) {
        sc = scoreInventoryTile(tile, 100);
        tier = 'fiber';
      } else if (matchesElixirImg(im.src)) {
        sc = scoreInventoryTile(tile, 80);
        tier = 'img';
      } else {
        var meta = (im.src || '') + ' ' + (im.alt || '') + ' ' + (tile.title || '') + ' ' + (tile.getAttribute('aria-label') || '');
        if (ELIXIR_IMG_KW_RE.test(meta)) {
          sc = scoreInventoryTile(tile, 60);
          tier = 'kw';
        }
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestTile = tile;
        var tr = tile.getBoundingClientRect();
        bestMeta = { tier: tier, score: sc, x: Math.round(tr.left + tr.width / 2), y: Math.round(tr.top + tr.height / 2), w: Math.round(tr.width), h: Math.round(tr.height), txt: (tile.textContent || '').trim().slice(0, 20), img: normImgKey(im.src).slice(-50) };
      }
    }

    if (bestTile) {
      lastElixirSlotInfo = bestMeta;
      return bestTile;
    }

    // חיפוש משלים ב-background-image (אם התרמיל מצייר אייקונים כרקע ולא <img>)
    if (elixirHeroImg || elixirTileImg) {
      var bgCandidates = root.querySelectorAll('button, [role="button"], div');
      var maxBg = Math.min(bgCandidates.length, 900);
      for (var j = bgCandidates.length - 1; j >= Math.max(0, bgCandidates.length - maxBg); j--) {
        var el = bgCandidates[j];
        if (!el || (el.closest && el.closest('[data-cotkhp]'))) continue;
        var br = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!br || br.width < 32 || br.height < 32 || br.width > 145 || br.height > 145) continue;
        if (br.bottom <= 0 || br.top >= window.innerHeight) continue;
        var bgu = getBgImgUrl(el);
        if (bgu && matchesElixirImg(bgu)) {
          var tEl = promoteToInventoryTile(el);
          if (isValidInventoryTileRect(tEl)) {
            var tr2 = tEl.getBoundingClientRect();
            lastElixirSlotInfo = { tier: 'bg', score: 75, x: Math.round(tr2.left + tr2.width / 2), y: Math.round(tr2.top + tr2.height / 2), w: Math.round(tr2.width), h: Math.round(tr2.height), txt: (tEl.textContent || '').trim().slice(0, 20), img: normImgKey(bgu).slice(-50) };
            return tEl;
          }
        }
      }
    }

    // גיבוי בטוח: האריח שהמשתמש לחץ עליו, רק אם עדיין מרובע בגודל אריח ותמונתו עדיין זהה לתמונת השיקוי
    if (lockedElixirTileEl && elixirBagRem > 0 && document.body.contains(lockedElixirTileEl) && isValidInventoryTileRect(lockedElixirTileEl)) {
      var curImg = extractElemImgUrl(lockedElixirTileEl);
      if (curImg && matchesElixirImg(curImg)) {
        var tr3 = lockedElixirTileEl.getBoundingClientRect();
        lastElixirSlotInfo = { tier: 'locked', score: 70, x: Math.round(tr3.left + tr3.width / 2), y: Math.round(tr3.top + tr3.height / 2), w: Math.round(tr3.width), h: Math.round(tr3.height), txt: (lockedElixirTileEl.textContent || '').trim().slice(0, 20), img: normImgKey(curImg).slice(-50) };
        return lockedElixirTileEl;
      }
    }

    lastElixirSlotInfo = null;
    return null;
  }

  function hasOtherOpenModal() {
    try {
      var btns = getCandidateButtons();
      for (var i = 0; i < btns.length; i++) {
        var t = normBtnTxt(btns[i]);
        if (/^(?:סגור|לא עכשיו|מכור|השתמש|צייד|פתח|הסר|שדרג|נעל|בטל נעילה)$/i.test(t)) {
          var p = btns[i].parentElement;
          for (var up = 0; p && p !== document.body && up < 5; up++, p = p.parentElement) {
            var tc = p.textContent || '';
            if (tc.length > 2200) break;
            if (/יהלומים/.test(tc) && /אבני חן/.test(tc)) break;
            if (/קשור לדמות|לא סחיר|מכור פריט|להשתמש ב|בתרמיל|רמת פריט/.test(tc) && !ELIXIR_TITLE_RE.test(tc)) return true;
          }
        }
      }
    } catch (e) {}
    return false;
  }

  function dumpElixirDebug() {
    var mod = findElixirModal();
    var slot = findElixirSlot();
    return JSON.stringify({
      version: VERSION,
      elixirRun: elixirRun,
      elixirPhase: elixirPhase,
      elixirStatus: elixirStatus,
      elixirDrunk: elixirDrunk,
      elixirBagRem: elixirBagRem,
      elixirHeroImg: elixirHeroImg.slice(-60),
      elixirTileImg: elixirTileImg.slice(-60),
      lastTileImgUrl: normImgKey(lastTileImgUrl).slice(-60),
      onInventory: isOnInventoryScreen(),
      slotFound: !!slot,
      slotInfo: lastElixirSlotInfo,
      modal: mod ? {
        stage: mod.stage,
        bagCount: mod.bagCount,
        curQty: mod.curQty,
        targetQty: mod.targetQty,
        drunkNow: mod.drunkNow,
        hasMax: !!mod.maxBtn,
        maxBtnInfo: mod.maxBtn ? (function (b) {
          var br = b.getBoundingClientRect();
          return { tag: b.tagName, txt: normBtnTxt(b), rc: hasReactClick(b), x: Math.round(br.left + br.width / 2), y: Math.round(br.top + br.height / 2), w: Math.round(br.width), h: Math.round(br.height) };
        })(mod.maxBtn) : null,
        hasDrink: !!mod.drinkBtn,
        hasConfirm: !!mod.confirmBtn,
        hasClose: !!mod.closeBtn,
        btnTexts: mod.btnTexts
      } : null
    }, null, 1);
  }

  function scheduleElixir(ms) {
    clearTimeout(elixirTm);
    if (!elixirRun || destroyed) return;
    elixirTm = setTimeout(stepElixir, ms);
  }

  function startElixir() {
    if (elixirRun) return;
    if (autoRun) stopAuto('');
    elixirRun = true;
    autoOpen = false;
    autoEl.style.display = 'none';
    elixirCycles = 0;
    elixirDrunk = 0;
    elixirBagRem = -1;
    elixirPhase = 'scan';
    elixirPhaseAt = Date.now();
    elixirTapTries = 0;
    elixirMaxTries = 0;
    elixirLastBatch = 50;
    elixirMissingCnt = 0;
    elixirWrongModalAt = 0;
    elixirStatus = 'מתחיל שתיית שיקויים...';
    lastTouch = Date.now();
    if (autoCfg.keepAwake) setScreenAwake(true);
    updateAutoUi();
    toast('הופעלה שתייה אוטומטית של שיקוי ההתעלות', 2400);
    scheduleElixir(200);
  }

  function stopElixir(reason) {
    var wasRunning = elixirRun;
    elixirRun = false;
    clearTimeout(elixirTm);
    elixirTm = 0;
    elixirPhase = 'idle';
    elixirStatus = reason ? ('נעצר (' + reason + ')') : 'כבוי';
    setBlackout(false);
    setScreenAwake(false);
    updateAutoUi();
    if (wasRunning && reason) toast('שתיית שיקויים נעצרה: ' + reason, 3800);
  }

  function stepElixir() {
    elixirTm = 0;
    if (!elixirRun || destroyed) return;
    try {
      stepElixirInner();
    } catch (e) {
      reportErr(e);
      if (elixirRun && !destroyed) scheduleElixir(800);
    }
  }

  function stepElixirInner() {
    if (document.hidden) { scheduleElixir(1000); return; }

    if (editCfg || tblOpen || accOpen) {
      elixirStatus = 'מושהה (תפריט פתוח)';
      updateAutoUi();
      scheduleElixir(600);
      return;
    }

    if (isProfileForeground() && !blackoutOn && !autoOpen && autoCfg.dimSec > 0 && (Date.now() - lastTouch) >= autoCfg.dimSec * 1000) {
      setBlackout(true);
    }

    var now = Date.now();
    var jitter = Math.round(Math.random() * 90);
    var stepWait = elixirCfg.stepMs + jitter;
    var mod = findElixirModal();

    if (mod) {
      elixirMissingCnt = 0;
      elixirWrongModalAt = 0;
      if (mod.bagCount >= 0) elixirBagRem = mod.bagCount;

      // ── מסך 5: תוצאה ("שתית 50 שיקויים") ← לחיצה על "סגור" ──
      if (mod.stage === 'done' && mod.closeBtn) {
        if (elixirPhase !== 'wait_close') {
          var batch = mod.drunkNow > 0 ? mod.drunkNow : elixirLastBatch;
          elixirCycles++;
          elixirDrunk += batch;
          if (elixirBagRem >= 0) elixirBagRem = Math.max(0, elixirBagRem - batch);
          elixirPhase = 'wait_close';
          elixirPhaseAt = now;
          elixirTapTries = 1;
          elixirMaxTries = 0;
          performTap(mod.closeBtn, false);
          elixirStatus = 'סוגר תוצאה (סבב #' + elixirCycles + ')...';
          updateAutoUi();
          scheduleElixir(stepWait);
          return;
        }
        if (now - elixirPhaseAt > 1400) {
          elixirPhaseAt = now;
          elixirTapTries++;
          performTap(mod.closeBtn, elixirTapTries >= 2);
          if (elixirTapTries >= 6) { stopElixir('לא הצלחתי לסגור את חלון התוצאה'); return; }
        }
        scheduleElixir(300);
        return;
      }

      // ── מסך 4: אישור ("כן, לשתות") ──
      if (mod.stage === 'confirm' && mod.confirmBtn) {
        if (elixirPhase !== 'wait_done') {
          elixirPhase = 'wait_done';
          elixirPhaseAt = now;
          elixirTapTries = 1;
          performTap(mod.confirmBtn, false);
          elixirStatus = 'מאשר שתייה (' + elixirLastBatch + ')...';
          updateAutoUi();
          scheduleElixir(Math.max(450, stepWait));
          return;
        }
        if (now - elixirPhaseAt > 2200) {
          elixirPhaseAt = now;
          elixirTapTries++;
          performTap(mod.confirmBtn, elixirTapTries >= 2);
          if (elixirTapTries >= 5) { stopElixir('אין תגובה מהשרת באישור השתייה'); return; }
        }
        scheduleElixir(300);
        return;
      }

      // ── מסך 2-3: בחירת כמות ("מקסימום ×50" ← "שתה ×50") ──
      if (mod.stage === 'select' && mod.drinkBtn) {
        if (mod.bagCount === 0) {
          stopElixir('נגמרו כל שיקויי ההתעלות! (נשתו ' + elixirDrunk.toLocaleString() + ')');
          return;
        }
        if (elixirCfg.limit > 0 && elixirDrunk >= elixirCfg.limit) {
          stopElixir('הושג היעד (' + elixirDrunk.toLocaleString() + ' שיקויים)');
          return;
        }

        if (elixirPhase === 'wait_confirm') {
          if (now - elixirPhaseAt < 1400) {
            scheduleElixir(240);
            return;
          }
          elixirPhase = 'select_drink';
        }

        var needMax = (mod.targetQty > 1 && mod.curQty < mod.targetQty);
        if (needMax) {
          elixirPhase = 'tap_max';
          elixirPhaseAt = now;
          elixirMaxTries++;
          if (elixirMaxTries <= 2 && mod.maxBtn) {
            performTap(mod.maxBtn, elixirMaxTries >= 2);
            elixirStatus = 'בוחר מקסימום \u00D7' + mod.targetQty + '...';
          } else if (elixirMaxTries <= 4) {
            if (mod.maxBtn) performTap(mod.maxBtn, true);
            setElixirSliderToMax(mod.container, mod.targetQty);
            elixirStatus = 'מכוון כמות ל-\u00D7' + mod.targetQty + '...';
          } else {
            stopElixir('לא הצלחתי לבחור מקסימום \u00D7' + mod.targetQty + ' (עצירת בטיחות כדי לא לשתות 1)');
            return;
          }
          updateAutoUi();
          scheduleElixir(stepWait);
          return;
        }

        elixirLastBatch = mod.curQty > 0 ? mod.curQty : mod.targetQty;
        var drinkRetry = (elixirPhase === 'select_drink');
        elixirPhase = 'wait_confirm';
        elixirPhaseAt = now;
        elixirTapTries = drinkRetry ? (elixirTapTries + 1) : 1;
        performTap(mod.drinkBtn, elixirTapTries >= 2);
        elixirStatus = 'לוחץ שתה \u00D7' + elixirLastBatch + '...';
        updateAutoUi();
        scheduleElixir(stepWait);
        return;
      }

      elixirStatus = 'מזהה כפתורים בחלון השיקוי...';
      updateAutoUi();
      scheduleElixir(350);
      return;
    }

    // ── אין חלון שיקוי פתוח: אנחנו במסך התרמיל ──
    if (elixirCfg.limit > 0 && elixirDrunk >= elixirCfg.limit) {
      stopElixir('הושג היעד (' + elixirDrunk.toLocaleString() + ' שיקויים)');
      return;
    }

    if (hasOtherOpenModal()) {
      if (!elixirWrongModalAt) elixirWrongModalAt = now;
      if (now - elixirWrongModalAt > 1200) {
        stopElixir('נפתח חלון שאינו שיקוי ההתעלות (עצירת בטיחות)');
        return;
      }
      scheduleElixir(350);
      return;
    }
    elixirWrongModalAt = 0;

    if (elixirPhase === 'wait_open') {
      if (now - elixirPhaseAt < 1400) {
        scheduleElixir(240);
        return;
      }
    }

    var slot = findElixirSlot();
    if (slot) {
      elixirMissingCnt = 0;
      var isRetryOpen = (elixirPhase === 'wait_open');
      elixirPhase = 'wait_open';
      elixirPhaseAt = now;
      elixirTapTries = isRetryOpen ? (elixirTapTries + 1) : 1;
      elixirMaxTries = 0;
      performTap(slot, elixirTapTries >= 2);
      elixirStatus = 'פותח שיקוי ההתעלות...';
      updateAutoUi();
      if (elixirTapTries >= 6) {
        stopElixir('לא הצלחתי לפתוח את שיקוי ההתעלות');
        return;
      }
      scheduleElixir(stepWait);
      return;
    }

    // השיקוי לא נמצא בתרמיל
    if (elixirBagRem === 0 && elixirCycles > 0) {
      stopElixir('\uD83C\uDF89 נגמרו כל שיקויי ההתעלות! (נשתו ' + elixirDrunk.toLocaleString() + ')');
      return;
    }

    if (isOnInventoryScreen() && (elixirCycles > 0 || elixirHeroImg || elixirTileImg)) {
      elixirMissingCnt++;
      if (elixirMissingCnt >= 5) {
        stopElixir('\uD83C\uDF89 נגמרו שיקויי ההתעלות! (נשתו ' + elixirDrunk.toLocaleString() + ')');
        return;
      }
      elixirStatus = 'בודק אם נותרו שיקויים (' + elixirMissingCnt + '/5)...';
      updateAutoUi();
      scheduleElixir(450);
      return;
    }

    elixirPhase = 'wait_learn';
    elixirStatus = 'גע פעם אחת בשיקוי ההתעלות בתרמיל...';
    updateAutoUi();
    scheduleElixir(500);
  }

  autoBadge.addEventListener('click', function (e) {
    e.stopPropagation();
    var el = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    var a = el ? el.getAttribute('data-a') : '';
    if (a === 'abstop') { if (elixirRun) stopElixir('נעצר על ידך'); else stopAuto('נעצר על ידך'); }
    else if (a === 'abdim') setBlackout(true);
    else toggleAuto();
  });

  autoEl.addEventListener('click', function (e) {
    e.stopPropagation();
    var el = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    if (!el) return;
    var a = el.getAttribute('data-a'), v = el.getAttribute('data-v');
    if (a === 'autoclose') toggleAuto();
    else if (a === 'atab') { autoTab = v; lsSet('autotab', v); renderAuto(); }
    else if (a === 'alf') { autoLogFilter = v; lsSet('autologf', v); openRoundGrp = null; renderAuto(); }
    else if (a === 'alv') { autoLogView = v; lsSet('autologv', v); renderAuto(); }
    else if (a === 'als') { autoLogSort = v; lsSet('autologs', v); renderAuto(); }
    else if (a === 'algrp') { openRoundGrp = (openRoundGrp === v ? null : v); renderAuto(); }
    else if (a === 'amult') { autoCfg.mult = +v || 1; lsSet('autocfg', autoCfg); renderAuto(); }
    else if (a === 'await') { autoCfg.waitMs = +v || 1500; lsSet('autocfg', autoCfg); renderAuto(); }
    else if (a === 'alim') { autoCfg.limit = +v || 0; lsSet('autocfg', autoCfg); renderAuto(); }
    else if (a === 'aawake') {
      autoCfg.keepAwake = !autoCfg.keepAwake;
      lsSet('autocfg', autoCfg);
      if (autoRun) setScreenAwake(autoCfg.keepAwake);
      renderAuto();
    }
    else if (a === 'aldel') {
      lsSet('autorounds', lsGet('autorounds', []).filter(function (r) { return r.id !== v; }));
      renderAuto();
    }
    else if (a === 'alcopy') {
      var list = filterAutoRounds(lsGet('autorounds', []));
      if (!list.length) toast('אין סבבים להעתקה', 2000);
      else copyText(formatRoundsTextExport(list));
    }
    else if (a === 'aljson') {
      copyText(JSON.stringify(filterAutoRounds(lsGet('autorounds', [])), null, 1));
    }
    else if (a === 'alraw') {
      var rv = lsGet('autovicraw', null);
      if (rv && rv.text) copyText(rv.text);
      else toast('עדיין לא נקלט מסך ניצחון', 2200);
    }
    else if (a === 'alclr') {
      if (Date.now() - clearRoundsArm < 3000) {
        lsSet('autorounds', []);
        clearRoundsArm = 0;
        renderAuto();
        toast('יומן הסבבים נוקה', 1800);
      } else {
        clearRoundsArm = Date.now();
        toast('לחץ שוב תוך 3 שניות כדי למחוק את כל יומן הסבבים', 3000);
      }
    }
    else if (a === 'adim') { autoCfg.dimSec = +v || 0; lsSet('autocfg', autoCfg); renderAuto(); }
    else if (a === 'adimnow') { lastTouch = Date.now(); setScreenAwake(true); setBlackout(true); }
    else if (a === 'adbg') copyText(dumpAutoDebug());
    else if (a === 'astart') startAuto();
    else if (a === 'astop') stopAuto('נעצר על ידך');
    else if (a === 'esp') { elixirCfg.stepMs = +v || 450; lsSet('elixircfg', elixirCfg); renderAuto(); }
    else if (a === 'elim') { elixirCfg.limit = +v || 0; lsSet('elixircfg', elixirCfg); renderAuto(); }
    else if (a === 'estart') startElixir();
    else if (a === 'estop') stopElixir('נעצר על ידך');
    else if (a === 'erst') {
      elixirHeroImg = ''; elixirTileImg = ''; lockedElixirTileEl = null; lastElixirSlotInfo = null;
      lsSet('elixir_hero_v18', ''); lsSet('elixir_tile_v18', '');
      toast('זיהוי תמונת השיקוי אופס – פתח פעם אחת את שיקוי ההתעלות', 2600);
      renderAuto();
    }
    else if (a === 'edbg') copyText(dumpElixirDebug());
  });

  // ── טבלת AFK ──
  var tb = document.createElement('div');
  tb.id = 'cotkhp-tbl';
  tb.setAttribute('data-cotkhp', '1');
  tb.style.display = 'none';
  document.body.appendChild(tb);
  var tblOpen = false, openSrc = null, cur = [], clearArm = 0;

  var POT_KEY_RE = /שיקוי|potion/i;
  var POT_SPENT_RE = /הוצא|נצרכ|used|spent|consumed/i;
  function calcPotionsNet(oth) {
    var net = 0, has = false;
    var ks = Object.keys(oth || {});
    for (var i = 0; i < ks.length; i++) {
      var k = ks[i];
      if (!POT_KEY_RE.test(k)) continue;
      has = true;
      var v = oth[k] || 0;
      if (POT_SPENT_RE.test(k)) net -= v;
      else net += v;
    }
    return { has: has, net: net };
  }
  function getSrcDiff(src) {
    var m = String(src || '').match(/\((רגיל|סיוט|גיהנום|מגה מוות)\)$/);
    return m ? m[1] : '';
  }
  function mval(g, k) {
    if (k === 'potnet') return g.potNet || 0;
    return k.indexOf('o:') === 0 ? (g.other[k.slice(2)] || 0) : (g[k] || 0);
  }
  function rate(g, k) { return g.dur > 0 ? mval(g, k) / g.dur * 3600 : 0; }
  function groups() {
    var map = {}, list = [];
    lsGet('runs', []).sort(byT).forEach(function (r) {
      var k = r.src || 'לא ידוע';
      var g = map[k];
      if (!g) { g = map[k] = { src: k, rawSrc: r.src || '', n: 0, dur: 0, xp: 0, gold: 0, fights: 0, potNet: 0, hasPot: false, other: {}, last: 0, runs: [], win: {} }; list.push(g); }
      g.n++; g.runs.push(r);
      if (r.t > g.last) g.last = r.t;
    });
    list.forEach(function (g) {
      g.runs.slice(-WINDOW).forEach(function (r) {
        g.win[r.id] = true;
        g.dur += r.dur; g.xp += r.xp || 0; g.gold += r.gold || 0; g.fights += r.fights || 0;
        var pn = calcPotionsNet(r.other);
        if (pn.has) { g.hasPot = true; g.potNet += pn.net; }
        Object.keys(r.other || {}).forEach(function (l) { g.other[l] = (g.other[l] || 0) + r.other[l]; });
      });
    });
    return list;
  }
  function metricList() {
    var cnt = {}, order = [], hasAnyPot = false;
    lsGet('runs', []).forEach(function (r) {
      Object.keys(r.other || {}).forEach(function (k) {
        if (POT_KEY_RE.test(k)) hasAnyPot = true;
        if (!cnt[k]) { cnt[k] = 0; order.push(k); }
        cnt[k]++;
      });
    });
    order.sort(function (a, b) { return cnt[b] - cnt[a]; });
    var base = [['xp', 'ניסיון'], ['gold', 'זהב'], ['fights', 'קרבות']];
    if (hasAnyPot) base.push(['potnet', 'מאזן שיקויים']);
    return base.concat(order.slice(0, 6).map(function (k) { return ['o:' + k, k]; }));
  }
  function otherStr(oth) {
    var ks = Object.keys(oth || {}).slice(0, 6);
    return ks.map(function (k) { return ' · ' + esc(k) + ': ' + fmtN(oth[k]); }).join('');
  }
  function renderTbl() {
    var allGs = groups(), mets = metricList(), lbl = {};
    mets.forEach(function (m) { lbl[m[0]] = m[1]; });
    if (sortMode !== 'recent' && !lbl[sortMode]) sortMode = 'xp';
    var dCounts = { all: allGs.length, 'רגיל': 0, 'סיוט': 0, 'גיהנום': 0, 'מגה מוות': 0 };
    allGs.forEach(function (g) {
      var d = getSrcDiff(g.src);
      if (d && (d in dCounts)) dCounts[d]++;
    });
    if (diffFilter !== 'all' && !(diffFilter in dCounts)) diffFilter = 'all';
    var gs = diffFilter === 'all' ? allGs : allGs.filter(function (g) { return getSrcDiff(g.src) === diffFilter; });
    var extra = (sortMode === 'xp' || sortMode === 'gold' || sortMode === 'recent') ? 'fights' : sortMode;
    gs.sort(function (a, b) { return sortMode === 'recent' ? b.last - a.last : rate(b, sortMode) - rate(a, sortMode); });
    cur = gs;
    var accLabel = getActiveAccLabel();
    var h = '<div class="cx-h"><b>מעקב AFK (v' + VERSION + (accLabel ? ' · ' + esc(accLabel) : '') + ')</b><span class="cx-x" data-a="close">\u2715</span></div>';
    h += '<div class="cx-dfbar">' +
      '<span class="cx-df' + (diffFilter === 'all' ? ' on' : '') + '" data-a="dfilt" data-v="all">הכל (' + dCounts.all + ')</span>' +
      '<span class="cx-df' + (diffFilter === DIFF_NORM ? ' on' : '') + '" data-a="dfilt" data-v="' + DIFF_NORM + '">' + DIFF_NORM + (dCounts[DIFF_NORM] ? ' (' + dCounts[DIFF_NORM] + ')' : '') + '</span>' +
      '<span class="cx-df' + (diffFilter === DIFF_NIGHT ? ' on' : '') + '" data-a="dfilt" data-v="' + DIFF_NIGHT + '">\uD83D\uDC80 ' + DIFF_NIGHT + (dCounts[DIFF_NIGHT] ? ' (' + dCounts[DIFF_NIGHT] + ')' : '') + '</span>' +
      '<span class="cx-df' + (diffFilter === DIFF_HELL ? ' on' : '') + '" data-a="dfilt" data-v="' + DIFF_HELL + '">\uD83D\uDD25 ' + DIFF_HELL + (dCounts[DIFF_HELL] ? ' (' + dCounts[DIFF_HELL] + ')' : '') + '</span>' +
      '<span class="cx-df' + (diffFilter === DIFF_MEGA ? ' on' : '') + '" data-a="dfilt" data-v="' + DIFF_MEGA + '">\u2620\uFE0F ' + DIFF_MEGA + (dCounts[DIFF_MEGA] ? ' (' + dCounts[DIFF_MEGA] + ')' : '') + '</span>' +
      '</div><div>';
    mets.forEach(function (m) {
      h += '<span class="cx-c' + (sortMode === m[0] ? ' on' : '') + '" data-a="sort" data-v="' + esc(m[0]) + '">' + esc(m[1]) + "/ש׳</span>";
    });
    h += '<span class="cx-c' + (sortMode === 'recent' ? ' on' : '') + '" data-a="sort" data-v="recent">אחרונים</span></div>';
    h += '<div class="cx-n">ממוצע של ' + WINDOW + ' הריצות האחרונות לכל מפלצת ודרגה (משוקלל לפי משך) · ● = נספרת בממוצע</div>';
    if (!allGs.length) {
      h += '<div class="cx-e">עדיין אין נתונים. כשתחזור מקרב AFK והמשחק יציג "בזמן שלא היית כאן" – הסיכום יישמר כאן אוטומטית (עם הפרדה בין רגיל, סיוט, גיהנום ומגה מוות).</div>';
    } else if (!gs.length) {
      h += '<div class="cx-e">אין עדיין ריצות שמורות בדרגת <b>' + esc(diffFilter) + '</b>. לחץ על "הכל" כדי לראות את שאר הדרגות.</div>';
    } else {
      h += "<table><tr><th>מקור</th><th>זמן</th><th>ניסיון/ש׳</th><th>זהב/ש׳</th><th>" + esc(lbl[extra]) + "/ש׳</th></tr>";
      gs.forEach(function (g, i) {
        var best = i === 0 && sortMode !== 'recent';
        var extraVal = rate(g, extra);
        var extraHtml = extra === 'potnet'
          ? (g.hasPot ? '<span class="' + (extraVal >= 0 ? 'cx-pos' : 'cx-neg') + '">' + fmtSignedN(extraVal) + '</span>' : '—')
          : fmtN(extraVal);
        h += '<tr class="cx-g' + (best ? ' best' : '') + '" data-a="grp" data-v="' + i + '"><td>' + (best ? '\u2605 ' : '') +
          formatSrcHtml(g.src) + ' (' + (g.n > WINDOW ? WINDOW + '/' + g.n : g.n) + ')</td><td>' + fmtD(g.dur) + '</td><td>' + fmtN(rate(g, 'xp')) + '</td><td>' +
          fmtN(rate(g, 'gold')) + '</td><td>' + extraHtml + '</td></tr>';
        if (openSrc === g.src) {
          h += '<tr class="sub-bar"><td colspan="5"><span class="cx-rnm" data-a="rnmg" data-v="' + i + '">\u270F\uFE0F ' +
            (g.rawSrc ? 'שנה שם / דרגה' : 'מי האויב? תן שם') + '</span></td></tr>';
          g.runs.slice().reverse().forEach(function (r) {
            h += '<tr class="sub"><td colspan="5">' + (g.win[r.id] ? '\u25CF ' : '') + fmtDate(r.t) + ' · ' + fmtD(r.dur) + ' · ' + fmtN(r.xp) + ' ניסיון · ' +
              fmtN(r.gold) + ' זהב · ' + (r.fights || 0) + ' קרבות' + otherStr(r.other) +
              ' <span class="cx-d" data-a="rnmr" data-v="' + esc(r.id) + '">\u270F\uFE0F</span><span class="cx-d" data-a="del" data-v="' + esc(r.id) + '">\uD83D\uDDD1</span></td></tr>';
          });
        }
      });
      h += '</table>';
    }
    h += '<div class="cx-f"><span class="cx-c" data-a="copy">העתק נתונים</span>' +
      '<span class="cx-c" data-a="bdbg">העתק מצב קרב</span>' +
      '<span class="cx-c" data-a="dbg">העתק טקסט גולמי</span><span class="cx-c" data-a="clear">נקה הכל</span></div>';
    tb.innerHTML = h;
  }
  function toggleTbl() {
    if (accOpen) { accOpen = false; accEl.style.display = 'none'; }
    if (autoOpen) { autoOpen = false; autoEl.style.display = 'none'; }
    tblOpen = !tblOpen;
    tb.style.display = tblOpen ? 'block' : 'none';
    if (tblOpen) {
      renderTbl();
      scheduleAfk(120, true);
    }
  }
  function copyText(t) {
    var ok = false;
    try {
      var ta = document.createElement('textarea');
      ta.value = t;
      ta.setAttribute('data-cotkhp', '1');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch (e) {}
    if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(function () { toast('הועתק'); }, function () { toast('ההעתקה נכשלה'); });
      return;
    }
    toast(ok ? 'הועתק' : 'ההעתקה נכשלה');
  }
  tb.addEventListener('click', function (e) {
    e.stopPropagation();
    var el = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    if (!el) return;
    var a = el.getAttribute('data-a'), v = el.getAttribute('data-v');
    if (a === 'close') toggleTbl();
    else if (a === 'dfilt') { diffFilter = v; lsSet('dfilt', v); openSrc = null; renderTbl(); }
    else if (a === 'sort') { sortMode = v; lsSet('sort', v); renderTbl(); }
    else if (a === 'grp') { var g = cur[+v]; if (g) { openSrc = openSrc === g.src ? null : g.src; renderTbl(); } }
    else if (a === 'rnmg') {
      var gg = cur[+v];
      if (gg) openEdit({
        title: gg.rawSrc ? 'שינוי שם / דרגה: ' + gg.rawSrc : 'מי האויב?',
        sub: 'השם ישתנה בכל ' + gg.n + ' הריצות של הקבוצה. אם תבחר שם שכבר קיים – הקבוצות יתאחדו.' + (gg.rawSrc ? ' ריצות עתידיות שיזוהו בשם הישן ייכנסו לשם החדש.' : ''),
        value: gg.rawSrc, okLabel: 'שמור שינוי', skipLabel: 'ביטול',
        onOk: function (name) { renameGroup(gg.rawSrc, name); }
      });
    }
    else if (a === 'rnmr') {
      var rr = lsGet('runs', []).filter(function (x) { return x.id === v; })[0];
      if (rr) openEdit({
        title: 'להעביר את הריצה הזו לאויב / דרגה אחרת?',
        sub: fmtDate(rr.t) + ' · ' + fmtD(rr.dur) + ' · ' + fmtN(rr.xp) + ' ניסיון · נוכחי: ' + (rr.src || 'לא ידוע'),
        value: rr.src, okLabel: 'העבר', skipLabel: 'ביטול',
        onOk: function (name) { renameRun(rr.id, name); }
      });
    }
    else if (a === 'del') { lsSet('runs', lsGet('runs', []).filter(function (r) { return r.id !== v; })); renderTbl(); }
    else if (a === 'copy') copyText(JSON.stringify(lsGet('runs', []), null, 1));
    else if (a === 'bdbg') copyText(dumpBattleState());
    else if (a === 'dbg') copyText(JSON.stringify(lsGet('debug', []), null, 1));
    else if (a === 'clear') {
      if (Date.now() - clearArm < 3000) { lsSet('runs', []); clearArm = 0; renderTbl(); toast('הנתונים נמחקו', 1800); }
      else { clearArm = Date.now(); toast('לחץ שוב תוך 3 שניות כדי למחוק הכל', 3000); }
    }
  });

  // ── שאלה: "האם זה משהו חדש?" ──
  var ask = document.createElement('div');
  ask.id = 'cotkhp-ask';
  ask.setAttribute('data-cotkhp', '1');
  document.body.appendChild(ask);
  function fmtRatio(r) { return r >= 1 ? 'פי ' + r.toFixed(1) : Math.round(r * 100) + '% מהקודם'; }
  function renderAsk() {
    var q = lsGet('pending', []);
    if (!q.length) { ask.style.display = 'none'; ask.innerHTML = ''; return; }
    var p = q[0];
    var h = '<div class="cx-t">\u26A0 שינוי משמעותי: ' + formatSrcHtml(p.run.src) + (q.length > 1 ? ' (+' + (q.length - 1) + ' ממתינים)' : '') + '</div>';
    p.ch.diffs.forEach(function (d) {
      h += '<div>' + esc(d.label) + "/ש׳: <b>" + fmtN(d.now) + '</b> (ממוצע קודם ' + fmtN(d.before) + ' · ' + fmtRatio(d.ratio) + ')</div>';
    });
    h += '<div>זמן: ' + fmtD(p.run.dur) + ' · האם זה משהו חדש?</div>';
    h += '<span class="cx-c cx-y" data-a="askyes">כן, חדש – מחק ישנים</span><span class="cx-c" data-a="askno">לא – הוסף כרגיל</span>';
    ask.innerHTML = h;
    ask.style.display = 'block';
  }
  ask.addEventListener('click', function (e) {
    e.stopPropagation();
    var el = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    if (!el) return;
    var a = el.getAttribute('data-a');
    var q = lsGet('pending', []);
    if (!q.length) return;
    var p = q.shift();
    lsSet('pending', q);
    if (a === 'askyes') {
      var runs = lsGet('runs', []);
      var kept = runs.filter(function (r) { return r.src !== p.run.src; });
      kept.push(p.run);
      lsSet('runs', kept);
      toast('עודכן: נמחקו ' + (runs.length - (kept.length - 1)) + ' ריצות ישנות של ' + p.run.src + ' – ההתחלה מחדש', 4500);
    } else {
      addRun(p.run);
      toast('נוסף כריצה רגילה', 2500);
    }
    renderAsk();
    if (tblOpen) renderTbl();
  });
  renderAsk();

  // ── שינוי שם ──
  function renameGroup(oldRaw, newName) {
    newName = cleanName(newName);
    if (!newName) return;
    var runs = lsGet('runs', []), n = 0;
    runs.forEach(function (r) { if ((r.src || '') === oldRaw) { r.src = newName; n++; } });
    lsSet('runs', runs);
    ['pending', 'nameq'].forEach(function (k) {
      var q = lsGet(k, []);
      q.forEach(function (p) { if ((p.run.src || '') === oldRaw) p.run.src = newName; });
      lsSet(k, q);
    });
    if (oldRaw) {
      var al = lsGet('alias', {});
      Object.keys(al).forEach(function (k) { if (al[k] === oldRaw) al[k] = newName; });
      al[oldRaw] = newName;
      lsSet('alias', al);
    }
    openSrc = newName;
    toast('עודכן: ' + n + ' ריצות → ' + newName, 3500);
    if (tblOpen) renderTbl();
  }
  function renameRun(id, newName) {
    newName = cleanName(newName);
    if (!newName) return;
    var runs = lsGet('runs', []);
    runs.forEach(function (r) { if (r.id === id) r.src = newName; });
    lsSet('runs', runs);
    openSrc = newName;
    toast('הריצה הועברה אל ' + newName, 3000);
    if (tblOpen) renderTbl();
  }

  // ── חלון עריכת שם + בחירת דרגה מהירה (רגיל / סיוט / גיהנום / מגה מוות) ──
  var edit = document.createElement('div');
  edit.id = 'cotkhp-edit';
  edit.setAttribute('data-cotkhp', '1');
  document.body.appendChild(edit);
  var editCfg = null;
  function openEdit(cfg) {
    editCfg = cfg;
    var h = '<div class="cx-t">' + esc(cfg.title) + '</div>';
    if (cfg.sub) h += '<div class="cx-s">' + esc(cfg.sub) + '</div>';
    h += '<input type="text" dir="auto" maxlength="48" id="cotkhp-edit-in" value="' + esc(cfg.value || '') + '" placeholder="הקלד שם…">';
    if (!cfg.hideDiff) {
      h += '<div class="cx-dbar"><span style="font-size:11px;color:#999">דרגה:</span>' +
        '<span class="cx-dchip cx-db-norm" data-a="ediff" data-v="' + DIFF_NORM + '">' + DIFF_NORM + '</span>' +
        '<span class="cx-dchip cx-db-night" data-a="ediff" data-v="' + DIFF_NIGHT + '">\uD83D\uDC80 ' + DIFF_NIGHT + '</span>' +
        '<span class="cx-dchip cx-db-hell" data-a="ediff" data-v="' + DIFF_HELL + '">\uD83D\uDD25 ' + DIFF_HELL + '</span>' +
        '<span class="cx-dchip cx-db-mega" data-a="ediff" data-v="' + DIFF_MEGA + '">\u2620\uFE0F ' + DIFF_MEGA + '</span></div>';
    }
    var names = cfg.hideSug ? [] : knownNames().filter(function (n) { return n !== cfg.value; }).slice(0, 12);
    if (names.length) {
      h += '<div class="cx-sub2">או בחר מהקיימים:</div><div class="cx-sug">';
      names.forEach(function (n) { h += '<span class="cx-chip" data-a="echip" data-v="' + esc(n) + '">' + esc(n) + '</span>'; });
      h += '</div>';
    }
    h += '<div><span class="cx-c cx-y" data-a="eok">' + esc(cfg.okLabel || 'שמור') + '</span>' +
      '<span class="cx-c" data-a="eskip">' + esc(cfg.skipLabel || 'ביטול') + '</span></div>';
    edit.innerHTML = h;
    edit.style.display = 'block';
  }
  function closeEdit() {
    edit.style.display = 'none';
    edit.innerHTML = '';
    editCfg = null;
    showNextNameAsk();
  }
  edit.addEventListener('click', function (e) {
    e.stopPropagation();
    var el = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    if (!el || !editCfg) return;
    var a = el.getAttribute('data-a'), inp = document.getElementById('cotkhp-edit-in');
    if (a === 'echip') {
      inp.value = el.getAttribute('data-v');
    } else if (a === 'ediff') {
      var curVal = cleanName(inp.value);
      if (curVal) inp.value = applyDiffToName(curVal, el.getAttribute('data-v'));
      else toast('הקלד קודם שם אויב', 1800);
    } else if (a === 'eok') {
      var name = cleanName(inp.value);
      if (!name) { toast('הקלד שם או בחר מהרשימה', 2000); return; }
      var cfg = editCfg; editCfg = null;
      cfg.onOk(name);
      closeEdit();
    } else if (a === 'eskip') {
      var cfg2 = editCfg; editCfg = null;
      if (cfg2.onSkip) cfg2.onSkip();
      closeEdit();
    }
  });

  // ── שאלה: איזה אויב היה ב-AFK ──
  function resolveName(runId, name) {
    var q = lsGet('nameq', []), idx = -1;
    q.forEach(function (x, i) { if (x.run.id === runId) idx = i; });
    if (idx < 0) return;
    var p = q.splice(idx, 1)[0];
    lsSet('nameq', q);
    p.run.src = name;
    var res = finalizeRun(p.run);
    if (res === 'saved') {
      toast('נשמר' + (name ? ' בשם ' + name : ' כ"לא ידוע"'), 3000);
      if (tblOpen) renderTbl();
    } else {
      renderAsk();
    }
  }
  function showNextNameAsk() {
    if (editCfg) return;
    var q = lsGet('nameq', []);
    if (!q.length) return;
    var p = q[0];
    var defDiff = p.diff || '';
    openEdit({
      title: p.guess ? 'לאיזה אויב שייכת הריצה? (לא בטוח)' : 'לא זיהיתי את האויב',
      sub: 'AFK של ' + fmtD(p.run.dur) + ' · ' + fmtN(p.run.xp) + ' ניסיון · ' + fmtN(p.run.gold) + ' זהב' +
        (defDiff ? ' · דרגה שזוהתה: ' + defDiff : '') +
        (p.guess ? ' · הניחוש שלי: ' + p.guess : '') + (q.length > 1 ? ' · (+' + (q.length - 1) + ' ממתינים)' : ''),
      value: p.guess || '', okLabel: 'שמור בשם הזה', skipLabel: 'דלג (לא ידוע)',
      onOk: function (name) {
        if (defDiff && !DIFF_SUFFIX_RE.test(name)) name = applyDiffToName(name, defDiff);
        resolveName(p.run.id, name);
      },
      onSkip: function () { resolveName(p.run.id, ''); }
    });
  }
  showNextNameAsk();

  // ── לולאת עדכון קלה ומסתגלת (750ms בקרב פעיל, 1500ms במנוחה, מושהית ברקע ובמגע) ──
  var empty = 0, lastHtml = '', tmUpd = 0;
  function scheduleUpd(ms) {
    if (destroyed) return;
    clearTimeout(tmUpd);
    tmUpd = setTimeout(tickUpd, ms);
  }
  function upd() {
    var needDetails = enabled && !collapsed;
    var data = getHpBars(needDetails);
    var inBattle = data.enemies.length > 0 || data.party.length > 0 || !!data.herd;
    if (!inBattle) {
      empty++;
      if (empty >= 2) hideMon();
      if (empty >= 6) {
        diffCacheKey = '';
        diffCacheVal = DIFF_NORM;
        diffRetryAt = 0;
      }
      return false;
    }
    empty = 0;
    noteBattle(data);
    tryAutoNameAccount(data.party);
    if (!enabled) { hideMon(); return true; }
    if (!collapsed) {
      var html = '';
      var dBadge = data.diff ? diffBadgeHtml(data.diff) : '';
      if (data.herd) {
        var hd = data.herd;
        html += '<div class="S"><div class="L"><span>' + esc(hd.name) + '</span>' + dBadge + '</div>';
        if (hd.unitMax > 0) {
          html += '<div class="H"><b>' + esc(fmtOne(hd.unitMax)) + ' חיים לאחד</b>, ' + Math.round(hd.rem) + ' מתוך ' + Math.round(hd.total) + '</div>';
          html += bar({ n: 'חיים לאחד', hp: hd.unitHp, mx: hd.unitMax, a: hd.unitHp > 0, active: true });
        } else {
          html += '<div class="H">נותרו <b>' + Math.round(hd.rem) + ' מתוך ' + Math.round(hd.total) + '</b> <span style="opacity:.6">(חיים לאחד לא זוהו)</span></div>';
        }
        html += bar({ n: 'נותרו', hp: hd.rem, mx: hd.total, a: hd.rem > 0 });
        html += '</div>';
      } else if (data.enemies.length > 0) {
        var alive = 0;
        for (var i = 0; i < data.enemies.length; i++) {
          if (data.enemies[i].a && data.enemies[i].hp > 0) alive++;
        }
        html += '<div class="S"><div class="L"><span>Enemies (' + alive + '/' + data.enemies.length + ')</span>' + dBadge + '</div>';
        for (var j = 0; j < data.enemies.length; j++) html += bar(data.enemies[j]);
        html += '</div>';
      }
      if (data.party.length > 0) {
        html += '<div class="S"><div class="L">Party</div>';
        for (var k = 0; k < data.party.length; k++) {
          data.party[k].party = true;
          html += bar(data.party[k]);
        }
        html += '</div>';
      }
      if (html !== lastHtml) { ct.innerHTML = html; lastHtml = html; }
    }
    showMon();
    return true;
  }
  function tickUpd() {
    tmUpd = 0;
    if (destroyed || document.hidden) return;
    if (Date.now() - lastTouch < 400) { scheduleUpd(400); return; }
    var t0 = Date.now();
    var inBattle = false;
    try { inBattle = upd(); } catch (e) { reportErr(e); }
    var elapsed = Date.now() - t0;
    var nextMs = (inBattle && enabled && !collapsed) ? 750 : 1500;
    // הגנה אוטומטית: אם ריצה אחת לקחה מעל 25ms, מרחיבים את המרווח כדי שהמשחק יישאר חלק
    if (elapsed > 25) nextMs = Math.max(nextMs, 1500);
    scheduleUpd(nextMs);
  }
  function onVis() {
    if (!document.hidden) {
      if (blackoutOn && !autoRun && !elixirRun) setBlackout(false);
      if (autoRun && !autoTm) scheduleAuto(250);
      if (elixirRun && !elixirTm) scheduleElixir(250);
      scheduleUpd(250);
      scheduleAfk(600, true);
    }
  }
  function onFocus() {
    scheduleAfk(600, true);
  }
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('focus', onFocus);
  tickUpd();
  resumeAutoIfNeeded();

  // ── API ──
  window.__mobHpOverlay = {
    parse: parseReport,
    dump: dumpBattleState,
    diff: function () { return getBattleDifficulty(document.querySelector('[data-hp]'), null, 'api', true); },
    runs: function () { return lsGet('runs', []); },
    pending: function () { return lsGet('pending', []); },
    nameq: function () { return lsGet('nameq', []); },
    groups: groups,
    rounds: function () { return lsGet('autorounds', []); },
    startAuto: startAuto,
    stopAuto: stopAuto,
    startElixir: startElixir,
    stopElixir: stopElixir,
    destroy: function (reloading) {
      destroyed = true;
      clearTimeout(tmUpd);
      clearTimeout(tmAfk);
      clearTimeout(ttT);
      clearTimeout(autoTm);
      clearTimeout(elixirTm);
      if (!reloading || (!autoRun && !elixirRun)) {
        setScreenDimNative(false, '');
        setScreenAwake(false);
      }
      if (!reloading) {
        try { delete window.__cotkOnScreenWake; } catch (e) {}
        try { delete window.__cotkOnProfileFocus; } catch (e) {}
        try { delete window.__cotkOnProfileBlur; } catch (e) {}
      }
      window.removeEventListener('resize', onResize);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('pointerdown', onTouch, true);
      document.removeEventListener('click', onGhostShield, true);
      document.removeEventListener('mousedown', onGhostShield, true);
      document.removeEventListener('mouseup', onGhostShield, true);
      document.removeEventListener('touchend', onGhostShield, true);
      document.removeEventListener('visibilitychange', onVis);
      [o, dock, accEl, autoEl, autoBadge, blackoutEl, tb, tt, ask, edit, styleEl].forEach(function (n) { if (n && n.remove) n.remove(); });
      delete window.__mobHpOverlay;
    }
  };
})();
} catch (err) {
  try {
    var b = document.createElement('div');
    b.setAttribute('data-cotkhp', '1');
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#7f1d1d;color:#fff;font:12px/1.4 sans-serif;padding:6px 10px;direction:ltr;word-break:break-all';
    b.textContent = 'COTK HP v4.19 load error: ' + (err && err.message ? err.message : err);
    (document.body || document.documentElement).appendChild(b);
  } catch (e2) {}
}
