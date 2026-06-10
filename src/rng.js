/*
 * Bashquest seeded RNG (mulberry32). Deterministic: the same seed always
 * yields the same sequence, so a dungeon can be regenerated from its seed -
 * the groundwork for shareable "adventure codes" (R19). Distinct from the
 * live $RANDOM (util.bashRandom), which is intentionally non-deterministic.
 */
(function (NS) {
  'use strict';

  function create(seed) {
    var s = (seed >>> 0) || 1;
    function next() {
      s |= 0; s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return {
      seed: s >>> 0,
      float: next,
      int: function (n) { return Math.floor(next() * n); },              // 0..n-1
      range: function (a, b) { return a + Math.floor(next() * (b - a + 1)); }, // a..b inclusive
      pick: function (arr) { return arr[Math.floor(next() * arr.length)]; },
      chance: function (p) { return next() < p; },
      shuffle: function (arr) {
        var a = arr.slice();
        for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(next() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
        return a;
      }
    };
  }

  NS.rng = { create: create };
})(window.bashquest = window.bashquest || {});
