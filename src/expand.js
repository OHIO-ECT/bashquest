/*
 * Bashquest word expansion. Turns a raw WORD (quotes/escapes intact) into
 * the final argument string(s):
 *
 *   - quote removal: '...' literal, "..." expands $ / `...` / $(...) only
 *   - parameters: $VAR ${VAR} ${#VAR} ${VAR:-d} ${VAR:+a} ${VAR:=d}
 *     plus $0..$9 $# $@ $* $? and the live $RANDOM
 *   - command substitution $(...) and `...` (runs the interpreter, async)
 *   - arithmetic $(( ... )) and the let/[(( ))] evaluator
 *   - field splitting on IFS whitespace for UNQUOTED expansions
 *   - a small filename glob (* ?) against the VFS
 *
 * Expansion is async because command substitution must run a sub-pipeline.
 */
(function (NS) {
  'use strict';
  var U = NS.util;

  function getVar(name, ctx) {
    if (name === 'RANDOM') return String(U.bashRandom());
    var v = ctx.env[name];
    return (v == null) ? '' : String(v);
  }
  function trimTrailingNL(s) { return String(s).replace(/\n+$/, ''); }
  function runCap(src, ctx) { return NS.interpreter.runCaptured(src, ctx); }

  // ── arithmetic ($(( )), let, (( )) ) ─────────────────────────────────
  function arithTokens(expr) {
    var toks = [], i = 0, n = expr.length;
    var multi = ['++', '--', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', '&&', '||'];
    while (i < n) {
      var c = expr[i];
      if (c === ' ' || c === '\t' || c === '\n') { i++; continue; }
      if (c === '$') { i++; continue; }                       // $var -> var
      if (c >= '0' && c <= '9') { var m = /^[0-9]+/.exec(expr.slice(i)); toks.push({ t: 'num', v: parseInt(m[0], 10) }); i += m[0].length; continue; }
      if (/[A-Za-z_]/.test(c)) { var id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(expr.slice(i)); toks.push({ t: 'id', v: id[0] }); i += id[0].length; continue; }
      var two = expr.substr(i, 2);
      if (multi.indexOf(two) >= 0) { toks.push({ t: 'op', v: two }); i += 2; continue; }
      toks.push({ t: 'op', v: c }); i++;
    }
    return toks;
  }

  function evalArith(expr, ctx) {
    var toks = arithTokens(expr), p = 0;
    var PREC = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
    function peek() { return toks[p]; }
    function eat() { return toks[p++]; }
    function num(name) { if (name === 'RANDOM') return U.bashRandom(); var x = parseInt(ctx.env[name], 10); return isNaN(x) ? 0 : x; }
    function setv(name, val) { ctx.env[name] = String(val); return val; }

    function parsePrimary() {
      var t = peek();
      if (!t) return 0;
      if (t.t === 'num') { eat(); return t.v; }
      if (t.t === 'op' && t.v === '(') { eat(); var v = parseAssign(); if (peek() && peek().v === ')') eat(); return v; }
      if (t.t === 'op' && (t.v === '++' || t.v === '--')) { eat(); var nm = eat(); var cur = num(nm.v); var nv = t.v === '++' ? cur + 1 : cur - 1; return setv(nm.v, nv); }
      if (t.t === 'id') {
        eat();
        if (peek() && (peek().v === '++' || peek().v === '--')) { var o = eat(); var c0 = num(t.v); setv(t.v, o.v === '++' ? c0 + 1 : c0 - 1); return c0; }
        return num(t.v);
      }
      eat(); return 0;
    }
    function parseUnary() {
      var t = peek();
      if (t && t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '!' || t.v === '~')) {
        eat(); var x = parseUnary();
        return t.v === '-' ? -x : t.v === '!' ? (x ? 0 : 1) : t.v === '~' ? ~x : x;
      }
      return parsePrimary();
    }
    function parseBin(minPrec) {
      var left = parseUnary();
      while (peek() && peek().t === 'op' && PREC[peek().v] != null && PREC[peek().v] >= minPrec) {
        var op = eat().v;
        var right = parseBin(PREC[op] + 1);
        left = apply(op, left, right);
      }
      return left;
    }
    function apply(op, a, b) {
      switch (op) {
        case '+': return a + b; case '-': return a - b; case '*': return a * b;
        case '/': return b === 0 ? 0 : Math.trunc(a / b); case '%': return b === 0 ? 0 : a % b;
        case '<': return a < b ? 1 : 0; case '<=': return a <= b ? 1 : 0;
        case '>': return a > b ? 1 : 0; case '>=': return a >= b ? 1 : 0;
        case '==': return a === b ? 1 : 0; case '!=': return a !== b ? 1 : 0;
        case '&&': return (a && b) ? 1 : 0; case '||': return (a || b) ? 1 : 0;
      }
      return 0;
    }
    function parseAssign() {
      if (peek() && peek().t === 'id' && toks[p + 1] && toks[p + 1].t === 'op' && /^(=|\+=|-=|\*=|\/=|%=)$/.test(toks[p + 1].v)) {
        var name = eat().v, op = eat().v, rhs = parseAssign(), cur = num(name), res;
        switch (op) { case '=': res = rhs; break; case '+=': res = cur + rhs; break; case '-=': res = cur - rhs; break; case '*=': res = cur * rhs; break; case '/=': res = rhs === 0 ? 0 : Math.trunc(cur / rhs); break; case '%=': res = rhs === 0 ? 0 : cur % rhs; break; }
        return setv(name, res);
      }
      return parseBin(1);
    }
    var out = 0;
    while (p < toks.length) {
      out = parseAssign();
      if (peek() && peek().v === ',') eat(); else break;
    }
    return out;
  }

  // ── ${...} parameter expansion ───────────────────────────────────────
  function expandParam(body, ctx) {
    if (body.charAt(0) === '#') return String(getVar(body.slice(1), ctx).length);
    var m = /^([A-Za-z_][A-Za-z0-9_]*)(:?[-+=])(.*)$/.exec(body);
    if (m) {
      var name = m[1], op = m[2], word = m[3];
      var val = getVar(name, ctx);
      var unset = (val === '');
      if (op === ':-' || op === '-') return unset ? word : val;
      if (op === ':+' || op === '+') return unset ? '' : word;
      if (op === ':=' || op === '=') { if (unset) ctx.env[name] = word; return unset ? word : val; }
    }
    var mm = /^([A-Za-z_][A-Za-z0-9_]*)([#%]{1,2})(.*)$/.exec(body);   // ${var#pat} / ${var%pat}
    if (mm) {
      var v = getVar(mm[1], ctx), pat = mm[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*');
      if (mm[2].charAt(0) === '#') { return v.replace(new RegExp('^' + pat), ''); }
      return v.replace(new RegExp(pat + '$'), '');
    }
    return getVar(body, ctx);
  }

  // Read $(...) inner with balanced parens. raw[i]==='$', raw[i+1]==='('.
  function readCmdSub(raw, i) {
    var depth = 0, j = i + 1;
    for (; j < raw.length; j++) { var c = raw[j]; if (c === '(') depth++; else if (c === ')') { depth--; if (depth === 0) break; } }
    return { inner: raw.slice(i + 2, j), end: j + 1 };
  }
  function readParam(raw, i) {
    var depth = 0, j = i + 1;
    for (; j < raw.length; j++) { var c = raw[j]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) break; } }
    return { body: raw.slice(i + 2, j), end: j + 1 };
  }

  // Expand a $... or `...` starting at index i (UNQUOTED context).
  async function expandDollar(raw, i, ctx) {
    var c = raw[i];
    if (c === '`') {
      var j = raw.indexOf('`', i + 1); if (j < 0) j = raw.length;
      var out = await runCap(raw.slice(i + 1, j), ctx);
      return { text: trimTrailingNL(out), end: (j < raw.length ? j + 1 : raw.length) };
    }
    var d = raw[i + 1];
    if (d === '(') {
      var r = readCmdSub(raw, i);
      if (r.inner.charAt(0) === '(' && r.inner.charAt(r.inner.length - 1) === ')') {
        return { text: String(evalArith(r.inner.slice(1, -1), ctx)), end: r.end };
      }
      var o = await runCap(r.inner, ctx);
      return { text: trimTrailingNL(o), end: r.end };
    }
    if (d === '{') { var rp = readParam(raw, i); return { text: expandParam(rp.body, ctx), end: rp.end }; }
    if (d === '?') return { text: String(ctx.status || 0), end: i + 2 };
    if (d === '#') return { text: String(ctx.argv ? Math.max(0, ctx.argv.length - 1) : 0), end: i + 2 };
    if (d === '$') return { text: String((NS.coreutils && NS.coreutils.SHELL_PID) || 1337), end: i + 2 };   // R143: $$ = the player's own shell PID (kill it -> game over)
    if (d === '@' || d === '*') return { text: (ctx.argv || []).slice(1).join(' '), end: i + 2 };
    if (d >= '0' && d <= '9') { var idx = +d; var v = (ctx.argv && ctx.argv[idx] != null) ? ctx.argv[idx] : ''; return { text: v, end: i + 2 }; }
    if (/[A-Za-z_]/.test(d || '')) { var nm = /^[A-Za-z_][A-Za-z0-9_]*/.exec(raw.slice(i + 1))[0]; return { text: getVar(nm, ctx), end: i + 1 + nm.length }; }
    return { text: '$', end: i + 1 };
  }

  async function expandDQ(raw, i, ctx) {
    var text = '', j = i + 1;
    while (j < raw.length) {
      var c = raw[j];
      if (c === '"') { j++; break; }
      if (c === '\\') { var nx = raw[j + 1]; if (nx === '$' || nx === '"' || nx === '`' || nx === '\\') { text += nx; j += 2; } else { text += '\\'; j++; } continue; }
      if (c === '$' || c === '`') { var ex = await expandDollar(raw, j, ctx); text += ex.text; j = ex.end; continue; }
      text += c; j++;
    }
    return { text: text, end: j };
  }

  // Core: expand one raw word into fields. doSplit=field splitting on; doGlob=glob on.
  async function expandFields(raw, ctx, doSplit, doGlob) {
    var fields = [], cur = '', open = false, globbable = false;
    function add(s) { cur += s; open = true; }
    function flush() { if (open) { fields.push({ s: cur, glob: globbable }); cur = ''; open = false; globbable = false; } }
    function pushSplit(text) {
      if (!doSplit) { add(text); return; }
      var k = 0, L = text.length, seg = '';
      while (k < L) {
        var ch = text[k];
        if (ch === ' ' || ch === '\t' || ch === '\n') {
          if (seg !== '') { add(seg); seg = ''; }
          flush();                       // close the current field at the boundary
          while (k < L && (text[k] === ' ' || text[k] === '\t' || text[k] === '\n')) k++;
          continue;
        }
        seg += ch; k++;
      }
      if (seg !== '') add(seg);
    }

    // R134: tilde expansion - a LEADING unquoted ~ (alone or ~/...) becomes $HOME,
    // so `cat ~/scroll.txt`, `ls ~/entrance`, and `cd ~` all resolve, not just `cd`.
    // A quoted/escaped tilde starts with " ' or \ (so raw[0] !== '~') and is left
    // literal; `~user` is also left literal in v1 (only bare ~ / ~/ expand).
    if (raw.charAt(0) === '~' && (raw.length === 1 || raw.charAt(1) === '/')) {
      var home = (ctx && ctx.env && ctx.env.HOME) || (NS.state && NS.state.session.env.HOME) || '/';
      raw = home + raw.slice(1);
    }

    var i = 0, n = raw.length;
    while (i < n) {
      var c = raw[i];
      if (c === '\\') { add(raw[i + 1] || ''); i += 2; continue; }
      if (c === "'") { var j = raw.indexOf("'", i + 1); if (j < 0) j = n; add(raw.slice(i + 1, j)); i = (j < n ? j + 1 : n); continue; }
      if (c === '"') { var dq = await expandDQ(raw, i, ctx); add(dq.text); i = dq.end; continue; }
      if (c === '$' || c === '`') { var ex = await expandDollar(raw, i, ctx); pushSplit(ex.text); i = ex.end; continue; }
      if (c === '*' || c === '?') { if (doGlob) globbable = true; add(c); i++; continue; }
      add(c); i++;
    }
    flush();

    // glob pass
    var outFields = [];
    for (var f = 0; f < fields.length; f++) {
      if (doGlob && fields[f].glob) {
        var g = globMatch(fields[f].s, ctx);
        if (g.length) { outFields = outFields.concat(g); continue; }
      }
      outFields.push(fields[f].s);
    }
    return outFields;
  }

  function globMatch(pattern, ctx) {
    if (!/[*?]/.test(pattern)) return [pattern];
    var dirPart = U.dirname(pattern), base = U.basename(pattern);
    var dirPath = (pattern.indexOf('/') >= 0) ? dirPart : '.';
    var listing = NS.vfs.listDir(dirPath, { cwd: ctx.cwd || NS.state.session.cwd });
    if (!listing.ok || !listing.entries) return [];
    var re = new RegExp('^' + base.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
    var hidden = base.charAt(0) === '.';
    return listing.entries
      .filter(function (e) { return (hidden || e.name.charAt(0) !== '.') && re.test(e.name); })
      .map(function (e) { return (pattern.indexOf('/') >= 0 ? (dirPart === '/' ? '' : dirPart) + '/' : '') + e.name; });
  }

  // public: expand a list of raw words into the final argv (split + glob).
  async function expandWords(rawWords, ctx) {
    var argv = [];
    for (var i = 0; i < rawWords.length; i++) {
      var fs = await expandFields(rawWords[i], ctx, true, true);
      argv = argv.concat(fs);
    }
    return argv;
  }
  // public: single-string expansion (assignment RHS, redir target, case word).
  async function expandValue(raw, ctx) {
    var fs = await expandFields(raw, ctx, false, false);
    return fs.join(' ');
  }
  // here-doc body: literal when the delimiter was quoted, else $/`/$() expanded
  // (newlines preserved because field splitting is off).
  async function expandHeredoc(body, quoted, ctx) {
    if (quoted) return body;
    return await expandValue(body, ctx);
  }

  NS.expand = {
    expandWords: expandWords,
    expandValue: expandValue,
    expandHeredoc: expandHeredoc,
    evalArith: evalArith,
    getVar: getVar
  };
})(window.bashquest = window.bashquest || {});
