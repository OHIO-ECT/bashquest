/*
 * Bashquest coreutils - the "external" commands (vs. shell builtins). Each
 * is async (ctx, args) -> status; reads ctx.stdin for piped input and writes
 * via ctx.io. They operate on the VFS, never the real machine.
 *
 * Faithfulness over completeness: flags are supported to the extent the
 * dungeon's scripts and a curious student actually use them.
 */
(function (NS) {
  'use strict';
  var U = NS.util;
  function cwd() { return NS.state.session.cwd; }
  function co() { return { cwd: cwd() }; }
  function out(ctx, s) { ctx.io.write(s); }
  function err(ctx, s) { ctx.io.writeErr(s); }

  // option parser: returns {flags:Set-like, opts:{}, rest:[]}
  function parseFlags(args, withValue) {
    var flags = {}, rest = [], i = 0, valOpts = withValue || {};
    for (; i < args.length; i++) {
      var a = args[i];
      if (a === '--') { rest = rest.concat(args.slice(i + 1)); break; }
      if (a.length > 1 && a.charAt(0) === '-' && a.charAt(1) === '-') { flags[a.slice(2)] = true; continue; }
      if (a.length > 1 && a.charAt(0) === '-') {
        for (var k = 1; k < a.length; k++) {
          var ch = a.charAt(k);
          if (valOpts[ch]) { var v = a.slice(k + 1) || args[++i] || ''; flags[ch] = v; break; }
          flags[ch] = true;
        }
        continue;
      }
      rest.push(a);
    }
    return { flags: flags, rest: rest };
  }

  // ── R42: command HEIGHTENINGS (Spell-Mastery mode) ───────────────────────
  // The bare/forgiving command form is always free; precision/power SWITCHES
  // are gated on INTERACTIVE input until bought at a shop (bq-heighten). Scripts
  // (ctx.interactive false) and non-mastery dungeons are never restricted.
  // Per command: short = gated single-letter flags; long = --form -> short key;
  // token = standalone words (find). Keys are the canonical flag in cmd:flag.
  var HEIGHTEN = {
    grep: { short: { i: 1, n: 1, v: 1, o: 1, c: 1, r: 1, E: 1 },
            long: { 'ignore-case': 'i', 'line-number': 'n', 'invert-match': 'v', 'only-matching': 'o', count: 'c', recursive: 'r', 'extended-regexp': 'E' } },
    // -l (long) and -h (human sizes) are FREE even in mastery (the basic "look
    // in detail" that `ll` = `ls -lh` casts); only -a/-A (reveal hidden) and -R
    // (recurse the tree) stay earned, so hidden rooms + the secret ending remain
    // a bought power. (user 2026-06-12)
    ls:   { short: { a: 1, A: 1, R: 1 },
            long: { all: 'a', 'almost-all': 'A', recursive: 'R' } },
    find: { token: { '-type': 'type', '-maxdepth': 'maxdepth', '-mindepth': 'mindepth', '-exec': 'exec' } },
    sed:  { short: { i: 1 }, long: { 'in-place': 'i' } }
  };
  var HEIGHTEN_DESC = {
    'grep:i': 'ignore case', 'grep:n': 'number the lines', 'grep:v': 'invert the match', 'grep:o': 'print only the match',
    'grep:c': 'count matches', 'grep:r': 'search recursively', 'grep:E': 'extended regexp',
    'ls:a': 'show hidden things', 'ls:A': 'show hidden (no . / ..)', 'ls:R': 'recurse into rooms',
    'find:type': 'filter by type', 'find:maxdepth': 'limit depth', 'find:mindepth': 'skip shallow', 'find:exec': 'run a command on each hit',
    'sed:i': 'edit the file in place'
  };
  function blockHeighten(ctx, cmd, flag) {
    var key = cmd + ':' + flag, desc = HEIGHTEN_DESC[key] ? ' (' + HEIGHTEN_DESC[key] + ')' : '';
    err(ctx, '\x1b[1;33mThe  -' + flag + '  heightening for  ' + cmd + '  is not in your spellbook' + desc + '.\x1b[0m\n' +
      'The plain  ' + cmd + '  still works; buy this switch at the shop ( ./shop ) to wield it.\n');
  }
  // returns true (and reports) if an interactive, unbought gated flag is present
  function gateFlags(ctx, cmd, args) {
    if (!ctx.interactive || !NS.state.session.gated) return false;
    var spec = HEIGHTEN[cmd]; if (!spec) return false;
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (spec.token && spec.token[a] !== undefined) {
        var tf = spec.token[a];
        if (!NS.state.hasHeighten(cmd, tf)) { blockHeighten(ctx, cmd, tf); return true; }
        continue;
      }
      if (a.length > 2 && a.slice(0, 2) === '--') {
        var lf = spec.long && spec.long[a.slice(2)];
        if (lf && !NS.state.hasHeighten(cmd, lf)) { blockHeighten(ctx, cmd, lf); return true; }
        continue;
      }
      if (a.length > 1 && a.charAt(0) === '-' && a.charAt(1) !== '-' && spec.short) {
        for (var k = 1; k < a.length; k++) {
          var ch = a.charAt(k);
          if (spec.short[ch] && !NS.state.hasHeighten(cmd, ch)) { blockHeighten(ctx, cmd, ch); return true; }
        }
      }
    }
    return false;
  }
  // R30/R42/R51: in Spell-Mastery mode the two "see the whole map" spells (find,
  // tree) run in an APPRENTICE form until learned (spellstone / shop Tome) - they
  // reveal only rooms you have ALREADY visited, not the whole unexplored maze (or
  // its hidden rooms). Scripts and non-mastery dungeons always get the full,
  // whole-map version (the spellbook is never a hard gate outside mastery).
  function spellApprentice(ctx, cmd) {
    return !!(ctx.interactive && NS.state.session.gated && !(NS.state.session.spells || {})[cmd]);
  }
  function discoveredSet() {
    var d = {};
    ((NS.game && NS.game.discoveredList) ? NS.game.discoveredList() : []).forEach(function (p) { d[p] = true; });
    return d;
  }
  function apprenticeNote(cmd) {
    return '\x1b[2m(apprentice ' + cmd + ': you see only rooms you have explored - learn the full spell ' +
      '(a spellstone, or a Tome at  ./shop ) to reveal the rest)\x1b[0m\n';
  }

  function inputText(ctx, files) {
    if (files && files.length) {
      var txt = '', okAny = false;
      for (var i = 0; i < files.length; i++) {
        if (files[i] === '-') { txt += (ctx.stdin || ''); okAny = true; continue; }
        var r = NS.vfs.readFile(files[i], co());
        if (r.ok) { txt += r.content; okAny = true; }
      }
      return { text: txt, ok: okAny };
    }
    return { text: ctx.stdin || '', ok: true };
  }
  function lines(text) { var t = text.replace(/\n$/, ''); return t === '' ? [] : t.split('\n'); }

  // ── ls (GNU coreutils-style) ─────────────────────────────────────────
  var LS_TIME = new Date();      // one mtime for the whole seeded dungeon
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function padL(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
  function padR(s, n) { s = String(s); while (s.length < n) s = s + ' '; return s; }
  function z2(n) { return (n < 10 ? '0' : '') + n; }
  function lsDate(d) { return MON[d.getMonth()] + ' ' + padL(d.getDate(), 2) + ' ' + z2(d.getHours()) + ':' + z2(d.getMinutes()); }
  function lsMode(node) {
    if (NS.vfs.isLink(node)) return 'lrwxrwxrwx';
    var type = NS.vfs.isDir(node) ? 'd' : '-';
    var m = NS.vfs.modeOf(node);                    // R24: reflect the REAL owner/other rwx bits
    function rwx(b) { return (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-'); }
    return type + rwx((m >> 6) & 7) + rwx((m >> 3) & 7) + rwx(m & 7);
  }
  function lsSize(node) { return NS.vfs.isDir(node) ? 4096 : NS.vfs.isLink(node) ? (node.target || '').length : (node.content || '').length; }
  function lsNlink(node) { if (!NS.vfs.isDir(node)) return 1; var n = 2, ch = node.children; for (var k in ch) if (NS.vfs.isDir(ch[k])) n++; return n; }
  function lsBlocks(node) { if (NS.vfs.isLink(node)) return 0; if (NS.vfs.isDir(node)) return 4; var s = (node.content || '').length; return s > 0 ? Math.ceil(s / 4096) * 4 : 0; }
  function humanSize(n) {
    if (n < 1024) return String(n);
    var u = ['K', 'M', 'G', 'T'], i = -1, v = n;
    do { v /= 1024; i++; } while (v >= 1024 && i < u.length - 1);
    return (v >= 10 ? String(Math.round(v)) : (Math.ceil(v * 10) / 10).toFixed(1)) + u[i];
  }
  // Ubuntu default dircolors: dirs bold-blue, executables bold-green, symlinks bold-cyan.
  function lsColor(node) { return NS.vfs.isDir(node) ? '01;34' : NS.vfs.isLink(node) ? '01;36' : NS.vfs.isExec(node) ? '01;32' : null; }
  function lsPaint(name, node, useColor) { var c = lsColor(node); return (useColor && c) ? ('\x1b[' + c + 'm' + name + '\x1b[0m') : name; }
  function lsClass(node, on) { if (!on) return ''; if (NS.vfs.isDir(node)) return '/'; if (NS.vfs.isLink(node)) return '@'; if (NS.vfs.isExec(node)) return '*'; return ''; }
  function lsKey(name) { return name.replace(/^\.+/, '').toLowerCase(); }

  function ls(ctx, args) {
    if (gateFlags(ctx, 'ls', args)) return 2;                  // R42
    var pf = parseFlags(args, {}), f = pf.flags;
    var operands = pf.rest.length ? pf.rest : ['.'];
    var all = !!(f.a || f.all), almost = !!(f.A || f['almost-all']);
    var long = !!(f.l), human = !!(f.h || f['human-readable']);
    var classifyOn = !!(f.F || f.classify), one = !!(f['1']);
    var dirSelf = !!(f.d || f.directory), reverse = !!(f.r || f.reverse);
    var useColor = !!ctx.io.isTTY;
    if (!useColor) one = true;          // GNU ls defaults to one-per-line when stdout isn't a tty
    var status = 0, files = [], dirs = [];

    operands.forEach(function (p) {
      var r = NS.vfs.resolve(p, co());
      if (!r.ok) { err(ctx, "ls: cannot access '" + p + "': No such file or directory\n"); status = 2; return; }
      if (dirSelf || !NS.vfs.isDir(r.node)) files.push({ name: p, node: r.node });
      else if (!NS.vfs.canAccess(r.node, 'r')) { err(ctx, "ls: cannot open directory '" + p + "': Permission denied\n"); status = 2; }   // R24
      else dirs.push({ name: p, node: r.node });
    });

    var blocks = [];
    if (files.length) blocks.push(renderEntries(files));
    dirs.forEach(function (d) { blocks.push(((operands.length > 1) ? d.name + ':\n' : '') + renderEntries(gather(d))); });
    out(ctx, blocks.filter(function (s) { return s !== ''; }).join('\n'));
    return status;

    function gather(d) {
      var entries = [];
      if (all) {
        entries.push({ name: '.', node: d.node });
        var pr = NS.vfs.resolve(d.name + '/..', co());
        entries.push({ name: '..', node: pr.ok ? pr.node : d.node });
      }
      var ch = d.node.children;
      for (var k in ch) { if (!all && !almost && k.charAt(0) === '.') continue; entries.push({ name: k, node: ch[k] }); }
      entries.sort(function (a, b) { var ka = lsKey(a.name), kb = lsKey(b.name); return ka < kb ? -1 : ka > kb ? 1 : (a.name < b.name ? -1 : 1); });
      if (reverse) entries.reverse();
      return entries;
    }
    function renderEntries(entries) {
      if (long) return renderLong(entries);
      if (!entries.length) return '';
      if (one) return entries.map(function (e) { return lsPaint(e.name, e.node, useColor) + lsClass(e.node, classifyOn); }).join('\n') + '\n';
      return columnize(entries.map(function (e) {
        return { plain: e.name + lsClass(e.node, classifyOn), colored: lsPaint(e.name, e.node, useColor) + lsClass(e.node, classifyOn) };
      }));
    }
    function renderLong(entries) {
      if (!entries.length) return '';
      var rows = entries.map(function (e) {
        var own = NS.vfs.ownerOf(e.node);           // R24: the node's real owner, not the viewer
        return {
          mode: lsMode(e.node), nlink: String(lsNlink(e.node)), owner: own, group: NS.vfs.groupOf(e.node) || own,   // R31
          size: human ? humanSize(lsSize(e.node)) : String(lsSize(e.node)), date: lsDate(LS_TIME),
          name: lsPaint(e.name, e.node, useColor) + lsClass(e.node, classifyOn) + (NS.vfs.isLink(e.node) ? ' -> ' + e.node.target : '')
        };
      });
      var wN = 0, wS = 0, wO = 0, wG = 0;
      rows.forEach(function (r) { wN = Math.max(wN, r.nlink.length); wS = Math.max(wS, r.size.length); wO = Math.max(wO, r.owner.length); wG = Math.max(wG, r.group.length); });
      var total = 0; entries.forEach(function (e) { total += lsBlocks(e.node); });
      var lines2 = ['total ' + (human ? humanSize(total * 1024) : String(total))];
      rows.forEach(function (r) { lines2.push(r.mode + ' ' + padL(r.nlink, wN) + ' ' + padR(r.owner, wO) + ' ' + padR(r.group, wG) + ' ' + padL(r.size, wS) + ' ' + r.date + ' ' + r.name); });
      return lines2.join('\n') + '\n';
    }
  }

  // GNU column-major layout to an 80-column width.
  function columnize(items) {
    var W = 80, gap = 2, n = items.length;
    if (!n) return '';
    var maxLen = 0; items.forEach(function (i) { maxLen = Math.max(maxLen, i.plain.length); });
    var cols = Math.max(1, Math.min(n, Math.floor((W + gap) / (maxLen + gap))));
    var rows = Math.ceil(n / cols); cols = Math.ceil(n / rows);
    var colW = [];
    for (var c = 0; c < cols; c++) { var m = 0; for (var r = 0; r < rows; r++) { var idx = c * rows + r; if (idx < n) m = Math.max(m, items[idx].plain.length); } colW[c] = m; }
    var s = '';
    for (var rr = 0; rr < rows; rr++) {
      var line = '';
      for (var cc = 0; cc < cols; cc++) { var i2 = cc * rows + rr; if (i2 < n) { var it = items[i2]; line += it.colored + (cc < cols - 1 ? new Array(colW[cc] - it.plain.length + gap + 1).join(' ') : ''); } }
      s += line + '\n';
    }
    return s;
  }

  // ── cat ────────────────────────────────────────────────────────────────
  function cat(ctx, args) {
    var pf = parseFlags(args), files = pf.rest;
    if (!files.length) { out(ctx, ctx.stdin || ''); return 0; }
    var status = 0;
    files.forEach(function (fn) {
      if (fn === '-') { out(ctx, ctx.stdin || ''); return; }
      if (NS.vfs.exists(fn, co()) && !NS.vfs.canReach(fn, 'r', co())) { err(ctx, 'cat: ' + fn + ': Permission denied\n'); status = 1; return; }   // R24: traverse + read
      var r = NS.vfs.readFile(fn, co());
      if (!r.ok) { err(ctx, 'cat: ' + fn + ': ' + (r.error === 'EISDIR' ? 'Is a directory' : 'No such file or directory') + '\n'); status = 1; return; }
      out(ctx, r.content);
      // R66: reading a `hint` breadcrumb spends from the hint budget, once per
      // breadcrumb (re-reading the same one in a room does not re-charge).
      if (/(^|\/)hint$/.test(fn)) {
        var H = NS.state.session.hints || (NS.state.session.hints = { used: 0, budget: 5, seen: {} });
        if (!H.seen) H.seen = {};
        var key = cwd() + '|' + fn;
        if (!H.seen[key]) { H.seen[key] = true; H.used = (H.used || 0) + 1; NS.state.emit(); }
      }
      // R128: reading a carcass ALWAYS adds a note. When Roaming Monsters (R89) is
      // active it WARNS that the body may draw scavengers back and points at  rm ;
      // otherwise a neutral, honest line (the body never respawns without it).
      if (/(^|\/)(carcass|rubble)$/.test(fn)) {
        var fbase = fn.replace(/^.*\//, '');
        var roaming = NS.game && NS.game.respawnInfo && NS.game.respawnInfo().on;
        if (roaming) out(ctx, '\n\x1b[2mThe carrion stink lingers - leaving it here may draw wandering scavengers back to this room. ' +
          '\x1b[0mClear it with  \x1b[1;33mrm ' + fbase + '\x1b[0m\x1b[2m.\x1b[0m\n');
        else out(ctx, '\n\x1b[2mCold and harmless now; nothing here will trouble you again.\x1b[0m\n');
      }
    });
    return status;
  }

  // ── file mutators ───────────────────────────────────────────────────────
  function touch(ctx, args) { parseFlags(args).rest.forEach(function (p) { NS.vfs.touch(p, co()); }); return 0; }
  function mkdir(ctx, args) {
    var pf = parseFlags(args), parents = !!(pf.flags.p || pf.flags.parents), status = 0;
    if (!pf.rest.length) { err(ctx, 'mkdir: missing operand\n'); return 1; }
    pf.rest.forEach(function (p) {
      if (parents) { NS.vfs.mkdirp(p, co()); return; }
      if (NS.vfs.lexists(p, co())) { err(ctx, "mkdir: cannot create directory '" + p + "': File exists\n"); status = 1; return; }
      var pr = NS.vfs.resolveParent(p, co());
      if (!pr.ok || !NS.vfs.isDir(pr.dir)) { err(ctx, "mkdir: cannot create directory '" + p + "': No such file or directory\n"); status = 1; return; }
      pr.dir.children[pr.name] = { type: 'dir', name: pr.name, children: {} };
      NS.state.emit();
    });
    return status;
  }
  function rm(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, status = 0;
    pf.rest.forEach(function (p) {
      var r = NS.vfs.rm(p, { cwd: cwd(), force: !!f.f, recursive: !!(f.r || f.R) });
      if (!r.ok && !f.f) { err(ctx, 'rm: cannot remove \'' + p + '\': ' + (r.error === 'EISDIR' ? 'Is a directory' : 'No such file or directory') + '\n'); status = 1; }
    });
    return status;
  }
  function cp(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, r = pf.rest, recursive = !!(f.r || f.R || f.a);
    if (r.length === 0) { err(ctx, 'cp: missing file operand\n'); return 1; }
    if (r.length === 1) { err(ctx, "cp: missing destination file operand after '" + r[0] + "'\n"); return 1; }
    var dst = r.pop(), status = 0;
    r.forEach(function (s) {
      if (!NS.vfs.lexists(s, co())) { err(ctx, "cp: cannot stat '" + s + "': No such file or directory\n"); status = 1; return; }
      var res = NS.vfs.cp(s, dst, { cwd: cwd(), recursive: recursive });
      if (!res.ok) { err(ctx, res.error === 'EISDIR' ? "cp: -r not specified; omitting directory '" + s + "'\n" : "cp: cannot create regular file '" + dst + "'\n"); status = 1; }
    });
    return status;
  }
  function mv(ctx, args) {
    var pf = parseFlags(args), r = pf.rest;
    if (r.length === 0) { err(ctx, 'mv: missing file operand\n'); return 1; }
    if (r.length === 1) { err(ctx, "mv: missing destination file operand after '" + r[0] + "'\n"); return 1; }
    var dst = r.pop(), status = 0;
    r.forEach(function (s) {
      if (!NS.vfs.lexists(s, co())) { err(ctx, "mv: cannot stat '" + s + "': No such file or directory\n"); status = 1; return; }
      var res = NS.vfs.mv(s, dst, co());
      if (!res.ok) { err(ctx, "mv: cannot move '" + s + "' to '" + dst + "'\n"); status = 1; }
    });
    return status;
  }
  function ln(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, r = pf.rest;
    if (r.length < 1) { err(ctx, 'ln: missing operand\n'); return 1; }
    var target = r[0], link = r[1] || U.basename(target);
    var res = NS.vfs.symlink(target, link, { cwd: cwd(), force: !!f.f });
    if (!res.ok) { err(ctx, 'ln: failed to create symbolic link \'' + link + '\'\n'); return 1; }
    return 0;
  }
  function unlinkB(ctx, args) { var p = args[0]; if (!p) return 1; var r = NS.vfs.rm(p, { cwd: cwd(), force: true }); return r.ok ? 0 : 1; }
  function chmod(ctx, args) {
    // F9: do NOT parseFlags here - a symbolic mode like `-x` would be eaten as
    // a flag and `chmod -x file` silently no-oped. The first arg IS the mode.
    var r = args.filter(function (a) { return a !== '--'; });
    if (r.length < 2) { return 0; }
    var mode = r[0], files = r.slice(1);
    if (/^[0-7]{3}$/.test(mode)) {                       // R24: octal mode -> real owner/other rwx
      var m = parseInt(mode, 8);
      files.forEach(function (p) { NS.vfs.chmod(p, m, co()); });
      return 0;
    }
    var onExec = /\+x/.test(mode) ? true : /-x/.test(mode) ? false : null;   // symbolic +x/-x
    files.forEach(function (p) { if (onExec !== null) NS.vfs.chmodX(p, onExec, co()); });
    return 0;
  }
  function chownC(ctx, args) {                           // R24: chown OWNER file...
    var pf = parseFlags(args), r = pf.rest;
    if (r.length < 2) { return 0; }
    var owner = r[0].split(':')[0], grp = r[0].split(':')[1], files = r.slice(1), status = 0;
    files.forEach(function (p) {
      var res = NS.vfs.chown(p, owner, co());
      if (grp) NS.vfs.chgrp(p, grp, co());              // R31: chown user:group form
      if (!res.ok) { err(ctx, 'chown: cannot access \'' + p + '\'\n'); status = 1; }
    });
    return status;
  }
  function chgrpC(ctx, args) {                           // R31: chgrp GROUP file...
    var pf = parseFlags(args), r = pf.rest;
    if (r.length < 2) { return 0; }
    var group = r[0], files = r.slice(1), status = 0;
    files.forEach(function (p) { var res = NS.vfs.chgrp(p, group, co()); if (!res.ok) { err(ctx, 'chgrp: cannot access \'' + p + '\'\n'); status = 1; } });
    return status;
  }

  // ── text tools ──────────────────────────────────────────────────────────
  function grep(ctx, args) {
    if (gateFlags(ctx, 'grep', args)) return 2;                // R42
    var pf = parseFlags(args, {}), f = pf.flags, r = pf.rest;
    var quiet = !!(f.q || f.quiet), only = !!(f.o || f['only-matching']), inv = !!(f.v || f['invert-match']);
    var ic = !!(f.i), nflag = !!(f.n), cflag = !!(f.c), fixed = !!(f.F || f['fixed-strings']);
    if (!r.length) return 1;
    var patt = r.shift();
    var re, gre;
    try { re = new RegExp(fixed ? patt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : patt, ic ? 'i' : ''); }
    catch (e) { re = new RegExp(patt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), ic ? 'i' : ''); }
    gre = new RegExp(re.source, 'g' + (ic ? 'i' : ''));

    var sources;
    if (r.length) sources = r.map(function (fn) {
      if (fn === '-') return { name: '(standard input)', text: ctx.stdin || '' };
      var rd = NS.vfs.readFile(fn, co());
      return { name: fn, text: rd.ok ? rd.content : null, err: rd.ok ? null : rd.error };
    });
    else sources = [{ name: null, text: ctx.stdin || '' }];

    var multi = r.length > 1, anyFound = false, hadErr = false, buf = [];
    sources.forEach(function (src) {
      if (src.text === null) { err(ctx, "grep: " + src.name + ": " + (src.err === 'EISDIR' ? 'Is a directory' : 'No such file or directory') + "\n"); hadErr = true; return; }
      var ls = lines(src.text), c = 0;
      for (var i = 0; i < ls.length; i++) {
        var m = re.test(ls[i]); if (inv) m = !m;
        if (m) {
          anyFound = true; c++;
          if (!quiet && !cflag) {
            var pre = (multi ? src.name + ':' : '') + (nflag ? (i + 1) + ':' : '');
            if (only && !inv) { var mm = ls[i].match(gre); if (mm) mm.forEach(function (x) { buf.push(pre + x); }); }
            else buf.push(pre + ls[i]);
          }
        }
      }
      if (cflag && !quiet) buf.push((multi ? src.name + ':' : '') + c);
    });
    if (!quiet && buf.length) out(ctx, buf.join('\n') + '\n');
    return anyFound ? 0 : (hadErr ? 2 : 1);
  }

  function compileSed(script) {
    var cmds = [];
    script.split(';').forEach(function (part) {
      part = part.replace(/^\s+/, '');
      if (part.charAt(0) !== 's') return;
      var d = part.charAt(1);
      // split into pat / rep / flags on unescaped delimiter
      var seg = [], cur = '', i = 2;
      while (i < part.length && seg.length < 2) {
        var c = part[i];
        if (c === '\\' && part[i + 1] === d) { cur += d; i += 2; continue; }
        if (c === d) { seg.push(cur); cur = ''; i++; continue; }
        cur += c; i++;
      }
      var rest = part.slice(i);
      var fl = '';
      var dEnd = rest.indexOf(d);
      if (dEnd >= 0) { fl = rest.slice(dEnd + 1); } else { fl = rest; }
      var pat = seg[0] || '', rep = seg[1] || '';
      var gi = (fl.indexOf('g') >= 0 ? 'g' : '') + (fl.indexOf('i') >= 0 ? 'i' : '');
      var jsrep = rep.replace(/\$/g, '$$$$').replace(/&/g, '$$&').replace(/\\(\d)/g, '$$$1');
      var re; try { re = new RegExp(pat, gi); } catch (e) { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), gi); }
      cmds.push({ re: re, rep: jsrep });
    });
    return cmds;
  }
  function applySed(cmds, text) {
    return text.split('\n').map(function (line) {
      for (var i = 0; i < cmds.length; i++) line = line.replace(cmds[i].re, cmds[i].rep);
      return line;
    }).join('\n');
  }
  function sed(ctx, args) {
    if (gateFlags(ctx, 'sed', args)) return 2;                 // R42
    var script = null, files = [], inplace = false, i = 0;
    for (; i < args.length; i++) {
      var a = args[i];
      if (a === '-i' || a === '--in-place') { inplace = true; continue; }
      if (a.indexOf('-i') === 0 && a.length > 2) { inplace = true; continue; }
      if (a === '-e') { script = (script ? script + ';' : '') + (args[++i] || ''); continue; }
      if (a === '-n' || a === '-r' || a === '-E') continue;
      if (script === null) { script = a; continue; }
      files.push(a);
    }
    var cmds = compileSed(script || '');
    if (inplace && files.length) {
      files.forEach(function (fn) { var r = NS.vfs.readFile(fn, co()); if (r.ok) NS.vfs.writeFile(fn, applySed(cmds, r.content), co()); });
      return 0;
    }
    var src = inputText(ctx, files);
    out(ctx, applySed(cmds, src.text));
    return 0;
  }

  function cut(ctx, args) {
    var pf = parseFlags(args, { b: 1, c: 1, d: 1, f: 1 }), f = pf.flags;
    var src = inputText(ctx, pf.rest);
    var range = f.b || f.c;
    function pickChars(line) {
      if (!range) return line;
      var parts = String(range).split(',');
      var resStr = '';
      parts.forEach(function (rg) {
        var m = /^(\d*)-(\d*)$/.exec(rg);
        if (m) { var a = m[1] ? +m[1] : 1, b = m[2] ? +m[2] : line.length; resStr += line.slice(a - 1, b); }
        else { var idx = +rg; resStr += line.charAt(idx - 1) || ''; }
      });
      return resStr;
    }
    function pickFields(line) {
      var d = f.d || '\t'; var arr = line.split(d);
      var fld = String(f.f || '1').split(',');
      var picked = [];
      fld.forEach(function (rg) { var m = /^(\d+)-(\d*)$/.exec(rg); if (m) { var a = +m[1], b = m[2] ? +m[2] : arr.length; for (var k = a; k <= b; k++) if (arr[k - 1] != null) picked.push(arr[k - 1]); } else { var idx = +rg; if (arr[idx - 1] != null) picked.push(arr[idx - 1]); } });
      return picked.join(d);
    }
    var result = lines(src.text).map(f.f ? pickFields : pickChars);
    out(ctx, result.join('\n') + (result.length ? '\n' : ''));
    return 0;
  }

  function basenameC(ctx, args) {
    var p = args[0] || '', suf = args[1] || '';
    var b = U.basename(p);
    if (suf && b.slice(-suf.length) === suf) b = b.slice(0, -suf.length);
    out(ctx, b + '\n'); return 0;
  }
  function dirnameC(ctx, args) { out(ctx, U.dirname(args[0] || '') + '\n'); return 0; }

  function seqC(ctx, args) {
    var a = args.map(Number), first = 1, step = 1, last;
    if (a.length === 1) { last = a[0]; }
    else if (a.length === 2) { first = a[0]; last = a[1]; }
    else { first = a[0]; step = a[1]; last = a[2]; }
    var res = [];
    if (step === 0) step = 1;
    if (step > 0) for (var x = first; x <= last; x += step) res.push(x);
    else for (var y = first; y >= last; y += step) res.push(y);
    out(ctx, res.join('\n') + (res.length ? '\n' : ''));
    return 0;
  }

  function headTail(isHead) {
    return function (ctx, args) {
      var pf = parseFlags(args, { n: 1 }), n = parseInt(pf.flags.n, 10); if (isNaN(n)) n = 10;
      var src = inputText(ctx, pf.rest), ls = lines(src.text);
      var sel = isHead ? ls.slice(0, n) : ls.slice(Math.max(0, ls.length - n));
      out(ctx, sel.join('\n') + (sel.length ? '\n' : ''));
      return 0;
    };
  }
  function wc(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, files = pf.rest;
    function counts(t) { return { l: (t.match(/\n/g) || []).length, w: (t.trim() ? t.trim().split(/\s+/).length : 0), c: t.length }; }
    function fmt(cc, name) {
      var sel = [];
      if (f.l) sel.push(cc.l); if (f.w) sel.push(cc.w); if (f.c || f.m) sel.push(cc.c);
      if (!sel.length) sel = [cc.l, cc.w, cc.c];
      var width = Math.max.apply(null, sel.map(function (x) { return String(x).length; }));
      return sel.map(function (x) { return padL(x, width); }).join(' ') + (name ? ' ' + name : '');
    }
    if (files.length) {
      var lns = [];
      files.forEach(function (fn) { var rd = NS.vfs.readFile(fn, co()); if (!rd.ok) { err(ctx, 'wc: ' + fn + ': No such file or directory\n'); return; } lns.push(fmt(counts(rd.content), fn)); });
      out(ctx, lns.join('\n') + (lns.length ? '\n' : ''));
    } else { out(ctx, fmt(counts(ctx.stdin || ''), '') + '\n'); }
    return 0;
  }
  function sortC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, src = inputText(ctx, pf.rest), ls = lines(src.text);
    ls.sort(); if (f.r) ls.reverse();
    out(ctx, ls.join('\n') + (ls.length ? '\n' : '')); return 0;
  }
  // R53/R56: uniq - collapse ADJACENT duplicate lines (sort first, as on a real
  // box). -c prefixes counts, -d shows only repeated lines, -u only singletons.
  function uniqC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, ls = lines(inputText(ctx, pf.rest).text);
    var groups = [];
    ls.forEach(function (l) {
      if (groups.length && groups[groups.length - 1].line === l) groups[groups.length - 1].n++;
      else groups.push({ line: l, n: 1 });
    });
    if (f.d) groups = groups.filter(function (g) { return g.n > 1; });
    if (f.u) groups = groups.filter(function (g) { return g.n === 1; });
    var res = groups.map(function (g) { return f.c ? padL(g.n, 7) + ' ' + g.line : g.line; });
    out(ctx, res.join('\n') + (res.length ? '\n' : '')); return 0;
  }

  // ── find ────────────────────────────────────────────────────────────────
  function find(ctx, args) {
    if (gateFlags(ctx, 'find', args)) return 2;                // R42
    var appr = spellApprentice(ctx, 'find'), disc = appr ? discoveredSet() : null;   // R51
    var roots = [], namePat = null, typeFilter = null, i = 0;
    for (; i < args.length; i++) {
      var a = args[i];
      if (a === '-name') { namePat = args[++i]; continue; }
      if (a === '-type') { typeFilter = args[++i]; continue; }
      if (a === '-maxdepth' || a === '-mindepth') { i++; continue; }
      if (a.charAt(0) === '-') continue;
      roots.push(a);
    }
    if (!roots.length) roots = ['.'];
    var re = namePat ? new RegExp('^' + namePat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$') : null;
    var results = [];
    roots.forEach(function (root) {
      var r = NS.vfs.resolve(root, co());
      if (!r.ok) { err(ctx, 'find: \'' + root + '\': No such file or directory\n'); return; }
      walk(root, NS.vfs.pathOf(r.parts), r.node);
    });
    function typeOk(node) { if (!typeFilter) return true; if (typeFilter === 'f') return NS.vfs.isFile(node); if (typeFilter === 'd') return NS.vfs.isDir(node); if (typeFilter === 'l') return NS.vfs.isLink(node); return true; }
    function walk(path, abs, node) {
      var name = U.basename(path);
      if ((!re || re.test(name)) && typeOk(node)) results.push(path);
      if (NS.vfs.isDir(node)) {
        if (!NS.vfs.canAccess(node, 'r')) { err(ctx, "find: '" + path + "': Permission denied\n"); return; }   // R28: don't peek inside locked dirs
        if (appr && !disc[abs]) return;     // R51 apprentice: do not peer into rooms you have not visited
        var ch = node.children, keys = Object.keys(ch).sort();
        keys.forEach(function (k) { walk(path === '/' ? '/' + k : path + '/' + k, abs === '/' ? '/' + k : abs + '/' + k, ch[k]); });
      }
    }
    out(ctx, results.join('\n') + (results.length ? '\n' : ''));
    if (appr) out(ctx, apprenticeNote('find'));
    return 0;
  }

  // ── tree ──────────────────────────────────────────────────────────────
  function tree(ctx, args) {
    var appr = spellApprentice(ctx, 'tree'), disc = appr ? discoveredSet() : null;   // R51
    var pf = parseFlags(args), classify = !!(pf.flags.F), all = !!(pf.flags.a);
    var root = pf.rest[0] || '.';
    var r = NS.vfs.resolve(root, co());
    if (!r.ok) { err(ctx, root + ' [error opening dir]\n'); return 1; }
    if (NS.vfs.isDir(r.node) && !NS.vfs.canAccess(r.node, 'r')) { out(ctx, root + '  [error opening dir]\n\n0 directories, 0 files\n'); return 1; }   // R28
    var dirs = 0, files = 0, lines2 = [root];
    function rec(node, prefix, abs) {
      if (!NS.vfs.isDir(node)) return;
      var ks = Object.keys(node.children).filter(function (k) { return all || k.charAt(0) !== '.'; }).sort();
      ks.forEach(function (k, idx) {
        var child = node.children[k], last = idx === ks.length - 1, childAbs = abs === '/' ? '/' + k : abs + '/' + k;
        var locked = NS.vfs.isDir(child) && !NS.vfs.canAccess(child, 'r');     // R28
        var unseen = appr && NS.vfs.isDir(child) && !disc[childAbs];           // R51: room you have not visited
        var tag = locked ? '  [error opening dir]' : (unseen ? '  \x1b[2m[unexplored]\x1b[0m' : '');
        var label = k + (classify ? (NS.vfs.isDir(child) ? '/' : NS.vfs.isLink(child) ? '@' : NS.vfs.isExec(child) ? '*' : '') : '') + tag;
        lines2.push(prefix + (last ? '└── ' : '├── ') + label);
        if (NS.vfs.isDir(child)) { dirs++; if (!locked && !unseen) rec(child, prefix + (last ? '    ' : '│   '), childAbs); }
        else files++;
      });
    }
    rec(r.node, '', NS.vfs.pathOf(r.parts));
    out(ctx, lines2.join('\n') + '\n\n' + dirs + ' director' + (dirs === 1 ? 'y' : 'ies') + ', ' + files + ' file' + (files === 1 ? '' : 's') + '\n');
    if (appr) out(ctx, apprenticeNote('tree'));
    return 0;
  }

  // ── base64 / sha256sum ─────────────────────────────────────────────────
  function base64C(ctx, args) {
    var pf = parseFlags(args), decode = !!(pf.flags.d || pf.flags.decode);
    var src = inputText(ctx, pf.rest), text = src.text;
    try {
      if (decode) out(ctx, atob(text.replace(/\s+/g, '')));
      else out(ctx, btoa(text).replace(/(.{76})/g, '$1\n').replace(/\n$/, '') + '\n');
    } catch (e) { err(ctx, 'base64: invalid input\n'); return 1; }
    return 0;
  }
  async function sha256sum(ctx, args) {
    var pf = parseFlags(args), check = !!(pf.flags.c || pf.flags.check);
    if (check) {
      var fn = pf.rest[0]; var rd = NS.vfs.readFile(fn, co());
      if (!rd.ok) { err(ctx, 'sha256sum: ' + fn + ': No such file or directory\n'); return 1; }
      var allOk = true;
      var rows = lines(rd.content);
      for (var i = 0; i < rows.length; i++) {
        var m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(rows[i].trim()); if (!m) continue;
        var fr = NS.vfs.readFile(m[2], co());
        var h = fr.ok ? await sha256hex(fr.content) : '';
        var good = (h === m[1]);
        if (!good) allOk = false;
        out(ctx, m[2] + ': ' + (good ? 'OK' : 'FAILED') + '\n');
      }
      return allOk ? 0 : 1;
    }
    var files = pf.rest;
    if (!files.length) { var hh = await sha256hex(ctx.stdin || ''); out(ctx, hh + '  -\n'); return 0; }
    for (var k = 0; k < files.length; k++) {
      var f2 = NS.vfs.readFile(files[k], co());
      if (!f2.ok) { err(ctx, 'sha256sum: ' + files[k] + ': No such file or directory\n'); continue; }
      out(ctx, (await sha256hex(f2.content)) + '  ' + files[k] + '\n');
    }
    return 0;
  }

  // ── sleep: real now (R5 countdown effects), capped at 5s so the
  // single-tab REPL can never be parked for long ───────────────────────────
  function sleepC(ctx, args) {
    var s = parseFloat(args && args[0]) || 0;
    if (!(s > 0)) return 0;
    return new Promise(function (r) { setTimeout(function () { r(0); }, Math.min(s, 5) * 1000); });
  }

  // ── man (R4): one-paragraph in-world pages for every taught command ─────
  // [summary, description] - descriptions are plain prose, wrapped at print.
  var MAN_PAGES = {
    ls:       ['light a torch and see what is in the room',
               'Lists what lies in the current room (rooms are directories). Use ls -F to mark what each thing is: a trailing / is a doorway, a * is something you can run. ls -a reveals hidden things (names that begin with a dot), and ls -l tells the long tale of each one.'],
    cd:       ['walk through a doorway',
               'cd <room> steps into a room and cd .. climbs back the way you came (chain it, cd ../.., to climb several at once). cd with no room name does nothing - you always move on purpose. Rooms are directories; your position in the tree is the whole game.'],
    pwd:      ['ask the walls where you stand',
               'Prints the full path of the room you occupy, from the dungeon root down to here. When the dark all looks the same, pwd never lies.'],
    cat:      ['read a scroll aloud',
               'Prints the contents of a file. cat scroll.txt reads the scroll at your feet; cat works on anything readable you find. Pipe it onward (cat runes | grep light) to study as you read.'],
    echo:     ['speak words into the dark',
               'Prints its arguments. With -e it interprets escapes such as \\n (a new line) and \\b (rub out the last character). Speak a charm to inspect it: echo $HP.'],
    printf:   ['speak with precise diction',
               'Like echo but exacting: printf "%s\\n" word prints word and a newline, and nothing you did not ask for. Escapes like \\b and \\n are always honoured.'],
    export:   ['bind a charm to a name',
               'Sets an environment variable, e.g. export HP=10. Your HP ($HP) and backpack ($I) live in such charms; unset removes one, and echo $NAME peeks at one.'],
    alias:    ['teach the shell a nickname',
               "alias ll='ls -alh' makes ll cast the longer spell. alias alone lists every nickname you know. Nicknames survive death in these catacombs."],
    read:     ['listen for an answer',
               'Pauses a running script and waits for you to type a line, storing it in a variable: read REPLY. Many creatures down here use it to hear what you say.'],
    grep:     ['sift text for a pattern',
               'grep rune scroll.txt prints the lines of scroll.txt containing rune. -i ignores case, -n numbers the lines, -v inverts the match, and -q stays silent, only setting the exit status for scripts to test.'],
    find:     ['search the deeps for a name',
               'find . -name key hunts every passage below this room for things named key. -type d finds only rooms, -type f only items. The deeper the tree, the more find earns its keep.'],
    cp:       ['conjure a copy',
               'cp source target duplicates a thing. cp shelves/dusty/key . pulls a copy into the room you stand in. The original remains untouched.'],
    mv:       ['move or rename a thing',
               'mv old new renames; mv thing room/ relocates. The thing itself is unchanged - only its place in the world moves.'],
    rm:       ['destroy a thing forever',
               'Removes a file. There is no undo in the catacombs, so look twice (ls) and cut once. rm -r fells a whole room and everything below it.'],
    touch:    ['will a thing into being',
               'Creates an empty file if none exists, e.g. touch offering. Some doors only open when the right name rests on the floor.'],
    mkdir:    ['carve a new room',
               'mkdir alcove digs a fresh room off this one. mkdir -p a/b/c carves the whole passage in a single stroke.'],
    chmod:    ['grant or revoke a power',
               'chmod +x thing makes a thing runnable (./thing); chmod -x takes that power away. A * in ls -F marks the things already so blessed.'],
    ln:       ['forge a magical link',
               'ln -s target door forges a symbolic doorway: stepping through door leads wherever target lies. test -L tells an honest door from a forged one.'],
    tree:     ['map every passage below',
               'Draws the room tree from here downward, connectors and all. What ls shows for one room, tree shows for the world beneath your feet.'],
    head:     ['read only the opening lines',
               'head -n 3 scroll.txt prints the first three lines. Useful when a scroll rambles.'],
    tail:     ['read only the closing lines',
               'tail -n 3 scroll.txt prints the last three lines, where prophecies hide their fine print.'],
    wc:       ['weigh a text',
               'Counts lines, words, and characters. ls | wc -l counts the things in a room without lighting every one.'],
    sort:     ['put lines in order',
               'Sorts its input line by line. Pipe anything through it (cat names | sort) to impose order on chaos.'],
    sed:      ['transmute text',
               "sed 's/lead/gold/' scroll.txt prints the scroll with the first lead on each line turned to gold. With -i the change is etched into the file itself."],
    cut:      ['slice fields from lines',
               "cut -d',' -f2 takes the second comma-separated field of each line. For when you need the marrow, not the bone."],
    tr:       ['transmute characters',
               "tr reads its input and swaps or strips letters: echo loud | tr a-z A-Z shouts back LOUD, tr -d aeiou drops the vowels, tr -s ' ' squeezes runs of spaces. It works on the stream you pipe in."],
    rev:      ['reverse each line',
               'rev flips every line back to front (echo abc | rev prints cba). Some wards read the same backward; rev shows you.'],
    tac:      ['cat, but backwards',
               'tac prints its lines last-first - the mirror of cat. Useful when the end of a scroll should be read first.'],
    nl:       ['number the lines',
               'nl numbers each non-blank line of its input (nl -ba numbers every line). Like cat with a tally down the margin.'],
    fold:     ['wrap long lines',
               'fold -w 40 breaks long lines so none runs past 40 characters. For taming a scroll too wide to read.'],
    paste:    ['stitch lines side by side',
               "paste a b lays two files into columns split by a tab (paste -d, joins with a comma); paste -s folds a file's lines onto one line."],
    comm:     ['compare two sorted texts',
               'comm a b shows, in three columns, lines only in a, only in b, and in both. -1/-2/-3 hide a column. Both files must already be sorted.'],
    awk:      ['a field-wise text engine',
               "awk '{print $2}' prints the second whitespace field of each line; awk -F: '{print $1}' splits on colons; awk '/rune/{print $1}' acts only on matching lines; awk 'END{print NR}' counts them. A whole language, here in miniature."],
    xargs:    ['turn input into arguments',
               'xargs takes the words it reads and hands them as arguments to a command: ls | xargs echo says them all on one line, and find ... | xargs rm removes each. -n1 runs the command once per word.'],
    uniq:     ['collapse repeated lines',
               'uniq drops ADJACENT duplicate lines, so sort first: sort heads | uniq shows each kind once, and sort heads | uniq -c counts them. -d keeps only the repeated lines, -u only the unrepeated.'],
    diff:     ['compare two texts line by line',
               'diff old new shows how to turn the first file into the second: < lines belong to the first, > to the second, with a / d / c marking adds, deletes, and changes. diff -u prints the unified @@ format patches use.'],
    base64:   ['encode or decode a cipher',
               'base64 scrambles text into the courier alphabet; base64 -d (or --decode) turns it back. Many sealed messages down here yield to it.'],
    sha256sum: ['fingerprint a text',
               'Prints the SHA-256 fingerprint of its input. Two texts with one fingerprint are one text; the catacombs use this to test offerings.'],
    basename: ['the last word of a path',
               'basename /entrance/cellar/key prints key. Strips away everything but the name itself.'],
    dirname:  ['the road leading to a path',
               'dirname /entrance/cellar/key prints /entrance/cellar - the room that holds the thing.'],
    seq:      ['count numbers aloud',
               'seq 5 counts 1 through 5, one per line; seq 2 2 10 counts by twos. The metronome of many a loop.'],
    file:     ['divine what a thing is',
               'file thing reports whether thing is a room, a scroll of text, a runnable script, or a forged link.'],
    sleep:    ['hold your breath',
               'sleep 1 waits one second before the next command. In these catacombs no breath is held longer than five seconds.'],
    clear:    ['wipe the slate',
               'Clears the terminal of everything but your prompt. The dungeon, your backpack, and your wounds remain exactly as they were.'],
    help:     ['recall your spell list',
               'Prints the spells (commands) these catacombs teach, grouped by purpose. When lost, start here.'],
    status:   ['take stock of yourself',
               'Reports your name, HP, location, backpack, and which dungeon you walk. The HUD panels mirror this readout.'],
    quest:    ['recall your purpose',
               'Prints your current aim - what the dungeon expects of you next. It changes as you progress.'],
    bestiary: ['study the foes you have met',
               'Lists every creature you have faced this delve - its fun name, its (type), the damage it deals, and how many times you have fought it. The hamburger menu opens the same catalogue as a window. Foes record themselves as each fight begins.'],
    type:     ['ask what a word truly is',
               'type ll reveals whether a word is an alias, a shell builtin, a function, or a command. Handy when a nickname shadows the real thing.'],
    whoami:   ['ask who you currently are',
               'Prints your EFFECTIVE user. You begin as adventurer; after su you become someone else, and whoami confirms it -- check it before trying a locked door to be sure you are the right person.'],
    su:       ['become another user',
               'su <user> takes on another identity, asking for that user password -- won from the guardian that holds it. As that user you gain their rights: to enter their locked rooms or read their treasures. su adventurer returns you to your own self.'],
    chown:    ['change a thing\'s owner',
               'chown <user> <thing> hands ownership to another user (chown user:group sets both). Mostly the dungeon does this to lock things away; you will more often use su to become the owner you need.'],
    chgrp:    ['change a thing\'s group',
               'chgrp <group> <thing> sets which guild a thing belongs to. A folder owned by a group you belong to ( groups ) grants you its group rwx. Beat a trial to be admitted to the guild that opens its hoard.'],
    groups:   ['list the guilds you belong to',
               'Prints the groups your adventurer is a member of. Some locked rooms open only to a guild; win a trial and you are admitted, and groups then shows your new membership.'],
    drink:    ['drink a potion from your pack',
               'drink <colour>-potion quaffs a potion you have pocketed (run a potion on the floor and choose Take to carry it). Its effect, hidden until now, is revealed as you drink. You can also sell a pocketed potion at the shop.'],
    history:  ['recall every command you have cast',
               'Prints the commands you have typed this session, numbered oldest-first. history > log.txt writes them to a file; the menu (Download History) saves the same list (plus a command-coverage report) for an instructor to grade.'],
    hint:     ['ask the dungeon for guidance',
               'Reads this room\'s hint breadcrumb if there is one, otherwise gives a general nudge. Each hint spends from a limited per-delve budget shown by status (reading a hint scroll with cat hint counts too), so lean on your own wits when you can.'],
    man:      ['consult this very manual',
               'man <command> prints a short page for any command taught in these catacombs, e.g. man grep. No pager, no SEE ALSO, no apologies.'],
    less:     ['read a long scroll a page at a time',
               'less scroll.txt shows a long text one screenful at a time so it does not all rush past. Space pages forward, Enter creeps a line, G leaps to the end, and q closes it. Pipe into it too: tree | less. (more is the same spell.)'],
    more:     ['read a long scroll a page at a time',
               'more is less the elder: it pages a long text forward a screenful at a time. Space for the next page, Enter for the next line, q to quit. See man less for the fuller tale.'],
    stat:     ['read a thing\'s full inscription',
               'stat thing tells the long tale of one thing: its size, its kind (room, scroll, runnable, forged link), the octal of its rune-marks (its mode), and which hand owns it. Where ls -l whispers, stat declaims.'],
    who:      ['ask who walks these halls',
               'who names the souls currently abroad in the catacombs. Down here that is mostly you - but su makes you another, and who knows it.'],
    which:    ['find where a spell lives',
               'which grep tells you the path the shell would run for a name (here, /usr/bin/grep). A name it cannot find prints nothing and fails quietly - proof the spell is unknown.'],
    rmdir:    ['unmake an EMPTY room',
               'rmdir alcove removes a room only if it is empty; it refuses a room that still holds anything (clear it with rm first, or use rm -r to fell the lot). The careful demolisher\'s tool.'],
    umask:    ['set the cut of new things',
               'umask prints the mask that shapes the rune-marks of things you create; umask 077 makes new things private to you. The default 022 leaves them world-readable.'],
    tee:      ['split a stream two ways',
               'tee writes what flows into it to a file AND passes it onward: ls | tee listing | wc -l both saves the listing and counts it. tee -a appends instead of overwriting.'],
    xxd:      ['read a thing as raw hex',
               'xxd thing dumps a file as hexadecimal beside its letters, sixteen to a line - the bytes laid bare. xxd -r reads that dump back into the thing it came from. Secrets sometimes hide in the hex.'],
    hexdump:  ['read a thing as raw hex',
               'hexdump is xxd by another name: it lays a file out byte by byte in hex with the printable letters alongside. Good for seeing what cat will not show.'],
    strings:  ['pull the words from the noise',
               'strings thing prints the runs of readable letters it finds, skipping the gibberish - the quick way to spy a word buried in something otherwise unreadable. strings -n 6 wants longer runs.'],
    tar:      ['bundle or unbundle a hoard',
               'tar -cf hoard.tar room/ packs a room and all it holds into one bundle; tar -xf hoard.tar unpacks it again; tar -tf hoard.tar lists what is inside without opening it. The mover\'s strongbox.'],
    gzip:     ['squeeze a thing small',
               'gzip thing compresses it into thing.gz (the original is consumed; gzip -k keeps it). gzip -d, or gunzip, swells it back. Often paired with tar: gzip hoard.tar makes hoard.tar.gz.'],
    gunzip:   ['swell a squeezed thing back',
               'gunzip thing.gz undoes a gzip, restoring the thing and removing the .gz husk. A hoard sealed as .tar.gz wants gunzip first, then tar -xf.'],
    systemctl: ['command the daemons',
               'systemctl with no word lists the daemons that watch this place and whether each lives or has fallen. systemctl status nginx tells one daemon\'s tale; systemctl --failed shows only the dead; systemctl restart nginx breathes life back into one. A real admin\'s baton.'],
    journalctl: ['read the daemons\' logbook',
               'journalctl pours out the system log - every daemon\'s muttering in order. journalctl -u nginx keeps only one daemon\'s lines; journalctl -n 5 shows the last five; journalctl -g failed greps for a word. The first place to look when a daemon dies.'],
    shutdown: ['try to power it all down',
               'shutdown asks the whole machine to sleep - but it answers only to root, and the catacombs are not so easily escaped. A door that needs the right hand on the latch.'],
    ip:       ['read the machine\'s addresses',
               'ip a (or ip addr) shows the network faces this machine wears and the addresses bound to each - the loopback lo and the real eth0. Where am I on the wire? Ask ip.'],
    ping:     ['knock on a distant host',
               'ping host throws packets at another machine and times the echoes, proving the path is open and how far it is. ping -c 2 host knocks only twice. A name it cannot find is "not known".'],
    traceroute: ['map the road to a host',
               'traceroute host names each waystation (hop) a packet passes through on its way out, with the time to reach each - the whole road, not just the destination. ping says "can I reach it"; traceroute says "by what path".'],
    dig:      ['ask the name-oracle for an address',
               'dig host asks DNS to turn a name into an address and prints the answer in full, in its ANSWER SECTION. The oracle down here always answers with SOMETHING (a known address, or a fabricated one for a name it does not recognise). The lookup behind every ping.'],
    arp:      ['list the near neighbours',
               'arp (or arp -a) shows the table tying nearby addresses to their hardware (MAC) marks - the machines this one has spoken to directly, on the same length of wire.'],
    ps:       ['list the running spirits',
               'ps shows the processes (running programs) alive on this machine - your own by default, or every one with ps aux. Each has a PID (its number), an owner, and how hard it works the engine (%CPU). The first thing a warden checks when the machine drags.'],
    top:      ['watch the engine live',
               'top paints the whole machine at a glance: uptime and load up top, then every process ranked by the CPU it burns. The hog sits at the head of the list. (ps is the still photograph; top is the moving picture.)'],
    kill:     ['strike a process down',
               'kill 666 sends a process the signal to stop; kill -9 666 is the blow it cannot dodge. You need its PID (ask ps or top first). PID 1 is the deathless init - it will not fall.'],
    free:     ['weigh the machine\'s memory',
               'free shows how much memory the machine has, how much is spent, and how much remains; free -h writes it in human sizes (Gi/Mi). A process gone mad eats it - watch "available" sink.'],
    df:       ['measure the disk\'s fullness',
               'df lists each mounted store, its size, and how full it is; df -h in human sizes. "Use%" near 100 is the sysadmin\'s nightmare. (df is the whole disk; du is one tree within it.)'],
    du:       ['add up what a tree weighs',
               'du tallies the disk a room and everything inside it consumes, branch by branch; du -sh thing gives one human-sized total. Walks the REAL tree here, so it answers honestly. The tool that finds where the space went.'],
    uptime:   ['ask how long it has stood',
               'uptime tells how long since the machine last woke, who walks it, and the load average - how many tasks press for the engine. Three numbers: the last 1, 5, and 15 minutes.'],
    uname:    ['name the machine itself',
               'uname says Linux; uname -a tells the whole tale - kernel, host-name, version, architecture; uname -r just the kernel. The first question you ask a strange box.'],
    lscpu:    ['read the engine\'s make',
               'lscpu lays out the processor - how many cores, the model, the cache. What is under the hood of this machine.'],
    lsblk:    ['chart the disks',
               'lsblk draws the block devices (disks and their partitions) as a little tree, with sizes and where each is mounted. Where df shows what is mounted, lsblk shows what COULD be.'],
    dmesg:    ['read the kernel\'s own diary',
               'dmesg pours out the kernel ring buffer - the machine\'s lowest-level mutterings since boot, hardware and drivers and warnings. When something is wrong beneath the daemons, dmesg saw it first.'],
    env:      ['list the shell\'s bindings',
               'env prints every environment variable and its value - the whole set of names the shell carries (your HP, GOLD, WEAPON, and the rest). echo $NAME reads one; env shows them all at once.'],
    ssh:      ['step through to another realm',
               'ssh user@realm opens a door to another world and walks you into it; your whole pack, gold, and learning travel WITH you. The first visit shows the host\'s key fingerprint - answer  yes  to trust it. Then it wants a password: wayfarers all share the pass  wayfarer  (or carry a key and use  ssh -i <key>  to skip it). Type  ssh  alone to see which realms you can reach, and  exit  (or logout) to come home. The first real liturgy of the networked world.']
  };
  function manWrap(s) {
    var words = s.split(/\s+/), lines = [], cur = '';
    words.forEach(function (w) {
      if (cur && (cur + ' ' + w).length > 66) { lines.push(cur); cur = w; }
      else cur = cur ? cur + ' ' + w : w;
    });
    if (cur) lines.push(cur);
    return lines.map(function (l) { return '    ' + l; }).join('\n');
  }
  // R54: a dev-only man page for the cheat console. It "exists" ONLY while dev
  // mode is on - to a normal player,  man bq-cheat  reads "No manual entry". It
  // is rendered as ORGANIZED SECTIONS (not the generic word-wrapped DESCRIPTION).
  function cheatManPage() {
    var title = 'BQ-CHEAT(1)', right = 'Developer Manual';
    var gap = Math.max(2, 72 - title.length - right.length);
    var H = function (s) { return '\x1b[1m' + s + '\x1b[0m\n'; };
    return '\x1b[1m' + title + '\x1b[0m' + new Array(gap + 1).join(' ') + right + '\n\n' +
      H('NAME') + '    bq-cheat - the author\'s cheat / testing console (dev mode only)\n\n' +
      H('SYNOPSIS') + '    bq-cheat <subcommand> [args]\n' +
      '    Enable with  ?dev=1  in the URL, or  bq-cheat on .\n' +
      '    Run a subcommand with NO (or a bad) argument to LIST its legal values;\n' +
      '    in dev mode  Tab  completes the subcommand AND its argument.\n\n' +
      H('GOD / SURVIVAL') +
      '    god             toggle invulnerability (HP clamped up to MAXHP each tick)\n' +
      '    heal            restore HP to MAXHP\n' +
      '    noclip          toggle ignoring the permission model\n\n' +
      H('STATS') +
      '    hp <n>          set current HP         atk <n>    set the attack bonus\n' +
      '    maxhp <n>       set max HP             ac <n>     set armor class\n' +
      '    gold <n>        set gold               xp <n>     award XP (levels up)\n' +
      '    lvl <n>         set level (recomputes ATK + MAXHP + HP)\n\n' +
      H('GEAR & SPELLS') +
      '    give <item>     drop an item into your pack ($I)\n' +
      '    equip weapon|armor|shield <name> <args...>    wear a piece of gear\n' +
      '    learn <spell>   learn one spell       learnall   learn every spell\n\n' +
      H('WORLD & MAP') +
      '    tp <path>       warp to any room (past the cd-seal)\n' +
      '    reveal          chart every room on the GUI map (one-time)\n' +
      '    fullmap         toggle the WHOLE folder tree on the map (unvisited rooms gray)\n' +
      '    win amulet|boss|secret|totality               trigger an ending\n\n' +
      H('MODES') +
      '    mastery on|off  toggle Spell Mastery   sudoer     grant the right to  sudo\n' +
      '    on | off        enable / disable this console\n';
  }
  function man(ctx, args) {
    var names = (args || []).filter(function (a) { return a.charAt(0) !== '-'; });
    if (!names.length) { out(ctx, 'What manual page do you want?\nFor example, try:  man ls\n'); return 1; }
    var name = names[names.length - 1];
    if (name === 'bq-cheat') {                      // R54: dev-only, custom organized page
      if (!NS.state.session.dev) { out(ctx, 'No manual entry for ' + name + '\n(Try  help  for the full spell list.)\n'); return 16; }
      out(ctx, cheatManPage());
      return 0;
    }
    var pg = MAN_PAGES[name];
    if (!pg) { out(ctx, 'No manual entry for ' + name + '\n(Try  help  for the full spell list.)\n'); return 16; }
    var title = name.toUpperCase() + '(1)', right = "Adventurer's Manual";
    var gap = Math.max(2, 72 - title.length - right.length);
    out(ctx, '\x1b[1m' + title + '\x1b[0m' + new Array(gap + 1).join(' ') + right + '\n\n' +
      '\x1b[1mNAME\x1b[0m\n    ' + name + ' - ' + pg[0] + '\n\n' +
      '\x1b[1mDESCRIPTION\x1b[0m\n' + manWrap(pg[1]) + '\n');
    return 0;
  }
  function fileC(ctx, args) {
    var p = args[0]; if (!p) return 1;
    var r = NS.vfs.resolve(p, co());
    if (!r.ok) { out(ctx, p + ': cannot open\n'); return 1; }
    out(ctx, p + ': ' + (NS.vfs.isDir(r.node) ? 'directory' : NS.vfs.isLink(r.node) ? 'symbolic link' : NS.vfs.isExec(r.node) ? 'a bash script, ASCII text executable' : 'ASCII text') + '\n');
    return 0;
  }

  // ── R75: less / more - a forward pager ───────────────────────────────────
  // Typed at the prompt (less file, or  cat ... | less ), long text pages a
  // screenful at a time: Space / f / PageDown = next page, Enter / j / Down =
  // one line, G = to the end, q = quit. In a script (ctx.interactive false) or
  // when there is no key channel, it just dumps the text like cat - so scripts
  // never hang. Because the transcript is append-only, paging reveals MORE text
  // downward (the `more` model); the pane's own scrollback handles looking back.
  async function lessC(ctx, args) {
    var pf = parseFlags(args), src = inputText(ctx, pf.rest);
    var text = src.text || '';
    if (!ctx.interactive || !ctx.io || !ctx.io.readKey) { out(ctx, text); return 0; }   // scripts / pipes: dump like cat
    var all = text.replace(/\n$/, '').split('\n');
    var PAGE = Math.max(4, parseInt(NS.state.session.env.LINES, 10) || 20);
    if (all.length <= PAGE) { out(ctx, text); return 0; }            // fits on one screen
    out(ctx, all.slice(0, PAGE).join('\n') + '\n');
    var top = PAGE;
    while (true) {
      var atEnd = top >= all.length;
      var pct = Math.min(100, Math.round(top / all.length * 100));
      var status = atEnd ? '(END)  press q' : 'less  ' + pct + '%   Space=page  Enter=line  q=quit';
      var k = await ctx.io.readKey(' ' + status + ' ');
      if (k === 'q' || k === 'Q' || k === 'Escape') { out(ctx, '\n'); return 0; }
      if (atEnd) { if (k === ' ' || k === 'Enter') { out(ctx, '\n'); return 0; } continue; }
      if (k === ' ' || k === 'f' || k === 'F' || k === 'PageDown') {
        out(ctx, all.slice(top, top + PAGE).join('\n') + '\n'); top = Math.min(all.length, top + PAGE);
      } else if (k === 'Enter' || k === 'j' || k === 'ArrowDown') {
        out(ctx, all[top] + '\n'); top = Math.min(all.length, top + 1);
      } else if (k === 'G') {
        out(ctx, all.slice(top).join('\n') + '\n'); top = all.length;
      }
      // any other key: redraw the status and keep waiting
    }
  }

  // ── R56: more text tools to teach ────────────────────────────────────────
  function tailNL(arr) { return arr.join('\n') + (arr.length ? '\n' : ''); }
  function readArg(ctx, fn) { return fn === '-' ? (ctx.stdin || '') : (NS.vfs.readFile(fn, co()).content || ''); }

  function revC(ctx, args) {
    var src = inputText(ctx, parseFlags(args).rest);
    out(ctx, tailNL(lines(src.text).map(function (l) { return l.split('').reverse().join(''); })));
    return 0;
  }
  function tacC(ctx, args) {
    var ls = lines(inputText(ctx, parseFlags(args).rest).text); ls.reverse();
    out(ctx, tailNL(ls)); return 0;
  }
  function nlC(ctx, args) {
    var pf = parseFlags(args), all = !!(pf.flags.b || pf.flags.a), n = 0;
    var ls = lines(inputText(ctx, pf.rest).text);
    out(ctx, tailNL(ls.map(function (l) {
      if (l.trim() === '' && !all) return '      \t' + l;
      n++; return padL(n, 6) + '\t' + l;
    })));
    return 0;
  }
  function foldC(ctx, args) {
    var pf = parseFlags(args, { w: 1 }), w = parseInt(pf.flags.w, 10) || 80;
    var res = [];
    lines(inputText(ctx, pf.rest).text).forEach(function (l) {
      if (l === '') { res.push(''); return; }
      for (var i = 0; i < l.length; i += w) res.push(l.slice(i, i + w));
    });
    out(ctx, tailNL(res)); return 0;
  }
  function pasteC(ctx, args) {
    var pf = parseFlags(args, { d: 1 }), d = (pf.flags.d != null ? String(pf.flags.d) : '\t').charAt(0) || '\t';
    var files = pf.rest;
    if (pf.flags.s) {   // -s: each file's lines serialised onto one line
      out(ctx, tailNL(files.map(function (fn) { return lines(readArg(ctx, fn)).join(d); })));
      return 0;
    }
    var cols = files.length ? files.map(function (fn) { return lines(readArg(ctx, fn)); }) : [lines(ctx.stdin || '')];
    var rows = cols.reduce(function (m, c) { return Math.max(m, c.length); }, 0), res = [];
    for (var i = 0; i < rows; i++) res.push(cols.map(function (c) { return c[i] || ''; }).join(d));
    out(ctx, tailNL(res)); return 0;
  }
  function commC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, r = pf.rest;
    if (r.length < 2) { err(ctx, 'comm: missing operand\n'); return 1; }
    var a = lines(readArg(ctx, r[0])), b = lines(readArg(ctx, r[1]));
    var c1 = !f['1'], c2 = !f['2'], c3 = !f['3'], i = 0, j = 0, res = [];
    while (i < a.length || j < b.length) {
      if (j >= b.length || (i < a.length && a[i] < b[j])) { if (c1) res.push(a[i]); i++; }
      else if (i >= a.length || b[j] < a[i]) { if (c2) res.push('\t' + b[j]); j++; }
      else { if (c3) res.push('\t\t' + a[i]); i++; j++; }
    }
    out(ctx, tailNL(res)); return 0;
  }
  function trC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, r = pf.rest;
    var del = !!f.d, squeeze = !!f.s, comp = !!f.c;
    function expandSet(set) {
      set = set.replace(/\[:alpha:\]/g, 'A-Za-z').replace(/\[:digit:\]/g, '0-9')
        .replace(/\[:upper:\]/g, 'A-Z').replace(/\[:lower:\]/g, 'a-z').replace(/\[:space:\]/g, ' \t\n');
      var o = '';
      for (var i = 0; i < set.length; i++) {
        if (set[i] === '\\') { var nx = set[i + 1]; o += nx === 'n' ? '\n' : nx === 't' ? '\t' : nx; i++; continue; }
        if (set[i + 1] === '-' && set[i + 2] != null && set[i + 2] !== '-') {
          for (var c = set.charCodeAt(i); c <= set.charCodeAt(i + 2); c++) o += String.fromCharCode(c);
          i += 2; continue;
        }
        o += set[i];
      }
      return o;
    }
    var s1 = expandSet(r[0] || ''), s2 = expandSet(r[1] || ''), text = ctx.stdin || '', res = '';
    if (del) {
      var in1 = {}; for (var a = 0; a < s1.length; a++) in1[s1[a]] = true;
      for (var j = 0; j < text.length; j++) { var ch = text[j], hit = !!in1[ch]; if (comp) hit = !hit; if (!hit) res += ch; }
    } else {
      var map = {};
      for (var k = 0; k < s1.length; k++) map[s1[k]] = s2.charAt(Math.min(k, s2.length - 1)) || s1[k];
      for (var m = 0; m < text.length; m++) res += (map[text[m]] != null ? map[text[m]] : text[m]);
    }
    if (squeeze) {
      var sq = {}, sset = (s2 || s1); for (var p = 0; p < sset.length; p++) sq[sset[p]] = true;
      var o2 = '', prev = null;
      for (var q = 0; q < res.length; q++) { var cc = res[q]; if (sq[cc] && cc === prev) continue; o2 += cc; prev = cc; }
      res = o2;
    }
    out(ctx, res); return 0;
  }
  // A bounded awk: optional -F<sep>; rules of `pattern { action }`, `pattern`,
  // or `{ action }` (plus BEGIN/END). Patterns: empty, /regex/, NR<op>n. Action:
  // print [items] where an item is $0/$N/NR/NF, a "string", or a number; commas
  // join with a space. Enough for the common one-liners + R53 puzzles.
  function splitAwkArgs(s) {
    var o = [], cur = '', q = null;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (q) { cur += c; if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; cur += c; continue; }
      if (c === ',') { o.push(cur); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim() !== '') o.push(cur);
    return o;
  }
  function awkVal(tok, line, fields, NR, NF) {
    tok = tok.trim();
    if (tok === '$0') return line;
    var m = /^\$(\d+)$/.exec(tok); if (m) { var idx = +m[1]; return idx === 0 ? line : (fields[idx - 1] || ''); }
    if (tok === 'NR') return String(NR);
    if (tok === 'NF') return String(NF);
    if (/^".*"$/.test(tok) || /^'.*'$/.test(tok)) return tok.slice(1, -1);
    return tok;
  }
  function awkMatch(pattern, line, NR) {
    pattern = pattern.trim();
    if (pattern === '') return true;
    var rm = /^\/(.*)\/$/.exec(pattern);
    if (rm) { try { return new RegExp(rm[1]).test(line); } catch (e) { return line.indexOf(rm[1]) >= 0; } }
    var nm = /^NR\s*(==|>=|<=|!=|>|<)\s*(\d+)$/.exec(pattern);
    if (nm) { var op = nm[1], n = +nm[2]; return op === '==' ? NR === n : op === '>=' ? NR >= n : op === '<=' ? NR <= n : op === '!=' ? NR !== n : op === '>' ? NR > n : NR < n; }
    return true;
  }
  function parseAwkProgram(prog) {
    var rules = [], i = 0, n = prog.length;
    while (i < n) {
      while (i < n && /[\s;]/.test(prog[i])) i++;
      if (i >= n) break;
      var pat = '';
      while (i < n && prog[i] !== '{' && prog[i] !== '\n') { pat += prog[i]; i++; }
      var action = null;
      if (prog[i] === '{') {
        var depth = 0, act = '';
        while (i < n) {
          var c = prog[i];
          if (c === '{') { depth++; i++; if (depth === 1) continue; }
          else if (c === '}') { depth--; i++; if (depth === 0) break; }
          else { i++; }
          act += c;
        }
        action = act;
      }
      pat = pat.trim();
      var kind = pat === 'BEGIN' ? 'BEGIN' : pat === 'END' ? 'END' : 'main';
      if (kind !== 'main') pat = '';
      rules.push({ kind: kind, pattern: pat, action: action });
    }
    if (!rules.length) rules.push({ kind: 'main', pattern: '', action: null });
    return rules;
  }
  function awkAction(action, line, fields, NR, NF, emit) {
    action = (action == null ? 'print' : action).trim();
    action.split(';').forEach(function (stmt) {
      stmt = stmt.trim(); if (!stmt) return;
      if (stmt === 'print' || stmt === 'print $0') { emit(line); return; }
      var pm = /^print\s+(.*)$/.exec(stmt);
      if (pm) { emit(splitAwkArgs(pm[1]).map(function (t) { return awkVal(t, line, fields, NR, NF); }).join(' ')); return; }
      if (stmt === '') emit(line);
    });
  }
  async function awkC(ctx, args) {
    var FS = null, prog = null, files = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a === '-F') { FS = args[++i]; continue; }
      if (a.indexOf('-F') === 0 && a.length > 2) { FS = a.slice(2); continue; }
      if (a === '-f') { var pf = NS.vfs.readFile(args[++i], co()); prog = pf.ok ? pf.content : ''; continue; }
      if (prog === null) { prog = a; continue; }
      files.push(a);
    }
    if (prog === null) { err(ctx, 'awk: no program text\n'); return 2; }
    var rules = parseAwkProgram(prog), buf = [], emit = function (s) { buf.push(s); };
    rules.forEach(function (r) { if (r.kind === 'BEGIN') awkAction(r.action, '', [], 0, 0, emit); });
    var ls = lines(inputText(ctx, files).text), NR = 0;
    ls.forEach(function (line) {
      NR++;
      var fields = FS != null ? line.split(FS) : (line.trim() === '' ? [] : line.trim().split(/\s+/));
      rules.forEach(function (r) { if (r.kind === 'main' && awkMatch(r.pattern, line, NR)) awkAction(r.action, line, fields, NR, fields.length, emit); });
    });
    rules.forEach(function (r) { if (r.kind === 'END') awkAction(r.action, ls.length ? ls[ls.length - 1] : '', [], NR, 0, emit); });
    out(ctx, tailNL(buf)); return 0;
  }
  function shq(s) { s = String(s); return /[^\w/.\-]/.test(s) ? "'" + s.replace(/'/g, "'\\''") + "'" : s; }
  async function xargsC(ctx, args) {
    var pf = parseFlags(args, { n: 1 }), tokens = (ctx.stdin || '').split(/\s+/).filter(Boolean);
    var base = pf.rest.length ? pf.rest : ['echo'], nper = pf.flags.n ? parseInt(pf.flags.n, 10) : 0, batches = [];
    if (nper > 0) { for (var i = 0; i < tokens.length; i += nper) batches.push(tokens.slice(i, i + nper)); if (!batches.length) batches.push([]); }
    else batches = [tokens];
    var status = 0;
    for (var b = 0; b < batches.length; b++) {
      var line = base.concat(batches[b]).map(shq).join(' ');
      status = (await NS.interpreter.runScriptContent(line, ctx, 'xargs', [])) || 0;
    }
    return status;
  }

  // ── R56: diff (line-based; GNU "normal" format, or -u unified) ───────────
  // An LCS over the two files' lines yields the edit operations; we render them
  // as classic `LaR`/`RdL`/`LcR` blocks, or unified @@ hunks with -u. Exit 0 if
  // the files match, 1 if they differ, 2 on a missing operand/file (like GNU).
  function lcsOps(a, b) {
    var n = a.length, m = b.length, dp = [];
    for (var i = 0; i <= n; i++) { dp[i] = []; for (var j = 0; j <= m; j++) dp[i][j] = 0; }
    for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) dp[i][j] = (a[i] === b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    var ops = []; i = 0; j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push({ t: '=', a: i, b: j }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: '-', a: i }); i++; }
      else { ops.push({ t: '+', b: j }); j++; }
    }
    while (i < n) { ops.push({ t: '-', a: i }); i++; }
    while (j < m) { ops.push({ t: '+', b: j }); j++; }
    return ops;
  }
  function rangeStr(x, y) { return x === y ? ('' + x) : (x + ',' + y); }
  function normalDiff(a, b, ops) {
    var out = [], aSeen = 0, bSeen = 0, k = 0;
    while (k < ops.length) {
      if (ops[k].t === '=') { aSeen++; bSeen++; k++; continue; }
      var dels = [], adds = [], aStart = aSeen, bStart = bSeen;
      while (k < ops.length && ops[k].t !== '=') {
        if (ops[k].t === '-') { dels.push(a[ops[k].a]); aSeen++; } else { adds.push(b[ops[k].b]); bSeen++; }
        k++;
      }
      if (dels.length && adds.length) {
        out.push(rangeStr(aStart + 1, aSeen) + 'c' + rangeStr(bStart + 1, bSeen));
        dels.forEach(function (l) { out.push('< ' + l); });
        out.push('---');
        adds.forEach(function (l) { out.push('> ' + l); });
      } else if (dels.length) {
        out.push(rangeStr(aStart + 1, aSeen) + 'd' + bStart);
        dels.forEach(function (l) { out.push('< ' + l); });
      } else {
        out.push(aStart + 'a' + rangeStr(bStart + 1, bSeen));
        adds.forEach(function (l) { out.push('> ' + l); });
      }
    }
    return out;
  }
  function unifiedDiff(a, b, ops, fa, fb, ctx) {
    var rows = [], ai = 0, bi = 0;
    ops.forEach(function (op) {
      var r = op.t === '=' ? { t: ' ', text: a[op.a] } : op.t === '-' ? { t: '-', text: a[op.a] } : { t: '+', text: b[op.b] };
      if (r.t !== '+') { ai++; r.aNum = ai; }
      if (r.t !== '-') { bi++; r.bNum = bi; }
      rows.push(r);
    });
    var n = rows.length, changes = [];
    for (var i = 0; i < n; i++) if (rows[i].t !== ' ') changes.push(i);
    if (!changes.length) return [];
    var merged = [];
    changes.forEach(function (idx) {
      var lo = Math.max(0, idx - ctx), hi = Math.min(n - 1, idx + ctx);
      if (merged.length && lo <= merged[merged.length - 1][1] + 1) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], hi);
      else merged.push([lo, hi]);
    });
    function ru(s, l) { return l === 1 ? ('' + s) : (s + ',' + l); }
    var out = ['--- ' + fa, '+++ ' + fb];
    merged.forEach(function (h) {
      var aFirst = null, bFirst = null, aLen = 0, bLen = 0;
      for (var k = h[0]; k <= h[1]; k++) {
        var r = rows[k];
        if (r.t !== '+') { if (aFirst === null) aFirst = r.aNum; aLen++; }
        if (r.t !== '-') { if (bFirst === null) bFirst = r.bNum; bLen++; }
      }
      out.push('@@ -' + ru(aLen ? aFirst : (h[0] > 0 ? rows[h[0] - 1].aNum || 0 : 0), aLen) +
        ' +' + ru(bLen ? bFirst : (h[0] > 0 ? rows[h[0] - 1].bNum || 0 : 0), bLen) + ' @@');
      for (k = h[0]; k <= h[1]; k++) out.push(rows[k].t + rows[k].text);
    });
    return out;
  }
  function diffC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, r = pf.rest;
    var unified = !!(f.u || f.unified);
    if (r.length < 2) { err(ctx, 'diff: missing operand after \'' + (r[0] || '') + '\'\n'); return 2; }
    function rd(fn) { return fn === '-' ? { ok: true, content: ctx.stdin || '' } : NS.vfs.readFile(fn, co()); }
    var ra = rd(r[0]), rb = rd(r[1]);
    if (!ra.ok) { err(ctx, 'diff: ' + r[0] + ': No such file or directory\n'); return 2; }
    if (!rb.ok) { err(ctx, 'diff: ' + r[1] + ': No such file or directory\n'); return 2; }
    var a = lines(ra.content), b = lines(rb.content), ops = lcsOps(a, b);
    if (!ops.some(function (o) { return o.t !== '='; })) return 0;             // identical
    var res = unified ? unifiedDiff(a, b, ops, r[0], r[1], 3) : normalDiff(a, b, ops);
    out(ctx, res.join('\n') + (res.length ? '\n' : ''));
    return 1;
  }

  // ── R83: cheap missing commands ──────────────────────────────────────────
  function statC(ctx, args) {
    var pf = parseFlags(args), status = 0;
    if (!pf.rest.length) { err(ctx, "stat: missing operand\n"); return 1; }
    pf.rest.forEach(function (p) {
      var r = NS.vfs.resolve(p, { cwd: cwd(), followFinal: false });
      if (!r.ok) { err(ctx, "stat: cannot statx '" + p + "': No such file or directory\n"); status = 1; return; }
      var node = r.node, isd = NS.vfs.isDir(node), islnk = NS.vfs.isLink(node);
      var size = isd ? 4096 : islnk ? (node.target || '').length : (node.content || '').length;
      var m = NS.vfs.modeOf(node);
      var typ = isd ? 'directory' : islnk ? 'symbolic link' : NS.vfs.isExec(node) ? 'regular file (executable)' : 'regular file';
      out(ctx, '  File: ' + p + (islnk ? ' -> ' + node.target : '') + '\n' +
        '  Size: ' + size + '\tBlocks: ' + Math.ceil(size / 512) + '\t' + typ + '\n' +
        'Access: (0' + ('000' + m.toString(8)).slice(-3) + '/' + lsMode(node) + ')  Uid: ' + NS.vfs.ownerOf(node) +
        '   Gid: ' + (NS.vfs.groupOf(node) || NS.vfs.ownerOf(node)) + '\n');
    });
    return status;
  }
  function whoC(ctx) {
    var u = NS.state.session.user || 'adventurer';
    out(ctx, padR(u, 12) + 'tty1   (' + (NS.state.session.env.HOSTNAME || 'catacombs') + ')\n');
    return 0;
  }
  function whichC(ctx, args) {
    var pf = parseFlags(args), status = 0;
    pf.rest.forEach(function (name) {
      if (name.indexOf('bq-') === 0) { status = 1; return; }                          // hidden hooks are invisible
      if ((NS.builtins && NS.builtins.table[name]) || (NS.coreutils && NS.coreutils.table[name])) { out(ctx, '/usr/bin/' + name + '\n'); return; }
      status = 1;                                                                       // not found: print nothing, exit 1 (GNU which)
    });
    return status;
  }
  function rmdirC(ctx, args) {
    var pf = parseFlags(args), status = 0;
    if (!pf.rest.length) { err(ctx, "rmdir: missing operand\n"); return 1; }
    pf.rest.forEach(function (p) {
      var r = NS.vfs.resolve(p, { cwd: cwd(), followFinal: false });
      if (!r.ok) { err(ctx, "rmdir: failed to remove '" + p + "': No such file or directory\n"); status = 1; return; }
      if (!NS.vfs.isDir(r.node)) { err(ctx, "rmdir: failed to remove '" + p + "': Not a directory\n"); status = 1; return; }
      if (Object.keys(r.node.children || {}).length) { err(ctx, "rmdir: failed to remove '" + p + "': Directory not empty\n"); status = 1; return; }
      NS.vfs.rm(p, { cwd: cwd(), recursive: true, force: true });
    });
    return status;
  }
  function umaskC(ctx, args) {
    var s = NS.state.session;
    if (!args.length || args[0].charAt(0) === '-') { out(ctx, '0' + ('000' + ((s.umask != null ? s.umask : 0x12)).toString(8)).slice(-3) + '\n'); return 0; }
    var v = parseInt(args[0], 8);
    if (isNaN(v)) { err(ctx, 'umask: ' + args[0] + ': invalid mask\n'); return 1; }
    s.umask = v & 0x1FF;
    return 0;
  }
  function teeC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, append = !!(f.a || f.append), data = ctx.stdin || '';
    pf.rest.forEach(function (fn) { if (append) NS.vfs.appendFile(fn, data, co()); else NS.vfs.writeFile(fn, data, co()); });
    out(ctx, data);
    return 0;
  }

  // ── R87: binary-inspection tools (the VFS is text, so "binary" is simulated) ─
  function xxdC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags;
    var src = inputText(ctx, pf.rest), text = src.text || '';
    if (f.r || f.revert) {                                       // xxd -r: hex back to text
      var o = '';
      text.split('\n').forEach(function (ln) {
        var mm = /^[0-9a-fA-F]+:\s*([0-9a-fA-F ]+)/.exec(ln);
        if (!mm) return;
        var hex = mm[1].replace(/\s+/g, '');
        for (var i = 0; i + 1 < hex.length; i += 2) o += String.fromCharCode(parseInt(hex.substr(i, 2), 16));
      });
      out(ctx, o);
      return 0;
    }
    var res = '';
    for (var off = 0; off < text.length; off += 16) {
      var chunk = text.slice(off, off + 16), hex = '', asc = '';
      for (var i = 0; i < 16; i++) {
        if (i < chunk.length) { var c = chunk.charCodeAt(i) & 0xff; hex += ('0' + c.toString(16)).slice(-2); asc += (c >= 32 && c < 127) ? chunk.charAt(i) : '.'; }
        else hex += '  ';
        if (i % 2 === 1) hex += ' ';
      }
      res += ('00000000' + off.toString(16)).slice(-8) + ': ' + hex + ' ' + asc + '\n';
    }
    out(ctx, res);
    return 0;
  }
  function stringsC(ctx, args) {
    var pf = parseFlags(args, { n: 1 }), min = parseInt(pf.flags.n, 10) || 4;
    var src = inputText(ctx, pf.rest), text = src.text || '', res = [], cur = '';
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c >= 32 && c < 127) cur += text.charAt(i);
      else { if (cur.length >= min) res.push(cur); cur = ''; }
    }
    if (cur.length >= min) res.push(cur);
    out(ctx, res.join('\n') + (res.length ? '\n' : ''));
    return 0;
  }

  // ── R86: archive (tar) + compress (gzip/gunzip), VFS-level ───────────────
  function tarCollect(p, acc) {
    var r = NS.vfs.resolve(p, { cwd: cwd(), followFinal: false });
    if (!r.ok) return false;
    if (NS.vfs.isDir(r.node)) {
      acc.push({ p: p, d: 1 });
      var ch = r.node.children || {};
      Object.keys(ch).forEach(function (k) { tarCollect(p + '/' + k, acc); });
    } else { acc.push({ p: p, c: r.node.content || '' }); }
    return true;
  }
  function tarC(ctx, args) {
    var create = false, extract = false, list = false, verbose = false, file = null, rest = [], i;
    for (i = 0; i < args.length; i++) {
      var a = args[i];
      if (a.charAt(0) === '-' && a.length > 1) {
        for (var k = 1; k < a.length; k++) {
          var ch = a.charAt(k);
          if (ch === 'c') create = true; else if (ch === 'x') extract = true; else if (ch === 't') list = true;
          else if (ch === 'v') verbose = true; else if (ch === 'z') { /* the .gz step is a separate gzip/gunzip */ }
          else if (ch === 'f') { file = a.slice(k + 1) || args[++i]; break; }
        }
      } else rest.push(a);
    }
    if (!file) { err(ctx, 'tar: no archive file given (use -f)\n'); return 2; }
    if (create) {
      var acc = [];
      rest.forEach(function (m) { if (!tarCollect(m, acc)) err(ctx, 'tar: ' + m + ': Cannot stat: No such file or directory\n'); });
      NS.vfs.writeFile(file, 'TAR:' + JSON.stringify(acc) + '\n', co());
      if (verbose) acc.forEach(function (e) { out(ctx, e.p + (e.d ? '/' : '') + '\n'); });
      return 0;
    }
    var rr = NS.vfs.readFile(file, co());
    if (!rr.ok) { err(ctx, 'tar: ' + file + ': Cannot open: No such file or directory\n'); return 2; }
    var mm = /^TAR:([\s\S]*)$/.exec((rr.content || '').replace(/\n$/, ''));
    if (!mm) { err(ctx, 'tar: This does not look like a tar archive\n'); return 2; }
    var entries; try { entries = JSON.parse(mm[1]); } catch (e) { entries = []; }
    if (list) { entries.forEach(function (e) { out(ctx, e.p + (e.d ? '/' : '') + '\n'); }); return 0; }
    entries.forEach(function (e) {                              // default / -x : extract
      if (e.d) NS.vfs.mkdirp(e.p, co()); else NS.vfs.writeFile(e.p, e.c || '', co());
      if (verbose) out(ctx, e.p + (e.d ? '/' : '') + '\n');
    });
    return 0;
  }
  async function gzipC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, keep = !!(f.k || f.keep), status = 0;
    if (f.d || f.decompress) return gunzipC(ctx, pf.rest);                  // gzip -d == gunzip
    for (var i = 0; i < pf.rest.length; i++) {
      var fn = pf.rest[i], r = NS.vfs.readFile(fn, co());
      if (!r.ok) { err(ctx, 'gzip: ' + fn + ': No such file or directory\n'); status = 1; continue; }
      var packed = await NS.util.gzipB64(r.content);
      NS.vfs.writeFile(fn + '.gz', 'GZ:' + packed + '\n', co());
      if (!keep) NS.vfs.rm(fn, { cwd: cwd(), force: true });
    }
    return status;
  }
  async function gunzipC(ctx, args) {
    var pf = parseFlags(args), status = 0;
    for (var i = 0; i < pf.rest.length; i++) {
      var fn = pf.rest[i], r = NS.vfs.readFile(fn, co());
      if (!r.ok) { err(ctx, 'gunzip: ' + fn + ': No such file or directory\n'); status = 1; continue; }
      var m = /^GZ:(.*)$/.exec((r.content || '').replace(/\n$/, ''));
      if (!m) { err(ctx, 'gunzip: ' + fn + ': not in gzip format\n'); status = 1; continue; }
      var orig = await NS.util.gunzipB64(m[1]);
      NS.vfs.writeFile(fn.replace(/\.gz$/, '') || (fn + '.out'), orig, co());
      NS.vfs.rm(fn, { cwd: cwd(), force: true });
    }
    return status;
  }

  // ── R85: services + logs (a small standalone faked systemd) ──────────────
  // NOTE: a minimal model of its own; the full R84 system simulation is future.
  function services() {
    var S = NS.state.session;
    if (!S.services) {
      S.services = {
        'ssh.service':       { active: true,  desc: 'OpenBSD Secure Shell server' },
        'cron.service':      { active: true,  desc: 'Regular background program processing daemon' },
        'nginx.service':     { active: false, failed: true, desc: 'A high performance web server' },
        'catacombs.service': { active: true,  desc: 'The dungeon keeper daemon' }
      };
      S.journal = [
        '[ssh.service] Server listening on 0.0.0.0 port 22.',
        '[cron.service] (CRON) INFO (pidfile fd = 3)',
        '[catacombs.service] Started The dungeon keeper daemon.',
        '[nginx.service] nginx: [emerg] bind() to 0.0.0.0:80 failed (98: Address already in use)',
        "[nginx.service] nginx.service: Failed with result 'exit-code'."
      ];
    }
    return S;
  }
  function systemctlC(ctx, args) {
    var S = services(), svcs = S.services, pf = parseFlags(args), sub = pf.rest[0], name = pf.rest[1];
    function key(n) { return svcs[n] ? n : svcs[n + '.service'] ? n + '.service' : null; }
    if (pf.flags.failed) {
      var f = Object.keys(svcs).filter(function (k) { return svcs[k].failed && !svcs[k].active; });
      if (!f.length) { out(ctx, '0 loaded units listed.\n'); return 0; }
      out(ctx, 'UNIT             LOAD   ACTIVE SUB    DESCRIPTION\n');
      f.forEach(function (k) { out(ctx, '\x1b[1;31m' + padR(k, 16) + '\x1b[0m loaded failed failed ' + svcs[k].desc + '\n'); });
      return 0;
    }
    if (!sub || sub === 'list-units') {
      Object.keys(svcs).forEach(function (k) { var s = svcs[k]; out(ctx, (s.active ? '\x1b[1;32m  active\x1b[0m' : '\x1b[1;31m  failed\x1b[0m') + '  ' + padR(k, 20) + s.desc + '\n'); });
      return 0;
    }
    var kk = name ? key(name) : null;
    if (!name || !kk) { err(ctx, name ? 'Unit ' + name + ' could not be found.\n' : 'systemctl: a unit name is required.\n'); return name ? 4 : 1; }
    var s = svcs[kk];
    if (sub === 'status') {
      out(ctx, '\x1b[1m' + kk + '\x1b[0m - ' + s.desc + '\n   Active: ' +
        (s.active ? '\x1b[1;32mactive (running)\x1b[0m' : '\x1b[1;31mfailed\x1b[0m' + (s.failed ? ' (Result: exit-code)' : '')) +
        '\n   (read its log:  \x1b[1;33mjournalctl -u ' + kk + '\x1b[0m )\n');
      return 0;
    }
    if (sub === 'start' || sub === 'restart') { s.active = true; s.failed = false; S.journal.push('[' + kk + '] Started ' + s.desc + '.'); out(ctx, '\x1b[1;32mStarted ' + kk + '.\x1b[0m\n'); NS.state.emit(); return 0; }
    if (sub === 'stop') { s.active = false; S.journal.push('[' + kk + '] Stopped ' + s.desc + '.'); out(ctx, 'Stopped ' + kk + '.\n'); NS.state.emit(); return 0; }
    err(ctx, 'Unknown operation ' + sub + '.\n');
    return 1;
  }
  function journalctlC(ctx, args) {
    var S = services(), pf = parseFlags(args, { u: 1, g: 1, n: 1 }), ls2 = S.journal.slice();
    if (pf.flags.u) { var u = String(pf.flags.u).replace(/\.service$/, ''); ls2 = ls2.filter(function (l) { return l.indexOf('[' + u + '.service]') === 0 || l.indexOf('[' + u + ']') === 0; }); }
    if (pf.flags.g) { try { var re = new RegExp(pf.flags.g); ls2 = ls2.filter(function (l) { return re.test(l); }); } catch (e) {} }
    if (pf.flags.n) { ls2 = ls2.slice(-(parseInt(pf.flags.n, 10) || 10)); }
    out(ctx, ls2.length ? ls2.join('\n') + '\n' : '-- No entries --\n');
    return 0;
  }
  function shutdownC(ctx) {
    if (NS.state.session.user !== 'root') { err(ctx, 'Failed to power off: Access denied (are you  root ?)\n'); return 1; }
    out(ctx, '\x1b[1;33mThe lights gutter and the fans spin down... but the catacombs only laugh. There is no escape that way.\x1b[0m\n');
    return 0;
  }

  // ── R88: network diagnostics (a small standalone faked network) ──────────
  // NOTE: faked hosts; the real realm graph arrives with R82 (SSH portals).
  var HOSTS = { localhost: '127.0.0.1', catacombs: '10.0.0.1', gateway: '10.0.0.254',
    'greenwood.realm': '10.7.0.12', 'glamoure.realm': '10.7.0.23', 'ravenmoor.realm': '10.7.0.66', 'perdition.realm': '10.7.0.99' };
  function resolveHost(h) { return HOSTS[h] || (/^\d+\.\d+\.\d+\.\d+$/.test(h) ? h : null); }
  function ipC(ctx, args) {
    var sub = (args[0] || '').replace(/^-+/, '');                 // tolerate `ip a`, `ip addr`, even `ip -a`
    if (sub === 'a' || sub === 'addr' || sub === 'address') {
      out(ctx, '1: lo: <LOOPBACK,UP> mtu 65536\n    inet 127.0.0.1/8 scope host lo\n' +
        '2: eth0: <BROADCAST,MULTICAST,UP> mtu 1500\n    link/ether de:ad:be:ef:00:01\n    inet 10.0.0.1/24 brd 10.0.0.255 scope global eth0\n');
      return 0;
    }
    // no (or unknown) object: a short usage that points at the address view
    out(ctx, 'Usage: ip OBJECT { COMMAND | help }\n' +
      'where  OBJECT := { address | link | route | neigh }\n\n' +
      "To see this machine's addresses, try  \x1b[1;33mip a\x1b[0m  (or  \x1b[1;33mip addr\x1b[0m ).\n");
    return sub ? 1 : 0;                                           // bare `ip` is a help request (0); a bad object is an error (1)
  }
  function pingC(ctx, args) {
    var pf = parseFlags(args, { c: 1 }), host = pf.rest[0];
    if (!host) { err(ctx, 'ping: usage error: Destination address required\n'); return 1; }
    var ip = resolveHost(host);
    if (!ip) { err(ctx, 'ping: ' + host + ': Name or service not known\n'); return 2; }
    var n = Math.min(5, parseInt(pf.flags.c, 10) || 3);
    out(ctx, 'PING ' + host + ' (' + ip + ') 56(84) bytes of data.\n');
    for (var i = 1; i <= n; i++) out(ctx, '64 bytes from ' + ip + ': icmp_seq=' + i + ' ttl=64 time=' + (8 + (i * 7) % 19) + '.' + ((i * 3) % 9) + ' ms\n');
    out(ctx, '\n--- ' + host + ' ping statistics ---\n' + n + ' packets transmitted, ' + n + ' received, 0% packet loss\n');
    return 0;
  }
  function tracerouteC(ctx, args) {
    var host = parseFlags(args).rest[0];
    if (!host) { err(ctx, 'Usage: traceroute host\n'); return 1; }
    var ip = resolveHost(host);
    if (!ip) { err(ctx, host + ': Name or service not known\n'); return 2; }
    out(ctx, 'traceroute to ' + host + ' (' + ip + '), 30 hops max\n 1  gateway (10.0.0.254)  0.5 ms\n 2  10.7.0.1 (10.7.0.1)  3.2 ms\n 3  ' + host + ' (' + ip + ')  7.9 ms\n');
    return 0;
  }
  // A made-up but deterministic A record for any name not in HOSTS (same name ->
  // same address, like a real cache), so dig always returns SOMETHING to read.
  function bogusIp(h) {
    var n = 0; for (var i = 0; i < h.length; i++) n = (n * 31 + h.charCodeAt(i)) >>> 0;
    return (93 + (n & 7)) + '.' + ((n >>> 3) & 255) + '.' + ((n >>> 11) & 255) + '.' + (1 + ((n >>> 19) % 253));
  }
  function digC(ctx, args) {
    var host = parseFlags(args).rest.filter(function (a) { return a.charAt(0) !== '@'; })[0];
    if (!host) { err(ctx, ';; usage: dig name\n'); return 1; }
    var ip = resolveHost(host) || bogusIp(host);                 // unknown names get a bogus (fabricated) A record
    out(ctx, '; <<>> DiG 9.18 <<>> ' + host + '\n;; QUESTION SECTION:\n;' + host + '.\t\t\tIN\tA\n\n' +
      ';; ANSWER SECTION:\n' + host + '.\t\t300\tIN\tA\t' + ip + '\n');
    return 0;
  }
  function arpC(ctx) {
    out(ctx, 'Address          HWtype  HWaddress           Flags Mask  Iface\n' +
      'gateway          ether   de:ad:be:ef:00:fe   C           eth0\n' +
      '10.0.0.1         ether   de:ad:be:ef:00:01   C           eth0\n');
    return 0;
  }

  // ── R84: system-info simulation (a standalone faked /proc + process table) ─
  // A believable Linux box: a mutable process table (ps/top/kill), memory + disk
  // gauges (free/df/du), and the static readouts (uptime/uname/lscpu/lsblk/dmesg/
  // env). The hog at PID 666 is the find-and-kill-it puzzle target.
  var MEM_TOTAL_KB = 16384000;   // 16 GiB, matching Totality's /proc/meminfo
  var SHELL_PID = 1337;          // R143: the player's OWN interactive shell ($$) - killing it is fatal
  function procs() {
    var S = NS.state.session;
    if (!S.procs) {
      S.procs = [
        { pid: 1, user: 'root', cpu: 0.0, mem: 0.1, stat: 'Ss', time: '0:04', cmd: '/sbin/init' },
        { pid: 142, user: 'root', cpu: 0.0, mem: 0.2, stat: 'Ss', time: '0:00', cmd: '/usr/sbin/sshd -D' },
        { pid: 188, user: 'root', cpu: 0.0, mem: 0.1, stat: 'Ss', time: '0:01', cmd: '/usr/sbin/cron -f' },
        { pid: 203, user: 'www-data', cpu: 0.3, mem: 1.2, stat: 'S', time: '0:00', cmd: 'nginx: worker process' },
        { pid: 211, user: 'root', cpu: 0.0, mem: 0.4, stat: 'Ss', time: '0:00', cmd: '/lib/systemd/systemd-journald' },
        { pid: 666, user: 'root', cpu: 98.7, mem: 41.5, stat: 'R', time: '6:13', cmd: 'cryptominer --stratum dark-pool.onion' },
        { pid: SHELL_PID, user: 'adventurer', cpu: 0.0, mem: 0.5, stat: 'Ss', time: '0:02', cmd: '-bash' },   // R143: the player's own login shell ($$)
        { pid: 1402, user: 'adventurer', cpu: 0.1, mem: 0.2, stat: 'R+', time: '0:00', cmd: 'ps aux' }
      ];
    }
    return S.procs;
  }
  function memUsedKb() { var p = procs(), u = 0; for (var i = 0; i < p.length; i++) u += p[i].mem; return Math.round(MEM_TOTAL_KB * u / 100); }
  function psC(ctx, args) {
    var p = procs(), all = args.some(function (a) { return /a/.test(a) || a === '-e' || a === '-ef' || a === '-A'; });
    var rows = all ? p : p.filter(function (x) { return x.user === (NS.state.session.user || 'adventurer'); });
    out(ctx, 'USER       PID %CPU %MEM STAT  TIME    COMMAND\n');
    rows.forEach(function (x) {
      out(ctx, padR(x.user, 9) + ' ' + lpadN(x.pid, 4) + ' ' + lpadN(x.cpu.toFixed(1), 4) + ' ' + lpadN(x.mem.toFixed(1), 4) + ' ' + padR(x.stat, 5) + ' ' + padR(x.time, 6) + '  ' + x.cmd + '\n');
    });
    return 0;
  }
  function lpadN(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
  function topC(ctx) {
    var p = procs().slice().sort(function (a, b) { return b.cpu - a.cpu; });
    var usedPct = 0; p.forEach(function (x) { usedPct += x.mem; });
    var running = p.filter(function (x) { return x.stat.charAt(0) === 'R'; }).length;
    out(ctx, 'top - 06:13:37 up 18:43,  1 user,  load average: ' + (running > 1 ? '1.42, 0.98, 0.61' : '0.08, 0.10, 0.09') + '\n' +
      'Tasks: ' + lpadN(p.length, 3) + ' total,   ' + running + ' running, ' + (p.length - running) + ' sleeping\n' +
      '%Cpu(s): ' + p[0].cpu.toFixed(1) + ' us,  0.3 sy,  0.0 ni, ' + (100 - p[0].cpu).toFixed(1) + ' id\n' +
      'MiB Mem : ' + (MEM_TOTAL_KB / 1024).toFixed(0) + ' total, ' + lpadN(((MEM_TOTAL_KB * (100 - usedPct) / 100) / 1024).toFixed(0), 8) + ' free, ' + lpadN((memUsedKb() / 1024).toFixed(0), 8) + ' used\n\n');
    out(ctx, '  PID USER       %CPU %MEM    TIME+ COMMAND\n');
    p.forEach(function (x) { out(ctx, lpadN(x.pid, 5) + ' ' + padR(x.user, 9) + ' ' + lpadN(x.cpu.toFixed(1), 5) + ' ' + lpadN(x.mem.toFixed(1), 4) + ' ' + lpadN(x.time, 8) + ' ' + x.cmd + '\n'); });
    return 0;
  }
  function killC(ctx, args) {
    var pf = parseFlags(args), pid = parseInt(pf.rest[0], 10);
    if (!pf.rest.length) { err(ctx, 'kill: usage: kill [-9] <pid>\n'); return 1; }
    if (isNaN(pid)) { err(ctx, 'kill: ' + pf.rest[0] + ': arguments must be process ids\n'); return 1; }
    if (pid === 1) { err(ctx, 'kill: (1): Operation not permitted\n'); return 1; }
    // R143: signalling your OWN interactive shell ends the session - a real
    // game-over (the $SHELL death flow), not a silent no-op. `kill $$`,
    // `kill 1337`, `kill -9 1337` all land here; Totality obeys the same rule.
    if (pid === SHELL_PID) {
      out(ctx, '\x1b[1;31mYou signalled your own shell ( PID ' + SHELL_PID + ' ). The terminal goes dark...\x1b[0m\n');
      if (NS.game && NS.game.reset) { NS.game.reset(); throw { __ctl: 'reset' }; }
      return 0;
    }
    var p = procs(), idx = -1; for (var i = 0; i < p.length; i++) if (p[i].pid === pid) idx = i;
    if (idx < 0) { err(ctx, 'kill: (' + pid + '): No such process\n'); return 1; }
    var dead = p.splice(idx, 1)[0];
    out(ctx, '');   // real kill is silent on success
    if (NS.game && NS.game.recordDeed) NS.game.recordDeed('kill');   // R73: an assignment can require a kill
    NS.state.emit();
    return 0;
  }
  function freeC(ctx, args) {
    var h = args.some(function (a) { return a === '-h' || a === '--human'; });
    var used = memUsedKb(), free = MEM_TOTAL_KB - used, avail = Math.round(free * 0.92);
    function f(kb) { return h ? (kb / 1024 / 1024).toFixed(1) + 'Gi' : String(Math.round(kb / 1024)); }
    out(ctx, '               total        used        free      shared  buff/cache   available\n' +
      'Mem:    ' + lpadN(f(MEM_TOTAL_KB), 12) + lpadN(f(used), 12) + lpadN(f(free), 12) + lpadN(f(0), 12) + lpadN(f(Math.round(MEM_TOTAL_KB * 0.05)), 12) + lpadN(f(avail), 12) + '\n' +
      'Swap:   ' + lpadN(f(2097152), 12) + lpadN(f(0), 12) + lpadN(f(2097152), 12) + '\n');
    return 0;
  }
  function dfC(ctx, args) {
    var h = args.some(function (a) { return a === '-h' || a === '--human'; });
    out(ctx, 'Filesystem     ' + (h ? 'Size  Used Avail Use%' : '1K-blocks      Used  Available Use%') + ' Mounted on\n' +
      '/dev/sda1      ' + (h ? ' 80G   23G   54G  30%' : ' 83886080  24117248   55518208  30%') + ' /\n' +
      'tmpfs          ' + (h ? '7.8G  1.2M  7.8G   1%' : '  8192000      1228    8190772   1%') + ' /dev/shm\n' +
      'tmpfs          ' + (h ? '1.6G  2.1M  1.6G   1%' : '  1638400      2148    1636252   1%') + ' /run\n');
    return 0;
  }
  function duC(ctx, args) {
    var pf = parseFlags(args), summary = !!(pf.flags.s), human = !!(pf.flags.h);
    var start = pf.rest[0] || '.';
    var r = NS.vfs.resolve(start, { cwd: cwd(), followFinal: true });
    if (!r.ok) { err(ctx, "du: cannot access '" + start + "': No such file or directory\n"); return 1; }
    var lines = [];
    function blocks(bytes) { return Math.max(1, Math.ceil((bytes || 0) / 1024)); }   // 1K blocks, min 1
    function human1(kb) { return kb >= 1048576 ? (kb / 1048576).toFixed(1) + 'G' : kb >= 1024 ? (kb / 1024).toFixed(1) + 'M' : kb + 'K'; }
    function walk(node, path) {                          // returns total KB in this subtree
      var total = 0;
      if (NS.vfs.isDir(node)) {
        var ch = node.children || {};
        Object.keys(ch).forEach(function (k) { total += walk(ch[k], path + '/' + k); });
        total += 1;                                      // the directory entry itself
        if (!summary) lines.push((human ? human1(total) : total) + '\t' + path);
      } else {
        total = blocks((node.content || '').length);
        if (!summary) lines.push((human ? human1(total) : total) + '\t' + path);
      }
      return total;
    }
    var grand = walk(r.node, start.replace(/\/$/, ''));
    if (summary) lines.push((human ? human1(grand) : grand) + '\t' + start.replace(/\/$/, ''));
    out(ctx, lines.join('\n') + (lines.length ? '\n' : ''));
    return 0;
  }
  function uptimeC(ctx) {
    var running = procs().filter(function (x) { return x.stat.charAt(0) === 'R'; }).length;
    out(ctx, ' 06:13:37 up 18:43,  1 user,  load average: ' + (running > 1 ? '1.42, 0.98, 0.61' : '0.08, 0.10, 0.09') + '\n');
    return 0;
  }
  function unameC(ctx, args) {
    var host = NS.state.session.env.HOSTNAME || 'catacombs';
    var parts = { s: 'Linux', n: host, r: '6.8.0-catacombs', v: '#1 SMP', m: 'x86_64', o: 'GNU/Linux' };
    if (args.some(function (a) { return a === '-a' || a === '--all'; })) { out(ctx, parts.s + ' ' + parts.n + ' ' + parts.r + ' ' + parts.v + ' ' + parts.m + ' ' + parts.o + '\n'); return 0; }
    var key = 's';
    args.forEach(function (a) { if (a === '-n') key = 'n'; else if (a === '-r') key = 'r'; else if (a === '-m') key = 'm'; else if (a === '-v') key = 'v'; else if (a === '-o') key = 'o'; });
    out(ctx, parts[key] + '\n');
    return 0;
  }
  function lscpuC(ctx) {
    out(ctx, 'Architecture:            x86_64\n  CPU op-mode(s):        32-bit, 64-bit\nCPU(s):                  8\n' +
      'Model name:              Spectral Core i7 @ 6.66GHz\n  Thread(s) per core:    2\n  Core(s) per socket:    4\n' +
      '  Socket(s):             1\nVirtualization:          none\nL3 cache:                16 MiB\n');
    return 0;
  }
  function lsblkC(ctx) {
    out(ctx, 'NAME   MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS\n' +
      'sda      8:0    0   80G  0 disk\n' +
      '├─sda1   8:1    0   79G  0 part /\n' +
      '└─sda2   8:2    0    2G  0 part [SWAP]\n' +
      'sr0     11:0    1 1024M  0 rom\n');
    return 0;
  }
  function dmesgC(ctx) {
    out(ctx, '[    0.000000] Linux version 6.8.0-catacombs (root@catacombs)\n' +
      '[    0.142000] Command line: BOOT_IMAGE=/boot/vmlinuz-6.8.0-catacombs ro quiet\n' +
      '[    0.661300] Memory: 16384000K available\n' +
      '[    1.337000] systemd[1]: Detected architecture x86_64.\n' +
      '[    6.130000] cryptominer[666]: WARNING unauthorised mining daemon spinning all cores\n' +
      '[   18.430000] eth0: link up, 1000 Mbps full duplex\n');
    return 0;
  }
  function envC(ctx) {
    var e = ctx.env, keys = Object.keys(e).sort();
    keys.forEach(function (k) { out(ctx, k + '=' + e[k] + '\n'); });
    return 0;
  }

  var table = {
    ls: ls, cat: cat, touch: touch, mkdir: mkdir, rm: rm, cp: cp, mv: mv, ln: ln, unlink: unlinkB, chmod: chmod, chown: chownC,
    grep: grep, sed: sed, cut: cut, basename: basenameC, dirname: dirnameC, seq: seqC,
    head: headTail(true), tail: headTail(false), wc: wc, sort: sortC,
    find: find, tree: tree, base64: base64C, sha256sum: sha256sum,
    sleep: sleepC, man: man, file: fileC, chgrp: chgrpC,
    rev: revC, tac: tacC, nl: nlC, fold: foldC, paste: pasteC, comm: commC, tr: trC, awk: awkC, xargs: xargsC, diff: diffC,   // R56
    uniq: uniqC,   // R53/R56
    less: lessC, more: lessC,   // R75: a forward pager (more is the same engine)
    stat: statC, who: whoC, which: whichC, rmdir: rmdirC, umask: umaskC, tee: teeC,   // R83
    xxd: xxdC, hexdump: xxdC, strings: stringsC,   // R87
    tar: tarC, gzip: gzipC, gunzip: gunzipC,   // R86
    systemctl: systemctlC, journalctl: journalctlC, shutdown: shutdownC,   // R85
    ip: ipC, ping: pingC, traceroute: tracerouteC, dig: digC, arp: arpC,   // R88
    ps: psC, top: topC, kill: killC, free: freeC, df: dfC, du: duC,        // R84
    uptime: uptimeC, uname: unameC, lscpu: lscpuC, lsblk: lsblkC, dmesg: dmesgC, env: envC   // R84
  };

  NS.coreutils = { table: table, sha256hex: sha256hex, sha256js: sha256js, procs: procs, SHELL_PID: SHELL_PID };   // procs: R84 process table (R99 zombie registers into it); SHELL_PID: R143 the player's $$ shell

  // ── SHA-256: SubtleCrypto with a compact pure-JS fallback (plain HTTP) ──
  async function sha256hex(str) {
    try {
      if (window.crypto && window.crypto.subtle) {
        var buf = new TextEncoder().encode(str);
        var d = await window.crypto.subtle.digest('SHA-256', buf);
        return Array.prototype.map.call(new Uint8Array(d), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      }
    } catch (e) { /* fall through */ }
    return sha256js(str);
  }
  function sha256js(ascii) {
    function rotr(n, x) { return (x >>> n) | (x << (32 - n)); }
    var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var bytes = [], i;
    for (i = 0; i < ascii.length; i++) { var cc = ascii.charCodeAt(i); if (cc < 128) bytes.push(cc); else if (cc < 2048) { bytes.push(192 | (cc >> 6), 128 | (cc & 63)); } else { bytes.push(224 | (cc >> 12), 128 | ((cc >> 6) & 63), 128 | (cc & 63)); } }
    var l = bytes.length, bitLen = l * 8;
    bytes.push(0x80); while (bytes.length % 64 !== 56) bytes.push(0);
    for (i = 7; i >= 0; i--) bytes.push((bitLen / Math.pow(2, i * 8)) & 0xff);
    var w = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (i = 0; i < 16; i++) w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | (bytes[off + i * 4 + 3]);
      for (i = 16; i < 64; i++) { var s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3); var s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], ff = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e), ch = (e & ff) ^ (~e & g), t1 = (h + S1 + ch + K[i] + w[i]) | 0;
        var S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a), maj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + maj) | 0;
        h = g; g = ff; ff = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0; H[4] = (H[4] + e) | 0; H[5] = (H[5] + ff) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
  }
})(window.bashquest = window.bashquest || {});
