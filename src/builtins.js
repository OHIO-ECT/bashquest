/*
 * Bashquest shell builtins - commands that run inside the shell and can
 * touch session state directly (cd changes $PWD, export sets env, read
 * suspends for input, let does arithmetic). Also hosts evalCond(), shared
 * by the `[` / `test` builtin and the `[[ ... ]]` conditional.
 *
 * Every builtin is async (ctx, args, argv0) -> exit status.
 */
(function (NS) {
  'use strict';
  var U = NS.util;
  function cwd() { return NS.state.session.cwd; }
  function copts() { return { cwd: cwd() }; }

  function cEscapes(s) {
    return String(s).replace(/\\(n|t|r|b|a|e|f|v|0|\\)/g, function (m, c) {
      switch (c) { case 'n': return '\n'; case 't': return '\t'; case 'r': return '\r'; case 'b': return '\b'; case 'a': return '\x07'; case 'e': return '\x1b'; case 'f': return '\f'; case 'v': return '\v'; case '0': return '\0'; case '\\': return '\\'; }
      return m;
    });
  }

  // ── navigation / env ─────────────────────────────────────────────────
  function cd(ctx, args) {
    var t = args[0] || ctx.env.HOME || NS.state.ENTRANCE;
    if (t === '-') t = ctx.env.OLDPWD || ctx.env.PWD;
    var r = NS.vfs.resolve(t, { cwd: cwd(), followFinal: true });
    if (!r.ok) { ctx.io.writeErr('bash: cd: ' + t + ': No such file or directory\n'); return 1; }
    if (!NS.vfs.isDir(r.node)) { ctx.io.writeErr('bash: cd: ' + t + ': Not a directory\n'); return 1; }
    if (!NS.vfs.canAccess(r.node, 'x')) { ctx.io.writeErr('bash: cd: ' + t + ': Permission denied\n'); return 1; }   // R24
    ctx.env.OLDPWD = cwd();
    NS.state.setCwd(NS.vfs.pathOf(r.parts));     // physical cd, so the map follows doors
    if (NS.game && NS.game.visit) NS.game.visit(NS.state.session.cwd);
    return 0;
  }
  function pwd(ctx) { ctx.io.write(cwd() + '\n'); return 0; }

  function exportB(ctx, args) {
    if (!args.length) return 0;
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a === '-p' || a.charAt(0) === '-') continue;
      var eq = a.indexOf('=');
      if (eq >= 0) ctx.env[a.slice(0, eq)] = a.slice(eq + 1);
    }
    NS.state.emit();
    return 0;
  }
  function unsetB(ctx, args) {
    for (var i = 0; i < args.length; i++) if (args[i].charAt(0) !== '-') delete ctx.env[args[i]];
    NS.state.emit();
    return 0;
  }
  function setB() { return 0; }              // options ignored
  function declareB(ctx, args) {             // treat NAME=val args like assignments
    for (var i = 0; i < args.length; i++) { var a = args[i]; if (a.charAt(0) === '-') continue; var eq = a.indexOf('='); if (eq >= 0) ctx.env[a.slice(0, eq)] = a.slice(eq + 1); }
    NS.state.emit(); return 0;
  }

  function aliasB(ctx, args) {
    var al = NS.state.session.aliases;
    if (!args.length) { for (var k in al) ctx.io.write("alias " + k + "='" + al[k] + "'\n"); return 0; }
    for (var i = 0; i < args.length; i++) {
      var eq = args[i].indexOf('=');
      if (eq >= 0) al[args[i].slice(0, eq)] = args[i].slice(eq + 1);
      else if (al[args[i]]) ctx.io.write("alias " + args[i] + "='" + al[args[i]] + "'\n");
    }
    return 0;
  }
  function unaliasB(ctx, args) { for (var i = 0; i < args.length; i++) delete NS.state.session.aliases[args[i]]; return 0; }

  // ── output ───────────────────────────────────────────────────────────
  function echo(ctx, args) {
    var n = false, e = false, i = 0;
    while (i < args.length && /^-(n|e|E|ne|en|nE)$/.test(args[i])) { if (args[i].indexOf('n') >= 0) n = true; if (args[i].indexOf('e') >= 0) e = true; i++; }
    var s = args.slice(i).join(' ');
    if (e) s = cEscapes(s);
    ctx.io.write(s + (n ? '' : '\n'));
    return 0;
  }
  function printf(ctx, args) {
    var fmt = cEscapes(args[0] || ''), rest = args.slice(1), ai = 0;
    var out = fmt.replace(/%[-+ 0-9.]*[sdiouxXc%]/g, function (m) {
      if (m === '%%') return '%';
      var a = rest[ai++];
      if (/[diouxX]$/.test(m)) { var num = parseInt(a, 10); return String(isNaN(num) ? 0 : num); }
      return a == null ? '' : String(a);
    });
    ctx.io.write(out);
    return 0;
  }

  // ── read (suspends for player input) ─────────────────────────────────
  async function readB(ctx, args) {
    var prompt = '', names = [], i = 0, raw = false;
    while (i < args.length) {
      if (args[i] === '-p') { prompt = args[i + 1] || ''; i += 2; continue; }
      if (args[i] === '-r' || args[i] === '-s') { raw = true; i++; continue; }
      if (args[i] === '-n' || args[i] === '-t' || args[i] === '-d') { i += 2; continue; }
      names.push(args[i]); i++;
    }
    var line;
    if (ctx.stdin != null && ctx.stdin !== '') { line = String(ctx.stdin).split('\n')[0]; }
    else { line = await ctx.io.readLine(prompt); }
    if (line == null) return 1;
    if (!names.length) names = ['REPLY'];
    var toks = line.replace(/^[ \t]+/, '').split(/[ \t]+/);
    for (var k = 0; k < names.length; k++) {
      ctx.env[names[k]] = (k === names.length - 1) ? toks.slice(k).join(' ') : (toks[k] || '');
    }
    NS.state.emit();
    return 0;
  }

  // ── arithmetic / control ─────────────────────────────────────────────
  function letB(ctx, args) {
    var r = 0;
    for (var i = 0; i < args.length; i++) r = NS.expand.evalArith(args[i], ctx);
    NS.state.emit();
    return r !== 0 ? 0 : 1;
  }
  function exitB(ctx, args) { throw { __ctl: 'exit', code: args.length ? (parseInt(args[0], 10) || 0) : (ctx.status || 0) }; }
  function returnB(ctx, args) { throw { __ctl: 'return', code: args.length ? (parseInt(args[0], 10) || 0) : (ctx.status || 0) }; }
  function breakB() { throw { __ctl: 'break' }; }
  function continueB() { throw { __ctl: 'continue' }; }
  function trueB() { return 0; }
  function falseB() { return 1; }
  function colonB() { return 0; }
  function shiftB(ctx, args) { var n = args.length ? (parseInt(args[0], 10) || 1) : 1; ctx.argv.splice(1, n); return 0; }

  async function sourceB(ctx, args) {
    var f = args[0]; if (!f) return 0;
    var rd = NS.vfs.readFile(f, copts());
    if (!rd.ok) { ctx.io.writeErr('bash: ' + f + ': No such file or directory\n'); return 1; }
    var ast = NS.parser.parse(NS.lexer.tokenize(rd.content));
    await NS.interpreter.exec(ast, ctx);
    return ctx.status || 0;
  }

  // ── directory stack ──────────────────────────────────────────────────
  function dirsB(ctx) { ctx.io.write([U.tildeDisplay(cwd())].concat(NS.state.session.dirs.map(U.tildeDisplay)).join(' ') + '\n'); return 0; }
  function pushdB(ctx, args) {
    if (!args.length) return 1;
    NS.state.session.dirs.unshift(cwd());
    var rc = cd(ctx, [args[0]]);
    if (rc !== 0) NS.state.session.dirs.shift();
    return rc;
  }
  function popdB(ctx) {
    var st = NS.state.session.dirs;
    if (!st.length) { ctx.io.writeErr('bash: popd: directory stack empty\n'); return 1; }
    return cd(ctx, [st.shift()]);
  }

  function typeB(ctx, args) {
    for (var i = 0; i < args.length; i++) {
      var nm = args[i];
      if (NS.state.session.funcs[nm]) ctx.io.write(nm + ' is a function\n');
      else if (NS.builtins.table[nm]) ctx.io.write(nm + ' is a shell builtin\n');
      else if (NS.coreutils.table[nm]) ctx.io.write(nm + ' is ' + nm + '\n');
      else ctx.io.write('bash: type: ' + nm + ': not found\n');
    }
    return 0;
  }
  function whoami(ctx) { ctx.io.write((NS.state.session.user || 'adventurer') + '\n'); return 0; }   // R29: EFFECTIVE user
  // R24/R46: become another user, OR run one command AS them then revert.
  //   su <user>                  -> persistently become <user> (a subshell)
  //   su <user> -c "<command>"   -> run <command> as <user>, then revert
  //   su <user> <executable> ... -> same, the shorthand form
  // Returning to your own self ('adventurer') is free; anyone else needs the
  // password (won from their guardian). With the run-as forms you never BECOME
  // the user, so a guarded file's rights stay as they are - you just run it.
  async function suB(ctx, args) {
    var i = 0;
    var target = (args[i] && args[i].charAt(0) !== '-') ? args[i++] : 'root';
    var runCmd = null;
    if (args[i] === '-c') runCmd = (args[i + 1] != null) ? args[i + 1] : '';
    else if (i < args.length) runCmd = args.slice(i).join(' ');     // su user exe args...

    var prev = NS.state.session.user;
    // authenticate (no password to become yourself, or who you already are)
    if (target !== 'adventurer' && target !== prev) {
      ctx.io.write('Password: ');
      var pw = await ctx.io.readLine();
      var users = NS.state.session.users || {};
      if (!(Object.prototype.hasOwnProperty.call(users, target) && users[target] === String(pw))) {
        ctx.io.writeErr('su: Authentication failure\n');
        return 1;
      }
    }

    if (runCmd) {                                  // R46: run one command AS target, then revert
      setUser(ctx, target);
      try { return await NS.interpreter.runScriptContent(runCmd, ctx, 'su', []); }
      finally { setUser(ctx, prev); }
    }
    // persistent become
    if (target !== prev) NS.state.session.userStack.push(prev);
    setUser(ctx, target);
    return 0;
  }
  function setUser(ctx, u) { NS.state.session.user = u; ctx.env.USER = u; NS.state.emit(); }
  // Hidden hook (bq-*, excluded from help/completion): a defeated guardian
  // runs this to surrender the credentials that open what it guarded.
  function revealB(ctx, args) {
    var u = args[0], users = NS.state.session.users || {};
    if (!u || !Object.prototype.hasOwnProperty.call(users, u)) return 1;
    ctx.io.write('\nYou tear from the guardian its name and word of power:\n' +
      '    username:  ' + u + '\n' +
      '    password:  ' + users[u] + '\n' +
      'Open the strongbox by running it AS them:  su ' + u + ' ./strongbox\n' +
      '(then enter the password). You run it as them; you do not become them.\n');
    return 0;
  }
  // R23: print the command history, right-aligned numbers like bash. The
  // faculty grading download (Menu > Download History) reads the same list.
  function historyB(ctx, args) {
    var h = (NS.terminal && NS.terminal.getHistory) ? NS.terminal.getHistory() : [];
    if (args && (args[0] === '-c')) return 0;     // tolerated, but history is read-only here
    for (var i = 0; i < h.length; i++) {
      var n = String(i + 1);
      ctx.io.write(new Array(Math.max(0, 5 - n.length) + 1).join(' ') + n + '  ' + h[i] + '\n');
    }
    return 0;
  }
  function clearB() { if (NS.terminal && NS.terminal.clear) NS.terminal.clear(); return 0; }
  function helpB(ctx) {
    var known = Object.keys(NS.state.session.spells || {}).sort();
    ctx.io.write('Spells you know: ' + (known.length ? known.join('  ') : '(none yet)') + '\n' +
                 'Your spellbook:     spells          every spell in the game:  grimoire\n' +
                 'What a spell does:  man <command>   (e.g.  man ls )\n' +
                 'Game lore:          status   quest   ./<item>\n' +
                 'Tip: Tab completes names; Up/Down recall past commands.\n');
    return 0;
  }
  // R30: the spellbook. The full set of "spells" is every teachable command
  // (builtins + coreutils, minus shell plumbing and hidden bq-* hooks).
  var SPELL_BLOCK = { ':': 1, '.': 1, '[': 1, 'true': 1, 'false': 1, 'set': 1, 'declare': 1, 'local': 1, 'return': 1, 'break': 1, 'continue': 1, 'shift': 1, 'source': 1, 'exit': 1 };
  function allSpells() {
    var names = {};
    function addAll(o) { for (var k in o) { if (k.indexOf('bq-') === 0 || SPELL_BLOCK[k]) continue; names[k] = true; } }
    if (NS.coreutils) addAll(NS.coreutils.table);
    if (NS.builtins) addAll(NS.builtins.table);
    return Object.keys(names).sort();
  }
  function spellsB(ctx) {
    var known = Object.keys(NS.state.session.spells || {}).sort();
    ctx.io.write('\x1b[1m-- Your Spellbook --\x1b[0m\n');
    ctx.io.write(known.length ? '  ' + known.join('   ') + '\n' : '  (you know no spells yet)\n');
    ctx.io.write('You know ' + known.length + ' of ' + allSpells().length + ' spells. ( grimoire  lists them all.)\n');
    return 0;
  }
  function grimoireB(ctx) {
    var all = allSpells(), known = NS.state.session.spells || {}, n = 0;
    ctx.io.write('\x1b[1m-- The Grimoire: every spell in these catacombs --\x1b[0m\n');
    all.forEach(function (s) {
      var has = !!known[s]; if (has) n++;
      ctx.io.write('  ' + (has ? '\x1b[32m*\x1b[0m ' : '  ') + s + (has ? '' : '\x1b[2m   (unlearned)\x1b[0m') + '\n');
    });
    ctx.io.write('You have learned ' + n + ' of ' + all.length + '.\n');
    return 0;
  }
  // hidden hook: content (a tome, a spellstone, a teacher) teaches a spell
  function learnB(ctx, args) {
    var name = args[0]; if (!name) return 1;
    var sp = NS.state.session.spells || (NS.state.session.spells = {});
    if (sp[name]) return 0;
    sp[name] = true; NS.state.emit();
    ctx.io.write('You commit the  ' + name + '  spell to memory. ( spells  to see your book.)\n');
    return 0;
  }
  // R39 hidden hook: award XP and apply level-ups. Every 1000 XP = a level
  // (max 99); each level grants +10 max HP (and heals that much) and +1 to-hit
  // ($ATK). A single big award can cross several levels at once.
  function xpB(ctx, args) {
    var award = parseInt(args[0], 10) || 0;
    if (award <= 0) return 0;
    var env = ctx.env;
    var xp = (parseInt(env.XP, 10) || 0) + award;
    var lvl = parseInt(env.LVL, 10) || 1;
    var newLvl = Math.min(99, Math.floor(xp / 1000) + 1);
    env.XP = String(xp);
    ctx.io.write('\x1b[2mYou gain ' + award + ' XP.  (' + xp + ' total)\x1b[0m\n');
    if (newLvl > lvl) {
      var g = newLvl - lvl;
      env.MAXHP = String((parseInt(env.MAXHP, 10) || 10) + 10 * g);
      env.HP = String((parseInt(env.HP, 10) || 0) + 10 * g);
      env.ATK = String((parseInt(env.ATK, 10) || 0) + g);
      env.LVL = String(newLvl);
      ctx.io.write('\x1b[1;33m** You reach level ' + newLvl + '!  Max HP up to ' + env.MAXHP +
        ', attack now +' + env.ATK + '. **\x1b[0m\n');
    }
    NS.state.emit();
    return 0;
  }
  // R37/R38 hidden hook: equip a weapon or armor/shield. The pickup script
  // passes the item's literal stats; we set the equipped-slot env the combat
  // loop (BON, damage dice) and the HUD read, recomputing $AC for defense.
  function recomputeAC(env) { env.AC = String(10 + (parseInt(env.AARM, 10) || 0) + (parseInt(env.ASHD, 10) || 0)); }
  function equipB(ctx, args) {
    var slot = args[0], name = args[1], env = ctx.env;
    if (slot === 'weapon') {
      env.WEAPON = name;
      env.WDICE = String(parseInt(args[2], 10) || 1);
      env.WSIDES = String(parseInt(args[3], 10) || 3);
      env.WBONUS = String(parseInt(args[4], 10) || 0);
      env.WHIT = String(parseInt(args[5], 10) || 0);
      var b = parseInt(env.WBONUS, 10) || 0, h = parseInt(env.WHIT, 10) || 0;
      ctx.io.write('You equip the ' + name + '  (' + env.WDICE + 'd' + env.WSIDES +
        (b ? '+' + b : '') + ' damage' + (h ? ', +' + h + ' to hit' : '') + ').\n');
    } else if (slot === 'armor') {
      env.ARMOR = name; env.AARM = String(parseInt(args[2], 10) || 0); recomputeAC(env);
      ctx.io.write('You buckle on the ' + name + '.  AC is now ' + env.AC + '.\n');
    } else if (slot === 'shield') {
      env.SHIELD = name; env.ASHD = String(parseInt(args[2], 10) || 0); recomputeAC(env);
      ctx.io.write('You take up the ' + name + '.  AC is now ' + env.AC + '.\n');
    } else { return 1; }
    NS.state.emit();
    return 0;
  }

  // ── conditionals: [  test  [[ ]] ────────────────────────────────────
  var BINOPS = { '=': 1, '==': 1, '!=': 1, '<': 1, '>': 1, '-eq': 1, '-ne': 1, '-lt': 1, '-le': 1, '-gt': 1, '-ge': 1, '=~': 1 };
  function isBinop(x) { return BINOPS[x] === 1; }

  function evalCond(words, ctx) {
    var pos = 0;
    function peek() { return words[pos]; }
    function eat() { return words[pos++]; }
    function bool(b) { return b ? 0 : 1; }

    function parseOr() { var l = parseAnd(); while (peek() === '||' || peek() === '-o') { eat(); var r = parseAnd(); l = (l === 0 || r === 0) ? 0 : 1; } return l; }
    function parseAnd() { var l = parseNot(); while (peek() === '&&' || peek() === '-a') { eat(); var r = parseNot(); l = (l === 0 && r === 0) ? 0 : 1; } return l; }
    function parseNot() { if (peek() === '!') { eat(); return parseNot() === 0 ? 1 : 0; } return parsePrim(); }
    function parsePrim() {
      if (peek() === '(') { eat(); var v = parseOr(); if (peek() === ')') eat(); return v; }
      var a = eat();
      if (a === undefined) return 1;
      if (/^-[A-Za-z]$/.test(a) && peek() !== undefined && !isBinop(peek()) && peek() !== '&&' && peek() !== '||' && peek() !== '-a' && peek() !== '-o' && peek() !== ')') {
        return unary(a, eat());
      }
      if (isBinop(peek())) { var op = eat(); var b = eat(); return binary(a, op, b); }
      return bool(a !== '' && a != null);
    }
    function unary(op, x) {
      if (x == null) x = '';
      switch (op) {
        case '-z': return bool(x === '');
        case '-n': return bool(x !== '');
        case '-e': return bool(NS.vfs.exists(x, copts()));
        case '-f': return bool(NS.vfs.isFilePath(x, copts()));
        case '-d': return bool(NS.vfs.isDirPath(x, copts()));
        case '-L': case '-h': return bool(NS.vfs.isLinkPath(x, copts()));
        case '-x': { var r = NS.vfs.resolve(x, copts()); return bool(r.ok && NS.vfs.isExec(r.node)); }
        case '-r': case '-w': return bool(NS.vfs.exists(x, copts()));
        case '-s': { var rr = NS.vfs.readFile(x, copts()); return bool(rr.ok && rr.content.length > 0); }
        default: return bool(x !== '');
      }
    }
    function binary(a, op, b) {
      a = a == null ? '' : a; b = b == null ? '' : b;
      switch (op) {
        case '=': case '==': return bool(caseGlob(a, b));
        case '!=': return bool(!caseGlob(a, b));
        case '<': return bool(a < b);
        case '>': return bool(a > b);
        case '=~': try { return bool(new RegExp(b).test(a)); } catch (e) { return 1; }
        case '-eq': return bool((parseInt(a, 10) || 0) === (parseInt(b, 10) || 0));
        case '-ne': return bool((parseInt(a, 10) || 0) !== (parseInt(b, 10) || 0));
        case '-lt': return bool((parseInt(a, 10) || 0) < (parseInt(b, 10) || 0));
        case '-le': return bool((parseInt(a, 10) || 0) <= (parseInt(b, 10) || 0));
        case '-gt': return bool((parseInt(a, 10) || 0) > (parseInt(b, 10) || 0));
        case '-ge': return bool((parseInt(a, 10) || 0) >= (parseInt(b, 10) || 0));
      }
      return 1;
    }
    function caseGlob(a, pat) {
      if (!/[*?]/.test(pat)) return a === pat;
      var re = '^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
      return new RegExp(re).test(a);
    }
    return parseOr();
  }
  function testB(ctx, args) {
    var a = args.slice();
    if (a.length && a[a.length - 1] === ']') a.pop();   // the `[` form
    return evalCond(a, ctx);
  }

  // status / quest live in game.js but are exposed as builtins
  function statusB(ctx) { return NS.game ? NS.game.printStatus(ctx) : 0; }
  function questB(ctx) { return NS.game ? NS.game.printQuest(ctx) : 0; }
  // hidden hook the generated stairs script runs on escape: fireworks popup.
  // Guarded on actually carrying the amulet so typing it bare does nothing.
  function victoryB(ctx) {
    if (!/amulet/.test(ctx.env.I || '')) return 1;
    if (NS.menu && NS.menu.showWin) NS.menu.showWin();
    return 0;
  }

  var table = {
    cd: cd, pwd: pwd, export: exportB, unset: unsetB, set: setB, declare: declareB, local: declareB,
    alias: aliasB, unalias: unaliasB,
    echo: echo, printf: printf, read: readB,
    let: letB, exit: exitB, 'return': returnB, 'break': breakB, 'continue': continueB,
    'true': trueB, 'false': falseB, ':': colonB, shift: shiftB, source: sourceB, '.': sourceB,
    pushd: pushdB, popd: popdB, dirs: dirsB, type: typeB, whoami: whoami, su: suB,
    clear: clearB, help: helpB, test: testB, '[': testB, history: historyB,
    status: statusB, quest: questB, spells: spellsB, grimoire: grimoireB,
    'bq-victory': victoryB, 'bq-reveal': revealB, 'bq-learn': learnB,
    'bq-xp': xpB, 'bq-equip': equipB
  };

  NS.builtins = { table: table, evalCond: evalCond, cEscapes: cEscapes };
})(window.bashquest = window.bashquest || {});
