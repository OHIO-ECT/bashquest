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
  var BASIC_SPELLS = ['ls', 'cd', 'cat', 'pwd', 'echo', 'help', 'clear', 'whoami', 'man', 'quest', 'status', 'bestiary', 'spells', 'grimoire', 'drink', 'hint'];

  function visit(path) { discovered[path] = true; }
  function discoveredList() {
    var out = [];
    for (var k in discovered) if (discovered[k]) out.push(k);
    if (!out.length) out.push(NS.state.session.cwd);
    return out;
  }

  function setStarter(entries) { starterEntries = entries; }
  function cloneMap(m) { var o = {}; for (var k in m) o[k] = m[k]; return o; }

  // ── R62: per-run stats + achievements (+ R70 sound triggers) ─────────────
  // runStats lives at module scope so it SURVIVES the $SHELL death-reset (deaths
  // accumulate); statsBegin() starts a fresh run only when a NEW dungeon loads.
  var runStats = null, nowMs = (typeof Date !== 'undefined') ? function () { return Date.now(); } : function () { return 0; };
  function statsBegin(opts) {
    opts = opts || {};
    runStats = { start: nowMs(), foes: 0, deaths: 0, tookDamage: false, loadedSave: !!opts.loaded };
  }
  function statFoe() { if (runStats) runStats.foes++; }
  function statDeath() { if (runStats) runStats.deaths++; }
  function elapsedStr() {
    if (!runStats || !runStats.start) return '0:00';
    var s = Math.max(0, Math.round((nowMs() - runStats.start) / 1000)), m = Math.floor(s / 60);
    return m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
  }
  function maxFloorReached() {
    var m = current.meta;
    if (!m || !m.floorOf) return (m && m.floors) || current.depth || 0;
    var mx = 1; for (var p in discovered) { var f = m.floorOf[p]; if (f && f > mx) mx = f; }
    return mx;   // the entrance itself is floor 1, so never report 0
  }
  // Badges earned by HOW you won. Examples per the backlog: First Blood,
  // Pacifist, Untouched (no-hit), Save-scummer, plus Deathless/Phoenix/Slayer.
  function badges(ending) {
    var st = runStats || {}, b = [];
    if (st.foes >= 1) b.push('First Blood');
    if (st.foes >= 15) b.push('Slayer');
    if (ending === 'secret' && st.foes === 0) b.push('Pacifist');
    if (!st.tookDamage) b.push('Untouched');
    b.push((st.deaths || 0) === 0 ? 'Deathless' : 'Phoenix');
    if (st.loadedSave) b.push('Save-scummer');
    return b;
  }
  // A one-line run report for the death-reset banner (red).
  function deathReport() {
    var st = runStats || {};
    return '\x1b[1;31mYou have fallen.\x1b[0m  \x1b[2mSurvived ' + elapsedStr() + ', reached floor ' +
      maxFloorReached() + ', ' + (st.foes || 0) + ' foe' + ((st.foes || 0) === 1 ? '' : 's') +
      ' defeated.  (death #' + (st.deaths || 0) + ')\x1b[0m';
  }

  // ── R62 + R70: a single state listener: damage tracking + sound triggers ──
  var sfxArmed = false, prevHp = null, prevGold = null, prevItems = null, prevLvl = null;
  function sfx(k) { if (NS.theme && NS.theme.playSound) NS.theme.playSound(k); }
  function armStats() {
    var e = NS.state.session.env;
    prevHp = parseInt(e.HP, 10); prevGold = parseInt(e.GOLD, 10) || 0;
    prevItems = (e.I || '').split(',').filter(Boolean).length; prevLvl = parseInt(e.LVL, 10) || 1;
    sfxArmed = true;
  }
  function statsListener() {
    if (!sfxArmed) return;
    var e = NS.state.session.env;
    var hp = parseInt(e.HP, 10), gold = parseInt(e.GOLD, 10) || 0;
    var items = (e.I || '').split(',').filter(Boolean).length, lvl = parseInt(e.LVL, 10) || 1;
    if (prevLvl != null && lvl > prevLvl) sfx('level');
    if (prevHp != null && !isNaN(hp)) {
      if (hp < prevHp) { if (runStats) runStats.tookDamage = true; sfx('hit'); }
      else if (hp > prevHp && lvl === prevLvl) sfx('heal');     // level-ups handled above
    }
    if (prevGold != null && gold > prevGold) sfx('loot');
    else if (prevItems != null && items > prevItems) sfx('loot');
    if (!isNaN(hp)) prevHp = hp;
    prevGold = gold; prevItems = items; prevLvl = lvl;
  }

  // ── R63: unlockables (persisted in localStorage) ─────────────────────────
  // Winning endings is recorded across sessions; the tally unlocks modest
  // starting perks applied at the start of each random/starter delve, so wins
  // carry lasting weight. (Class unlocks wait on R57; these are gear/vigor/title.)
  var TROPHY_KEY = 'bashquest.trophies';
  var ALL_ENDINGS = ['amulet', 'boss', 'secret', 'totality'];
  function trophies() {
    var def = { wins: {}, total: 0, badges: {} };
    try { var raw = localStorage.getItem(TROPHY_KEY); if (raw) { var o = JSON.parse(raw); o.wins = o.wins || {}; o.badges = o.badges || {}; o.total = o.total || 0; return o; } } catch (e) {}
    return def;
  }
  function saveTrophies(t) { try { localStorage.setItem(TROPHY_KEY, JSON.stringify(t)); } catch (e) {} }
  function clearTrophies() { try { localStorage.removeItem(TROPHY_KEY); } catch (e) {} }
  function endingsWonCount() { var t = trophies(), n = 0; ALL_ENDINGS.forEach(function (k) { if (t.wins[k]) n++; }); return n; }
  function recordVictory(ending, badgeList) {
    var t = trophies();
    t.wins[ending] = (t.wins[ending] || 0) + 1;
    t.total = (t.total || 0) + 1;
    (badgeList || []).forEach(function (b) { t.badges[b] = (t.badges[b] || 0) + 1; });
    saveTrophies(t);
    return t;
  }
  function unlockPerks() {
    var t = trophies(), e = endingsWonCount(), perks = [];
    if (t.total >= 1) perks.push("Returning Adventurer's Purse: +25 starting gold");
    if (e >= 1) perks.push("Veteran's Hoard: +" + (e * 15) + ' more starting gold (per ending mastered)');
    if (e >= 4) perks.push('Champion of the Catacombs: a title (all four endings won)');
    return perks;
  }
  // Perks are GOLD + a cosmetic title only - never HP - so the starting HP an
  // adventure code promises is exact. They are also SKIPPED on reproducible
  // starts (an entered code, the Daily Challenge) so those races stay fair.
  function applyUnlocks() {
    if (current.totality || current.fair) return;
    var t = trophies(), e = NS.state.session.env, won = endingsWonCount();
    var bonus = (t.total >= 1 ? 25 : 0) + won * 15;
    if (bonus) e.GOLD = String((parseInt(e.GOLD, 10) || 0) + bonus);
    if (won >= 4) e.TITLE = 'Champion'; else delete e.TITLE;
  }

  // ── R67: guided tutorial ─────────────────────────────────────────────────
  // A tiny scripted dungeon that teaches ls / cd / cat with CHECKS: the player
  // types the real command, it runs for real, and the tutorial advances when the
  // right one is used (terminal.submit calls game.tutorialStep after each line).
  // Skippable with `skip`; shown via the menu (and a one-time boot pointer).
  var TUT_STEPS = [
    { cmd: 'ls',  intro: 'Step 1 of 4.  Light your torch to see this room:   ' + cmd('ls') },
    { cmd: 'cat', intro: 'Step 2 of 4.  Read the scroll at your feet:   ' + cmd('cat scroll.txt') },
    { cmd: 'cd',  intro: 'Step 3 of 4.  Walk into the next room:   ' + cmd('cd chamber') },
    { cmd: 'cat', intro: 'Step 4 of 4.  Read what waits there:   ' + cmd('cat scroll.txt') }
  ];
  function tutorialEntries() {
    return [
      { path: '/entrance', type: 'dir' },
      { path: '/entrance/scroll.txt', type: 'file', exec: false, content:
        'TUTORIAL\n\n' +
        'Welcome, adventurer. The whole game is the Linux command line - you play\n' +
        'by typing real commands. Rooms are folders; scrolls are files.\n\n' +
        'Just follow the prompts below the map. Three commands get you everywhere:\n' +
        '  ' + cmd('ls') + '            light a torch - list what is in this room\n' +
        '  ' + cmd('cat scroll.txt') + '   read a scroll (a file)\n' +
        '  ' + cmd('cd chamber') + '     walk into a room ( ' + cmd('cd ..') + '  walks back out )\n\n' +
        '(Type  ' + cmd('skip') + '  at any time to leave the tutorial.)\n' },
      { path: '/entrance/chamber', type: 'dir' },
      { path: '/entrance/chamber/scroll.txt', type: 'file', exec: false, content:
        'Well done. You walked here yourself, by hand, with cd.\n\n' +
        'That is the whole trick: ' + cmd('ls') + ' to look, ' + cmd('cd') + ' to move, ' + cmd('cat') + ' to read.\n' +
        'Everything else in the catacombs builds on these three.\n\n' +
        'Tutorial complete! Open the menu and choose  ' + cmd('New Quest') + '  for a real delve.\n' }
    ];
  }
  function startTutorial() {
    current = { random: false, seed: 0, meta: null, code: null, diffName: 'Tutorial', hp: 0, users: null, mastery: false, tutorial: true };
    NS.vfs.seed(tutorialEntries());
    statsBegin();
    afterLoad(null, true);                       // fresh session + banner
    NS.state.session.tutorial = { step: 0 };     // set AFTER afterLoad (resetSession would clear it)
    try { localStorage.setItem('bashquest.tutorialSeen', '1'); } catch (e) {}
    NS.terminal.sys('\n\x1b[1mGuided Tutorial\x1b[0m  -  follow the steps; type  ' + cmd('skip') + '  to leave.');
    NS.terminal.sys(TUT_STEPS[0].intro);
  }
  function tutorialActive() { return !!NS.state.session.tutorial; }
  function tutorialStep(line) {
    var T = NS.state.session.tutorial; if (!T) return;
    if (/^\s*skip\s*$/i.test(line)) { tutEnd(true); return; }
    var first = ((line || '').trim().split(/\s+/)[0] || '').replace(/^\.\//, '');
    var want = TUT_STEPS[T.step]; if (!want) return;
    if (first !== want.cmd) return;              // wrong command: just wait (non-blocking)
    T.step++;
    if (T.step >= TUT_STEPS.length) { tutEnd(false); return; }
    NS.terminal.sys('\x1b[1;32mGood.\x1b[0m  ' + TUT_STEPS[T.step].intro);
  }
  function tutEnd(skipped) {
    NS.state.session.tutorial = null;
    if (skipped) NS.terminal.sys('\nTutorial left. Open the menu for  ' + cmd('New Quest') + '  when you are ready.');
    else NS.terminal.sys('\n\x1b[1;33mTutorial complete!\x1b[0m  You know ' + cmd('ls') + ' , ' + cmd('cd') + ' , and ' + cmd('cat') +
      ' - enough to explore anything. Open the menu and choose  ' + cmd('New Quest') + '  to begin.');
  }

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
  // R44: the reusable Totality Mode briefing - the GOAL, the 3-step path to root,
  // and the harsher-death + save/load warning. Shared by the entry banner and the
  // `quest` readout so the player can re-read the rules any time. `write` is a
  // line sink (terminal.sys for the banner, ctx.io.write for quest).
  function tmBriefing(write) {
    write('\x1b[1mGOAL:\x1b[0m  claim the Sword of Root in  /root  by slaying the Red Dragon Sudozar.');
    write('/root admits only root, so you must BECOME root:');
    write('  1.  Find a  sudo  charm in the system  (' + cmd('cat /etc/motd') + '  says where) and run it.');
    write('  2.  ' + cmd('sudo cat /etc/shadow') + '   reveals root\'s password.');
    write('  3.  ' + cmd('su root') + ' , then  ' + cmd('cd /root') + ' , then  ' + cmd('./sudozar') + ' .');
    write('');
    write('\x1b[1;31mDEATH IS HARSHER HERE:\x1b[0m  falling wipes your hard-won gear and restarts you fresh.');
    write('So before any fight you doubt, SAVE:  Menu > \x1b[1mSave/Load Quest\x1b[0m > \x1b[1mSave Quest\x1b[0m');
    write('downloads your whole run, and \x1b[1mLoad Quest\x1b[0m brings it back if it all goes wrong.');
    write('(A loaded save even becomes your new restart point.) Save scummers are a noble');
    write('and ancient people; nobody up here is judging.');
  }
  // The Totality Mode banner - shown on entering TM and on a TM death-reset. It
  // auto-prints the briefing, since the player is dropped at ~/entrance (where
  // ./stairs left them), not on the ~ scroll.
  function bannerTotality(meta, clearScreen) {
    if (clearScreen && NS.terminal) NS.terminal.clear();
    NS.terminal.banner(ASCII_BANNER);
    NS.terminal.sys('\x1b[1;33mTOTALITY MODE\x1b[0m   the walls of the world have fallen.');
    NS.terminal.sys('Your delve survives as  ~/entrance . The whole system is open:  ' + cmd('cd /') + '  to roam it,');
    NS.terminal.sys('and dig through  /opt  /usr  /var  /srv  for foes, hoards, a shop, and an armory.');
    NS.terminal.sys('');
    tmBriefing(function (l) { NS.terminal.sys(l); });
    NS.terminal.sys('');
    NS.terminal.sys('Recall all this any time with  ' + cmd('quest') + '  (or  ' + cmd('cat ~/scroll.txt') + ' ).');
    NS.terminal.sys('You stand at  ~/entrance .  Cast  ' + cmd('ls') + '  to look around. (Type  ' + cmd('help') + '  any time.)\n');
  }
  function showBanner(clearScreen) {
    if (current.totality) bannerTotality(current.meta, clearScreen);
    else if (current.random && current.meta) bannerRandom(current.meta, clearScreen);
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

  // Spell Mastery state UI: the read-only header badge ("SM": RED = on, WHITE =
  // off, with a tooltip) plus the On/Off pill on the Settings > Spell Mastery
  // row (the actual toggle lives there now). Both reflect current.mastery.
  function updateMasteryBadge() {
    var on = !!current.mastery;
    var badge = document.getElementById('bq-mastery-badge');
    if (badge) {
      badge.classList.toggle('is-off', !on);
      badge.title = 'Spell Mastery is: ' + (on ? 'on' : 'off');
    }
    var pill = document.querySelector('[data-role="bq-mastery-menu-state"]');
    if (pill) { pill.textContent = on ? 'On' : 'Off'; pill.classList.toggle('is-off', !on); }
  }
  // Live-toggle Spell Mastery for the running delve (the badge click). Gating is
  // checked live off session.gated, so this takes effect immediately; current
  // .mastery keeps it across a death-reset, and the next New Quest defaults to it.
  function setMastery(on) {
    current.mastery = !!on;
    NS.state.session.gated = !!on;
    NS.state.session.env.MASTERY = on ? '1' : '';
    updateMasteryBadge();
    NS.state.emit();
    if (NS.terminal) {
      if (NS.terminal.noteHistory) NS.terminal.noteHistory('Spell Mastery turned ' + (on ? 'ON' : 'OFF'));   // log the flip in history
      NS.terminal.sys(on
        ? '\n\x1b[1;33mSpell Mastery ON.\x1b[0m  You must EARN your power now - pipes, redirection, command\nswitches, and  find / tree  must be bought at a  ' + cmd('./shop') + '  (or found). Bare commands stay free.'
        : '\n\x1b[1;33mSpell Mastery OFF.\x1b[0m  Every command, switch, and operator is yours to wield freely again.');
      NS.terminal.refreshPrompt();   // show/hide the red (SM-Off) prompt flag at once
    }
  }
  function toggleMastery() { setMastery(!current.mastery); }

  function afterLoad(message, clearScreen) {
    sfxArmed = false;           // R70: no sound during the load's own env churn
    resetSession();
    // R44: in Totality Mode the safe home is the nested ~/entrance, not /entrance,
    // and the cd-seal stays lifted - so a TM death-reset restarts INSIDE the
    // wider world rather than stranding the player at a /entrance that is gone.
    if (current.totality && current.homeRoom) {
      NS.state.session.totality = true;
      NS.state.session.env.HOME = current.homeDir;
      discovered = {}; visit(current.homeRoom);
      NS.state.setCwd(current.homeRoom);
    }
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
    // R66: the hint budget scales with the dungeon's depth (deeper = more help).
    NS.state.session.hints = { used: 0, budget: hintBudgetFor(), seen: {} };
    NS.state.session.dangerFloor = 0;   // R55: re-arm under-prepared warnings
    applyUnlocks();                      // R63: apply persisted unlockable perks
    updateCodeBox();
    updateMasteryBadge();
    if (message) NS.terminal.sys('\n' + message);
    showBanner(clearScreen);
    NS.terminal.refreshPrompt();
    armStats();                          // R62/R70: baseline the stat/sound trackers
    if (NS.hud) NS.hud.render();
    NS.terminal.focus();
  }

  // ── dungeon switching ──────────────────────────────────────────────────
  // $SHELL death / Restart: re-seed the CURRENT dungeon (random or starter).
  function reset(message, clearScreen) {
    statDeath();                                                  // R62: count the death
    var msg = deathReport() + (message ? '\n' + message : '');    // run summary on the death banner
    NS.vfs.reseed();
    afterLoad(msg, !!clearScreen);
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
    statsBegin();                 // R62: a fresh run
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
      mastery: !!opts.mastery,        // R42/R43: Spell-Mastery mode for this delve
      fair: !!opts.fair               // R63: a reproducible start (code/daily) skips unlock perks
    };
    statsBegin();                     // R62: a fresh run
    afterLoad(null, true);
  }

  // ── R44: Totality Mode (new-game-plus) ───────────────────────────────────
  // Burst the dungeon open into a full (small) Ubuntu world that still CONTAINS
  // the delve as ~/entrance. This is new-game-plus: the player KEEPS their hard-
  // won env (gear, gold, XP, level) and is fully healed as they cross over. The
  // cd-seal lifts (session.totality), so `cd /` and the wider system open up.
  function enterTotality() {
    var seed = (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    var gen = NS.generator.totality(seed, { preset: 'normal', depth: 7, dmgScale: 1, branch: 0.3, encScale: 1, lootScale: 1 });
    NS.vfs.seed(gen.entries);
    current = {
      random: false, totality: true, seed: seed, meta: gen.meta, code: null,
      diffName: 'Totality', hp: 0, users: gen.meta.users || null, mastery: false,
      homeRoom: gen.meta.homeRoom, homeDir: gen.meta.home, rootpw: gen.meta.rootpw
    };
    var s = NS.state.session;
    s.totality = true;
    s.user = 'adventurer'; s.userStack = [];
    s.users = cloneMap(gen.meta.users || {});
    if (!s.spells) { var sp = {}; BASIC_SPELLS.forEach(function (x) { sp[x] = true; }); s.spells = sp; }
    s.env.HOME = gen.meta.home;
    var mh = parseInt(s.env.MAXHP, 10) || 10; s.env.HP = String(mh);   // full heal on crossing over
    s.hints = { used: 0, budget: 5, seen: {} }; s.dangerFloor = 0;   // R66/R55: fresh for TM
    discovered = {};
    visit(gen.meta.homeRoom);
    NS.state.setCwd(gen.meta.homeRoom);      // drop at ~/entrance
    statsBegin();                            // R62: TM is a fresh run (keeps gear, new stats)
    updateCodeBox();
    if (NS.hud && NS.hud.resetScale) NS.hud.resetScale();
    if (NS.terminal) NS.terminal.clear();
    bannerTotality(gen.meta, false);
    NS.terminal.refreshPrompt();
    armStats();                              // R62/R70: baseline trackers
    if (NS.hud) NS.hud.render();
    NS.terminal.focus();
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
    ctx.io.write('  Name:      ' + (e.USER || 'adventurer') + (e.TITLE ? '  \x1b[1;33mthe ' + e.TITLE + '\x1b[0m' : '') + '\n');   // R63 title
    ctx.io.write('  Level:     ' + (parseInt(e.LVL, 10) || 1) + '   (' + (parseInt(e.XP, 10) || 0) + ' XP)\n');   // R39
    ctx.io.write('  HP:        ' + (hp == null ? 'unharmed (no HP set yet)' : hp + ' / ' + (parseInt(e.MAXHP, 10) || hp)) + '\n');
    ctx.io.write('  Attack:    +' + atk + ' to hit' + wpn + '\n');   // R36/R37/R39
    ctx.io.write('  AC:        ' + (parseInt(e.AC, 10) || 10) + arm + '\n');             // R36/R38
    ctx.io.write('  Location:  ' + NS.state.session.cwd + '\n');
    ctx.io.write('  Gold:      ' + (parseInt(ctx.env.GOLD, 10) || 0) + ' gp\n');   // R34
    ctx.io.write('  Backpack:  ' + (inv.length ? inv.join(', ') : '(empty)') + '\n');
    // R65: which taught commands the student has tried this run.
    var cov = commandCoverage();
    ctx.io.write('  Commands:  ' + cov.used.length + ' / ' + cov.total + ' taught commands tried' +
      (cov.used.length ? '   (' + cov.used.join(' ') + ')' : '') + '\n');
    // R66: hints leaned on this delve.
    var hin = hintsInfo();
    ctx.io.write('  Hints:     ' + hin.used + (hin.budget ? ' / ' + hin.budget : '') + ' used\n');
    if (current.random) ctx.io.write('  Dungeon:   random, ' + (current.diffName || 'Normal') + ', code ' + current.code + '\n');
    return 0;
  }
  function printQuest(ctx) {
    // R44: in Totality Mode the quest reprints the WHOLE entry briefing (goal +
    // steps + death/save warning), so the player can read it again any time.
    if (current.totality) {
      ctx.io.write('\x1b[1m-- Quest  (Totality Mode) --\x1b[0m\n');
      if (NS.state.hasItem('sword-of-root')) {
        ctx.io.write('  The Sword of Root is yours and the whole system bows to you. The Totality is won.\n');
      } else {
        tmBriefing(function (l) { ctx.io.write(l + '\n'); });
      }
      return 0;
    }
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
      code: current.code || '',
      // R62: run-summary stats
      time: elapsedStr(),
      foesDefeated: (runStats && runStats.foes) || 0,
      deaths: (runStats && runStats.deaths) || 0,
      floorsReached: maxFloorReached()
    };
  }

  // ── R15: Save / Load via a compressed share code ─────────────────────────
  // The whole game round-trips through a string: the mutated VFS tree PLUS the
  // player (env, inventory, gold/xp/level, equipped gear, position) PLUS the
  // session (spells, groups, feats, potions, bestiary, credentials) PLUS the
  // discovered-rooms map. It is JSON, then gzip+base64url (util), so it drops
  // straight into a `?save=` URL. Loading rebuilds the FRESH dungeon baseline
  // first (so a later death still restarts cleanly), then overlays the saved
  // progress on top.
  var SAVE_VERSION = 1;
  function saveState() {
    var s = NS.state.session;
    var save = {
      v: SAVE_VERSION,
      kind: current.random ? 'random' : 'starter',
      code: current.code || null,
      mastery: !!current.mastery,
      seed: current.seed || 0,
      totality: !!current.totality,                                  // R44: a TM save
      homeRoom: current.homeRoom || null, homeDir: current.homeDir || null,
      rootpw: current.rootpw || null, diffName: current.diffName || null,
      cwd: s.cwd,
      env: s.env,
      user: s.user, userStack: s.userStack || [], users: s.users || {},
      aliases: s.aliases || {}, dirs: s.dirs || [],
      spells: s.spells || {}, groups: s.groups || {},
      potions: s.potions || {}, bestiary: s.bestiary || {},
      gated: !!s.gated, feats: s.feats || {}, heightenings: s.heightenings || {}, sudoer: !!s.sudoer,
      hints: s.hints || { used: 0, budget: 5, seen: {} }, dangerFloor: s.dangerFloor || 0,   // R66 + R55
      discovered: discoveredList(),
      vfs: NS.vfs.getRoot()
    };
    return NS.util.gzipB64(JSON.stringify(save));    // a Promise<string>
  }

  function loadState(code) {
    return NS.util.gunzipB64(String(code || '').trim()).then(function (json) {
      var save = JSON.parse(json);
      if (!save || !save.vfs || !save.env) throw new Error('corrupt');

      // 1) Re-establish the dungeon baseline (pristine for the death-reset).
      if (save.totality) {
        // R44: a Totality save - the saved tree IS the whole world, and there is
        // no code to regenerate the exact Ubuntu superset, so make it pristine
        // too (death restarts the saved TM state) and re-arm the TM lifecycle.
        NS.vfs.setRoot(save.vfs, true);
        current = {
          random: false, totality: true, seed: save.seed || 0, meta: null, code: null,
          diffName: save.diffName || 'Totality', hp: 0, users: save.users || null, mastery: false,
          homeRoom: save.homeRoom, homeDir: save.homeDir, rootpw: save.rootpw
        };
      } else if (save.kind === 'random' && save.code) {
        var dec = NS.share.decode(save.code);
        if (!dec) throw new Error('badcode');
        var cfg = {
          seed: dec.seed, preset: dec.preset, depth: dec.depth, dmgScale: dec.dmgScale, hp: dec.hp,
          encScale: dec.encScale, lootScale: dec.lootScale, branch: dec.branch, mastery: !!save.mastery
        };
        var gen = NS.generator.generate(dec.seed, cfg);
        NS.vfs.seed(gen.entries);                            // pristine := fresh dungeon
        current = {
          random: true, seed: gen.meta.seed, meta: gen.meta, code: NS.share.encode(cfg),
          diffName: dec.name, hp: dec.hp, users: gen.meta.users || null, mastery: !!save.mastery
        };
        NS.vfs.setRoot(save.vfs, false);                     // root := saved progress
      } else if (starterEntries) {
        NS.vfs.seed(starterEntries);                         // pristine := fresh starter
        current = { random: false, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false };
        NS.vfs.setRoot(save.vfs, false);
      } else {
        current = { random: false, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false };
        NS.vfs.setRoot(save.vfs, true);                      // no baseline: saved tree is pristine too
      }

      // 2) Restore the player + session, in place where a reference may be held.
      var s = NS.state.session;
      var env = s.env;
      for (var k in env) if (Object.prototype.hasOwnProperty.call(env, k)) delete env[k];
      for (var k2 in save.env) if (Object.prototype.hasOwnProperty.call(save.env, k2)) env[k2] = save.env[k2];
      s.cwd = save.cwd || NS.state.ENTRANCE; env.PWD = s.cwd;
      s.user = save.user || 'adventurer'; s.userStack = save.userStack || [];
      s.users = save.users || {}; s.aliases = save.aliases || { ll: 'ls -alh' }; s.dirs = save.dirs || [];
      s.spells = save.spells || {}; s.groups = save.groups || { adventurer: true };
      s.potions = save.potions || {}; s.bestiary = save.bestiary || {};
      s.gated = !!save.gated; s.feats = save.feats || {}; s.heightenings = save.heightenings || {}; s.sudoer = !!save.sudoer;
      s.hints = save.hints || { used: 0, budget: 5, seen: {} }; s.dangerFloor = save.dangerFloor || 0;   // R66 + R55
      s.totality = !!save.totality;                                   // R44: re-arm the cd-seal / TM display

      // 3) Restore the discovered-rooms minimap.
      discovered = {};
      (save.discovered && save.discovered.length ? save.discovered : [NS.state.ENTRANCE]).forEach(function (p) { discovered[p] = true; });

      statsBegin({ loaded: true });   // R62: a loaded run earns the Save-scummer badge

      // 4) Repaint everything.
      updateCodeBox();
      if (NS.hud && NS.hud.resetScale) NS.hud.resetScale();
      armStats();                     // R62/R70: baseline trackers to the restored env
      NS.state.emit();
      if (NS.terminal) {
        NS.terminal.clear();
        NS.terminal.sys('\nProgress restored. You are at  ' + NS.util.tildeDisplay(s.cwd) + ' .');
        if (current.code) NS.terminal.sys('Adventure code:  ' + current.code);
        NS.terminal.sys('Type  ' + cmd('ls') + '  to look around, or  ' + cmd('quest') + '  for your goal.\n');
        NS.terminal.refreshPrompt();
        NS.terminal.focus();
      }
      if (NS.hud) NS.hud.render();
      return { ok: true };
    }).catch(function (e) {
      return { ok: false, error: (e && e.message) || 'unreadable' };
    });
  }

  // ── R55: under-prepared warning ──────────────────────────────────────────
  // On entering a room, compare the player's stats to the floor's recommended
  // band (generator `meta.floorRec`/`floorOf`). If they fall meaningfully short,
  // print a NON-blocking caution - once per deepening band, never a block.
  function onEnter(path, ctx) {
    var m = current.meta;
    if (!m || !m.floorOf || !m.floorRec) return;            // TM / starter: no bands
    var f = m.floorOf[path]; if (!f) return;                 // sub-rooms (vault/rift/...) skip
    var rec = m.floorRec[f]; if (!rec) return;
    var s = NS.state.session, e = s.env;
    if (f <= (s.dangerFloor || 0)) return;                   // already warned this deep
    var pLvl = parseInt(e.LVL, 10) || 1;
    var pAc = parseInt(e.AC, 10) || 10;
    var pAtk = (parseInt(e.ATK, 10) || 0) + (parseInt(e.WHIT, 10) || 0);
    var pMax = parseInt(e.MAXHP, 10) || parseInt(e.HP, 10) || 10;
    var short = [];
    if (pLvl < rec.lvl - 1) short.push('Lvl');
    if (pAc < rec.ac) short.push('AC');
    if (pAtk < rec.atk) short.push('Atk');
    if (pMax < rec.hp) short.push('HP');
    var underHp = pMax < rec.hp * 0.85;
    if (short.length < 2 && !underHp) return;                // close enough; stay quiet
    s.dangerFloor = f;                                        // warn once per deepening band
    var severe = (pMax < rec.hp * 0.55) || short.length >= 3;
    var write = (ctx && ctx.io) ? ctx.io.write : (NS.terminal ? NS.terminal.write : null);
    if (!write) return;
    var C = severe ? '\x1b[1;31m' : '\x1b[1;33m', R = '\x1b[0m', D = '\x1b[2m';
    write('\n' + C + (severe ? 'DANGER: this deep the dark bites hard.' : 'Caution: the dark grows hungry here.') + R + '\n');
    write(D + 'Floor ' + f + ' favours about ' + R + 'Lvl ' + rec.lvl + ' / AC ' + rec.ac + ' / Atk +' + rec.atk + ' / HP ' + rec.hp + D + ' ;\n' +
          'you are ' + R + 'Lvl ' + pLvl + ' / AC ' + pAc + ' / Atk +' + pAtk + ' / HP ' + pMax + D + '.' + R + '\n');
    write(D + 'Press on if you dare, or fall back ( ' + R + cmd('cd ..') + D + ' back to the entrance ) and gear up first.' + R + '\n');
  }

  // ── R66: hint budget ─────────────────────────────────────────────────────
  function hintBudgetFor() {
    var floors = (current.meta && current.meta.floors) ? current.meta.floors : 0;
    return current.random ? Math.max(3, floors) : 5;
  }
  function hintsInfo() {
    var h = NS.state.session.hints || { used: 0, budget: hintBudgetFor() };
    return { used: h.used || 0, budget: h.budget || 0 };
  }

  // ── R65: command-coverage report ─────────────────────────────────────────
  // A curated checklist of teachable CLI commands; the report marks which the
  // student actually used this run (parsed from the terminal history). Shown in
  // `status` and folded into the Download History artifact (builds on R23).
  var COVERAGE_CMDS = ['ls', 'cd', 'pwd', 'cat', 'echo', 'printf', 'cp', 'mv', 'rm', 'mkdir', 'touch', 'ln',
    'chmod', 'chown', 'chgrp', 'grep', 'sed', 'cut', 'find', 'tree', 'sort', 'wc', 'head', 'tail',
    'base64', 'sha256sum', 'man', 'history', 'export', 'alias', 'read', 'test', 'su', 'sudo', 'groups',
    'tr', 'rev', 'tac', 'nl', 'fold', 'paste', 'comm', 'awk', 'xargs', 'diff'];   // R56
  function coverageChecklist() {                 // only the commands this build actually has
    var have = {};
    if (NS.builtins) for (var k in NS.builtins.table) have[k] = true;
    if (NS.coreutils) for (var k2 in NS.coreutils.table) have[k2] = true;
    return COVERAGE_CMDS.filter(function (c) { return have[c]; });
  }
  function usedCommandSet() {
    var used = {};
    var h = (NS.terminal && NS.terminal.getHistory) ? NS.terminal.getHistory() : [];
    h.forEach(function (line) {
      if (!line || line.charAt(0) === '#') return;                    // skip note markers
      line.split(/[|&;\n]+/).forEach(function (seg) {                 // each command segment
        var words = seg.trim().split(/\s+/), i = 0;
        while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;   // skip VAR=val
        var c = words[i]; if (!c) return;
        c = c.replace(/^\.\//, '');                                   // ./script -> script
        used[c] = (used[c] || 0) + 1;
      });
    });
    return used;
  }
  function commandCoverage() {
    var list = coverageChecklist(), used = usedCommandSet(), hit = [], miss = [];
    list.forEach(function (c) { (used[c] ? hit : miss).push(c); });
    return { used: hit, unused: miss, total: list.length };
  }

  function runCommand(line) { if (NS.terminal && NS.terminal.submit) NS.terminal.submit(line); }

  NS.game = {
    visit: visit, discoveredList: discoveredList,
    setStarter: setStarter, startStarter: startStarter, newRandom: newRandom,
    enterTotality: enterTotality,
    toggleMastery: toggleMastery,
    isMastery: function () { return !!current.mastery; },
    isTotality: function () { return !!current.totality; },
    rootpw: function () { return current.rootpw || null; },
    // R44: where this delve's randomized finale pieces landed (for the UX + tests)
    tmInfo: function () {
      var m = current.meta || {};
      return { sudoRoom: m.sudoRoom || null, sudoExe: m.sudoExe || null, throneRoom: m.throneRoom || null, shopRoom: m.shopRoom || null, armRoom: m.armRoom || null, rootpw: current.rootpw || null };
    },
    homeRoom: function () { return current.homeRoom || NS.state.ENTRANCE; },
    reset: reset, banner: bannerStarter,
    printStatus: printStatus, printQuest: printQuest, printBestiary: printBestiary, bestiaryList: bestiaryList,
    winSummary: winSummary, runCommand: runCommand,
    saveState: saveState, loadState: loadState,
    isRandom: function () { return current.random; }, seed: function () { return current.seed; },
    code: function () { return current.code; },
    gate: function () { return current.meta && current.meta.gate; },  // R24/R27: a warden gate, for tests/UX
    onEnter: onEnter,                  // R55: under-prepared warning, called from cd
    commandCoverage: commandCoverage,  // R65: taught-command coverage report
    hintsInfo: hintsInfo,              // R66: hint-budget usage
    statFoe: statFoe, badges: badges,  // R62: achievements
    runStats: function () { return runStats; },
    recordVictory: recordVictory, trophies: trophies, applyUnlocks: applyUnlocks,   // R63: unlockables
    unlockPerks: unlockPerks, clearTrophies: clearTrophies,
    startTutorial: startTutorial, tutorialStep: tutorialStep, tutorialActive: tutorialActive   // R67
  };

  // R62/R70: one state listener drives damage-tracking + sound triggers.
  if (NS.state && NS.state.onChange) NS.state.onChange(statsListener);
})(window.bashquest = window.bashquest || {});
