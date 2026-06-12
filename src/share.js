/*
 * Bashquest difficulty levels (R20) + shareable adventure codes (R19).
 *
 * A code packs {gameMode, version, seed, difficulty, depth, dmgScale, hp} into
 * 54 bits (BigInt math - 54 bits exceeds JS float-exact range), renders them as
 * 11 Crockford-base32 chars + 1 checksum char, and formats them XXXX-XXXX-XXXX.
 * Because the generator is deterministic in the seed AND the game mode, decoding
 * a code rebuilds the IDENTICAL dungeon - players swap codes to race the same
 * delve. Decode is forgiving: case-insensitive, dashes/spaces optional, and
 * I/L read as 1, O as 0 (the Crockford rules).
 *
 * gameMode is the NEW top 2-bit field (added without changing the visible
 * format): every PRE-mode code is a <2^52 value, so its top bits are 0, which
 * decodes as 'guru' (index 0 = the full-gamut behavior those codes were built
 * under) with all other fields intact and its checksum unchanged. A new guru
 * code packs byte-identically to the old encoder, so default codes never move.
 */
(function (NS) {
  'use strict';

  // hostbound's ladder. encScale = monster-encounter multiplier,
  // lootScale = item-abundance multiplier (R20 "item scarcity").
  var LEVELS = [
    { key: 'casual',  name: 'Casual',  depth: 5,  dmgScale: 0.6, hp: 15, encScale: 0.7,  lootScale: 1.3, branch: 0.12, startGold: 60, desc: '5 floors, nearly a straight path, timid foes, plentiful loot' },
    { key: 'normal',  name: 'Normal',  depth: 7,  dmgScale: 1.0, hp: 10, encScale: 1.0,  lootScale: 1.0, branch: 0.3,  startGold: 30, desc: '7 floors, a few forks, a fair fight' },
    { key: 'hard',    name: 'Hard',    depth: 9,  dmgScale: 1.3, hp: 10, encScale: 1.15, lootScale: 0.85, branch: 0.5, startGold: 15, desc: '9 floors, a winding maze, fiercer foes, leaner loot' },
    { key: 'brutal',  name: 'Brutal',  depth: 11, dmgScale: 1.7, hp: 8,  encScale: 1.3,  lootScale: 0.7, branch: 0.7,  startGold: 5,  desc: '11 floors, a thicket of dead ends, savage foes, scarce loot' },
    { key: 'extreme', name: 'Extreme', depth: 13, dmgScale: 2.2, hp: 6,  encScale: 1.5,  lootScale: 0.55, branch: 0.9, startGold: 0,  desc: '13 floors, a labyrinth, death around every corner' }
  ];
  var CUSTOM_INDEX = LEVELS.length;   // preset slot 5 = Custom (a sandbox)

  function level(key) {
    for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].key === key) return LEVELS[i];
    return null;   // 'custom' (or unknown) -> sandbox, caller supplies numbers
  }
  function levelIndex(key) {
    for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].key === key) return i;
    return CUSTOM_INDEX;
  }

  // ── Crockford base32 ────────────────────────────────────────────────────
  var ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  var VERSION = 1;
  // fields, most-significant first. gameMode is the top field (index 0); guru = 0
  // so PRE-mode codes (top bits 0) decode as the full-gamut behavior they were
  // built under. version + every other field keep their original bit positions.
  var BITS = [2, 2, 32, 3, 5, 5, 5];   // gameMode, version, seed, preset, depth, dmg*10, hp  (54 bits)
  var MODES = ['guru', 'apprentice', 'itadmin', 'guru'];   // index 3 reserved -> guru
  function gameModeIndex(key) { var i = MODES.indexOf(key); return i > 0 ? i : 0; }

  // BigInt-backed pack/unpack: 54 bits exceeds Number's float-exact range.
  function pack(fields) {
    var v = 0n;
    for (var i = 0; i < BITS.length; i++) v = v * (1n << BigInt(BITS[i])) + BigInt(fields[i] >>> 0);
    return v;
  }
  function unpack(v) {                 // v is a BigInt
    var out = new Array(BITS.length);
    for (var i = BITS.length - 1; i >= 0; i--) {
      var m = 1n << BigInt(BITS[i]);
      out[i] = Number(v % m);
      v = v / m;
    }
    return out;
  }

  // encode({seed, preset, depth, dmgScale, hp, gameMode}) -> 'XXXX-XXXX-XXXX'
  function encode(o) {
    var fields = [gameModeIndex(o.gameMode), VERSION, o.seed >>> 0, levelIndex(o.preset),
      Math.max(0, Math.min(31, o.depth | 0)),
      Math.max(0, Math.min(31, Math.round((o.dmgScale || 1) * 10))),
      Math.max(0, Math.min(31, o.hp | 0))];
    var v = pack(fields), chars = new Array(11), sum = 0;
    for (var i = 10; i >= 0; i--) { var c = Number(v % 32n); v = v / 32n; chars[i] = c; sum += c; }
    chars.push(sum % 32);
    var s = chars.map(function (c) { return ALPHA.charAt(c); }).join('');
    return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12);
  }

  // decode('xxxx-xxxx-xxxx') -> {gameMode, seed, preset, name, depth, dmgScale,
  // hp, encScale, lootScale, branch} or null when malformed / checksum fails.
  function decode(code) {
    if (!code) return null;
    var s = String(code).toUpperCase().replace(/[\s-]/g, '')
      .replace(/[IL]/g, '1').replace(/O/g, '0');
    if (s.length !== 12) return null;
    var vals = [], sum = 0;
    for (var i = 0; i < 12; i++) {
      var c = ALPHA.indexOf(s.charAt(i));
      if (c < 0) return null;
      vals.push(c);
      if (i < 11) sum += c;
    }
    if (vals[11] !== sum % 32) return null;
    var v = 0n;
    for (var j = 0; j < 11; j++) v = v * 32n + BigInt(vals[j]);
    var f = unpack(v);
    if (f[1] !== VERSION) return null;
    var lv = (f[3] < LEVELS.length) ? LEVELS[f[3]] : null;
    return {
      gameMode: MODES[f[0]] || 'guru',
      seed: f[2] >>> 0,
      preset: lv ? lv.key : 'custom',
      name: lv ? lv.name : 'Custom',
      depth: f[4],
      dmgScale: f[5] / 10,
      hp: f[6],
      encScale: lv ? lv.encScale : 1,
      lootScale: lv ? lv.lootScale : 1,
      branch: lv ? lv.branch : 0.3,
      startGold: lv ? lv.startGold : 20   // R91 (custom sandbox gets a small purse)
    };
  }

  NS.share = { LEVELS: LEVELS, level: level, encode: encode, decode: decode, MODES: MODES };
})(window.bashquest = window.bashquest || {});
