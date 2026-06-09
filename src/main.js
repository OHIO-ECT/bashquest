/*
 * Bashquest boot. Order:
 *   1. menu/theme + terminal + HUD chrome (so loading/errors are themed)
 *   2. fetch dungeon/manifest.json, then each room file
 *   3. seed the VFS, drop the player at /entrance, show the banner
 *
 * Game state is in-memory only; a reload always starts a fresh dungeon
 * (which satisfies the ECT "Firefox reload resets" rule for free). Only
 * theme/hi-vis prefs persist (handled in theme.js).
 */
(function (NS) {
  'use strict';

  function bootError(msg) {
    var out = document.getElementById('bq-output');
    if (out) out.insertAdjacentHTML('beforeend',
      '<div class="bq-boot-error"><h2>The dungeon failed to load</h2><p>' +
      NS.util.escapeHtml(msg) + '</p><p>Bashquest needs <code>dungeon/manifest.json</code> and its room files. ' +
      'Reload once the connection is back.</p></div>');
  }

  async function loadDungeon() {
    var res = await fetch('dungeon/manifest.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('manifest.json: HTTP ' + res.status);
    var man = await res.json();
    var entries = [];
    await Promise.all((man.files || []).map(async function (f) {
      if (f.type === 'dir') { entries.push({ path: f.path, type: 'dir' }); return; }
      if (f.type === 'link') { entries.push({ path: f.path, type: 'link', target: f.target }); return; }
      var r = await fetch('dungeon' + f.path, { cache: 'no-store' });
      var content = r.ok ? await r.text() : '';
      entries.push({ path: f.path, type: 'file', exec: !!f.exec, content: content });
    }));
    return entries;
  }

  function start() {
    NS.menu.init();        // also runs theme.init()
    NS.terminal.init();
    NS.hud.init();
    NS.terminal.sys('Lighting torches and unrolling the map');

    loadDungeon().then(function (entries) {
      NS.vfs.seed(entries);
      NS.state.setCwd(NS.state.ENTRANCE);
      NS.game.visit(NS.state.ENTRANCE);
      NS.game.banner(true);          // clears the loading line
      NS.terminal.refreshPrompt();
      NS.hud.render();
      NS.terminal.focus();
      NS.ready = true;               // verification harness waits on this
    }).catch(function (e) {
      NS.bootError = (e && e.message) ? e.message : String(e);
      bootError(NS.bootError);
      if (window.console) console.error(e);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window.bashquest = window.bashquest || {});
