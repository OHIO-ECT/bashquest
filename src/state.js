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
      I:      '',              // inventory, comma-separated
      GOLD:   '0',             // R34: gold currency, a running numeric total
      HP:     '10',            // every adventurer starts with 10 HP
      MAXHP:  '10',            // max HP (for the combat X/Y readout); R39 level raises it
      ATK:    '0',             // R36: attack bonus (to-hit); R37 weapons / R39 level add
      AC:     '10',            // R36: armor class (d20 base 10); R38 armor adds
      XP:     '0',             // R39: experience; every 1000 XP = a level
      LVL:    '1',             // R39: character level (max 99)
      IFS:    ' \t\n'
    };
  }

  // Aliases present from the start of every playthrough. Players can add
  // their own with the `alias` builtin (the cellar scroll teaches it).
  function defaultAliases() { return { ll: 'ls -alh' }; }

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
    listeners: []
  };

  function reset() {
    session.env = freshEnv();
    session.cwd = ENTRANCE;
    session.aliases = defaultAliases();
    session.dirs = [];
    session.user = 'adventurer';
    session.userStack = [];
    session.users = {};
    session.spells = null;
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

  function hp() {
    var v = session.env.HP;
    if (v == null || v === '') return null;
    var n = parseInt(v, 10);
    return isNaN(n) ? null : n;
  }

  // change-notification (HUD subscribes)
  function emit() {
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
    hp: hp,
    emit: emit,
    onChange: onChange
  };
})(window.bashquest = window.bashquest || {});
