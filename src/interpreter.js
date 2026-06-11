/*
 * Bashquest interpreter - the async AST executor.
 *
 * Everything is async so an interactive `read` deep inside a function inside
 * a loop can simply `await ctx.io.readLine(...)` and suspend the whole JS
 * stack until the player types a line.
 *
 * ctx = {
 *   env,          // live session env (shared - so `export` persists)
 *   funcs,        // name -> AST (shell functions)
 *   argv,         // positional params; argv[0] is $0
 *   status,       // last exit code ($?)
 *   io,           // { write, writeErr, readLine(prompt) }
 *   stdin         // string fed to this command (pipes / here-docs)
 * }
 *
 * Control flow uses thrown signals: {__ctl:'exit'|'return'|'break'|'continue'|'reset'}.
 * 'reset' is the $SHELL game-over: it unwinds everything back to runLine.
 */
(function (NS) {
  'use strict';
  var U = NS.util;

  function childCtx(ctx, over) {
    var c = { env: ctx.env, funcs: ctx.funcs, argv: ctx.argv, status: ctx.status, io: ctx.io, stdin: ctx.stdin, interactive: ctx.interactive };
    if (over) for (var k in over) c[k] = over[k];
    return c;
  }
  function captureIO(realIo) {
    var buf = [];
    return {
      write: function (s) { buf.push(s); },
      writeErr: function (s) { if (realIo) realIo.writeErr(s); },
      readLine: function () { return Promise.resolve(''); },
      getOut: function () { return buf.join(''); }
    };
  }

  // ── D1: backgrounded jobs (`cmd &`) ─────────────────────────────────────
  // A backgrounded list item runs in a subshell-isolated child ctx (bash
  // semantics: its env/exports do NOT leak to the parent) and is NOT awaited, so
  // the prompt/script continues immediately. Its writes interleave into the
  // terminal above the prompt; a "[N]+ Done" notice prints on completion. NOTE:
  // a single-tab REPL has ONE input channel, so a background job that `read`s
  // would fight the foreground for keystrokes - keep background jobs to timers/
  // output (`sleep`, echo loops); game mechanics that must alter the player use a
  // `bq-*` builtin (which touches state directly), not env in a subshell.
  var bgJobs = [], bgCounter = 0;
  function startBackground(node, ctx) {
    var id = ++bgCounter;
    var job = { id: id, done: false };
    bgJobs.push(job);
    ctx.io.write('[' + id + '] started in the background\n');
    job.promise = Promise.resolve()
      .then(function () { return exec(node, childCtx(ctx, { env: shallowEnv(ctx.env) })); })
      .catch(function (e) { if (e && e.__ctl === 'reset') throw e; /* a backgrounded death/error is swallowed */ })
      .then(function () {
        job.done = true;
        var i = bgJobs.indexOf(job); if (i >= 0) bgJobs.splice(i, 1);
        if (ctx.io && ctx.io.write) ctx.io.write('[' + id + ']+  Done\n');
      });
    return job.promise;
  }
  function listJobs() { return bgJobs.filter(function (j) { return !j.done; }); }
  function waitJobs() { return Promise.all(bgJobs.map(function (j) { return j.promise; })); }

  // ── dispatch ──────────────────────────────────────────────────────────
  async function exec(node, ctx) {
    if (!node) return 0;
    switch (node.type) {
      case 'list':     return execList(node, ctx);
      case 'andor':    return execAndOr(node, ctx);
      case 'pipeline': return execPipeline(node, ctx);
      case 'simple':   return execSimple(node, ctx);
      case 'if':       return execIf(node, ctx);
      case 'while':    return execWhile(node, ctx);
      case 'for':      return execFor(node, ctx);
      case 'case':     return execCase(node, ctx);
      case 'group':    return exec(node.body, ctx);
      case 'subshell': return exec(node.body, childCtx(ctx, { env: shallowEnv(ctx.env) }));
      case 'cond':     return execCond(node, ctx);
      case 'func':     ctx.funcs[node.name] = node.body; return 0;
    }
    return 0;
  }
  function shallowEnv(env) { var e = {}; for (var k in env) e[k] = env[k]; return e; }

  async function execList(node, ctx) {
    var status = 0;
    for (var i = 0; i < node.items.length; i++) {
      var item = node.items[i];
      if (item.sep === '&') {                 // D1: background it, do not await
        startBackground(item.node, ctx);
        status = 0; ctx.status = 0;
      } else {
        status = await execAndOr(item.node, ctx);
        ctx.status = status;
      }
    }
    return status;
  }

  async function execAndOr(node, ctx) {
    var status = 0;
    for (var i = 0; i < node.parts.length; i++) {
      var part = node.parts[i];
      if (part.op === '&&' && status !== 0) continue;
      if (part.op === '||' && status === 0) continue;
      status = await execPipeline(part.pipeline, ctx);
      ctx.status = status;
    }
    return status;
  }

  async function execPipeline(node, ctx) {
    var status = 0;
    if (node.cmds.length === 1) {
      status = await exec(node.cmds[0], ctx);
    } else {
      var input = ctx.stdin || '';
      for (var k = 0; k < node.cmds.length; k++) {
        var last = (k === node.cmds.length - 1);
        var sub = last ? childCtx(ctx, { stdin: input })
                       : childCtx(ctx, { io: captureIO(ctx.io), stdin: input });
        status = await exec(node.cmds[k], sub);
        if (!last) input = sub.io.getOut();
      }
    }
    if (node.negate) status = status === 0 ? 1 : 0;
    ctx.status = status;
    return status;
  }

  // ── redirections ────────────────────────────────────────────────────
  async function setupRedirs(redirs, ctx) {
    var outFile = null, outAppend = false, errFile = null, errAppend = false, both = null;
    var stdin = ctx.stdin;
    for (var i = 0; i < redirs.length; i++) {
      var r = redirs[i];
      if (r.op === '<<') { stdin = await NS.expand.expandHeredoc(r.body, r.quoted, ctx); continue; }
      if (r.op === '<<<') { stdin = (await NS.expand.expandValue(r.target, ctx)) + '\n'; continue; }
      if (r.op === '<') { var rd = NS.vfs.readFile(await NS.expand.expandValue(r.target, ctx), { cwd: NS.state.session.cwd }); stdin = rd.ok ? rd.content : ''; continue; }
      var tgt = await NS.expand.expandValue(r.target, ctx);
      if (r.op === '>') { outFile = tgt; outAppend = false; }
      else if (r.op === '>>') { outFile = tgt; outAppend = true; }
      else if (r.op === '2>') { errFile = tgt; errAppend = false; }
      else if (r.op === '2>>') { errFile = tgt; errAppend = true; }
      else if (r.op === '&>') { both = tgt; }
    }
    if (!redirs.length || (outFile === null && errFile === null && both === null && stdin === ctx.stdin)) {
      return { ctx: childCtx(ctx, { stdin: stdin }), finalize: function () {} };
    }
    var outBuf = [], errBuf = [];
    var realIo = ctx.io;
    var io2 = {
      write: function (s) { if (both !== null || outFile !== null) outBuf.push(s); else realIo.write(s); },
      writeErr: function (s) { if (both !== null) outBuf.push(s); else if (errFile !== null) { errBuf.push(s); } else realIo.writeErr(s); },
      readLine: realIo.readLine
    };
    function writeTarget(path, data, append) {
      if (path === '/dev/null' || path === '/dev/stdout' || path === '/dev/stderr') return;
      if (append) NS.vfs.appendFile(path, data, { cwd: NS.state.session.cwd });
      else NS.vfs.writeFile(path, data, { cwd: NS.state.session.cwd });
    }
    function finalize() {
      if (both !== null) writeTarget(both, outBuf.join(''), false);
      else if (outFile !== null) writeTarget(outFile, outBuf.join(''), outAppend);
      if (errFile !== null) writeTarget(errFile, errBuf.join(''), errAppend);
    }
    return { ctx: childCtx(ctx, { io: io2, stdin: stdin }), finalize: finalize };
  }

  // ── simple command ──────────────────────────────────────────────────
  async function execSimple(node, ctx) {
    // assignment-only command -> mutate env, persist
    if (node.words.length === 0) {
      if (node.assigns.length) {
        for (var a = 0; a < node.assigns.length; a++) await applyAssign(node.assigns[a], ctx, false);
        NS.state.emit();
      }
      return 0;
    }

    var red = await setupRedirs(node.redirs, ctx);
    var rctx = red.ctx;

    // prefix assignments are temporary for this command only
    var saved = [];
    for (var p = 0; p < node.assigns.length; p++) {
      var nm = node.assigns[p].slice(0, node.assigns[p].indexOf('='));
      saved.push({ name: nm, had: Object.prototype.hasOwnProperty.call(ctx.env, nm), val: ctx.env[nm] });
      await applyAssign(node.assigns[p], rctx, true);
    }

    var status;
    try {
      var argv = await NS.expand.expandWords(node.words, rctx);
      argv = applyAlias(argv);
      status = await runArgv(argv, rctx);
    } finally {
      for (var s = 0; s < saved.length; s++) {
        if (saved[s].had) ctx.env[saved[s].name] = saved[s].val; else delete ctx.env[saved[s].name];
      }
      red.finalize();
    }
    ctx.status = status;
    return status;
  }

  async function applyAssign(raw, ctx, temp) {
    var eq = raw.indexOf('=');
    var name = raw.slice(0, eq);
    var val = await NS.expand.expandValue(raw.slice(eq + 1), ctx);
    ctx.env[name] = val;
  }

  function applyAlias(argv) {
    if (!argv.length) return argv;
    var al = NS.state.session.aliases[argv[0]];
    if (!al) return argv;
    return String(al).split(/\s+/).filter(Boolean).concat(argv.slice(1));
  }

  // resolve argv[0] and run: function -> builtin -> script -> coreutil -> 127
  async function runArgv(argv, ctx) {
    if (!argv.length) return 0;
    var name = argv[0];

    // $SHELL execution == game-over reset
    if (name === ctx.env.SHELL) { if (NS.game) NS.game.reset(); throw { __ctl: 'reset' }; }

    if (ctx.funcs[name]) return callFunction(ctx.funcs[name], ctx, argv.slice(1), name);

    if (NS.builtins.table[name]) return await NS.builtins.table[name](ctx, argv.slice(1), argv);

    // explicit path -> a dungeon script / file
    if (name.indexOf('/') >= 0) {
      var r = NS.vfs.resolve(name, { cwd: NS.state.session.cwd });
      if (!r.ok) { ctx.io.writeErr('bash: ' + name + ': No such file or directory\n'); return 127; }
      if (NS.vfs.isDir(r.node)) { ctx.io.writeErr('bash: ' + name + ': Is a directory\n'); return 126; }
      if (!NS.vfs.isExec(r.node) || !NS.vfs.canAccess(r.node, 'x')) { ctx.io.writeErr('bash: ' + name + ': Permission denied\n'); return 126; }   // R24
      return runScript(r.node.content || '', ctx, name, argv.slice(1));
    }

    if (NS.coreutils.table[name]) return await NS.coreutils.table[name](ctx, argv.slice(1), argv);

    ctx.io.writeErr('bash: ' + name + ': command not found\n');
    var sug = nearestCommand(name);   // R68: "did you mean ...?"
    if (sug) ctx.io.writeErr('Did you mean  \x1b[1;33m' + sug + '\x1b[0m ?\n');
    return 127;
  }

  // R68: suggest the closest real command on a typo. Levenshtein over the
  // builtin + coreutil names (hidden bq-* excluded) plus this session's
  // aliases/functions; only offered when something is genuinely close.
  function editDistance(a, b) {
    var m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur[0] = i;
      for (j = 1; j <= n; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      for (j = 0; j <= n; j++) prev[j] = cur[j];
    }
    return prev[n];
  }
  function nearestCommand(name) {
    var names = [];
    var addAll = function (o) { if (o) for (var k in o) if (k.indexOf('bq-') !== 0) names.push(k); };
    addAll(NS.builtins && NS.builtins.table);
    addAll(NS.coreutils && NS.coreutils.table);
    addAll(NS.state.session.aliases);
    addAll(NS.state.session.funcs);
    var best = null, bestD = Infinity;
    for (var i = 0; i < names.length; i++) {
      var d = editDistance(name, names[i]);
      if (d < bestD || (d === bestD && best && names[i] < best)) { bestD = d; best = names[i]; }
    }
    var lim = name.length <= 4 ? 1 : 2;   // shorter words tolerate fewer edits
    return (best && bestD > 0 && bestD <= lim) ? best : null;
  }

  async function callFunction(body, ctx, args, name) {
    var child = childCtx(ctx, { argv: [ctx.argv[0]].concat(args) });
    try { await exec(body, child); }
    catch (e) { if (e && e.__ctl === 'return') { ctx.status = e.code || 0; return ctx.status; } throw e; }
    ctx.status = child.status || 0;
    return ctx.status;
  }

  async function runScript(content, ctx, invocation, args) {
    // R42/R43: a script is authored/generated content -> never gated, even when
    // launched from an interactive line. Only typed input is gated.
    var child = childCtx(ctx, { argv: [invocation].concat(args), funcs: Object.assign({}, ctx.funcs), interactive: false });
    try {
      var ast = NS.parser.parse(NS.lexer.tokenize(content));
      await exec(ast, child);
    } catch (e) {
      if (e && (e.__ctl === 'exit' || e.__ctl === 'return')) { ctx.status = e.code || 0; return ctx.status; }
      throw e;   // 'reset' and real errors propagate
    }
    ctx.status = child.status || 0;
    return ctx.status;
  }

  // ── compound commands ────────────────────────────────────────────────
  async function execIf(node, ctx) {
    if ((await exec(node.cond, ctx)) === 0) return exec(node.then, ctx);
    for (var i = 0; i < node.elifs.length; i++) {
      if ((await exec(node.elifs[i].cond, ctx)) === 0) return exec(node.elifs[i].body, ctx);
    }
    if (node.else) return exec(node.else, ctx);
    return 0;
  }

  async function execWhile(node, ctx) {
    var status = 0, guard = 0;
    while (guard++ < 100000) {
      var c = await exec(node.cond, ctx);
      var ok = node.negate ? (c !== 0) : (c === 0);
      if (!ok) break;
      try { status = await exec(node.body, ctx); }
      catch (e) { if (e && e.__ctl === 'break') break; if (e && e.__ctl === 'continue') continue; throw e; }
    }
    return status;
  }

  async function execFor(node, ctx) {
    var status = 0;
    var words = await NS.expand.expandWords(node.words, ctx);
    for (var i = 0; i < words.length; i++) {
      ctx.env[node['var']] = words[i];
      try { status = await exec(node.body, ctx); }
      catch (e) { if (e && e.__ctl === 'break') break; if (e && e.__ctl === 'continue') continue; throw e; }
    }
    return status;
  }

  async function execCase(node, ctx) {
    var subj = await NS.expand.expandValue(node.word, ctx);
    for (var i = 0; i < node.clauses.length; i++) {
      var cl = node.clauses[i];
      for (var p = 0; p < cl.patterns.length; p++) {
        var pat = await NS.expand.expandValue(cl.patterns[p], ctx);
        if (caseMatch(subj, pat)) return exec(cl.body, ctx);
      }
    }
    return 0;
  }
  function caseMatch(s, pat) {
    if (pat === '*') return true;
    var re = '^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
    return new RegExp(re).test(s);
  }

  async function execCond(node, ctx) {
    var words = [];
    for (var i = 0; i < node.words.length; i++) words.push(await NS.expand.expandValue(node.words[i], ctx));
    return NS.builtins.evalCond(words, ctx);
  }

  // ── public entry points ───────────────────────────────────────────────
  function makeTopCtx(io) {
    return { env: NS.state.session.env, funcs: NS.state.session.funcs || (NS.state.session.funcs = {}),
             argv: ['bashquest'], status: 0, io: io, stdin: '', interactive: true };
  }

  // ── R43: metamagic gate (Spell-Mastery mode) ──────────────────────────
  // Only INTERACTIVE input (a typed line, via runLine) is gated; authored and
  // generated scripts (runScript) and the booted non-mastery dungeon are never
  // touched. Walks the parsed AST for shell OPERATORS (pipe, &&/||, redirs,
  // command substitution, globbing) and refuses the whole line if the matching
  // FEAT is unowned. Feats are bought at shops (bq-feat).
  var FEAT_HELP = {
    pipe:     ['the Pipe  |', 'It chains one command into the next:  ls | wc -l .'],
    chain:    ['Conditional Chaining  && / ||', 'It runs the next command only on success ( && ) or failure ( || ).'],
    redirect: ['Redirection  > >> <', 'It steers output into a file ( echo hi > f ) or reads input from one.'],
    cmdsub:   ['Command Substitution  $( )', 'It feeds one command\'s output into another:  echo $(pwd) .'],
    glob:     ['Globbing  * ?', 'It matches many names at once:  ls *.txt .']
  };
  // Scan a raw WORD (quotes intact) for command-substitution / glob, respecting
  // quoting. A conservative heuristic: single quotes are literal; $(( )) is
  // arithmetic (free), not command substitution.
  function scanSpecials(raw) {
    var sq = false, dq = false, cmdsub = false, glob = false;
    for (var i = 0; i < raw.length; i++) {
      var c = raw[i];
      if (c === '\\') { i++; continue; }
      if (sq) { if (c === "'") sq = false; continue; }
      if (c === "'") { if (!dq) sq = true; continue; }
      if (c === '"') { dq = !dq; continue; }
      if (c === '`') { cmdsub = true; continue; }
      if (c === '$' && raw[i + 1] === '(') { if (raw[i + 2] !== '(') cmdsub = true; i++; continue; }
      if (!dq && (c === '*' || c === '?') && raw[i - 1] !== '$') glob = true;
    }
    return { cmdsub: cmdsub, glob: glob };
  }
  function gateInteractive(ast, ctx) {
    if (!NS.state.session.gated) return null;     // Spell-Mastery off -> nothing gated
    var need = {};
    function scanWord(raw) { var s = scanSpecials(String(raw)); if (s.cmdsub) need.cmdsub = 1; if (s.glob) need.glob = 1; }
    function walk(n) {
      if (!n) return;
      switch (n.type) {
        case 'list': n.items.forEach(function (it) { walk(it.node); }); break;
        case 'andor':
          if (n.parts.some(function (p) { return p.op === '&&' || p.op === '||'; })) need.chain = 1;
          n.parts.forEach(function (p) { walk(p.pipeline); }); break;
        case 'pipeline':
          if (n.cmds.length > 1) need.pipe = 1;
          n.cmds.forEach(walk); break;
        case 'simple':
          if (n.redirs && n.redirs.length) need.redirect = 1;
          (n.words || []).forEach(scanWord); (n.assigns || []).forEach(scanWord);
          (n.redirs || []).forEach(function (r) { if (r.target) scanWord(r.target); if (r.body) scanWord(r.body); });
          break;
        case 'if': walk(n.cond); walk(n.then); (n.elifs || []).forEach(function (e) { walk(e.cond); walk(e.body); }); walk(n.else); break;
        case 'while': walk(n.cond); walk(n.body); break;
        case 'for': (n.words || []).forEach(scanWord); walk(n.body); break;
        case 'case': scanWord(n.word); (n.clauses || []).forEach(function (c) { walk(c.body); }); break;
        case 'group': case 'subshell': walk(n.body); break;
        case 'cond': (n.words || []).forEach(scanWord); break;
        case 'func': walk(n.body); break;
      }
    }
    walk(ast);
    var feats = NS.state.session.feats || {};
    var order = ['pipe', 'chain', 'redirect', 'cmdsub', 'glob'];
    for (var i = 0; i < order.length; i++) {
      var k = order[i];
      if (need[k] && !feats[k]) {
        var h = FEAT_HELP[k];
        ctx.io.writeErr('\x1b[1;33mYou have not learned the metamagic feat ' + h[0] + '.\x1b[0m\n' +
          h[1] + '\nBuy it at the shop ( ./shop ) before you can weave it.\n');
        return k;
      }
    }
    return null;
  }

  async function runLine(src, io) {
    var ctx = makeTopCtx(io);
    try {
      var ast = NS.parser.parse(NS.lexer.tokenize(src));
      if (gateInteractive(ast, ctx)) { ctx.status = 2; return 2; }   // R43: blocked, do not run
      await exec(ast, ctx);
    } catch (e) {
      if (e && (e.__ctl === 'exit' || e.__ctl === 'reset' || e.__ctl === 'return')) { /* handled */ }
      else { io.writeErr('bashquest: ' + ((e && e.message) || 'error in that incantation') + '\n'); if (window.console) console.error(e); }
    }
    return ctx.status;
  }

  async function runCaptured(src, ctx) {
    var cap = captureIO(ctx.io);
    var child = childCtx(ctx, { io: cap, stdin: '' });
    try {
      var ast = NS.parser.parse(NS.lexer.tokenize(src));
      await exec(ast, child);
    } catch (e) {
      if (e && e.__ctl === 'reset') throw e;
      if (e && (e.__ctl === 'exit' || e.__ctl === 'return')) { /* stop */ }
      else if (window.console) console.error(e);
    }
    ctx.status = child.status || 0;
    return cap.getOut();
  }

  NS.interpreter = {
    runLine: runLine,
    runCaptured: runCaptured,
    runScriptContent: runScript,
    captureIO: captureIO,
    exec: exec,
    listJobs: listJobs, waitJobs: waitJobs   // D1: background jobs (`jobs`/`wait` builtins)
  };
})(window.bashquest = window.bashquest || {});
