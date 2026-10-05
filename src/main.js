/*
 * Bashquest boot. Order:
 *   1. menu/theme + terminal + HUD chrome (so loading/errors are themed)
 *   2. start a fresh RANDOM dungeon immediately (generated in JS, no network)
 *   3. fetch dungeon/manifest.json + room files in the background and cache
 *      them so the "Play Original Quest" menu entry can swap dungeons
 *
 * A reload always starts a fresh dungeon (which satisfies the ECT "Firefox
 * reload resets" rule). R147: when an unfinished run was autosaved (see
 * game.js "resume where you left off"), the player is OFFERED it over that
 * fresh dungeon as Resume or Start fresh, and it is never restored silently.
 */
(function (NS) {
  'use strict';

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
      // R48: scroll/lore text marks typeable commands with backticks -> highlight
      // them. Executable scripts are left alone (their backticks are command sub).
      if (!f.exec) content = NS.util.colorizeCmds(content);
      entries.push({ path: f.path, type: 'file', exec: !!f.exec, content: content });
    }));
    return entries;
  }

  function start() {
    NS.menu.init();        // also runs theme.init()
    NS.terminal.init();
    NS.hud.init();

    // R54: ?dev=1 turns on the bq-cheat dev console (for the author to test). Set it
    // BEFORE the boot dungeon so it is on for the FIRST delve too, and so afterLoad's
    // dev reminder fires uniformly here AND on every later New Quest (session.dev
    // persists across reset, so the console stays on - see game.afterLoad).
    if (/[?&]dev=1\b/.test(location.search || '')) NS.state.session.dev = true;

    // Default adventure: a fresh random dungeon - playable with no network.
    // Spell Mastery defaults ON (the header badge can toggle it live); Game Mode
    // defaults to Apprentice so a first delve teaches with basic commands.
    NS.game.newRandom({ mastery: true, gameMode: 'apprentice', respawn: true, tricks: true, blackMarket: true, monsterAbilities: true });   // R89/R146: SM + Roaming + Trick Monsters + Black Market + Monster Abilities all ON by default (user 2026-06-15)

    // R15: a shared `?save=` link restores that exact run over the fresh boot.
    var sm = (location.search || '').match(/[?&]save=([^&#]+)/);
    if (sm && NS.game.loadState) {
      NS.game.loadState(decodeURIComponent(sm[1])).then(function (res) {
        if (!res || !res.ok) NS.terminal.sys('\n(That shared save link could not be loaded - starting a fresh dungeon instead.)');
      });
    } else {
      // R147: offer the newest unfinished autosaved run (a link's ?save= wins over it).
      if (NS.game.findResume) NS.game.findResume().then(function (c) { if (c && NS.menu.offerResume) NS.menu.offerResume(c); });
      // R67: a one-time, non-blocking nudge toward the guided tutorial.
      var seen = false; try { seen = !!localStorage.getItem('bashquest.tutorialSeen'); } catch (e) {}
      if (!seen) NS.terminal.sys('New to the command line? Open the menu (top right) and pick  \x1b[1;33mTutorial\x1b[0m  for a one-minute guided start.');
    }

    // Cache the hand-authored original quest for the menu entry.
    loadDungeon().then(function (entries) {
      NS.game.setStarter(entries);
      NS.ready = true;               // verification harness waits on this
    }).catch(function (e) {
      NS.bootError = (e && e.message) ? e.message : String(e);
      NS.ready = true;               // the random dungeon is unaffected
      if (window.console) console.error(e);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window.bashquest = window.bashquest || {});
