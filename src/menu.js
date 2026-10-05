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
      '<a href="#" data-act="tutorial" title="A one-minute guided start: ls, cd, cat">Tutorial</a>' +
      '<a href="#" data-act="original-quest">Play Bashcrawl Quest</a>' +
      '<div class="bq-menu-sub">' +
        '<a href="#" data-act="arcade-toggle">' +
          '<span>Arcade</span><span class="bq-sub-arrow">&#9666;</span>' +
        '</a>' +
        '<div class="bq-submenu" id="bq-arcade-menu">' +
          '<a href="#" data-act="daily-challenge" title="A fixed seed-of-the-day - everyone races the same dungeon">Daily Challenge</a>' +
          '<a href="#" data-act="boss-rush" title="Fight every realm\'s champion back-to-back, no maze">Boss Rush</a>' +
          '<a href="#" data-act="scoreboard" title="Per-class leaderboard of completed runs; faculty can download it as CSV">Scoreboard</a>' +
        '</div>' +
      '</div>' +
      '<div class="bq-menu-sub">' +
        '<a href="#" data-act="saveload-toggle">' +
          '<span>Save/Load Quest</span><span class="bq-sub-arrow">&#9666;</span>' +
        '</a>' +
        '<div class="bq-submenu" id="bq-saveload-menu">' +
          '<a href="#" data-act="save-progress">Save Quest</a>' +
          '<a href="#" data-act="load-progress">Load Quest</a>' +
          '<a href="#" data-act="manage-saves">Manage Saves</a>' +
        '</div>' +
      '</div>' +
      '<div class="bq-menu-sub">' +
        '<a href="#" data-act="cli-toggle">' +
          '<span>CLI</span><span class="bq-sub-arrow">&#9666;</span>' +
        '</a>' +
        '<div class="bq-submenu" id="bq-cli-menu">' +
          '<a href="#" class="bq-menu-cli" data-act="show-status"><span>Show Status</span><span class="bq-menu-cmd">status</span></a>' +
          '<a href="#" class="bq-menu-cli" data-act="show-quest"><span>Show Quest</span><span class="bq-menu-cmd">quest</span></a>' +
          '<a href="#" class="bq-menu-cli" data-act="download-history"><span>Download History</span><span class="bq-menu-cmd">history</span></a>' +
        '</div>' +
      '</div>' +
      '<a href="#" data-act="bestiary">Bestiary</a>' +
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
          '<a href="#" data-act="colorblind" title="Recolour combat + the HUD with a colorblind-safe palette">' +
            '<span>Colorblind Mode</span>' +
            '<span class="bq-menu-state is-off" data-role="bq-cb-state">Off</span>' +
          '</a>' +
          '<a href="#" data-act="sound" title="Short tones for combat, loot, and leveling up">' +
            '<span>Sound Effects</span>' +
            '<span class="bq-menu-state" data-role="bq-sound-state">On</span>' +
          '</a>' +
          '<a href="#" data-act="toggle-hud">' +
            '<span>Status Panel</span>' +
            '<span class="bq-menu-state" data-role="bq-hud-state">On</span>' +
          '</a>' +
          '<a href="#" data-act="toggle-mastery" title="Start limited; earn pipes, redirects, flags, find/tree">' +
            '<span>Spell Mastery</span>' +
            '<span class="bq-menu-state" data-role="bq-mastery-menu-state">On</span>' +
          '</a>' +
          '<a href="#" class="hr-menu-danger" data-act="clear-local">Clear All Local Data</a>' +
        '</div>' +
      '</div>' +
      '<a href="#" data-act="assignment" title="Faculty: build an assignment code. Students: start one.">Assignment</a>' +
      '<a href="#" data-act="getting-started">Getting Started</a>' +
      '<a href="#" data-act="docs">Docs</a>' +
      '<a href="#" data-act="trophies">Trophies</a>' +
      '<a href="#" data-act="about">About</a>';
  }

  // R32: the Bestiary row stays hidden until at least one foe has been met this
  // delve (matches the backpack chip, which also only appears once you fight).
  // Synced on every open since the menu is built once but the bestiary fills
  // during play. (style.display, not [hidden], to beat the menu's own display rule.)
  function syncBestiaryEntry() {
    var m = $('bq-menu'); if (!m) return;
    var el = m.querySelector('[data-act="bestiary"]'); if (!el) return;
    var b = (NS.state && NS.state.session && NS.state.session.bestiary) || {};
    el.style.display = Object.keys(b).length ? '' : 'none';
  }

  function menuOpen(on) {
    var m = $('bq-menu'), b = $('bq-menu-btn');
    if (!m) return;
    if (on) syncBestiaryEntry();
    m.classList.toggle('open', on);
    if (!on) { var subs = m.querySelectorAll('.bq-submenu'); for (var si = 0; si < subs.length; si++) subs[si].classList.remove('open'); }
    if (b) b.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  function menuToggle() { menuOpen(!$('bq-menu').classList.contains('open')); }

  // Flyout submenus (Save/Load, CLI, Settings) are mutually exclusive: opening
  // one closes any other that is open, so they never overlap. Re-toggling the
  // same one still closes it.
  function toggleFlyout(id) {
    var target = $(id), wasOpen = target && target.classList.contains('open');
    var subs = document.querySelectorAll('.bq-submenu');
    for (var i = 0; i < subs.length; i++) subs[i].classList.remove('open');
    if (target && !wasOpen) target.classList.add('open');
  }

  // ── modal: an ENE-style standalone window (title bar + close, draggable)
  function showModal(title, html) {
    var m = $('bq-modal'), body = $('bq-modal-body'), t = $('bq-modal-title-text');
    if (!m || !body) return;
    if (t) t.textContent = title || 'Bashquest';
    body.innerHTML = html;
    m.classList.remove('is-locked');   // only offerResume locks a window, and only its own
    m.hidden = false;
  }
  // R147: a LOCKED window hides its close button and ignores Escape and backdrop
  // clicks, so only one of its own buttons can dismiss it (the Resume offer).
  function modalLocked() { var m = $('bq-modal'); return !!(m && !m.hidden && m.classList.contains('is-locked')); }
  function closeModal() {
    var m = $('bq-modal');
    if (!m) return;
    m.classList.remove('is-locked');
    m.hidden = true;
    // a dragged/resized window re-centers + returns to default size next open
    var card = m.querySelector('.bq-modal-card');
    if (card) { card.style.position = ''; card.style.left = ''; card.style.top = ''; card.style.margin = ''; card.style.width = ''; card.style.height = ''; }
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
    // R65: command-coverage report + R66 hint usage, for grading + self-check.
    var cov = (NS.game && NS.game.commandCoverage) ? NS.game.commandCoverage() : null;
    if (cov) {
      lines.push('');
      lines.push('# Command coverage: ' + cov.used.length + ' / ' + cov.total + ' taught commands used');
      lines.push('# used:   ' + (cov.used.join(' ') || '(none)'));
      lines.push('# unused: ' + (cov.unused.join(' ') || '(none)'));
    }
    var hin = (NS.game && NS.game.hintsInfo) ? NS.game.hintsInfo() : null;
    if (hin) lines.push('# Hints used: ' + hin.used + (hin.budget ? ' / ' + hin.budget : ''));
    // R64: the graded assignment report - the hand-in artifact.
    var rep = (NS.game && NS.game.assignmentReport) ? NS.game.assignmentReport() : null;
    if (rep) {
      lines.push('');
      lines.push('# ASSIGNMENT: ' + rep.title);
      rep.items.forEach(function (it) { lines.push('# [' + (it.ok ? 'PASS' : '    ') + '] ' + (it.label || it.cmd)); });
      lines.push('# Result: ' + rep.done + ' / ' + rep.total + ' demonstrated' + (rep.done >= rep.total && rep.total > 0 ? ' - COMPLETE' : ''));
    }
    return lines.join('\n') + '\n';
  }
  function downloadFile(name, text, type) {
    var blob = new Blob([text], { type: type || 'text/plain' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }
  function downloadHistory() {
    var code = (NS.game && NS.game.code && NS.game.code()) ? NS.game.code() : '';
    downloadFile('bashquest-history' + (code ? '-' + code.replace(/[^A-Za-z0-9]/g, '') : '') + '.txt', buildHistoryText());
  }
  // ── R105: faculty scoreboard - a per-class leaderboard the instructor collects ──
  function downloadScoreboard() { downloadFile('bashquest-scoreboard.csv', (NS.game && NS.game.scoreboardCsv) ? NS.game.scoreboardCsv() : '', 'text/csv'); }
  function scoreboardHtml() {
    var esc = NS.util.escapeHtml;
    var rows = (NS.game && NS.game.scoreboard) ? NS.game.scoreboard().slice() : [];
    rows.sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
    if (!rows.length) {
      return '<p>No runs recorded yet. Finish a delve (any victory) and it lands here - ' +
        'a per-class leaderboard the instructor can download as CSV.</p>' +
        '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>';
    }
    var body = rows.map(function (r, i) {
      return '<tr><td>' + (i + 1) + '</td><td class="bq-best-name">' + esc(r.name || '') + '</td>' +
        '<td>' + esc(r.cls || '') + '</td><td><b>' + (r.score || 0) + '</b></td>' +
        '<td>' + (r.level || '') + '</td><td>' + (r.coverage || 0) + '/' + (r.total || 0) + '</td>' +
        '<td>' + esc(r.time || '') + '</td><td>' + esc(r.ending || '') + '</td>' +
        '<td class="bq-sb-date">' + esc(r.date || '') + '</td></tr>';
    }).join('');
    return '<p>Every completed run on this machine, ranked by score (level, command coverage, foes, ' +
      'and floors reached; deaths cost). Faculty: <b>Download CSV</b> to collect.</p>' +
      '<table class="bq-bestiary bq-scoreboard"><thead><tr><th>#</th><th>Name</th><th>Class</th><th>Score</th><th>Lvl</th><th>Coverage</th><th>Time</th><th>Ending</th><th>Date</th></tr></thead><tbody>' + body + '</tbody></table>' +
      '<div class="bq-modal-actions-left"><button data-act="scoreboard-csv">Download CSV</button> <button class="bq-slot-del" data-act="scoreboard-clear">Clear Scoreboard</button></div>' +
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>';
  }

  // ── victory popup: fireworks + congratulations + code + ducky ─────────
  var COPY_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8.5" rx="1.5"/><path d="M10.5 5.5v-2A1.5 1.5 0 0 0 9 2H4a1.5 1.5 0 0 0-1.5 1.5V9A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>';

  // ── R15: Save / Load Quest (a compressed quest code, packaged as a CSV) ──
  // The full run round-trips as one gzip+base64url "quest code". Save Quest
  // downloads it inside a .csv (named with a timestamp + the adventure code) and
  // also shows the code read-only with a copy icon; Load Quest reads that .csv
  // back, or takes the code pasted directly.
  function fileStamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '-' +
      p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  function csvCell(v) {
    v = String(v == null ? '' : v);
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function buildQuestCsv(code) {
    var ac = (NS.game && NS.game.code && NS.game.code()) || '';
    var rows = [
      ['field', 'value'],
      ['app', 'Bashquest'],
      ['saved', fileStamp()],
      ['adventureCode', ac],
      ['code', code]
    ];
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }
  // pull the quest code out of a saved .csv (the value of the `code` field)
  function parseQuestCsv(text) {
    var lines = String(text).split(/\r\n|\n|\r/);
    for (var i = 0; i < lines.length; i++) {
      var m = /^("?)code\1\s*,(.*)$/i.exec(lines[i]);
      if (!m) continue;
      var val = m[2].trim();
      if (/^".*"$/.test(val)) val = val.slice(1, -1).replace(/""/g, '"');
      return val;
    }
    return null;
  }
  function downloadQuestCsv(code) {
    if (!code) return;
    var ac = ((NS.game && NS.game.code && NS.game.code()) || 'quest').replace(/[^A-Za-z0-9-]/g, '') || 'quest';
    var name = fileStamp() + '-' + ac + '.csv';
    var blob = new Blob([buildQuestCsv(code)], { type: 'text/csv' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }
  function saveQuestHtml() {
    return [
      '<p>Save your whole quest - where you stand, what you carry, your gold, XP ',
      'and gear, every foe you have bested. Download it as a <b>.csv</b> file to ',
      'keep or hand in, and load it back later from <b>Load Quest</b>.</p>',
      '<div class="bq-modal-actions bq-modal-actions-left">',
        '<button data-act="save-csv" id="bq-save-csv">Download CSV</button>',
      '</div>',
      '<h3>Quest Code</h3>',
      '<p>You can also copy the quest code itself (read only):</p>',
      '<div class="bq-save-wrap">',
        '<textarea id="bq-save-code" class="bq-save-code" readonly spellcheck="false" rows="4" aria-label="Quest code" placeholder="Packing your quest...">Packing your quest...</textarea>',
        '<button id="bq-save-copy" class="bq-code-copy" title="Copy quest code" aria-label="Copy quest code">' + COPY_SVG + '</button>',
      '</div>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>'
    ].join('');
  }
  function loadQuestHtml() {
    return [
      '<p>Load a quest you saved before - choose its <b>.csv</b> file, or paste ',
      'the quest code (or a saved link) below.</p>',
      '<div class="bq-modal-actions bq-modal-actions-left">',
        '<button data-act="load-csv-pick" id="bq-load-csv-btn">Choose CSV File</button>',
        '<input type="file" id="bq-load-file" accept=".csv,text/csv" hidden>',
      '</div>',
      '<h3>Quest Code</h3>',
      '<textarea id="bq-load-code" class="bq-save-code" rows="4" spellcheck="false" autocomplete="off" ',
        'placeholder="Paste your quest code or link here" aria-label="Quest code to load"></textarea>',
      '<p id="bq-load-err" class="bq-ng-err" hidden>That quest could not be read - check the file, or that you copied all of the code.</p>',
      '<div class="bq-modal-actions">',
        '<button class="bq-ng-cancel" data-act="modal-close">Cancel</button> ',
        '<button data-act="load-go">Load Quest</button>',
      '</div>'
    ].join('');
  }
  function openSaveQuest() {
    showModal('Save Quest', saveQuestHtml());
    if (!(NS.game && NS.game.saveState)) return;
    NS.game.saveState().then(function (code) {
      var field = $('bq-save-code');
      if (field) { field.value = code; field.placeholder = ''; }
      wireCopy($('bq-save-copy'), field);
      var csvBtn = $('bq-save-csv');                 // stash the code for the Download CSV handler
      if (csvBtn) csvBtn.setAttribute('data-code', code);
    }, function () {
      var field = $('bq-save-code');
      if (field) field.value = '(Could not build a quest code in this browser.)';
    });
  }
  // read a chosen .csv, pull out the quest code, drop it in the field, and load
  function loadQuestFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var code = parseQuestCsv(String(reader.result || ''));
      var ta = $('bq-load-code'), err = $('bq-load-err');
      if (code) { if (ta) ta.value = code; doLoadQuest(); }
      else if (err) err.hidden = false;
    };
    reader.onerror = function () { var err = $('bq-load-err'); if (err) err.hidden = false; };
    reader.readAsText(file);
  }
  function doLoadQuest() {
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
      text: 'You became root, walked into the lair no other dared, and threw down the Red Dragon Sudozar, Lord of Permissions. The Sword of Root is yours, and with it the whole system. There is nothing left to conquer. You ARE the machine now.' },
    bossrush: { title: 'The Gauntlet Run!', grats: 'CHAMPION!',
      text: 'You walked the gauntlet end to end and put down every champion the realms could muster - sprite and dragon, lich and god-king alike. No maze, no throne, no mercy: just you and the worthiest foe each realm could field, one after another, until none were left standing.' }
  };
  // R81: a themed dungeon reskins the ending prose (title/grats/text); Totality
  // and catacombs fall through to the generic ENDINGS. (Totality's theme is 0,
  // which has no `endings`, so its 'totality' ending always uses the generic.)
  function endingInfo(ending) {
    var theme = (NS.generator && NS.generator.THEMES && NS.game && NS.game.theme) ? NS.generator.THEMES[NS.game.theme()] : null;
    return (theme && theme.endings && theme.endings[ending]) || ENDINGS[ending] || ENDINGS.amulet;
  }
  function winSummaryHtml(badgeList) {
    var s = (NS.game && NS.game.winSummary) ? NS.game.winSummary() : null;
    if (!s) return '';
    function row(k, v) { return '<div class="bq-stat"><span class="bq-stat-k">' + k + '</span><span class="bq-stat-v">' + v + '</span></div>'; }
    var esc = NS.util.escapeHtml;
    var badgesHtml = (badgeList && badgeList.length)
      ? '<div class="bq-win-badges">' + badgeList.map(function (b) { return '<span class="bq-badge">' + esc(b) + '</span>'; }).join('') + '</div>'
      : '';
    return '<div class="bq-win-summary">' +
      row('Time', s.time) +                                            // R62
      row('Level', s.level + '  (' + s.xp + ' XP)') +
      row('Gold', s.gold + ' gp') +
      row('Foes', s.foesDefeated + ' defeated, ' + s.foes + ' kinds') +  // R62
      row('Deaths', String(s.deaths)) +                                 // R62
      row('Pack', s.items + ' item' + (s.items === 1 ? '' : 's')) +
      row('Delve', 'floor ' + s.floorsReached + ' of ' + s.floors + ', ' + s.diff) +
      '</div>' + badgesHtml;
  }
  function winHtml(ending, code, badgeList) {
    var info = endingInfo(ending);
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
      winSummaryHtml(badgeList),
      codeRow,
      '<div class="bq-winpop-ducky">',
        '<img src="images/ducky-small-canvas-clear-bashquest.png" alt="Ducky">',
        '<div class="bq-winpop-phrase">Ducky for the win!</div>',
      '</div>',
      '<div class="bq-modal-actions">' +
        '<button data-act="win-image">Download Image</button> ' +
        '<button data-act="win-history">Download History</button> ' +
        tmBtn + '<button data-act="modal-close">Close</button>' +
      '</div>',
      '</div>'
    ].join('');
  }

  // ── win-screen downloads: a snapshot image + the command history ──────
  // Filenames are timestamped YYYY-MM-DD_HH-MM-SS-<ending title>, per the
  // ending actually won (so two different endings never collide/overwrite).
  var lastWin = null;   // {ending, code, badgeList} for the currently-shown win modal
  function winFileStamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' +
      p(d.getHours()) + '-' + p(d.getMinutes()) + '-' + p(d.getSeconds());
  }
  function slugify(s) {
    return String(s || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'bashquest';
  }
  function winFileBase(title) { return winFileStamp() + '-' + slugify(title); }
  function downloadBlob(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }

  function wrapLines(ctx, text, maxWidth) {
    var words = String(text || '').split(/\s+/).filter(Boolean), lines = [], cur = '';
    words.forEach(function (w) {
      var test = cur ? cur + ' ' + w : w;
      if (cur && ctx.measureText(test).width > maxWidth) { lines.push(cur); cur = w; }
      else cur = test;
    });
    if (cur) lines.push(cur);
    return lines;
  }
  // A procedural "victory card" PNG (drawn on canvas, not a DOM screenshot -
  // keeps it exact and theme-independent, matching the app's other procedural
  // canvas/SVG art). Resolves a PNG Blob.
  function buildWinImageBlob(ending, code, badgeList) {
    var info = endingInfo(ending);
    var s = (NS.game && NS.game.winSummary) ? NS.game.winSummary() : null;
    var rows = s ? [
      ['Time', s.time],
      ['Level', s.level + '  (' + s.xp + ' XP)'],
      ['Gold', s.gold + ' gp'],
      ['Foes', s.foesDefeated + ' defeated, ' + s.foes + ' kinds'],
      ['Deaths', String(s.deaths)],
      ['Pack', s.items + ' item' + (s.items === 1 ? '' : 's')],
      ['Delve', 'floor ' + s.floorsReached + ' of ' + s.floors + ', ' + s.diff]
    ] : [];
    var W = 900, PAD = 48, HEAD = 108;
    var meas = document.createElement('canvas').getContext('2d');
    meas.font = '16px Arial, sans-serif';
    var flavorLines = wrapLines(meas, info.text, W - PAD * 2);
    var badges = badgeList || [];
    var y = HEAD + 34 + 34 + flavorLines.length * 24 + 20;
    var boxH = rows.length * 26 + 20;
    y += boxH + 20;
    if (badges.length) y += 40;
    if (code) y += 40;
    y += 30 + 22 + 30;   // ducky + phrase + footer margin
    var H = Math.ceil(y);
    var scale = 2;
    var canvas = document.createElement('canvas');
    canvas.width = W * scale; canvas.height = H * scale;
    var ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#faf9f1'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#024230'; ctx.fillRect(0, 0, W, HEAD);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 13px Arial, sans-serif';
    ctx.fillText('B A S H Q U E S T', W / 2, 30);
    ctx.font = '700 28px Arial, sans-serif';
    ctx.fillText(info.title, W / 2, 72);
    var cy = HEAD + 34;
    ctx.fillStyle = '#00694e';
    ctx.font = '700 20px Arial, sans-serif';
    ctx.fillText(info.grats, W / 2, cy);
    cy += 32;
    ctx.fillStyle = '#1c211e';
    ctx.font = '16px Arial, sans-serif';
    flavorLines.forEach(function (line) { ctx.fillText(line, W / 2, cy); cy += 24; });
    cy += 12;
    if (rows.length) {
      var boxW = 380, bx = (W - boxW) / 2;
      ctx.strokeStyle = '#d9d8cf'; ctx.fillStyle = '#ecead8';
      ctx.fillRect(bx, cy, boxW, boxH);
      ctx.strokeRect(bx, cy, boxW, boxH);
      var ry = cy + 22;
      ctx.font = '700 13px Arial, sans-serif';
      rows.forEach(function (r) {
        ctx.textAlign = 'left'; ctx.fillStyle = '#00694e';
        ctx.fillText(r[0].toUpperCase(), bx + 16, ry);
        ctx.textAlign = 'right'; ctx.fillStyle = '#1c211e';
        ctx.font = '700 13px Arial, sans-serif';
        ctx.fillText(String(r[1]), bx + boxW - 16, ry);
        ry += 26;
      });
      ctx.textAlign = 'center';
      cy += boxH + 20;
    }
    if (badges.length) {
      ctx.font = '700 12px Arial, sans-serif';
      var widths = badges.map(function (b) { return ctx.measureText(b).width + 18; });
      var total = widths.reduce(function (a, w) { return a + w + 8; }, -8);
      var bx2 = (W - total) / 2;
      badges.forEach(function (b, i) {
        var w = widths[i];
        ctx.fillStyle = '#e7ecc3';
        ctx.strokeStyle = '#00694e';
        roundRect(ctx, bx2, cy - 16, w, 22, 11);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#024230';
        ctx.fillText(b, bx2 + w / 2, cy);
        bx2 += w + 8;
      });
      cy += 40;
    }
    if (code) {
      ctx.fillStyle = '#5c6660'; ctx.font = '12px Arial, sans-serif';
      ctx.fillText('ADVENTURE CODE', W / 2, cy);
      cy += 20;
      ctx.fillStyle = '#1c211e'; ctx.font = '700 16px "Courier New", monospace';
      ctx.fillText(code, W / 2, cy);
      cy += 30;
    }
    return new Promise(function (resolve) {
      var duckyDone = function () {
        ctx.fillStyle = '#00694e'; ctx.font = '700 15px Arial, sans-serif';
        ctx.fillText('Ducky for the win!', W / 2, cy + 30);
        canvas.toBlob(function (blob) { resolve(blob); }, 'image/png');
      };
      var img = new Image();
      img.onload = function () {
        var dh = 64, dw = img.width * (dh / img.height);
        ctx.drawImage(img, W / 2 - dw / 2, cy - 20, dw, dh);
        cy += dh;
        duckyDone();
      };
      img.onerror = duckyDone;
      img.src = 'images/ducky-small-canvas-clear-bashquest.png';
    });
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function downloadWinImage() {
    if (!lastWin) return;
    var info = endingInfo(lastWin.ending);
    var name = winFileBase(info.title) + '.png';
    buildWinImageBlob(lastWin.ending, lastWin.code, lastWin.badgeList).then(function (blob) {
      if (blob) downloadBlob(name, blob);
    });
  }
  function downloadWinHistory() {
    if (!lastWin) return;
    var info = endingInfo(lastWin.ending);
    downloadFile(winFileBase(info.title) + '.txt', buildHistoryText());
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
    // R62/R63: compute badges, persist the victory + badges as trophies.
    var earned = (NS.game && NS.game.badges) ? NS.game.badges(ending) : [];
    if (NS.game && NS.game.finishRun) NS.game.finishRun();   // R147: a won run is over, so its resume record goes
    if (NS.game && NS.game.recordVictory) NS.game.recordVictory(ending, earned);
    if (NS.game && NS.game.recordScore) NS.game.recordScore(ending);   // R105: log the run to the faculty scoreboard
    if (NS.theme && NS.theme.playSound) NS.theme.playSound('win');   // R70
    lastWin = { ending: ending, code: code, badgeList: earned };
    showModal(ENDINGS[ending].title, winHtml(ending, code, earned));
    // wider than the 640px default so the action row (up to 4 buttons) fits on one line
    var winCard = $('bq-modal') && $('bq-modal').querySelector('.bq-modal-card');
    if (winCard) winCard.style.width = '740px';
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

  // Fully resize a modal window from ANY edge or corner (user 2026-06-13: the
  // character sheet must resize up/down + left/right). CSS `resize: both` only
  // grabs the bottom-right and fights the flex-centering; instead we add eight
  // handles and adjust width/height/left/top per the dragged edge - decoupling
  // from flex centering on grab, exactly like makeDraggable.
  function makeResizable(card) {
    if (!card) return;
    var MINW = 340, MINH = 220;
    ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].forEach(function (dir) {
      var h = document.createElement('div');
      h.className = 'bq-resize bq-resize-' + dir;
      card.appendChild(h);
      var rz = false, sx = 0, sy = 0, r0 = null;
      h.addEventListener('pointerdown', function (e) {
        rz = true; sx = e.clientX; sy = e.clientY; r0 = card.getBoundingClientRect();
        card.style.position = 'fixed'; card.style.margin = '0';
        card.style.left = r0.left + 'px'; card.style.top = r0.top + 'px';
        card.style.width = r0.width + 'px'; card.style.height = r0.height + 'px';
        if (h.setPointerCapture) h.setPointerCapture(e.pointerId);
        e.preventDefault(); e.stopPropagation();
      });
      h.addEventListener('pointermove', function (e) {
        if (!rz) return;
        var dx = e.clientX - sx, dy = e.clientY - sy;
        var left = r0.left, top = r0.top, w = r0.width, hgt = r0.height;
        if (dir.indexOf('e') >= 0) w = r0.width + dx;
        if (dir.indexOf('s') >= 0) hgt = r0.height + dy;
        if (dir.indexOf('w') >= 0) { w = r0.width - dx; left = r0.left + dx; }
        if (dir.indexOf('n') >= 0) { hgt = r0.height - dy; top = r0.top + dy; }
        if (w < MINW) { if (dir.indexOf('w') >= 0) left = r0.left + (r0.width - MINW); w = MINW; }
        if (hgt < MINH) { if (dir.indexOf('n') >= 0) top = r0.top + (r0.height - MINH); hgt = MINH; }
        card.style.width = w + 'px'; card.style.height = hgt + 'px';
        card.style.left = left + 'px'; card.style.top = top + 'px';
      });
      function end() { rz = false; }
      h.addEventListener('pointerup', end);
      h.addEventListener('pointercancel', end);
    });
  }

  // confirm before turning Spell Mastery OFF (it leaves a visible trail)
  function masteryOffConfirmHtml() {
    return [
      '<p>Turning <b>Spell Mastery off</b> drops the challenge: every command, ',
      'switch, and operator becomes free again.</p>',
      '<p>But it leaves a trail. A red <b>(SM-Off)</b> flag is added to your ',
      'terminal prompt, and the change is written into your command <b>history</b> ',
      '(which faculty can download). You can turn it back on whenever you like.</p>',
      '<div class="bq-modal-actions">',
        '<button class="bq-ng-cancel" data-act="modal-close">Cancel</button> ',
        '<button data-act="mastery-off-go">Turn It Off</button>',
      '</div>'
    ].join('');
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
      '<div class="bq-modal-actions"><button data-act="modal-close">OK</button></div>'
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
    // Game Mode / Class / Death Rules are native dropdowns. The description of
    // each choice rides ON the option itself ("Name - description"), so it shows
    // both in the open list and on the closed select. Difficulty stays a radio
    // ladder.
    function selectControl(id, label, options) {
      var es = NS.util.escapeHtml;
      var opts = options.map(function (o) {
        var text = o.name + (o.desc ? ' - ' + o.desc : '');
        return '<option value="' + es(o.value) + '"' +
          (o.selected ? ' selected' : '') + (o.disabled ? ' disabled' : '') + '>' + es(text) + '</option>';
      }).join('');
      return '<label class="bq-ng-sel">' + es(label) + '<select id="' + id + '">' + opts + '</select></label>';
    }
    var gmOpts = (NS.game.GAMEMODES || []).map(function (m) {
      return { value: m.key, name: m.name, desc: m.desc, selected: m.key === 'apprentice' };
    });
    var themeOpts = ((NS.generator && NS.generator.THEMES) || []).map(function (t, i) {   // R81
      return { value: String(i), name: t.name, desc: t.blurb, selected: i === 0 };
    });
    var clsOpts = Object.keys(NS.game.CLASSES || {}).map(function (k) {   // R57/R78
      var c = NS.game.CLASSES[k];
      var locked = (NS.game.classUnlocked && !NS.game.classUnlocked(k));
      return { value: k, name: c.name + (locked ? ' (locked)' : ''),
        desc: locked ? 'Locked - win Totality Mode (The Sword of Root) to unlock this class.' : c.desc,
        selected: k === 'adventurer', disabled: locked };
    });
    var deathOpts = [
      { value: 'classic', name: 'Classic', desc: 'Death wipes your pack, gold, and XP; the delve restarts at the entrance.' },
      { value: 'merciful', name: 'Merciful', desc: 'You wake at the entrance with HP restored, KEEPING your pack, gold, XP, and learned spells (the default).', selected: true },
      { value: 'hardcore', name: 'Hardcore', desc: 'Death discards the whole dungeon and rolls a fresh one; the run is truly over.' }
    ];
    return [
      '<p>Every delve is procedurally generated - no two are alike.</p>',
      selectControl('bq-ng-theme', 'Theme', themeOpts),
      selectControl('bq-ng-gamemode', 'Game Mode', gmOpts),
      '<p class="bq-ng-sub">Every command still works if you type it - this only sets what the challenges require.</p>',
      '<h3 class="bq-ng-h">Difficulty</h3>',
      '<p class="bq-ng-sub">How deadly this one should be:</p>',
      '<div class="bq-ng-diffs">', rows, '</div>',
      '<div class="bq-ng-custom" id="bq-ng-custom" hidden>',
        '<label>Depth <select id="bq-ng-depth">', depthOpts, '</select></label>',
        '<label>Foes <select id="bq-ng-dmg">', dmgOpts, '</select></label>',
        '<label>HP <select id="bq-ng-hp">', hpOpts, '</select></label>',
      '</div>',
      '<label class="bq-ng-row bq-ng-mastery"><input type="checkbox" id="bq-ng-mastery" checked> ',
        '<b>Spell Mastery</b> - start limited and earn your power: pipes, ',
        'redirection, and command switches must be bought from shops</label>',
      '<label class="bq-ng-row bq-ng-respawn"><input type="checkbox" id="bq-ng-respawn" checked> ',
        '<b>Roaming Monsters</b> - cleared rooms breed fresh foes over time ',
        '(more fights, more loot); raze a carcass to stop a room respawning</label>',
      '<label class="bq-ng-row bq-ng-tricks"><input type="checkbox" id="bq-ng-tricks" checked> ',   // R146: default ON
        '<b>Trick Monsters</b> - encounters that must be beaten with the RIGHT ',
        'command (a mimic chest, an encrypted horror, a gnat swarm), not just the sword</label>',
      '<label class="bq-ng-row bq-ng-market"><input type="checkbox" id="bq-ng-market" checked> ',   // R146: default ON
        '<b>Black Market</b> - a hidden fence appears in the depths, selling magic ',
        'items, premium gear, and spell tomes for those with the gold to spend</label>',
      '<label class="bq-ng-row bq-ng-monabil"><input type="checkbox" id="bq-ng-monabil" checked> ',   // R146 follow-up: default ON
        '<b>Monster Abilities</b> - foes\' STR/DEX drive the fight: strong foes hit ',
        'HARDER, and some (snakes, nymphs, medusae) strike at RANGE with an opening volley</label>',
      '<h3 class="bq-ng-h">Ascension Mutators</h3>',
      '<p class="bq-ng-sub">Optional twists for replay depth and bragging rights:</p>',
      '<label class="bq-ng-row bq-ng-mut"><input type="checkbox" id="bq-ng-mut-fog"> ',
        '<b>Fog of War</b> - the map shows only your path to the current room, not other explored branches</label>',
      '<label class="bq-ng-row bq-ng-mut"><input type="checkbox" id="bq-ng-mut-noshops"> ',
        '<b>No Shops</b> - every shop and black market is shuttered; live on what you find</label>',
      '<label class="bq-ng-row bq-ng-mut"><input type="checkbox" id="bq-ng-mut-glass"> ',
        '<b>Glass Cannon</b> - half the max HP, but you hit markedly harder</label>',
      '<label class="bq-ng-row bq-ng-mut"><input type="checkbox" id="bq-ng-mut-double"> ',
        '<b>Double Foes</b> - roughly twice as many monsters haunt the halls</label>',
      '<label class="bq-ng-row bq-ng-mut"><input type="checkbox" id="bq-ng-mut-perma"> ',
        '<b>Permadeath</b> - no merciful revives; a single death is a full wipe</label>',
      selectControl('bq-ng-cls', 'Class', clsOpts),
      selectControl('bq-ng-death', 'Death Rules', deathOpts),
      abilitiesHtml(),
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

  // ── R106: D20 ability-score character creation ───────────────────────────
  // Three methods: a balanced Standard Array (default), interactive Point Buy
  // (R120: 5e-style, every score STARTS at 8 and is bought up, 27-point budget),
  // or a Random Roll (4d6-drop-low at Begin). The point-buy grid is revealed only
  // when "Point Buy" is chosen (the modal change listener toggles it + repaints
  // the mods/budget). Humans only - no races.
  function abilitiesHtml() {
    var keys = NS.util.ABILITY_KEYS, std = NS.game.STD_ARRAY || {};
    var floor = NS.game.POINTBUY_MIN || 8, budget = NS.game.POINTBUY_BUDGET || 27;
    var floorMod = (NS.util.abilityMod(floor) >= 0 ? '+' : '') + NS.util.abilityMod(floor);
    var rows = keys.map(function (k) {
      return '<div class="bq-pb-row">' +
        '<span class="bq-pb-name">' + k + '</span>' +
        '<button type="button" class="bq-pb-btn" data-act="abil-dec" data-abil="' + k + '">&minus;</button>' +
        '<span class="bq-pb-val" id="bq-pb-' + k + '">' + floor + '</span>' +
        '<button type="button" class="bq-pb-btn" data-act="abil-inc" data-abil="' + k + '">+</button>' +
        '<span class="bq-pb-mod" id="bq-pb-mod-' + k + '">' + floorMod + '</span>' +
        '</div>';
    }).join('');
    var stdText = keys.map(function (k) { return k + ' ' + (std[k] || 10); }).join(', ');
    return [
      '<h3 class="bq-ng-h">Abilities</h3>',
      '<p class="bq-ng-sub">Your six d20 ability scores shape to-hit, AC, HP, and damage. Humans only.</p>',
      '<label class="bq-ng-sel">Method<select id="bq-ng-abil-method">',
        '<option value="default" selected>Default - a stock adventurer, every ability 10 (no bonuses)</option>',
        '<option value="standard">Standard Array - a balanced heroic spread (' + stdText + ')</option>',
        '<option value="pointbuy">Point Buy - every stat starts at ' + floor + ', spend a ' + budget + '-point budget</option>',
        '<option value="random">Random Roll - 4d6 drop lowest, rolled at the start</option>',
      '</select></label>',
      '<div class="bq-ng-pb" id="bq-ng-pb" hidden>',
        rows,
        '<p class="bq-pb-budget">Points spent: <span id="bq-pb-spent">0</span> / ' + budget + '</p>',
      '</div>'
    ].join('');
  }
  // Read a point-buy value off the grid (or fall back to the floor).
  function pbGet(key) { var el = $('bq-pb-' + key), f = NS.game.POINTBUY_MIN || 8; return el ? (parseInt(el.textContent, 10) || f) : f; }
  function pbAbilities() { var o = {}; NS.util.ABILITY_KEYS.forEach(function (k) { o[k] = pbGet(k); }); return o; }
  function pbModText(v) { var m = NS.util.abilityMod(v); return (m >= 0 ? '+' : '') + m; }
  function pbRefresh() {                       // repaint each mod + the running budget total
    NS.util.ABILITY_KEYS.forEach(function (k) {
      var mod = $('bq-pb-mod-' + k); if (mod) mod.textContent = pbModText(pbGet(k));
    });
    var sp = $('bq-pb-spent'); if (sp) sp.textContent = String(NS.game.pointBuySpent(pbAbilities()));
  }
  function adjustAbil(key, delta) {
    var el = $('bq-pb-' + key); if (!el) return;
    var lo = NS.game.POINTBUY_MIN || 8, hi = NS.game.POINTBUY_MAX || 15;
    var v = parseInt(el.textContent, 10) || lo, nv = Math.max(lo, Math.min(hi, v + delta));
    if (nv === v) return;
    if (delta > 0) {                           // can we afford the raise within the budget?
      var trial = pbAbilities(); trial[key] = nv;
      if (NS.game.pointBuySpent(trial) > (NS.game.POINTBUY_BUDGET || 27)) return;
    }
    el.textContent = String(nv);
    pbRefresh();
  }
  // Resolve the chosen ability scores from the New Quest form.
  function chosenAbilities() {
    var m = ($('bq-ng-abil-method') && $('bq-ng-abil-method').value) || 'default';
    if (m === 'default') return null;             // R124: stock all-10 hero (no opts.abilities -> applyAbilities keeps the base, combat byte-identical)
    if (m === 'random') return NS.game.rollAbilities();
    if (m === 'pointbuy') return pbAbilities();
    return cloneAbil(NS.game.STD_ARRAY);
  }
  function cloneAbil(a) { var o = {}; NS.util.ABILITY_KEYS.forEach(function (k) { o[k] = a[k]; }); return o; }

  function beginNewGame() {
    var codeEl = $('bq-ng-code'), err = $('bq-ng-err');
    var mastery = !!($('bq-ng-mastery') && $('bq-ng-mastery').checked);   // R42/R43
    var respawn = !!($('bq-ng-respawn') && $('bq-ng-respawn').checked);   // R89: roaming monsters
    var tricks = !!($('bq-ng-tricks') && $('bq-ng-tricks').checked);      // R99: trick monsters
    var blackMarket = !!($('bq-ng-market') && $('bq-ng-market').checked); // R111: black market
    var monsterAbilities = !!($('bq-ng-monabil') && $('bq-ng-monabil').checked);   // R145: ability-driven combat + ranged foes
    var mutators = {   // R100: ascension mutators
      fog: !!($('bq-ng-mut-fog') && $('bq-ng-mut-fog').checked),
      noShops: !!($('bq-ng-mut-noshops') && $('bq-ng-mut-noshops').checked),
      glass: !!($('bq-ng-mut-glass') && $('bq-ng-mut-glass').checked),
      doubleFoes: !!($('bq-ng-mut-double') && $('bq-ng-mut-double').checked),
      permadeath: !!($('bq-ng-mut-perma') && $('bq-ng-mut-perma').checked)
    };
    var cls = ($('bq-ng-cls') && $('bq-ng-cls').value) || 'adventurer';             // R57 (dropdown)
    var deathMode = ($('bq-ng-death') && $('bq-ng-death').value) || 'merciful';     // death rules (dropdown)
    var gameMode = ($('bq-ng-gamemode') && $('bq-ng-gamemode').value) || 'apprentice';   // Game Mode (dropdown)
    var theme = parseInt($('bq-ng-theme') && $('bq-ng-theme').value, 10) || 0;           // R81 theme (dropdown)
    var abilities = chosenAbilities();    // R106: the chosen ability scores (rides the session, like class)
    var code = codeEl ? codeEl.value.trim() : '';
    // Remember this setup so the New Quest window re-opens with the same choices
    // (the adventure-CODE field is deliberately NOT persisted - it is a one-off).
    var diffEl = document.querySelector('input[name="bq-ng-diff"]:checked');
    saveNewQuestPrefs({
      theme: theme, gameMode: gameMode, cls: cls, death: deathMode,
      abilMethod: ($('bq-ng-abil-method') && $('bq-ng-abil-method').value) || 'default',
      diff: diffEl ? diffEl.value : 'normal',
      depth: $('bq-ng-depth') && $('bq-ng-depth').value,
      dmg: $('bq-ng-dmg') && $('bq-ng-dmg').value,
      hp: $('bq-ng-hp') && $('bq-ng-hp').value,
      mastery: mastery, respawn: respawn, tricks: tricks, market: blackMarket, monabil: monsterAbilities,
      mutFog: mutators.fog, mutNoshops: mutators.noShops, mutGlass: mutators.glass,
      mutDouble: mutators.doubleFoes, mutPerma: mutators.permadeath
    });
    if (code) {
      var dec = NS.share.decode(code);
      if (!dec) { if (err) err.hidden = false; if (codeEl) codeEl.focus(); return; }
      dec.mastery = mastery;        // the code rebuilds the maze; mastery rides on the session
      dec.fair = true;              // R63: an entered code is a reproducible race - no unlock perks
      dec.cls = cls; dec.deathMode = deathMode; dec.respawn = respawn; dec.tricks = tricks;   // R89/R99 ride the session
      dec.blackMarket = blackMarket;   // R111: black market rides the session
      dec.monsterAbilities = monsterAbilities;   // R145: ability-driven combat rides the session, not the code
      dec.mutators = mutators;      // R100: ascension mutators ride the session
      dec.abilities = abilities;    // R106: ability scores ride the session, not the code
      // dec.gameMode came FROM the code (it fully specifies the dungeon) - keep it.
      closeModal();
      if (NS.game) { NS.game.newRandom(dec); offerSavedRun(); }   // R148: this code may have a resume record
      return;
    }
    var sel = document.querySelector('input[name="bq-ng-diff"]:checked');
    var opts = { preset: sel ? sel.value : 'normal', mastery: mastery, respawn: respawn, tricks: tricks, blackMarket: blackMarket, monsterAbilities: monsterAbilities, mutators: mutators, cls: cls, deathMode: deathMode, gameMode: gameMode, theme: theme, abilities: abilities };
    if (opts.preset === 'custom') {
      opts.depth = parseInt($('bq-ng-depth').value, 10);
      opts.dmgScale = parseFloat($('bq-ng-dmg').value);
      opts.hp = parseInt($('bq-ng-hp').value, 10);
    }
    closeModal();
    if (NS.game) NS.game.newRandom(opts);
  }

  // New Quest preferences: persist the player's last setup so the window re-opens
  // with their previous choices (a convenience - the per-delve adventure CODE is
  // never stored). Cleared by Clear All Local Data.
  var NQ_PREFS_KEY = 'bashquest.newQuestPrefs';
  function saveNewQuestPrefs(p) { try { localStorage.setItem(NQ_PREFS_KEY, JSON.stringify(p)); } catch (e) {} }
  function loadNewQuestPrefs() { try { var s = localStorage.getItem(NQ_PREFS_KEY); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  function clearNewQuestPrefs() { try { localStorage.removeItem(NQ_PREFS_KEY); } catch (e) {} }
  // Apply saved prefs to the freshly-rendered New Quest form (called right after the
  // modal opens). Selects are set ONLY to a value that still exists as an option (so a
  // stale/locked class just keeps the default), and the choice-driven panels (custom
  // difficulty, point-buy grid) are revealed the same way the change listener would.
  function restoreNewQuestPrefs() {
    var P = loadNewQuestPrefs(); if (!P) return;
    function setSel(id, v) {
      var el = $(id); if (!el || v == null) return;
      for (var i = 0; i < el.options.length; i++) { if (el.options[i].value === String(v)) { el.value = String(v); return; } }
    }
    function setChk(id, v) { var el = $(id); if (el && v != null) el.checked = !!v; }
    setSel('bq-ng-theme', P.theme); setSel('bq-ng-gamemode', P.gameMode);
    setSel('bq-ng-cls', P.cls); setSel('bq-ng-death', P.death); setSel('bq-ng-abil-method', P.abilMethod);
    setSel('bq-ng-depth', P.depth); setSel('bq-ng-dmg', P.dmg); setSel('bq-ng-hp', P.hp);
    if (P.diff) { var r = document.querySelector('input[name="bq-ng-diff"][value="' + P.diff + '"]'); if (r) r.checked = true; }
    setChk('bq-ng-mastery', P.mastery); setChk('bq-ng-respawn', P.respawn); setChk('bq-ng-tricks', P.tricks);
    setChk('bq-ng-market', P.market); setChk('bq-ng-monabil', P.monabil);
    setChk('bq-ng-mut-fog', P.mutFog); setChk('bq-ng-mut-noshops', P.mutNoshops); setChk('bq-ng-mut-glass', P.mutGlass);
    setChk('bq-ng-mut-double', P.mutDouble); setChk('bq-ng-mut-perma', P.mutPerma);
    var custom = $('bq-ng-custom'); if (custom) custom.hidden = (P.diff !== 'custom');
    var pb = $('bq-ng-pb'); if (pb) { pb.hidden = (P.abilMethod !== 'pointbuy'); if (P.abilMethod === 'pointbuy') pbRefresh(); }
  }

  // ── R61: Daily Challenge - a fixed seed-of-the-day ───────────────────────
  // Everyone who plays on the same (UTC) date gets the IDENTICAL dungeon, so a
  // class can race it. The generator + adventure codes are already deterministic
  // in the seed; this just turns today's date into one. A small integer hash
  // spreads consecutive days across the 32-bit seed space.
  function dailySeed(date) {
    var d = date || new Date();
    var key = (d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()) >>> 0;   // YYYYMMDD
    var x = (key ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x, 2654435761) >>> 0;
    x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b) >>> 0; x ^= x >>> 13;
    return x >>> 0;
  }
  function startDaily() {
    if (!NS.game || !NS.game.newRandom) return;
    var mastery = !!(NS.game.isMastery && NS.game.isMastery());   // follow the current Spell Mastery setting
    // Fixed Game Mode so everyone races the IDENTICAL daily (it rides the code).
    NS.game.newRandom({ seed: dailySeed(), preset: 'normal', mastery: mastery, gameMode: 'itadmin', fair: true, daily: true });   // R63 fair + R101 daily best
  }
  // R101: the Daily Challenge screen - today's seed, YOUR best for it, and Play.
  function dailyHtml() {
    var esc = NS.util.escapeHtml;
    var d = new Date();
    var today = d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
    var best = (NS.game && NS.game.dailyBestFor) ? NS.game.dailyBestFor(dailySeed()) : null;
    var bestHtml = best
      ? '<div class="bq-daily-best"><b>Your best today:</b> score <b>' + (best.score || 0) + '</b>' +
        (best.floor ? ', floor ' + best.floor : '') + (best.time ? ', time ' + esc(best.time) : '') +
        (best.ending ? ' (' + esc(best.ending) + ')' : '') + '</div>'
      : '<p class="bq-daily-none">You have not finished today\'s challenge yet. Set the bar!</p>';
    return '<p>The Daily Challenge is a fixed seed-of-the-day: everyone who plays on <b>' + esc(today) +
      '</b> (UTC) races the IDENTICAL dungeon. Your best run is kept locally.</p>' +
      bestHtml +
      '<div class="bq-modal-actions"><button data-act="daily-play">Play Today\'s Challenge</button> <button data-act="modal-close">Close</button></div>';
  }

  // ── R69: Manage Saves - named slots in localStorage ──────────────────────
  function manageSavesHtml(note) {
    var esc = NS.util.escapeHtml;
    var slots = (NS.game && NS.game.listSlots) ? NS.game.listSlots() : [];
    var rows = slots.map(function (s) {
      return '<tr><td class="bq-best-name">' + esc(s.name) + '</td>' +
        '<td>' + esc(s.when) + '</td>' +
        '<td class="bq-slot-adv">' + esc(s.adv || s.diff || '-') + '</td>' +
        '<td><button data-act="slot-load" data-slot="' + esc(s.name) + '">Load</button> ' +
        '<button class="bq-slot-del" data-act="slot-del" data-slot="' + esc(s.name) + '">Delete</button></td></tr>';
    }).join('');
    // R148: the R147 resume records, so an older unfinished adventure can be reached
    var runs = (NS.game && NS.game.listResumes) ? NS.game.listResumes() : [];
    var runRows = runs.map(function (r) {
      var adv = NS.share.decode(r.code)
        ? '<span class="bq-slot-adv">' + esc(r.code) + '</span><span class="bq-resume-sub">Floor ' + r.floor + (r.depth ? ' of ' + r.depth : '') + '</span>'
        : esc(r.title);
      var acts = r.current
        ? '<span class="bq-resume-now">Playing now</span>'
        : '<button data-act="resume-saved" data-code="' + esc(r.code) + '">Resume</button> ' +
          '<button class="bq-slot-del" data-act="resume-del" data-code="' + esc(r.code) + '">Delete</button>';
      return '<tr><td>' + adv + '</td><td>' + esc(r.cls) + '<span class="bq-resume-sub">Lvl ' + r.lvl + '</span></td><td>' + esc(NS.game.fmtSecs(r.secs)) + '</td>' +
        '<td>' + esc(fmtWhen(r.when)) + '</td><td>' + acts + '</td></tr>';
    }).join('');
    return [
      '<p>Save the current run into a named slot (kept in this browser), or load a slot back.</p>',
      '<div class="bq-slot-new"><input id="bq-slot-name" type="text" maxlength="24" placeholder="Slot name (e.g. before-the-boss)" spellcheck="false"> ',
      '<button data-act="slot-save">Save Current Run</button></div>',
      note ? '<p class="bq-slot-note">' + esc(note) + '</p>' : '',
      slots.length
        ? '<table class="bq-bestiary"><thead><tr><th>Slot</th><th>Saved</th><th>Adventure</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p>No slots yet.</p>',
      '<h4 class="bq-saves-sub">Unfinished Adventures</h4>',
      '<p class="bq-slot-note">Saved automatically as you play, the newest ' + NS.game.RESUME_MAX + ' kept. Resume one to pick it up where you left off.</p>',
      runs.length
        ? '<table class="bq-bestiary bq-resume-list"><thead><tr><th>Adventure</th><th>Character</th><th>Time Played</th><th>Last Played</th><th></th></tr></thead><tbody>' + runRows + '</tbody></table>'
        : '<p>No unfinished adventures saved.</p>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>'
    ].join('');
  }
  function fmtWhen(ms) {
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    try { var d = new Date(ms); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); } catch (e) { return ''; }
  }

  // ── R147: the boot offer (Resume / Start fresh) ──────────────────────────
  // main.js calls offerResume with the newest vetted resume record (see
  // game.findResume), and since R148 so does starting a run whose code already
  // has a record (New Quest with a code, an assignment code, Play Bashcrawl
  // Quest). The window is locked: the player must pick one of the two buttons,
  // so a run is never resumed (or thrown away) without a clear choice.
  var pendingResume = null;
  function resumeHtml(c) {
    var esc = NS.util.escapeHtml, w = c.w, dec = NS.share.decode(w.code);
    var again = !!(NS.game.resumeInfo && NS.game.resumeInfo().pending);   // R148: the run just started is this record's
    var rows = (dec ? [
      ['Adventure Code', '<span class="bq-resume-code">' + esc(w.code) + '</span>'],
      ['Difficulty', esc(dec.name || 'Normal')],
      ['Floor', w.floor + (w.depth ? ' of ' + w.depth : '')]
    ] : [
      ['Adventure', esc(NS.game.resumeTitle(w.code))]            // R148: the Bashcrawl starter or a Totality run
    ]).concat([
      ['Character', esc(w.cls) + ', Lvl ' + w.lvl],
      ['Time Played', esc(NS.game.fmtSecs(w.secs))],
      ['Last Played', esc(fmtWhen(w.when))]
    ]);
    return (again
      ? '<p>This adventure already has unfinished progress saved in this browser. Pick it up exactly where you left off, or start it over from the beginning.</p>'
      : '<p>You have an unfinished adventure saved in this browser. Pick it up exactly where you left off, or start a fresh dungeon.</p>') +
      '<table class="bq-bestiary bq-resume"><tbody>' +
      rows.map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td></tr>'; }).join('') +
      '</tbody></table>' +
      '<p class="bq-resume-note">Start fresh deletes this saved progress.</p>' +
      '<div class="bq-modal-actions"><button class="bq-ng-cancel" data-act="resume-fresh">Start fresh</button> <button data-act="resume-go">Resume</button></div>';
  }
  function offerResume(c) {
    if (!c || !c.w) return;
    pendingResume = c;
    menuOpen(false);
    showModal('Resume Your Adventure?', resumeHtml(c));
    var m = $('bq-modal'); if (m) m.classList.add('is-locked');
    var inp = $('bq-input'); if (inp) inp.blur();   // keystrokes must not run commands behind the offer
  }
  function takeResume() { var c = pendingResume; pendingResume = null; closeModal(); return c; }
  // R148: after a run starts from an explicit code, offer that code's record if
  // it has one (the run does not save until the player picks). Resolves to
  // whether the offer opened.
  function offerSavedRun() {
    if (!NS.game || !NS.game.checkSavedRun) return Promise.resolve(false);
    return NS.game.checkSavedRun().then(function (c) { if (c) offerResume(c); return !!c; });
  }
  function resumeDone(r) {
    if (r && !r.ok) {
      NS.terminal.sys(r.missing ? '\n(That saved adventure is no longer in this browser.)'
        : '\n(That saved adventure could not be restored, so a fresh dungeon was rolled instead.)');
    }
    if (NS.terminal) NS.terminal.focus();
  }

  // ── R64: faculty assignment mode ──────────────────────────────────────────
  // An assignment code packs {title, adventure code, required commands} via
  // gzip+base64url with a BQA1. prefix. Faculty build one; students paste it,
  // play that exact dungeon, and hand in Download History (now graded).
  function buildAssignment(opts) {
    opts = opts || {};
    var lv = NS.share.level(opts.preset || 'normal') || NS.share.level('normal');
    var seed = (opts.seed != null) ? (opts.seed >>> 0) : (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    var advCode = NS.share.encode({ seed: seed, preset: lv.key, depth: lv.depth, dmgScale: lv.dmgScale, hp: lv.hp, gameMode: opts.gameMode || 'itadmin' });
    var payload = { v: 1, t: opts.title || '', c: advCode, r: opts.req || [] };
    // R80: a mastery curriculum - feats/heightenings the student STARTS owning.
    // Any selection implies Spell Mastery is ON for the delve (the point of it).
    var feats = opts.feats || [], heights = opts.heightenings || [];
    if (feats.length || heights.length) { payload.m = 1; payload.f = feats; payload.h = heights; }
    return NS.util.gzipB64(JSON.stringify(payload)).then(function (c) { return 'BQA1.' + c; });
  }
  function parseAssignment(code) {
    code = String(code || '').trim();
    if (code.indexOf('BQA1.') !== 0) return Promise.resolve(null);
    return NS.util.gunzipB64(code.slice(5)).then(function (json) {
      var o = JSON.parse(json);
      return (o && o.c && NS.share.decode(o.c)) ? o : null;
    }).catch(function () { return null; });
  }
  // R73 deeds (accomplishments) and R80 curriculum (starting feats/heightenings).
  var ASG_DEEDS = [['deed:puzzle', 'solve a command puzzle'], ['deed:forge', 'forge a blade'],
    ['deed:trap', 'disarm a trap'], ['deed:relay', 'assemble the relay'],
    ['deed:trial', 'beat a trial guardian'], ['deed:win', 'win any ending']];
  var ASG_FEATS = [['pipe', 'Pipe  |'], ['chain', 'Chaining  && ||'], ['redirect', 'Redirection  > >> <'],
    ['cmdsub', 'Command sub  $( )'], ['glob', 'Globbing  * ?']];
  var ASG_HEIGHTEN = [['grep:i', 'grep -i'], ['grep:n', 'grep -n'], ['grep:v', 'grep -v'],
    ['ls:a', 'ls -a'], ['find:type', 'find -type'], ['sed:i', 'sed -i']];   // ls -l is free now; -a still earned
  function assignmentHtml() {
    var cmds = (NS.game && NS.game.commandCoverage) ? NS.game.commandCoverage() : { used: [], unused: [] };
    var all = cmds.used.concat(cmds.unused).sort().concat(['pipe', 'redirect']);
    var boxes = all.map(function (c) {
      return '<label class="bq-asg-cmd"><input type="checkbox" name="bq-asg-req" value="' + c + '"> ' + c + '</label>';
    }).join('');
    function pairBoxes(list, group) {
      return list.map(function (p) {
        return '<label class="bq-asg-cmd"><input type="checkbox" name="' + group + '" value="' + p[0] + '"> ' + NS.util.escapeHtml(p[1]) + '</label>';
      }).join('');
    }
    var presets = NS.share.LEVELS.map(function (lv) {
      return '<option value="' + lv.key + '"' + (lv.key === 'normal' ? ' selected' : '') + '>' + lv.name + '</option>';
    }).join('');
    var modes = (NS.game.GAMEMODES || []).map(function (m) {
      return '<option value="' + m.key + '"' + (m.key === 'itadmin' ? ' selected' : '') + '>' + m.name + '</option>';
    }).join('');
    return [
      '<h3>Start an Assignment (students)</h3>',
      '<p>Paste the assignment code from your instructor. It starts the exact dungeon ',
      'everyone in class plays, and tracks the commands you must demonstrate ',
      '(see <code>status</code>); hand in the file from Download History.</p>',
      '<input id="bq-asg-code" type="text" class="bq-ng-code" placeholder="BQA1.XXXX..." spellcheck="false" autocomplete="off">',
      '<p id="bq-asg-err" class="bq-ng-err" hidden>That assignment code is not valid - check it and try again.</p>',
      '<div class="bq-modal-actions"><button data-act="asg-start">Start Assignment</button></div>',
      '<h3>Create an Assignment (faculty)</h3>',
      '<p>Name it, pick a difficulty, tick the commands students must demonstrate, ',
      'and share the generated code with the class.</p>',
      '<label>Title <input id="bq-asg-title" type="text" maxlength="48" placeholder="Lab 3: pipes and grep" spellcheck="false"></label> ',
      '<label>Difficulty <select id="bq-asg-preset">', presets, '</select></label> ',
      '<label>Game Mode <select id="bq-asg-mode">', modes, '</select></label>',
      '<div class="bq-asg-grid">', boxes, '</div>',
      // R73: deeds - accomplishments beyond typing a command.
      '<h4 class="bq-asg-sub">Required deeds</h4>',
      '<div class="bq-asg-grid">', pairBoxes(ASG_DEEDS, 'bq-asg-req'), '</div>',
      // R80: starting curriculum - any pick turns Spell Mastery ON and grants it.
      '<h4 class="bq-asg-sub">Start owning (turns on Spell Mastery)</h4>',
      '<div class="bq-asg-grid">', pairBoxes(ASG_FEATS, 'bq-asg-feat'), pairBoxes(ASG_HEIGHTEN, 'bq-asg-height'), '</div>',
      '<div class="bq-modal-actions"><button data-act="asg-create">Create Assignment Code</button></div>',
      '<div id="bq-asg-out" hidden><span class="bq-code-wrap">',
        '<input id="bq-asg-out-field" class="bq-code-field" type="text" readonly spellcheck="false" aria-label="Assignment code">',
        '<button id="bq-asg-out-copy" class="bq-code-copy" title="Copy assignment code" aria-label="Copy assignment code">' + COPY_SVG + '</button>',
      '</span></div>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>'
    ].join('');
  }
  function doStartAssignment() {
    var f = $('bq-asg-code'), err = $('bq-asg-err');
    parseAssignment(f ? f.value : '').then(function (a) {
      if (!a) { if (err) err.hidden = false; if (f) f.focus(); return; }
      closeModal();
      if (NS.game && NS.game.startAssignment) { NS.game.startAssignment(a); offerSavedRun(); }   // R148: a re-pasted code finds its record
    });
  }
  function doCreateAssignment() {
    var title = ($('bq-asg-title') && $('bq-asg-title').value) || '';
    var preset = ($('bq-asg-preset') && $('bq-asg-preset').value) || 'normal';
    var gameMode = ($('bq-asg-mode') && $('bq-asg-mode').value) || 'itadmin';
    function picked(group) { var r = [], c = document.querySelectorAll('input[name="' + group + '"]:checked'); for (var i = 0; i < c.length; i++) r.push(c[i].value); return r; }
    var req = picked('bq-asg-req');                 // commands + pipe/redirect + R73 deeds
    var feats = picked('bq-asg-feat'), heights = picked('bq-asg-height');   // R80 curriculum
    buildAssignment({ title: title, preset: preset, gameMode: gameMode, req: req, feats: feats, heightenings: heights }).then(function (code) {
      var out = $('bq-asg-out'), fld = $('bq-asg-out-field');
      if (fld) fld.value = code;
      if (out) out.hidden = false;
      wireCopy($('bq-asg-out-copy'), fld);
    });
  }

  // ── R63: Trophies - endings won, badges earned, and unlocked perks ───────
  function trophiesHtml() {
    var esc = NS.util.escapeHtml;
    var t = (NS.game && NS.game.trophies) ? NS.game.trophies() : { wins: {}, total: 0, badges: {} };
    var perks = (NS.game && NS.game.unlockPerks) ? NS.game.unlockPerks() : [];
    var ENDS = [['amulet', 'The Amulet Escape'], ['boss', 'The Pit Boss'], ['secret', 'The Hidden Path'], ['totality', 'The Sword of Root']];
    var endRows = ENDS.map(function (e) {
      var n = t.wins[e[0]] || 0;
      return '<tr><td>' + esc(e[1]) + '</td><td class="bq-troph-n">' + (n ? '&#10004; x' + n : 'not yet') + '</td></tr>';
    }).join('');
    var badgeNames = Object.keys(t.badges || {});
    var badgesHtml = badgeNames.length
      ? '<div class="bq-win-badges">' + badgeNames.map(function (b) { return '<span class="bq-badge">' + esc(b) + (t.badges[b] > 1 ? ' x' + t.badges[b] : '') + '</span>'; }).join('') + '</div>'
      : '<p class="bq-troph-none">No badges yet. Win a delve to start your collection.</p>';
    var perksHtml = perks.length
      ? '<ul class="bq-about-list">' + perks.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul>'
      : '<p class="bq-troph-none">No perks unlocked yet. Each ending you win grants a lasting head start.</p>';
    // R78: the Sysadmin class is a marquee reward for winning Totality Mode.
    var sysOn = !!(t.wins && t.wins.totality);
    var classHtml = '<p class="' + (sysOn ? 'bq-about-list' : 'bq-troph-none') + '">' +
      (sysOn
        ? '&#10004; <b>Sysadmin</b> class unlocked - pick it on New Quest. In the sudoers file, knows chmod / chown / groups, +1 hint.'
        : '&#128274; <b>Sysadmin</b> class - locked. Win <b>The Sword of Root</b> (Totality Mode) to add it to the New Quest class picker.') +
      '</p>';
    return [
      '<p>Wins are remembered between sessions (on this browser) and grant a lasting head start on every new delve.</p>',
      '<h3>Endings Won  (' + (t.total || 0) + ' total)</h3>',
      '<table class="bq-bestiary"><tbody>' + endRows + '</tbody></table>',
      '<h3>Badges</h3>', badgesHtml,
      '<h3>Perks Unlocked</h3>', perksHtml,
      '<h3>Class Unlocks</h3>', classHtml,
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>'
    ].join('');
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
    var keys = NS.util.ABILITY_KEYS;
    function abilCell(type) {   // R108: the foe's clean-room ability-score stat block
      var ab = (NS.game && NS.generator && NS.generator.monsterAbilitiesByType) ? NS.generator.monsterAbilitiesByType(type) : null;
      if (!ab) return '';
      return keys.map(function (k) { return '<span class="bq-best-abil">' + k + ' ' + ab[k] + '</span>'; }).join(' ');
    }
    var rows = foes.map(function (e) {
      return '<tr><td class="bq-best-name">' + esc(e.name) + '</td>' +
        '<td class="bq-best-type">(' + esc(e.type) + ')</td>' +
        '<td>1-' + e.dmg + '</td>' +
        '<td>' + e.count + '</td>' +
        '<td class="bq-best-stats">' + abilCell(e.type) + '</td></tr>';
    }).join('');
    return '<p>Every creature you have faced this delve, with its ability scores:</p>' +
      '<table class="bq-bestiary"><thead><tr><th>Creature</th><th>Type</th><th>Damage</th><th>Fought</th><th>Abilities</th></tr></thead>' +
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
      '<h3>Game Rules</h3>',
      '<p>Bashquest\'s ability scores, modifiers, and d20 combat are inspired by ',
      'the d20 System. Mechanics are reproduced clean-room from the freely ',
      'published rules; no rules text is copied. Reference: ',
      '<a href="https://www.d20pfsrd.com" target="_blank" rel="noopener noreferrer">d20pfsrd.com</a>.</p>',
      '<p class="bq-about-ogl">Portions derive from the d20 System Reference ',
      'Document and Pathfinder Reference Document, made available under the Open ',
      'Game License v1.0a and the ORC License. "Pathfinder" is a trademark of ',
      'Paizo Inc.; this game is unaffiliated with and unendorsed by Paizo or ',
      'Wizards of the Coast.</p>',
      '<h3>J. Warren McClure School of Emerging Communication Technologies</h3>',
      '<p class="bq-about-link"><a href="https://www.ohio.edu/scripps-college/mcclure" target="_blank" rel="noopener noreferrer">ohio.edu/scripps-college/mcclure</a></p>',
      '<p class="bq-about-cr">&copy; ' + new Date().getFullYear() + ' Douglas R. Bowie and Bruce R. Tong. All rights reserved.</p>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>',
      '</div>'
    ].join('');
  }

  function dispatch(act, el) {
    switch (act) {
      case 'new-game':        menuOpen(false); showModal('New Quest', newGameHtml()); restoreNewQuestPrefs(); break;   // R20 setup screen (+ restore saved prefs)
      case 'character-sheet': if (NS.game && NS.game.characterSheetHtml) showModal('Character Sheet', NS.game.characterSheetHtml()); break;
      case 'quest-log':       if (NS.game && NS.game.questLogHtml) showModal('Quest Log', NS.game.questLogHtml()); break;   // R113/R114
      case 'gear-window':     if (NS.hud && NS.hud.equipHtml) showModal('Gear', NS.hud.equipHtml()); break;   // R125: the equipment modal
      case 'map-zoom':        showModal('Map', '<div class="bq-map-zoomed">' + ((NS.hud && NS.hud.mapTreeHtml) ? NS.hud.mapTreeHtml() : '') + '</div><div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>'); break;
      case 'ng-begin':        beginNewGame(); break;
      case 'abil-inc':        adjustAbil(el && el.getAttribute('data-abil'), +1); break;   // R106 point-buy
      case 'abil-dec':        adjustAbil(el && el.getAttribute('data-abil'), -1); break;
      case 'daily-challenge': menuOpen(false); showModal('Daily Challenge', dailyHtml()); break;   // R61/R101: best + play
      case 'daily-play':      closeModal(); startDaily(); break;
      case 'boss-rush':       menuOpen(false); if (NS.game && NS.game.startBossRush) NS.game.startBossRush(); break;   // R104
      case 'scoreboard':      menuOpen(false); showModal('Scoreboard', scoreboardHtml()); break;   // R105
      case 'scoreboard-csv':  downloadScoreboard(); break;
      case 'scoreboard-clear': if (NS.game && NS.game.clearScoreboard) NS.game.clearScoreboard(); showModal('Scoreboard', scoreboardHtml()); break;

      case 'settings-toggle': toggleFlyout('bq-settings-menu'); break;
      case 'toggle-hud': {                       // R3: show/hide the HUD sidebar
        var hud = document.getElementById('bq-hud');
        if (hud) {
          hud.hidden = !hud.hidden;
          var sp = document.getElementById('bq-hud-splitter');   // the resize splitter hides with the panel
          if (sp) sp.hidden = hud.hidden;
          var pill = document.querySelector('[data-role="bq-hud-state"]');
          if (pill) { pill.textContent = hud.hidden ? 'Off' : 'On'; pill.classList.toggle('is-off', hud.hidden); }
        }
        break;                                   // keep the menu open, like the other settings rows
      }
      case 'original-quest':  menuOpen(false); if (NS.game) { NS.game.startStarter(); offerSavedRun(); } break;   // R148: the starter may have a record
      case 'enter-totality':  closeModal(); if (NS.game && NS.game.enterTotality) NS.game.enterTotality(); break;   // R44
      case 'toggle-mastery':                                                  // Settings > Spell Mastery
        // turning it OFF flags the prompt + history, so confirm first; turning
        // it back ON is free (just removes the flag).
        if (NS.game && NS.game.isMastery && NS.game.isMastery()) showModal('Turn Spell Mastery Off?', masteryOffConfirmHtml());
        else if (NS.game && NS.game.toggleMastery) NS.game.toggleMastery();
        break;
      case 'mastery-off-go':  closeModal(); menuOpen(false); if (NS.game && NS.game.toggleMastery) NS.game.toggleMastery(); break;
      case 'saveload-toggle': toggleFlyout('bq-saveload-menu'); break;   // R15 flyout (mutually exclusive)
      case 'cli-toggle':      toggleFlyout('bq-cli-menu'); break;        // CLI flyout (mutually exclusive)
      case 'arcade-toggle':   toggleFlyout('bq-arcade-menu'); break;     // Daily/Boss Rush/Scoreboard flyout
      case 'save-progress':   menuOpen(false); openSaveQuest(); break;        // R15: Save Quest
      case 'load-progress':   menuOpen(false); showModal('Load Quest', loadQuestHtml()); break;   // R15: Load Quest
      case 'manage-saves':    menuOpen(false); showModal('Manage Saves', manageSavesHtml()); break;   // R69
      case 'slot-save': {                                                     // R69: save into a named slot
        var snEl = $('bq-slot-name'), sn = snEl ? snEl.value.trim() : '';
        if (!sn) { if (snEl) snEl.focus(); break; }
        NS.game.saveSlot(sn).then(function (r) {
          showModal('Manage Saves', manageSavesHtml(r && r.ok ? 'Saved to slot "' + sn + '".' : 'Could not save that slot.'));
        });
        break;
      }
      case 'slot-load': {                                                     // R69: load a named slot
        var ln = el && el.getAttribute('data-slot');
        if (!ln) break;
        closeModal(); menuOpen(false);
        NS.game.loadSlot(ln).then(function (r) {
          if (!r || !r.ok) NS.terminal.sys('\n(That save slot could not be loaded.)');
        });
        break;
      }
      case 'slot-del': {                                                      // R69: delete a named slot
        var dn = el && el.getAttribute('data-slot');
        if (dn) { NS.game.deleteSlot(dn); showModal('Manage Saves', manageSavesHtml('Deleted slot "' + dn + '".')); }
        break;
      }
      case 'assignment':      menuOpen(false); showModal('Assignment', assignmentHtml()); break;   // R64
      case 'asg-start':       doStartAssignment(); break;
      case 'asg-create':      doCreateAssignment(); break;
      case 'save-csv':        downloadQuestCsv($('bq-save-csv') && $('bq-save-csv').getAttribute('data-code')); break;
      case 'load-csv-pick':   { var fi = $('bq-load-file'); if (fi) fi.click(); break; }
      case 'load-go':         doLoadQuest(); break;
      case 'show-quest':      menuOpen(false); if (NS.game) NS.game.runCommand('quest'); break;
      case 'show-status':     menuOpen(false); if (NS.game) NS.game.runCommand('status'); break;
      case 'bestiary':        menuOpen(false); showModal('Bestiary', bestiaryHtml()); break;   // R32
      case 'trophies':        menuOpen(false); showModal('Trophies', trophiesHtml()); break;   // R63
      case 'download-history': menuOpen(false); downloadHistory(); break;   // R23: faculty grading
      case 'win-image':       downloadWinImage(); break;
      case 'win-history':     downloadWinHistory(); break;
      case 'cycle-dark-mode': NS.theme.cycleTheme(); break;
      case 'hivis':           NS.theme.toggleHiVis(); break;
      case 'colorblind':      NS.theme.toggleColorblind(); break;   // R70
      case 'sound':           NS.theme.toggleSound(); break;        // R70
      case 'tutorial':        menuOpen(false); if (NS.game && NS.game.startTutorial) NS.game.startTutorial(); break;   // R67
      case 'getting-started': menuOpen(false); showModal('Getting Started', gettingStartedHtml()); break;
      case 'docs':            menuOpen(false); window.open('docs/index.html', '_blank', 'noopener'); break;   // R17
      case 'about':           menuOpen(false); showModal('About Bashquest', aboutHtml()); break;
      case 'modal-close':     closeModal(); if (NS.terminal) NS.terminal.focus(); break;
      case 'resume-go': {                                                     // R147: restore the offered run
        var rc = takeResume();
        if (rc && NS.game && NS.game.resumeRun) NS.game.resumeRun(rc).then(resumeDone);   // R148: async (the starter may still be loading)
        else if (NS.terminal) NS.terminal.focus();
        break;
      }
      case 'resume-fresh': {                                                  // R147: keep the fresh dungeon, delete the record
        var fc = takeResume();
        if (fc && NS.game && NS.game.discardResume) {
          NS.game.discardResume(fc.w.code);
          NS.terminal.sys('Starting fresh. The saved progress for ' +
            (NS.share.decode(fc.w.code) ? 'adventure  ' + fc.w.code + ' ' : NS.game.resumeTitle(fc.w.code)) + ' was deleted.\n');
        }
        if (NS.terminal) NS.terminal.focus();
        break;
      }
      case 'resume-saved': {                                                  // R148: Manage Saves > Unfinished Adventures > Resume
        var sc = el && el.getAttribute('data-code');
        if (!sc || !NS.game || !NS.game.resumeByCode) break;
        closeModal(); menuOpen(false);
        NS.game.resumeByCode(sc).then(resumeDone);
        break;
      }
      case 'resume-del': {                                                    // R148: Manage Saves > Unfinished Adventures > Delete
        var xc = el && el.getAttribute('data-code');
        if (xc && NS.game && NS.game.discardResume) {
          NS.game.discardResume(xc);
          showModal('Manage Saves', manageSavesHtml('Deleted the saved progress for ' + NS.game.resumeTitle(xc) + '.'));
        }
        break;
      }
      case 'clear-local':
        menuOpen(false);
        NS.theme.clearLocal();
        if (NS.game && NS.game.clearTrophies) NS.game.clearTrophies();   // R63
        if (NS.game && NS.game.clearSlots) NS.game.clearSlots();         // R69
        if (NS.game && NS.game.clearResumes) NS.game.clearResumes(true); // R147: every resume record, and no more writes before the reload
        if (NS.game && NS.game.clearScoreboard) NS.game.clearScoreboard();   // R105
        if (NS.game && NS.game.clearDailyBests) NS.game.clearDailyBests();   // R101
        clearNewQuestPrefs();                                                // remembered New Quest setup
        location.reload();
        break;
      default: break;
    }
  }

  function init() {
    NS.theme.init();
    buildMenu();
    syncBestiaryEntry();          // R32: start hidden until a foe is met
    if (NS.theme.refreshBadges) NS.theme.refreshBadges(); else NS.theme.refreshDarkBadge();   // R70: reflect persisted a11y prefs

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
        dispatch(act, a);
        return;
      }
      // click outside the menu closes it
      if (!e.target.closest('.ect-hamburger')) menuOpen(false);
    });

    // backdrop click closes modal
    var modal = $('bq-modal');
    if (modal) modal.addEventListener('click', function (e) {
      if (e.target === modal && !modalLocked()) { closeModal(); if (NS.terminal) NS.terminal.focus(); }
    });
    // New Adventure screen: picking Custom reveals the sandbox selects;
    // Load Quest: choosing a .csv file reads + loads it (R15)
    if (modal) modal.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.name === 'bq-ng-diff') {
        var c = $('bq-ng-custom');
        if (c) c.hidden = (t.value !== 'custom');
      } else if (t && t.id === 'bq-ng-abil-method') {     // R106: reveal the point-buy grid only for Point Buy
        var pb = $('bq-ng-pb');
        if (pb) pb.hidden = (t.value !== 'pointbuy');
        if (t.value === 'pointbuy') pbRefresh();
      } else if (t && t.id === 'bq-load-file') {
        loadQuestFile(t.files && t.files[0]);
      }
    });

    // header Adventure Code widget: select-all on focus, copy icon copies
    wireCopy($('bq-code-copy'), $('bq-code-field'));

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { menuOpen(false); if (!modalLocked()) closeModal(); }
    });

    // ENE-style window: drag the title bar to move, drag any edge/corner to resize
    var modalCard = modal ? modal.querySelector('.bq-modal-card') : null;
    makeDraggable(modalCard, $('bq-modal-title'));
    makeResizable(modalCard);
  }

  NS.menu = { init: init, showModal: showModal, closeModal: closeModal, showWin: showWin, aboutHtml: aboutHtml, buildHistoryText: buildHistoryText, buildQuestCsv: buildQuestCsv, parseQuestCsv: parseQuestCsv, dailySeed: dailySeed, startDaily: startDaily,
    buildAssignment: buildAssignment, parseAssignment: parseAssignment,   // R64 (exported for tests)
    offerResume: offerResume, modalLocked: modalLocked,                  // R147: the boot Resume / Start fresh offer
    offerSavedRun: offerSavedRun, manageSavesHtml: manageSavesHtml };    // R148: the offer on a code that has a record, Manage Saves
})(window.bashquest = window.bashquest || {});
