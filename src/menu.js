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
      '<a href="#" data-act="show-quest">Show Quest</a>' +
      '<a href="#" data-act="show-status">Show Status</a>' +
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
          '<a href="#" class="hr-menu-danger" data-act="clear-local">Clear All Local Data</a>' +
        '</div>' +
      '</div>' +
      '<a href="#" data-act="getting-started">Getting Started</a>' +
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
      '<b>Map</b>, <b>Satchel</b>, and <b>Vitality</b> panels on the right track ',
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
    for (var d = 1; d <= 15; d++) depthOpts += '<option value="' + d + '"' + (d === 7 ? ' selected' : '') + '>' + d + (d === 1 ? ' room' : ' rooms') + '</option>';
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
        '<label>Vitality <select id="bq-ng-hp">', hpOpts, '</select></label>',
      '</div>',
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
    var code = codeEl ? codeEl.value.trim() : '';
    if (code) {
      var dec = NS.share.decode(code);
      if (!dec) { if (err) err.hidden = false; if (codeEl) codeEl.focus(); return; }
      closeModal();
      if (NS.game) NS.game.newRandom(dec);
      return;
    }
    var sel = document.querySelector('input[name="bq-ng-diff"]:checked');
    var opts = { preset: sel ? sel.value : 'normal' };
    if (opts.preset === 'custom') {
      opts.depth = parseInt($('bq-ng-depth').value, 10);
      opts.dmgScale = parseFloat($('bq-ng-dmg').value);
      opts.hp = parseInt($('bq-ng-hp').value, 10);
    }
    closeModal();
    if (NS.game) NS.game.newRandom(opts);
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
      case 'original-quest':  menuOpen(false); if (NS.game) NS.game.startStarter(); break;
      case 'show-quest':      menuOpen(false); if (NS.game) NS.game.runCommand('quest'); break;
      case 'show-status':     menuOpen(false); if (NS.game) NS.game.runCommand('status'); break;
      case 'cycle-dark-mode': NS.theme.cycleTheme(); break;
      case 'hivis':           NS.theme.toggleHiVis(); break;
      case 'getting-started': menuOpen(false); showModal('Getting Started', gettingStartedHtml()); break;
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
    var codeField = $('bq-code-field'), copyBtn = $('bq-code-copy');
    if (codeField) codeField.addEventListener('focus', function () { codeField.select(); });
    if (copyBtn) {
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
        var v = codeField ? codeField.value : '';
        if (!v) return;
        function fallback() {
          try { codeField.select(); document.execCommand('copy'); copied(); } catch (err) { /* leave icon as-is */ }
        }
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(copied, fallback);
        else fallback();
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { menuOpen(false); closeModal(); }
    });

    // ENE-style window drag (grab the title bar)
    makeDraggable(modal ? modal.querySelector('.bq-modal-card') : null, $('bq-modal-title'));
  }

  NS.menu = { init: init, showModal: showModal, closeModal: closeModal };
})(window.bashquest = window.bashquest || {});
