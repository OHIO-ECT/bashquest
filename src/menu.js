/*
 * Bashquest hamburger menu + simple modal. Patterned on hotrack's menu
 * dispatch: a single click delegate reads [data-act] and routes it.
 *
 * Menu entries are Title Case with NO ellipsis (ECT rule). The Dark Mode
 * row carries an Auto/Dark/Light state pill; High Visibility carries an
 * On/Off pill. Clear All Local Data renders in red (.hr-menu-danger).
 */
(function (NS) {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function buildMenu() {
    var m = $('bq-menu');
    if (!m) return;
    m.innerHTML = '' +
      '<a href="#" data-act="new-game">New Quest</a>' +
      '<a href="#" data-act="original-quest">Play Bashcrawl Quest</a>' +
      '<a href="#" data-act="save-progress">Save Progress</a>' +
      '<a href="#" data-act="load-progress">Load Progress</a>' +
      '<a href="#" data-act="show-quest">Show Quest</a>' +
      '<a href="#" data-act="show-status">Show Status</a>' +
      '<a href="#" data-act="bestiary">Bestiary</a>' +
      '<a href="#" data-act="download-history">Download History</a>' +
      '<div class="bq-menu-sub">' +
        '<a href="#" data-act="settings-toggle">' +
          '<span>Settings</span><span class="bq-sub-arrow">&#9666;</span>' +
        '</a>' +
        '<div class="bq-submenu" id="bq-settings-menu">' +
          '<a href="#" data-act="cycle-dark-mode" title="Auto (follow OS) / Dark / Light">' +
            '<span>Dark Mode</span>' +
            '<span class="bq-menu-state" data-role="bq-dark-state">Auto</span>' +
          '</a>' +
          '<a href="#" data-act="hivis">' +
            '<span>High Visibility</span>' +
            '<span class="bq-menu-state is-off" data-role="bq-hivis-state">Off</span>' +
          '</a>' +
          '<a href="#" data-act="toggle-hud">' +
            '<span>Status Panel</span>' +
            '<span class="bq-menu-state" data-role="bq-hud-state">On</span>' +
          '</a>' +
          '<a href="#" class="hr-menu-danger" data-act="clear-local">Clear All Local Data</a>' +
        '</div>' +
      '</div>' +
      '<a href="#" data-act="getting-started">Getting Started</a>' +
      '<a href="#" data-act="docs">Docs</a>' +
      '<a href="#" data-act="about">About</a>';
  }

  function menuOpen(on) {
    var m = $('bq-menu'), b = $('bq-menu-btn');
    if (!m) return;
    m.classList.toggle('open', on);
    if (!on) { var sm = $('bq-settings-menu'); if (sm) sm.classList.remove('open'); }
    if (b) b.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  function menuToggle() { menuOpen(!$('bq-menu').classList.contains('open')); }

  // ── modal: an ENE-style standalone window (title bar + close, draggable)
  function showModal(title, html) {
    var m = $('bq-modal'), body = $('bq-modal-body'), t = $('bq-modal-title-text');
    if (!m || !body) return;
    if (t) t.textContent = title || 'Bashquest';
    body.innerHTML = html;
    m.hidden = false;
  }
  function closeModal() {
    var m = $('bq-modal');
    if (!m) return;
    m.hidden = true;
    // a dragged window re-centers next time it opens
    var card = m.querySelector('.bq-modal-card');
    if (card) { card.style.position = ''; card.style.left = ''; card.style.top = ''; card.style.margin = ''; }
  }

  // copy-to-clipboard wiring shared by the header widget and the win popup:
  // select-all on field focus; the button copies and flashes a checkmark
  function wireCopy(copyBtn, codeField) {
    if (!copyBtn || !codeField) return;
    codeField.addEventListener('focus', function () { codeField.select(); });
    var copyIcon = copyBtn.innerHTML;
    var checkIcon = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5"/></svg>';
    var copyTimer = null;
    function copied() {
      copyBtn.innerHTML = checkIcon;
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(function () { copyBtn.innerHTML = copyIcon; copyTimer = null; }, 1200);
    }
    copyBtn.addEventListener('click', function (e) {
      e.preventDefault();
      var v = codeField.value;
      if (!v) return;
      function fallback() {
        try { codeField.select(); document.execCommand('copy'); copied(); } catch (err) { /* leave icon as-is */ }
      }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(copied, fallback);
      else fallback();
    });
  }

  // ── R23: command-history download for faculty grading ────────────────
  // The text artifact (a header + numbered commands) is built separately so
  // it can be unit-tested without triggering an actual file download.
  function buildHistoryText() {
    var h = (NS.terminal && NS.terminal.getHistory) ? NS.terminal.getHistory() : [];
    var code = (NS.game && NS.game.code && NS.game.code()) ? NS.game.code() : '';
    var lines = ['# Bashquest command history', '# ' + new Date().toString()];
    if (code) lines.push('# Adventure code: ' + code);
    lines.push('');
    for (var i = 0; i < h.length; i++) {
      var n = String(i + 1);
      lines.push(new Array(Math.max(0, 5 - n.length) + 1).join(' ') + n + '  ' + h[i]);
    }
    return lines.join('\n') + '\n';
  }
  function downloadHistory() {
    var code = (NS.game && NS.game.code && NS.game.code()) ? NS.game.code() : '';
    var name = 'bashquest-history' + (code ? '-' + code.replace(/[^A-Za-z0-9]/g, '') : '') + '.txt';
    var blob = new Blob([buildHistoryText()], { type: 'text/plain' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }

  // ── victory popup: fireworks + congratulations + code + ducky ─────────
  var COPY_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8.5" rx="1.5"/><path d="M10.5 5.5v-2A1.5 1.5 0 0 0 9 2H4a1.5 1.5 0 0 0-1.5 1.5V9A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>';

  // ── R15: Save / Load progress (a compressed share code) ────────────────
  function saveProgressHtml() {
    return [
      '<p>This code captures your whole adventure - where you stand, what you ',
      'carry, your gold, XP and gear, every foe you have bested. Copy it, or copy ',
      'the link, and use <b>Load Progress</b> later to pick up exactly here.</p>',
      '<div class="bq-save-wrap">',
        '<textarea id="bq-save-code" class="bq-save-code" readonly spellcheck="false" rows="4" aria-label="Save code" placeholder="Packing your adventure...">Packing your adventure...</textarea>',
        '<button id="bq-save-copy" class="bq-code-copy" title="Copy save code" aria-label="Copy save code">' + COPY_SVG + '</button>',
      '</div>',
      '<div class="bq-modal-actions">',
        '<button data-act="save-copylink" id="bq-save-link">Copy Link</button> ',
        '<button data-act="modal-close">Close</button>',
      '</div>'
    ].join('');
  }
  function loadProgressHtml() {
    return [
      '<p>Paste a saved progress code (or a saved link) and load it to resume ',
      'that adventure exactly where it was left.</p>',
      '<textarea id="bq-load-code" class="bq-save-code" rows="4" spellcheck="false" autocomplete="off" ',
        'placeholder="Paste your save code or link here" aria-label="Save code to load"></textarea>',
      '<p id="bq-load-err" class="bq-ng-err" hidden>That save could not be read - check you copied all of it.</p>',
      '<div class="bq-modal-actions">',
        '<button class="bq-ng-cancel" data-act="modal-close">Cancel</button> ',
        '<button data-act="load-go">Load Progress</button>',
      '</div>'
    ].join('');
  }
  function openSaveProgress() {
    showModal('Save Progress', saveProgressHtml());
    if (!(NS.game && NS.game.saveState)) return;
    NS.game.saveState().then(function (code) {
      var field = $('bq-save-code');
      if (field) { field.value = code; field.placeholder = ''; }
      wireCopy($('bq-save-copy'), field);
      // stash the code on the Copy Link button for the dispatch handler
      var link = $('bq-save-link');
      if (link) link.setAttribute('data-code', code);
    }, function () {
      var field = $('bq-save-code');
      if (field) field.value = '(Could not build a save code in this browser.)';
    });
  }
  function copySaveLink() {
    var link = $('bq-save-link');
    var code = link ? link.getAttribute('data-code') : '';
    if (!code) return;
    var url = location.origin + location.pathname + '?save=' + encodeURIComponent(code);
    function flash(t) { if (link) { var o = link.textContent; link.textContent = t; setTimeout(function () { link.textContent = o; }, 1200); } }
    function ok() { flash('Link Copied'); }
    function fail() {
      try {
        var ta = document.createElement('textarea');
        ta.value = url; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove(); ok();
      } catch (e) { flash('Copy Failed'); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, fail);
    else fail();
  }
  function doLoadProgress() {
    var el = $('bq-load-code'), err = $('bq-load-err');
    var raw = el ? el.value.trim() : '';
    if (!raw) return;
    var m = raw.match(/[?&]save=([^&#\s]+)/);                 // accept a pasted full link
    var code = m ? decodeURIComponent(m[1]) : raw.replace(/\s+/g, '');
    if (err) err.hidden = true;
    if (!(NS.game && NS.game.loadState)) return;
    NS.game.loadState(code).then(function (res) {
      if (res && res.ok) { closeModal(); if (NS.terminal) NS.terminal.focus(); }
      else if (err) err.hidden = false;
    });
  }

  // R14/R21: the three victory endings - each gets its own window title, banner,
  // and flavour. The body adds a final status summary + a New Quest button.
  var ENDINGS = {
    amulet: { title: 'You Escaped!', grats: 'CONGRATULATIONS!',
      text: 'You carried the Amulet of Bash out of the depths and lived to tell the tale.' },
    boss: { title: 'The Pit Boss Falls!', grats: 'VICTORY!',
      text: 'You braved the rift, faced the Pit Boss in its own arena, and brought the brute down. The catacombs answer to no master now but you.' },
    secret: { title: 'The Hidden Path', grats: 'ENLIGHTENMENT.',
      text: 'You found the forgotten shrine and laid down your arms. Some win by escaping, some by slaying - you, by understanding. A rare ending few will ever see.' },
    totality: { title: 'The Sword of Root', grats: 'TOTALITY.',
      text: 'You became root, walked into the lair no other dared, and threw down the Red Dragon Sudozar, Lord of Permissions. The Sword of Root is yours, and with it the whole system. There is nothing left to conquer. You ARE the machine now.' }
  };
  function winSummaryHtml() {
    var s = (NS.game && NS.game.winSummary) ? NS.game.winSummary() : null;
    if (!s) return '';
    function row(k, v) { return '<div class="bq-stat"><span class="bq-stat-k">' + k + '</span><span class="bq-stat-v">' + v + '</span></div>'; }
    return '<div class="bq-win-summary">' +
      row('Level', s.level + '  (' + s.xp + ' XP)') +
      row('Gold', s.gold + ' gp') +
      row('Foes', s.foes + ' kinds, ' + s.fights + ' fought') +
      row('Pack', s.items + ' item' + (s.items === 1 ? '' : 's')) +
      row('Delve', s.floors + ' floors, ' + s.diff) +
      '</div>';
  }
  function winHtml(ending, code) {
    var info = ENDINGS[ending] || ENDINGS.amulet;
    // R44: every win offers continuing into Totality Mode - unless already there.
    var inTM = !!(NS.game && NS.game.isTotality && NS.game.isTotality());
    var tmBtn = inTM ? '' : '<button class="bq-tm-btn" data-act="enter-totality">Enter Totality Mode</button> ';
    var codeRow = code ? [
      '<div class="bq-winpop-code">',
        '<span class="bq-code-label">Adventure Code</span>',
        '<span class="bq-code-wrap">',
          '<input id="bq-win-code-field" class="bq-code-field" type="text" readonly spellcheck="false" aria-label="Adventure code" value="' + code + '">',
          '<button id="bq-win-code-copy" class="bq-code-copy" title="Copy adventure code" aria-label="Copy adventure code">' + COPY_SVG + '</button>',
        '</span>',
      '</div>'
    ].join('') : '';
    return [
      '<div class="bq-winpop">',
      '<canvas id="bq-fireworks" class="bq-fireworks" width="560" height="200"></canvas>',
      '<h3 class="bq-winpop-grats">' + info.grats + '</h3>',
      '<p>' + info.text + '</p>',
      winSummaryHtml(),
      codeRow,
      '<div class="bq-winpop-ducky">',
        '<img src="images/ducky-small-canvas-clear-bashquest.png" alt="Ducky">',
        '<div class="bq-winpop-phrase">Ducky for the win!</div>',
      '</div>',
      '<div class="bq-modal-actions">' + tmBtn + '<button data-act="new-game">New Quest</button> <button data-act="modal-close">Close</button></div>',
      '</div>'
    ].join('');
  }

  // procedural canvas fireworks; the loop stops itself when the modal closes
  function startFireworks(canvas) {
    var c2 = canvas.getContext('2d');
    if (!c2) return;
    var W = canvas.width, H = canvas.height;
    var parts = [], frame = 0;
    function burst() {
      var x = 40 + Math.random() * (W - 80), y = 20 + Math.random() * (H * 0.55);
      var hue = Math.floor(Math.random() * 360);
      var n = 42 + Math.floor(Math.random() * 26);
      for (var i = 0; i < n; i++) {
        var a = (Math.PI * 2 * i) / n, sp = 0.8 + Math.random() * 2.4;
        parts.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 45 + Math.random() * 35, hue: hue });
      }
    }
    function tick() {
      var modal = $('bq-modal');
      if (!canvas.isConnected || !modal || modal.hidden) return;   // self-stop
      frame++;
      if (frame % 26 === 1) burst();
      c2.fillStyle = 'rgba(6, 10, 8, 0.24)';   // fading trails
      c2.fillRect(0, 0, W, H);
      for (var i = parts.length - 1; i >= 0; i--) {
        var p = parts[i];
        p.x += p.vx; p.y += p.vy; p.vy += 0.03; p.life--;
        if (p.life <= 0 || p.y > H) { parts.splice(i, 1); continue; }
        c2.fillStyle = 'hsl(' + p.hue + ',95%,' + (45 + Math.min(35, p.life)) + '%)';
        c2.fillRect(p.x, p.y, 2, 2);
      }
      requestAnimationFrame(tick);
    }
    c2.fillStyle = '#060a08';
    c2.fillRect(0, 0, W, H);
    tick();
  }

  function showWin(ending) {
    ending = ENDINGS[ending] ? ending : 'amulet';
    var code = (NS.game && NS.game.code) ? NS.game.code() : '';
    showModal(ENDINGS[ending].title, winHtml(ending, code));
    var canvas = $('bq-fireworks');
    if (canvas && canvas.getContext) startFireworks(canvas);
    wireCopy($('bq-win-code-copy'), $('bq-win-code-field'));
  }

  // ENE-style drag: grab the title bar to move the window (buttons excluded)
  function makeDraggable(card, bar) {
    if (!card || !bar) return;
    var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) return;
      var r = card.getBoundingClientRect();
      card.style.position = 'fixed';
      card.style.left = r.left + 'px';
      card.style.top = r.top + 'px';
      card.style.margin = '0';
      dragging = true; sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
      if (bar.setPointerCapture) bar.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    bar.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var nx = Math.max(0, Math.min(window.innerWidth - 80, ox + e.clientX - sx));
      var ny = Math.max(0, Math.min(window.innerHeight - 40, oy + e.clientY - sy));
      card.style.left = nx + 'px';
      card.style.top = ny + 'px';
    });
    bar.addEventListener('pointerup', function () { dragging = false; });
    bar.addEventListener('pointercancel', function () { dragging = false; });
  }

  function gettingStartedHtml() {
    return [
      '<p>Bashquest is a dungeon you explore with a real command line. ',
      'Directories are rooms, <code>scroll.txt</code> files are lore, and the ',
      'glowing items are little programs you run.</p>',
      '<h3>Your first spells</h3>',
      '<ul>',
        '<li><code>ls</code> - light a torch and see what is in the room.</li>',
        '<li><code>cd &lt;room&gt;</code> - walk into a room. <code>cd ..</code> goes back.</li>',
        '<li><code>cat scroll.txt</code> - read the scroll on the floor.</li>',
      '</ul>',
      '<p>Type <code>cat scroll.txt</code> and press Enter to begin. The ',
      '<b>Map</b>, <b>Backpack</b>, and <b>HP</b> panels on the right track ',
      'where you have been, what you carry, and how you are holding up.</p>',
      '<p class="bq-modal-tip">Tip: press <b>Tab</b> to autocomplete names and ',
      'the <b>Up/Down</b> arrows to recall earlier commands.</p>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Begin</button></div>'
    ].join('');
  }

  // ── New Game setup screen (R20) + adventure-code entry (R19) ──────────
  function newGameHtml() {
    var rows = NS.share.LEVELS.map(function (lv) {
      return '<label class="bq-ng-row"><input type="radio" name="bq-ng-diff" value="' + lv.key + '"' +
        (lv.key === 'normal' ? ' checked' : '') + '> <b>' + lv.name + '</b> - ' + lv.desc + '</label>';
    }).join('');
    rows += '<label class="bq-ng-row"><input type="radio" name="bq-ng-diff" value="custom">' +
      ' <b>Custom</b> - a sandbox: pick your own numbers</label>';
    var depthOpts = '';
    for (var d = 1; d <= 15; d++) depthOpts += '<option value="' + d + '"' + (d === 7 ? ' selected' : '') + '>' + d + (d === 1 ? ' floor' : ' floors') + '</option>';
    var dmgOpts = [[0.5, 'Gentle'], [1, 'Standard'], [1.5, 'Fierce'], [2, 'Savage'], [2.5, 'Lethal'], [3, 'Murderous']]
      .map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === 1 ? ' selected' : '') + '>' + o[1] + ' (x' + o[0] + ')</option>'; }).join('');
    var hpOpts = [5, 8, 10, 12, 15, 20, 25, 30]
      .map(function (h) { return '<option value="' + h + '"' + (h === 10 ? ' selected' : '') + '>' + h + ' HP</option>'; }).join('');
    return [
      '<p>Every delve is procedurally generated - no two are alike. ',
      'Choose how deadly this one should be:</p>',
      '<div class="bq-ng-diffs">', rows, '</div>',
      '<div class="bq-ng-custom" id="bq-ng-custom" hidden>',
        '<label>Depth <select id="bq-ng-depth">', depthOpts, '</select></label>',
        '<label>Foes <select id="bq-ng-dmg">', dmgOpts, '</select></label>',
        '<label>HP <select id="bq-ng-hp">', hpOpts, '</select></label>',
      '</div>',
      '<label class="bq-ng-row bq-ng-mastery"><input type="checkbox" id="bq-ng-mastery"> ',
        '<b>Spell Mastery</b> - start limited and earn your power: pipes, ',
        'redirection, and command switches must be bought from shops</label>',
      '<h3>Adventure Code</h3>',
      '<p>Have a code from another adventurer? Enter it to delve the very ',
      'same dungeon. (A code overrides the difficulty above; your current ',
      'dungeon’s code is shown at its entrance and by <code>status</code>.)</p>',
      '<input id="bq-ng-code" type="text" class="bq-ng-code" placeholder="XXXX-XXXX-XXXX" spellcheck="false" autocomplete="off" maxlength="20">',
      '<p id="bq-ng-err" class="bq-ng-err" hidden>That adventure code is not valid - check it and try again.</p>',
      '<div class="bq-modal-actions">',
        '<button class="bq-ng-cancel" data-act="modal-close">Cancel</button> ',
        '<button data-act="ng-begin">Begin the Delve</button>',
      '</div>'
    ].join('');
  }

  function beginNewGame() {
    var codeEl = $('bq-ng-code'), err = $('bq-ng-err');
    var mastery = !!($('bq-ng-mastery') && $('bq-ng-mastery').checked);   // R42/R43
    var code = codeEl ? codeEl.value.trim() : '';
    if (code) {
      var dec = NS.share.decode(code);
      if (!dec) { if (err) err.hidden = false; if (codeEl) codeEl.focus(); return; }
      dec.mastery = mastery;        // the code rebuilds the maze; mastery rides on the session
      closeModal();
      if (NS.game) NS.game.newRandom(dec);
      return;
    }
    var sel = document.querySelector('input[name="bq-ng-diff"]:checked');
    var opts = { preset: sel ? sel.value : 'normal', mastery: mastery };
    if (opts.preset === 'custom') {
      opts.depth = parseInt($('bq-ng-depth').value, 10);
      opts.dmgScale = parseFloat($('bq-ng-dmg').value);
      opts.hp = parseInt($('bq-ng-hp').value, 10);
    }
    closeModal();
    if (NS.game) NS.game.newRandom(opts);
  }

  // R32: the Bestiary window - foes met this delve (fun name, (type), damage,
  // times fought), read from session.bestiary via game.bestiaryList().
  function bestiaryHtml() {
    var esc = NS.util.escapeHtml;
    var foes = (NS.game && NS.game.bestiaryList) ? NS.game.bestiaryList() : [];
    if (!foes.length) {
      return '<p>You have faced no foes yet this delve. The catalogue fills as you fight - ' +
        'come back once you have crossed blades.</p>' +
        '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>';
    }
    var rows = foes.map(function (e) {
      return '<tr><td class="bq-best-name">' + esc(e.name) + '</td>' +
        '<td class="bq-best-type">(' + esc(e.type) + ')</td>' +
        '<td>1-' + e.dmg + '</td>' +
        '<td>' + e.count + '</td></tr>';
    }).join('');
    return '<p>Every creature you have faced this delve:</p>' +
      '<table class="bq-bestiary"><thead><tr><th>Creature</th><th>Type</th><th>Damage</th><th>Fought</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>';
  }

  // hostbound-style about card: logo, authors, inspirations, school, (c)
  function aboutHtml() {
    return [
      '<div class="bq-about">',
      '<img class="bq-about-logo" src="images/ducky-small-canvas-clear-bashquest.png" alt="">',
      '<p><b>Bashquest</b> - <i>Plundering the CLI</i> - a ',
      'dungeon-crawl game that teaches the Linux command line. Every command ',
      'you type is a real command you can use on a real system.</p>',
      '<h3>Authors</h3>',
      '<ul class="bq-about-list">',
        '<li>Dr. Douglas R. Bowie</li>',
        '<li>Professor Bruce R. Tong</li>',
      '</ul>',
      '<h3>Inspirations</h3>',
      '<p>Bashquest follows in the footsteps of two classics; all rooms, ',
      'scrolls, and creatures here are original ECT content.</p>',
      '<ul class="bq-about-list">',
        '<li>Bashcrawl - <a href="https://gitlab.com/slackermedia/bashcrawl" target="_blank" rel="noopener noreferrer">gitlab.com/slackermedia/bashcrawl</a></li>',
        '<li>Rogue - <a href="https://en.wikipedia.org/wiki/Rogue_(video_game)" target="_blank" rel="noopener noreferrer">en.wikipedia.org/wiki/Rogue_(video_game)</a></li>',
        '<li>Rogue (source) - <a href="https://github.com/Davidslv/rogue" target="_blank" rel="noopener noreferrer">github.com/Davidslv/rogue</a></li>',
      '</ul>',
      '<h3>J. Warren McClure School of Emerging Communication Technologies</h3>',
      '<p class="bq-about-link"><a href="https://www.ohio.edu/scripps-college/mcclure" target="_blank" rel="noopener noreferrer">ohio.edu/scripps-college/mcclure</a></p>',
      '<p class="bq-about-cr">&copy; ' + new Date().getFullYear() + ' Douglas R. Bowie and Bruce R. Tong. All rights reserved.</p>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>',
      '</div>'
    ].join('');
  }

  function dispatch(act) {
    switch (act) {
      case 'new-game':        menuOpen(false); showModal('New Quest', newGameHtml()); break;   // R20 setup screen
      case 'ng-begin':        beginNewGame(); break;
      case 'settings-toggle': { var sm = $('bq-settings-menu'); if (sm) sm.classList.toggle('open'); break; }
      case 'toggle-hud': {                       // R3: show/hide the HUD sidebar
        var hud = document.getElementById('bq-hud');
        if (hud) {
          hud.hidden = !hud.hidden;
          var pill = document.querySelector('[data-role="bq-hud-state"]');
          if (pill) { pill.textContent = hud.hidden ? 'Off' : 'On'; pill.classList.toggle('is-off', hud.hidden); }
        }
        break;                                   // keep the menu open, like the other settings rows
      }
      case 'original-quest':  menuOpen(false); if (NS.game) NS.game.startStarter(); break;
      case 'enter-totality':  closeModal(); if (NS.game && NS.game.enterTotality) NS.game.enterTotality(); break;   // R44
      case 'save-progress':   menuOpen(false); openSaveProgress(); break;     // R15
      case 'load-progress':   menuOpen(false); showModal('Load Progress', loadProgressHtml()); break;   // R15
      case 'save-copylink':   copySaveLink(); break;
      case 'load-go':         doLoadProgress(); break;
      case 'show-quest':      menuOpen(false); if (NS.game) NS.game.runCommand('quest'); break;
      case 'show-status':     menuOpen(false); if (NS.game) NS.game.runCommand('status'); break;
      case 'bestiary':        menuOpen(false); showModal('Bestiary', bestiaryHtml()); break;   // R32
      case 'download-history': menuOpen(false); downloadHistory(); break;   // R23: faculty grading
      case 'cycle-dark-mode': NS.theme.cycleTheme(); break;
      case 'hivis':           NS.theme.toggleHiVis(); break;
      case 'getting-started': menuOpen(false); showModal('Getting Started', gettingStartedHtml()); break;
      case 'docs':            menuOpen(false); window.open('docs/index.html', '_blank', 'noopener'); break;   // R17
      case 'about':           menuOpen(false); showModal('About Bashquest', aboutHtml()); break;
      case 'modal-close':     closeModal(); if (NS.terminal) NS.terminal.focus(); break;
      case 'clear-local':
        menuOpen(false);
        NS.theme.clearLocal();
        location.reload();
        break;
      default: break;
    }
  }

  function init() {
    NS.theme.init();
    buildMenu();
    NS.theme.refreshDarkBadge();

    var btn = $('bq-menu-btn');
    if (btn) btn.addEventListener('click', function (e) { e.preventDefault(); menuToggle(); });

    // single click delegate for all [data-act] targets
    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-act]');
      if (a) {
        // theme/hivis rows keep the menu open; everything else may close it
        var act = a.getAttribute('data-act');
        if (act !== 'cycle-dark-mode' && act !== 'hivis') e.preventDefault();
        else e.preventDefault();
        dispatch(act);
        return;
      }
      // click outside the menu closes it
      if (!e.target.closest('.ect-hamburger')) menuOpen(false);
    });

    // backdrop click closes modal
    var modal = $('bq-modal');
    if (modal) modal.addEventListener('click', function (e) {
      if (e.target === modal) { closeModal(); if (NS.terminal) NS.terminal.focus(); }
    });
    // New Adventure screen: picking Custom reveals the sandbox selects
    if (modal) modal.addEventListener('change', function (e) {
      if (e.target && e.target.name === 'bq-ng-diff') {
        var c = $('bq-ng-custom');
        if (c) c.hidden = (e.target.value !== 'custom');
      }
    });

    // header Adventure Code widget: select-all on focus, copy icon copies
    wireCopy($('bq-code-copy'), $('bq-code-field'));

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { menuOpen(false); closeModal(); }
    });

    // ENE-style window drag (grab the title bar)
    makeDraggable(modal ? modal.querySelector('.bq-modal-card') : null, $('bq-modal-title'));
  }

  NS.menu = { init: init, showModal: showModal, closeModal: closeModal, showWin: showWin, buildHistoryText: buildHistoryText };
})(window.bashquest = window.bashquest || {});
