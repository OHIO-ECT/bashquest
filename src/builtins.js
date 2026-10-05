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
  function hi(s) { return '\x1b[1;33m' + s + '\x1b[0m'; }   // R48: highlight a typeable command

  function cEscapes(s) {
    return String(s).replace(/\\(n|t|r|b|a|e|f|v|0|\\)/g, function (m, c) {
      switch (c) { case 'n': return '\n'; case 't': return '\t'; case 'r': return '\r'; case 'b': return '\b'; case 'a': return '\x07'; case 'e': return '\x1b'; case 'f': return '\f'; case 'v': return '\v'; case '0': return '\0'; case '\\': return '\\'; }
      return m;
    });
  }

  // ── navigation / env ─────────────────────────────────────────────────
  function cd(ctx, args) {
    // Bare `cd` (no target) does NOTHING here - it never warps you home. You
    // move with an explicit room name or  cd ..  (user decision).
    if (!args[0]) return 0;
    var t = args[0];
    if (t === '-') t = ctx.env.OLDPWD || ctx.env.PWD;
    var r = NS.vfs.resolve(t, { cwd: cwd(), followFinal: true });
    if (!r.ok) { ctx.io.writeErr('bash: cd: ' + t + ': No such file or directory\n'); return 1; }
    if (!NS.vfs.isDir(r.node)) { ctx.io.writeErr('bash: cd: ' + t + ': Not a directory\n'); return 1; }
    // R44: outside Totality Mode the world beyond the catacombs is sealed - you
    // may roam the dungeon ( /entrance and below ) but not climb above it to `/`.
    if (!NS.state.session.totality) {
      var real = NS.vfs.pathOf(r.parts), E = NS.state.ENTRANCE;
      if (real !== E && real.indexOf(E + '/') !== 0) {
        ctx.io.writeErr('bash: cd: ' + t + ': the world beyond the catacombs is sealed to you. (Win, then enter Totality Mode to break the seal.)\n');
        return 1;
      }
    }
    if (!NS.vfs.canAccess(r.node, 'x')) { ctx.io.writeErr('bash: cd: ' + t + ': Permission denied\n'); return 1; }   // R24
    ctx.env.OLDPWD = cwd();
    NS.state.setCwd(NS.vfs.pathOf(r.parts));     // physical cd, so the map follows doors
    if (NS.game && NS.game.visit) NS.game.visit(NS.state.session.cwd);
    // R55: warn an under-prepared player as they step deeper (typed cd only).
    if (ctx.interactive && NS.game && NS.game.onEnter) NS.game.onEnter(NS.state.session.cwd, ctx);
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
  // ── R82: SSH portals ─────────────────────────────────────────────────────
  // `ssh <user>@<realm>` travels to another themed realm (game.enterRealm pushes
  // the whole world onto the realm stack); `exit`/`logout` returns. First connect
  // shows a host-key fingerprint (yes/no, remembered); auth is the shared
  // wayfarers' pass (man ssh) OR a carried key via `ssh -i <key>`.
  var REALM_PW = 'wayfarer';
  function fakeFingerprint(host) {
    var s = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUV0123456789', out = '';
    var h = 0; for (var i = 0; i < host.length; i++) h = (h * 131 + host.charCodeAt(i)) >>> 0;
    for (var k = 0; k < 43; k++) { h = (h * 1103515245 + 12345) >>> 0; out += s.charAt(h % s.length); }
    return out;
  }
  function realmExit(ctx) {
    var host = NS.state.session.env.HOSTNAME;
    if (NS.game && NS.game.exitRealm && NS.game.exitRealm()) {
      ctx.io.write('\x1b[2mlogout\x1b[0m\n\x1b[1;32mConnection to ' + host + ' closed.\x1b[0m  You are back on ' + NS.state.session.env.HOSTNAME + '.\n');
      return true;
    }
    return false;
  }
  function logoutB(ctx) {
    if (NS.state.session.realmStack && NS.state.session.realmStack.length) { realmExit(ctx); return 0; }
    ctx.io.write('logout: not in an ssh session (you are already home).\n'); return 0;
  }
  async function sshB(ctx, args) {
    var keyItem = null, target = null;
    for (var i = 0; i < args.length; i++) { if (args[i] === '-i') keyItem = args[++i]; else if (args[i].charAt(0) !== '-') target = args[i] || target; }
    var realms = (NS.game && NS.game.realmList) ? NS.game.realmList() : [];
    if (!target) {
      ctx.io.write('usage: ssh [-i identity] user@host\n\nReachable realms (known_hosts):\n');
      realms.forEach(function (h) { ctx.io.write('  \x1b[1;36m' + h + '\x1b[0m\n'); });
      ctx.io.write('\nTry  \x1b[1;33mssh adventurer@' + (realms[0] || 'greenwood.realm') + '\x1b[0m   ( \x1b[1;33mman ssh\x1b[0m for the wayfarers\' pass ).\n');
      return 0;
    }
    if (!(NS.game && NS.game.isRandom && NS.game.isRandom()) || (NS.game.isTotality && NS.game.isTotality())) {
      ctx.io.writeErr('ssh: no network reaches here. (Travel by ssh from a generated dungeon.)\n'); return 1;
    }
    var at = target.indexOf('@'), user = at >= 0 ? target.slice(0, at) : (ctx.env.USER || 'adventurer'), host = at >= 0 ? target.slice(at + 1) : target;
    if (realms.indexOf(host) < 0) { ctx.io.writeErr('ssh: Could not resolve hostname ' + host + ': Name or service not known\n'); return 1; }
    var S = NS.state.session; if (!S.knownHosts) S.knownHosts = {};
    if (!S.knownHosts[host]) {
      ctx.io.write("The authenticity of host '" + host + "' can't be established.\n" +
        'ED25519 key fingerprint is SHA256:' + fakeFingerprint(host) + '.\n' +
        'Are you sure you want to continue connecting (yes/no)? ');
      var ans = String(await ctx.io.readLine()).trim().toLowerCase();
      if (ans !== 'yes' && ans !== 'y') { ctx.io.write('Host key verification failed.\n'); return 1; }
      S.knownHosts[host] = true;
      ctx.io.write("Warning: Permanently added '" + host + "' to the list of known hosts.\n");
    }
    if (keyItem) {
      if (!NS.state.hasItem(keyItem)) { ctx.io.writeErr('ssh: no such identity: ' + keyItem + ': No such file\n'); return 1; }
      ctx.io.write('\x1b[2mAuthenticated with the ' + keyItem + '.\x1b[0m\n');
    } else {
      var ok = false;
      for (var t = 0; t < 3 && !ok; t++) {
        ctx.io.write(user + '@' + host + "'s password: ");
        if (String(await ctx.io.readLine()) === REALM_PW) ok = true; else ctx.io.write('Permission denied, please try again.\n');
      }
      if (!ok) { ctx.io.writeErr('ssh: Permission denied (password).\n'); return 1; }
    }
    ctx.io.write('\x1b[1;32mWelcome to ' + host + '.\x1b[0m  Your pack travels with you. Type  \x1b[1;33mexit\x1b[0m  (or \x1b[1;33mlogout\x1b[0m) to return.\n');
    NS.game.enterRealm(host, user);
    return 0;
  }
  function exitB(ctx, args) {
    // R82: a TYPED top-level `exit` inside an ssh realm returns home, not a script exit.
    if (ctx.interactive && NS.state.session.realmStack && NS.state.session.realmStack.length) { if (realmExit(ctx)) return 0; }
    throw { __ctl: 'exit', code: args.length ? (parseInt(args[0], 10) || 0) : (ctx.status || 0) };
  }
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
  function groupsB(ctx) {                                  // R31: the player's group memberships
    var g = Object.keys(NS.state.session.groups || {});
    ctx.io.write((g.length ? g.join(' ') : 'adventurer') + '\n');
    return 0;
  }
  // R31 hidden hook: admit the adventurer to a group (won by beating a trial),
  // so a folder owned by that group with group-rwx becomes reachable.
  function joinB(ctx, args) {
    var g = args[0]; if (!g) return 1;
    var gs = NS.state.session.groups || (NS.state.session.groups = {});
    if (!gs[g]) { gs[g] = true; NS.state.emit(); }
    ctx.io.write('You are admitted to the  ' + g + '  guild. Their wards now part for you.\n');
    return 0;
  }
  // R31 hidden hook: a beaten trial unlocks ITS folder by one of several means.
  // The mutation is privileged (the game's own VFS edit), so perms never block it.
  function unlockB(ctx, args) {
    var method = args[0];
    function deedTrial() { if (NS.game && NS.game.recordDeed) NS.game.recordDeed('trial'); }   // R73
    if (method === 'chown') {
      var p = args[1]; if (!p) return 1;
      NS.vfs.chown(p, 'adventurer', copts()); NS.state.emit();
      deedTrial();
      ctx.io.write('\x1b[1;33mA seal fades:\x1b[0m  ' + p + '  passes into your hands ( ' + hi('cd ' + p) + ' ).\n');
      return 0;
    }
    if (method === 'join') { deedTrial(); return joinB(ctx, args.slice(1)); }
    if (method === 'grant') {
      var pp = args[1], g = args[2] || 'adventurer'; if (!pp) return 1;
      NS.vfs.chgrp(pp, g, copts());
      var gs = NS.state.session.groups || (NS.state.session.groups = {}); gs[g] = true;
      var rr = NS.vfs.resolve(pp, copts());
      if (rr.ok) NS.vfs.chmod(pp, NS.vfs.modeOf(rr.node) | 0x38, copts());   // | 0070: group rwx
      NS.state.emit();
      deedTrial();
      ctx.io.write('\x1b[1;33mA seal fades:\x1b[0m the  ' + pp + '  opens to your guild ( ' + hi('cd ' + pp) + ' ).\n');
      return 0;
    }
    return 1;
  }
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
    // R48: highlight the typeable command (and the creds you will type) in
    // bright yellow so the player can tell what to run from the prose.
    var HI = '\x1b[1;33m', H0 = '\x1b[0m';
    ctx.io.write('\nYou tear from the guardian its name and word of power:\n' +
      '    username:  ' + HI + u + H0 + '\n' +
      '    password:  ' + HI + users[u] + H0 + '\n' +
      'Open the strongbox by running it AS them:  ' + HI + 'su ' + u + ' ./strongbox' + H0 + '\n' +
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
  // R66: a tracked hint. Reads this room's `hint` breadcrumb if present, else a
  // generic nudge. Each use spends from a per-delve hint budget (shown in status
  // + the grading report); over budget it still helps, just flags that you have.
  function hintB(ctx) {
    var S = NS.state.session;
    var H = S.hints || (S.hints = { used: 0, budget: 5, seen: {} });
    H.used = (H.used || 0) + 1;
    NS.state.emit();
    var c = function (s) { return '\x1b[1;33m' + s + '\x1b[0m'; };   // typeable = bright yellow
    var r = NS.vfs.readFile('hint', { cwd: S.cwd });
    if (r && r.ok) ctx.io.write(r.content);
    else ctx.io.write('You still your breath and listen to the stone. Read the room with ' +
      c('cat scroll.txt') + ', watch the map for ways you have not walked, and look for a ' +
      c('hint') + ' scroll on the landings ( ' + c('cat hint') + ' ) - some name the true way down.\n');
    if (H.budget && H.used > H.budget)
      ctx.io.write('\x1b[2m(You have spent all ' + H.budget + ' of your hints this delve; trust your own wits now.)\x1b[0m\n');
    else if (H.budget)
      ctx.io.write('\x1b[2m(Hints used: ' + H.used + ' / ' + H.budget + ')\x1b[0m\n');
    return 0;
  }
  function clearB() { if (NS.terminal && NS.terminal.clear) NS.terminal.clear(); return 0; }
  function helpB(ctx) {
    var known = Object.keys(NS.state.session.spells || {}).sort();
    var c = function (s) { return '\x1b[1;33m' + s + '\x1b[0m'; };   // typeable = bright yellow
    ctx.io.write('Spells you know: ' + (known.length ? known.map(c).join('  ') : '(none yet)') + '\n' +
                 'Your spellbook:     ' + c('spells') + '          every spell in the game:  ' + c('grimoire') + '\n' +
                 'What a spell does:  ' + c('man <command>') + '   (e.g.  ' + c('man ls') + ' )\n' +
                 'Game lore:          ' + c('status') + '   ' + c('quest') + '   ' + c('./<item>') + '\n' +
                 'Tip: ' + c('Tab') + ' completes names; ' + c('Up') + '/' + c('Down') + ' recall past commands.\n');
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
  // R130: in Spell Mastery, the player BUYS metamagic feats (R43 operators) and
  // command heightenings (R42 flags). Surface what they OWN in spells/grimoire so
  // the spellbook reflects their whole kit, not just base spell names. Outside
  // mastery everything is free, so just note that.
  function printMasteryPowers(ctx) {
    var S = NS.state.session;
    if (!S.gated) { ctx.io.write('\x1b[2m  Spell Mastery is off: every command, flag, and operator is free.\x1b[0m\n'); return; }
    var feats = Object.keys(S.feats || {}).filter(function (k) { return S.feats[k]; });
    var heights = Object.keys(S.heightenings || {}).filter(function (k) { return S.heightenings[k]; });
    ctx.io.write('\x1b[1m  Metamagic feats:\x1b[0m   ' + (feats.length
      ? feats.map(function (k) { return hi(k) + '\x1b[2m ' + (FEAT_NAMES[k] || '') + '\x1b[0m'; }).join('   ')
      : '\x1b[2m(none bought - shops sell them)\x1b[0m') + '\n');
    ctx.io.write('\x1b[1m  Heightened Spells:\x1b[0m ' + (heights.length
      ? heights.map(function (k) { var p = k.split(':'); return hi(p[0] + ' -' + p[1]); }).join('   ')
      : '\x1b[2m(none bought)\x1b[0m') + '\n');
  }
  function spellsB(ctx) {
    var known = Object.keys(NS.state.session.spells || {}).sort();
    ctx.io.write('\x1b[1m-- Your Spellbook --\x1b[0m\n');
    ctx.io.write(known.length ? '  ' + known.join('   ') + '\n' : '  (you know no spells yet)\n');
    ctx.io.write('You know ' + known.length + ' of ' + allSpells().length + ' spells. ( grimoire  lists them all.)\n');
    printMasteryPowers(ctx);
    return 0;
  }
  function grimoireB(ctx) {
    var all = allSpells(), known = NS.state.session.spells || {}, n = 0;
    ctx.io.write('\x1b[1m-- The Grimoire: every spell in these catacombs --\x1b[0m\n');
    // Three columns: a green * marks a learned spell, dim = not yet learned. Each
    // cell is padded to a fixed VISIBLE width (ANSI codes don't count), then 3 per row.
    var COLW = 20, cells = [];
    all.forEach(function (s) {
      var has = !!known[s]; if (has) n++;
      var colored = (has ? '\x1b[32m*\x1b[0m ' : '  ') + (has ? s : '\x1b[2m' + s + '\x1b[0m');
      var pad = Math.max(1, COLW - (2 + s.length));   // visible len = "* "/"  " (2) + name
      cells.push(colored + new Array(pad + 1).join(' '));
    });
    for (var i = 0; i < cells.length; i += 3) {
      ctx.io.write('  ' + cells.slice(i, i + 3).join('').replace(/\s+$/, '') + '\n');
    }
    ctx.io.write('\x1b[2m(\x1b[0m\x1b[32m*\x1b[0m\x1b[2m = learned, dim = unlearned)\x1b[0m  You have learned ' + n + ' of ' + all.length + '.\n');
    printMasteryPowers(ctx);
    return 0;
  }
  // hidden hook: content (a tome, a spellstone, a teacher) teaches a spell
  function learnB(ctx, args) {
    if (!args.length) return 1;
    var sp = NS.state.session.spells || (NS.state.session.spells = {});
    // R127: with MULTIPLE candidates (a spellstone passes its whole pool) learn the
    // FIRST one not already known and NAME it, so a stone never silently teaches a
    // spell the player's class already knows (the old single-pick could no-op).
    if (args.length > 1) {
      for (var i = 0; i < args.length; i++) {
        if (!sp[args[i]]) {
          sp[args[i]] = true; NS.state.emit();
          ctx.io.write('You learn the  ' + hi(args[i]) + '  spell! ( ' + hi('spells') + '  to see your book.)\n');
          return 0;
        }
      }
      ctx.io.write('The lesson was one you had already mastered; the knowledge only settles deeper.\n');
      return 0;
    }
    var name = args[0];
    if (sp[name]) return 0;
    sp[name] = true; NS.state.emit();
    ctx.io.write('You commit the  ' + hi(name) + '  spell to memory. ( ' + hi('spells') + '  to see your book.)\n');
    return 0;
  }
  // R43 hidden hook: grant a metamagic FEAT (a shell operator). Bought at a shop
  // (or found). Only matters in Spell-Mastery dungeons, where the operators are
  // gated on interactive input.
  var FEAT_NAMES = { pipe: 'the Pipe ( | )', chain: 'Conditional Chaining ( && and || )', redirect: 'Redirection ( > >> < )', cmdsub: 'Command Substitution ( $() )', glob: 'Globbing ( * and ? )' };
  function featB(ctx, args) {
    var key = args[0]; if (!key) return 1;
    var f = NS.state.session.feats || (NS.state.session.feats = {});
    if (!f[key]) { f[key] = true; NS.state.emit(); }
    ctx.io.write('You master the metamagic feat: \x1b[1m' + (FEAT_NAMES[key] || key) + '\x1b[0m.\n');
    return 0;
  }
  // R42 hidden hook: grant a command HEIGHTENING (a power flag), keyed cmd:flag.
  function heightenB(ctx, args) {
    var cmd = args[0], flag = args[1]; if (!cmd || !flag) return 1;
    var h = NS.state.session.heightenings || (NS.state.session.heightenings = {});
    var k = cmd + ':' + flag;
    if (!h[k]) { h[k] = true; NS.state.emit(); }
    if (cmd === 'ls' && flag === 'a' && NS.game && NS.game.refreshLlAlias) NS.game.refreshLlAlias();   // `ll` now reveals dotfiles
    ctx.io.write('You heighten  ' + cmd + '  with the  -' + flag + '  switch.\n');
    return 0;
  }
  // R41 hidden hook: the shop sells the power to  sudo  (run one command as root).
  function sudoerB(ctx) { NS.state.session.sudoer = true; ctx.io.write('The shopkeeper adds your name to the sudoers file. Use it wisely.\n'); return 0; }
  // R41 minimal  sudo : run ONE command as root, but only if you bought the
  // right (or are already root). Otherwise the classic refusal.
  async function sudoB(ctx, args) {
    if (!args.length) { ctx.io.writeErr('usage: sudo <command>\n'); return 1; }
    if (!NS.state.session.sudoer && NS.state.session.user !== 'root') {
      ctx.io.writeErr(ctx.env.USER + ' is not in the sudoers file.  This incident will be reported.\n');
      return 1;
    }
    var prev = NS.state.session.user;
    setUser(ctx, 'root');
    try { return await NS.interpreter.runScriptContent(args.join(' '), ctx, 'sudo', []); }
    finally { setUser(ctx, prev); }
  }
  // R39/R49(c): the XP-to-level curve. The OLD flat 1000-per-level left a new
  // PC stuck at level 1 (and 10 MAXHP) for a long time, since floor-1 foes give
  // single-digit XP. The curve T(L)=50*(L-1)*L makes the EARLY levels cheap
  // (L2 at 100 XP, L3 at 300, L4 at 600, L5 at 1000) so MAXHP climbs while you
  // are fragile, and steeper later (L10 at 4500, L20 at 19000).
  function levelForXp(xp) {
    var L = 1;
    while (L < 99 && 50 * L * (L + 1) <= xp) L++;   // 50*L*(L+1) = T(L+1)
    return L;
  }
  // R39 hidden hook: award XP and apply level-ups. Each level grants +10 max HP
  // (and heals that much) and +1 to-hit ($ATK). A single big award can cross
  // several levels at once.
  function xpB(ctx, args) {
    var award = parseInt(args[0], 10) || 0;
    if (award <= 0) return 0;
    if (NS.game && NS.game.statFoe) NS.game.statFoe();   // R62: an XP award marks a foe defeated
    var env = ctx.env;
    var xp = (parseInt(env.XP, 10) || 0) + award;
    var lvl = parseInt(env.LVL, 10) || 1;
    var newLvl = levelForXp(xp);
    env.XP = String(xp);
    var nextT = (newLvl < 99) ? 50 * newLvl * (newLvl + 1) : null;   // R49c: XP threshold for newLvl+1
    ctx.io.write('\x1b[2mYou gain ' + award + ' XP.  (' + xp + ' XP total' +
      (nextT != null ? ', ' + (nextT - xp) + ' to level ' + (newLvl + 1) : ', MAX level') + ')\x1b[0m\n');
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
  // AC = 10 + armor + shield, plus +2 if the Amulet of Bash is in the pack (its
  // lasting ward - user 2026-06-13, so the amulet keeps mattering into Totality).
  // R110: magic-item helpers. The catalog lives in the generator; a worn slot
  // holds an item NAME, and we look its bonuses back up here.
  function magicItem(name) { return (NS.generator && NS.generator.MAGIC_BY_NAME && NS.generator.MAGIC_BY_NAME[name]) || null; }
  // sum one bonus field (e.g. 'ac' / 'save') across every worn body slot. AC and
  // saves are RESUMMED (never delta-accumulated) so they are always self-consistent.
  function slotSum(field) {
    var slots = NS.state.session.slots || {}, total = 0;
    for (var k in slots) { var it = magicItem(slots[k]); if (it && it[field]) total += it[field]; }
    return total;
  }
  // apply (sign +1) or reverse (sign -1) a magic item's ability / to-hit / damage
  // / HP deltas. Ability bonuses move the EFFECTIVE score in env; the resulting
  // MODIFIER delta (which telescopes exactly across stacking items) folds into
  // ATK/DMGBON (STR) and MAXHP (CON). DEX flows through recomputeAC; ac/save are
  // resummed there / by R107, so they are NOT applied here.
  function applyItemStats(env, it, sign) {
    if (!it) return;
    var U = NS.util;
    U.ABILITY_KEYS.forEach(function (ab) {
      var b = it[ab.toLowerCase()] || 0; if (!b) return;
      var before = U.abilityMod(env[ab]);
      env[ab] = String((parseInt(env[ab], 10) || 10) + sign * b);
      var dm = U.abilityMod(env[ab]) - before;
      // R133: STR/DEX -> ATK + DMGBON is now done by recomputeAttack (weapon-ability
      // aware: STR for melee, DEX for ranged), called by slotB after the slot is set.
      if (ab === 'CON') { env.MAXHP = String((parseInt(env.MAXHP, 10) || 10) + dm * 2); env.HP = String((parseInt(env.HP, 10) || 0) + dm * 2); }
    });
    if (it.atk) env.ATK = String((parseInt(env.ATK, 10) || 0) + sign * it.atk);   // a direct to-hit bonus (not an ability mod)
    // it.dmg is RE-SUMMED by recomputeAttack via slotSum('dmg'), not folded here
    if (it.hp)  { env.MAXHP = String((parseInt(env.MAXHP, 10) || 10) + sign * it.hp); env.HP = String((parseInt(env.HP, 10) || 0) + sign * it.hp); }
    var mh = parseInt(env.MAXHP, 10) || 1; if ((parseInt(env.HP, 10) || 0) > mh) env.HP = String(mh);   // clamp HP to the (possibly lowered) max
  }
  function recomputeAC(env) {
    var amu = /(^|,)\s*amulet\s*(,|$)/.test(env.I || '') ? 2 : 0;
    var dex = NS.util.abilityMod(env.DEX);   // R106: DEX modifier adds to AC (defaults +0 at DEX 10)
    env.AC = String(10 + (parseInt(env.AARM, 10) || 0) + (parseInt(env.ASHD, 10) || 0) + amu + dex + slotSum('ac'));   // R110: + worn-item AC
  }
  // R133: is the equipped weapon RANGED? (looked up by name from the gear tables, so
  // the emitted pickup scripts - which pass only the dice - stay byte-identical.)
  function weaponRanged(name) {
    var G = NS.generator || {}, tabs = [G.WEAPONS, G.TM_WEAPONS];
    for (var t = 0; t < tabs.length; t++) { var a = tabs[t] || []; for (var i = 0; i < a.length; i++) if (a[i].n === name) return !!a[i].r; }
    return false;
  }
  // R133: the WEAPON's governing ability drives to-hit AND damage - STR for melee,
  // DEX for ranged (`$WRANGED`). The to-hit ABILITY portion is swapped via a delta
  // against the tracked `$WABL` (so the level / class / item-atk parts of `$ATK` are
  // untouched), and the damage bonus is RE-SUMMED (ability mod + worn-item dmg).
  // Called on equip + any STR/DEX change. The bare-handed default is melee (STR).
  function recomputeAttack(env) {
    var abl = NS.util.abilityMod(env.WRANGED === '1' ? env.DEX : env.STR);
    env.ATK = String((parseInt(env.ATK, 10) || 0) + (abl - (parseInt(env.WABL, 10) || 0)));
    env.WABL = String(abl);
    env.DMGBON = String(abl + slotSum('dmg'));
  }
  function equipB(ctx, args) {
    var slot = args[0], name = args[1], env = ctx.env;
    if (slot === 'weapon') {
      env.WEAPON = name;
      env.WDICE = String(parseInt(args[2], 10) || 1);
      env.WSIDES = String(parseInt(args[3], 10) || 3);
      env.WBONUS = String(parseInt(args[4], 10) || 0);
      env.WHIT = String(parseInt(args[5], 10) || 0);
      env.WRANGED = weaponRanged(name) ? '1' : '';   // R133: ranged -> DEX drives to-hit + damage
      recomputeAttack(env);                            // R133: swap the governing ability for the new weapon
      var b = parseInt(env.WBONUS, 10) || 0, h = parseInt(env.WHIT, 10) || 0;
      ctx.io.write('You equip the ' + name + '  (' + env.WDICE + 'd' + env.WSIDES +
        (b ? '+' + b : '') + ' damage' + (h ? ', +' + h + ' to hit' : '') +
        (env.WRANGED === '1' ? ', ranged/DEX' : '') + ').\n');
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

  // R109: place or clear an item in one of the worn body slots (belt/neck/ring/
  // ...). Hidden bq-* hook the R110 magic items call to occupy a slot. The held
  // items (weapon/armor/shield) keep their dedicated bq-equip path above.
  //   bq-slot <key> <item...>   -> wear <item> in slot <key>
  //   bq-slot clear <key>       -> empty slot <key>
  function slotB(ctx, args) {
    var S = NS.state.session, env = ctx.env;
    if (!S.slots) S.slots = {};
    var worn = (NS.game && NS.game.wornSlotKeys) ? NS.game.wornSlotKeys() : [];
    function vacate(k) {                                   // R110: reverse the leaving item's stat deltas
      var old = S.slots[k]; if (old) applyItemStats(env, magicItem(old), -1);
      S.slots[k] = '';
    }
    if (args[0] === 'clear') {
      var ck = args[1];
      if (worn.indexOf(ck) < 0) return 1;
      vacate(ck); recomputeAC(env); recomputeAttack(env); NS.state.emit(); return 0;   // R133: re-derive ATK/DMGBON (the slot's str/dex/dmg)
    }
    var key = args[0], item = args.slice(1).join(' ');
    if (worn.indexOf(key) < 0 || !item) return 1;
    vacate(key);                                           // R110: anything already in the slot comes off first
    S.slots[key] = item;
    applyItemStats(env, magicItem(item), +1);             // R110: apply the new item's bonuses
    recomputeAC(env); recomputeAttack(env);               // R133: re-derive ATK/DMGBON from the new effective STR/DEX + worn dmg
    NS.state.emit();
    return 0;
  }

  // Player-facing: equip a weapon / armor / shield you are ALREADY carrying, so
  // you can SWAP the active piece (the pickup prompt is no longer the only chance).
  // The pack stores only the NAME, so we look the stats back up from the gear
  // tables by name (plus a small map for forged/special gear). Nothing is lost -
  // the previously-equipped piece stays in your pack; the HUD glow just moves.
  // `wield`/`wear` are friendly aliases (slot is auto-detected either way).
  var SPECIAL_GEAR = { 'starforged-blade': ['weapon', 'starforged-blade', '3', '6', '2', '1'] };   // R60 crafted blade
  function equipItemB(ctx, args) {
    var name = (args || []).join('-');   // tolerate "equip short bow" AND "equip short-bow"
    if (!name) { ctx.io.write('Equip what? Name a weapon, armor, or shield from your pack ( \x1b[1;33mstatus\x1b[0m lists them ).\n'); return 0; }
    if (!NS.state.hasItem(name)) { ctx.io.write('You are not carrying a ' + name + '. ( \x1b[1;33mstatus\x1b[0m shows your pack.)\n'); return 1; }
    var base = NS.util.baseItem(name);   // R132: a stacked copy (mace.1) equips by its BASE stats (mace)
    if (SPECIAL_GEAR[base]) return equipB(ctx, SPECIAL_GEAR[base]);
    var G = NS.generator || {};
    // R129: a stowed R112 magic drop kept its +N here; fold it back into the stats.
    var ench = parseInt((NS.state.session.enchants || {})[base], 10) || 0;
    if (ench) ctx.io.write('\x1b[1;33mThe ' + base.replace(/-/g, ' ') + ' still hums with a +' + ench + ' enchantment.\x1b[0m\n');
    function look(tabs) { for (var t = 0; t < tabs.length; t++) { var a = tabs[t] || []; for (var i = 0; i < a.length; i++) if (a[i].n === base) return a[i]; } return null; }
    var w = look([G.WEAPONS, G.TM_WEAPONS]); if (w) return equipB(ctx, ['weapon', w.n, w.d, w.s, (parseInt(w.b, 10) || 0) + ench, (parseInt(w.h, 10) || 0) + ench]);
    var a = look([G.ARMORS, G.TM_ARMORS]); if (a) return equipB(ctx, ['armor', a.n, (parseInt(a.ac, 10) || 0) + ench]);
    var s = look([G.SHIELDS, G.TM_SHIELDS]); if (s) return equipB(ctx, ['shield', s.n, (parseInt(s.ac, 10) || 0) + ench]);
    // R110: a magic body-slot item -> wear it in its slot. A ring fills the first
    // free ring slot (else replaces ring1); other slots replace what is there.
    var mi = magicItem(base);
    if (mi) {
      var key = mi.slot;
      if (key === 'ring') key = (NS.state.session.slots && !NS.state.session.slots.ring1) ? 'ring1' : ((NS.state.session.slots && !NS.state.session.slots.ring2) ? 'ring2' : 'ring1');
      slotB(ctx, [key, base]);   // R132: the slot holds the BASE name so its stats resolve
      var desc = (NS.generator && NS.generator.magicDesc) ? NS.generator.magicDesc(mi) : '';
      ctx.io.write('You don the ' + base.replace(/-/g, ' ') + '.' + (desc ? '  (' + desc + ')' : '') + '  AC is now ' + ctx.env.AC + '.\n');
      return 0;
    }
    ctx.io.write('The ' + name + ' is not something you can equip.\n');
    return 1;
  }

  // ── R41 shop economy: rotating gear, varied sell values, potions ───────
  // Gem sell values vary by stone (clean-room thematic, not Rogue's table).
  // gem sell-values (user 2026-06-13: raised ~1.5x so loot funds the shop)
  var GEM_VALUE = { agate: 9, amethyst: 27, carnelian: 15, diamond: 90, emerald: 68, garnet: 21, jade: 33, opal: 38, pearl: 45, peridot: 24, ruby: 75, sapphire: 72, topaz: 30, zircon: 18, gem: 22 };
  function gearGp(name) {
    var G = NS.generator || {};
    var mi = magicItem(name); if (mi) return mi.gp;            // R110: magic items sell at half their gp like other gear
    var tabs = [G.WEAPONS, G.ARMORS, G.SHIELDS, G.TM_WEAPONS, G.TM_ARMORS, G.TM_SHIELDS];   // R44: incl. premium gear so it sells right
    for (var t = 0; t < tabs.length; t++) { var a = tabs[t] || []; for (var i = 0; i < a.length; i++) if (a[i].n === name) return a[i].gp; }
    return null;
  }
  // R92: difficulty-scaled shop economy. Easier presets BUY cheaper and SELL
  // back better; the factors ride the preset (so an entered code's shop is the
  // same for everyone). Defaults to 1x for the starter / Totality / unknown.
  function econ() { return (NS.game && NS.game.econ && NS.game.econ()) || { buy: 1, sell: 1 }; }
  function sellValue(item) {
    var it = NS.util.baseItem(item), base;   // R132: a stacked copy (ruby.1) sells at its base value
    if (GEM_VALUE[it] != null) base = GEM_VALUE[it];             // gems vary
    else if (/-potion$|flask/.test(it)) base = 8;               // potions + the healing flask
    else { var gp = gearGp(it); base = (gp != null) ? Math.max(1, Math.floor(gp / 2)) : 5; }   // gear: half retail; else misc
    return Math.max(1, Math.round(base * econ().sell));           // R92: easier presets pay more on sell-back
  }
  // Shop table formatting (shared by the rotating gear AND the baked fixed
  // wares so columns line up). Colours: the typeable slot key is bright yellow,
  // the Title-Cased name is bold, the price bright green. Real ESC bytes are
  // embedded (cat/echo emit them raw; the terminal renders them).
  function rpad(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
  function lpad(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
  function capW(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function titleCase(s) { return String(s).split(/[\s-]+/).filter(Boolean).map(capW).join(' '); }
  function shopRow(key, name, price, nameW) {
    var k = lpad(key, 2), nm = rpad(name, nameW || 34);
    var pr = (price != null && price !== '') ? lpad(price + ' gp', 9) : '';
    return '   \x1b[1;33m' + k + '\x1b[0m  \x1b[1m' + nm + '\x1b[0m\x1b[1;32m' + pr + '\x1b[0m';
  }
  // The 6 ROTATING slots (2 weapons, 2 armor, 1 shield, 1 spell scroll).
  // Deterministic per (dungeon seed, 2-minute bucket), so re-opening the menu
  // shows the SAME stock until it rotates. Recomputed live (honest countdown).
  var ROT_MS = 120000;
  var SHOP_SPELLS = ['grep', 'sed', 'cut', 'tree', 'sort', 'wc', 'ln', 'base64', 'head', 'tail'];
  function currentGear() {
    var G = NS.generator || {};
    // R44: the upper-world (Totality Mode) shop rotates the PREMIUM gear tables.
    // The flag is stashed by `bq-gear fixed` at shop entry, so menu + buy agree.
    var prem = !!(NS.state.session && NS.state.session.shopPremium);
    var W = (prem ? G.TM_WEAPONS : G.WEAPONS) || [], A = (prem ? G.TM_ARMORS : G.ARMORS) || [], H = (prem ? G.TM_SHIELDS : G.SHIELDS) || [];
    var seed = (NS.game && NS.game.seed) ? (NS.game.seed() >>> 0) : 0;
    var bucket = Math.floor(Date.now() / ROT_MS);
    var rng = NS.rng.create((seed ^ bucket) >>> 0);
    var byGp = function (a, b) { return (a.gp || 0) - (b.gp || 0); };   // cheapest first, within each category
    var ws = rng.shuffle(W.slice()).slice(0, 2).sort(byGp), as = rng.shuffle(A.slice()).slice(0, 2).sort(byGp), sh = rng.pick(H);
    var buy = econ().buy, px = function (gp) { return Math.max(1, Math.round(gp * buy)); };   // R92: difficulty discount
    var gear = [];
    ws.forEach(function (w) { gear.push({ kind: 'gear', name: w.n, label: titleCase(w.n) + ' (' + w.d + 'd' + w.s + ')', gp: px(w.gp), equip: ['weapon', w.n, w.d, w.s, w.b, w.h] }); });
    as.forEach(function (a) { gear.push({ kind: 'gear', name: a.n, label: titleCase(a.n) + ' (+' + a.ac + ' AC)', gp: px(a.gp), equip: ['armor', a.n, a.ac] }); });
    if (sh) gear.push({ kind: 'gear', name: sh.n, label: titleCase(sh.n) + ' (+' + sh.ac + ' AC)', gp: px(sh.gp), equip: ['shield', sh.n, sh.ac] });
    var sp = rng.pick(SHOP_SPELLS);                              // a learnable spell scroll, also rotating
    gear.push({ kind: 'scroll', name: sp, label: 'Scroll of ' + capW(sp), gp: px(40 + rng.range(0, 60)), spell: sp });
    return gear;
  }
  // The NON-rotating shop wares (slots 7+), defined here in JS (not baked in the
  // shop bash) so bq-gear can render them in the RIGHT column beside the rotating
  // stock. Each carries an `action` (a command line bq-gear buy runs in the shop
  // ctx). The Crown of Sudo is always offered; the rest only in Spell-Mastery.
  function fixedWares(mastery, premium, full) {
    // R44: the premium (Totality Mode) shop stocks a stronger flask.
    var flask = premium
      ? { label: 'Greater Healing Flask (+20 HP)', price: 30, action: 'bq-take greater-healing-flask 20 0 "You drain the greater flask; vigor surges back through you."' }
      : { label: 'Healing Flask (+8 HP)', price: 12, action: 'bq-take healing-flask 8 0 "You uncork the healing flask and drink. Warmth floods back."' };
    var w = [
      flask,
      { label: 'Crown of Sudo', price: 99999, action: 'bq-sudoer; bq-learn sudo' }
    ];
    if (mastery) {
      w.push({ label: 'Tome of Find (map search)', price: 999, action: 'bq-learn find' });
      w.push({ label: 'Tome of Tree (map view)', price: 999, action: 'bq-learn tree' });
      [['The Pipe |', 50, 'pipe'], ['Chaining && ||', 40, 'chain'], ['Redirection > >> <', 60, 'redirect'],
       ['Command Substitution $()', 80, 'cmdsub'], ['Globbing * ?', 30, 'glob']].forEach(function (f) {
        w.push({ label: 'Feat: ' + f[0], price: f[1], action: 'bq-feat ' + f[2] });
      });
      [['ls', 'a', 25], ['grep', 'i', 20], ['grep', 'n', 20], ['find', 'type', 30], ['sed', 'i', 35]].forEach(function (h) {   // ls -l/-h are free now; -a still earned
        w.push({ label: 'Heighten ' + h[0] + ' -' + h[1], price: h[2], action: 'bq-heighten ' + h[0] + ' ' + h[1] });
      });
    }
    var MI = (NS.generator && NS.generator.MAGIC_ITEMS) || [];
    function magicWare(it) {
      return { label: NS.util.titleCase(it.n.replace(/-/g, ' ')) + ' (' + NS.generator.magicDesc(it) + ')', price: it.gp,
        mi: it.n, action: 'export I="' + it.n + ',$I"; equip ' + it.n };
    }
    function gearWare(g, dice) {   // a premium weapon/armor/shield as a buyable ware
      var desc = dice ? '(' + g.d + 'd' + g.s + (g.b ? '+' + g.b : '') + (g.h ? ', +' + g.h + ' hit' : '') + ')' : '(+' + g.ac + ' AC)';
      return { label: NS.util.titleCase(g.n.replace(/-/g, ' ')) + ' ' + desc, price: g.gp, mi: g.n,
        action: 'export I="' + g.n + ',$I"; equip ' + g.n };
    }
    if (full) {
      // R111 black market: the WHOLE magic catalog + premium gear + spell tomes,
      // minus anything already bought at a market this delve (shared session state,
      // so a curio is gone from every market room - it is ALWAYS THE SAME SHOP).
      var bought = NS.state.session.blackMarketBought || {};
      MI.forEach(function (it) { if (!bought[it.n]) w.push(magicWare(it)); });
      var G = NS.generator || {};
      (G.TM_WEAPONS || []).forEach(function (g) { if (!bought[g.n]) w.push(gearWare(g, true)); });
      (G.TM_ARMORS || []).forEach(function (g) { if (!bought[g.n]) w.push(gearWare(g, false)); });
      (G.TM_SHIELDS || []).forEach(function (g) { if (!bought[g.n]) w.push(gearWare(g, false)); });
      [['Tome of Grep', 'grep', 120], ['Tome of Sed', 'sed', 140], ['Tome of Find', 'find', 160], ['Tome of Tree', 'tree', 160]].forEach(function (sp) {
        if (!bought['spell:' + sp[1]]) w.push({ label: sp[0], price: sp[2], mi: 'spell:' + sp[1], action: 'bq-learn ' + sp[1] });
      });
    } else if (MI.length) {
      // R110: a few magic body-slot items at the regular shop (deterministic per
      // delve so the stock is stable; the FULL catalog vends at the black market).
      var miSeed = (((NS.game && NS.game.seed && NS.game.seed()) || 0) >>> 0);
      var cap = premium ? 99999 : 800;
      var elig = MI.filter(function (it) { return it.gp <= cap; });
      for (var mn = 0; mn < 3 && elig.length; mn++) { w.push(magicWare(elig.splice((miSeed + mn * 7) % elig.length, 1)[0])); }
    }
    var buy = econ().buy;                                   // R92: discount feats/heightenings/tomes/flask on easier presets
    if (buy !== 1) w.forEach(function (it) { if (it.price < 9999) it.price = Math.max(1, Math.round(it.price * buy)); });
    w.sort(function (a, b) { return a.price - b.price; });   // non-rotating: cheapest first
    return w;
  }
  // Two-column geometry: a TIGHT rotating cell (short names, prices pulled in) on
  // the left padded to SHOP_COL, a wider non-rotating cell on the right.
  var ROT_NAME_W = 22, FIX_NAME_W = 32;
  var SHOP_COL = 44, ROT_ROW_W = 16 + ROT_NAME_W;   // 16 = lead(3)+key(2)+gap(2)+price(9)
  // hidden hook for the shop:
  //   bq-gear fixed <mastery> <premium>  stashes the non-rotating wares (mastery
  //                        flag) AND the rotating-stock tier (premium=1 -> the
  //                        Totality Mode gear tables); both held in session.
  //   bq-gear menu         renders the TWO-column table (rotating left + live timer, fixed right)
  //   bq-gear buy <slot>   buys slot 1-6 (rotating) or 7+ (fixed); shrugs at anything else
  async function gearB(ctx, args) {
    if (args[0] === 'fixed') { NS.state.session.shopPremium = (args[2] === '1'); NS.state.session.shopFixed = fixedWares(args[1] === '1', args[2] === '1', args[3] === '1'); return 0; }
    var gear = currentGear();
    NS.state.session.shopGear = gear;
    var fixed = NS.state.session.shopFixed || [];

    if (args[0] === 'buy') {
      var slot = parseInt(args[1], 10);
      if (isNaN(slot) || slot < 1) { ctx.io.write('The shopkeeper shrugs.\n'); return 0; }
      if (slot <= gear.length) {                                    // rotating stock
        var g = gear[slot - 1];
        var gold = parseInt(ctx.env.GOLD, 10) || 0;
        if (gold < g.gp) { ctx.io.write('You cannot afford the ' + g.label + ' (' + g.gp + ' gp; you have ' + gold + ').\n'); return 0; }
        ctx.env.GOLD = String(gold - g.gp);
        if (g.kind === 'scroll') { learnB(ctx, [g.spell]); }
        else { equipB(ctx, g.equip); if (!NS.state.hasItem(g.name)) ctx.env.I = g.name + ',' + (ctx.env.I || ''); }
        ctx.io.write('Bought the ' + g.label + ' for ' + g.gp + ' gp.  (' + ctx.env.GOLD + ' gp left.)\n');
        NS.state.emit();
        return 0;
      }
      var fw = fixed[slot - 7];                                     // non-rotating stock
      if (!fw) { ctx.io.write('The shopkeeper shrugs.\n'); return 0; }
      var gold2 = parseInt(ctx.env.GOLD, 10) || 0;
      if (gold2 < fw.price) { ctx.io.write('You cannot afford that (' + fw.price + ' gp; you have ' + gold2 + ').\n'); return 0; }
      ctx.env.GOLD = String(gold2 - fw.price);
      await NS.interpreter.runScriptContent(fw.action, ctx, 'shop', []);   // apply the ware in the shop ctx
      if (fw.mi) (NS.state.session.blackMarketBought || (NS.state.session.blackMarketBought = {}))[fw.mi] = true;   // R111: gone from every market room
      ctx.io.write('Bought for ' + fw.price + ' gp.  (' + ctx.env.GOLD + ' gp left.)\n');
      NS.state.emit();
      return 0;
    }

    if (args[0] === 'menu') {
      // header: a LIVE green line carrying BOTH column headers (only M:SS ticks).
      var hdrFn = function () {
        var left = ROT_MS - (Date.now() % ROT_MS), sec = Math.ceil(left / 1000), mm = Math.floor(sec / 60), ss = sec % 60;
        return rpad('Rotating Stock: ' + mm + ':' + (ss < 10 ? '0' : '') + ss, SHOP_COL) + 'Non-Rotating Stock';
      };
      if (NS.terminal && NS.terminal.liveCountdown && ctx.io === NS.terminal.io) NS.terminal.liveCountdown(hdrFn);
      else ctx.io.write('\x1b[1;32m' + hdrFn() + '\x1b[0m\n');
      // LEFT: rotating stock grouped by category (each already gp-sorted), with a
      // bold-cyan sub-header per group. RIGHT: non-rotating stock (gp-sorted).
      var hdrCell = function (t) { return '\x1b[1;36m' + t + '\x1b[0m' + rpad('', Math.max(0, SHOP_COL - t.length)); };
      var rotCell = function (slot, g) { return shopRow(String(slot), g.label, g.gp, ROT_NAME_W) + rpad('', SHOP_COL - ROT_ROW_W); };
      var cats = [
        ['Weapons', function (g) { return g.equip && g.equip[0] === 'weapon'; }],
        ['Armor', function (g) { return g.equip && g.equip[0] === 'armor'; }],
        ['Shield', function (g) { return g.equip && g.equip[0] === 'shield'; }],
        ['Spells', function (g) { return g.kind === 'scroll'; }]
      ];
      var leftLines = [];
      cats.forEach(function (c) {
        var items = [];
        for (var k = 0; k < gear.length; k++) if (c[1](gear[k])) items.push({ slot: k + 1, g: gear[k] });
        if (!items.length) return;
        if (leftLines.length) leftLines.push(rpad('', SHOP_COL));   // a blank line between categories
        leftLines.push(hdrCell(c[0]));
        items.forEach(function (x) { leftLines.push(rotCell(x.slot, x.g)); });
      });
      var rightLines = fixed.map(function (fw, i) { return shopRow(String(i + 7), fw.label, fw.price, FIX_NAME_W); });
      var rows = Math.max(leftLines.length, rightLines.length);
      for (var i = 0; i < rows; i++) {
        ctx.io.write((i < leftLines.length ? leftLines[i] : rpad('', SHOP_COL)) + (i < rightLines.length ? rightLines[i] : '') + '\n');
      }
      return 0;
    }
    // legacy: bare bq-gear renders just the rotating rows
    for (var j = 0; j < gear.length; j++) ctx.io.write(shopRow(String(j + 1), gear[j].label, gear[j].gp) + '\n');
    return 0;
  }
  // remove an item from the pack and credit `price` gold.
  function doSell(ctx, item, price) {
    // R110: if the item is worn in a body slot, take it off first (reverse its
    // bonuses + free the slot) so a sold ring stops granting AC. R132: the slot +
    // potion maps are keyed by the BASE name, while $I removes the LITERAL copy.
    var base = NS.util.baseItem(item), env = ctx.env;
    var slots = NS.state.session.slots || {};
    for (var sk in slots) { if (slots[sk] === base) { slotB(ctx, ['clear', sk]); } }
    env.I = NS.state.inventory().filter(function (x) { return x !== item; }).join(',');
    env.GOLD = String((parseInt(env.GOLD, 10) || 0) + price);
    if (NS.state.session.potions) delete NS.state.session.potions[base];
    // If the LAST copy of a HELD piece is gone, UNEQUIP it so the stat box /
    // combat do not keep using gear you no longer carry (user 2026-06-14: the
    // pack and the equipped slots must stay in sync).
    function noneLeft(eq) { return eq && !NS.state.inventory().some(function (x) { return NS.util.baseItem(x) === NS.util.baseItem(eq); }); }
    if (noneLeft(env.WEAPON)) { env.WEAPON = ''; env.WDICE = ''; env.WSIDES = ''; env.WBONUS = ''; env.WHIT = ''; env.WRANGED = ''; recomputeAttack(env); }   // back to unarmed (1d3, STR/melee)
    if (noneLeft(env.ARMOR)) { env.ARMOR = ''; env.AARM = '0'; recomputeAC(env); }
    if (noneLeft(env.SHIELD)) { env.SHIELD = ''; env.ASHD = '0'; recomputeAC(env); }
    ctx.io.write('Sold ' + titleCase(base) + ' for ' + price + ' gp.  (' + env.GOLD + ' gp.)\n');
    NS.state.emit();
  }
  // hidden hook: sell a NAMED pack item for the precise value (gems/gear/potions).
  function sellB(ctx, args) {
    var item = args[0];
    if (!item) { ctx.io.write('Sell what? (type  s , then a name from your pack)\n'); return 0; }
    if (!NS.state.hasItem(item)) { ctx.io.write('You have no ' + item + ' to sell.\n'); return 0; }
    if (item === 'amulet') { ctx.io.write('The Amulet of Bash is beyond price. The shopkeeper will not touch it.\n'); return 0; }
    doSell(ctx, item, sellValue(item));
    return 0;
  }
  // R50 hidden hook: the shop's Sell SUBMENU - a numbered list of pack items,
  // each with a GUESSED price range (the shopkeeper hasn't appraised it yet);
  // the player picks a number and the actual sale lands somewhere in that range.
  async function sellmenuB(ctx) {
    var inv = NS.state.inventory().filter(function (x) { return x !== 'amulet'; });
    if (!inv.length) { ctx.io.write('Your pack holds nothing to sell.\n'); return 0; }
    var ranges = inv.map(function (item) {
      var v = sellValue(item);
      return { lo: Math.max(1, Math.round(v * 0.7)), hi: Math.max(2, Math.round(v * 1.3)) };
    });
    ctx.io.write('\x1b[1mSell which item from your pack?\x1b[0m\n');
    inv.forEach(function (item, i) {
      ctx.io.write('   \x1b[1;33m' + (i + 1) + '\x1b[0m  ' + rpad(titleCase(item), 22) + '\x1b[2m~' + ranges[i].lo + '-' + ranges[i].hi + ' gp\x1b[0m\n');
    });
    ctx.io.write('   \x1b[1;33m0\x1b[0m  (cancel)\n');
    ctx.io.write('\x1b[1;33mSell #\x1b[0m: ');
    var pick = parseInt(await ctx.io.readLine(), 10);
    if (!pick || pick < 1 || pick > inv.length) { ctx.io.write('You keep your goods.\n'); return 0; }
    var item = inv[pick - 1], r = ranges[pick - 1];
    var span = r.hi - r.lo + 1;
    var price = r.lo + (span > 0 ? Math.floor(NS.util.randomInt(span)) : 0);   // land within the shown range
    doSell(ctx, item, price);
    return 0;
  }
  // R129 hidden hook: record an R112 gear drop's magic +N (computed at kill time)
  // keyed by base item name, so a STOWED drop keeps its enchantment when equipped
  // later (equipItemB folds it back in).
  function enchantB(ctx, args) {
    var name = args[0], plus = parseInt(args[1], 10) || 0;
    if (!name || plus <= 0) return 0;
    var E = NS.state.session.enchants || (NS.state.session.enchants = {});
    E[NS.util.baseItem(name)] = plus;
    return 0;
  }
  // R hidden hook: the auto-attack pause. Sleeps ~0.4s (so auto-combat is watchable),
  // then reports whether the player pressed Ctrl+C during the fight: returns 1 (an
  // interrupt - the combat bash does `bq-autowait || AUTO=0` to drop back to round-by-
  // round) or 0 (keep auto-attacking). The single blocking-read model cannot poll a
  // key mid-`read`, so auto skips the read and this builtin checks the flag instead.
  // R148 hidden hook: a fight loop runs this at the top of every round, right after
  // writing the foe's HP to its wound file, so the resume record keeps both sides'
  // damage (a reload mid-fight then plays like fleeing). Scripts only; a typed
  // `bq-checkpoint` does nothing.
  function checkpointB(ctx) {
    if (ctx.interactive || !NS.game || !NS.game.checkpoint) return 0;
    NS.game.checkpoint();
    return 0;
  }
  function autowaitB() {
    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve((NS.terminal && NS.terminal.takeInterrupt && NS.terminal.takeInterrupt()) ? 1 : 0);
      }, 400);
    });
  }
  // R12 hidden hook: the relics you carry sap the pit boss. Sets $BOSS_DEBUFF
  // (3 HP per item in $I) for the boss script to subtract from its HP pool.
  function bossprepB(ctx) {
    // D5: cap the relic debuff so a hoarder cannot trivialise the boss (it used to
    // be an unbounded items x3). 5 relics still help; a stuffed pack does no more.
    var n = NS.state.inventory().length, debuff = Math.min(30, n * 3);
    ctx.env.BOSS_DEBUFF = String(debuff);
    if (n > 0) ctx.io.write('\x1b[2mThe ' + n + ' relic' + (n === 1 ? '' : 's') + ' you bear flare and sap the beast (-' + debuff + ' HP' + (n * 3 > 30 ? ', capped' : '') + ').\x1b[0m\n');
    NS.state.emit();
    return 0;
  }
  // R32 hidden hook: a foe records itself in the Bestiary when a fight opens.
  //   bq-seen "<type>" "<funName>" <maxDmg>
  // Keyed by (type) so the A-Z roster groups cleanly; tracks the worst damage
  // seen and how many times you have engaged it this delve.
  function seenB(ctx, args) {
    var type = args[0], name = args[1], dmg = parseInt(args[2], 10) || 0;
    if (!type) return 0;
    var b = NS.state.session.bestiary || (NS.state.session.bestiary = {});
    var e = b[type] || (b[type] = { type: type, name: name || type, dmg: 0, count: 0 });
    e.count++;
    if (name) e.name = name;
    if (dmg > e.dmg) e.dmg = dmg;
    NS.state.emit();
    return 0;
  }
  // R41 hidden hook: pocket a potion. Its effect is stashed (hidden) until drunk.
  function takeB(ctx, args) {
    var name = args[0]; if (!name) return 1;
    var pots = NS.state.session.potions || (NS.state.session.potions = {});
    pots[name] = { hp: parseInt(args[1], 10) || 0, harmful: (args[2] === '1'), msg: args.slice(3).join(' ') };
    if (!NS.state.hasItem(name)) ctx.env.I = name + ',' + (ctx.env.I || '');
    ctx.io.write('You stow the ' + name.replace(/-/g, ' ') + ' in your pack. ( ' + hi('drink ' + name) + '  later, or sell it.)\n');
    NS.state.emit();
    return 0;
  }
  // drink a potion you are carrying (its effect is revealed now).
  function drinkB(ctx, args) {
    var item = args[0];
    if (!item) { ctx.io.write('Drink what? (try  drink <colour>-potion )\n'); return 0; }
    if (!NS.state.hasItem(item)) { ctx.io.write('You carry no ' + item + '.\n'); return 0; }
    var pbase = NS.util.baseItem(item);   // R132: a stacked copy drinks the base potion's effect
    var fx = (NS.state.session.potions || {})[pbase];
    if (!fx) { ctx.io.write('The ' + pbase.replace(/-/g, ' ') + ' is not something you can drink.\n'); return 0; }
    ctx.env.I = NS.state.inventory().filter(function (x) { return x !== item; }).join(',');
    if (NS.state.inventory().indexOf(pbase) < 0 && !NS.state.inventory().some(function (x) { return NS.util.baseItem(x) === pbase; })) delete NS.state.session.potions[pbase];
    if (fx.msg) ctx.io.write(fx.msg + '\n');
    if (fx.hp) {
      var nhp = (parseInt(ctx.env.HP, 10) || 0) + fx.hp;
      ctx.env.HP = String(nhp);
      ctx.io.write('HP is now ' + nhp + '.\n');
      if (fx.harmful && nhp <= 0) {
        ctx.io.write('The draught stops your heart. The dark claims you...\n');
        delete ctx.env.I; delete ctx.env.HP;
        if (NS.game) NS.game.reset();
        NS.state.emit();
        throw { __ctl: 'reset' };
      }
      // R58: a survived poison keeps gnawing - a short timed affliction.
      if (fx.harmful && fx.hp < 0 && NS.game && NS.game.afflict) {
        NS.game.afflict('poison', 3, 2, { label: 'Poison gnaws at you', everyMs: 4000, dc: 13 });   // R107: a CON save halves each tick
        ctx.io.write('\x1b[2mThe venom lingers in your blood...\x1b[0m\n');
      }
      // R58: a healing draught purges a lingering poison (never a room trap).
      if (fx.hp > 0 && NS.game && NS.game.cureAffliction) NS.game.cureAffliction('poison');
    }
    NS.state.emit();
    return 0;
  }
  // R58 hidden hook: a timed affliction from script content (poison ticks).
  function afflictB(ctx, args) {
    var kind = args[0], ticks = parseInt(args[1], 10) || 3, dmg = parseInt(args[2], 10) || 2;
    if (!kind || !NS.game || !NS.game.afflict) return 1;
    NS.game.afflict(kind, ticks, dmg, { label: kind === 'poison' ? 'Poison gnaws at you' : 'The ' + kind + ' burns you', everyMs: 4000, dc: 13 });   // R107: a CON save halves each tick
    return 0;
  }
  // R58 hidden hook: a magic scroll's effect (mapping / teleport / identify).
  function scrollB(ctx, args) {
    if (!NS.game || !NS.game.castScroll) return 1;
    return NS.game.castScroll(args[0], ctx);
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
        case '-t': return bool(x === '0' ? !(ctx && ctx.stdin) : true);   // R142: fd 0 is a terminal when nothing is piped in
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
  function bestiaryB(ctx) { return NS.game ? NS.game.printBestiary(ctx) : 0; }   // R32
  // hidden hook the generated stairs script runs on escape: fireworks popup.
  // Guarded on actually carrying the amulet so typing it bare does nothing.
  // R14/R21: bq-victory <ending> opens the win window. amulet ending requires
  // the amulet (so typing it bare does nothing); boss/secret are invoked only by
  // their own scripts on real completion.
  function victoryB(ctx, args) {
    var ending = args[0] || 'amulet';
    if (ending === 'amulet' && !/amulet/.test(ctx.env.I || '')) return 1;
    // R: in Totality Mode the amulet is just a worn trophy (+2 AC), NOT a re-win -
    // you are past that door (user 2026-06-13). The TM finale has its own ending.
    if (ending === 'amulet' && NS.state.session.totality) {
      ctx.io.write('The Amulet of Bash hums at your throat - but Totality has bigger doors than this. (It still wards you.)\n');
      return 0;
    }
    if (NS.game && NS.game.recordDeed) NS.game.recordDeed('win');     // R73
    if (NS.menu && NS.menu.showWin) NS.menu.showWin(ending);
    return 0;
  }
  // R73 hidden hook: record an assignment DEED (puzzle/forge/relay/...). The
  // generated puzzle/forge/relay scripts call this on success; trap-disarm and
  // bq-victory record their deeds straight from JS.
  function deedB(ctx, args) {
    if (args[0] && NS.game && NS.game.recordDeed) NS.game.recordDeed(args[0]);
    return 0;
  }

  // ── R52: the chasing "stalker" (an opt-in relentless hunter) ─────────────
  // State lives in session.stalker; the pursuit ticks from a background `&` loop
  // (D1). ALL player-HP changes go through NS.state.session.env directly - the
  // bg loop runs in a subshell, so its ctx.env is an isolated copy that would NOT
  // persist. `bq-stalk`: active|wake|hunt|fight (the `prowler` lair file calls it).
  function stkRint(n) { return Math.floor(Math.random() * n); }
  function stkSleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function stalkerDeath(ctx, st, msg) {
    ctx.io.write('\n\x1b[1;31m' + msg + '\x1b[0m\n');
    NS.state.session.stalker = null;
    if (NS.game && NS.game.reset) NS.game.reset();     // game-over: reseed + restart
  }
  function stalkerKill(ctx, st) {
    ctx.io.write('\x1b[1;33mThe ' + st.name + ' folds into the dark and does not rise. The hunt is over.\x1b[0m\n');
    xpB(ctx, [String(st.xp || 50)]);                   // R39 XP for the kill
    NS.vfs.writeFile(st.room + '/carcass', 'Here lies the ' + st.name + ' (stalker). The hunt ended by your hand.\n', { exec: false });
    NS.vfs.rm(st.room + '/prowler', { force: true });
    NS.state.session.stalker = null;
    NS.state.emit();
  }
  async function stalkerFight(ctx, st) {
    var E = NS.state.session.env;
    var GRN = '\x1b[1;32m', RED = '\x1b[1;31m', CYN = '\x1b[36m', DIM = '\x1b[2m', YEL = '\x1b[1;33m', RST = '\x1b[0m';
    st.fighting = true;
    ctx.io.write(DIM + 'You round on the ' + st.name + ' (stalker). Steel meets shadow.' + RST + '\n');
    var auto = false;
    while (NS.state.session.stalker && st.active) {
      var hp = parseInt(E.HP, 10) || 0, maxhp = parseInt(E.MAXHP, 10) || hp;
      var atk = (parseInt(E.ATK, 10) || 0) + (parseInt(E.WHIT, 10) || 0), ac = parseInt(E.AC, 10) || 10;
      ctx.io.write('\n' + DIM + 'You ' + RST + GRN + 'HP ' + hp + '/' + maxhp + RST + DIM + '  AC ' + (parseInt(E.AC, 10) || 10) + RST + '     -     ' + DIM + st.name + ' ' + RST + RED + 'HP ' + st.cur + '/' + st.max + RST + DIM + '  AC ' + st.ac + RST + '\n');
      var swing;
      if (auto) { ctx.io.write('  ' + DIM + '(auto-attacking...)' + RST + '\n'); await stkSleep(400); swing = ''; }
      else { ctx.io.write('Attack ' + st.name + '   ' + GRN + '[Enter]' + RST + ' = ' + (E.WEAPON || 'unarmed') + ', ' + CYN + 'auto' + RST + ', ' + RED + 'run' + RST + ': '); swing = await ctx.io.readLine(); }
      if (/^(run|r|flee)$/i.test(String(swing))) { st.fighting = false; ctx.io.write(YEL + 'You break away into the dark. The ' + st.name + ' will keep coming.' + RST + '\n'); return 0; }
      if (/^(auto|a)$/i.test(String(swing))) { auto = true; ctx.io.write(YEL + 'You commit - trading blows until one of you falls.' + RST + '\n'); }
      var wd = parseInt(E.WDICE, 10) || 1, ws = parseInt(E.WSIDES, 10) || 3, wb = parseInt(E.WBONUS, 10) || 0;
      ctx.io.write('\n');                              // blank line: the prompt ends, the blows land
      var roll = stkRint(20) + 1, total = roll + atk;
      var hit = 0; for (var d = 0; d < wd; d++) hit += stkRint(ws) + 1; hit += wb;
      if (roll === 20) {                              // natural 20 = CRITICAL HIT (auto-hit, double damage)
        hit *= 2; st.cur -= hit; NS.state.emit();
        ctx.io.write('  ' + YEL + 'CRITICAL HIT! You strike for ' + hit + RST + '   ' + DIM + '(natural 20)' + RST + '\n');
      } else if (roll === 1) {                        // natural 1 = automatic miss
        ctx.io.write('  ' + DIM + 'You fumble and miss   (natural 1)' + RST + '\n');
      } else if (total >= st.ac) {
        st.cur -= hit; NS.state.emit();
        ctx.io.write('  ' + GRN + 'You hit for ' + hit + RST + '   ' + DIM + '(d20=' + roll + ' +' + atk + ' = ' + total + ' vs AC ' + st.ac + ')' + RST + '\n');
      } else { ctx.io.write('  ' + DIM + 'You miss   (d20=' + roll + ' +' + atk + ' = ' + total + ' vs AC ' + st.ac + ')' + RST + '\n'); }
      if (st.cur <= 0) { ctx.io.write('\n'); stalkerKill(ctx, st); return 0; }
      var mroll = stkRint(20) + 1, mtotal = mroll + st.th;
      var wound = stkRint(st.dmg) + 1, nhp;
      if (mroll === 20) {                             // foe crit
        wound *= 2; nhp = (parseInt(E.HP, 10) || 0) - wound;
        ctx.io.write('  ' + RED + 'CRITICAL! The ' + st.name + ' hits you for ' + wound + RST + '   ' + DIM + '(natural 20)' + RST + '\n');
        if (nhp <= 0) { E.HP = String(nhp); st.fighting = false; stalkerDeath(ctx, st, 'The ' + st.name + ' tears you down. The dark claims you...'); return 0; }
        E.HP = String(nhp); NS.state.emit();
      } else if (mroll === 1) {                       // foe fumble
        ctx.io.write('  ' + DIM + 'The ' + st.name + ' fumbles and misses   (natural 1)' + RST + '\n');
      } else if (mtotal >= ac) {
        nhp = (parseInt(E.HP, 10) || 0) - wound;
        ctx.io.write('  ' + RED + 'The ' + st.name + ' hits you for ' + wound + RST + '   ' + DIM + '(d20=' + mroll + ' +' + st.th + ' = ' + mtotal + ' vs AC ' + ac + ')' + RST + '\n');
        if (nhp <= 0) { E.HP = String(nhp); st.fighting = false; stalkerDeath(ctx, st, 'The ' + st.name + ' tears you down. The dark claims you...'); return 0; }
        E.HP = String(nhp); NS.state.emit();
      } else { ctx.io.write('  ' + DIM + 'The ' + st.name + ' misses   (d20=' + mroll + ' +' + st.th + ' = ' + mtotal + ' vs AC ' + ac + ')' + RST + '\n'); }
    }
    st.fighting = false;
    return 0;
  }
  async function stalkerB(ctx, args) {
    var sub = args[0], S = NS.state.session, E = S.env;
    if (sub === 'active' || sub === 'alive') { return (S.stalker && S.stalker.active) ? 0 : 1; }
    if (sub === 'wake') {
      var here = NS.vfs.readFile(S.cwd + '/prowler', { cwd: S.cwd });
      S.stalker = {
        active: true, name: args[1] || 'Stalker', type: 'stalker',
        ac: parseInt(args[2], 10) || 13, max: parseInt(args[3], 10) || 20, cur: parseInt(args[3], 10) || 20,
        th: parseInt(args[4], 10) || 3, dmg: parseInt(args[5], 10) || 5, xp: parseInt(args[6], 10) || 60,
        room: S.cwd, fighting: false, script: here.ok ? here.content : ''
      };
      if (NS.terminal && NS.terminal.noteHistory) NS.terminal.noteHistory('woke a hunter - the chase has begun');
      NS.state.emit();
      return 0;
    }
    if (!S.stalker || !S.stalker.active) return 1;
    var st = S.stalker;
    if (sub === 'hunt') {
      if (st.fighting) return 0;                     // paused during a face-to-face fight
      if (st.room !== S.cwd) {                       // it pads into the room behind you
        NS.vfs.rm(st.room + '/prowler', { force: true });
        NS.vfs.writeFile(S.cwd + '/prowler', st.script, { exec: true });
        st.room = S.cwd;
        ctx.io.write('\n\x1b[1;31mThe ' + st.name + ' slinks into the room behind you.\x1b[0m  Flee ( \x1b[1;33mcd\x1b[0m ) or face it ( \x1b[1;33m./prowler\x1b[0m ).\n');
        NS.state.emit();
        return 0;
      }
      var wound = stkRint(st.dmg) + 1, hp = (parseInt(E.HP, 10) || 0) - wound;   // same room, you didn't flee -> it strikes
      if (hp <= 0) { E.HP = '0'; stalkerDeath(ctx, st, 'The ' + st.name + ' runs you down in the dark. The hunt ends with you.'); return 0; }
      E.HP = String(hp); NS.state.emit();
      ctx.io.write('\n\x1b[1;31mThe ' + st.name + ' lunges and rakes you for ' + wound + '!\x1b[0m  HP now ' + hp + '.  Flee ( \x1b[1;33mcd\x1b[0m ) or fight ( \x1b[1;33m./prowler\x1b[0m ).\n');
      return 0;
    }
    if (sub === 'fight') { return stalkerFight(ctx, st); }
    return 1;
  }

  // ── R54: dev / cheat console (hidden bq-* hook, for testing the system) ──
  // Enabled by  ?dev=1  (main.js) or  bq-cheat on . Touches session/vfs directly.
  // R140: the bq-cheat subcommands, and for the ones with a CONSTRAINED argument
  // the legal values - sourced from the very tables the cheat acts on. Shared by
  // cheatB (lists the choices on a missing/bad arg), `man bq-cheat`, and the
  // dev-only TAB completer, so all three stay in sync.
  var CHEAT_SUBS = ['god', 'heal', 'noclip', 'sudoer', 'mastery', 'hp', 'maxhp', 'atk', 'ac',
    'gold', 'xp', 'lvl', 'give', 'equip', 'learn', 'learnall', 'tp', 'reveal', 'fullmap', 'win', 'on', 'off', 'help'];
  function cheatGearNames(slot) {
    var G = NS.generator || {};
    var t = slot === 'armor' ? G.ARMORS : slot === 'shield' ? G.SHIELDS : G.WEAPONS;
    return (t || []).map(function (x) { return x.n; });
  }
  function cheatChoices(sub, arg1) {
    var G = NS.generator || {};
    function nm(t) { return (t || []).map(function (x) { return x.n; }); }
    switch (sub) {
      case 'give': return nm(G.WEAPONS).concat(nm(G.ARMORS), nm(G.SHIELDS), nm(G.MAGIC_ITEMS),
        Object.keys(GEM_VALUE).filter(function (g) { return g !== 'gem'; }), ['amulet']).sort();
      case 'learn': return allSpells();
      case 'win': return ['amulet', 'boss', 'secret', 'totality', 'bossrush'];
      case 'mastery': return ['on', 'off'];
      case 'equip': return arg1 ? cheatGearNames(arg1) : ['weapon', 'armor', 'shield'];
      case 'tp': return (NS.game && NS.game.discoveredList) ? NS.game.discoveredList().slice().sort() : [];
      default: return null;   // a numeric / free-form / no-arg subcommand
    }
  }
  // print a constrained subcommand's legal values, bright-yellow (the typeable colour).
  function cheatListArgs(ctx, sub, arg1) {
    var list = cheatChoices(sub, arg1);
    if (!list || !list.length) return;
    var what = (sub === 'equip' && !arg1) ? 'slot' : sub === 'tp' ? 'room' : sub === 'win' ? 'ending' : sub === 'learn' ? 'spell' : 'item';
    ctx.io.write('\x1b[1;35m[cheat]\x1b[0m  bq-cheat ' + sub + (arg1 ? ' ' + arg1 : '') + '  takes a ' + what + ':\n  ' +
      list.map(function (c) { return '\x1b[1;33m' + c + '\x1b[0m'; }).join('  ') + '\n');
  }
  function cheatB(ctx, args) {
    var S = NS.state.session, E = S.env, sub = (args[0] || 'help').toLowerCase(), n = args[1];
    function ok(m) { ctx.io.write('\x1b[1;35m[cheat]\x1b[0m ' + m + '\n'); }
    if (sub === 'on') { S.dev = true; ok('dev mode ON.  bq-cheat help  lists the console.'); return 0; }
    if (sub === 'off') { S.dev = false; ok('dev mode OFF.'); return 0; }
    if (sub === 'help') {
      if (!S.dev) ok('dev mode is OFF - enable with  bq-cheat on  (or load the page with  ?dev=1 ).');
      ctx.io.write('\x1b[1;35m-- bq-cheat console --\x1b[0m  (full page:  man bq-cheat )\n' +
        '  god | heal | noclip | sudoer | mastery on|off\n' +
        '  hp <n> | maxhp <n> | atk <n> | ac <n> | gold <n> | xp <n> | lvl <n>\n' +
        '  give <item> | equip weapon|armor|shield <name> <args...> | learn <spell> | learnall\n' +
        '  tp <path> | reveal | fullmap | win amulet|boss|secret|totality\n');
      return 0;
    }
    if (!S.dev) { ctx.io.writeErr('bq-cheat: dev mode is off (bq-cheat on, or ?dev=1).\n'); return 1; }
    switch (sub) {
      case 'god': S.god = !S.god; if (S.god) E.HP = E.MAXHP; NS.state.emit(); ok('god mode ' + (S.god ? 'ON (invulnerable)' : 'OFF') + '.'); break;
      case 'heal': E.HP = E.MAXHP; NS.state.emit(); ok('healed to ' + E.MAXHP + '.'); break;
      case 'hp': E.HP = String(n); NS.state.emit(); ok('HP = ' + n); break;
      case 'maxhp': E.MAXHP = String(n); NS.state.emit(); ok('MAXHP = ' + n); break;
      case 'atk': E.ATK = String(n); NS.state.emit(); ok('ATK = ' + n); break;
      case 'ac': E.AC = String(n); NS.state.emit(); ok('AC = ' + n); break;
      case 'gold': E.GOLD = String(n); NS.state.emit(); ok('GOLD = ' + n); break;
      case 'xp': xpB(ctx, [String(n || 0)]); break;     // adds XP + levels up
      case 'lvl': { var l = parseInt(n, 10) || 1; E.LVL = String(l); E.ATK = String(l - 1); E.MAXHP = String(10 + (l - 1) * 10); E.HP = E.MAXHP; NS.state.emit(); ok('Level = ' + l + ' (ATK +' + (l - 1) + ', MAXHP ' + E.MAXHP + ')'); break; }
      case 'give': if (!n) { cheatListArgs(ctx, 'give'); return 1; } if (!NS.state.hasItem(n)) E.I = n + ',' + (E.I || ''); NS.state.emit(); ok('gave  ' + n); break;
      case 'equip': { var eslot = args[1]; if (cheatChoices('equip').indexOf(eslot) < 0) { cheatListArgs(ctx, 'equip'); return 1; } if (!args[2]) { cheatListArgs(ctx, 'equip', eslot); return 1; } equipB(ctx, args.slice(1)); break; }
      case 'learn': if (!n) { cheatListArgs(ctx, 'learn'); return 1; } learnB(ctx, [n]); ok('learned  ' + n); break;
      case 'learnall': { var all = allSpells(), sp = S.spells || (S.spells = {}); all.forEach(function (s) { sp[s] = true; }); NS.state.emit(); ok('learned ALL ' + all.length + ' spells.'); break; }
      case 'tp': { if (!n) { cheatListArgs(ctx, 'tp'); return 1; } var r = NS.vfs.resolve(n, { cwd: S.cwd }); if (!r.ok || !NS.vfs.isDir(r.node)) { ctx.io.writeErr('bq-cheat: no such room: ' + n + '\n'); cheatListArgs(ctx, 'tp'); return 1; } NS.state.setCwd(NS.vfs.pathOf(r.parts)); if (NS.game && NS.game.visit) NS.game.visit(S.cwd); ok('warped to  ' + S.cwd); break; }
      case 'reveal': { var c = 0; (function walk(node, path) { if (!node || node.type !== 'dir') return; if (NS.game && NS.game.visit) { NS.game.visit(path || '/'); c++; } for (var k in node.children) walk(node.children[k], (path === '/' ? '' : path) + '/' + k); })(NS.vfs.getRoot(), '/'); NS.state.emit(); ok('revealed ' + c + ' rooms on the map.'); break; }
      case 'fullmap': S.fullmap = !S.fullmap; NS.state.emit(); ok('full-map view ' + (S.fullmap ? 'ON (whole tree; unvisited rooms gray)' : 'OFF') + '.'); break;
      case 'win': if (cheatChoices('win').indexOf(n) < 0) { cheatListArgs(ctx, 'win'); return 1; } if (NS.menu && NS.menu.showWin) NS.menu.showWin(n); break;
      case 'noclip': S.noclip = !S.noclip; ok('noclip (ignore permissions) ' + (S.noclip ? 'ON' : 'OFF') + '.'); break;
      case 'sudoer': S.sudoer = true; ok('granted sudoer (you may  sudo ).'); break;
      case 'mastery': { var mn = String(n || '').toLowerCase(); if (mn !== 'on' && mn !== 'off' && n !== '1' && n !== '0') { cheatListArgs(ctx, 'mastery'); return 1; } var want = mn === 'on' || n === '1'; if (NS.game && NS.game.isMastery && NS.game.toggleMastery && NS.game.isMastery() !== want) NS.game.toggleMastery(); ok('Spell Mastery ' + (want ? 'ON' : 'OFF') + '.'); break; }
      default: ctx.io.writeErr('bq-cheat: unknown subcommand "' + sub + '" (try  bq-cheat help ).\n'); return 1;
    }
    return 0;
  }

  // D1: background-job builtins. `jobs` lists running `&` jobs; `wait` blocks
  // until they all finish.
  function jobsB(ctx) {
    var jobs = (NS.interpreter && NS.interpreter.listJobs) ? NS.interpreter.listJobs() : [];
    jobs.forEach(function (j) { ctx.io.write('[' + j.id + ']+  Running\n'); });
    return 0;
  }
  async function waitB(ctx) {
    if (NS.interpreter && NS.interpreter.waitJobs) await NS.interpreter.waitJobs();
    return 0;
  }

  // R93: the Infiltrator's signature move. `steal <thing>` picks the permission
  // lock on a sealed FILE you can see but cannot open (e.g. a respawn's
  // strongbox) - a roll, sharpened slightly by level. Success runs the loot
  // script (granting its prize, past the perm gate); a botched pick wounds you.
  // Never works on a directory (you can never steal a whole room).
  async function stealB(ctx, args) {
    var S = NS.state.session;
    if (!S.infiltrator) { ctx.io.write('Your fingers lack the training. Only an \x1b[1mInfiltrator\x1b[0m can pick a lock - choose that class on New Quest.\n'); return 1; }
    var target = args[0];
    if (!target) { ctx.io.write('Steal what? Name a sealed thing you can SEE ( ls ) but cannot open.\n'); return 0; }
    var r = NS.vfs.resolve(target, { cwd: S.cwd, followFinal: true });
    if (!r.ok) { ctx.io.write('steal: ' + target + ': there is no such thing within reach.\n'); return 1; }
    if (NS.vfs.isDir(r.node)) { ctx.io.write('You cannot pocket a whole room - only a sealed item inside it.\n'); return 1; }
    if (NS.vfs.canAccess(r.node, 'x', S.user) || NS.vfs.canAccess(r.node, 'r', S.user)) {
      ctx.io.write('The ' + target + ' is not even locked - open it the honest way ( \x1b[1;33m./' + target + '\x1b[0m or \x1b[1;33mcat ' + target + '\x1b[0m ).\n');
      return 0;
    }
    var lvl = parseInt(ctx.env.LVL, 10) || 1;
    var chance = Math.min(0.85, 0.55 + lvl * 0.03);                 // a thief's fingers sharpen with level
    if (NS.util.randomInt(100) < Math.round(chance * 100)) {
      ctx.io.write('\x1b[1;33mYou ghost the lock and palm it clean...\x1b[0m\n');
      await NS.interpreter.runScriptContent(r.node.content || '', ctx, target, []);   // the loot script runs, past the perm gate
      NS.state.emit();
      return 0;
    }
    var hp = parseInt(ctx.env.HP, 10) || 0, bite = 4 + NS.util.randomInt(4);
    ctx.env.HP = String(hp - bite);
    ctx.io.write('\x1b[1;31mThe lock bites back - a warding needle catches you for ' + bite + '!\x1b[0m  HP now ' + ctx.env.HP + '.\n');
    NS.state.emit();                                                // god mode clamps here
    if ((parseInt(ctx.env.HP, 10) || 0) <= 0 && NS.game && NS.game.reset) {
      NS.game.reset('\x1b[1;31mThe ward’s venom stops your heart. The dark claims you...\x1b[0m', false);
    }
    return 1;
  }

  var table = {
    cd: cd, pwd: pwd, export: exportB, unset: unsetB, set: setB, declare: declareB, local: declareB,
    jobs: jobsB, wait: waitB,
    alias: aliasB, unalias: unaliasB,
    echo: echo, printf: printf, read: readB,
    let: letB, exit: exitB, 'return': returnB, 'break': breakB, 'continue': continueB,
    'true': trueB, 'false': falseB, ':': colonB, shift: shiftB, source: sourceB, '.': sourceB,
    pushd: pushdB, popd: popdB, dirs: dirsB, type: typeB, whoami: whoami, groups: groupsB, su: suB, sudo: sudoB,
    clear: clearB, help: helpB, test: testB, '[': testB, history: historyB, drink: drinkB, hint: hintB, steal: stealB,
    equip: equipItemB, wield: equipItemB, wear: equipItemB,   // swap to a weapon/armor/shield you already carry
    ssh: sshB, logout: logoutB,   // R82: SSH portals (travel to a themed realm and back)
    'bq-courier': function (ctx) { return (NS.game && NS.game.fetchQuestAct) ? NS.game.fetchQuestAct(ctx) : 0; },   // R103: fetch-quest courier
    'bq-zombie': function (ctx, args) {   // R99 v2: register the zombie as a defunct PROCESS (reaped by kill -9)
      if (args[0] === 'wake' && NS.coreutils && NS.coreutils.procs) {
        var p = NS.coreutils.procs();
        if (!p.some(function (x) { return x.pid === 6666; })) {
          p.push({ pid: 6666, user: ctx.env.USER || 'adventurer', cpu: 0.0, mem: 0.2, stat: 'Z', time: '0:00', cmd: '[zombie] <defunct>' });
        }
      }
      return 0;
    },
    status: statusB, quest: questB, bestiary: bestiaryB, spells: spellsB, grimoire: grimoireB,
    'bq-victory': victoryB, 'bq-reveal': revealB, 'bq-learn': learnB,
    'bq-xp': xpB, 'bq-equip': equipB, 'bq-feat': featB, 'bq-heighten': heightenB, 'bq-sudoer': sudoerB,
    'bq-join': joinB, 'bq-unlock': unlockB, 'bq-gear': gearB, 'bq-sell': sellB, 'bq-sellmenu': sellmenuB, 'bq-take': takeB, 'bq-enchant': enchantB, 'bq-autowait': autowaitB, 'bq-seen': seenB, 'bq-bossprep': bossprepB, 'bq-stalk': stalkerB, 'bq-cheat': cheatB,
    'bq-afflict': afflictB, 'bq-scroll': scrollB,
    'bq-deed': deedB,   // R73: record an assignment deed (puzzle/forge/relay/...)
    'bq-slot': slotB,   // R109: place/clear an item in a worn body slot (R110 magic items use this)
    'bq-checkpoint': checkpointB   // R148: save the run at the top of each fight round
  };

  NS.builtins = { table: table, evalCond: evalCond, cEscapes: cEscapes, shopRow: shopRow,
    fixedWares: fixedWares, recomputeAC: recomputeAC, recomputeAttack: recomputeAttack, weaponRanged: weaponRanged, slotSum: slotSum,   // R110/R133 (exported for game.js + tests)
    cheatSubs: CHEAT_SUBS, cheatChoices: cheatChoices };   // R140: shared with the dev-only TAB completer + man page
})(window.bashquest = window.bashquest || {});
