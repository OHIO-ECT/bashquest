/*
 * Bashquest shared utilities: POSIX-style path math + small helpers used
 * across the VFS, interpreter, terminal, and HUD. No DOM, no state.
 */
(function (NS) {
  'use strict';

  // Split an absolute or relative path into components, dropping empties.
  function splitPath(p) {
    return String(p == null ? '' : p).split('/').filter(function (s) { return s.length; });
  }

  // Normalize an ABSOLUTE path string: resolve "." and "..", collapse "//".
  // (Symlinks are NOT followed here - that is the VFS resolver's job.)
  function normalize(p) {
    var abs = String(p).charAt(0) === '/';
    var out = [];
    splitPath(p).forEach(function (part) {
      if (part === '.') return;
      if (part === '..') { if (out.length) out.pop(); return; }
      out.push(part);
    });
    return (abs ? '/' : '') + out.join('/');
  }

  // Join a base directory with a (possibly relative) path -> normalized absolute.
  function join(base, rel) {
    if (String(rel).charAt(0) === '/') return normalize(rel);
    return normalize((base === '/' ? '' : base) + '/' + rel);
  }

  function dirname(p) {
    var n = normalize(p);
    if (n === '/' || n === '') return '/';
    var i = n.lastIndexOf('/');
    return i <= 0 ? '/' : n.slice(0, i);
  }
  function basename(p) {
    var n = normalize(p);
    if (n === '/' || n === '') return '/';
    return n.slice(n.lastIndexOf('/') + 1);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // bash $RANDOM is 0..32767
  function randomInt(n) { return Math.floor(Math.random() * n); }
  function bashRandom() { return Math.floor(Math.random() * 32768); }

  // R106: D&D 3.5e / Pathfinder 1e ability modifier - floor((score - 10) / 2).
  // 10-11 -> +0, 12-13 -> +1, ... 18 -> +4, 8-9 -> -1 (we never go below 10).
  // The single source of truth for every ability-derived bonus (to-hit via STR,
  // AC via DEX, HP via CON, and the R107 saving throws).
  function abilityMod(score) {
    var n = parseInt(score, 10);
    if (isNaN(n)) n = 10;
    return Math.floor((n - 10) / 2);
  }
  var ABILITY_KEYS = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];

  // R132: stacked duplicate pack items are disambiguated as  name , name.1 ,
  // name.2 ... so each glows / sells / equips on its own. The STATS lookups
  // (gear tables, gem/potion maps) want the BASE name, so strip a  .<digits>
  // suffix. Item names are hyphenated words, never dotted, so this is unambiguous.
  function baseItem(name) { return String(name == null ? '' : name).replace(/\.\d+$/, ''); }

  // ~ display: turn "/entrance/cellar" into "~/entrance/cellar".
  // R44: in Totality Mode `/` is the REAL system root and `~` is the user's
  // HOME, so abbreviate HOME and print absolute system paths as-is. In the base
  // game the dungeon root `/` is itself home, so it keeps showing as `~`.
  function tildeDisplay(p) {
    var n = normalize(p);
    var s = NS.state && NS.state.session;
    if (s && s.totality) {
      var home = (s.env && s.env.HOME) || '/home/adventurer';
      if (n === home) return '~';
      if (n.indexOf(home + '/') === 0) return '~' + n.slice(home.length);
      return n === '' ? '/' : n;
    }
    return '~' + (n === '/' ? '' : n);
  }

  // Title-case an item name for display: "ring-mail" -> "Ring Mail".
  function titleCase(s) {
    return String(s).split(/[\s-]+/).filter(Boolean)
      .map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
  }

  // R48: highlight TYPEABLE commands in prose. Scroll text marks a command with
  // backticks (`cat scroll.txt`); this turns each into bright-yellow ANSI so a
  // player can tell what to TYPE from what to READ. Used for scroll.txt content
  // (the file body, displayed by `cat`, can't interpret a bash \e) - NOT for
  // executable scripts, whose backticks are real command substitution.
  function colorizeCmds(s) {
    return String(s).replace(/`([^`\n]+)`/g, '\x1b[1;33m$1\x1b[0m');
  }

  // ── R15: compact, URL-safe state codes ──────────────────────────────────
  // Save/Load round-trips the whole game (VFS + player) through a string. The
  // payload is JSON, gzipped with the browser's native CompressionStream when
  // available (a 'g' tag), else stored raw (a 'u' tag) so it still works; both
  // are base64url so they drop straight into a `?save=` URL with no escaping.
  function b64urlFromBytes(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {            // chunk: avoid arg-count limits
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function bytesFromB64url(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function hasCompression() {
    return (typeof CompressionStream !== 'undefined') && (typeof Response !== 'undefined') && (typeof Blob !== 'undefined');
  }
  async function gzipB64(str) {
    var data = new TextEncoder().encode(String(str));
    if (!hasCompression()) return 'u' + b64urlFromBytes(data);
    var stream = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'));
    var buf = await new Response(stream).arrayBuffer();
    return 'g' + b64urlFromBytes(new Uint8Array(buf));
  }
  async function gunzipB64(code) {
    var tag = String(code).charAt(0), bytes = bytesFromB64url(String(code).slice(1));
    if (tag === 'u') return new TextDecoder().decode(bytes);
    if (tag !== 'g') throw new Error('bad save tag');
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    var buf = await new Response(stream).arrayBuffer();
    return new TextDecoder().decode(buf);
  }

  NS.util = {
    splitPath: splitPath,
    normalize: normalize,
    join: join,
    dirname: dirname,
    basename: basename,
    escapeHtml: escapeHtml,
    randomInt: randomInt,
    bashRandom: bashRandom,
    abilityMod: abilityMod,
    baseItem: baseItem,
    ABILITY_KEYS: ABILITY_KEYS,
    tildeDisplay: tildeDisplay,
    titleCase: titleCase,
    colorizeCmds: colorizeCmds,
    gzipB64: gzipB64,
    gunzipB64: gunzipB64
  };
})(window.bashquest = window.bashquest || {});
