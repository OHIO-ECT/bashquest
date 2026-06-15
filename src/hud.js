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

  // R113: the quest-log scroll glyph (parchment, white lines - same cream-chip
  // style as the d20 character-sheet button), rendered on the LVL stat line.
  var QUEST_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<rect x="6.5" y="5" width="11" height="14" rx="1.2" fill="#caa15a" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/>' +
    '<path d="M9.5 9h5M9.5 12h5M9.5 15h3" fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round"/>' +
    '<path d="M6.5 6.2c-1.7 0-2.7 .9-2.7 2.1 0 .9 .7 1.4 1.6 1.4h1.1V6.2z" fill="#b8893f" stroke="#fff" stroke-width="1.1" stroke-linejoin="round"/>' +
    '<path d="M17.5 17.8c1.7 0 2.7-.9 2.7-2.1 0-.9-.7-1.4-1.6-1.4h-1.1v3.5z" fill="#b8893f" stroke="#fff" stroke-width="1.1" stroke-linejoin="round"/></svg>';

  // R125: the Gear glyph - a top-half-of-armor (breastplate + pauldrons) in the
  // same cream-chip / white-line style; rides the ATK stat line and opens the
  // Gear modal (data-act="gear-window").
  var GEAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M3.5 8 Q4.5 5 7.5 5.6 Q9.5 6 10.5 8 L13.5 8 Q14.5 6 16.5 5.6 Q19.5 5 20.5 8 L18.7 13 L18 18 Q12 20 6 18 L5.3 13 Z" fill="#8794a8" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/>' +
    '<path d="M10.3 8 Q12 10 13.7 8" fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round"/>' +
    '<path d="M12 10 V17.4" fill="none" stroke="#fff" stroke-width="1.1"/></svg>';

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
    var wpn = e.WEAPON ? tc(e.WEAPON) : 'unarmed';   // R133: the weapon name rides the DMG line now (not ATK)
    var arm = e.ARMOR ? tc(e.ARMOR) : (e.SHIELD ? '' : 'none');
    if (e.SHIELD) arm = (e.ARMOR ? tc(e.ARMOR) + ' + ' : '') + tc(e.SHIELD);
    function row(label, val, sub, title) {
      return '<div class="bq-stat"' + (title ? ' title="' + U.escapeHtml(title) + '"' : '') + '><span class="bq-stat-k">' + label + '</span>' +
        '<span class="bq-stat-v">' + U.escapeHtml(val) + (sub ? ' <span class="bq-stat-sub">' + U.escapeHtml(sub) + '</span>' : '') + '</span></div>';
    }
    // R131: hover tooltips break the ATK / AC totals down by source (built from the
    // same env the values come from, so they never drift).
    var atkBase = parseInt(e.ATK, 10) || 0, whit = parseInt(e.WHIT, 10) || 0;
    var atkAbl = e.WRANGED === '1' ? 'DEX' : 'STR';   // R133: ranged weapons swing off DEX
    var atkTip = 'To hit +' + atk + ':   +' + atkBase + ' base (level + ' + atkAbl + ' + class)' + (whit ? '   +' + whit + ' weapon' : '');
    // R133: DMG - the flat bonus on every damage roll (weapon WBONUS + $DMGBON =
    // governing ability mod + worn-item dmg), shown as its own stat under ATK.
    var dice = (e.WDICE || 1) + 'd' + (e.WSIDES || 3);
    var dmgBon = (parseInt(e.WBONUS, 10) || 0) + (parseInt(e.DMGBON, 10) || 0);
    var dmgStr = dice + (dmgBon >= 0 ? '+' + dmgBon : dmgBon);
    var wbon = parseInt(e.WBONUS, 10) || 0, ablBon = parseInt(e.DMGBON, 10) || 0;
    var dmgTip = 'Damage ' + dmgStr + ' (' + atkAbl + '):   ' + dice + ' weapon' +
      (wbon ? '   +' + wbon + ' weapon bonus' : '') + (ablBon ? '   ' + (ablBon >= 0 ? '+' : '') + ablBon + ' ' + atkAbl + '/items' : '');
    var aarm = parseInt(e.AARM, 10) || 0, ashd = parseInt(e.ASHD, 10) || 0, dexM = U.abilityMod(e.DEX);
    var wornAc = (NS.builtins && NS.builtins.slotSum) ? NS.builtins.slotSum('ac') : 0;
    var hasAmulet = NS.state.inventory().indexOf('amulet') >= 0;
    var acParts = ['10 base'];
    if (aarm) acParts.push('+' + aarm + ' ' + (e.ARMOR ? tc(e.ARMOR) : 'armor'));
    if (ashd) acParts.push('+' + ashd + ' ' + (e.SHIELD ? tc(e.SHIELD) : 'shield'));
    if (hasAmulet) acParts.push('+2 amulet');
    if (dexM) acParts.push((dexM >= 0 ? '+' : '') + dexM + ' DEX');
    if (wornAc) acParts.push((wornAc >= 0 ? '+' : '') + wornAc + ' worn items');
    var acTip = 'AC ' + ac + ':   ' + acParts.join('   ');
    // R49: an XP bar that fills toward the next level (curve T(L)=50*(L-1)*L).
    var Tl = 50 * (lvl - 1) * lvl, Tn = 50 * lvl * (lvl + 1);
    var into = xp - Tl, span = Tn - Tl;
    var pct = (lvl >= 99) ? 100 : Math.max(0, Math.min(100, span > 0 ? (into / span) * 100 : 0));
    var xpNum = (lvl >= 99) ? 'MAX' : (into + ' / ' + span);
    var xpRow = '<div class="bq-stat bq-stat-bar"><span class="bq-stat-k">XP</span>' +
      '<span class="bq-xp-num">' + U.escapeHtml(xpNum) + '</span>' +
      '<span class="bq-xp-track"><span class="bq-xp-fill" style="width:' + pct.toFixed(0) + '%"></span></span></div>';
    // R113: the quest-log scroll icon rides the LVL line, pushed to the right
    // (user 2026-06-14). data-act is handled by the menu click delegate.
    var lvlRow = '<div class="bq-stat bq-stat-lvl"><span class="bq-stat-k">LVL</span>' +
      '<span class="bq-stat-v">' + lvl + '</span>' +
      '<button type="button" class="bq-cs-btn bq-quest-btn" data-act="quest-log" title="Quest Log" aria-label="Quest Log">' + QUEST_SVG + '</button></div>';
    // R125: the Gear glyph rides the ATK line (right-aligned like the quest icon),
    // opening the equipment modal. data-act handled by the menu click delegate.
    var atkRow = '<div class="bq-stat bq-stat-atk" title="' + U.escapeHtml(atkTip) + '">' +
      '<span class="bq-stat-k">ATK</span>' +
      '<span class="bq-stat-v">+' + atk + '</span>' +
      '<button type="button" class="bq-cs-btn bq-gear-btn" data-act="gear-window" title="Equipment" aria-label="Equipment">' + GEAR_SVG + '</button></div>';
    statsEl.innerHTML =
      lvlRow +
      xpRow +
      atkRow +
      row('DMG', dmgStr, wpn, dmgTip) +   // R133: damage stat, carrying the weapon name (moved off ATK)
      row('AC', String(ac), arm, acTip);
  }
  // R125: the 15-slot equipment grid, shown in the Gear modal (was the #bq-equip
  // sidebar pane). Built on demand from the same game model the status uses.
  function equipHtml() {
    var rows = (NS.game && NS.game.bodySlots) ? NS.game.bodySlots().map(function (sl) {
      var occ = NS.game.slotOccupant(sl.key);
      return '<div class="bq-slot' + (occ ? ' filled' : '') + '">' +
        '<span class="bq-slot-k">' + U.escapeHtml(sl.label) + '</span>' +
        '<span class="bq-slot-v">' + (occ ? U.escapeHtml(U.titleCase(occ)) : '-') + '</span></div>';
    }).join('') : '';
    return '<div class="bq-equip bq-equip-modal">' + rows + '</div>' +
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>';
  }

  // Collapsible HUD panes (user 2026-06-13): a header button shows/hides its body
  // and flips a caret (&#9662; down = open, &#9656; right = closed). innerHTML
  // re-renders never touch the body's own `hidden`, so the open/closed state
  // survives a re-render. Gear DEFAULTS CLOSED; Backpack + Map DEFAULT OPEN.
  function wireCollapse(headEl, bodyEl, openByDefault) {
    if (!headEl || !bodyEl) return;
    bodyEl.hidden = !openByDefault;
    function sync() {
      var open = !bodyEl.hidden;
      headEl.setAttribute('aria-expanded', open ? 'true' : 'false');
      var tw = headEl.querySelector('.bq-tw');
      if (tw) tw.innerHTML = open ? '&#9662;' : '&#9656;';
    }
    sync();
    headEl.addEventListener('click', function () { bodyEl.hidden = !bodyEl.hidden; sync(); });
  }
  // R125: the equipment grid moved from a sidebar pane (#bq-equip) to the Gear
  // modal - see equipHtml() above (opened from the ATK-line gear icon).

  function renderInv() {
    var items = NS.state.inventory();
    var e = NS.state.session.env;
    var gold = parseInt(e.GOLD, 10) || 0;     // R34: gold rides on the Backpack header line
    // mark the equipped weapon/armor/shield so their chips get a green glow
    var equipped = {};
    if (e.WEAPON) equipped[e.WEAPON] = 1;
    if (e.ARMOR) equipped[e.ARMOR] = 1;
    if (e.SHIELD) equipped[e.SHIELD] = 1;
    var slots = NS.state.session.slots || {};   // R110: worn magic items glow too
    for (var sk in slots) if (slots[sk]) equipped[slots[sk]] = 1;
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
  // The tree HTML is built by mapTreeHtml() so the HUD pane AND the Zoom modal
  // (a larger, readable view) share one renderer.
  function mapTreeHtml() {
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
    // R100 Fog of War mutator: show only the path from root to the current room
    // (you see your trail to here, not other explored branches).
    var mut = NS.state.session.mutators;
    if (mut && mut.fog && !full) {
      var cwd = NS.state.session.cwd, anc = { '/': true }, pp = '';
      U.splitPath(cwd).forEach(function (s) { pp += '/' + s; anc[pp] = true; });
      disc = disc.filter(function (p) { return anc[p]; });
    }
    if (!disc.length) { return '<div class="bq-map-empty">uncharted</div>'; }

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
    return '<div class="bq-map-tree">' + rows.join('') + '</div>';
  }
  function renderMap() { if (mapEl) mapEl.innerHTML = mapTreeHtml(); }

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
    // collapsible panes: Backpack + Map open by default (Gear is now a modal, R125)
    wireCollapse(document.getElementById('bq-inv-h'), invEl, true);
    wireCollapse(document.getElementById('bq-map-h'), mapEl, true);
    initSplitter();
    NS.state.onChange(render);
    render();
  }

  // Drag the splitter to resize the status panel widthwise. The chosen width is
  // persisted to localStorage so it sticks across reloads. (User 2026-06-13.)
  function clampHudW(w) { return Math.max(180, Math.min(640, w)); }
  function initSplitter() {
    var sp = document.getElementById('bq-hud-splitter');
    var hud = document.getElementById('bq-hud');
    if (!sp || !hud) return;
    try { var w0 = parseInt(localStorage.getItem('bashquest.hudWidth'), 10); if (w0) hud.style.flexBasis = clampHudW(w0) + 'px'; } catch (e) {}
    var dragging = false, startX = 0, startW = 0;
    sp.addEventListener('pointerdown', function (e) {
      dragging = true; startX = e.clientX; startW = hud.offsetWidth;
      sp.classList.add('dragging');
      try { sp.setPointerCapture(e.pointerId); } catch (er) {}
      e.preventDefault();
    });
    sp.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      hud.style.flexBasis = clampHudW(startW - (e.clientX - startX)) + 'px';   // HUD is on the right: drag left -> wider
    });
    function end(e) {
      if (!dragging) return;
      dragging = false; sp.classList.remove('dragging');
      try { sp.releasePointerCapture(e.pointerId); } catch (er) {}
      try { localStorage.setItem('bashquest.hudWidth', String(hud.offsetWidth)); } catch (er2) {}
    }
    sp.addEventListener('pointerup', end);
    sp.addEventListener('pointercancel', end);
  }

  function resetScale() { maxHp = 0; lastHp = null; }

  NS.hud = { init: init, render: render, resetScale: resetScale, mapTreeHtml: mapTreeHtml, equipHtml: equipHtml };
})(window.bashquest = window.bashquest || {});
