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

  // ── ls ────────────────────────────────────────────────────────────────
  function ls(ctx, args) {
    var pf = parseFlags(args);
    var f = pf.flags, paths = pf.rest.length ? pf.rest : ['.'];
    var all = !!(f.a || f.A || f.all), classify = !!(f.F || f.classify), one = !!(f['1'] || f.l);
    var multi = paths.length > 1, status = 0, chunks = [];
    paths.forEach(function (p) {
      var r = NS.vfs.listDir(p, co());
      if (!r.ok) { err(ctx, 'ls: cannot access \'' + p + '\': No such file or directory\n'); status = 2; return; }
      var entries = r.entries.filter(function (e) { return all || e.name.charAt(0) !== '.'; });
      var rendered = entries.map(function (e) { return decorate(e.name, e.node, classify); });
      var body = (one || f.l) ? rendered.join('\n') : rendered.join('  ');
      chunks.push((multi ? p + ':\n' : '') + (body ? body + '\n' : ''));
    });
    out(ctx, chunks.join(multi ? '\n' : ''));
    return status;
  }
  // ANSI color + -F suffix. Terminal maps the SGR codes to themed spans.
  function decorate(name, node, classify) {
    if (NS.vfs.isDir(node)) return '\x1b[32m' + name + (classify ? '/' : '') + '\x1b[0m';
    if (NS.vfs.isLink(node)) return '\x1b[36m' + name + (classify ? '@' : '') + '\x1b[0m';
    if (NS.vfs.isExec(node)) return '\x1b[33m' + name + (classify ? '*' : '') + '\x1b[0m';
    return name;
  }

  // ── cat ────────────────────────────────────────────────────────────────
  function cat(ctx, args) {
    var pf = parseFlags(args), files = pf.rest;
    if (!files.length) { out(ctx, ctx.stdin || ''); return 0; }
    var status = 0;
    files.forEach(function (fn) {
      if (fn === '-') { out(ctx, ctx.stdin || ''); return; }
      var r = NS.vfs.readFile(fn, co());
      if (!r.ok) { err(ctx, 'cat: ' + fn + ': ' + (r.error === 'EISDIR' ? 'Is a directory' : 'No such file or directory') + '\n'); status = 1; return; }
      out(ctx, r.content);
    });
    return status;
  }

  // ── file mutators ───────────────────────────────────────────────────────
  function touch(ctx, args) { parseFlags(args).rest.forEach(function (p) { NS.vfs.touch(p, co()); }); return 0; }
  function mkdir(ctx, args) { var pf = parseFlags(args); pf.rest.forEach(function (p) { NS.vfs.mkdirp(p, co()); }); return 0; }
  function rm(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, status = 0;
    pf.rest.forEach(function (p) {
      var r = NS.vfs.rm(p, { cwd: cwd(), force: !!f.f, recursive: !!(f.r || f.R) });
      if (!r.ok && !f.f) { err(ctx, 'rm: cannot remove \'' + p + '\': ' + (r.error === 'EISDIR' ? 'Is a directory' : 'No such file or directory') + '\n'); status = 1; }
    });
    return status;
  }
  function cp(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, r = pf.rest;
    if (r.length < 2) { err(ctx, 'cp: missing destination\n'); return 1; }
    var dst = r.pop(), status = 0;
    r.forEach(function (s) { var res = NS.vfs.cp(s, dst, { cwd: cwd(), recursive: !!(f.r || f.R || f.a) }); if (!res.ok) { err(ctx, 'cp: cannot copy \'' + s + '\'\n'); status = 1; } });
    return status;
  }
  function mv(ctx, args) {
    var pf = parseFlags(args), r = pf.rest;
    if (r.length < 2) { err(ctx, 'mv: missing destination\n'); return 1; }
    var dst = r.pop(), status = 0;
    r.forEach(function (s) { var res = NS.vfs.mv(s, dst, co()); if (!res.ok) { err(ctx, 'mv: cannot move \'' + s + '\'\n'); status = 1; } });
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
    var pf = parseFlags(args), r = pf.rest;
    if (r.length < 2) { return 0; }
    var mode = r[0], files = r.slice(1), onExec = null;
    if (/\+x/.test(mode) || /^[0-7]*[1357]$/.test(mode)) onExec = true;
    else if (/-x/.test(mode)) onExec = false;
    files.forEach(function (p) { if (onExec !== null) NS.vfs.chmodX(p, onExec, co()); });
    return 0;
  }

  // ── text tools ──────────────────────────────────────────────────────────
  function grep(ctx, args) {
    var pf = parseFlags(args, {}), f = pf.flags, r = pf.rest;
    var quiet = !!(f.q || f.quiet), only = !!(f.o || f['only-matching']), inv = !!(f.v || f['invert-match']);
    var ic = !!(f.i), nflag = !!(f.n), cflag = !!(f.c);
    var fixed = !!(f.F || f['fixed-strings']);
    if (!r.length) return 1;
    var patt = r.shift();
    var src = inputText(ctx, r);
    var re;
    try { re = new RegExp(fixed ? patt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : patt, ic ? 'i' : ''); }
    catch (e) { re = new RegExp(patt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), ic ? 'i' : ''); }
    var ls = lines(src.text), found = false, count = 0, buf = [];
    for (var i = 0; i < ls.length; i++) {
      var m = re.test(ls[i]);
      if (inv) m = !m;
      if (m) {
        found = true; count++;
        if (!quiet && !cflag) {
          if (only && !inv) { var mm = ls[i].match(new RegExp(re.source, 'g' + (ic ? 'i' : ''))); buf.push((mm ? mm.join('\n') : '')); }
          else buf.push((nflag ? (i + 1) + ':' : '') + ls[i]);
        }
      }
    }
    if (!quiet) { if (cflag) out(ctx, count + '\n'); else if (buf.length) out(ctx, buf.join('\n') + '\n'); }
    return found ? 0 : 1;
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
    var pf = parseFlags(args), f = pf.flags, src = inputText(ctx, pf.rest);
    var text = src.text, l = (text.match(/\n/g) || []).length, w = (text.trim() ? text.trim().split(/\s+/).length : 0), c = text.length;
    if (f.l) out(ctx, l + '\n'); else if (f.w) out(ctx, w + '\n'); else if (f.c) out(ctx, c + '\n');
    else out(ctx, '\t' + l + '\t' + w + '\t' + c + '\n');
    return 0;
  }
  function sortC(ctx, args) {
    var pf = parseFlags(args), f = pf.flags, src = inputText(ctx, pf.rest), ls = lines(src.text);
    ls.sort(); if (f.r) ls.reverse();
    out(ctx, ls.join('\n') + (ls.length ? '\n' : '')); return 0;
  }

  // ── find ────────────────────────────────────────────────────────────────
  function find(ctx, args) {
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
      walk(root, r.node);
    });
    function typeOk(node) { if (!typeFilter) return true; if (typeFilter === 'f') return NS.vfs.isFile(node); if (typeFilter === 'd') return NS.vfs.isDir(node); if (typeFilter === 'l') return NS.vfs.isLink(node); return true; }
    function walk(path, node) {
      var name = U.basename(path);
      if ((!re || re.test(name)) && typeOk(node)) results.push(path);
      if (NS.vfs.isDir(node)) {
        var ch = node.children, keys = Object.keys(ch).sort();
        keys.forEach(function (k) { walk(path === '/' ? '/' + k : path + '/' + k, ch[k]); });
      }
    }
    out(ctx, results.join('\n') + (results.length ? '\n' : ''));
    return 0;
  }

  // ── tree ──────────────────────────────────────────────────────────────
  function tree(ctx, args) {
    var pf = parseFlags(args), classify = !!(pf.flags.F), all = !!(pf.flags.a);
    var root = pf.rest[0] || '.';
    var r = NS.vfs.resolve(root, co());
    if (!r.ok) { err(ctx, root + ' [error opening dir]\n'); return 1; }
    var dirs = 0, files = 0, lines2 = [root];
    function rec(node, prefix) {
      if (!NS.vfs.isDir(node)) return;
      var ks = Object.keys(node.children).filter(function (k) { return all || k.charAt(0) !== '.'; }).sort();
      ks.forEach(function (k, idx) {
        var child = node.children[k], last = idx === ks.length - 1;
        var label = k + (classify ? (NS.vfs.isDir(child) ? '/' : NS.vfs.isLink(child) ? '@' : NS.vfs.isExec(child) ? '*' : '') : '');
        lines2.push(prefix + (last ? '└── ' : '├── ') + label);
        if (NS.vfs.isDir(child)) { dirs++; rec(child, prefix + (last ? '    ' : '│   ')); }
        else files++;
      });
    }
    rec(r.node, '');
    out(ctx, lines2.join('\n') + '\n\n' + dirs + ' director' + (dirs === 1 ? 'y' : 'ies') + ', ' + files + ' file' + (files === 1 ? '' : 's') + '\n');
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

  // ── misc stubs that print teaching text rather than failing ─────────────
  function sleepC() { return 0; }                     // instant in the browser
  function man(ctx, args) { out(ctx, 'No manual reader in these catacombs. Try: help, or  cat scroll.txt .\n'); return 0; }
  function fileC(ctx, args) {
    var p = args[0]; if (!p) return 1;
    var r = NS.vfs.resolve(p, co());
    if (!r.ok) { out(ctx, p + ': cannot open\n'); return 1; }
    out(ctx, p + ': ' + (NS.vfs.isDir(r.node) ? 'directory' : NS.vfs.isLink(r.node) ? 'symbolic link' : NS.vfs.isExec(r.node) ? 'a bash script, ASCII text executable' : 'ASCII text') + '\n');
    return 0;
  }

  var table = {
    ls: ls, cat: cat, touch: touch, mkdir: mkdir, rm: rm, cp: cp, mv: mv, ln: ln, unlink: unlinkB, chmod: chmod,
    grep: grep, sed: sed, cut: cut, basename: basenameC, dirname: dirnameC, seq: seqC,
    head: headTail(true), tail: headTail(false), wc: wc, sort: sortC,
    find: find, tree: tree, base64: base64C, sha256sum: sha256sum,
    sleep: sleepC, man: man, file: fileC
  };

  NS.coreutils = { table: table, sha256hex: sha256hex };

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
