/*
 * Bashquest game glue - the bits that are about the GAME rather than the
 * shell: room discovery for the minimap, the status/quest readouts, the
 * opening banner, and the $SHELL game-over reset (re-seed the dungeon, wipe
 * HP/inventory, drop the player back at the entrance).
 */
(function (NS) {
  'use strict';

  var discovered = {};

  function visit(path) { discovered[path] = true; }
  function discoveredList() {
    var out = [];
    for (var k in discovered) if (discovered[k]) out.push(k);
    if (!out.length) out.push(NS.state.session.cwd);
    return out;
  }

  function banner(clearScreen) {
    if (clearScreen && NS.terminal) NS.terminal.clear();
    NS.terminal.banner(
      '\n' +
      '   ____            _                            _\n' +
      '  | __ )  __ _ ___| |__   __ _ _   _  ___  ___ | |_\n' +
      "  |  _ \\ / _` / __| '_ \\ / _` | | | |/ _ \\/ __|| __|\n" +
      '  | |_) | (_| \\__ \\ | | | (_| | |_| |  __/\\__ \\| |_\n' +
      '  |____/ \\__,_|___/_| |_|\\__, |\\__,_|\\___||___/ \\__|\n' +
      '                            |_|   Plundering the CLI\n\n');
    NS.terminal.sys('You stand at the mouth of the catacombs. It is pitch black.');
    NS.terminal.sys("Type  cat scroll.txt  and press Enter to begin. (Type  help  any time.)\n");
  }

  function reset(message, clearScreen) {
    NS.state.reset();
    NS.vfs.reseed();
    NS.state.session.funcs = {};
    discovered = {};
    visit(NS.state.ENTRANCE);
    if (NS.hud && NS.hud.resetScale) NS.hud.resetScale();
    if (message) { NS.terminal.sys('\n' + message); }
    banner(!!clearScreen);
    NS.terminal.refreshPrompt();
    if (NS.hud) NS.hud.render();
    NS.terminal.focus();
  }

  // ── status / quest builtins ──────────────────────────────────────────
  function printStatus(ctx) {
    var hp = NS.state.hp();
    var inv = NS.state.inventory();
    ctx.io.write('\x1b[1m-- Adventurer --\x1b[0m\n');
    ctx.io.write('  Name:      ' + (ctx.env.USER || 'adventurer') + '\n');
    ctx.io.write('  Vitality:  ' + (hp == null ? 'unharmed (no HP set yet)' : hp + ' HP') + '\n');
    ctx.io.write('  Location:  ' + NS.state.session.cwd + '\n');
    ctx.io.write('  Satchel:   ' + (inv.length ? inv.join(', ') : '(empty)') + '\n');
    return 0;
  }

  function printQuest(ctx) {
    var has = NS.state.hasItem;
    var line;
    if (!has('amulet') && !has('coins') && !has('sword')) {
      line = 'Light the dark with  ls , read the  scroll.txt  ( cat scroll.txt ), and find your way into the cellar.';
    } else if (!has('sword')) {
      line = 'You have begun to plunder. Seek the armoury and arm yourself before you go deeper.';
    } else if (NS.state.hp() == null) {
      line = 'You are armed. Find a potion to steel your vitality before facing what guards the chamber.';
    } else {
      line = 'Descend through the catacombs, best the guardians, and uncover the way out.';
    }
    ctx.io.write('\x1b[1m-- Quest --\x1b[0m\n  ' + line + '\n');
    return 0;
  }

  function runCommand(line) { if (NS.terminal && NS.terminal.submit) NS.terminal.submit(line); }

  NS.game = {
    visit: visit, discoveredList: discoveredList,
    reset: reset, banner: banner,
    printStatus: printStatus, printQuest: printQuest,
    runCommand: runCommand
  };
})(window.bashquest = window.bashquest || {});
