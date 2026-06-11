/*
 * Bashquest HUD - the right sidebar. Three panels derived from session
 * state + the VFS, re-rendered on every change event:
 *   - HP:       an HP bar from $HP (green -> marigold -> red, flash on hit)
 *   - Backpack:  inventory chips from $I, each with a procedural SVG glyph
 *   - Map:      a graph of DISCOVERED rooms only (no pre-spoiling)
 *
 * These mirror the `status` / `quest` builtins, so the CLI and the GUI read
 * the same underlying state.
 */
(function (NS) {
  'use strict';
  var U = NS.util;
  var hpEl, hpFill, hpNum, statsEl, invEl, goldEl, mapEl;
  var lastHp = null, maxHp = 0;

  // ── procedural item glyphs (no embedded images, per the asset rule) ──
  function glyph(name) {
    var key = name.toLowerCase();
    var g = {
      sword:  '<path d="M3 13l6-6 1-4 4 1-6 6-1 1-1 1zM3 13l-1 1 1 1 1-1z" fill="#c9ccd6" stroke="#8a8f9c"/>',
      amulet: '<circle cx="8" cy="10" r="4" fill="#e0b84a" stroke="#9a7b15"/><path d="M6 5l2 3 2-3" fill="none" stroke="#9a7b15"/>',
      coins:  '<ellipse cx="6" cy="9" rx="4" ry="3" fill="#e0b84a" stroke="#9a7b15"/><ellipse cx="10" cy="11" rx="4" ry="3" fill="#e8c75e" stroke="#9a7b15"/>',
      crystal:'<path d="M8 2l4 5-4 7-4-7z" fill="#9fd6e8" stroke="#4f9fb0"/>',
      crown:  '<path d="M3 12l1-7 3 4 1-5 1 5 3-4 1 7z" fill="#e0b84a" stroke="#9a7b15"/>',
      key:    '<circle cx="5" cy="6" r="3" fill="none" stroke="#e0b84a" stroke-width="2"/><path d="M7 8l6 6M11 12l2 0M13 10l2 0" stroke="#e0b84a" stroke-width="2"/>',
      gem:    '<path d="M8 2l5 4-5 8-5-8z" fill="#7fd1a0" stroke="#2f9e6b"/>',
      potion: '<path d="M6 2h4v3l2 6a3 3 0 01-8 0l2-6z" fill="#9fd6e8" stroke="#4f9fb0"/>',
       duck:   '<circle cx="9" cy="8" r="4" fill="#e0b84a"/><circle cx="11" cy="7" r="1" fill="#222"/><path d="M13 8l3 1-3 1z" fill="#d8762a"/>',
      skull:  '<path d="M8 2a5 5 0 00-5 5v2.5l1 1.5v1.5h2v1h4v-1h2v-1.5l1-1.5V7a5 5 0 00-5-5z" fill="#d7dbe2" stroke="#8a8f9c"/><circle cx="6" cy="8" r="1.3" fill="#222"/><circle cx="10" cy="8" r="1.3" fill="#222"/>'
    };
    if (g[key]) return g[key];
    // alias a few synonyms
    if (/potion|flask|elixir|draught|vial/.test(key)) return g.potion;   // pocketed potions + the healing flask (F8)
    if (/emerald|jewel|ruby|diamond/.test(key)) return g.gem;
    if (/orb|pearl/.test(key)) return g.crystal;
    if (/bracelet|ring|trinket/.test(key)) return g.amulet;
    return '<circle cx="8" cy="8" r="4" fill="#b9c4a4" stroke="#7c8a63"/>';
  }
  function chip(name, equipped) {
    return '<span class="bq-chip' + (equipped ? ' bq-chip-equipped' : '') + '" title="' +
      (equipped ? 'equipped' : U.escapeHtml(name)) + '"><svg viewBox="0 0 16 16" aria-hidden="true">' +
      glyph(name) + '</svg>' + U.escapeHtml(name) + '</span>';
  }

  function renderHp() {
    var hp = NS.state.hp();
    if (hp == null) { hpFill.style.width = '0%'; hpNum.innerHTML = '-'; lastHp = null; return; }
    // R49: denominator is $MAXHP (matches `status`), so the bar reflects the
    // level-grown max - not just the highest HP seen this session.
    var maxEnv = parseInt(NS.state.session.env.MAXHP, 10) || 0;
    if (hp > maxHp) maxHp = hp;
    var denom = Math.max(maxEnv, hp, 1);
    var ratio = Math.max(0, Math.min(1, hp / denom));
    hpFill.style.width = (ratio * 100).toFixed(0) + '%';
    hpFill.className = 'bq-hp-fill' + (ratio <= 0.25 ? ' crit' : ratio <= 0.5 ? ' warn' : '');
    hpNum.textContent = hp + ' / ' + denom;
    if (lastHp != null && hp < lastHp) { hpEl.classList.remove('bq-hp-flash'); void hpEl.offsetWidth; hpEl.classList.add('bq-hp-flash'); }
    lastHp = hp;
  }

  // R37/R38/R39: compact stat readout under the HP bar -- Level (with XP),
  // Attack (level bonus + equipped-weapon magic), and AC (armor + shield).
  function renderStats() {
    if (!statsEl) return;
    var e = NS.state.session.env;
    var lvl = parseInt(e.LVL, 10) || 1, xp = parseInt(e.XP, 10) || 0;
    var atk = (parseInt(e.ATK, 10) || 0) + (parseInt(e.WHIT, 10) || 0);
    var ac = parseInt(e.AC, 10) || 10;
    var tc = U.titleCase;
    var wpn = e.WEAPON ? tc(e.WEAPON) + ' ' + (e.WDICE || 1) + 'd' + (e.WSIDES || 3) : 'unarmed';
    var arm = e.ARMOR ? tc(e.ARMOR) : (e.SHIELD ? '' : 'none');
    if (e.SHIELD) arm = (e.ARMOR ? tc(e.ARMOR) + ' + ' : '') + tc(e.SHIELD);
    function row(label, val, sub) {
      return '<div class="bq-stat"><span class="bq-stat-k">' + label + '</span>' +
        '<span class="bq-stat-v">' + U.escapeHtml(val) + (sub ? ' <span class="bq-stat-sub">' + U.escapeHtml(sub) + '</span>' : '') + '</span></div>';
    }
    // R49: an XP bar that fills toward the next level (curve T(L)=50*(L-1)*L).
    var Tl = 50 * (lvl - 1) * lvl, Tn = 50 * lvl * (lvl + 1);
    var into = xp - Tl, span = Tn - Tl;
    var pct = (lvl >= 99) ? 100 : Math.max(0, Math.min(100, span > 0 ? (into / span) * 100 : 0));
    var xpNum = (lvl >= 99) ? 'MAX' : (into + ' / ' + span);
    var xpRow = '<div class="bq-stat bq-stat-bar"><span class="bq-stat-k">XP</span>' +
      '<span class="bq-xp-num">' + U.escapeHtml(xpNum) + '</span>' +
      '<span class="bq-xp-track"><span class="bq-xp-fill" style="width:' + pct.toFixed(0) + '%"></span></span></div>';
    statsEl.innerHTML =
      row('LVL', String(lvl), '') +
      xpRow +
      row('ATK', '+' + atk, wpn) +
      row('AC', String(ac), arm);
  }

  function renderInv() {
    var items = NS.state.inventory();
    var e = NS.state.session.env;
    var gold = parseInt(e.GOLD, 10) || 0;     // R34: gold rides on the Backpack header line
    // mark the equipped weapon/armor/shield so their chips get a green glow
    var equipped = {};
    if (e.WEAPON) equipped[e.WEAPON] = 1;
    if (e.ARMOR) equipped[e.ARMOR] = 1;
    if (e.SHIELD) equipped[e.SHIELD] = 1;
    if (goldEl) goldEl.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">' + glyph('coins') + '</svg><b>' + gold + '</b> gp';
    // R32: once you have met a foe, a clickable Bestiary chip leads the backpack
    var bestN = Object.keys(NS.state.session.bestiary || {}).length;
    var bestChip = bestN ? '<span class="bq-chip bq-chip-bestiary" data-act="bestiary" role="button" tabindex="0" ' +
      'title="Open the Bestiary (' + bestN + ' foe' + (bestN === 1 ? '' : 's') + ' met)">' +
      '<svg viewBox="0 0 16 16" aria-hidden="true">' + glyph('skull') + '</svg>Bestiary</span>' : '';
    var body = bestChip + (items.length ? items.map(function (n) { return chip(n, equipped[n]); }).join('') : '');
    invEl.innerHTML = body || '<div class="bq-inv-empty">empty</div>';
  }

  // ── minimap (R16): discovered rooms as a `tree`-style directory listing,
  // because the dungeon IS a directory tree. Undiscovered ancestors of a
  // discovered room are synthesized (you passed through them to get there).
  function renderMap() {
    var disc, full = !!NS.state.session.fullmap, seen = null;
    if (full) {                                     // R54 cheat: chart the WHOLE folder tree, live
      disc = [];
      (function walk(node, path) {
        if (!node || node.type !== 'dir') return;
        disc.push(path || '/');
        Object.keys(node.children).sort().forEach(function (k) { walk(node.children[k], (path === '/' ? '' : path) + '/' + k); });
      })(NS.vfs.getRoot(), '/');
      // mark rooms the player has actually visited; the rest render gray
      seen = {};
      (NS.game && NS.game.discoveredList ? NS.game.discoveredList() : []).forEach(function (p) { seen[p] = true; });
    } else {
      disc = (NS.game && NS.game.discoveredList) ? NS.game.discoveredList() : [NS.state.session.cwd];
    }
    if (!disc.length) { mapEl.innerHTML = '<div class="bq-map-empty">uncharted</div>'; return; }

    var root = { name: '/', path: '/', children: {} };
    disc.forEach(function (p) {
      var node = root, path = '';
      U.splitPath(p).forEach(function (s) {
        path += '/' + s;
        node = node.children[s] || (node.children[s] = { name: s, path: path, children: {} });
      });
    });

    var cur = NS.state.session.cwd, rows = [];
    function row(prefix, name, path) {
      var unseen = full && !seen[path] && path !== cur;     // fullmap: rooms you have not visited render gray
      rows.push('<div class="bq-map-row' + (path === cur ? ' cur' : '') + (unseen ? ' bq-map-unseen' : '') + '">' +
        U.escapeHtml(prefix + name) + '</div>');
    }
    // the dungeon root shows as ~ (matches the prompt); in Totality Mode `/`
    // is the real system root, so label it `/` there (R44).
    row('', (NS.state.session.totality ? '/' : '~'), '/');
    (function walk(node, prefix) {
      var names = Object.keys(node.children).sort();
      names.forEach(function (nm, i) {
        var ch = node.children[nm], last = (i === names.length - 1);
        row(prefix + (last ? '└── ' : '├── '), ch.name, ch.path);
        walk(ch, prefix + (last ? '    ' : '│   '));
      });
    })(root, '');
    mapEl.innerHTML = '<div class="bq-map-tree">' + rows.join('') + '</div>';
  }

  function render() {
    if (!hpFill) return;
    renderHp(); renderStats(); renderInv(); renderMap();
  }

  function init() {
    hpEl = document.querySelector('.bq-hud-hp');
    hpFill = document.getElementById('bq-hp-fill');
    hpNum = document.getElementById('bq-hp-num');
    statsEl = document.getElementById('bq-stats');
    invEl = document.getElementById('bq-inv');
    goldEl = document.getElementById('bq-gold');
    mapEl = document.getElementById('bq-map');
    NS.state.onChange(render);
    render();
  }

  function resetScale() { maxHp = 0; lastHp = null; }

  NS.hud = { init: init, render: render, resetScale: resetScale };
})(window.bashquest = window.bashquest || {});
