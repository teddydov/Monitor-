// ==UserScript==
// @name         COTK HP Monitor (Mobile)
// @namespace    playcotk-hp-monitor
// @version      2.3
// @description  מוניטור חיים צף + כפתור הפעלה/כיבוי + זיכרון מיקום + מעקב AFK עם ממוצע 4 ריצות, זיהוי שינוי ועריכת שם אויב
// @match        https://www.playcotk.com/*
// @match        https://playcotk.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

try {
(function mobHpOverlay() {
  if (window.__mobHpOverlay) window.__mobHpOverlay.destroy();

  var MAX_MOBS = 8;

  function extractName(lbl, depth) {
    if (!lbl || (depth || 0) > 6) return '???';
    if (typeof lbl === 'string') {
      var t = lbl.trim();
      return t || '???';
    }
    if (typeof lbl !== 'object') return String(lbl);
    if (Array.isArray(lbl)) {
      for (var i = 0; i < lbl.length; i++) {
        var r = extractName(lbl[i], (depth || 0) + 1);
        if (r && r !== '???') return r;
      }
      return '???';
    }
    var p = lbl.props;
    if (!p) return '???';
    var ch = p.children;
    if (ch && ch.props && ch.props.character && ch.props.character.name) {
      return ch.props.character.name;
    }
    if (ch !== undefined && ch !== null) {
      var res = extractName(ch, (depth || 0) + 1);
      if (res && res !== '???') return res;
    }
    if (p.title) return p.title;
    if (p.name) return p.name;
    return '???';
  }

  function getBaseName(label) {
    var m = label.match(/^(.+?)\s*\d+\/\d+$/);
    return m ? m[1].trim() : label.replace(/\s*\d+$/, '').trim();
  }

  function findBattleState() {
    var bars = document.querySelectorAll('[data-hp]');
    if (bars.length === 0) return null;
    var el = bars[0];
    var fk = Object.keys(el).find(function (k) {
      return k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$');
    });
    if (!fk || !el[fk]) return null;
    var f = el[fk];
    for (var i = 0; i < 40 && f; i++) {
      var p = f.memoizedProps || f.pendingProps;
      if (p && p.value && typeof p.value === 'object') {
        var v = p.value;
        if (v.spectatedCharacter && v.spectatedCharacter.battle_state) {
          try { return JSON.parse(v.spectatedCharacter.battle_state); } catch (e) {}
        }
        if (v.character && v.character.battle_state) {
          try { return JSON.parse(v.character.battle_state); } catch (e) {}
        }
        if (v.battle_state && typeof v.battle_state === 'string') {
          try { return JSON.parse(v.battle_state); } catch (e) {}
        }
      }
      var hook = f.memoizedState;
      var hi = 0;
      while (hook && hi < 30) {
        var ms = hook.memoizedState;
        if (ms && typeof ms === 'object' && !Array.isArray(ms)) {
          if (ms.battle_state && typeof ms.battle_state === 'string' && ms.battle_state.length > 2) {
            try { return JSON.parse(ms.battle_state); } catch (e) {}
          }
          var ks = Object.keys(ms);
          for (var ki = 0; ki < ks.length; ki++) {
            var val = ms[ks[ki]];
            if (val && typeof val === 'object' && val.battle_state && typeof val.battle_state === 'string' && val.battle_state.length > 2) {
              try { return JSON.parse(val.battle_state); } catch (e) {}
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
    if (!bs) return null;
    var found = null;
    Object.keys(bs).forEach(function (k) {
      if (k === 'log' || k === 'usedOnce' || k === 'atk' || k === 'initRolls' || k === 'riderStrikes') return;
      var v = bs[k];
      if (Array.isArray(v) && v.length > 0 && v[0] && typeof v[0] === 'object' &&
          typeof v[0].hp === 'number' && 'alive' in v[0]) {
        found = { key: k, arr: v, activeIndex: bs.activeIndex };
      }
    });
    return found;
  }

  function getHpBars() {
    var bars = document.querySelectorAll('[data-hp]');
    var enemies = [], party = [];
    var baseName = '???';

    bars.forEach(function (el) {
      var fk = Object.keys(el).find(function (k) {
        return k.indexOf('__reactFiber$') === 0 || k.indexOf('__reactInternalInstance$') === 0;
      });
      var label = '???', cur = 0, mx = 0;
      if (fk && el[fk]) {
        var f = el[fk];
        for (var i = 0; i < 12 && f; i++) {
          var p = f.memoizedProps || f.pendingProps;
          if (p && typeof p.current === 'number' && typeof p.max === 'number') {
            label = extractName(p.label, 0); cur = p.current; mx = p.max; break;
          }
          f = f.return;
        }
      }
      if (mx === 0) {
        var s = el.getAttribute('data-hp');
        if (s) { var pts = s.split('/'); cur = parseInt(pts[0]) || 0; mx = parseInt(pts[1]) || 0; }
      }
      var tone = el.getAttribute('data-tone');
      if (!tone) {
        baseName = getBaseName(label);
        enemies.push({ n: label, hp: cur, mx: mx, a: cur > 0 });
      } else {
        party.push({ n: label, hp: cur, mx: mx, a: cur > 0 });
      }
    });

    var bs = findBattleState();
    var mobData = findMonsterArray(bs);
    if (mobData && mobData.arr.length > 0 && baseName === '???') {
      var m0 = mobData.arr[0];
      var fallbackName = (m0 && (m0.name || m0.title)) || mobData.key;
      if (fallbackName) {
        baseName = String(fallbackName);
        enemies.forEach(function (e) { if (e.n === '???') e.n = baseName; });
      }
    }
    if (mobData && mobData.arr.length > 1 && mobData.arr.length <= MAX_MOBS) {
      enemies = [];
      var bn = baseName !== '???' ? baseName : mobData.key;
      var total = mobData.arr.length;
      mobData.arr.forEach(function (m, idx) {
        enemies.push({
          n: bn + ' ' + (total - idx),
          hp: Math.max(0, m.hp),
          mx: m.maxHP || m.maxHp || m.startHp || 0,
          a: m.alive,
          active: idx === mobData.activeIndex
        });
      });
    }

    return { enemies: enemies, party: party };
  }

  // ════════════════════════════════════════════════════════════
  //  v2.3: זיכרון מיקום, כפתור צף, מעקב AFK ועריכת שם אויב
  // ════════════════════════════════════════════════════════════
  var VERSION = '2.3';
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

  var enabled = lsGet('enabled', true);
  var collapsed = lsGet('collapsed', false);
  var sortMode = lsGet('sort', 'xp');

  // ── CSS ──
  var styleEl = document.createElement('style');
  styleEl.id = 'cotkhp-style';
  styleEl.textContent = [
    '#mob-hp-overlay{position:fixed;top:8px;left:8px;z-index:99999;background:rgba(10,8,5,.85);',
    'border:1px solid rgba(212,175,55,.4);border-radius:6px;padding:2px 6px 4px;',
    'font-family:system-ui,sans-serif;font-size:11px;color:#e8dcc8;min-width:170px;max-width:230px;',
    'pointer-events:none;user-select:none;-webkit-user-select:none;box-shadow:0 2px 12px rgba(0,0,0,.5);',
    'direction:ltr;text-align:left}',
    '#mob-hp-overlay .T{pointer-events:auto;touch-action:none;cursor:move;font-size:11px;',
    'color:rgba(212,175,55,.8);padding:5px 0;display:flex;justify-content:space-between;align-items:center}',
    '#mob-hp-overlay .X{cursor:pointer;padding:0 10px;font-size:18px;line-height:1;opacity:.8}',
    '#mob-hp-overlay.C #mho-c{display:none}',
    '#mob-hp-overlay .S{margin-bottom:5px;padding-bottom:3px;border-bottom:1px solid rgba(212,175,55,.15)}',
    '#mob-hp-overlay .S:last-child{margin-bottom:0;padding-bottom:0;border-bottom:none}',
    '#mob-hp-overlay .L{font-size:10px;color:rgba(212,175,55,.5);margin-bottom:2px;text-transform:uppercase;letter-spacing:.5px}',
    '#mob-hp-overlay .R{display:flex;align-items:center;gap:5px;margin-bottom:2px}',
    '#mob-hp-overlay .R.A{outline:1px solid rgba(212,175,55,.3);outline-offset:1px;border-radius:3px}',
    '#mob-hp-overlay .N{flex:0 0 auto;max-width:70px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}',
    '#mob-hp-overlay .W{flex:1;height:9px;background:rgba(255,255,255,.08);border-radius:3px;overflow:hidden}',
    '#mob-hp-overlay .F{height:100%;border-radius:3px;transition:width .15s ease}',
    '#mob-hp-overlay .hh{background:linear-gradient(90deg,#2d8a4e,#4ade80)}',
    '#mob-hp-overlay .hm{background:linear-gradient(90deg,#b8860b,#f0c040)}',
    '#mob-hp-overlay .hl{background:linear-gradient(90deg,#991b1b,#ef4444)}',
    '#mob-hp-overlay .hd{background:#333;width:0!important}',
    '#mob-hp-overlay .hp{background:linear-gradient(90deg,#1d6fa5,#60a5fa)}',
    '#mob-hp-overlay .V{flex:0 0 auto;font-size:10px;color:#aaa;min-width:50px;text-align:left;font-variant-numeric:tabular-nums}',
    '#mob-hp-overlay .D .N{color:#666;text-decoration:line-through}',
    '#mob-hp-overlay .D .V{color:#555}',
    '#cotkhp-dock{position:fixed;top:8px;left:8px;z-index:100000;display:flex;gap:6px;padding:3px;',
    'border-radius:24px;background:rgba(0,0,0,.3);touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab}',
    '#cotkhp-dock .cx-b{width:36px;height:36px;border-radius:50%;background:rgba(10,8,5,.9);',
    'border:2px solid #4ade80;display:flex;align-items:center;justify-content:center;font-size:17px;line-height:1}',
    '#cotkhp-dock .cx-b.off{border-color:rgba(212,175,55,.35);opacity:.45;filter:grayscale(1)}',
    '#cotkhp-dock .cx-b[data-a=tbl]{border-color:rgba(212,175,55,.6)}',
    '#cotkhp-tbl{position:fixed;left:4px;right:4px;bottom:4px;max-height:72vh;overflow:auto;z-index:100001;',
    'background:rgba(10,8,5,.97);border:1px solid rgba(212,175,55,.5);border-radius:8px;padding:8px;',
    'font:12px system-ui,sans-serif;color:#e8dcc8;direction:rtl;text-align:right;box-shadow:0 4px 20px rgba(0,0,0,.7)}',
    '#cotkhp-tbl .cx-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:14px}',
    '#cotkhp-tbl .cx-x{padding:2px 10px;cursor:pointer;font-size:16px}',
    '#cotkhp-tbl .cx-c,#cotkhp-ask .cx-c,#cotkhp-edit .cx-c{display:inline-block;padding:6px 12px;margin:6px 0 0 8px;border:1px solid rgba(212,175,55,.4);',
    'border-radius:14px;font-size:11px;cursor:pointer}',
    '#cotkhp-tbl .cx-c.on{background:rgba(212,175,55,.3);color:#fff}',
    '#cotkhp-tbl .cx-n{font-size:10px;color:#999;margin:0 0 6px}',
    '#cotkhp-ask{position:fixed;left:6px;right:6px;bottom:80px;z-index:100003;background:rgba(10,8,5,.97);',
    'border:1px solid #f0c040;border-radius:8px;padding:8px 10px;font:12px/1.5 system-ui,sans-serif;color:#e8dcc8;',
    'direction:rtl;text-align:right;display:none;box-shadow:0 4px 20px rgba(0,0,0,.7)}',
    '#cotkhp-ask .cx-t{color:#f0c040;font-size:13px;margin-bottom:2px}',
    '#cotkhp-ask .cx-y,#cotkhp-edit .cx-y{background:rgba(212,175,55,.3);color:#fff}',
    '#cotkhp-edit{position:fixed;left:8px;right:8px;top:18%;z-index:100004;background:rgba(14,11,7,.98);',
    'border:1px solid #f0c040;border-radius:10px;padding:12px;font:13px system-ui,sans-serif;color:#e8dcc8;',
    'direction:rtl;text-align:right;display:none;box-shadow:0 8px 28px rgba(0,0,0,.85)}',
    '#cotkhp-edit .cx-t{color:#f0c040;font-size:14px;font-weight:bold;margin-bottom:8px}',
    '#cotkhp-edit input{width:100%;box-sizing:border-box;padding:8px 10px;border-radius:6px;',
    'border:1px solid rgba(212,175,55,.5);background:#1b1610;color:#fff;font:14px system-ui,sans-serif;outline:none}',
    '#cotkhp-edit .cx-sug{margin-top:6px;display:flex;flex-wrap:wrap;gap:4px}',
    '#cotkhp-edit .cx-chip{padding:4px 9px;border-radius:12px;background:rgba(212,175,55,.15);',
    'border:1px solid rgba(212,175,55,.35);font-size:11px;cursor:pointer}',
    '#cotkhp-tbl table{width:100%;border-collapse:collapse}',
    '#cotkhp-tbl th,#cotkhp-tbl td{padding:6px 3px;border-bottom:1px solid rgba(212,175,55,.15);font-size:11px;text-align:center}',
    '#cotkhp-tbl th:first-child,#cotkhp-tbl td:first-child{text-align:right}',
    '#cotkhp-tbl th{color:rgba(212,175,55,.8);font-weight:normal}',
    '#cotkhp-tbl tr.cx-g{cursor:pointer}',
    '#cotkhp-tbl tr.best td{color:#9be28b}',
    '#cotkhp-tbl tr.sub td{background:rgba(255,255,255,.05);font-size:10px;color:#bbb;text-align:right}',
    '#cotkhp-tbl tr.sub-bar td{background:rgba(212,175,55,.08);text-align:right;padding:4px 6px}',
    '#cotkhp-tbl .cx-rnm{display:inline-block;padding:3px 9px;border-radius:10px;border:1px solid rgba(212,175,55,.5);',
    'color:#f0c040;font-size:11px;cursor:pointer}',
    '#cotkhp-tbl .cx-d{cursor:pointer;padding:2px 6px;font-size:12px}',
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

  // ── מיקום זכור + גרירה ──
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
  function makeDrag(el, handle, key, onTap) {
    var s = null;
    handle.addEventListener('pointerdown', function (e) {
      var r = el.getBoundingClientRect();
      s = { sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, moved: false, t: e.target };
      try { handle.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    handle.addEventListener('pointermove', function (e) {
      if (!s) return;
      if (!s.moved && Math.abs(e.clientX - s.sx) + Math.abs(e.clientY - s.sy) > 8) s.moved = true;
      if (s.moved) setPos(el, e.clientX - s.ox, e.clientY - s.oy);
    });
    function end(tap) {
      if (!s) return;
      var d = s; s = null;
      if (d.moved) savePos(el, key);
      else if (tap && onTap) onTap(d.t);
    }
    handle.addEventListener('pointerup', function () { end(true); });
    handle.addEventListener('pointercancel', function () { end(false); });
  }

  makeDrag(o, T, 'mon', function (t) {
    if (t && t.classList && t.classList.contains('X')) {
      collapsed = !collapsed;
      lsSet('collapsed', collapsed);
      applyCollapsed();
    }
  });

  // ── הכפתורים הצפים ──
  var dock = document.createElement('div');
  dock.id = 'cotkhp-dock';
  dock.setAttribute('data-cotkhp', '1');
  dock.innerHTML = '<div class="cx-b" data-a="mon">\u2764\uFE0F</div><div class="cx-b" data-a="tbl">\uD83D\uDCCA</div>';
  document.body.appendChild(dock);
  var dockMon = dock.querySelector('[data-a=mon]');
  function applyEnabled() {
    if (enabled) dockMon.classList.remove('off'); else dockMon.classList.add('off');
  }
  applyEnabled();
  var pd = lsGet('pos_dock', null);
  if (pd && typeof pd.x === 'number') setPos(dock, pd.x, pd.y);
  else setPos(dock, window.innerWidth - dock.offsetWidth - 8, 8);

  var shown = false;
  function showMon() { if (!shown) { shown = true; o.style.display = ''; restorePos(o, 'mon'); } }
  function hideMon() { if (shown) { shown = false; o.style.display = 'none'; } }

  function act(a) {
    if (a === 'mon') {
      enabled = !enabled;
      lsSet('enabled', enabled);
      applyEnabled();
      if (!enabled) hideMon();
      toast(enabled ? 'מוניטור חיים פעיל – יופיע בזמן קרב' : 'מוניטור חיים כבוי – לא יופיע עד שתלחץ שוב', 2200);
    } else if (a === 'tbl') {
      toggleTbl();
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

  // ── עזרי תצוגה ──
  function hc(p) { return p <= 0 ? 'hd' : p <= 25 ? 'hl' : p <= 60 ? 'hm' : 'hh'; }
  function fmt(h, m) {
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
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
    return String(n);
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

  // ── זיהוי הקרב הנוכחי ──
  var battle = lsGet('battle', { sig: '', first: 0, last: 0 });
  var battleSaved = 0;
  function noteBattle(data) {
    if (!data.enemies.length) return;
    var seenN = {}, names = [];
    data.enemies.forEach(function (e) {
      var b = getBaseName(e.n);
      if (b && b !== '???' && !seenN[b]) { seenN[b] = 1; names.push(b); }
    });
    var sig = names.join(' + ');
    var now = Date.now();
    if (sig && sig !== battle.sig) { battle = { sig: sig, first: now, last: now }; lsSet('battle', battle); battleSaved = now; }
    else if (sig) { battle.last = now; if (now - battleSaved > 5000) { lsSet('battle', battle); battleSaved = now; } }
  }

  // ── ניתוח הודעת AFK ──
  var UNITS = [
    [/(\d+(?:[.,]\d+)?)\s*(?:ימים|יום|days?\b)/gi, 86400],
    [/(\d+(?:[.,]\d+)?)\s*(?:שעות|שעה|hours?\b|hrs?\b)/gi, 3600],
    [/(\d+(?:[.,]\d+)?)\s*(?:דקות|דקה|minute
