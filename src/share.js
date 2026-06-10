/*
 * Bashquest difficulty levels (R20) + shareable adventure codes (R19).
 *
 * A code packs {version, seed, difficulty, depth, dmgScale, hp} into 52 bits,
 * renders them as 11 Crockford-base32 chars + 1 checksum char, and formats
 * them XXXX-XXXX-XXXX. Because the generator is deterministic in the seed,
 * decoding a code rebuilds the IDENTICAL dungeon - players swap codes to race
 * the same delve. Decode is forgiving: case-insensitive, dashes/spaces
 * optional, and I/L read as 1, O as 0 (the Crockford rules).
 */
(function (NS) {
  'use strict';

  // hostbound's ladder. encScale = monster-encounter multiplier,
  // lootScale = item-abundance multiplier (R20 "item scarcity").
  var LEVELS = [
    { key: 'casual',  name: 'Casual',  depth: 5,  dmgScale: 0.6, hp: 15, encScale: 0.7,  lootScale: 1.3, branch: 0.12, desc: '5 floors, nearly a straight path, timid foes, plentiful loot' },
    { key: 'normal',  name: 'Normal',  depth: 7,  dmgScale: 1.0, hp: 10, encScale: 1.0,  lootScale: 1.0, branch: 0.3,  desc: '7 floors, a few forks, a fair fight' },
    { key: 'hard',    name: 'Hard',    depth: 9,  dmgScale: 1.3, hp: 10, encScale: 1.15, lootScale: 0.85, branch: 0.5, desc: '9 floors, a winding maze, fiercer foes, leaner loot' },
    { key: 'brutal',  name: 'Brutal',  depth: 11, dmgScale: 1.7, hp: 8,  encScale: 1.3,  lootScale: 0.7, branch: 0.7,  desc: '11 floors, a thicket of dead ends, savage foes, scarce loot' },
    { key: 'extreme', name: 'Extreme', depth: 13, dmgScale: 2.2, hp: 6,  encScale: 1.5,  lootScale: 0.55, branch: 0.9, desc: '13 floors, a labyrinth, death around every corner' }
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
  // fields, most-significant first: [bits, get, set]
  var BITS = [2, 32, 3, 5, 5, 5];     // version, seed, preset, depth, dmg*10, hp  (52 bits total)

  function pack(fields) {             // fields align with BITS; result < 2^52 (float-exact)
    var v = 0;
    for (var i = 0; i < BITS.length; i++) v = v * Math.pow(2, BITS[i]) + fields[i];
    return v;
  }
  function unpack(v) {
    var out = new Array(BITS.length);
    for (var i = BITS.length - 1; i >= 0; i--) {
      var m = Math.pow(2, BITS[i]);
      out[i] = v % m;
      v = (v - out[i]) / m;
    }
    return out;
  }

  // encode({seed, preset, depth, dmgScale, hp}) -> 'XXXX-XXXX-XXXX'
  function encode(o) {
    var fields = [VERSION, o.seed >>> 0, levelIndex(o.preset),
      Math.max(0, Math.min(31, o.depth | 0)),
      Math.max(0, Math.min(31, Math.round((o.dmgScale || 1) * 10))),
      Math.max(0, Math.min(31, o.hp | 0))];
    var v = pack(fields), chars = new Array(11), sum = 0;
    for (var i = 10; i >= 0; i--) { var c = v % 32; v = (v - c) / 32; chars[i] = c; sum += c; }
    chars.push(sum % 32);
    var s = chars.map(function (c) { return ALPHA.charAt(c); }).join('');
    return s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12);
  }

  // decode('xxxx-xxxx-xxxx') -> {seed, preset, name, depth, dmgScale, hp,
  // encScale, lootScale} or null when malformed / checksum fails.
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
    var v = 0;
    for (var j = 0; j < 11; j++) v = v * 32 + vals[j];
    var f = unpack(v);
    if (f[0] !== VERSION) return null;
    var lv = (f[2] < LEVELS.length) ? LEVELS[f[2]] : null;
    return {
      seed: f[1] >>> 0,
      preset: lv ? lv.key : 'custom',
      name: lv ? lv.name : 'Custom',
      depth: f[3],
      dmgScale: f[4] / 10,
      hp: f[5],
      encScale: lv ? lv.encScale : 1,
      lootScale: lv ? lv.lootScale : 1,
      branch: lv ? lv.branch : 0.3
    };
  }

  NS.share = { LEVELS: LEVELS, level: level, encode: encode, decode: decode };
})(window.bashquest = window.bashquest || {});
