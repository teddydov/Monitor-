// ==UserScript==
// @name         COTK HP Monitor (Mobile)
// @namespace    playcotk-hp-monitor
// @version      2.5
// @description  מוניטור חיים צף + תצוגת עדר + כפתור רענון דף + מעקב AFK
// @match        https://www.playcotk.com/*
// @match        https://playcotk.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

try {
(function mobHpOverlay() {
  if (window.__mobHpOverlay) window.__mobHpOverlay.destroy();

  var MAX_MOBS = 8;

  function extractName(lbl) {
    if (!lbl) return '???';
    if (typeof lbl === 'string') return lbl;
    if (typeof lbl !== 'object') return String(lbl);
    var p = lbl.props;
    if (!p) return '???';
    var ch = p.children;
    if (ch && ch.props && ch.props.character && ch.props.character.name) {
      return ch.props.character.name;
    }
    if (Array.isArray(ch)) {
      for (var i = 0; i < ch.length; i++) {
        if (typeof ch[i] === 'string' && ch[i].length > 0) return ch[i];
      }
    }
    if (typeof ch === 'string') return ch;
    if (p.title) return p.title;
    if (p.name) return p.name;
    return '???';
  }

  function getBaseName(label) {
    var m = label.match(/^(.+?)\s*\d+\/\d+$/);
    return m ? m[1].trim() : label.replace(/\s*\d+$/, '').trim();
  }

  function mobMaxHp(m) {
    if (!m || typeof m !== 'object') return 0;
    return m.maxHP || m.maxHp || m.startHp || m.max_hp || m.hpMax || m.hp || 0;
  }

  function mobAlive(m) {
    if (!m || typeof m !== 'object') return false;
    return ('alive' in m) ? (!!m.alive && m.hp > 0) : (m.hp > 0);
  }

  function findBattleState() {
    var bars = document.querySelectorAll('[data-hp]');
    if (bars.length === 0) return null;
    var el = bars[0];
    var fk = Object.keys(el).find(function (k) {
      return k.indexOf('__reactFiber$') === 0 || k.indexOf('__reactInternalInstance$') === 0;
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
    if (!bs || typeof bs !== 'object') return null;
    var skip = { log: 1, usedOnce: 1, atk: 1, initRolls: 1, riderStrikes: 1, party: 1, allies: 1, players: 1, companions: 1 };
    var found = null;
    Object.keys(bs).forEach(function (k) {
      if (skip[k]) return;
      var v = bs[k];
      if (Array.isArray(v) && v.length > 0 && v[0] && typeof v[0] === 'object' &&
          typeof v[0].hp === 'number' && ('alive' in v[0] || typeof v[0].maxHP === 'number' || typeof v[0].maxHp === 'number' || typeof v[0].startHp === 'number')) {
        if (!found || v.length > found.arr.length) {
          found = { key: k, arr: v, activeIndex: bs.activeIndex };
        }
      }
    });
    return found;
  }

  // חיפוש חיי יחידה בודדת במקרה שהעדר לא נשמר כמערך מפלצות אלא כשדות נפרדים ב-battle_state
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
            label = extractName(p.label); cur = p.current; mx = p.max; break;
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
    var herd = null;
    var domEnemy = enemies.length === 1 ? enemies[0] : null;
    var isHerdLabel = !!(domEnemy && /עדר|horde|swarm|pack/i.test(domEnemy.n));

    if (mobData && mobData.arr.length > MAX_MOBS) {
      var arr = mobData.arr;
      var total = arr.length;
      var aliveArr = arr.filter(mobAlive);
      var rem = aliveArr.length;
      if (domEnemy && domEnemy.mx > total) {
        rem = domEnemy.hp;
        total = domEnemy.mx;
      }
      var curMob = null;
      if (typeof mobData.activeIndex === 'number' && arr[mobData.activeIndex] && mobAlive(arr[mobData.activeIndex])) {
        curMob = arr[mobData.activeIndex];
      }
      if (!curMob) {
        for (var d = 0; d < aliveArr.length; d++) {
          if (aliveArr[d].hp < mobMaxHp(aliveArr[d])) { curMob = aliveArr[d]; break; }
        }
      }
      if (!curMob) curMob = aliveArr[0] || arr[0];
      herd = {
        name: baseName !== '???' ? baseName : mobData.key,
        rem: rem,
        total: total,
        unitHp: curMob ? Math.max(0, curMob.hp) : 0,
        unitMax: curMob ? mobMaxHp(curMob) : 0
      };
      enemies = [];
    } else if (mobData && mobData.arr.length > 1 && mobData.arr.length <= MAX_MOBS) {
      enemies = [];
      var bn = baseName !== '???' ? baseName : mobData.key;
      var tot = mobData.arr.length;
      mobData.arr.forEach(function (m, idx) {
        enemies.push({
          n: bn + ' ' + (tot - idx),
          hp: Math.max(0, m.hp),
          mx: mobMaxHp(m),
          a: mobAlive(m),
          active: idx === mobData.activeIndex
        });
      });
    } else if (domEnemy) {
      if (mobData && mobData.arr.length === 1 && domEnemy.mx > 1 && (isHerdLabel || domEnemy.mx !== mobMaxHp(mobData.arr[0]))) {
        var one = mobData.arr[0];
        herd = {
          name: baseName !== '???' ? baseName : mobData.key,
          rem: domEnemy.hp,
          total: domEnemy.mx,
          unitHp: Math.max(0, one.hp),
          unitMax: mobMaxHp(one)
        };
        enemies = [];
      } else if (isHerdLabel) {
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

    return { enemies: enemies, party: party, herd: herd };
  }

  // ════════════════════════════════════════════════════════════
  //  v2.5: תצוגת עדר, כפתור רענון דף, זיכרון מיקום ומעקב AFK
  // ════════════════════════════════════════════════════════════
  var VERSION = '2.5';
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
    '#mob-hp-overlay{position:fixed;top:8px;left:8px;z-index:99999;background:rgba(10,8,5,.88);',
    'border:1px solid rgba(212,175,55,.4);border-radius:6px;padding:2px 6px 4px;',
    'font-family:system-ui,sans-serif;font-size:11px;color:#e8dcc8;min-width:185px;max-width:255px;',
    'pointer-events:none;user-select:none;-webkit-user-select:none;box-shadow:0 2px 12px rgba(0,0,0,.5);',
    'direction:ltr;text-align:left}',
    '#mob-hp-overlay .T{pointer-events:auto;touch-action:none;cursor:move;font-size:11px;',
    'color:rgba(212,175,55,.8);padding:5px 0;display:flex;justify-content:space-between;align-items:center}',
    '#mob-hp-overlay .X{cursor:pointer;padding:0 10px;font-size:18px;line-height:1;opacity:.8}',
    '#mob-hp-overlay.C #mho-c{display:none}',
    '#mob-hp-overlay .S{margin-bottom:5px;padding-bottom:3px;border-bottom:1px solid rgba(212,175,55,.15)}',
    '#mob-hp-overlay .S:last-child{margin-bottom:0;padding-bottom:0;border-bottom:none}',
    '#mob-hp-overlay .L{font-size:10px;color:rgba(212,175,55,.6);margin-bottom:2px;text-transform:uppercase;letter-spacing:.4px}',
    '#mob-hp-overlay .H{direction:rtl;text-align:right;font-size:11px;color:#f5e6c8;margin:2px 0 4px;line-height:1.35}',
    '#mob-hp-overlay .H b{color:#f0c040}',
    '#mob-hp-overlay .R{display:flex;align-items:center;gap:5px;margin-bottom:2px}',
    '#mob-hp-overlay .R.A{outline:1px solid rgba(212,175,55,.3);outline-offset:1px;border-radius:3px}',
    '#mob-hp-overlay .N{flex:0 0 auto;max-width:74px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}',
    '#mob-hp-overlay .W{flex:1;height:9px;background:rgba(255,255,255,.08);border-radius:3px;overflow:hidden}',
    '#mob-hp-overlay .F{height:100%;border-radius:3px;transition:width .15s ease}',
    '#mob-hp-overlay .hh{background:linear-gradient(90deg,#2d8a4e,#4ade80)}',
    '#mob-hp-overlay .hm{background:linear-gradient(90deg,#b8860b,#f0c040)}',
    '#mob-hp-overlay .hl{background:linear-gradient(90deg,#991b1b,#ef4444)}',
    '#mob-hp-overlay .hd{background:#333;width:0!important}',
    '#mob-hp-overlay .hp{background:linear-gradient(90deg,#1d6fa5,#60a5fa)}',
    '#mob-hp-overlay .V{flex:0 0 auto;font-size:10px;color:#aaa;min-width:52px;text-align:left;font-variant-numeric:tabular-nums}',
    '#mob-hp-overlay .D .N{color:#666;text-decoration:line-through}',
    '#mob-hp-overlay .D .V{color:#555}',
    '#cotkhp-dock{position:fixed;top:8px;left:8px;z-index:100000;display:flex;gap:6px;padding:3px;',
    'border-radius:24px;background:rgba(0,0,0,.3);touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab}',
    '#cotkhp-dock .cx-b{width:36px;height:36px;border-radius:50%;background:rgba(10,8,5,.9);',
    'border:2px solid #4ade80;display:flex;align-items:center;justify-content:center;font-size:17px;line-height:1}',
    '#cotkhp-dock .cx-b.off{border-color:rgba(212,175,55,.35);opacity:.45;filter:grayscale(1)}',
    '#cotkhp-dock .cx-b[data-a=tbl]{border-color:rgba(212,175,55,.6)}',
    '#cotkhp-dock .cx-b[data-a=ref]{border-color:rgba(96,165,250,.75)}',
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
    '#cotkhp-edit .cx-t{color:#f0c040;font-size:14px;font-weight:bold;margin-bottom:4px}',
    '#cotkhp-edit .cx-s{font-size:11px;color:#bbb;margin-bottom:8px;line-height:1.4}',
    '#cotkhp-edit .cx-sub2{font-size:11px;color:#999;margin-top:8px}',
    '#cotkhp-edit input{width:100%;box-sizing:border-box;padding:9px 10px;border-radius:6px;',
    'border:1px solid rgba(212,175,55,.5);background:#1b1610;color:#fff;font:15px system-ui,sans-serif;outline:none}',
    '#cotkhp-edit .cx-sug{margin-top:4px;display:flex;flex-wrap:wrap;gap:6px}',
    '#cotkhp-edit .cx-chip{padding:6px 11px;border-radius:14px;background:rgba(212,175,55,.15);',
    'border:1px solid rgba(212,175,55,.35);font-size:12px;cursor:pointer}',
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
    if (t && t.class
