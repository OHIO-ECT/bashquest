/*
 * Bashquest HUD - the right sidebar. Three panels derived from session
 * state + the VFS, re-rendered on every change event:
 *   - Vitality: an HP bar from $HP (green -> marigold -> red, flash on hit)
 *   - Satchel:  inventory chips from $I, each with a procedural SVG glyph
 *   - Map:      a graph of DISCOVERED rooms only (no pre-spoiling)
 *
 * These mirror the `status` / `quest` builtins, so the CLI and the GUI read
 * the same underlying state.
 */
(function (NS) {
  'use strict';
  var U = NS.util;
  var hpEl, hpFill, hpNum, invEl, mapEl;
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
       duck:   '<circle cx="9" cy="8" r="4" fill="#e0b84a"/><circle cx="11" cy="7" r="1" fill="#222"/><path d="M13 8l3 1-3 1z" fill="#d8762a"/>'
    };
    if (g[key]) return g[key];
    // alias a few synonyms
    if (/emerald|jewel|ruby|diamond/.test(key)) return g.gem;
    if (/orb|pearl/.test(key)) return g.crystal;
    if (/bracelet|ring|trinket/.test(key)) return g.amulet;
    return '<circle cx="8" cy="8" r="4" fill="#b9c4a4" stroke="#7c8a63"/>';
  }
  function chip(name) {
    return '<span class="bq-chip"><svg viewBox="0 0 16 16" aria-hidden="true">' + glyph(name) + '</svg>' + U.escapeHtml(name) + '</span>';
  }

  function renderHp() {
    var hp = NS.state.hp();
    if (hp == null) { hpFill.style.width = '0%'; hpNum.innerHTML = '&mdash;'; lastHp = null; return; }
    if (hp > maxHp) maxHp = hp;
    var denom = Math.max(maxHp, 1);
    var ratio = Math.max(0, Math.min(1, hp / denom));
    hpFill.style.width = (ratio * 100).toFixed(0) + '%';
    hpFill.className = 'bq-hp-fill' + (ratio <= 0.25 ? ' crit' : ratio <= 0.5 ? ' warn' : '');
    hpNum.textContent = hp + ' / ' + denom;
    if (lastHp != null && hp < lastHp) { hpEl.classList.remove('bq-hp-flash'); void hpEl.offsetWidth; hpEl.classList.add('bq-hp-flash'); }
    lastHp = hp;
  }

  function renderInv() {
    var items = NS.state.inventory();
    invEl.innerHTML = items.length ? items.map(chip).join('') : '<div class="bq-inv-empty">empty</div>';
  }

  // ── minimap of discovered rooms ──────────────────────────────────────
  function renderMap() {
    var disc = (NS.game && NS.game.discoveredList) ? NS.game.discoveredList() : [NS.state.session.cwd];
    var set = {}; disc.forEach(function (p) { set[p] = true; });
    if (!disc.length) { mapEl.innerHTML = '<div class="bq-map-empty">uncharted</div>'; return; }

    // group by depth
    var byDepth = {};
    disc.forEach(function (p) {
      var d = U.splitPath(p).length - 1; if (d < 0) d = 0;
      (byDepth[d] = byDepth[d] || []).push(p);
    });
    var depths = Object.keys(byDepth).map(Number).sort(function (a, b) { return a - b; });
    var pos = {}, maxRow = 0;
    depths.forEach(function (d) {
      byDepth[d].sort();
      byDepth[d].forEach(function (p, row) { pos[p] = { d: d, row: row }; if (row > maxRow) maxRow = row; });
    });
    var colW = 64, rowH = 34, padX = 14, padY = 18, nodeW = 52, nodeH = 22;
    var W = (depths[depths.length - 1]) * colW + nodeW + padX * 2;
    var H = (maxRow + 1) * rowH + padY;
    function cx(p) { return padX + pos[p].d * colW; }
    function cy(p) { return padY + pos[p].row * rowH; }

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMinYMin meet">';
    // edges: parent (dirname) -> child, when both discovered
    disc.forEach(function (p) {
      var parent = U.dirname(p);
      if (set[parent] && parent !== p) {
        svg += '<line class="bq-map-edge" x1="' + (cx(parent) + nodeW) + '" y1="' + (cy(parent) + nodeH / 2) + '" x2="' + cx(p) + '" y2="' + (cy(p) + nodeH / 2) + '"/>';
      }
    });
    var cur = NS.state.session.cwd;
    disc.forEach(function (p) {
      var isCur = (p === cur);
      var label = U.basename(p) === '/' ? '/' : U.basename(p);
      svg += '<rect class="bq-map-node' + (isCur ? ' cur' : '') + '" x="' + cx(p) + '" y="' + cy(p) + '" width="' + nodeW + '" height="' + nodeH + '" rx="5"/>';
      svg += '<text class="bq-map-label' + (isCur ? ' cur' : '') + '" x="' + (cx(p) + nodeW / 2) + '" y="' + (cy(p) + nodeH / 2 + 3) + '" text-anchor="middle">' + U.escapeHtml(label.slice(0, 8)) + '</text>';
    });
    svg += '</svg>';
    mapEl.innerHTML = svg;
  }

  function render() {
    if (!hpFill) return;
    renderHp(); renderInv(); renderMap();
  }

  function init() {
    hpEl = document.querySelector('.bq-hud-hp');
    hpFill = document.getElementById('bq-hp-fill');
    hpNum = document.getElementById('bq-hp-num');
    invEl = document.getElementById('bq-inv');
    mapEl = document.getElementById('bq-map');
    NS.state.onChange(render);
    render();
  }

  function resetScale() { maxHp = 0; lastHp = null; }

  NS.hud = { init: init, render: render, resetScale: resetScale };
})(window.bashquest = window.bashquest || {});
