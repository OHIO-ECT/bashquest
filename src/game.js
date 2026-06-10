/*
 * Bashquest game glue - the bits about the GAME rather than the shell: room
 * discovery for the minimap, the status/quest readouts, the banner, the
 * $SHELL game-over reset, and which dungeon is loaded (the hand-authored
 * starter vs. a procedurally-generated random one, R18).
 *
 * The VFS keeps ONE pristine snapshot (whatever was last seeded), so dying
 * ($SHELL) or "Restart" re-seeds the CURRENT dungeon. A random dungeon is the
 * default adventure (seeded at boot; "New Game" rolls a fresh one); "Play
 * Original Quest" reloads the hand-authored starter.
 */
(function (NS) {
  'use strict';

  var discovered = {};
  var current = { random: false, seed: 0, meta: null };
  var starterEntries = null;

  function visit(path) { discovered[path] = true; }
  function discoveredList() {
    var out = [];
    for (var k in discovered) if (discovered[k]) out.push(k);
    if (!out.length) out.push(NS.state.session.cwd);
    return out;
  }

  function setStarter(entries) { starterEntries = entries; }

  function resetSession() {
    NS.state.reset();
    NS.state.session.funcs = {};
    discovered = {};
    visit(NS.state.ENTRANCE);
    if (NS.hud && NS.hud.resetScale) NS.hud.resetScale();
  }

  // ── banners ───────────────────────────────────────────────────────────
  // The ASCII load screen shows on EVERY dungeon (starter and random).
  var ASCII_BANNER =
    '\n' +
    '   ____            _                            _\n' +
    '  | __ )  __ _ ___| |__   __ _ _   _  ___  ___ | |_\n' +
    "  |  _ \\ / _` / __| '_ \\ / _` | | | |/ _ \\/ __|| __|\n" +
    '  | |_) | (_| \\__ \\ | | | (_| | |_| |  __/\\__ \\| |_\n' +
    '  |____/ \\__,_|___/_| |_|\\__, |\\__,_|\\___||___/ \\__|\n' +
    '                            |_|   Plundering the CLI\n\n';
  function bannerStarter(clearScreen) {
    if (clearScreen && NS.terminal) NS.terminal.clear();
    NS.terminal.banner(ASCII_BANNER);
    NS.terminal.sys('You stand at the mouth of the catacombs. It is pitch black.');
    NS.terminal.sys("Type  cat scroll.txt  and press Enter to begin. (Type  help  any time.)\n");
  }
  function bannerRandom(meta, clearScreen) {
    if (clearScreen && NS.terminal) NS.terminal.clear();
    NS.terminal.banner(ASCII_BANNER);
    NS.terminal.sys('Procedurally generated - ' + meta.depth + ' levels deep.   Seed: ' + meta.seed + '\n');
    NS.terminal.sys('You stand at the entrance. It is pitch black.');
    NS.terminal.sys('Read the entrance with  cat scroll.txt , then  ls  to look around. (Type  help  any time.)\n');
  }
  function showBanner(clearScreen) {
    if (current.random && current.meta) bannerRandom(current.meta, clearScreen);
    else bannerStarter(clearScreen);
  }

  function afterLoad(message, clearScreen) {
    resetSession();
    if (message) NS.terminal.sys('\n' + message);
    showBanner(clearScreen);
    NS.terminal.refreshPrompt();
    if (NS.hud) NS.hud.render();
    NS.terminal.focus();
  }

  // ── dungeon switching ──────────────────────────────────────────────────
  // $SHELL death / Restart: re-seed the CURRENT dungeon (random or starter).
  function reset(message, clearScreen) {
    NS.vfs.reseed();
    afterLoad(message, !!clearScreen);
  }
  // Play Original Quest: the hand-authored starter dungeon (fetched in the
  // background at boot; the random dungeon is the default adventure).
  function startStarter() {
    if (!starterEntries) {
      NS.terminal.sys('The original quest is still loading' +
        (NS.bootError ? ' (it failed to fetch: ' + NS.bootError + ')' : '') +
        ' - try again in a moment.');
      return;
    }
    current = { random: false, seed: 0, meta: null };
    NS.vfs.seed(starterEntries);
    afterLoad(null, true);
  }
  // New Game / New Random Dungeon (R18).
  function newRandom(opts) {
    opts = opts || {};
    var seed = (opts.seed != null) ? (opts.seed >>> 0) : (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    var gen = NS.generator.generate(seed, opts);
    NS.vfs.seed(gen.entries);
    current = { random: true, seed: gen.meta.seed, meta: gen.meta };
    afterLoad(null, true);
  }

  // ── status / quest builtins ──────────────────────────────────────────
  function printStatus(ctx) {
    var hp = NS.state.hp(), inv = NS.state.inventory();
    ctx.io.write('\x1b[1m-- Adventurer --\x1b[0m\n');
    ctx.io.write('  Name:      ' + (ctx.env.USER || 'adventurer') + '\n');
    ctx.io.write('  Vitality:  ' + (hp == null ? 'unharmed (no HP set yet)' : hp + ' HP') + '\n');
    ctx.io.write('  Location:  ' + NS.state.session.cwd + '\n');
    ctx.io.write('  Satchel:   ' + (inv.length ? inv.join(', ') : '(empty)') + '\n');
    if (current.random) ctx.io.write('  Dungeon:   random, seed ' + current.seed + '\n');
    return 0;
  }
  function printQuest(ctx) {
    var line;
    if (current.random) {
      line = NS.state.hasItem('amulet')
        ? 'You hold the Amulet of Bash! Climb back to the entrance and run  ./stairs  to escape.'
        : 'Descend through the dungeon, survive what guards it, and seize the Amulet of Bash far below.';
    } else {
      var has = NS.state.hasItem;
      if (!has('amulet') && !has('coins') && !has('sword')) line = 'Light the dark with  ls , read the  scroll.txt  ( cat scroll.txt ), and find your way into the cellar.';
      else if (!has('sword')) line = 'You have begun to plunder. Seek the armoury and arm yourself before you go deeper.';
      else if (!has('coins')) line = 'Armed at last. Mend yourself with the armoury  ./potion , then face the  statue  in the chamber.';
      else line = 'Descend through the catacombs, best the guardians, and uncover the way out.';
    }
    ctx.io.write('\x1b[1m-- Quest --\x1b[0m\n  ' + line + '\n');
    return 0;
  }

  function runCommand(line) { if (NS.terminal && NS.terminal.submit) NS.terminal.submit(line); }

  NS.game = {
    visit: visit, discoveredList: discoveredList,
    setStarter: setStarter, startStarter: startStarter, newRandom: newRandom,
    reset: reset, banner: bannerStarter,
    printStatus: printStatus, printQuest: printQuest, runCommand: runCommand,
    isRandom: function () { return current.random; }, seed: function () { return current.seed; }
  };
})(window.bashquest = window.bashquest || {});
