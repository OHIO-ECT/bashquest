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
      '<a href="#" data-act="new-game">New Game</a>' +
      '<a href="#" data-act="original-quest">Play Original Quest</a>' +
      '<a href="#" data-act="show-quest">Show Quest</a>' +
      '<a href="#" data-act="show-status">Show Status</a>' +
      '<div class="nav-divider"></div>' +
      '<a href="#" data-act="cycle-dark-mode" title="Auto (follow OS) / Dark / Light">' +
        '<span>Dark Mode</span>' +
        '<span class="bq-menu-state" data-role="bq-dark-state">Auto</span>' +
      '</a>' +
      '<a href="#" data-act="hivis">' +
        '<span>High Visibility</span>' +
        '<span class="bq-menu-state is-off" data-role="bq-hivis-state">Off</span>' +
      '</a>' +
      '<div class="nav-divider"></div>' +
      '<a href="#" data-act="getting-started">Getting Started</a>' +
      '<a href="#" data-act="about">About</a>' +
      '<div class="nav-divider"></div>' +
      '<a href="#" class="hr-menu-danger" data-act="clear-local">Clear All Local Data</a>';
  }

  function menuOpen(on) {
    var m = $('bq-menu'), b = $('bq-menu-btn');
    if (!m) return;
    m.classList.toggle('open', on);
    if (b) b.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  function menuToggle() { menuOpen(!$('bq-menu').classList.contains('open')); }

  // ── modal ────────────────────────────────────────────────────────────
  function showModal(html) {
    var m = $('bq-modal'), body = $('bq-modal-body');
    if (!m || !body) return;
    body.innerHTML = html;
    m.hidden = false;
  }
  function closeModal() {
    var m = $('bq-modal');
    if (m) m.hidden = true;
  }

  function gettingStartedHtml() {
    return [
      '<h2>Getting Started</h2>',
      '<p>Bashquest is a dungeon you explore with a real command line. ',
      'Directories are rooms, <code>scroll.txt</code> files are lore, and the ',
      'glowing items are little programs you run.</p>',
      '<h3>Your first spells</h3>',
      '<ul>',
        '<li><code>ls</code> &mdash; light a torch and see what is in the room.</li>',
        '<li><code>cd &lt;room&gt;</code> &mdash; walk into a room. <code>cd ..</code> goes back.</li>',
        '<li><code>cat scroll.txt</code> &mdash; read the scroll on the floor.</li>',
      '</ul>',
      '<p>Type <code>cat scroll.txt</code> and press Enter to begin. The ',
      '<b>Map</b>, <b>Satchel</b>, and <b>Vitality</b> panels on the right track ',
      'where you have been, what you carry, and how you are holding up.</p>',
      '<p class="bq-modal-tip">Tip: press <b>Tab</b> to autocomplete names and ',
      'the <b>Up/Down</b> arrows to recall earlier commands.</p>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Begin</button></div>'
    ].join('');
  }

  function aboutHtml() {
    return [
      '<h2>About Bashquest</h2>',
      '<p>Bashquest &mdash; <i>Plundering the CLI</i> &mdash; is an original ',
      'fantasy questing game from the J. Warren McClure School of Emerging ',
      'Communication Technologies (ECT) at Ohio University.</p>',
      '<p>It teaches POSIX shell skills the way a dungeon crawl teaches ',
      'courage: by letting you wander, poke at things, and occasionally get ',
      'bitten. The dungeon runs entirely in your browser on a small bash ',
      'interpreter &mdash; every command you type is a real command you can ',
      'use on a real system.</p>',
      '<p>Inspired by the genre of filesystem dungeon-crawlers; all rooms, ',
      'scrolls, and creatures here are original ECT content.</p>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>'
    ].join('');
  }

  function dispatch(act) {
    switch (act) {
      case 'new-game':        menuOpen(false); if (NS.game) NS.game.newRandom({}); break;
      case 'original-quest':  menuOpen(false); if (NS.game) NS.game.startStarter(); break;
      case 'show-quest':      menuOpen(false); if (NS.game) NS.game.runCommand('quest'); break;
      case 'show-status':     menuOpen(false); if (NS.game) NS.game.runCommand('status'); break;
      case 'cycle-dark-mode': NS.theme.cycleTheme(); break;
      case 'hivis':           NS.theme.toggleHiVis(); break;
      case 'getting-started': menuOpen(false); showModal(gettingStartedHtml()); break;
      case 'about':           menuOpen(false); showModal(aboutHtml()); break;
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

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { menuOpen(false); closeModal(); }
    });
  }

  NS.menu = { init: init, showModal: showModal, closeModal: closeModal };
})(window.bashquest = window.bashquest || {});
