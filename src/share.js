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

  // R81: a THEMED code adds a theme field on TOP of the legacy layout and renders
  // as 12 data chars + checksum = 13 chars (vs the legacy 11+1 = 12). Theme 0
  // (catacombs) keeps the legacy 12-char code byte-for-byte, so old codes +
  // default codes never move; decode tells the two apart by LENGTH. The theme
  // field is 4 bits (16 themes; widened from 3 when the roster passed 8). 58 bits
  // still fits the 12 data chars (60-bit) cap, so the 13-char length is unchanged.
  var THEMED_BITS = [4].concat(BITS);   // theme(4), gameMode, version, seed, preset, depth, dmg, hp (58 bits)
  // BigInt-backed pack/unpack: 54 (or 57) bits exceeds Number's float-exact range.
  function pack(fields, bits) {
    bits = bits || BITS;
    var v = 0n;
    for (var i = 0; i < bits.length; i++) v = v * (1n << BigInt(bits[i])) + BigInt(fields[i] >>> 0);
    return v;
  }
  function unpack(v, bits) {            // v is a BigInt
    bits = bits || BITS;
    var out = new Array(bits.length);
    for (var i = bits.length - 1; i >= 0; i--) {
      var m = 1n << BigInt(bits[i]);
      out[i] = Number(v % m);
      v = v / m;
    }
    return out;
  }

  // encode({seed, preset, depth, dmgScale, hp, gameMode, theme}) -> a dash-grouped
  // code. Theme 0 -> legacy 12-char (XXXX-XXXX-XXXX); theme>0 -> 13-char themed.
  function encode(o) {
    var theme = Math.max(0, Math.min(15, o.theme | 0));
    var core = [gameModeIndex(o.gameMode), VERSION, o.seed >>> 0, levelIndex(o.preset),
      Math.max(0, Math.min(31, o.depth | 0)),
      Math.max(0, Math.min(31, Math.round((o.dmgScale || 1) * 10))),
      Math.max(0, Math.min(31, o.hp | 0))];
    if (!theme) return render(pack(core), 11);                 // legacy 12-char code (unchanged)
    return render(pack([theme].concat(core), THEMED_BITS), 12); // themed 13-char code
  }
  // pack a BigInt into `n` base32 data chars + 1 checksum char, dash-grouped 4s.
  function render(v, n) {
    var chars = new Array(n), sum = 0;
    for (var i = n - 1; i >= 0; i--) { var c = Number(v % 32n); v = v / 32n; chars[i] = c; sum += c; }
    chars.push(sum % 32);
    var s = chars.map(function (c) { return ALPHA.charAt(c); }).join('');
    return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8);   // 12 -> 4-4-4, 13 -> 4-4-5
  }

  // decode('xxxx-xxxx-xxxx') -> {gameMode, seed, preset, name, depth, dmgScale,
  // hp, encScale, lootScale, branch} or null when malformed / checksum fails.
  function decode(code) {
    if (!code) return null;
    var s = String(code).toUpperCase().replace(/[\s-]/g, '')
      .replace(/[IL]/g, '1').replace(/O/g, '0');
    var themed;
    if (s.length === 12) themed = false;            // legacy: 11 data + checksum (theme 0)
    else if (s.length === 13) themed = true;        // R81: 12 data + checksum (carries theme)
    else return null;
    var dataLen = s.length - 1, vals = [], sum = 0;
    for (var i = 0; i < s.length; i++) {
      var c = ALPHA.indexOf(s.charAt(i));
      if (c < 0) return null;
      vals.push(c);
      if (i < dataLen) sum += c;
    }
    if (vals[dataLen] !== sum % 32) return null;
    var v = 0n;
    for (var j = 0; j < dataLen; j++) v = v * 32n + BigInt(vals[j]);
    var f = unpack(v, themed ? THEMED_BITS : BITS);
    var theme = themed ? f[0] : 0, g = themed ? f.slice(1) : f;   // g = the core 7 fields
    if (g[1] !== VERSION) return null;
    var lv = (g[3] < LEVELS.length) ? LEVELS[g[3]] : null;
    return {
      gameMode: MODES[g[0]] || 'guru',
      seed: g[2] >>> 0,
      preset: lv ? lv.key : 'custom',
      name: lv ? lv.name : 'Custom',
      depth: g[4],
      dmgScale: g[5] / 10,
      hp: g[6],
      theme: theme,                       // R81
      encScale: lv ? lv.encScale : 1,
      lootScale: lv ? lv.lootScale : 1,
      branch: lv ? lv.branch : 0.3,
      startGold: lv ? lv.startGold : 20   // R91 (custom sandbox gets a small purse)
    };
  }

  NS.share = { LEVELS: LEVELS, level: level, encode: encode, decode: decode, MODES: MODES };
})(window.bashquest = window.bashquest || {});
