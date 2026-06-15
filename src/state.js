/*
 * Bashquest session state: the shell environment that persists across
 * commands within a single playthrough - inventory ($I), HP ($HP),
 * working directory ($PWD), identity ($USER), history, aliases, the
 * directory stack (pushd/popd), and a generation counter bumped on reset.
 *
 * $RANDOM is NOT stored here; it is synthesized fresh on each read by the
 * expander (util.bashRandom) so repeated reads differ, as in bash.
 */
(function (NS) {
  'use strict';

  var ENTRANCE = '/entrance';

  function freshEnv() {
    return {
      USER:     'adventurer',
      HOSTNAME: 'catacombs',
      HOME:   ENTRANCE,
      SHELL:  '/bin/bash',     // executing this sentinel triggers a game-over reset
      PWD:    ENTRANCE,
      OSTYPE: 'linux-gnu',
      PS1:    '',
      I:      'dagger,leather', // inventory, comma-separated (R49b starting gear, user 2026-06-14)
      GOLD:   '0',             // R34: gold currency, a running numeric total
      HP:     '10',            // every adventurer starts with 10 HP
      MAXHP:  '10',            // max HP (for the combat X/Y readout); R39 level raises it
      ATK:    '0',             // R36: attack bonus (to-hit); R37 weapons / R39 level add
      AC:     '12',            // R36/R49: base 10 + the starting leather (+2)
      // R49(b): a new adventurer starts with a dagger (1d6+1) and leather (+2 AC),
      // EQUIPPED. They also SIT IN THE BACKPACK ($I) now (user 2026-06-14) so they
      // show as equipped (glowing) chips and the inventory model is consistent -
      // everything you hold, including the equipped piece, is in $I. A death-reset
      // re-grants the starting gear via freshEnv (loot is still lost), so the pack
      // is never silently out of sync with the WEAPON/ARMOR stat lines.
      WEAPON: 'dagger', WDICE: '1', WSIDES: '6', WBONUS: '1', WHIT: '0',
      WRANGED: '', WABL: '0',   // R133: the starting dagger is MELEE (STR); WABL = the ability mod folded into to-hit
      ARMOR:  'leather', AARM: '2',
      // R106: D20 ability scores. Default ALL 10 (every modifier +0) so a plain
      // boot / code-entry / programmatic delve is combat byte-identical to before;
      // a New Quest character-creation choice (random roll or point-buy) raises
      // them and game.applyAbilities folds the modifiers into to-hit/AC/HP/damage.
      STR: '10', DEX: '10', CON: '10', INT: '10', WIS: '10', CHA: '10',
      DMGBON: '0',            // R106: STR modifier added to melee damage (0 at base)
      XP:     '0',             // R39: experience; a level-up curve (R49c) raises stats
      LVL:    '1',             // R39: character level (max 99)
      IFS:    ' \t\n'
    };
  }

  // Aliases present from the start of every playthrough. Players can add
  // their own with the `alias` builtin (the cellar scroll teaches it).
  function defaultAliases() { return { ll: 'ls -lh' }; }   // ls -lh: free even in Spell Mastery (no -a, so hidden stays earned)

  var session = {
    env: freshEnv(),
    cwd: ENTRANCE,
    aliases: defaultAliases(),
    history: [],
    dirs: [],            // directory stack (top is current, like bash `dirs`)
    generation: 0,
    user: 'adventurer',  // R24: effective user (changed by `su`)
    userStack: [],       // R24: previous users, for returning
    users: {},           // R24: credential store user->password (seeded per dungeon)
    spells: null,        // R30: the set of known spell names (null until seeded)
    groups: {},          // R31: the adventurer's group memberships (won by beating trials)
    potions: {},         // R41: pocketed potions -> hidden effect {hp,harmful,msg}, until drunk
    shopGear: null,      // R41: the shop's current rotating gear stock (recomputed on render)
    bestiary: {},        // R32: foes met this delve, keyed by (type) -> {name,type,dmg,count}
    gated: false,        // R42/R43: Spell-Mastery mode (opt-in; gates power flags + operators on INTERACTIVE input)
    feats: {},           // R43: owned metamagic feats (pipe/chain/redirect/cmdsub/glob)
    heightenings: {},    // R42: owned command power-flags, keyed "cmd:flag"
    sudoer: false,       // R41: bought  sudo  at the shop (run one command as root)
    totality: false,     // R44: Totality Mode is active (unseals `cd /` + the wider Ubuntu world)
    stalker: null,       // R52: the awoken chasing hunter ({active,name,ac,max,cur,th,dmg,xp,room,fighting,script})
    dev: false,          // R54: dev/cheat console enabled (bq-cheat; via ?dev=1 or `bq-cheat on`)
    god: false,          // R54: invulnerable - emit() clamps HP up to MAXHP
    noclip: false,       // R54: ignore the permission model (vfs.canAccess returns true)
    fullmap: false,      // R54: the GUI minimap renders the WHOLE folder tree, not just visited rooms
    hints: null,         // R66: hint budget {used,budget,seen} (set per delve)
    dangerFloor: 0,      // R55: deepest floor we have already warned about being under-prepared for
    tutorial: null,      // R67: guided-tutorial step machine ({step}) when active
    disarmedTraps: {},   // R59: trap rooms already disarmed this run (path -> true)
    assignment: null,    // R64: active faculty assignment {title, req[]} - SURVIVES death
    deeds: {},           // R73: feat/puzzle accomplishments this delve (puzzle/forge/trap/relay/trial/win) - SURVIVES death like the assignment
    quests: [],          // R115: acquired-quest store (seeded start quests + scouts discovered as you explore); re-seeded per delve by game.afterLoad, rides Save/Load
    enchants: {},        // R129: magic +N on R112 gear drops, keyed by base item name (so a STOWED drop keeps its enchantment when equipped later)
    slots: {},           // R109: the 12 Pathfinder body slots (belt/body/.../ring1/ring2/shoulders -> item name); seeded per delve by game.afterLoad
    blackMarketBought: {},   // R111: curios already bought at a black market this delve (shared across market rooms)
    mutators: {},            // R100: active ascension mutators (fog/noShops/glass/doubleFoes/permadeath)
    listeners: []
  };

  function reset() {
    var dev = session.dev, god = session.god, noclip = session.noclip, fullmap = session.fullmap;   // R54: cheat flags are sticky across a reset/new quest
    session.env = freshEnv();
    session.cwd = ENTRANCE;
    session.aliases = defaultAliases();
    session.dirs = [];
    session.user = 'adventurer';
    session.userStack = [];
    session.users = {};
    session.spells = null;
    session.groups = {};            // R31: re-seeded per delve by game.afterLoad
    session.potions = {};           // R41: pocketed-potion effects, fresh each delve
    session.shopGear = null;
    session.shopPremium = false;    // R44: rotating-stock tier, re-set per shop entry
    session.hints = { used: 0, budget: 5, seen: {} };   // R66: hint budget, fresh each delve
    session.dangerFloor = 0;        // R55: under-prepared warnings, fresh each delve
    session.tutorial = null;        // R67: not in a tutorial after a reset
    session.disarmedTraps = {};     // R59: the reseed restores trap files, so traps re-arm
    session.slots = {};             // R109: body slots, re-seeded per delve by game.afterLoad
    session.blackMarketBought = {}; // R111: black-market purchases, fresh each delve
    session.mutators = {};          // R100: re-applied per dungeon by game.afterLoad
    session.quests = [];            // R115: acquired quests, re-seeded per delve by game.afterLoad (seedStartQuests)
    session.enchants = {};          // R129: magic +N on gear drops - lost with the loot on a death-reset
    // NOTE: session.assignment is deliberately NOT cleared here (R64) - a death
    // mid-assignment keeps the assignment; game.newRandom/startStarter clear it.
    session.bestiary = {};          // R32: foes met, fresh each delve
    session.gated = false;          // R42/R43: re-applied per dungeon by game.afterLoad
    session.feats = {};
    session.heightenings = {};
    session.sudoer = false;
    session.totality = false;       // R44: re-applied per dungeon by game.afterLoad
    session.stalker = null;         // R52: the hunt does not survive a death/reset
    session.dev = dev; session.god = god; session.noclip = noclip; session.fullmap = fullmap;   // R54: keep cheats on
    session.generation++;
    // history is deliberately preserved across a reset (it lives in the terminal too)
    emit();
  }

  function setCwd(path) {
    session.cwd = path;
    session.env.PWD = path;
    emit();
  }

  // inventory helpers (kept here so HUD + game builtins share one source)
  function inventory() {
    return String(session.env.I || '').split(',')
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length; });
  }
  function hasItem(name) { return inventory().indexOf(name) >= 0; }

  // R132: give stacked duplicate pack items unique names so each can be glowed /
  // equipped / sold on its own - the first copy keeps its base name, later copies
  // get  .1 ,  .2 ... Idempotent (existing suffixes are re-derived from the base),
  // so it is safe to run after every command. Returns the normalized list.
  function dedupeInventory() {
    var list = inventory(), seen = {}, out = [];
    for (var i = 0; i < list.length; i++) {
      var base = String(list[i]).replace(/\.\d+$/, '');
      if (seen[base] == null) { seen[base] = 0; out.push(base); }
      else { seen[base] += 1; out.push(base + '.' + seen[base]); }
    }
    var joined = out.join(',');
    if (joined !== (session.env.I || '')) { session.env.I = joined; emit(); }
    return out;
  }

  function hp() {
    var v = session.env.HP;
    if (v == null || v === '') return null;
    var n = parseInt(v, 10);
    return isNaN(n) ? null : n;
  }

  // R42/R43: when Spell-Mastery mode is OFF, everything is permitted. When ON,
  // a metamagic feat / command heightening must be OWNED (bought at a shop or
  // found). These short-circuit so non-mastery dungeons are wholly unaffected.
  function hasFeat(key) { return !session.gated || !!(session.feats && session.feats[key]); }
  function hasHeighten(cmd, flag) { return !session.gated || !!(session.heightenings && session.heightenings[cmd + ':' + flag]); }

  // change-notification (HUD subscribes)
  function emit() {
    // R54 god mode: clamp HP up to MAXHP BEFORE listeners run, so a combat
    // script's death check (which reads $HP right after its damage export) never
    // sees <= 0. Effectively invulnerable.
    if (session.god) {
      var mh = parseInt(session.env.MAXHP, 10) || 0, h = parseInt(session.env.HP, 10);
      if (mh > 0 && (isNaN(h) || h < mh)) session.env.HP = String(mh);
    }
    for (var i = 0; i < session.listeners.length; i++) {
      try { session.listeners[i](); } catch (e) {}
    }
  }
  function onChange(fn) { if (typeof fn === 'function') session.listeners.push(fn); }

  NS.state = {
    session: session,
    ENTRANCE: ENTRANCE,
    reset: reset,
    setCwd: setCwd,
    inventory: inventory,
    hasItem: hasItem,
    dedupeInventory: dedupeInventory,
    hp: hp,
    hasFeat: hasFeat,
    hasHeighten: hasHeighten,
    emit: emit,
    onChange: onChange
  };
})(window.bashquest = window.bashquest || {});
