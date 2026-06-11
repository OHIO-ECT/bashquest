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
  var current = { random: false, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false };
  var starterEntries = null;

  // A typeable command/option in instructional prose is highlighted bright
  // yellow, so a player can tell what to TYPE apart from what to READ. (First
  // pass: banners + help + quest/status; a full content sweep is a TODO item.)
  function cmd(s) { return '\x1b[1;33m' + s + '\x1b[0m'; }

  // R30: spells the adventurer starts every delve knowing; the rest are
  // learned along the way (a tome, a spellstone, a teacher).
  var BASIC_SPELLS = ['ls', 'cd', 'cat', 'pwd', 'echo', 'help', 'clear', 'whoami', 'man', 'quest', 'status', 'bestiary', 'spells', 'grimoire', 'drink'];

  function visit(path) { discovered[path] = true; }
  function discoveredList() {
    var out = [];
    for (var k in discovered) if (discovered[k]) out.push(k);
    if (!out.length) out.push(NS.state.session.cwd);
    return out;
  }

  function setStarter(entries) { starterEntries = entries; }
  function cloneMap(m) { var o = {}; for (var k in m) o[k] = m[k]; return o; }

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
    NS.terminal.sys('Type  ' + cmd('cat scroll.txt') + '  and press Enter to begin. (Type  ' + cmd('help') + '  any time.)\n');
  }
  function bannerRandom(meta, clearScreen) {
    if (clearScreen && NS.terminal) NS.terminal.clear();
    NS.terminal.banner(ASCII_BANNER);
    NS.terminal.sys('Procedurally generated - ' + meta.depth + (meta.depth === 1 ? ' floor' : ' floors') + ' deep.   Difficulty: ' + (current.diffName || 'Normal'));
    if (current.code) NS.terminal.sys('Adventure code:  ' + current.code + '   (share it to replay this exact dungeon)');
    NS.terminal.sys('');
    NS.terminal.sys('You stand at the entrance. It is pitch black.');
    NS.terminal.sys('Read the entrance with  ' + cmd('cat scroll.txt') + ' , then  ' + cmd('ls') + '  to look around. (Type  ' + cmd('help') + '  any time.)\n');
  }
  function showBanner(clearScreen) {
    if (current.random && current.meta) bannerRandom(current.meta, clearScreen);
    else bannerStarter(clearScreen);
  }

  // header Adventure Code widget: shows the current code (random dungeons only)
  function updateCodeBox() {
    var box = document.getElementById('bq-code-box');
    var field = document.getElementById('bq-code-field');
    if (!box || !field) return;
    var show = !!(current.random && current.code);
    field.value = show ? current.code : '';
    box.hidden = !show;
  }

  function afterLoad(message, clearScreen) {
    resetSession();
    // difficulty-scaled starting HP (survives the $SHELL death reset)
    if (current.random && current.hp) { NS.state.session.env.HP = String(current.hp); NS.state.session.env.MAXHP = String(current.hp); }
    // R24: restore the dungeon's credential store (so a death-reset doesn't
    // strand the player behind a gate -- re-fighting the guardian works again).
    NS.state.session.users = current.users ? cloneMap(current.users) : {};
    // R30: seed the starting spellbook fresh each delve.
    var sp = {}; BASIC_SPELLS.forEach(function (s) { sp[s] = true; }); NS.state.session.spells = sp;
    // R31: the adventurer's primary group, fresh each delve (trials add more).
    NS.state.session.groups = { adventurer: true };
    // R42/R43: Spell-Mastery mode is a per-dungeon opt-in. When on, the
    // adventurer starts knowing the FREE tier only (bare commands + `;`) and
    // buys metamagic feats / command heightenings at shops. $MASTERY lets the
    // shop script reveal that section.
    NS.state.session.gated = !!current.mastery;
    NS.state.session.feats = {};
    NS.state.session.heightenings = {};
    NS.state.session.sudoer = false;
    NS.state.session.env.MASTERY = current.mastery ? '1' : '';
    updateCodeBox();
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
      NS.terminal.sys('The Bashcrawl quest is still loading' +
        (NS.bootError ? ' (it failed to fetch: ' + NS.bootError + ')' : '') +
        ' - try again in a moment.');
      return;
    }
    current = { random: false, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false };
    NS.vfs.seed(starterEntries);
    afterLoad(null, true);
  }
  // New Game / random dungeon (R18). opts: {seed, preset, depth, dmgScale,
  // hp, encScale, lootScale} - a difficulty preset (R20) fills any field not
  // given explicitly; the resolved settings are encoded as an adventure code
  // (R19) so the exact dungeon can be shared and replayed.
  function newRandom(opts) {
    opts = opts || {};
    var lv = NS.share.level(opts.preset || 'normal');   // null => custom sandbox
    var seed = (opts.seed != null) ? (opts.seed >>> 0) : (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    var cfg = {
      seed: seed,
      preset: lv ? lv.key : 'custom',
      depth: opts.depth || (lv ? lv.depth : 7),
      dmgScale: opts.dmgScale || (lv ? lv.dmgScale : 1),
      hp: opts.hp || (lv ? lv.hp : 10),
      encScale: opts.encScale || (lv ? lv.encScale : 1),
      lootScale: opts.lootScale || (lv ? lv.lootScale : 1),
      branch: (opts.branch != null) ? opts.branch : (lv ? lv.branch : 0.3),   // R25 maze complexity
      mastery: !!opts.mastery       // R42/R43: gate command power at shops this delve
    };
    var gen = NS.generator.generate(seed, cfg);
    NS.vfs.seed(gen.entries);
    current = {
      random: true, seed: gen.meta.seed, meta: gen.meta,
      code: NS.share.encode(cfg), diffName: lv ? lv.name : 'Custom', hp: cfg.hp,
      users: gen.meta.users || null,  // R24: credential store for this dungeon's gates
      mastery: !!opts.mastery         // R42/R43: Spell-Mastery mode for this delve
    };
    afterLoad(null, true);
  }

  // ── status / quest builtins ──────────────────────────────────────────
  function printStatus(ctx) {
    var hp = NS.state.hp(), inv = NS.state.inventory(), e = ctx.env;
    var atk = (parseInt(e.ATK, 10) || 0) + (parseInt(e.WHIT, 10) || 0);   // R37+R39: level bonus + weapon magic
    var tc = NS.util.titleCase;
    var wpn = e.WEAPON ? '  (' + tc(e.WEAPON) + ' ' + (e.WDICE || 1) + 'd' + (e.WSIDES || 3) +
      ((parseInt(e.WBONUS, 10) || 0) ? '+' + e.WBONUS : '') + ')' : '  (unarmed, 1d3)';
    var arm = e.ARMOR ? '  (' + tc(e.ARMOR) + (e.SHIELD ? ' + ' + tc(e.SHIELD) : '') + ')' : (e.SHIELD ? '  (' + tc(e.SHIELD) + ')' : '');
    ctx.io.write('\x1b[1m-- Adventurer --\x1b[0m\n');
    ctx.io.write('  Name:      ' + (e.USER || 'adventurer') + '\n');
    ctx.io.write('  Level:     ' + (parseInt(e.LVL, 10) || 1) + '   (' + (parseInt(e.XP, 10) || 0) + ' XP)\n');   // R39
    ctx.io.write('  HP:        ' + (hp == null ? 'unharmed (no HP set yet)' : hp + ' / ' + (parseInt(e.MAXHP, 10) || hp)) + '\n');
    ctx.io.write('  Attack:    +' + atk + ' to hit' + wpn + '\n');   // R36/R37/R39
    ctx.io.write('  AC:        ' + (parseInt(e.AC, 10) || 10) + arm + '\n');             // R36/R38
    ctx.io.write('  Location:  ' + NS.state.session.cwd + '\n');
    ctx.io.write('  Gold:      ' + (parseInt(ctx.env.GOLD, 10) || 0) + ' gp\n');   // R34
    ctx.io.write('  Backpack:  ' + (inv.length ? inv.join(', ') : '(empty)') + '\n');
    if (current.random) ctx.io.write('  Dungeon:   random, ' + (current.diffName || 'Normal') + ', code ' + current.code + '\n');
    return 0;
  }
  function printQuest(ctx) {
    var line;
    if (current.random) {
      line = NS.state.hasItem('amulet')
        ? 'You hold the Amulet of Bash! Climb back to the entrance and run  ' + cmd('./stairs') + '  to escape.'
        : 'Descend through the dungeon, survive what guards it, and seize the Amulet of Bash far below.';
    } else {
      var has = NS.state.hasItem;
      if (!has('amulet') && !has('coins') && !has('sword')) line = 'Light the dark with  ' + cmd('ls') + ' , read the  scroll.txt  ( ' + cmd('cat scroll.txt') + ' ), and find your way into the cellar.';
      else if (!has('sword')) line = 'You have begun to plunder. Seek the armoury and arm yourself before you go deeper.';
      else if (!has('coins')) line = 'Armed at last. Mend yourself with the armoury  ' + cmd('./potion') + ' , then face the  statue  in the chamber.';
      else line = 'Descend through the catacombs, best the guardians, and uncover the way out.';
    }
    ctx.io.write('\x1b[1m-- Quest --\x1b[0m\n  ' + line + '\n');
    return 0;
  }
  // R32: the bestiary as terminal text (the menu opens the same data as a window)
  function bestiaryList() {
    var b = NS.state.session.bestiary || {};
    return Object.keys(b).map(function (k) { return b[k]; })
      .sort(function (a, c) { return a.name < c.name ? -1 : a.name > c.name ? 1 : 0; });
  }
  function printBestiary(ctx) {
    var foes = bestiaryList();
    ctx.io.write('\x1b[1m-- Bestiary  (foes met this delve) --\x1b[0m\n');
    if (!foes.length) { ctx.io.write('  You have faced nothing yet. Come back once you have crossed blades.\n'); return 0; }
    foes.forEach(function (e) {
      ctx.io.write('  \x1b[1m' + e.name + '\x1b[0m \x1b[2m(' + e.type + ')\x1b[0m  -  damage 1-' + e.dmg +
        ',  fought ' + e.count + (e.count === 1 ? ' time' : ' times') + '\n');
    });
    ctx.io.write('You have catalogued ' + foes.length + ' creature' + (foes.length === 1 ? '' : 's') + '.\n');
    return 0;
  }

  // R14: the end-screen stat summary (read by the win window).
  function winSummary() {
    var e = NS.state.session.env;
    var foes = bestiaryList();
    return {
      level: parseInt(e.LVL, 10) || 1,
      xp: parseInt(e.XP, 10) || 0,
      gold: parseInt(e.GOLD, 10) || 0,
      ac: parseInt(e.AC, 10) || 10,
      items: NS.state.inventory().length,
      foes: foes.length,                                         // distinct creatures met
      fights: foes.reduce(function (a, f) { return a + (f.count || 0); }, 0),
      floors: (current.meta && current.meta.floors) || current.depth || 0,
      diff: current.diffName || 'Normal',
      code: current.code || ''
    };
  }

  function runCommand(line) { if (NS.terminal && NS.terminal.submit) NS.terminal.submit(line); }

  NS.game = {
    visit: visit, discoveredList: discoveredList,
    setStarter: setStarter, startStarter: startStarter, newRandom: newRandom,
    reset: reset, banner: bannerStarter,
    printStatus: printStatus, printQuest: printQuest, printBestiary: printBestiary, bestiaryList: bestiaryList,
    winSummary: winSummary, runCommand: runCommand,
    isRandom: function () { return current.random; }, seed: function () { return current.seed; },
    code: function () { return current.code; },
    gate: function () { return current.meta && current.meta.gate; }   // R24/R27: a warden gate, for tests/UX
  };
})(window.bashquest = window.bashquest || {});
