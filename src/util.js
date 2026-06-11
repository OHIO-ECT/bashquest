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

  // ~ display: turn "/entrance/cellar" into "~/entrance/cellar"
  function tildeDisplay(p) {
    var n = normalize(p);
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

  NS.util = {
    splitPath: splitPath,
    normalize: normalize,
    join: join,
    dirname: dirname,
    basename: basename,
    escapeHtml: escapeHtml,
    randomInt: randomInt,
    bashRandom: bashRandom,
    tildeDisplay: tildeDisplay,
    titleCase: titleCase,
    colorizeCmds: colorizeCmds
  };
})(window.bashquest = window.bashquest || {});
