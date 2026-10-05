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
  var current = { random: false, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false, gameMode: 'guru' };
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
  function elapsedSecs() { return (runStats && runStats.start) ? Math.max(0, Math.round((nowMs() - runStats.start) / 1000)) : 0; }
  function fmtSecs(s) { var m = Math.floor(s / 60); return m + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }
  function elapsedStr() { return fmtSecs(elapsedSecs()); }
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
  var lastVitals = null;   // R49d "merciful" death: the last healthy snapshot
  function sfx(k) { if (NS.theme && NS.theme.playSound) NS.theme.playSound(k); }
  // Snapshot everything a merciful death restores. Taken on every state change
  // while HP > 0, so when the killing blow lands (and the gameover block's
  // `unset I` fires) the LAST healthy moment is already in hand.
  function snapVitals() {
    var S = NS.state.session, e = S.env, env = {};
    ['I', 'GOLD', 'XP', 'LVL', 'ATK', 'MAXHP', 'AC', 'WEAPON', 'WDICE', 'WSIDES', 'WBONUS', 'WHIT', 'WRANGED', 'WABL', 'ARMOR', 'AARM', 'SHIELD', 'ASHD',
     'STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA', 'DMGBON'].forEach(function (k) { env[k] = e[k] != null ? e[k] : ''; });   // R106 ability scores + R133 weapon-ability ride a merciful revive
    lastVitals = { env: env, spells: cloneMap(S.spells || {}), potions: cloneMap(S.potions || {}), feats: cloneMap(S.feats || {}), heightenings: cloneMap(S.heightenings || {}), groups: cloneMap(S.groups || {}), sudoer: !!S.sudoer, slots: cloneMap(S.slots || {}), enchants: cloneMap(S.enchants || {}) };
  }
  function armStats() {
    var e = NS.state.session.env;
    prevHp = parseInt(e.HP, 10); prevGold = parseInt(e.GOLD, 10) || 0;
    prevItems = (e.I || '').split(',').filter(Boolean).length; prevLvl = parseInt(e.LVL, 10) || 1;
    snapVitals();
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
    if (!isNaN(hp) && hp > 0) snapVitals();   // R49d: only healthy moments are restore points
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

  // ── R105: faculty scoreboard - a local leaderboard of completed runs ──────
  // Every win records {name, class, ending, score, coverage, time, ...} to
  // localStorage. The instructor opens the Scoreboard (per-class leaderboard) and
  // downloads it as CSV to collect. Cleared by Clear All Local Data.
  var SCORE_KEY = 'bashquest.scoreboard';
  function pad2x(n) { return (n < 10 ? '0' : '') + n; }
  function scoreboard() {
    try { var raw = localStorage.getItem(SCORE_KEY); if (raw) { var a = JSON.parse(raw); if (Array.isArray(a)) return a; } } catch (e) {}
    return [];
  }
  function clearScoreboard() { try { localStorage.removeItem(SCORE_KEY); } catch (e) {} }
  function scoreFor(s, covUsed) {       // a simple composite score (progression + coverage, minus deaths)
    return Math.max(0, (s.level || 1) * 100 + Math.floor((s.gold || 0) / 5) + (s.foesDefeated || 0) * 20 +
      (covUsed || 0) * 15 + (s.floorsReached || 0) * 30 - (s.deaths || 0) * 40);
  }
  function recordScore(ending) {
    var s = winSummary(), cov = commandCoverage(), e = NS.state.session.env;
    var stamp = '';
    try { var d = new Date(); stamp = d.getFullYear() + '-' + pad2x(d.getMonth() + 1) + '-' + pad2x(d.getDate()) + ' ' + pad2x(d.getHours()) + ':' + pad2x(d.getMinutes()); } catch (er) {}
    var entry = {
      name: e.USER || 'adventurer', cls: e.CLASS || (current.cls || 'Adventurer'), ending: ending || 'amulet',
      score: scoreFor(s, cov.used.length), level: s.level, gold: s.gold,
      foes: s.foesDefeated, deaths: s.deaths, coverage: cov.used.length, total: cov.total,
      time: s.time, diff: s.diff, date: stamp
    };
    var a = scoreboard(); a.push(entry);
    try { localStorage.setItem(SCORE_KEY, JSON.stringify(a.slice(-200))); } catch (er2) {}   // cap at 200
    if (current.daily) recordDailyBest(current.seed, { score: entry.score, time: s.time, floor: s.floorsReached, ending: entry.ending, date: entry.date });   // R101
    return entry;
  }
  function scoreboardCsv() {
    var cols = ['date', 'name', 'cls', 'ending', 'score', 'level', 'gold', 'foes', 'deaths', 'coverage', 'total', 'time', 'diff'];
    var rows = [cols.join(',')];
    scoreboard().slice().sort(function (a, b) { return (b.score || 0) - (a.score || 0); }).forEach(function (r) {
      rows.push(cols.map(function (c) { var v = r[c]; v = (v == null ? '' : String(v)); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','));
    });
    return rows.join('\n');
  }

  // ── R101: Daily Challenge leaderboard - the local BEST per daily seed ─────
  var DAILY_KEY = 'bashquest.dailyBest';
  function dailyBests() { try { var raw = localStorage.getItem(DAILY_KEY); if (raw) { var o = JSON.parse(raw); if (o && typeof o === 'object') return o; } } catch (e) {} return {}; }
  function dailyBestFor(seed) { return dailyBests()[String(seed >>> 0)] || null; }
  function clearDailyBests() { try { localStorage.removeItem(DAILY_KEY); } catch (e) {} }
  function recordDailyBest(seed, entry) {     // keep the highest-scoring run for that day's seed
    var b = dailyBests(), key = String(seed >>> 0), cur = b[key];
    if (!cur || (entry.score || 0) > (cur.score || 0)) {
      b[key] = { score: entry.score, time: entry.time, floor: entry.floor, ending: entry.ending, when: entry.date };
      try { localStorage.setItem(DAILY_KEY, JSON.stringify(b)); } catch (e) {}
      return true;
    }
    return false;
  }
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
  // R92: shop economy by preset. buy < 1 = cheaper purchases, sell > 1 = better
  // sell-back. Rides the preset (so an entered code's shop is identical for all).
  var ECON = {
    casual:  { buy: 0.6, sell: 1.5 },
    normal:  { buy: 1.0, sell: 1.0 },
    hard:    { buy: 1.0, sell: 0.9 },
    brutal:  { buy: 1.0, sell: 0.85 },
    extreme: { buy: 1.0, sell: 0.75 },
    custom:  { buy: 0.85, sell: 1.15 }
  };
  function econ() {
    if (!current || current.totality) return { buy: 1, sell: 1 };   // NG+ keeps full prices
    return ECON[current.preset] || { buy: 1, sell: 1 };
  }
  function applyUnlocks() {
    if (current.totality || current.fair) return;
    var t = trophies(), e = NS.state.session.env, won = endingsWonCount();
    var bonus = (t.total >= 1 ? 25 : 0) + won * 15 + (current.startGold || 0);   // R91: + per-preset opening purse
    if (bonus) e.GOLD = String((parseInt(e.GOLD, 10) || 0) + bonus);
    if (won >= 4) e.TITLE = 'Champion'; else delete e.TITLE;
  }

  // ── R69: named save slots (persisted in localStorage) ────────────────────
  // Each slot holds a full R15 quest code; the Manage Saves panel (menu) lists,
  // saves, loads, and deletes them. Cleared by Clear All Local Data.
  var SLOTS_KEY = 'bashquest.saveSlots';
  function readSlots() { try { var raw = localStorage.getItem(SLOTS_KEY); if (raw) return JSON.parse(raw) || {}; } catch (e) {} return {}; }
  function writeSlots(s) { try { localStorage.setItem(SLOTS_KEY, JSON.stringify(s)); } catch (e) {} }
  function listSlots() {
    var s = readSlots();
    return Object.keys(s).sort().map(function (k) { return { name: k, when: s[k].when || '', adv: s[k].adv || '', diff: s[k].diff || '' }; });
  }
  function saveSlot(name) {
    name = String(name || '').trim().slice(0, 24);
    if (!name) return Promise.resolve({ ok: false, error: 'name' });
    return saveState().then(function (code) {
      var s = readSlots();
      var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
      s[name] = { code: code, when: d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()), adv: current.code || '', diff: current.diffName || '' };
      writeSlots(s);
      return { ok: true };
    });
  }
  function loadSlot(name) {
    var s = readSlots();
    return s[name] ? loadState(s[name].code) : Promise.resolve({ ok: false, error: 'missing' });
  }
  function deleteSlot(name) { var s = readSlots(); delete s[name]; writeSlots(s); }
  function clearSlots() { try { localStorage.removeItem(SLOTS_KEY); } catch (e) {} }

  // ── Game Mode - how much bash DEPTH the generated challenges demand ──────
  // A New Quest pick (above the difficulty ladder) that gates the generator's
  // puzzle/mechanic pool (see generator.js modeRank). It rides the adventure
  // code, so a shared code reproduces the same dungeon + mode. Listed gentlest
  // first for the UI; guru = the legacy full-gamut default for old codes.
  var GAMEMODES = [
    { key: 'apprentice', name: 'Apprentice', desc: 'gentle - challenges need only basic commands (ls, cd, cat, grep, mv)' },
    { key: 'itadmin', name: 'IT Admin', desc: 'adds permissions (chmod/chown/groups/su), find, and text tools (cut/diff/comm/sort)' },
    { key: 'guru', name: 'Guru Neckbeard', desc: 'the full gamut - pipes, redirection, base64/sha256, awk/sed, the relay and the stalker' }
  ];
  var GAMEMODE_NAMES = {};
  GAMEMODES.forEach(function (m) { GAMEMODE_NAMES[m.key] = m.name; });

  // ── R57: classes - a New Quest pick that shapes the start ────────────────
  // Applied in afterLoad AFTER the fresh env / spell seed, so a death-reset
  // re-applies it. Stats live in env; spells/feats in the session.
  var CLASSES = {
    adventurer: { name: 'Adventurer', desc: 'the classic balance - dagger, leather, and your wits' },
    warrior:    { name: 'Warrior',    desc: 'starts tougher: +5 HP, +1 to hit, swinging a mace (2d4+1)' },
    rogue:      { name: 'Rogue',      desc: 'starts slipperier: +1 AC, +25 gold, +3 hints, knows  find' },
    scribe:     { name: 'Scribe',     desc: 'starts learned: knows grep, sed, tree, wc (in Spell Mastery, also the Pipe and grep -i)' },
    // R93: the thief. Can  steal  sealed loot past its permission lock (a roll;
    // a botched pick wounds), gets extra hints, and starts knowing the scouting
    // and inspection commands. The cleanest answer to a respawn's locked strongbox.
    infiltrator: { name: 'Infiltrator', desc: 'a master thief: can  steal  sealed loot past its lock, +2 hints, knows find and grep' },
    // R78: a marquee reward unlocked by winning Totality Mode - the keeper of the
    // permission stack. Starts already in the sudoers file, knowing the perms
    // trio, with an extra hint. Hidden from the New Quest picker until unlocked.
    sysadmin:   { name: 'Sysadmin',   desc: 'master of the system: in the sudoers file, knows chmod, chown, groups, +1 hint', lockedUntil: 'totality' }
  };
  // R78: a class with a lockedUntil ending is only selectable once that ending
  // has been won (persisted in trophies). Everything else is always available.
  function classUnlocked(key) {
    var c = CLASSES[key]; if (!c) return false;
    if (c.lockedUntil) return !!(trophies().wins[c.lockedUntil]);
    return true;
  }
  function applyClass() {
    var key = current.cls || 'adventurer';
    if (!classUnlocked(key)) key = 'adventurer';       // R78: a locked class falls back (stale code/save)
    var S = NS.state.session, e = S.env;
    e.CLASS = (CLASSES[key] || CLASSES.adventurer).name;
    S.infiltrator = false;                             // R93: cleared unless the thief is chosen
    if (key === 'warrior') {
      e.MAXHP = String((parseInt(e.MAXHP, 10) || 10) + 5);
      e.HP = String((parseInt(e.HP, 10) || 10) + 5);
      e.ATK = String((parseInt(e.ATK, 10) || 0) + 1);
      e.WEAPON = 'mace'; e.WDICE = '2'; e.WSIDES = '4'; e.WBONUS = '1'; e.WHIT = '0';
    } else if (key === 'rogue') {
      e.AC = String((parseInt(e.AC, 10) || 12) + 1);
      e.GOLD = String((parseInt(e.GOLD, 10) || 0) + 25);
      if (S.hints) S.hints.budget = (S.hints.budget || 0) + 3;
      if (S.spells) S.spells.find = true;
    } else if (key === 'scribe') {
      if (S.spells) { S.spells.grep = true; S.spells.sed = true; S.spells.tree = true; S.spells.wc = true; }
      if (S.gated) { S.feats.pipe = true; S.heightenings['grep:i'] = true; }
    } else if (key === 'infiltrator') {                // R93: the thief - steal + scouting
      S.infiltrator = true;
      e.GOLD = String((parseInt(e.GOLD, 10) || 0) + 15);
      if (S.hints) S.hints.budget = (S.hints.budget || 0) + 2;
      if (S.spells) { S.spells.find = true; S.spells.grep = true; }
      if (S.gated) { S.heightenings['grep:i'] = true; }    // inspection without buying the switch
    } else if (key === 'sysadmin') {                   // R78: the Totality-Mode reward
      if (S.spells) { S.spells.chmod = true; S.spells.chown = true; S.spells.groups = true; }
      if (S.hints) S.hints.budget = (S.hints.budget || 0) + 1;
      S.sudoer = true;                                 // already in the sudoers file
    }
  }

  // ── R106: D20 ability scores (D&D 3.5e / Pathfinder 1e; ref d20pfsrd.com) ──
  // Six abilities STR/DEX/CON/INT/WIS/CHA in the heroic 10-18 band. They DEFAULT
  // to all-10 (every modifier +0) so a plain boot / code-entry / programmatic
  // delve is combat byte-identical to the pre-R106 game; a New Quest character-
  // creation choice (Standard Array / Point Buy / Random Roll) raises them.
  // The modifiers fold into the EXISTING flat combat stats so no engine rewrite:
  //   STR mod -> to-hit (added to $ATK)  +  melee damage (the $DMGBON the d20
  //              damage roll adds)
  //   DEX mod -> $AC (also via builtins.recomputeAC, so re-armoring keeps it)
  //   CON mod -> a one-time +2/point $MAXHP bump (healed to full)
  //   INT/WIS/CHA -> carried for the R107 saving throws (no combat effect yet).
  var STD_ARRAY = { STR: 15, DEX: 14, CON: 13, INT: 12, WIS: 11, CHA: 10 };   // a balanced heroic spread within 10-18
  // R120: 5e-style point-buy from a FLOOR of 8 (every score starts at 8 and is
  // bought up; 8 and 9 are real penalties). 27-point budget, scores 8..15.
  var POINTBUY_COST = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
  var POINTBUY_MIN = 8, POINTBUY_MAX = 15, POINTBUY_BUDGET = 27;
  function defaultAbilities() { return { STR: 10, DEX: 10, CON: 10, INT: 10, WIS: 10, CHA: 10 }; }
  function pointBuyCost(score) { return POINTBUY_COST[Math.max(POINTBUY_MIN, Math.min(POINTBUY_MAX, score | 0))] || 0; }
  function pointBuySpent(ab) {
    return NS.util.ABILITY_KEYS.reduce(function (s, k) { return s + pointBuyCost(parseInt(ab[k], 10) || POINTBUY_MIN); }, 0);
  }
  function rollAbilities() {                 // 4d6 drop lowest, rejected back into the 10-18 band
    var ab = {};
    NS.util.ABILITY_KEYS.forEach(function (k) {
      var v;
      do {
        var d = [0, 0, 0, 0].map(function () { return 1 + Math.floor(Math.random() * 6); }).sort(function (a, b) { return a - b; });
        v = d[1] + d[2] + d[3];              // drop the lowest of the four dice
      } while (v < 10 || v > 18);            // keep the 4d6 shape, but inside the heroic band
      ab[k] = v;
    });
    return ab;
  }
  function applyAbilities() {
    var S = NS.state.session, e = S.env, U = NS.util;
    var ab = current.abilities || defaultAbilities();
    U.ABILITY_KEYS.forEach(function (k) { e[k] = String(Math.max(3, Math.min(18, parseInt(ab[k], 10) || 10))); });
    var dexM = U.abilityMod(e.DEX), conM = U.abilityMod(e.CON);
    // R133: the weapon's governing ability (STR melee / DEX ranged) drives to-hit +
    // damage; recomputeAttack folds it in (WABL=0 -> nothing folded yet, the starting
    // dagger is melee so this is the STR mod, same as before R133).
    e.WABL = '0';
    if (NS.builtins && NS.builtins.recomputeAttack) NS.builtins.recomputeAttack(e);
    e.AC = String((parseInt(e.AC, 10) || 10) + dexM);      // DEX -> AC (on top of armor + class)
    if (conM) {                                            // CON -> a one-time MAXHP bump, healed to full
      e.MAXHP = String(Math.max(1, (parseInt(e.MAXHP, 10) || 10) + conM * 2));
      e.HP = e.MAXHP;
    }
  }

  // ── R107: saving throws (5e-style: d20 + the ability modifier vs a DC) ────
  // One save per ability - NO 3e FORT/REF/WILL split. The bonus is the ability
  // modifier + worn-item save bonuses (R110 Cloak of Resistance etc.) + a slow
  // level progression. A natural 20 always saves; a natural 1 always fails. Used
  // by traps (DEX), harmful potions (CON), and any future monster effect.
  function saveBonus(ability) {
    var e = NS.state.session.env;
    var item = (NS.builtins && NS.builtins.slotSum) ? NS.builtins.slotSum('save') : 0;
    return NS.util.abilityMod(e[ability]) + item + Math.floor((parseInt(e.LVL, 10) || 1) / 2);
  }
  function savingThrow(ability, dc) {
    var roll = 1 + Math.floor(Math.random() * 20);
    var bonus = saveBonus(ability), total = roll + bonus;
    return { roll: roll, bonus: bonus, total: total, dc: dc, success: (roll === 20) || (roll !== 1 && total >= dc) };
  }

  // ── R100: ascension mutators - opt-in New Quest toggles for replay depth ──
  // Five flags on `current.mutators` (ride Save/Load like tricks/respawn, not the
  // 54-bit code). Double Foes is the only GEN-side one (cfg.doubleFoes, OFF byte-
  // identical); the rest apply at runtime in afterLoad. session.mutators mirrors
  // current so the HUD/status/combat can read them.
  var MUTATOR_KEYS = ['fog', 'noShops', 'glass', 'doubleFoes', 'permadeath'];
  function cloneMutators(m) { var o = {}; if (m) MUTATOR_KEYS.forEach(function (k) { if (m[k]) o[k] = true; }); return o; }
  function removeShops() {       // No Shops: rm every planted shop / black-market post-generation
    var gone = [];
    (function walk(node, path) {
      if (!node || node.type !== 'dir') return;
      Object.keys(node.children).forEach(function (k) {
        var ch = node.children[k], p = (path === '/' ? '' : path) + '/' + k;
        if ((k === 'shop' || k === 'black-market') && ch.type === 'file') gone.push(p);
        else walk(ch, p);
      });
    })(NS.vfs.getRoot(), '/');
    gone.forEach(function (p) { NS.vfs.rm(p, { force: true }); });
  }
  function applyMutators() {
    var S = NS.state.session, e = S.env, m = current.mutators || {};
    S.mutators = m;
    if (m.noShops) removeShops();
    if (m.glass) {               // Glass Cannon: fragile but hits hard
      e.MAXHP = String(Math.max(1, Math.ceil((parseInt(e.MAXHP, 10) || 10) / 2)));
      e.HP = e.MAXHP;
      e.ATK = String((parseInt(e.ATK, 10) || 0) + 2);
      e.DMGBON = String((parseInt(e.DMGBON, 10) || 0) + 2);
    }
    if (m.permadeath && (current.deathMode || 'merciful') === 'merciful') current.deathMode = 'classic';   // no merciful safety net
  }

  // ── R109: the twelve Pathfinder body slots (ref d20pfsrd.com item slots) ──
  // The full equipment layout: two HELD items (weapon, shield) plus the twelve
  // worn body-slot TYPES. `armor` is the EXISTING body-armor env (ARMOR/AARM);
  // the eleven other worn slots live in `session.slots` and stay EMPTY until the
  // R110 magic items fill them (so R109 changes no combat numbers). The ring
  // TYPE has two physical slots (ring1, ring2). `src` tells the HUD/status where
  // to read each occupant from.
  var BODY_SLOTS = [
    { key: 'weapon',    label: 'Weapon',    src: 'weapon' },
    { key: 'shield',    label: 'Shield',    src: 'shield' },
    { key: 'armor',     label: 'Armor',     src: 'armor'  },
    { key: 'belt',      label: 'Belt',      src: 'slot'   },
    { key: 'body',      label: 'Body',      src: 'slot'   },
    { key: 'chest',     label: 'Chest',     src: 'slot'   },
    { key: 'eyes',      label: 'Eyes',      src: 'slot'   },
    { key: 'feet',      label: 'Feet',      src: 'slot'   },
    { key: 'hands',     label: 'Hands',     src: 'slot'   },
    { key: 'head',      label: 'Head',      src: 'slot'   },
    { key: 'headband',  label: 'Headband',  src: 'slot'   },
    { key: 'neck',      label: 'Neck',      src: 'slot'   },
    { key: 'ring1',     label: 'Ring',      src: 'slot'   },
    { key: 'ring2',     label: 'Ring',      src: 'slot'   },
    { key: 'shoulders', label: 'Shoulders', src: 'slot'   }
  ];
  // the worn slots stored in session.slots (everything that reads from 'slot').
  var WORN_SLOT_KEYS = BODY_SLOTS.filter(function (s) { return s.src === 'slot'; }).map(function (s) { return s.key; });
  function freshSlots() { var o = {}; WORN_SLOT_KEYS.forEach(function (k) { o[k] = ''; }); return o; }
  // the occupant NAME for a slot: held items + armor come from env, the rest
  // from session.slots ('' when empty).
  function slotOccupant(key) {
    var e = NS.state.session.env;
    if (key === 'weapon') return e.WEAPON || '';
    if (key === 'shield') return e.SHIELD || '';
    if (key === 'armor')  return e.ARMOR || '';
    return (NS.state.session.slots || {})[key] || '';
  }

  // ── R58/R59: afflictions - timed effects (poison) + room traps (burn) ────
  // A tiny JS tick engine: poison counts down a few ticks anywhere; a trap
  // ticks ONLY while you stand in its room and ends the moment its mechanism
  // is disarmed (rm <file> or chmod -x <file> - checked against the VFS) or
  // you flee the room (it re-arms via onEnter). All HP changes go through the
  // session env + emit (so god mode still clamps).
  var afflictions = {};   // kind -> {timer, left, dmg, room, label, trap}
  function afflict(kind, ticks, dmg, opts) {
    opts = opts || {};
    clearAffliction(kind);
    var a = { left: ticks, dmg: dmg, room: opts.room || null, label: opts.label || kind, trap: opts.trap || null, grace: !!opts.grace, dc: opts.dc || 0 };   // R107: dc => a save halves the bite
    a.timer = setInterval(function () { tickAffliction(kind); }, opts.everyMs || 4000);
    afflictions[kind] = a;
  }
  function clearAffliction(kind) { var a = afflictions[kind]; if (a) { clearInterval(a.timer); delete afflictions[kind]; } }
  function clearAfflictions() { for (var k in afflictions) clearAffliction(k); }
  function afflictionList() {
    return Object.keys(afflictions).map(function (k) { var a = afflictions[k]; return { kind: k, left: a.left, dmg: a.dmg, room: a.room, label: a.label }; });
  }
  function tickAffliction(kind) {
    var a = afflictions[kind]; if (!a) return;
    var S = NS.state.session, e = S.env;
    if (a.room) {
      if (S.cwd !== a.room) { clearAffliction(kind); return; }     // fled: trap re-arms via onEnter
      if (a.trap) {                                                 // disarm check against the live VFS
        var r = NS.vfs.resolve(a.room + '/' + a.trap.file, { followFinal: false });
        if (!r.ok || !NS.vfs.isExec(r.node)) {
          S.disarmedTraps[a.room] = true;
          recordDeed('trap');                                        // R73
          clearAffliction(kind);
          if (NS.terminal) NS.terminal.write('\x1b[1;32mThe ' + a.trap.file + ' goes dark. The trap is disarmed!\x1b[0m\n');
          NS.state.emit();
          return;
        }
      }
    }
    // R59 fairness: the FIRST tick is a GRACE warning (no damage), giving time to
    // read + disarm/flee before any harm; damage starts on the next tick.
    if (a.grace) {
      a.grace = false;
      if (NS.terminal) NS.terminal.write('\x1b[1;33mThe ' + (a.trap ? a.trap.file : a.label.toLowerCase()) + ' tenses to strike - disarm it (' + cmd('rm ' + (a.trap ? a.trap.file : '')) + ') or flee NOW.\x1b[0m\n');
      return;
    }
    var hp = parseInt(e.HP, 10);
    if (isNaN(hp)) { clearAffliction(kind); return; }
    // R59 fairness: cap a trap's per-tick bite so no single tick can one-shot a
    // low-HP delver - at most ~a quarter of MAXHP (>= 2), so you always get
    // several ticks (and the grace tick) to react. Poison keeps its flat dmg.
    var dmg = a.dmg;
    if (a.trap) { var mx = parseInt(e.MAXHP, 10) || 10; dmg = Math.min(dmg, Math.max(2, Math.ceil(mx * 0.25))); }
    // R107: a trap lets you save (DEX) to take only half; poison lets you save
    // (CON). A natural 20 / good roll halves the bite, rewarding a nimble/hardy
    // build (and the R110 save-bonus items).
    var saveNote = '';
    if (a.dc) {
      var sv = savingThrow(a.trap ? 'DEX' : 'CON', a.dc);
      if (sv.success && dmg > 1) { dmg = Math.max(1, Math.floor(dmg / 2)); saveNote = '\x1b[2m  (' + (a.trap ? 'DEX' : 'CON') + ' save ' + sv.total + ' vs DC ' + a.dc + ' - half)\x1b[0m'; }
    }
    e.HP = String(hp - dmg);
    if (NS.terminal) NS.terminal.write('\x1b[1;31m' + a.label + '!\x1b[0m\x1b[2m  -' + dmg + ' HP  (now ' + Math.max(0, hp - dmg) + ')\x1b[0m' + saveNote + '\n');
    NS.state.emit();                                                // god mode clamps here
    if ((parseInt(e.HP, 10) || 0) <= 0) {
      clearAfflictions();
      reset('\x1b[1;31mThe ' + a.label.toLowerCase() + ' finishes you. The dark claims you...\x1b[0m', false);
      return;
    }
    if (!a.room) {                                                  // a timed effect runs its course
      a.left--;
      if (a.left <= 0) { clearAffliction(kind); if (NS.terminal) NS.terminal.write('\x1b[2mThe ' + a.label.toLowerCase() + ' runs its course.\x1b[0m\n'); }
    }
  }
  // ── R89: random / respawning monsters (opt-in tick engine) ───────────────
  // When enabled (a New Quest toggle), a slow timer repopulates CLEARED rooms.
  // Every slain foe leaves a `carcass`; a haunted room (one you visited that
  // still holds a carcass) eventually breeds a FRESH foe scaled to that room's
  // FLOOR (generator.respawnFoe over meta.floorOf). `rm carcass` clears the
  // marker, so razing the body stops that room respawning. A loot tap for short
  // games; FOR AN INFILTRATOR ONLY, 1-in-4 respawns also guard an owner-SEALED
  // strongbox they can `steal` (R93) - it never drops for other classes (it
  // would be dead, unopenable, unsellable content). Off by default; never in
  // starter/Totality.
  var respawnTimer = null;
  function stopRespawn() { if (respawnTimer) { clearInterval(respawnTimer); respawnTimer = null; } }
  function startRespawn() {
    stopRespawn();
    var S = NS.state.session;
    S.respawn = { on: !!current.respawn, marks: {} };
    if (!S.respawn.on || !current.random) return;
    respawnTimer = setInterval(function () { respawnTick(false); }, 18000);
  }
  function respawnEligible(room) {
    if (!discovered[room]) return false;                          // only rooms you cleared
    var c = NS.vfs.resolve(room + '/carcass', { followFinal: false });
    return c.ok && NS.vfs.isFile(c.node);
  }
  function spawnInRoom(room, floorIdx) {
    var o = current.optsUsed || {};
    var seed = (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    var foe = NS.generator.respawnFoe(floorIdx, o.depth || 7, seed, { dmgScale: o.dmgScale || 1, monsterAbilities: !!current.monsterAbilities });   // R145: roaming respawns honour the mode
    NS.vfs.rm(room + '/carcass', { force: true });                // the body is dragged off
    NS.vfs.writeFile(room + '/' + foe.fname, foe.script, { exec: true });
    // A sealed strongbox ONLY drops for an Infiltrator - for anyone else it is
    // dead content (cannot be opened, su'd into, or sold). The thief's perk.
    if (foe.locked && NS.state.session.infiltrator) {
      var lp = room + '/' + foe.locked.name;
      NS.vfs.writeFile(lp, foe.locked.content, { exec: true });
      NS.vfs.chown(lp, 'crypt', {});                              // sealed to an unknowable owner: only the Infiltrator steals it (R93)
      NS.vfs.chmod(lp, parseInt('700', 8), {});
    }
    if (NS.state.session.cwd === room && NS.terminal) {
      NS.terminal.write('\x1b[1;31mSomething stirs in the dark - a ' + foe.name + ' (' + foe.type + ') prowls back into the room!\x1b[0m\n' +
        '\x1b[2mThe catacombs do not stay empty for long.\x1b[0m  \x1b[1;33m./' + foe.fname + '\x1b[0m\n');
    }
    if (NS.hud) NS.hud.render();
    return foe;
  }
  // One scan. force=true respawns EVERY eligible room at once (the self-test
  // driver); otherwise each haunted room needs a couple ticks then a dice roll.
  // Returns how many rooms respawned.
  function respawnTick(force) {
    var S = NS.state.session;
    if (!current.random) return 0;
    if ((!S.respawn || !S.respawn.on) && !force) return 0;
    var m = current.meta; if (!m || !m.floorOf) return 0;
    if (!S.respawn) S.respawn = { on: !!current.respawn, marks: {} };
    var o = current.optsUsed || {}, chance = 0.45 * (o.encScale || 1);
    var spawned = 0, rooms = Object.keys(m.floorOf);
    for (var i = 0; i < rooms.length; i++) {
      var room = rooms[i];
      if (!respawnEligible(room)) { delete S.respawn.marks[room]; continue; }
      var mk = S.respawn.marks[room] || (S.respawn.marks[room] = { age: 0 });
      mk.age++;
      if (!force && (mk.age < 2 || Math.random() > chance)) continue;
      spawnInRoom(room, m.floorOf[room] || 1);
      delete S.respawn.marks[room];
      spawned++;
      if (spawned >= 3 && !force) break;                          // a gentle cap per tick
    }
    return spawned;
  }
  function respawnInfo() {
    var S = NS.state.session;
    return { on: !!(S.respawn && S.respawn.on), pending: (S.respawn && S.respawn.marks) ? Object.keys(S.respawn.marks).length : 0 };
  }

  // R59: called from onEnter - arm this room's trap unless already disarmed.
  function checkTrap(path, ctx) {
    var m = current.meta; if (!m || !m.trapOf) return;
    var t = m.trapOf[path]; if (!t) return;
    var S = NS.state.session;
    if (S.disarmedTraps[path] || afflictions.trap) return;
    var write = (ctx && ctx.io) ? function (s) { ctx.io.write(s); } : (NS.terminal ? NS.terminal.write : null);
    if (!write) return;
    write('\n\x1b[1;31mA TRAP! A ' + t.file + ' arms itself as you enter.\x1b[0m \x1b[2mYou have a moment before it strikes.\x1b[0m\n');
    write('\x1b[2mDisarm it - ' + '\x1b[0m' + cmd('rm ' + t.file) + '\x1b[2m  or  \x1b[0m' + cmd('chmod -x ' + t.file) + '\x1b[2m - or flee back the way you came (' + '\x1b[0m' + cmd('cd ..') + '\x1b[2m).\x1b[0m\n');
    // R107: a DEX save (DC scales with depth) lets a nimble delver take half each tick.
    var tfloor = (m.floorOf && m.floorOf[path]) || 1;
    afflict('trap', 9999, t.dmg, { room: path, label: t.label, everyMs: 6000, grace: true, trap: t, dc: 12 + tfloor });
  }
  // R58: the bq-scroll effects.
  function castScroll(kind, ctx) {
    var S = NS.state.session, w = function (s) { ctx.io.write(s + '\n'); };
    if (kind === 'mapping') {
      var m = current.meta, revealed = [];
      if (m && m.floorOf) {
        var f = m.floorOf[S.cwd] || 1;
        for (var p in m.floorOf) if (m.floorOf[p] === f && !discovered[p]) { visit(p); revealed.push(p.slice(p.lastIndexOf('/') + 1)); }
      }
      if (revealed.length) w('This floor sears itself onto your map: ' + revealed.join(', ') + '.  (See the MAP panel.)');
      else w('The sigils flare and fade - this floor holds no secrets from you.');
      return 0;
    }
    if (kind === 'teleport') {
      var mm = current.meta, cands = [];
      if (mm && mm.floorOf) for (var pp in mm.floorOf) {
        var r = NS.vfs.resolve(pp, {});
        if (r.ok && NS.vfs.isDir(r.node) && NS.vfs.canAccess(r.node, 'x') && pp !== S.cwd) cands.push(pp);
      }
      if (!cands.length) { w('The scroll crackles, but this place refuses passage.'); return 0; }
      var dest = cands[Math.floor(Math.random() * cands.length)];
      NS.state.setCwd(dest); visit(dest);
      w('The world folds. When it unfolds, you stand somewhere else entirely:  ' + NS.util.tildeDisplay(dest));
      w('( ' + '\x1b[1;33mls\x1b[0m' + '  to look around, ' + '\x1b[1;33mpwd\x1b[0m' + '  to get your bearings.)');
      onEnter(dest, ctx);                                           // traps + danger apply where you land
      return 0;
    }
    if (kind === 'identify') {
      var pots = S.potions || {}, keys = Object.keys(pots);
      if (!keys.length) { w('Your pack holds nothing unidentified.'); return 0; }
      keys.forEach(function (k) {
        var fx = pots[k];
        var what = fx.hp > 0 ? 'restores ' + fx.hp + ' HP' : fx.hp < 0 ? 'POISON (' + fx.hp + ' HP' + (fx.harmful ? ', can kill' : '') + ')' : 'no lasting draught';
        w('  ' + k + ':  ' + what);
      });
      return 0;
    }
    ctx.io.writeErr('bq-scroll: unknown scroll\n');
    return 1;
  }

  // ── R64: faculty assignment mode ──────────────────────────────────────────
  // An assignment = an adventure code + a checklist of commands/concepts the
  // student must demonstrate. session.assignment SURVIVES the death-reset (the
  // student keeps working); starting any other dungeon clears it. Grading reads
  // the session history (R65 machinery + the pipe/redirect concepts).
  // R80: a mastery curriculum - feats/heightenings the student starts owning.
  // Grants are stored ON the assignment so they re-apply on a death-reset
  // (afterLoad) and ride Save/Load; calling this turns Spell Mastery on too.
  function applyAssignmentGrants() {
    var a = NS.state.session.assignment; if (!a) return;
    if (a.mastery) { NS.state.session.gated = true; current.mastery = true; NS.state.session.env.MASTERY = '1'; }
    var F = NS.state.session.feats || (NS.state.session.feats = {});
    (a.feats || []).forEach(function (k) { F[k] = true; });
    var H = NS.state.session.heightenings || (NS.state.session.heightenings = {});
    (a.heightenings || []).forEach(function (k) { H[k] = true; });
  }
  function startAssignment(a) {
    if (!a || !a.c) return false;
    var dec = NS.share.decode(a.c);
    if (!dec) return false;
    // R80: a curriculum (any feat/heightening, or an explicit m flag) implies
    // Spell Mastery is ON for the delve; otherwise it stays a level playing field.
    var feats = (a.f || []).slice(), heights = (a.h || []).slice();
    var curric = !!(a.m || feats.length || heights.length);
    dec.fair = true; dec.mastery = curric;
    newRandom(dec);
    // grade only what the student types FROM HERE ON (history is session-wide)
    var from = (NS.terminal && NS.terminal.getHistory) ? NS.terminal.getHistory().length : 0;
    NS.state.session.assignment = { title: a.t || 'Assignment', req: (a.r || []).slice(), from: from,
      mastery: curric, feats: feats, heightenings: heights };
    applyAssignmentGrants();                  // R80: grant the starting powers now
    updateMasteryBadge(); NS.state.emit();
    if (NS.terminal) NS.terminal.refreshPrompt();
    if (NS.hud) NS.hud.render();
    NS.terminal.sys('\x1b[1mASSIGNMENT: ' + (a.t || 'Untitled') + '\x1b[0m');
    var rep = assignmentReport();
    NS.terminal.sys('Demonstrate: ' + (rep ? rep.items.map(function (i) { return i.label || i.cmd; }).join(', ') : (a.r || []).join(', ')) + '.');
    if (curric) {
      var owned = feats.concat(heights);
      NS.terminal.sys('\x1b[1;33mSpell Mastery is ON\x1b[0m for this assignment' +
        (owned.length ? ', and you START owning: ' + owned.join(', ') + '.' : '.'));
    }
    NS.terminal.sys('Progress shows in  ' + cmd('status') + ' ; hand in the file from the menu\'s  Download History .\n');
    return true;
  }
  // R73: deeds - accomplishments (puzzles/feats) an assignment can require beyond
  // bare command usage. The bq-* hooks fire at each; this records them so the
  // Assignment builder can tick them in the same [PASS] report.
  var DEED_LABELS = {
    puzzle: 'solve a command puzzle', forge: 'forge a blade at a crucible',
    trap: 'disarm a trap', relay: 'assemble the relay fragments',
    trial: 'beat a trial guardian', win: 'win any ending'
  };
  // R116: the base XP a deed is worth (shown in the Quest Log). These are the
  // BASE values the generated scripts pay; the real grant scales with the floor
  // (generator.scaleXp), so the log shows the representative base, not a promise.
  var DEED_REWARD = { puzzle: 35, forge: 30, relay: 35, trial: 25, trap: 0, win: 0 };
  function recordDeed(key) {
    if (!key) return;
    var d = NS.state.session.deeds || (NS.state.session.deeds = {});
    d[key] = (d[key] || 0) + 1;
    NS.state.emit();
  }
  function deedLabel(tok) { var k = tok.replace(/^deed:/, ''); return 'deed: ' + (DEED_LABELS[k] || k); }

  function assignmentReport() {
    var asg = NS.state.session.assignment; if (!asg) return null;
    var hist = (NS.terminal && NS.terminal.getHistory) ? NS.terminal.getHistory() : [];
    var from = Math.min(asg.from || 0, hist.length);
    var used = usedCommandSet(from);
    var win = hist.slice(from);
    var deeds = NS.state.session.deeds || {};
    function shown(tok) {
      if (tok === 'pipe') return win.some(function (l) { return l.charAt(0) !== '#' && l.indexOf('|') >= 0; });
      if (tok === 'redirect') return win.some(function (l) { return l.charAt(0) !== '#' && l.indexOf('>') >= 0; });
      if (tok.indexOf('deed:') === 0) return !!deeds[tok.slice(5)];      // R73: an accomplishment
      return !!used[tok];
    }
    var items = (asg.req || []).map(function (t) { return { cmd: t, label: (t.indexOf('deed:') === 0 ? deedLabel(t) : t), ok: shown(t) }; });
    return { title: asg.title, items: items, done: items.filter(function (i) { return i.ok; }).length, total: items.length };
  }

  // ── R67: guided tutorial ─────────────────────────────────────────────────
  // A tiny scripted dungeon that teaches ls / cd / cat with CHECKS: the player
  // types the real command, it runs for real, and the tutorial advances when the
  // right one is used (terminal.submit calls game.tutorialStep after each line).
  // Skippable with `skip`; shown via the menu (and a one-time boot pointer).
  // R67/R117: each step carries a `match` that BOTH advances the step (tutorialStep)
  // AND gates input (tutorialGate) - so the two never drift. Look/read steps are
  // lenient on the argument; the navigation step must be `cd chamber` (not `cd ..`),
  // so the student cannot wander off the garden path.
  var TUT_STEPS = [
    { cmd: 'ls',  match: /^ls\b/,                intro: 'Step 1 of 4.  Light your torch to see this room:   ' + cmd('ls') },
    { cmd: 'cat', match: /^cat\b/,               intro: 'Step 2 of 4.  Read the scroll at your feet:   ' + cmd('cat scroll.txt') },
    { cmd: 'cd',  match: /^cd\s+chamber(\/|\s|$)/, intro: 'Step 3 of 4.  Walk into the next room:   ' + cmd('cd chamber') },
    { cmd: 'cat', match: /^cat\b/,               intro: 'Step 4 of 4.  Read what waits there:   ' + cmd('cat scroll.txt') }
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
    NS.state.session.assignment = null; NS.state.session.deeds = {};   // R64/R73
    statsBegin();
    afterLoad(null, true);                       // fresh session + banner
    NS.state.session.tutorial = { step: 0 };     // set AFTER afterLoad (resetSession would clear it)
    try { localStorage.setItem('bashquest.tutorialSeen', '1'); } catch (e) {}
    NS.terminal.sys('\n\x1b[1mGuided Tutorial\x1b[0m  -  follow the steps; type  ' + cmd('skip') + '  to leave.');
    NS.terminal.sys(TUT_STEPS[0].intro);
  }
  function tutorialActive() { return !!NS.state.session.tutorial; }
  // R117: called by terminal.submit BEFORE the line runs. Returns whether to LET the
  // line through; while a tutorial is active it allows ONLY the current step's
  // expected command (and `skip`), blocking everything else with a nudge so the
  // student is held to ls -> cat scroll.txt -> cd chamber -> cat scroll.txt.
  function tutorialGate(line) {
    var T = NS.state.session.tutorial; if (!T) return true;     // not in a tutorial: allow everything
    if (/^\s*skip\s*$/i.test(line)) { tutEnd(true); return false; }   // skip ENDS it (don't run "skip" as a command)
    var want = TUT_STEPS[T.step]; if (!want) return true;
    if (want.match.test((line || '').trim())) return true;      // the expected command: let it through (tutorialStep advances)
    NS.terminal.sys('\x1b[1;33mTutorial:\x1b[0m stay on the path for now -  ' + want.intro +
      '\n   (or type  ' + cmd('skip') + '  to leave the tutorial.)');
    return false;
  }
  function tutorialStep(line) {
    var T = NS.state.session.tutorial; if (!T) return;
    if (/^\s*skip\s*$/i.test(line)) { tutEnd(true); return; }
    var want = TUT_STEPS[T.step]; if (!want) return;
    if (!want.match.test((line || '').trim())) return;          // not the expected command: wait (the gate already blocked it)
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
  function bannerBossRush(clearScreen) {   // R104
    if (clearScreen && NS.terminal) NS.terminal.clear();
    NS.terminal.banner(ASCII_BANNER);
    NS.terminal.sys('\x1b[1mBOSS RUSH\x1b[0m - ' + ((current.meta && current.meta.arenas) || 11) + ' realms, ' + ((current.meta && current.meta.arenas) || 11) + ' champions, no maze and no mercy.');
    NS.terminal.sys('You enter as a seasoned champion (see  ' + cmd('status') + ' ).');
    NS.terminal.sys('Read the gauntlet:  ' + cmd('cat scroll.txt') + ' , then descend:  ' + cmd('cd arena-01') + ' . (Type  ' + cmd('help') + '  any time.)\n');
  }
  function showBanner(clearScreen) {
    if (current.totality) bannerTotality(current.meta, clearScreen);
    else if (current.bossRush) bannerBossRush(clearScreen);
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
  // `ll` reveals dotfiles (`-a`) whenever `-a` is available: outside Spell
  // Mastery (always free) or once the `ls -a` heightening is bought. Otherwise
  // it falls back to the free `ls -lh`. Called on load, on a live SM flip, and
  // when the heightening is purchased (builtins bq-heighten).
  function refreshLlAlias() {
    var S = NS.state.session;
    var aAvail = !S.gated || !!(S.heightenings && S.heightenings['ls:a']);
    S.aliases.ll = aAvail ? 'ls -alh' : 'ls -lh';
  }
  function setMastery(on) {
    current.mastery = !!on;
    NS.state.session.gated = !!on;
    NS.state.session.env.MASTERY = on ? '1' : '';
    refreshLlAlias();   // keep `ll` mastery/heightening-aware on a LIVE flip too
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
    clearAfflictions();         // R58/R59: no poison/trap ticks survive a load
    stopRespawn();              // R89: pause the respawn tick across the load churn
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
    // R109: the worn body slots, empty each delve (R110 magic items fill them).
    NS.state.session.slots = freshSlots();
    NS.state.session.blackMarketBought = {};   // R111: black-market stock restocks each delve
    // R42/R43: Spell-Mastery mode is a per-dungeon opt-in. When on, the
    // adventurer starts knowing the FREE tier only (bare commands + `;`) and
    // buys metamagic feats / command heightenings at shops. $MASTERY lets the
    // shop script reveal that section.
    NS.state.session.gated = !!current.mastery;
    NS.state.session.feats = {};
    NS.state.session.heightenings = {};
    NS.state.session.sudoer = false;
    NS.state.session.env.MASTERY = current.mastery ? '1' : '';
    // R81: the themed hostname (greenwood / ravenmoor / ...); catacombs for the
    // starter, Totality, and the default theme. Drives the prompt + who/uname.
    NS.state.session.env.HOSTNAME = (current.random && current.meta && current.meta.host) ? current.meta.host : 'catacombs';
    // Mastery-aware `ll`: it uses `-a` (reveal dotfiles) WHENEVER `-a` is
    // available - outside Spell Mastery (always free) OR once the `ls -a`
    // heightening is owned. While `-a` is still an earned switch it falls back to
    // `ls -lh`. Re-applied each load + whenever ls:a is bought / SM is toggled.
    refreshLlAlias();
    // R66: the hint budget scales with the dungeon's depth (deeper = more help).
    NS.state.session.hints = { used: 0, budget: hintBudgetFor(), seen: {} };
    NS.state.session.dangerFloor = 0;   // R55: re-arm under-prepared warnings
    applyClass();                        // R57: the chosen class shapes the fresh start
    applyAbilities();                    // R106: fold the chosen ability modifiers into to-hit / AC / HP / damage
    applyMutators();                     // R100: ascension mutators (Fog/No Shops/Glass Cannon/Permadeath; Double Foes is gen-side)
    if (current.bossRush) applyBossRushLoadout();   // R104: a champion's kit for the gauntlet (survives death-reset)
    applyAssignmentGrants();             // R80: re-grant an assignment's starting curriculum (survives death)
    applyUnlocks();                      // R63: apply persisted unlockable perks
    updateCodeBox();
    updateMasteryBadge();
    if (message) NS.terminal.sys('\n' + message);
    showBanner(clearScreen);
    NS.terminal.refreshPrompt();
    armStats();                          // R62/R70: baseline the stat/sound trackers
    startRespawn();                      // R89: (re)start the respawn engine for this delve
    plantCourier();                      // R103: a fetch-quest courier at the home entrance
    buildTruePath();                     // R115: map the descent path (scout-quest targets)
    seedStartQuests();                   // R115: the per-delve seeded quests (re-seeded on a death-reset too)
    // R102: a short per-theme entry cue on a FRESH load (clearScreen), not a death-reset.
    if (clearScreen && NS.theme && NS.theme.playThemeCue && NS.generator && NS.generator.THEMES) {
      var tk = (NS.generator.THEMES[current.theme || 0] || {}).key;
      if (tk) NS.theme.playThemeCue(tk);
    }
    // R54: dev mode (?dev=1 / bq-cheat on) PERSISTS across a New Quest (state.reset
    // keeps session.dev), but the only confirmation used to print once at boot - so
    // a New Quest looked like it reset it. Reprint the reminder on every FRESH load
    // (clearScreen, not a death-reset) while dev is active, so its persistence shows.
    if (clearScreen && NS.state.session.dev) {
      NS.terminal.sys('\x1b[1;35m[dev mode]\x1b[0m  cheat console active - type  \x1b[1;33mbq-cheat help\x1b[0m  for options, or  \x1b[1;33mman bq-cheat\x1b[0m');
    }
    if (NS.hud) NS.hud.render();
    NS.terminal.focus();
  }

  // ── dungeon switching ──────────────────────────────────────────────────
  // $SHELL death / Restart: re-seed the CURRENT dungeon (random or starter).
  function reset(message, clearScreen) {
    statDeath();                                                  // R62: count the death
    var msg = deathReport() + (message ? '\n' + message : '');    // run summary on the death banner
    var mode = current.deathMode || 'classic';
    // Hardcore: the run is OVER - the whole dungeon is discarded and a fresh
    // one (same settings, new seed) is rolled. Starter/TM fall back to classic.
    if (mode === 'hardcore' && current.random && current.optsUsed) {
      var o = current.optsUsed, fresh = {};
      for (var k in o) fresh[k] = o[k];
      delete fresh.seed;                                          // a NEW maze
      discardResume(current.code);                                // R147: this run is over, so is its resume record
      newRandom(fresh);
      NS.terminal.sys('\n' + msg);
      NS.terminal.sys('\x1b[1;31mHARDCORE:\x1b[0m the catacombs collapse behind you. A NEW dungeon has been rolled.');
      return;
    }
    NS.vfs.reseed();
    // R141: in Totality Mode the reseed just restored the sudo charm to its ORIGINAL
    // stash (current.tmSudoHome), which the player has already memorised. Move it to
    // a fresh stash + re-point /etc/motd, so a respawn must re-find it. current.meta
    // (a.k.a. gen.meta) is updated so tmInfo / the seedStartQuests "find the charm"
    // target track the new spot. A fresh seed each death varies the destination.
    if (current.totality && current.tmSudoHome && NS.generator.relocateTmSudo) {
      var nuRoom = NS.generator.relocateTmSudo(current.tmSudoHome, Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
      if (current.meta) { current.meta.sudoRoom = nuRoom; current.meta.sudoExe = nuRoom + '/sudo'; }
    }
    if (mode === 'merciful' && lastVitals) {
      // R49(d): a "downed" state - back to the entrance, HP restored, but the
      // pack/gold/XP/spells from the last healthy moment are KEPT.
      var v = lastVitals;
      afterLoad(msg + '\n\x1b[33mMERCIFUL RULES: you wake at the entrance with your gear, gold, and learning intact.\x1b[0m', !!clearScreen);
      var S = NS.state.session, e = S.env;
      for (var ek in v.env) e[ek] = v.env[ek];
      e.HP = e.MAXHP;                                             // restored, not punished
      S.spells = cloneMap(v.spells); S.potions = cloneMap(v.potions);
      S.feats = cloneMap(v.feats); S.heightenings = cloneMap(v.heightenings);
      S.groups = cloneMap(v.groups); S.sudoer = v.sudoer;
      S.slots = cloneMap(v.slots || {});                           // R109/R110: worn body slots + their bonuses ride a merciful revive
      S.enchants = cloneMap(v.enchants || {});                     // R129: gear-drop enchantments survive a merciful revive too
      NS.state.emit();
      if (NS.hud) NS.hud.render();
      return;
    }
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
    current = { random: false, starter: true, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false, cls: 'adventurer', deathMode: 'classic' };
    NS.vfs.seed(starterEntries);
    NS.state.session.assignment = null;   // R64: the starter is not an assignment
    NS.state.session.deeds = {};          // R73: deeds are per-delve
    NS.state.session.realmStack = [];     // R82: leave any ssh realms
    statsBegin();                 // R62: a fresh run
    afterLoad(null, true);
  }
  // R104: Boss Rush - the themed champions back-to-back, no maze. A fixed
  // champion's loadout (applied in afterLoad so it survives a death-reset) makes
  // it a pure fight. A death restarts the gauntlet (the seeded tree is pristine).
  function startBossRush() {
    var seed = (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    var gen = NS.generator.bossRush(seed);
    NS.vfs.seed(gen.entries);
    current = { random: false, bossRush: true, seed: seed, meta: gen.meta, code: null, diffName: 'Boss Rush', hp: 0, users: null, mastery: false, cls: 'adventurer', deathMode: 'classic' };
    NS.state.session.assignment = null;
    NS.state.session.deeds = {};
    NS.state.session.realmStack = [];
    statsBegin();
    afterLoad(null, true);
  }
  function applyBossRushLoadout() {     // a champion's kit for the gauntlet
    var e = NS.state.session.env;
    e.MAXHP = '130'; e.HP = '130'; e.LVL = '10'; e.XP = '4500';
    e.WEAPON = 'two-handed-sword'; e.WDICE = '4'; e.WSIDES = '4'; e.WBONUS = '2'; e.WHIT = '2';
    e.ARMOR = 'plate'; e.AARM = '8'; e.ATK = '6'; e.DMGBON = '2';
    if (NS.builtins && NS.builtins.recomputeAC) NS.builtins.recomputeAC(e);
    e.I = 'healing-flask,healing-flask,' + (e.I || '');
    NS.state.session.potions = NS.state.session.potions || {};
    NS.state.session.potions['healing-flask'] = { hp: 30, harmful: false, msg: 'You uncork the healing flask; warmth floods back.' };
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
      mastery: !!opts.mastery,      // R42/R43: gate command power at shops this delve
      gameMode: opts.gameMode || 'guru',   // Game Mode: how deep the challenges go (guru = full gamut, the legacy default)
      theme: opts.theme | 0,        // R81: vocabulary theme (0 = catacombs)
      tricks: !!opts.tricks,        // R99: opt-in trick monsters (gated; OFF = byte-identical)
      blackMarket: !!opts.blackMarket,  // R111: opt-in black market (gated; OFF = byte-identical)
      monsterAbilities: !!opts.monsterAbilities,   // R145: opt-in ability-driven combat + ranged foes (gated; OFF = byte-identical)
      doubleFoes: !!(opts.mutators && opts.mutators.doubleFoes)   // R100: the one gen-side mutator (OFF = byte-identical)
    };
    var gen = NS.generator.generate(seed, cfg);
    NS.vfs.seed(gen.entries);
    current = {
      random: true, seed: gen.meta.seed, meta: gen.meta,
      code: NS.share.encode(cfg), diffName: lv ? lv.name : 'Custom', hp: cfg.hp,
      preset: cfg.preset,             // R92: shop economy keys off this

      users: gen.meta.users || null,  // R24: credential store for this dungeon's gates
      mastery: !!opts.mastery,        // R42/R43: Spell-Mastery mode for this delve
      gameMode: cfg.gameMode,         // Game Mode rides the code (decode -> opts.gameMode)
      theme: cfg.theme,               // R81: vocabulary theme rides the code
      fair: !!opts.fair,              // R63: a reproducible start (code/daily) skips unlock perks
      cls: opts.cls || 'adventurer',  // R57: the chosen class
      abilities: opts.abilities || null,   // R106: chosen ability scores (null = default all-10); re-applied each delve in afterLoad
      startGold: lv ? lv.startGold : (opts.startGold != null ? opts.startGold : 20),   // R91: per-preset opening purse
      respawn: !!opts.respawn,        // R89: opt-in random/respawning monsters
      tricks: !!opts.tricks,          // R99: opt-in trick monsters
      blackMarket: !!opts.blackMarket,   // R111: opt-in black market
      monsterAbilities: !!opts.monsterAbilities,   // R145: opt-in ability-driven combat + ranged foes (rides Save/Load + hardcore)
      mutators: cloneMutators(opts.mutators),   // R100: ascension mutators (Fog/No Shops/Glass Cannon/Double Foes/Permadeath)
      daily: !!opts.daily,            // R101: a Daily Challenge run (its best rides the daily leaderboard)
      deathMode: opts.deathMode || 'merciful',   // death rules: classic | merciful | hardcore (MERCIFUL is the default, user 2026-06-12)
      // hardcore death re-rolls with these same settings (a fresh seed):
      optsUsed: { preset: cfg.preset, depth: cfg.depth, dmgScale: cfg.dmgScale, hp: cfg.hp, encScale: cfg.encScale, lootScale: cfg.lootScale, branch: cfg.branch, mastery: !!opts.mastery, gameMode: cfg.gameMode, theme: cfg.theme, tricks: !!opts.tricks, blackMarket: !!opts.blackMarket, monsterAbilities: !!opts.monsterAbilities, mutators: cloneMutators(opts.mutators), fair: !!opts.fair, cls: opts.cls || 'adventurer', abilities: opts.abilities || null, deathMode: opts.deathMode || 'merciful', respawn: !!opts.respawn }
    };
    NS.state.session.assignment = null;   // R64: a new quest ends any assignment
    NS.state.session.deeds = {};          // R73: deeds are per-delve
    NS.state.session.realmStack = [];     // R82: a new quest leaves any ssh realms
    NS.state.session.fetchQuest = null;   // R103: a new quest clears any courier contract
    statsBegin();                     // R62: a fresh run
    afterLoad(null, true);
  }

  // ── R82: SSH portals - travel to another (themed) realm and back ─────────
  // `ssh` (builtins) calls enterRealm: it pushes the WHOLE current world (tree +
  // pristine + cwd + discovered + the `current` record + the prompt user/host)
  // onto session.realmStack, then generates a deterministic themed realm and
  // drops the player at its entrance. The pack/gold/XP/spells (env + session)
  // RIDE ACROSS untouched - you carry your loot between worlds. `exit`/`logout`
  // pops back to the exact world you left. Death in a realm reseeds THAT realm
  // (vfs.seed set its pristine), never the home world, and leaves the stack.
  var REALMS = {
    'greenwood.realm': { theme: 1, preset: 'normal' },
    'glamoure.realm':  { theme: 2, preset: 'hard' },
    'ravenmoor.realm': { theme: 3, preset: 'hard' },
    'perdition.realm': { theme: 4, preset: 'brutal' }
  };
  function realmList() { return Object.keys(REALMS); }
  function realmDepth() { var S = NS.state.session; return (S.realmStack && S.realmStack.length) || 0; }
  function realmSeed(host) {                 // deterministic per (home seed, host)
    var h = ((current.seed >>> 0) ^ 0x5bd1e995) >>> 0;
    for (var i = 0; i < host.length; i++) h = (((h << 5) - h) + host.charCodeAt(i)) >>> 0;
    return h >>> 0;
  }
  function enterRealm(host, user) {
    var r = REALMS[host]; if (!r || !current.random || current.totality) return false;
    autosave();                              // R147: realms never autosave, so record home as you leave it
    var S = NS.state.session;
    if (!S.realmStack) S.realmStack = [];
    clearAfflictions(); stopRespawn();       // nothing carries across the wire but YOU
    S.realmStack.push({ vfs: NS.vfs.snapshot(), cwd: S.cwd, discovered: cloneMap(discovered),
      current: current, user: S.env.USER, host: S.env.HOSTNAME, users: cloneMap(S.users || {}) });
    if (user) S.env.USER = user;             // user@host in the prompt for the realm
    var lv = NS.share.level(r.preset), seed = realmSeed(host);
    var cfg = { seed: seed, preset: r.preset, depth: lv.depth, dmgScale: lv.dmgScale, hp: lv.hp,
      encScale: lv.encScale, lootScale: lv.lootScale, branch: lv.branch, mastery: !!current.mastery,
      gameMode: current.gameMode || 'guru', theme: r.theme };
    var gen = NS.generator.generate(seed, cfg);
    NS.vfs.seed(gen.entries);                 // realm tree + its own pristine
    current = { random: true, realm: host, seed: gen.meta.seed, meta: gen.meta, code: NS.share.encode(cfg),
      diffName: lv.name, hp: cfg.hp, preset: cfg.preset, users: gen.meta.users || null,
      mastery: !!current.mastery, gameMode: cfg.gameMode, theme: cfg.theme, fair: true,
      cls: current.cls, abilities: current.abilities || null, deathMode: current.deathMode || 'merciful', startGold: 0, respawn: false };
    S.users = cloneMap(gen.meta.users || {});
    discovered = {}; visit(NS.state.ENTRANCE); NS.state.setCwd(NS.state.ENTRANCE);
    S.env.HOSTNAME = gen.meta.host;
    // R103: if this is the courier's target realm and you have not got the relic
    // yet, lay it at the realm entrance (a one-grab pickup to carry home).
    if (S.fetchQuest && host === S.fetchQuest.realm && invList().indexOf(S.fetchQuest.relic) < 0) {
      NS.vfs.writeFile(NS.state.ENTRANCE + '/' + S.fetchQuest.relic,
        '#!/bin/bash\necho "You lift the ' + S.fetchQuest.relic + ' - the courier\'s prize. Carry it home."\nexport I="' + S.fetchQuest.relic + ',$I"\nrm -f "$0"\n', { exec: true });
    }
    NS.state.session.dangerFloor = 0;         // R55: re-arm the realm's caution band
    updateCodeBox(); updateMasteryBadge();
    if (NS.terminal) NS.terminal.refreshPrompt();
    if (NS.hud) NS.hud.render();
    NS.state.emit();
    return true;
  }
  function exitRealm() {
    var S = NS.state.session;
    if (!S.realmStack || !S.realmStack.length) return false;
    clearAfflictions(); stopRespawn();
    var snap = S.realmStack.pop();
    NS.vfs.restore(snap.vfs);
    current = snap.current; discovered = snap.discovered;
    S.users = snap.users; S.cwd = snap.cwd; NS.state.setCwd(snap.cwd);
    S.env.HOSTNAME = snap.host || ((current.meta && current.meta.host) || 'catacombs');
    if (snap.user != null) S.env.USER = snap.user; else delete S.env.USER;
    updateCodeBox(); updateMasteryBadge();
    startRespawn();                           // re-arm the home world's respawn engine
    if (NS.terminal) NS.terminal.refreshPrompt();
    if (NS.hud) NS.hud.render();
    NS.state.emit();
    return true;
  }

  // ── R103: SSH fetch-quests - a courier at the home entrance sends you to a
  // realm to retrieve a relic, then deliver it home for gold. Builds on R82
  // (the relic rides home in your pack across the ssh return). All state is in
  // `session.fetchQuest = {realm, relic}` (+ a `fetchCount` for escalating pay).
  var FETCH_RELICS = ['rusted-cipher', 'star-shard', 'black-ledger', 'sealed-writ', 'cracked-lens', 'iron-sigil'];
  function invList() { return String(NS.state.session.env.I || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean); }
  function plantCourier() {       // a courier NPC at the HOME entrance (not a realm, not TM)
    if (!current.random || current.totality || current.realm || !realmList().length) return;
    NS.vfs.writeFile(NS.state.ENTRANCE + '/courier', '#!/bin/bash\nbq-courier\n', { exec: true });
  }
  function fetchQuestAct(ctx) {
    var S = NS.state.session, fq = S.fetchQuest, realms = realmList();
    if (!realms.length) { ctx.io.write('The courier shrugs - no routes lead out from here.\n'); return 0; }
    if (fq && invList().indexOf(fq.relic) >= 0) {                  // deliver
      var reward = 60 + (S.fetchCount || 0) * 25;
      ctx.env.GOLD = String((parseInt(ctx.env.GOLD, 10) || 0) + reward);
      ctx.env.I = invList().filter(function (x) { return x !== fq.relic; }).join(',');   // hand over ONE relic
      S.fetchQuest = null; S.fetchCount = (S.fetchCount || 0) + 1;
      ctx.io.write('\x1b[1;32mYou hand the ' + fq.relic + ' to the courier.\x1b[0m It counts out ' + reward + ' gold. "Clean run. Come back for another."\n');
      NS.state.emit();
      return 0;
    }
    if (fq) {                                                      // remind
      ctx.io.write('The courier taps the contract: "The \x1b[1;33m' + fq.relic + '\x1b[0m from \x1b[1;36m' + fq.realm + '\x1b[0m, remember."  ' + cmd('ssh adventurer@' + fq.realm) + '\n' +
        '\x1b[2m(forgotten the wayfarers\' pass? ' + '\x1b[0m' + cmd('man ssh') + '\x1b[2m - it is  wayfarer .)\x1b[0m\n');
      return 0;
    }
    var realm = realms[Math.floor(Math.random() * realms.length)], relic = FETCH_RELICS[Math.floor(Math.random() * FETCH_RELICS.length)];
    S.fetchQuest = { realm: realm, relic: relic };
    ctx.io.write('The courier presses a contract on you: "Fetch the \x1b[1;33m' + relic + '\x1b[0m from \x1b[1;36m' + realm + '\x1b[0m - there is gold in it."\n' +
      '  ' + cmd('ssh adventurer@' + realm) + '  to travel (the wayfarers\' pass is  \x1b[1;33mwayfarer\x1b[0m ; ' + cmd('man ssh') + ' ), grab the relic, then  ' + cmd('exit') + '  home and run  ' + cmd('./courier') + '  again.\n');
    return 0;
  }

  // ── R44: Totality Mode (new-game-plus) ───────────────────────────────────
  // Burst the dungeon open into a full (small) Ubuntu world that still CONTAINS
  // the delve as ~/entrance. This is new-game-plus: the player KEEPS their hard-
  // won env (gear, gold, XP, level) and is fully healed as they cross over. The
  // cd-seal lifts (session.totality), so `cd /` and the wider system open up.
  // The world is a pure function of the seed and these fixed settings, which is
  // what lets an R148 resume rebuild the exact world the run started in.
  var TM_GEN_OPTS = { preset: 'normal', depth: 7, dmgScale: 1, branch: 0.3, encScale: 1, lootScale: 1 };
  function enterTotality() {
    var seed = (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0);
    var keepCls = current.cls || 'adventurer';
    var keepAbil = current.abilities || null;    // R106: NG+ keeps the ability build   // R57: NG+ keeps the class
    var keepMastery = !!NS.state.session.gated;  // R138: TM has NO effect on Spell Mastery - preserve the player's live setting
    var gen = NS.generator.totality(seed, TM_GEN_OPTS);
    NS.vfs.seed(gen.entries);
    clearAfflictions();                          // R58/R59: a clean crossing
    current = {
      random: false, totality: true, seed: seed, meta: gen.meta, code: null,
      diffName: 'Totality', hp: 0, users: gen.meta.users || null, mastery: keepMastery,
      homeRoom: gen.meta.homeRoom, homeDir: gen.meta.home, rootpw: gen.meta.rootpw,
      tmSudoHome: gen.meta.sudoRoom,   // R141: the ORIGINAL sudo stash - the stable anchor a reseed restores to (relocateTmSudo moves it away on each death)
      cls: keepCls, abilities: keepAbil, deathMode: 'classic'
    };
    var s = NS.state.session;
    s.totality = true;
    s.realmStack = [];     // R82: crossing into Totality leaves any ssh realms
    s.user = 'adventurer'; s.userStack = [];
    s.users = cloneMap(gen.meta.users || {});
    if (!s.spells) { var sp = {}; BASIC_SPELLS.forEach(function (x) { sp[x] = true; }); s.spells = sp; }
    s.env.HOME = gen.meta.home;
    var mh = parseInt(s.env.MAXHP, 10) || 10; s.env.HP = String(mh);   // full heal on crossing over
    s.hints = { used: 0, budget: 5, seen: {} }; s.dangerFloor = 0;   // R66/R55: fresh for TM
    s.assignment = null; s.deeds = {};                              // R64/R73: a fresh NG+ run
    // R138: Totality has NO effect on Spell Mastery EITHER WAY - it does not force
    // SM off (or on). It only PRESERVES the player's live setting: `gated`/`feats`/
    // `heightenings` ride across untouched, and current.mastery mirrors `gated`, so
    // a TM death-reset (`afterLoad` -> gated = current.mastery) keeps it the SAME -
    // never auto-enabling SM the player did not turn on (the reported bug).
    s.gated = keepMastery; s.env.MASTERY = keepMastery ? '1' : '';
    discovered = {};
    visit(gen.meta.homeRoom);
    NS.state.setCwd(gen.meta.homeRoom);      // drop at ~/entrance
    statsBegin();                            // R62: TM is a fresh run (keeps gear, new stats)
    seedStartQuests();                       // R115: TM breadcrumb quests (find the sudo charm)
    updateCodeBox();
    refreshLlAlias(); updateMasteryBadge();   // R138: reflect the PRESERVED SM state in the `ll` alias + the SM badge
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
    // R133: the WEAPON name + dice ride the Damage line now (moved off Attack, which
    // is the pure to-hit number). DMG = NdM + WBONUS + $DMGBON (the governing ability
    // mod: STR melee / DEX ranged, plus any worn-item dmg).
    var wpnName = e.WEAPON ? tc(e.WEAPON) + ' ' : 'Unarmed ';
    var dice = (e.WDICE || 1) + 'd' + (e.WSIDES || 3);
    var dmgBon = (parseInt(e.WBONUS, 10) || 0) + (parseInt(e.DMGBON, 10) || 0);
    var dmgAbl = e.WRANGED === '1' ? 'DEX' : 'STR';
    var arm = e.ARMOR ? '  (' + tc(e.ARMOR) + (e.SHIELD ? ' + ' + tc(e.SHIELD) : '') + ')' : (e.SHIELD ? '  (' + tc(e.SHIELD) + ')' : '');
    ctx.io.write('\x1b[1m-- Adventurer --\x1b[0m\n');
    ctx.io.write('  Name:      ' + (e.USER || 'adventurer') + (e.TITLE ? '  \x1b[1;33mthe ' + e.TITLE + '\x1b[0m' : '') + '\n');   // R63 title
    ctx.io.write('  Class:     ' + (e.CLASS || 'Adventurer') + '\n');   // R57
    ctx.io.write('  Level:     ' + (parseInt(e.LVL, 10) || 1) + '   (' + (parseInt(e.XP, 10) || 0) + ' XP)\n');   // R39
    ctx.io.write('  HP:        ' + (hp == null ? 'unharmed (no HP set yet)' : hp + ' / ' + (parseInt(e.MAXHP, 10) || hp)) + '\n');
    ctx.io.write('  Attack:    +' + atk + ' to hit\n');   // R36/R37/R39
    ctx.io.write('  Damage:    ' + wpnName + dice + (dmgBon >= 0 ? '+' + dmgBon : dmgBon) + ' per hit  (' + dmgAbl + ')\n');   // R133: weapon + damage
    ctx.io.write('  AC:        ' + (parseInt(e.AC, 10) || 10) + arm + '\n');             // R36/R38
    // R106: the six D20 ability scores with their modifiers (STR/DEX/CON drive
    // combat; INT/WIS/CHA are carried for saving throws).
    ctx.io.write('  Abilities: ' + NS.util.ABILITY_KEYS.map(function (k) {
      var m = NS.util.abilityMod(e[k]);
      return k + ' ' + (parseInt(e[k], 10) || 10) + ' (' + (m >= 0 ? '+' : '') + m + ')';
    }).join('  ') + '\n');
    // R109: equipment - the held items + filled body slots, then the open ones.
    var filled = [], open = [];
    BODY_SLOTS.forEach(function (sl) {
      var occ = slotOccupant(sl.key);
      if (occ) filled.push(sl.label + ' ' + tc(occ));
      else if (sl.src === 'slot') open.push(sl.label.toLowerCase());
    });
    ctx.io.write('  Gear:      ' + (filled.length ? filled.join(', ') : '(nothing equipped)') + '\n');
    if (open.length) ctx.io.write('             ' + open.length + ' open slot' + (open.length === 1 ? '' : 's') + ': ' + open.join(', ') + '\n');
    // R107: saving-throw bonuses (d20 + this when something tries to harm you).
    ctx.io.write('  Saves:     ' + NS.util.ABILITY_KEYS.map(function (k) {
      var b = saveBonus(k); return k + ' ' + (b >= 0 ? '+' : '') + b;
    }).join('  ') + '\n');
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
    // R58/R59: anything gnawing at you right now.
    var affl = afflictionList();
    if (affl.length) ctx.io.write('  Afflicted: \x1b[1;31m' + affl.map(function (a) { return a.room ? a.label + ' (this room - disarm or flee!)' : a.label + ' (' + a.left + ' tick' + (a.left === 1 ? '' : 's') + ' left)'; }).join('; ') + '\x1b[0m\n');
    // R64: assignment progress.
    var rep = assignmentReport();
    if (rep) ctx.io.write('  Assignment: ' + rep.title + ' - ' + rep.done + ' / ' + rep.total + ' demonstrated' + (rep.done < rep.total ? '   (missing: ' + rep.items.filter(function (i) { return !i.ok; }).map(function (i) { return i.label || i.cmd; }).join(', ') + ')' : '   \x1b[1;32mCOMPLETE\x1b[0m') + '\n');
    if (current.random) {
      ctx.io.write('  Dungeon:   random, ' + (current.diffName || 'Normal') + ', code ' + current.code + '\n');
      ctx.io.write('  Mode:      ' + GAMEMODE_NAMES[current.gameMode || 'guru'] + '\n');   // Game Mode: challenge depth
      if ((current.deathMode || 'classic') !== 'classic') ctx.io.write('  Death:     ' + current.deathMode + '\n');
      // R100: active ascension mutators
      var ML = { fog: 'Fog of War', noShops: 'No Shops', glass: 'Glass Cannon', doubleFoes: 'Double Foes', permadeath: 'Permadeath' };
      var mut = Object.keys(current.mutators || {}).filter(function (k) { return current.mutators[k] && ML[k]; }).map(function (k) { return ML[k]; });
      if (mut.length) ctx.io.write('  Mutators:  \x1b[1;33m' + mut.join(', ') + '\x1b[0m\n');
      // R89: surface the Roaming Monsters toggle so the player knows whether cleared
      // rooms breed fresh foes (and whether the `cat carcass` respawn warning applies).
      ctx.io.write('  Roaming:   ' + (respawnInfo().on ? '\x1b[1;33mon\x1b[0m - cleared rooms breed fresh foes (raze a carcass to stop it)' : 'off') + '\n');
      // R145: surface the Monster Abilities toggle (STR/DEX drive combat + ranged foes).
      if (current.monsterAbilities) ctx.io.write('  Monsters:  \x1b[1;33mability-driven\x1b[0m - STR hits harder, some strike at range\n');
    }
    return 0;
  }
  // The full character sheet as a modal body - the same data as `status`, laid
  // out as a card (opened by the icon in the HUD stats box). User 2026-06-13.
  function characterSheetHtml() {
    var e = NS.state.session.env, esc = NS.util.escapeHtml, tc = NS.util.titleCase, U = NS.util;
    var hp = NS.state.hp(), inv = NS.state.inventory();
    var atk = (parseInt(e.ATK, 10) || 0) + (parseInt(e.WHIT, 10) || 0);
    var lvl = parseInt(e.LVL, 10) || 1, xp = parseInt(e.XP, 10) || 0;
    // R133: the weapon name + dice ride the Damage vital now (Attack is the to-hit number)
    var csWpn = e.WEAPON ? tc(e.WEAPON) + ' ' : 'Unarmed ';
    var csDice = (e.WDICE || 1) + 'd' + (e.WSIDES || 3), csDmgBon = (parseInt(e.WBONUS, 10) || 0) + (parseInt(e.DMGBON, 10) || 0);
    var csDmgAbl = e.WRANGED === '1' ? 'DEX' : 'STR';
    var armBits = []; if (e.ARMOR) armBits.push(tc(e.ARMOR)); if (e.SHIELD) armBits.push(tc(e.SHIELD));
    var abils = U.ABILITY_KEYS.map(function (k) {
      var sc = parseInt(e[k], 10) || 10, m = U.abilityMod(sc);
      return '<div class="bq-cs-abil"><div class="bq-cs-abil-k">' + k + '</div>' +
        '<div class="bq-cs-abil-v">' + sc + '</div>' +
        '<div class="bq-cs-abil-m">' + (m >= 0 ? '+' : '') + m + '</div></div>';
    }).join('');
    var saves = U.ABILITY_KEYS.map(function (k) {
      var b = saveBonus(k); return '<span class="bq-cs-save">' + k + ' ' + (b >= 0 ? '+' : '') + b + '</span>';
    }).join('');
    var slots = BODY_SLOTS.map(function (sl) {
      var occ = slotOccupant(sl.key);
      return '<div class="bq-cs-slot' + (occ ? ' filled' : '') + '"><span class="bq-cs-slot-k">' + esc(sl.label) + '</span>' +
        '<span class="bq-cs-slot-v">' + (occ ? esc(tc(occ)) : '-') + '</span></div>';
    }).join('');
    var rows = [
      '<div class="bq-cs">',
      '<div class="bq-cs-head"><div class="bq-cs-name">' + esc(e.USER || 'adventurer') +
        (e.TITLE ? ' <span class="bq-cs-title">the ' + esc(e.TITLE) + '</span>' : '') + '</div>',
      '<div class="bq-cs-sub">' + esc(e.CLASS || 'Adventurer') + ' &middot; Level ' + lvl + ' &middot; ' + xp + ' XP &middot; ' + (parseInt(e.GOLD, 10) || 0) + ' GP</div></div>',
      '<div class="bq-cs-vitals">',
        '<div class="bq-cs-vital"><span>HP</span><b>' + (hp == null ? '-' : hp + ' / ' + (parseInt(e.MAXHP, 10) || hp)) + '</b></div>',
        '<div class="bq-cs-vital"><span>AC</span><b>' + (parseInt(e.AC, 10) || 10) + '</b>' + (armBits.length ? '<small>' + esc(armBits.join(' + ')) + '</small>' : '') + '</div>',
        '<div class="bq-cs-vital"><span>Attack</span><b>+' + atk + '</b><small>to hit</small></div>',
        '<div class="bq-cs-vital"><span>Damage</span><b>' + esc(csWpn) + csDice + (csDmgBon >= 0 ? '+' + csDmgBon : csDmgBon) + '</b><small>' + csDmgAbl + ' per hit</small></div>',
      '</div>',
      '<h3 class="bq-cs-h">Abilities</h3><div class="bq-cs-abils">' + abils + '</div>',
      '<h3 class="bq-cs-h">Saving Throws</h3><div class="bq-cs-saves">' + saves + '</div>',
      '<h3 class="bq-cs-h">Equipment</h3><div class="bq-cs-slots">' + slots + '</div>',
      '<h3 class="bq-cs-h">Backpack</h3><div class="bq-cs-pack">' + (inv.length ? inv.map(function (n) { return '<span class="bq-cs-item">' + esc(tc(n)) + '</span>'; }).join('') : '<i>(empty)</i>') + '</div>',
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>',
      '</div>'
    ];
    return rows.join('');
  }
  // ── R113/R114: the quest log. DERIVED on demand from the systems the game
  // already tracks (so it rides Save/Load + the death-reset for free, no parallel
  // store): the core goal, R103 courier fetch-quests, the R64 assignment (R114:
  // an assignment IS a custom quest - its title is the quest name, its required
  // commands/deeds are the objectives), and R73 deeds. Each entry carries a
  // category (Main / Side / Fetch / Assignment / Deed), a size (S/M/L), a done
  // flag (struck through in the UI), and assignment quests also carry objectives.
  var DEED_ORDER = ['puzzle', 'forge', 'trap', 'relay', 'trial', 'win'];

  // ── R115: acquired quests ────────────────────────────────────────────────
  // A real store (session.quests) layered ON TOP of the R113 derived list: the
  // player starts with a couple of seeded quests and GATHERS more as they move
  // (a notice discovered on entering a side room). Each is a serialisable
  // descriptor {id, cat, size, name, note, reward:{xp,gold}, goal, claimed};
  // completion is DERIVED from the goal vs. live state (so it rides Save/Load +
  // the death-reset for free), and the reward is granted ONCE on completion.
  // Goal types are all derivable from state - no event hooks needed:
  //   gold  : $GOLD >= goal.n        rooms : discovered count >= goal.n
  //   visit : goal.target discovered  carry : goal.target in $I
  // The discoverable "scout" quests are computed at RUNTIME from current.meta
  // (no generator change, so every seeded dungeon stays byte-identical) and aim
  // at a real true-path room deeper down, so they complete as you descend.
  var questTrueByFloor = {}, questMaxTrueFloor = 0;   // floor -> true-path room path (built per delve)
  function buildTruePath() {
    questTrueByFloor = {}; questMaxTrueFloor = 0;
    var m = current.meta; if (!m || !m.amuletPath || !m.floorOf) return;
    var segs = m.amuletPath.split('/').filter(Boolean), acc = '';
    for (var i = 0; i < segs.length; i++) {
      acc += '/' + segs[i];
      var f = m.floorOf[acc];
      if (f) { questTrueByFloor[f] = acc; if (f > questMaxTrueFloor) questMaxTrueFloor = f; }
    }
  }
  function questHash(str) { var h = (current.seed >>> 0) ^ 0x9e3779b9; for (var i = 0; i < str.length; i++) h = (((h << 5) - h) + str.charCodeAt(i)) >>> 0; return h >>> 0; }
  function questGoalDone(goal) {
    if (!goal) return false;
    var e = NS.state.session.env;
    if (goal.type === 'gold') return (parseInt(e.GOLD, 10) || 0) >= (goal.n || 0);
    if (goal.type === 'rooms') return discoveredList().length >= (goal.n || 0);
    if (goal.type === 'visit') return !!discovered[goal.target];
    if (goal.type === 'carry') return invList().indexOf(goal.target) >= 0;
    return false;
  }
  function questDone(q) { return !!(q.claimed || questGoalDone(q.goal)); }
  function acquiredQuests() { var q = NS.state.session.quests; return (q && q.length) ? q : []; }
  // Re-seed the per-delve start quests. Called at the end of afterLoad (home
  // mazes + a TM death-reset) and enterTotality. Random realms keep it light (no
  // start quests - they are short side-trips); loadState restores from the save.
  function seedStartQuests() {
    var S = NS.state.session; S.quests = [];
    if (current.totality && current.meta) {
      if (current.meta.sudoRoom) S.quests.push({ id: 'tm-sudo', cat: 'Side', size: 'M',
        name: 'Find the sudo charm to seize root', note: 'cat /etc/motd hints where it lies.',
        reward: { xp: 40 }, goal: { type: 'visit', target: current.meta.sudoRoom }, claimed: false });
      return;
    }
    if (!current.random || current.realm || !current.meta || !current.meta.floorOf) return;
    S.quests.push({ id: 'start-gold', cat: 'Side', size: 'S', name: 'Amass 100 gold from the depths',
      note: 'Loot, plunder, and sell your spoils.', reward: { xp: 30 }, goal: { type: 'gold', n: 100 }, claimed: false });
    S.quests.push({ id: 'start-explore', cat: 'Side', size: 'S', name: 'Explore 8 rooms of the catacombs',
      note: 'Wander the dark and map it.', reward: { xp: 25 }, goal: { type: 'rooms', n: 8 }, claimed: false });
    buildTruePath();
  }
  // A deeper true-path room to scout (two floors down, never the amulet floor so
  // it does not duplicate the Main goal). Returns null if there is nothing deeper.
  function deeperScoutTarget(fromFloor) {
    var want = Math.min(fromFloor + 2, questMaxTrueFloor - 1);
    if (want <= fromFloor) return null;
    return questTrueByFloor[want] || null;
  }
  // Discover a scout quest on entering a side room (deterministic per seed+room,
  // so it is stable across re-entry and Save/Load). Home random mazes only.
  function discoverQuestAt(path, ctx) {
    if (!current.random || current.totality || current.realm) return;
    var m = current.meta; if (!m || !m.floorOf || !m.floorOf[path]) return;
    if (questTrueByFloor[m.floorOf[path]] === path) return;   // not on the descent itself
    var S = NS.state.session, qid = 'scout-' + path;
    var scouts = acquiredQuests().filter(function (q) { return q.id.indexOf('scout-') === 0; });
    if (scouts.length >= 4) return;                            // cap the breadcrumbs
    for (var i = 0; i < S.quests.length; i++) if (S.quests[i].id === qid) return;   // offered already
    if ((questHash(path) % 100) >= 35) return;                // ~1 in 3 side rooms carries a notice
    var target = deeperScoutTarget(m.floorOf[path]); if (!target) return;
    var tName = target.split('/').pop();
    var q = { id: qid, cat: 'Side', size: 'S', name: 'Scout the ' + tName + ' deeper down',
      note: 'A scrawled notice names a room below.', reward: { xp: 20 }, goal: { type: 'visit', target: target }, claimed: false };
    S.quests.push(q);
    var w = (ctx && ctx.io) ? ctx.io.write : (NS.terminal ? NS.terminal.write : null);
    if (w) w('\n\x1b[1;36mYou find a notice pinned to the wall.\x1b[0m  New quest: \x1b[1m' + q.name + '\x1b[0m   (' + cmd('quest') + ')\n');
    if (NS.hud) NS.hud.render();
  }
  // Complete + reward any acquired quest whose goal is now met. Called from
  // onEnter (which carries a real ctx), so XP/gold are awarded the moment you
  // step into the next room after meeting the goal.
  function checkQuests(ctx) {
    var quests = acquiredQuests(); if (!quests.length) return;
    // Fall back to the canonical session env / a no-op writer so a partial ctx
    // (e.g. a programmatic onEnter) cannot break the award path. ctx.env in a
    // real interactive cd IS the session env, so awards persist either way.
    var env = (ctx && ctx.env) || NS.state.session.env;
    var w = (ctx && ctx.io && ctx.io.write) ? ctx.io.write : (NS.terminal ? NS.terminal.write : function () {});
    var awardCtx = { env: env, io: { write: w } };
    var changed = false;
    for (var i = 0; i < quests.length; i++) {
      var q = quests[i];
      if (q.claimed || !questGoalDone(q.goal)) continue;
      q.claimed = true; changed = true;
      var gold = (q.reward && q.reward.gold) || 0, xp = (q.reward && q.reward.xp) || 0;
      if (gold) env.GOLD = String((parseInt(env.GOLD, 10) || 0) + gold);
      w('\n\x1b[1;32mQuest complete:\x1b[0m \x1b[1m' + q.name + '\x1b[0m' +
        (gold ? '   \x1b[1;33m+' + gold + ' gold\x1b[0m' : '') + '\n');
      if (xp && NS.builtins && NS.builtins.table && NS.builtins.table['bq-xp']) NS.builtins.table['bq-xp'](awardCtx, [String(xp)]);
    }
    if (changed) { NS.state.emit(); if (NS.hud) NS.hud.render(); }
  }

  function questLog() {
    var S = NS.state.session, out = [];
    var carried = invList();
    function has(n) { return carried.indexOf(n) >= 0; }
    // 1) the core goal of THIS delve (the Main quest). R116: the Main reward is
    //    the win itself (no flat XP) except the Boss Rush gauntlet, which pays out.
    if (current.totality) {
      out.push({ cat: 'Main', size: 'L', name: 'Claim the Sword of Root from /root', done: has('sword-of-root') });
    } else if (current.bossRush) {
      var floors = (current.meta && current.meta.floors) || 1;
      out.push({ cat: 'Main', size: 'L', name: 'Defeat every realm champion in the gauntlet', done: false, reward: { xp: 1500 + floors * 200 } });
    } else {
      out.push({ cat: 'Main', size: 'L', name: 'Recover the Amulet of Bash and escape up the stairs',
        done: has('amulet'), note: has('amulet') ? 'amulet in hand - now climb to the stairs' : '' });
    }
    // 2) R103 courier fetch-quest (Side errand). Active one + a tally of delivered.
    //    R116: the courier pays escalating GOLD, not XP.
    if (S.fetchQuest) {
      var ready = has(S.fetchQuest.relic);
      out.push({ cat: 'Fetch', size: 'M', name: 'Courier: bring the ' + S.fetchQuest.relic + ' home from ' + S.fetchQuest.realm,
        done: false, reward: { gold: 60 + (S.fetchCount || 0) * 25 },
        note: ready ? 'relic in your pack - run ./courier at the entrance to deliver' : 'ssh adventurer@' + S.fetchQuest.realm });
    }
    if (S.fetchCount) {
      out.push({ cat: 'Fetch', size: 'S', name: 'Courier contracts delivered: ' + S.fetchCount, done: true });
    }
    // 3) R64/R114 the assignment, modelled as a custom quest with objectives
    //    (a grading artifact - no XP/gold reward).
    var rep = assignmentReport();
    if (rep) {
      out.push({ cat: 'Assignment', size: rep.total <= 2 ? 'S' : (rep.total <= 5 ? 'M' : 'L'),
        name: rep.title, custom: true, done: rep.total > 0 && rep.done >= rep.total,
        note: rep.done + ' / ' + rep.total + ' objectives',
        objectives: rep.items.map(function (i) { return { name: i.label || i.cmd, done: i.ok }; }) });
    }
    // 4) R115 acquired quests (seeded start quests + discovered scouts). These
    //    carry their OWN reward (granted once on completion by checkQuests).
    acquiredQuests().forEach(function (q) {
      out.push({ cat: q.cat || 'Side', size: q.size || 'S', name: q.name, done: questDone(q),
        note: q.note || '', reward: q.reward });
    });
    // 5) R73 deeds - optional side accomplishments for this delve. R116: each
    //    deed carries the base XP its task pays (the real grant scales by floor).
    var deeds = S.deeds || {};
    DEED_ORDER.forEach(function (k) {
      out.push({ cat: 'Deed', size: 'S', name: (DEED_LABELS[k] || k).replace(/^./, function (c) { return c.toUpperCase(); }),
        done: !!deeds[k], reward: DEED_REWARD[k] ? { xp: DEED_REWARD[k] } : null });
    });
    return out;
  }
  // R116: format a quest's reward as a compact chip ("+40 XP", "+30 gold").
  function questRewardText(r) {
    if (!r) return '';
    var parts = [];
    if (r.xp) parts.push('+' + r.xp + ' XP');
    if (r.gold) parts.push('+' + r.gold + ' gold');
    return parts.join('  ');
  }
  function questLogHtml() {
    var esc = NS.util.escapeHtml, quests = questLog();
    var active = quests.filter(function (q) { return !q.done; }).length;
    function catClass(c) { return 'bq-quest-cat-' + c.toLowerCase(); }
    var rows = quests.map(function (q) {
      var objs = '';
      if (q.objectives && q.objectives.length) {
        objs = '<ul class="bq-quest-objs">' + q.objectives.map(function (o) {
          return '<li class="' + (o.done ? 'is-done' : '') + '">' + esc(o.name) + '</li>';
        }).join('') + '</ul>';
      }
      var rwd = questRewardText(q.reward);   // R116: what the quest is worth
      return '<div class="bq-quest-item' + (q.done ? ' is-done' : '') + '">' +
        '<span class="bq-quest-cat ' + catClass(q.cat) + '">' + esc(q.cat) + '</span>' +
        '<span class="bq-quest-size" title="effort">' + esc(q.size) + '</span>' +
        '<span class="bq-quest-name">' + esc(q.name) +
          (q.custom ? ' <span class="bq-quest-tag">custom</span>' : '') +
          (q.note ? '<small class="bq-quest-note">' + esc(q.note) + '</small>' : '') +
        '</span>' +
        (rwd ? '<span class="bq-quest-reward" title="reward">' + esc(rwd) + '</span>' : '') +
        objs + '</div>';
    }).join('');
    return '<div class="bq-quests">' +
      '<p class="bq-quests-lead">Quests for this delve. ' + active + ' open; completed ones are struck through.</p>' +
      rows + '</div>' +
      '<div class="bq-modal-actions"><button data-act="modal-close">Close</button></div>';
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
      printQuestLog(ctx);                                       // R119: the full quest log (Main + TM breadcrumbs)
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
    printQuestLog(ctx);                                         // R119: the FULL quest log (primary + side) with worth
    return 0;
  }
  // R119: print the FULL quest log (every category - Main / Fetch / Assignment /
  // Side / Deed) with its done state + R116 reward worth, so the typed `quest`
  // view matches the Quest Log modal (not just the side quests).
  function printQuestLog(ctx) {
    var qs = questLog(); if (!qs.length) return;
    ctx.io.write('\x1b[2m  Quests:\x1b[0m\n');
    qs.forEach(function (q) {
      var rwd = questRewardText(q.reward);
      ctx.io.write('   ' + (q.done ? '\x1b[2m[x] ' : '\x1b[1;36m[ ] ') +
        '\x1b[2m(' + q.cat + ')\x1b[0m ' + (q.done ? '\x1b[2m' : '\x1b[0m') + q.name + '\x1b[0m' +
        (rwd ? '   \x1b[1;33m' + rwd + '\x1b[0m' : '') + '\n');
      if (q.objectives) q.objectives.forEach(function (o) {
        ctx.io.write('       ' + (o.done ? '\x1b[2m[x] ' : '\x1b[0;36m[ ] ') + o.name + '\x1b[0m\n');
      });
    });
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
      // R108: the foe's clean-room ability-score stat block (descriptive)
      var ab = (NS.generator && NS.generator.monsterAbilitiesByType) ? NS.generator.monsterAbilitiesByType(e.type) : null;
      if (ab) ctx.io.write('      \x1b[2m' + NS.util.ABILITY_KEYS.map(function (k) {
        var m = NS.util.abilityMod(ab[k]); return k + ' ' + ab[k] + ' (' + (m >= 0 ? '+' : '') + m + ')';
      }).join('  ') + '\x1b[0m\n');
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
  // The snapshot OBJECT, built synchronously (so it captures this exact moment);
  // saveState compresses it into a quest code, and the R147 resume autosave
  // wraps the same object. JSON-only by construction: the discovered map goes
  // out as an array and comes back as a map in applySave.
  function buildSave() {
    var s = NS.state.session;
    return {
      v: SAVE_VERSION,
      kind: current.random ? 'random' : 'starter',
      code: current.code || null,
      mastery: !!current.mastery,
      gameMode: current.gameMode || 'guru',                          // Game Mode (also in the code, kept for clarity)
      theme: current.theme || 0,                                     // R81: vocabulary theme (also in the code)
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
      cls: current.cls || 'adventurer', deathMode: current.deathMode || 'classic',           // R57 + death rules
      abilities: current.abilities || null,                                                  // R106: chosen ability scores ride the save (re-applied on a death-reset)
      respawn: !!current.respawn,                                                            // R89: respawn toggle rides the save
      tricks: !!current.tricks,                                                              // R99: trick-monster toggle rides the save
      blackMarket: !!current.blackMarket,                                                    // R111: black-market toggle rides the save
      monsterAbilities: !!current.monsterAbilities,                                          // R145: monster-abilities toggle rides the save
      blackMarketBought: s.blackMarketBought || {},                                          // R111: which curios are already gone
      mutators: current.mutators || {},                                                      // R100: ascension mutators ride the save
      assignment: s.assignment || null,                                                      // R64
      deeds: s.deeds || {},                                                                  // R73: accomplishments ride the save
      quests: s.quests || [],                                                                // R115: acquired quests ride the save
      enchants: s.enchants || {},                                                            // R129: gear-drop enchantments ride the save
      slots: s.slots || {},                                                                  // R109: worn body slots ride the save
      discovered: discoveredList(),
      vfs: NS.vfs.getRoot()
    };
  }
  function saveState() {
    return NS.util.gzipB64(JSON.stringify(buildSave()));    // a Promise<string>
  }

  function loadState(code) {
    return NS.util.gunzipB64(String(code || '').trim()).then(function (json) {
      var save = JSON.parse(json);
      if (!save || !save.vfs || !save.env) throw new Error('corrupt');
      applySave(save, null);
      autosave();                     // R147: a loaded random run becomes the resume point
      return { ok: true };
    }).catch(function (e) {
      return { ok: false, error: (e && e.message) || 'unreadable' };
    });
  }

  // The one restorer, shared by Load Quest and the R147 Resume. `resume` is null
  // for a Load; for a Resume it is the vetted {w, rec} snapshot whose extras
  // (timer, run stats, history, fair flag, courier contract) continue the SAME
  // run instead of starting a new one. Throws on an unusable save.
  function applySave(save, resume) {
    // 1) Re-establish the dungeon baseline (pristine for the death-reset).
    // R148: a RESUMED Totality run rebuilds the world it started in from its
    // seed, so a death still restarts that world with the sudo charm's original
    // stash as the R141 reseed anchor. Should the rebuild not match the save (a
    // later generator change), it falls back to the Load rule below.
    var tgen = (save.totality && resume) ? NS.generator.totality(save.seed >>> 0, TM_GEN_OPTS) : null;
    if (tgen && (tgen.meta.rootpw !== save.rootpw || tgen.meta.homeRoom !== save.homeRoom)) tgen = null;
    if (tgen) {
      NS.vfs.seed(tgen.entries);                           // pristine := the Totality world as entered
      current = {
        random: false, totality: true, seed: save.seed >>> 0, meta: tgen.meta, code: null,
        diffName: 'Totality', hp: 0, users: tgen.meta.users || null, mastery: !!save.mastery,
        homeRoom: tgen.meta.homeRoom, homeDir: tgen.meta.home, rootpw: tgen.meta.rootpw, tmSudoHome: tgen.meta.sudoRoom
      };
      var tms = resume.rec && resume.rec.tms;               // where the charm sits now (R141 moves it on a death)
      if (tms) { current.meta.sudoRoom = tms; current.meta.sudoExe = tms + '/sudo'; }
      NS.vfs.setRoot(save.vfs, false);                     // root := saved progress
    } else if (save.totality) {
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
        encScale: dec.encScale, lootScale: dec.lootScale, branch: dec.branch, mastery: !!save.mastery,
        gameMode: dec.gameMode || save.gameMode || 'guru',   // Game Mode rides the code; rebuild the same dungeon
        theme: (dec.theme != null ? dec.theme : (save.theme || 0)),   // R81: theme rides the code
        tricks: !!save.tricks,   // R99: trick-monster toggle (a session flag, not in the code)
        blackMarket: !!save.blackMarket,   // R111: black-market toggle (a session flag, not in the code)
        monsterAbilities: !!save.monsterAbilities,   // R145: monster-abilities toggle (a session flag, not in the code)
        doubleFoes: !!(save.mutators && save.mutators.doubleFoes)   // R100: the gen-side mutator
      };
      var gen = NS.generator.generate(dec.seed, cfg);
      NS.vfs.seed(gen.entries);                            // pristine := fresh dungeon
      current = {
        random: true, seed: gen.meta.seed, meta: gen.meta, code: NS.share.encode(cfg),
        diffName: dec.name, hp: dec.hp, users: gen.meta.users || null, mastery: !!save.mastery,
        gameMode: cfg.gameMode, theme: cfg.theme, tricks: cfg.tricks, blackMarket: cfg.blackMarket, monsterAbilities: cfg.monsterAbilities, preset: dec.preset, startGold: dec.startGold   // R92 econ + R91 stipend + R81 theme + R99 tricks + R111 market + R145 abilities
      };
      NS.vfs.setRoot(save.vfs, false);                     // root := saved progress
    } else if (starterEntries) {
      NS.vfs.seed(starterEntries);                         // pristine := fresh starter
      current = { random: false, starter: true, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false };
      NS.vfs.setRoot(save.vfs, false);
    } else {
      current = { random: false, starter: true, seed: 0, meta: null, code: null, diffName: null, hp: 0, users: null, mastery: false };
      NS.vfs.setRoot(save.vfs, true);                      // no baseline: saved tree is pristine too
    }

    // 2) Restore the player + session, in place where a reference may be held.
    var s = NS.state.session;
    s.realmStack = [];               // R148: a restored run is home; never `exit` back into a realm left behind
    var env = s.env;
    for (var k in env) if (Object.prototype.hasOwnProperty.call(env, k)) delete env[k];
    for (var k2 in save.env) if (Object.prototype.hasOwnProperty.call(save.env, k2)) env[k2] = save.env[k2];
    // R133 migration: a pre-R133 save has no WABL (the to-hit ability portion that
    // recomputeAttack swaps against) and no WRANGED. The old code baked the STR mod
    // into $ATK unconditionally, so set WABL to the STR mod (a no-op delta on the
    // next recompute) and tag WRANGED from the equipped weapon. New saves carry both.
    if (env.WABL == null || env.WABL === '') {
      env.WRANGED = (NS.builtins && NS.builtins.weaponRanged && NS.builtins.weaponRanged(env.WEAPON)) ? '1' : '';
      env.WABL = String(NS.util.abilityMod(env.STR));
    }
    s.cwd = save.cwd || NS.state.ENTRANCE; env.PWD = s.cwd;
    s.user = save.user || 'adventurer'; s.userStack = save.userStack || [];
    s.users = save.users || {}; s.aliases = save.aliases || { ll: 'ls -alh' }; s.dirs = save.dirs || [];
    s.spells = save.spells || {}; s.groups = save.groups || { adventurer: true };
    s.potions = save.potions || {}; s.bestiary = save.bestiary || {};
    s.gated = !!save.gated; s.feats = save.feats || {}; s.heightenings = save.heightenings || {}; s.sudoer = !!save.sudoer;
    s.hints = save.hints || { used: 0, budget: 5, seen: {} }; s.dangerFloor = save.dangerFloor || 0;   // R66 + R55
    s.assignment = save.assignment || null;                         // R64: the assignment rides the save
    s.deeds = save.deeds || {};                                     // R73: deeds ride the save
    s.quests = save.quests || [];                                   // R115: acquired quests ride the save
    s.enchants = save.enchants || {};                               // R129: gear-drop enchantments ride the save
    s.slots = save.slots || freshSlots();                           // R109: worn body slots ride the save
    s.blackMarketBought = save.blackMarketBought || {};             // R111: black-market purchases ride the save
    s.mutators = save.mutators || {};                               // R100: active mutators ride the save
    current.cls = save.cls || 'adventurer';                         // R57 + death rules ride too
    current.abilities = save.abilities || null;                     // R106: chosen ability scores ride the save
    current.mutators = save.mutators || {};                         // R100: ascension mutators ride the save
    current.deathMode = save.deathMode || 'classic';
    current.respawn = !!save.respawn;                               // R89: respawn toggle rides the save
    current.gameMode = current.gameMode || save.gameMode || 'guru'; // Game Mode rides the save
    if (current.random && current.code) {                           // hardcore re-roll settings after a load
      var du = NS.share.decode(current.code);
      if (du) current.optsUsed = { preset: du.preset, depth: du.depth, dmgScale: du.dmgScale, hp: du.hp, encScale: du.encScale, lootScale: du.lootScale, branch: du.branch, mastery: !!save.mastery, gameMode: du.gameMode || current.gameMode, theme: (du.theme != null ? du.theme : (save.theme || 0)), tricks: !!save.tricks, blackMarket: !!save.blackMarket, monsterAbilities: !!save.monsterAbilities, mutators: save.mutators || {}, cls: current.cls, abilities: current.abilities || null, deathMode: current.deathMode, respawn: !!save.respawn };
    }
    s.totality = !!save.totality;                                   // R44: re-arm the cd-seal / TM display

    // 3) Restore the discovered-rooms minimap.
    discovered = {};
    (save.discovered && save.discovered.length ? save.discovered : [NS.state.ENTRANCE]).forEach(function (p) { discovered[p] = true; });
    buildTruePath();                // R115: re-map the descent so loaded scouts still discover/complete

    if (resume) {
      // R147: the SAME run continues. The timer resumes from the saved seconds
      // (start is back-dated, so time away never counts) and the stats carry on,
      // so a resume earns no Save-scummer badge of its own.
      var rw = resume.w, rr = resume.rec;
      runStats = { start: nowMs() - rw.secs * 1000, foes: rr.foes, deaths: rr.deaths, tookDamage: rr.hurt, loadedSave: rr.scum };
      current.fair = rr.fair;                                       // R63: an entered code / assignment stays perk-free
      if (current.optsUsed) current.optsUsed.fair = rr.fair;
      s.fetchQuest = rr.fq ? { realm: rr.fq.realm, relic: rr.fq.relic } : null;   // R103 courier contract
      s.fetchCount = rr.fqn;
      if (NS.terminal && NS.terminal.setHistory) NS.terminal.setHistory(rr.hist);
      clearAfflictions();
      startRespawn();               // R89: the engine follows the RESUMED run's toggle, not the boot dungeon's
      updateMasteryBadge();
    } else {
      statsBegin({ loaded: true }); // R62: a loaded run earns the Save-scummer badge
    }
    current.armed = true;           // R147: a restored run is resumable from now on

    // 4) Repaint everything.
    updateCodeBox();
    if (NS.hud && NS.hud.resetScale) NS.hud.resetScale();
    armStats();                     // R62/R70: baseline trackers to the restored env
    NS.state.emit();
    if (NS.terminal) {
      NS.terminal.clear();
      if (resume) {
        NS.terminal.sys('\nWelcome back! Your adventure resumes at  ' + NS.util.tildeDisplay(s.cwd) + ' .');
        NS.terminal.sys((current.code ? 'Adventure code:  ' + current.code : resumeTitle(runKey())) + '    Time played so far:  ' + elapsedStr());
      } else {
        NS.terminal.sys('\nProgress restored. You are at  ' + NS.util.tildeDisplay(s.cwd) + ' .');
        if (current.code) NS.terminal.sys('Adventure code:  ' + current.code);
      }
      NS.terminal.sys('Type  ' + cmd('ls') + '  to look around, or  ' + cmd('quest') + '  for your goal.\n');
      NS.terminal.refreshPrompt();
      NS.terminal.focus();
    }
    if (NS.hud) NS.hud.render();
  }

  // ── R147: resume where you left off (an opt-in autosave of the live run) ──
  // The live run is written after every command (terminal -> noteCommand), at
  // the start of every fight round (R148, `bq-checkpoint`), and shortly after
  // any idle state change (a poison tick, resting, an idle death-reset) to
  // localStorage['bashquest.resume.<KEY>']. The key is the adventure code for a
  // random dungeon, STARTER for the Bashcrawl starter, and TM-<seed in base36>
  // for a Totality run (R148; neither has an adventure code, and neither name
  // can parse as one). A record wraps the R15 snapshot (buildSave, restored by
  // applySave) plus what a quest code leaves out on purpose: the command
  // history, the run timer as ACCUMULATED SECONDS, the run stats, the fair flag,
  // a courier contract and, for Totality, where the sudo charm sits now. That
  // payload is gzipped; a small plain header carries the labels the offer shows
  // and the timestamp the 5-record cap prunes by. main.js offers the newest
  // record at boot, starting a run that already has a record offers that one
  // (R148), and Manage Saves lists them all (R148); nothing is restored without
  // a click. Never saved: the Daily Challenge (a race), Boss Rush, ssh realms
  // and the tutorial. A win deletes the record and stops saving that run; a
  // hardcore death deletes it (that dungeon is discarded); a classic or merciful
  // death keeps the same run, so the record is overwritten with the post-death
  // state.
  var RESUME_PREFIX = 'bashquest.resume.', RESUME_VERSION = 1, RESUME_MAX = 5;
  var STARTER_KEY = 'STARTER', TM_KEY_RE = /^TM-[0-9A-Z]{1,7}$/;
  var resumeTicket = {}, resumeEpoch = 0, resumeTimer = null, resumeHalted = false, lastAutosave = Promise.resolve(false);
  // The record name for THIS run, or null when it has none of its own.
  function runKey() {
    if (current.random) return current.code || null;
    if (current.totality) return 'TM-' + (current.seed >>> 0).toString(36).toUpperCase();
    return current.starter ? STARTER_KEY : null;
  }
  function resumeTitle(code) {      // what a record is called in the offer, Manage Saves and messages
    if (code === STARTER_KEY) return 'Bashcrawl Quest';
    if (TM_KEY_RE.test(code || '')) return 'Totality Mode';
    return 'Adventure ' + code;
  }
  function resumable() {
    return !resumeHalted && !!runKey() && !current.daily && !current.realm && !current.bossRush && !current.tutorial &&
      !current.finished && !current.offerPending;
  }
  function resumeKeys() {
    var out = [];
    try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(RESUME_PREFIX) === 0) out.push(k); } } catch (e) {}
    return out;
  }
  function resumeHeaders() {        // newest first; an unreadable header sorts as the oldest
    return resumeKeys().map(function (k) {
      var w = null;
      try { w = JSON.parse(localStorage.getItem(k)); } catch (e) {}
      return { key: k, w: w, when: (w && typeof w.when === 'number') ? w.when : 0 };
    }).sort(function (a, b) { return b.when - a.when; });
  }
  function dropResumeKey(k) { try { localStorage.removeItem(k); } catch (e) {} }
  // Tickets are per record (R148), so deleting one record, or saving another
  // run, never drops a different run's in-flight write; clearResumes bumps the
  // epoch, which drops them all.
  function bumpTicket(code) { return (resumeTicket[code] = (resumeTicket[code] || 0) + 1); }
  function discardResume(code) {
    if (!code) return;
    bumpTicket(code);               // an in-flight write must not bring it back
    dropResumeKey(RESUME_PREFIX + code);
    if (code === runKey()) current.offerPending = false;   // its offer was declined: this run may save again
  }
  // halt = Clear All Local Data, which reloads the page next: also stop writing
  // until then, so a pending idle save cannot put a record straight back.
  function clearResumes(halt) {
    resumeEpoch++;
    if (halt) { resumeHalted = true; if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; } }
    resumeKeys().forEach(dropResumeKey);
  }
  function pruneResumes() { resumeHeaders().slice(RESUME_MAX).forEach(function (h) { dropResumeKey(h.key); }); }
  // Quota full (or storage blocked): drop the oldest OTHER record and retry, so a
  // write either lands or fails silently. Never an error the player sees.
  function writeResume(key, str) {
    for (var tries = 0; tries <= RESUME_MAX; tries++) {
      try { localStorage.setItem(key, str); pruneResumes(); return true; } catch (e) {}
      var others = resumeHeaders().filter(function (h) { return h.key !== key; });
      if (!others.length) return false;
      dropResumeKey(others[others.length - 1].key);
    }
    return false;
  }
  function floorHere() {            // the floor underfoot; a sub-room reports its parent's
    var fo = current.meta && current.meta.floorOf, p = NS.state.session.cwd;
    while (fo && p && p !== '/') { if (fo[p]) return fo[p]; p = p.slice(0, p.lastIndexOf('/')) || '/'; }
    return 1;
  }
  // Everything is captured SYNCHRONOUSLY here; only the gzip is async. The ticket
  // drops a write that a newer save or a delete has overtaken.
  function autosave() {
    if (resumeTimer) { clearTimeout(resumeTimer); resumeTimer = null; }
    if (!current.armed || !resumable()) return (lastAutosave = Promise.resolve(false));
    var S = NS.state.session, e = S.env, st = runStats || {}, code = runKey(), my = bumpTicket(code), ep = resumeEpoch, json;
    var w = { v: RESUME_VERSION, code: code, when: nowMs(), floor: floorHere(),
      depth: (current.meta && (current.meta.depth || current.meta.floors)) || 0,
      cls: String(e.CLASS || 'Adventurer').slice(0, 40), lvl: parseInt(e.LVL, 10) || 1, secs: elapsedSecs(), data: '' };
    try {
      var rec = { save: buildSave(), hist: (NS.terminal && NS.terminal.getHistory) ? NS.terminal.getHistory() : [],
        foes: st.foes || 0, deaths: st.deaths || 0, hurt: !!st.tookDamage, scum: !!st.loadedSave, fair: !!current.fair,
        fq: S.fetchQuest ? { realm: String(S.fetchQuest.realm), relic: String(S.fetchQuest.relic) } : null, fqn: S.fetchCount || 0 };
      if (current.totality && current.meta && current.meta.sudoRoom) rec.tms = String(current.meta.sudoRoom);   // R148 (absent otherwise)
      json = JSON.stringify(rec);
    } catch (er) { return (lastAutosave = Promise.resolve(false)); }
    lastAutosave = NS.util.gzipB64(json).then(function (z) {
      if (my !== resumeTicket[code] || ep !== resumeEpoch) return false;
      w.data = z;
      return writeResume(RESUME_PREFIX + code, JSON.stringify(w));
    }).catch(function () { return false; });
    return lastAutosave;
  }
  // Called by terminal.onSubmit after EVERY command completes: the player has
  // acted in this run, so it becomes resumable and its new state is written now.
  // A fresh, untouched dungeon (the boot one included) is never recorded.
  function noteCommand() {
    if (!resumable()) return lastAutosave;
    current.armed = true;
    return autosave();
  }
  // State that changes while no command is running is saved once it settles.
  // Changes DURING a command wait for noteCommand, so a script that is half way
  // through (loot granted but not yet removed) is never captured.
  function resumeListener() {
    if (!current.armed || !resumable()) return;
    if (NS.terminal && NS.terminal.busy && NS.terminal.busy()) return;
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(function () {
      resumeTimer = null;
      if (NS.terminal && NS.terminal.busy && NS.terminal.busy()) return;
      autosave();
    }, 400);
  }
  // R148: `bq-checkpoint`, which every fight loop runs at the top of each round
  // right after writing the foe's HP to its R45 wound file. That moment is a
  // clean one (no half-applied loot, both HP pools on record), so it is saved
  // even though the fight command is still running: a reload mid-fight keeps
  // the damage on both sides, the same as fleeing.
  function checkpoint() {
    if (!resumable()) return lastAutosave;
    current.armed = true;
    return autosave();
  }
  // A win: the run is over, so its record goes and later commands never re-save it.
  function finishRun() { current.finished = true; discardResume(runKey()); }

  // The ONE gate for a resume record read back from storage. Type-restricted:
  // the header, the extras, and every field of the R15 snapshot (including the
  // whole VFS tree) must be exactly the JSON types the writer produces, and an
  // unknown key, a wrong version, or a wrong type discards the whole record.
  // It never repairs and never half-accepts. NOTE: SAVE_KEYS mirrors buildSave;
  // a new snapshot field must be added here too (the r147-vet-fresh test fails
  // loudly if it is not).
  var SAVE_KEYS = ['v', 'kind', 'code', 'mastery', 'gameMode', 'theme', 'seed', 'totality', 'homeRoom', 'homeDir', 'rootpw',
    'diffName', 'cwd', 'env', 'user', 'userStack', 'users', 'aliases', 'dirs', 'spells', 'groups', 'potions', 'bestiary',
    'gated', 'feats', 'heightenings', 'sudoer', 'hints', 'dangerFloor', 'cls', 'deathMode', 'abilities', 'respawn', 'tricks',
    'blackMarket', 'monsterAbilities', 'blackMarketBought', 'mutators', 'assignment', 'deeds', 'quests', 'enchants', 'slots',
    'discovered', 'vfs'];
  function vetResume(key, w, rec) {
    var nodeBudget = 60000;
    function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
    function isStr(x) { return typeof x === 'string'; }
    function isNum(x) { return typeof x === 'number' && isFinite(x); }
    function isCount(x) { return isNum(x) && x >= 0 && Math.floor(x) === x; }
    function isBool(x) { return typeof x === 'boolean'; }
    function isScalar(x) { return x === null || isStr(x) || isNum(x) || isBool(x); }
    function only(o, keys) { for (var k in o) if (keys.indexOf(k) < 0) return false; return true; }
    function mapOf(o, ok) { if (!isObj(o)) return false; for (var k in o) if (!ok(o[k])) return false; return true; }
    function arrOf(a, ok) { return Array.isArray(a) && a.every(ok); }
    function flat(o) { return mapOf(o, isScalar); }
    function strOrNull(x) { return x === null || isStr(x); }
    function node(n, depth) {
      if (!isObj(n) || depth > 64 || --nodeBudget < 0) return false;
      if (!only(n, ['type', 'name', 'children', 'exec', 'content', 'target', 'owner', 'group', 'mode'])) return false;
      if (!isStr(n.name) || (n.owner != null && !isStr(n.owner)) || (n.group != null && !isStr(n.group)) || (n.mode != null && !isNum(n.mode))) return false;
      if (n.type === 'dir') {
        if (!isObj(n.children) || n.content != null || n.target != null || n.exec != null) return false;
        for (var k in n.children) if (!node(n.children[k], depth + 1)) return false;
        return true;
      }
      if (n.type === 'file') return n.children == null && n.target == null && (n.content == null || isStr(n.content)) && (n.exec == null || isBool(n.exec));
      if (n.type === 'link') return n.children == null && n.content == null && n.exec == null && isStr(n.target);
      return false;
    }
    // the plain header. Its code names the record: an adventure code, STARTER, or TM-<seed>.
    if (!isObj(w) || !only(w, ['v', 'code', 'when', 'floor', 'depth', 'cls', 'lvl', 'secs', 'data'])) return false;
    if (w.v !== RESUME_VERSION || !isStr(w.code) || key !== RESUME_PREFIX + w.code) return false;
    var kind = w.code === STARTER_KEY ? 'starter' : (TM_KEY_RE.test(w.code) ? 'tm' : 'random');
    if (kind === 'random' && !NS.share.decode(w.code)) return false;
    if (!isNum(w.when) || w.when <= 0 || !isCount(w.floor) || !isCount(w.depth) || !isStr(w.cls) || w.cls.length > 40 ||
        !isCount(w.lvl) || !isCount(w.secs) || !isStr(w.data)) return false;
    // the gzipped extras (tms, the sudo charm's room, only ever on a Totality record)
    if (!isObj(rec) || !only(rec, ['save', 'hist', 'foes', 'deaths', 'hurt', 'scum', 'fair', 'fq', 'fqn', 'tms'])) return false;
    if (!arrOf(rec.hist, isStr) || !isCount(rec.foes) || !isCount(rec.deaths) || !isBool(rec.hurt) || !isBool(rec.scum) ||
        !isBool(rec.fair) || !isCount(rec.fqn)) return false;
    if (rec.fq !== null && !(isObj(rec.fq) && only(rec.fq, ['realm', 'relic']) && isStr(rec.fq.realm) && isStr(rec.fq.relic))) return false;
    if (rec.tms !== undefined && !(kind === 'tm' && isStr(rec.tms) && rec.tms.charAt(0) === '/')) return false;
    // the R15 snapshot itself, which must be the run its record names: a random
    // dungeon at THIS code, the starter, or the Totality run with THIS seed
    var s = rec.save;
    if (!isObj(s) || !only(s, SAVE_KEYS) || s.v !== SAVE_VERSION) return false;
    if (kind === 'random' && (s.kind !== 'random' || s.code !== w.code || s.totality !== false)) return false;
    if (kind === 'starter' && (s.kind !== 'starter' || s.code !== null || s.totality !== false)) return false;
    if (kind === 'tm' && (s.kind !== 'starter' || s.code !== null || s.totality !== true || !isCount(s.seed) ||
        'TM-' + (s.seed >>> 0).toString(36).toUpperCase() !== w.code || !isStr(s.homeRoom) || !isStr(s.rootpw))) return false;
    if (!isStr(s.cwd) || s.cwd.charAt(0) !== '/' || !mapOf(s.env, function (x) { return isStr(x) || isNum(x); })) return false;
    if (!isObj(s.vfs) || s.vfs.type !== 'dir' || !node(s.vfs, 0)) return false;
    if (!arrOf(s.discovered, isStr) || !arrOf(s.dirs, isStr) || !arrOf(s.userStack, isStr) || !arrOf(s.quests, isObj)) return false;
    var flatKeys = ['users', 'aliases', 'spells', 'groups', 'feats', 'heightenings', 'blackMarketBought', 'mutators', 'deeds', 'enchants', 'slots'];
    for (var i = 0; i < flatKeys.length; i++) if (!flat(s[flatKeys[i]])) return false;
    if (!mapOf(s.potions, flat) || !mapOf(s.bestiary, flat)) return false;
    if (!isObj(s.hints) || !only(s.hints, ['used', 'budget', 'seen']) || !isNum(s.hints.used) || !isNum(s.hints.budget) ||
        (s.hints.seen !== undefined && !flat(s.hints.seen))) return false;   // an old quest code's hints may lack `seen`
    if (s.abilities !== null && !mapOf(s.abilities, isNum)) return false;
    if (s.assignment !== null && !(isObj(s.assignment) && isStr(s.assignment.title) && arrOf(s.assignment.req, isStr))) return false;
    var bools = ['mastery', 'gated', 'sudoer', 'respawn', 'tricks', 'blackMarket', 'monsterAbilities'];
    for (var b = 0; b < bools.length; b++) if (!isBool(s[bools[b]])) return false;
    if (!isStr(s.gameMode) || !isStr(s.user) || !isStr(s.cls) || !isStr(s.deathMode)) return false;
    if (!isNum(s.theme) || !isNum(s.seed) || !isNum(s.dangerFloor)) return false;
    return strOrNull(s.homeRoom) && strOrNull(s.homeDir) && strOrNull(s.rootpw) && strOrNull(s.diffName);
  }

  // The newest record that passes vetResume, decoded and ready to offer, or with
  // `onlyKey` that one record (R148: a run started from its code, or a Manage
  // Saves row). Every record that fails (corrupt, an old version, a wrong type)
  // is deleted.
  function findResume(onlyKey) {
    var list = resumeHeaders();
    if (onlyKey) list = list.filter(function (h) { return h.key === RESUME_PREFIX + onlyKey; });
    function next(i) {
      if ((!onlyKey && current.armed) || i >= list.length) return Promise.resolve(null);   // at boot: already playing this page's own run
      var h = list[i];
      return NS.util.gunzipB64((h.w && typeof h.w.data === 'string') ? h.w.data : '').then(function (json) {
        var rec = JSON.parse(json);
        if (!vetResume(h.key, h.w, rec)) throw new Error('invalid');
        return { key: h.key, w: h.w, rec: rec };
      }).catch(function () { dropResumeKey(h.key); return next(i + 1); });
    }
    return next(0);
  }
  // R148: a run just started from an explicit code (New Quest with an adventure
  // code, an assignment code, Play Bashcrawl Quest) that already has a record.
  // Its first command would overwrite that record, so the run may not save
  // until the player picks Resume or Start fresh in the offer. Resolves to the
  // vetted record (the caller shows the offer) or null.
  function checkSavedRun() {
    var key = runKey();
    if (!key || current.armed || resumeKeys().indexOf(RESUME_PREFIX + key) < 0) return Promise.resolve(null);
    var run = current;
    run.offerPending = true;
    return findResume(key).then(function (c) {
      if (!c || current !== run) { run.offerPending = false; return null; }
      return c;
    });
  }
  // The starter's files are fetched at boot; a resume waits for that (a few
  // seconds at most) so the reseed after a death has the real starter to use.
  function starterSettled() {
    return new Promise(function (res) {
      (function poll(n) { if (starterEntries || NS.ready || n > 200) res(); else setTimeout(function () { poll(n + 1); }, 50); })(0);
    });
  }
  // The Resume button. The record was vetted by findResume; should the restore
  // still fail, the record is dropped and a fresh dungeon replaces the half-load.
  // Resolves to {ok}.
  function resumeRun(c) {
    var fallback = current.optsUsed;
    var wait = (c && c.w && c.w.code === STARTER_KEY) ? starterSettled() : Promise.resolve();
    return wait.then(function () {
      try {
        applySave(c.rec.save, c);
      } catch (e) {
        discardResume(c && c.w && c.w.code);
        var o = {}; if (fallback) for (var k in fallback) o[k] = fallback[k];
        newRandom(o);
        return { ok: false };
      }
      autosave();                   // re-stamp it as the newest record
      return { ok: true };
    });
  }
  // R148: Manage Saves lists every record (plain headers only, newest first)
  // and resumes one by its code. The current run's own record is marked so the
  // panel does not offer to resume the game already being played.
  function listResumes() {
    var mine = runKey();
    return resumeHeaders().filter(function (h) { return h.w && typeof h.w.code === 'string' && h.key === RESUME_PREFIX + h.w.code; })
      .map(function (h) {
        var w = h.w;
        return { code: w.code, title: resumeTitle(w.code), when: w.when, floor: w.floor, depth: w.depth, cls: w.cls, lvl: w.lvl, secs: w.secs,
          current: w.code === mine && !!current.armed };
      });
  }
  function resumeByCode(code) {
    var prior = (current.armed && resumable()) ? autosave() : Promise.resolve(false);   // the run being left keeps its latest state
    return prior.then(function () { return findResume(code); }).then(function (c) {
      return c ? resumeRun(c) : { ok: false, missing: true };
    });
  }
  function resumeInfo() {           // test + UX hook: what this run's record would look like
    var key = runKey();
    return { resumable: resumable(), armed: !!current.armed, finished: !!current.finished, pending: !!current.offerPending,
      key: key ? RESUME_PREFIX + key : null };
  }

  // ── R55: under-prepared warning ──────────────────────────────────────────
  // On entering a room, compare the player's stats to the floor's recommended
  // band (generator `meta.floorRec`/`floorOf`). If they fall meaningfully short,
  // print a NON-blocking caution - once per deepening band, never a block.
  function onEnter(path, ctx) {
    checkTrap(path, ctx);                                    // R59: arm this room's trap first
    discoverQuestAt(path, ctx);                              // R115: a side room may carry a quest notice
    checkQuests(ctx);                                        // R115: complete + reward any quest now satisfied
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
    'tr', 'rev', 'tac', 'nl', 'fold', 'paste', 'comm', 'awk', 'xargs', 'diff', 'uniq', 'less',   // R56 + R53 + R75
    'stat', 'who', 'which', 'rmdir', 'umask', 'tee', 'xxd', 'strings', 'tar', 'gzip', 'gunzip',   // R83 + R87 + R86
    'systemctl', 'journalctl', 'shutdown', 'ip', 'ping', 'traceroute', 'dig', 'arp',   // R85 + R88
    'ps', 'top', 'kill', 'free', 'df', 'du', 'uptime', 'uname', 'lscpu', 'lsblk', 'dmesg', 'env',   // R84
    'ssh'];   // R82
  function coverageChecklist() {                 // only the commands this build actually has
    var have = {};
    if (NS.builtins) for (var k in NS.builtins.table) have[k] = true;
    if (NS.coreutils) for (var k2 in NS.coreutils.table) have[k2] = true;
    return COVERAGE_CMDS.filter(function (c) { return have[c]; });
  }
  function usedCommandSet(fromIdx) {
    var used = {};
    var h = (NS.terminal && NS.terminal.getHistory) ? NS.terminal.getHistory() : [];
    if (fromIdx) h = h.slice(fromIdx);   // R64: grade an assignment from ITS OWN start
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
    setStarter: setStarter, startStarter: startStarter, startBossRush: startBossRush, newRandom: newRandom,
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
    characterSheetHtml: characterSheetHtml,   // the full character sheet modal (opened from the HUD stats icon)
    winSummary: winSummary, runCommand: runCommand,
    saveState: saveState, loadState: loadState,
    // R147: resume where you left off (autosave, the boot offer, and its one validator)
    noteCommand: noteCommand, autosave: autosave, findResume: findResume, resumeRun: resumeRun,
    discardResume: discardResume, clearResumes: clearResumes, finishRun: finishRun, vetResume: vetResume,
    resumeInfo: resumeInfo, RESUME_MAX: RESUME_MAX, fmtSecs: fmtSecs,
    // R148: per-round fight saves, the offer on a code that has a record, and the Manage Saves list
    checkpoint: checkpoint, checkSavedRun: checkSavedRun, listResumes: listResumes, resumeByCode: resumeByCode, resumeTitle: resumeTitle,
    resumeSettled: function () { return lastAutosave; },   // the newest write, for tests to await
    isRandom: function () { return current.random; }, seed: function () { return current.seed; },
    code: function () { return current.code; },
    gate: function () { return current.meta && current.meta.gate; },  // R24/R27: a warden gate, for tests/UX
    onEnter: onEnter,                  // R55: under-prepared warning, called from cd
    commandCoverage: commandCoverage,  // R65: taught-command coverage report
    hintsInfo: hintsInfo,              // R66: hint-budget usage
    statFoe: statFoe, badges: badges,  // R62: achievements
    runStats: function () { return runStats; },
    recordVictory: recordVictory, trophies: trophies, applyUnlocks: applyUnlocks,   // R63: unlockables
    econ: econ,                        // R92: difficulty-scaled shop buy/sell factors
    unlockPerks: unlockPerks, clearTrophies: clearTrophies,
    scoreboard: scoreboard, recordScore: recordScore, clearScoreboard: clearScoreboard, scoreboardCsv: scoreboardCsv,   // R105 faculty scoreboard
    dailyBestFor: dailyBestFor, recordDailyBest: recordDailyBest, clearDailyBests: clearDailyBests,   // R101 daily leaderboard
    startTutorial: startTutorial, tutorialStep: tutorialStep, tutorialActive: tutorialActive, tutorialGate: tutorialGate,   // R67/R117
    listSlots: listSlots, saveSlot: saveSlot, loadSlot: loadSlot, deleteSlot: deleteSlot, clearSlots: clearSlots,   // R69
    CLASSES: CLASSES, cls: function () { return current.cls || 'adventurer'; },     // R57
    classUnlocked: classUnlocked,                                                   // R78: gated on a trophy
    // R106: D20 ability scores (exported for the New Quest character-creation UI + tests)
    STD_ARRAY: STD_ARRAY, POINTBUY_BUDGET: POINTBUY_BUDGET, POINTBUY_MIN: POINTBUY_MIN, POINTBUY_MAX: POINTBUY_MAX, pointBuyCost: pointBuyCost, pointBuySpent: pointBuySpent,
    defaultAbilities: defaultAbilities, rollAbilities: rollAbilities, applyAbilities: applyAbilities,
    abilities: function () { var e = NS.state.session.env; var o = {}; NS.util.ABILITY_KEYS.forEach(function (k) { o[k] = parseInt(e[k], 10) || 10; }); return o; },
    // R109: the twelve body slots (exported for the HUD, status, bq-slot + tests)
    bodySlots: function () { return BODY_SLOTS.slice(); }, wornSlotKeys: function () { return WORN_SLOT_KEYS.slice(); }, slotOccupant: slotOccupant,
    saveBonus: saveBonus, savingThrow: savingThrow,   // R107: 5e-style saving throws
    mutators: function () { return current.mutators || {}; },   // R100: active ascension mutators
    GAMEMODES: GAMEMODES, gameMode: function () { return current.gameMode || 'guru'; },   // Game Mode (challenge depth)
    theme: function () { return current.theme || 0; },                                     // R81 theme index
    themeName: function () { return (current.meta && current.meta.themeName) || 'Catacombs'; },
    enterRealm: enterRealm, exitRealm: exitRealm, realmList: realmList, realmDepth: realmDepth,   // R82 SSH portals
    inRealm: function () { return !!current.realm; },
    fetchQuestAct: fetchQuestAct,   // R103: SSH fetch-quest courier
    deathMode: function () { return current.deathMode || 'classic'; },              // death rules
    afflict: afflict, clearAfflictions: clearAfflictions, cureAffliction: clearAffliction, afflictionList: afflictionList,   // R58/R59
    tickAffliction: tickAffliction,   // test hook: drive one affliction tick deterministically
    respawnTick: respawnTick, respawnInfo: respawnInfo,                              // R89: random/respawning monsters
    refreshLlAlias: refreshLlAlias,                                                  // keep `ll` -a-aware when ls:a is bought
    castScroll: castScroll,                                                          // R58
    startAssignment: startAssignment, assignmentReport: assignmentReport,            // R64
    recordDeed: recordDeed,                                                          // R73: feat/puzzle deeds
    questLog: questLog, questLogHtml: questLogHtml,                                  // R113/R114: the quest log (derived + R115 acquired)
    checkQuests: checkQuests, questGoalDone: questGoalDone, seedStartQuests: seedStartQuests   // R115: acquired-quest engine (also drives the self-test)
  };

  // R62/R70: one state listener drives damage-tracking + sound triggers.
  if (NS.state && NS.state.onChange) NS.state.onChange(statsListener);
  if (NS.state && NS.state.onChange) NS.state.onChange(resumeListener);   // R147: idle changes reach the resume record
})(window.bashquest = window.bashquest || {});
