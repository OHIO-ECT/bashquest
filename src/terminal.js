/*
 * Bashquest terminal - the REPL surface. Owns the output transcript, the
 * input line, command history (Up/Down), Tab completion, and the streamed
 * renderer that turns interpreter output (with ls's ANSI colour codes) into
 * themed spans. Also provides io.readLine(), which suspends a running script
 * until the player submits the next line - the mechanism behind `read`.
 */
(function (NS) {
  'use strict';
  var U = NS.util;

  var outEl, inputEl, promptEl, formEl, cliEl, mirrorEl;
  var history = [], histIdx = 0, pending = '';
  var running = false;
  var awaitingRead = null;     // resolver fn while a script is blocked on read
  var awaitingKey = null;      // R75: resolver fn while a pager (less/more) waits on ONE key
  var interruptReq = false;    // R: Ctrl+C pressed while a script runs (consumed by bq-autowait to stop auto-attack)
  var keyPromptEl = null;      // R75: the ephemeral pager status line, removed when a key arrives

  // ── streamed ANSI rendering ─────────────────────────────────────────
  // Ubuntu 24.04 GNOME-Terminal "Tango" palette. 0-7 normal, 8-15 bright.
  var SGR_PAL = [
    '#2E3436', '#CC0000', '#4E9A06', '#C4A000', '#3465A4', '#75507B', '#06989A', '#D3D7CF',
    '#555753', '#EF2929', '#8AE234', '#FCE94F', '#729FCF', '#AD7FA8', '#34E2E2', '#EEEEEC'
  ];
  // R70: a colorblind-safe palette (Okabe-Ito-derived). Only red/green are
  // remapped - red -> vermilion, green -> bluish-green - so combat's "your hit"
  // (green) and "the foe hits" (red) stay distinguishable, and exec-file green
  // stays clear of directory blue. Everything else keeps the Tango colour.
  var SGR_PAL_CB = [
    '#2E3436', '#D55E00', '#009E73', '#C4A000', '#3465A4', '#75507B', '#06989A', '#D3D7CF',
    '#555753', '#F07F43', '#2CC4A0', '#FCE94F', '#729FCF', '#AD7FA8', '#34E2E2', '#EEEEEC'
  ];
  function activePal() {
    return (NS.theme && NS.theme.colorblind && NS.theme.colorblind()) ? SGR_PAL_CB : SGR_PAL;
  }
  var CUBE = [0, 95, 135, 175, 215, 255];
  function color256(n) {
    if (n < 16) return { i: n };
    if (n < 232) { n -= 16; return { c: 'rgb(' + CUBE[Math.floor(n / 36) % 6] + ',' + CUBE[Math.floor(n / 6) % 6] + ',' + CUBE[n % 6] + ')' }; }
    var c = 8 + (n - 232) * 10; return { c: 'rgb(' + c + ',' + c + ',' + c + ')' };
  }

  function freshSGR() { return { fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, strike: false, inverse: false }; }

  // R5: backspace erase against already-rendered output (countdown effects).
  // Walks back from the live CLI line through trailing inline spans, never
  // across a newline or into a block (command-echo) line.
  function eraseRendered(n) {
    while (n > 0) {
      var node = cliEl.previousSibling;
      if (!node) return;
      if (node.nodeType === 1 && node.tagName === 'DIV') return;   // echo line: stop
      var t = node.textContent || '';
      if (!t) { outEl.removeChild(node); continue; }
      var avail = t.length - 1 - t.lastIndexOf('\n');               // chars after last newline
      if (avail <= 0) return;
      var take = Math.min(n, avail);
      node.textContent = t.slice(0, t.length - take);
      n -= take;
    }
  }

  function render(text, baseClass) {
    // R5: backspace support. Collapse char+\b pairs inside this chunk
    // (newlines are never erased), apply leading \b against rendered
    // output, then drop any stragglers.
    text = String(text);
    if (text.indexOf('\x08') >= 0) {
      var prev;
      do { prev = text; text = text.replace(/[^\x08\n]\x08/g, ''); } while (text !== prev);
      var lead = /^\x08+/.exec(text);
      if (lead) { eraseRendered(lead[0].length); text = text.slice(lead[0].length); }
      text = text.replace(/\x08/g, '');
    }
    // CSI = ESC [ params intermediates final. We act on the SGR ('m') final
    // byte and silently swallow any other CSI (cursor moves, erases, ...).
    var re = /\x1b\[([0-9;]*)([ -\/]*[@-~])/g;
    var html = '', last = 0, m, st = freshSGR();

    // Resolve a colour token { i } / { c } to CSS. Bold brightens the eight
    // normal foreground colours, matching GNOME Terminal's default.
    function resolve(tok, isFg) {
      if (!tok) return null;
      if (tok.c) return tok.c;
      var idx = tok.i;
      if (isFg && st.bold && idx < 8) idx += 8;
      return activePal()[idx];
    }
    function spanFor(s) {
      s = s.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');   // strip control bytes (keep \t, \n)
      if (!s) return '';
      var fg = resolve(st.fg, true), bg = resolve(st.bg, false);
      if (st.inverse) { var t = fg; fg = bg || 'var(--bq-term-bg)'; bg = t || 'var(--bq-term-fg)'; }
      var style = '';
      if (fg) style += 'color:' + fg + ';';
      if (bg) style += 'background:' + bg + ';';
      if (st.bold) style += 'font-weight:700;';
      if (st.dim) style += 'opacity:.65;';
      if (st.italic) style += 'font-style:italic;';
      var deco = []; if (st.underline) deco.push('underline'); if (st.strike) deco.push('line-through');
      if (deco.length) style += 'text-decoration:' + deco.join(' ') + ';';
      return '<span' + (baseClass ? ' class="' + baseClass + '"' : '') + (style ? ' style="' + style + '"' : '') + '>' + U.escapeHtml(s) + '</span>';
    }
    function applySGR(p) {
      var codes = (p === '') ? [0] : p.split(';').map(function (x) { return parseInt(x, 10) || 0; });
      for (var i = 0; i < codes.length; i++) {
        var n = codes[i];
        if (n === 0) st = freshSGR();
        else if (n === 1) st.bold = true;
        else if (n === 2) st.dim = true;
        else if (n === 3) st.italic = true;
        else if (n === 4) st.underline = true;
        else if (n === 7) st.inverse = true;
        else if (n === 9) st.strike = true;
        else if (n === 22) { st.bold = false; st.dim = false; }
        else if (n === 23) st.italic = false;
        else if (n === 24) st.underline = false;
        else if (n === 27) st.inverse = false;
        else if (n === 29) st.strike = false;
        else if (n >= 30 && n <= 37) st.fg = { i: n - 30 };
        else if (n === 38) { var r = read256(codes, i); st.fg = r.tok; i = r.i; }
        else if (n === 39) st.fg = null;
        else if (n >= 40 && n <= 47) st.bg = { i: n - 40 };
        else if (n === 48) { var r2 = read256(codes, i); st.bg = r2.tok; i = r2.i; }
        else if (n === 49) st.bg = null;
        else if (n >= 90 && n <= 97) st.fg = { i: 8 + (n - 90) };
        else if (n >= 100 && n <= 107) st.bg = { i: 8 + (n - 100) };
      }
    }
    function read256(codes, i) {
      if (codes[i + 1] === 5) return { tok: color256(codes[i + 2] || 0), i: i + 2 };
      if (codes[i + 1] === 2) return { tok: { c: 'rgb(' + (codes[i + 2] || 0) + ',' + (codes[i + 3] || 0) + ',' + (codes[i + 4] || 0) + ')' }, i: i + 4 };
      return { tok: null, i: i };
    }

    while ((m = re.exec(text))) {
      html += spanFor(text.slice(last, m.index));
      last = re.lastIndex;
      if (m[2] === 'm') applySGR(m[1]);
    }
    html += spanFor(text.slice(last));
    cliEl.insertAdjacentHTML('beforebegin', html);   // output flows in ABOVE the live input line
    scrollToEnd();
  }
  function scrollToEnd() { outEl.scrollTop = outEl.scrollHeight; }

  // ── live countdown (the shop's rotating-stock timer) ──────────────────
  // A managed element whose text re-computes every tick WHILE a script is
  // blocked on read (awaitingRead) - so the shop's "Rotating Stock: M:SS"
  // counts down on its own. It freezes the moment the player gives input (the
  // read resolves) and a fresh one is registered on the next menu redraw.
  var liveTimer = null, liveInterval = null;
  function stopLiveTimer() { liveTimer = null; if (liveInterval) { clearInterval(liveInterval); liveInterval = null; } }
  function tickLiveTimer() {
    if (!liveTimer) { stopLiveTimer(); return; }
    if (!liveTimer.el.isConnected) { stopLiveTimer(); return; }
    if (awaitingRead) liveTimer.el.textContent = liveTimer.fn();   // only ticks while the prompt waits
  }
  function liveCountdown(fn) {
    var span = document.createElement('span');
    span.className = 'bq-sys';
    span.style.color = '#8AE234';                  // Tango bright green
    span.textContent = fn();
    outEl.insertBefore(span, cliEl);
    outEl.insertBefore(document.createTextNode('\n'), cliEl);
    liveTimer = { el: span, fn: fn };
    if (!liveInterval) liveInterval = setInterval(tickLiveTimer, 500);
    scrollToEnd();
  }

  var io = {
    isTTY: true,                                      // ls --color=auto etc. colour only at the prompt
    write: function (s) { render(String(s), ''); },
    writeErr: function (s) { render(String(s), 'bq-stderr'); },
    readLine: function (prompt) {
      if (prompt) render(String(prompt), '');
      hidePrompt();                                   // hide the $ prompt mid-read
      return new Promise(function (resolve) { awaitingRead = resolve; });
    },
    // R75: suspend for ONE key (no echo) - the mechanism behind the less/more
    // pager. An optional reverse-video status line is shown as a managed element
    // that is removed the instant a key arrives (so the next page flows in clean).
    readKey: function (statusText) {
      if (statusText != null) {
        clearKeyPrompt();
        var span = document.createElement('span');
        span.className = 'bq-pager-prompt';
        span.style.background = 'var(--bq-term-fg, #D3D7CF)';
        span.style.color = 'var(--bq-term-bg, #300A24)';
        span.textContent = String(statusText);
        outEl.insertBefore(span, cliEl);
        keyPromptEl = span;
      }
      hidePrompt();
      return new Promise(function (resolve) { awaitingKey = resolve; });
    }
  };
  function clearKeyPrompt() { if (keyPromptEl) { if (keyPromptEl.parentNode) keyPromptEl.parentNode.removeChild(keyPromptEl); keyPromptEl = null; } }
  // Feed a key to a waiting pager (used by onKeyDown for real keystrokes, and by
  // the self-test to drive paging headlessly). Returns true if one was consumed.
  function sendKey(k) {
    if (!awaitingKey) return false;
    clearKeyPrompt();
    var r = awaitingKey; awaitingKey = null;
    r(String(k));
    return true;
  }

  // banners / system lines (used by game.js)
  function sys(s) { render(String(s) + '\n', 'bq-sys'); }
  function banner(s) { render(String(s), 'bq-banner'); }

  // ── prompt (Ubuntu default: user@host bold-green, path bold-blue) ─────
  function promptText() {
    var e = NS.state.session.env;
    return (e.USER || 'adventurer') + '@' + (e.HOSTNAME || 'catacombs') + ':' + U.tildeDisplay(NS.state.session.cwd) + '$ ';
  }
  function promptHtml() {
    var e = NS.state.session.env;
    var uh = (e.USER || 'adventurer') + '@' + (e.HOSTNAME || 'catacombs');
    var wd = U.tildeDisplay(NS.state.session.cwd);
    // when Spell Mastery is OFF, flag it in red at the head of the prompt
    var sm = NS.state.session.gated ? '' : '<span class="bq-pr-smoff">(SM-Off) </span>';
    return sm +
           '<span class="bq-pr-uh">' + U.escapeHtml(uh) + '</span>' +
           '<span class="bq-pr-c">:</span>' +
           '<span class="bq-pr-wd">' + U.escapeHtml(wd) + '</span>' +
           '<span class="bq-pr-c">$ </span>';
  }
  function refreshPrompt() { promptEl.innerHTML = promptHtml(); }
  function hidePrompt() { promptEl.innerHTML = ''; }

  function echoCommand(line) {
    cliEl.insertAdjacentHTML('beforebegin', '<div class="bq-echo">' + promptHtml() + U.escapeHtml(line) + '</div>');
    scrollToEnd();
  }

  // The block cursor: a transparent <input> captures keys while the mirror
  // span renders the typed text with a reverse-video block at the caret.
  function updateMirror() {
    if (!mirrorEl || !inputEl) return;
    var v = inputEl.value;
    var pos = inputEl.selectionStart;
    if (pos == null || pos < 0) pos = v.length;
    var before = v.slice(0, pos), at = v.slice(pos, pos + 1), after = v.slice(pos + 1);
    mirrorEl.innerHTML = U.escapeHtml(before) +
      '<span class="bq-cursor">' + (at ? U.escapeHtml(at) : ' ') + '</span>' +
      U.escapeHtml(after);
  }

  // Resting at the entrance: pressing Enter on a blank line recovers 1 HP,
  // rate-limited to 1 HP/second (spamming Enter won't heal faster), capped at
  // $MAXHP. Only in the safe home room (~/entrance), not mid-dungeon.
  var lastRest = 0;
  function restHeal() {
    // R44: the safe home is the dungeon entrance - which moves under ~/ in
    // Totality Mode - so ask the game where it is rather than hardcoding it.
    var home = (NS.game && NS.game.homeRoom) ? NS.game.homeRoom() : NS.state.ENTRANCE;
    if (NS.state.session.cwd !== home) return;
    var hp = NS.state.hp(), max = parseInt(NS.state.session.env.MAXHP, 10) || 0;
    if (hp == null || max <= 0 || hp >= max) return;
    var now = Date.now();
    if (now - lastRest < 1000) return;              // rate limit: 1 HP/sec
    lastRest = now;
    NS.state.session.env.HP = String(hp + 1);
    NS.state.emit();
    sys('You rest at the entrance and recover 1 HP.  (' + (hp + 1) + '/' + max + ')');
  }

  // ── submit ──────────────────────────────────────────────────────────
  async function onSubmit(e) {
    if (e) e.preventDefault();
    if (awaitingKey) return;                          // R75: a pager owns the keyboard
    var val = inputEl.value;

    if (awaitingRead) {                               // feed a blocked `read`
      inputEl.value = ''; updateMirror();
      render(U.escapeHtml(val) + '\n', '');
      stopLiveTimer();                                // freeze the shop countdown on input
      var r = awaitingRead; awaitingRead = null;
      r(val);
      return;
    }
    if (running) return;

    inputEl.value = ''; updateMirror();
    echoCommand(val);
    if (val.trim() !== '') { history.push(val); }
    histIdx = history.length; pending = '';

    if (val.trim() === '') { restHeal(); refreshPrompt(); return; }

    // R117: while the guided tutorial is active, hold the player to the current
    // step - block any other command (with a nudge) before it can run.
    if (NS.game && NS.game.tutorialGate && !NS.game.tutorialGate(val)) {
      refreshPrompt(); if (NS.hud) NS.hud.render(); return;
    }

    interruptReq = false;        // a fresh command clears any stale Ctrl+C
    running = true;
    try { await NS.interpreter.runLine(val, io); }
    catch (err) { io.writeErr('bashquest: ' + (err && err.message || 'error') + '\n'); if (window.console) console.error(err); }
    running = false;
    if (NS.game && NS.game.tutorialStep) NS.game.tutorialStep(val);   // R67: advance the guided tutorial
    if (NS.state && NS.state.dedupeInventory) NS.state.dedupeInventory();   // R132: rename stacked duplicates (mace, mace.1, ...)
    if (!awaitingRead) refreshPrompt();
    if (NS.hud) NS.hud.render();
    if (NS.game && NS.game.noteCommand) NS.game.noteCommand();   // R147: autosave the finished command for Resume
  }

  // ── history + Tab ───────────────────────────────────────────────────
  function onKeyDown(e) {
    // R: Ctrl+C (or Cmd+C) while a SCRIPT is running requests an interrupt - the
    // auto-attack loop's `bq-autowait` consumes it and falls back to round-by-round.
    // Only intercepted while running, so normal copy still works at the prompt.
    if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C') && running) {
      interruptReq = true;
      e.preventDefault();
      return;
    }
    if (awaitingKey) {                                // R75: the pager consumes one key, no echo
      e.preventDefault();
      sendKey(e.key);
      return;
    }
    if (awaitingRead) return;                         // arrows/Tab pass through during read
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (histIdx === history.length) pending = inputEl.value;
      if (histIdx > 0) { histIdx--; inputEl.value = history[histIdx]; moveCaretEnd(); }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx < history.length) { histIdx++; inputEl.value = histIdx === history.length ? pending : history[histIdx]; moveCaretEnd(); }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      complete();
    }
  }
  function moveCaretEnd() { var v = inputEl.value; try { inputEl.setSelectionRange(v.length, v.length); } catch (e) {} updateMirror(); }

  function complete() {
    var val = inputEl.value;
    var mm = /(^|[\s=])([^\s=]*)$/.exec(val);
    var frag = mm ? mm[2] : val;
    var head = val.slice(0, val.length - frag.length);

    // R140: dev-only bq-cheat completion. bq-cheat is a hidden bq-* command, so it
    // (and its args) never complete normally; in dev mode, complete the subcommand
    // and its CONSTRAINED argument from the same registry the cheat itself uses
    // (NS.builtins.cheatSubs / cheatChoices), so the three stay in sync.
    if (NS.state.session.dev && NS.builtins && NS.builtins.cheatChoices && /^\s*bq-cheat(\s|$)/.test(val)) {
      var ht = head.trim().split(/\s+/);   // tokens BEFORE the fragment being typed
      var pool = null;
      if (ht.length === 1) pool = NS.builtins.cheatSubs;                                  // -> a subcommand
      else if (ht.length === 2) pool = NS.builtins.cheatChoices(ht[1]);                   // -> a constrained arg1 (or null)
      else if (ht.length === 3 && ht[1] === 'equip') pool = NS.builtins.cheatChoices('equip', ht[2]);   // -> the gear name for a slot
      if (pool && pool.length) {
        var hit = pool.filter(function (s) { return s.indexOf(frag) === 0; });
        if (hit.length === 1) { inputEl.value = head + hit[0] + ' '; moveCaretEnd(); return; }
        if (hit.length > 1) {
          var hpc = commonPrefix(hit);
          if (hpc.length > frag.length) inputEl.value = head + hpc;
          else { echoCommand(val); render(hit.join('   ') + '\n', 'bq-sys'); }
          moveCaretEnd(); return;
        }
        return;   // a constrained context with no match: don't fall through to filenames
      }
    }

    // R2: the FIRST word (no slash) is a COMMAND name - complete against
    // builtins, coreutils, aliases, and shell functions, like bash does.
    if (head.trim() === '' && frag !== '' && frag.indexOf('/') < 0) {
      var names = {};
      function addAll(o) { for (var k in o) if (k.indexOf('bq-') !== 0) names[k] = true; }
      if (NS.builtins) addAll(NS.builtins.table);
      if (NS.coreutils) addAll(NS.coreutils.table);
      addAll(NS.state.session.aliases || {});
      addAll(NS.state.session.funcs || {});
      var cmds = Object.keys(names).filter(function (n) { return n.indexOf(frag) === 0; }).sort();
      if (cmds.length === 1) { inputEl.value = head + cmds[0] + ' '; moveCaretEnd(); return; }
      if (cmds.length > 1) {
        var cpc = commonPrefix(cmds);
        if (cpc.length > frag.length) inputEl.value = head + cpc;
        else { echoCommand(val); render(cmds.join('   ') + '\n', 'bq-sys'); }
        moveCaretEnd(); return;
      }
      // no command matched: fall through to filename completion (./scripts)
    }

    // Pack-item completion (user 2026-06-13): equip/wield/wear/drink/sell take an
    // item from your BACKPACK ($I), so complete their argument from the pack, not
    // the room. (steal targets a sealed ROOM file, so it keeps filename completion.)
    var cmd0 = head.trim().split(/\s+/)[0] || '';
    var PACK_CMDS = { equip: 1, wield: 1, wear: 1, drink: 1, sell: 1, 'bq-sell': 1 };
    if (head.trim() !== '' && PACK_CMDS[cmd0] && frag.indexOf('/') < 0) {
      var pack = String(NS.state.session.env.I || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      var inv = pack.filter(function (n) { return n.indexOf(frag) === 0; });
      if (inv.length === 1) { inputEl.value = head + inv[0] + ' '; moveCaretEnd(); return; }
      if (inv.length > 1) {
        var ipc = commonPrefix(inv);
        if (ipc.length > frag.length) inputEl.value = head + ipc;
        else { echoCommand(val); render(inv.join('   ') + '\n', 'bq-sys'); }
        moveCaretEnd(); return;
      }
      // no pack item matched: fall through to filename completion
    }

    var slash = frag.lastIndexOf('/');
    var dirPart = slash >= 0 ? frag.slice(0, slash + 1) : '';
    var base = slash >= 0 ? frag.slice(slash + 1) : frag;
    var listing = NS.vfs.listDir(dirPart || '.', { cwd: NS.state.session.cwd });
    if (!listing.ok || !listing.entries) return;
    var cands = listing.entries.filter(function (en) {
      if (base.charAt(0) !== '.' && en.name.charAt(0) === '.') return false;
      return en.name.indexOf(base) === 0;
    });
    if (!cands.length) return;
    if (cands.length === 1) {
      var only = cands[0];
      var suffix = NS.vfs.isDir(only.node) ? '/' : ' ';
      inputEl.value = head + dirPart + only.name + suffix;
    } else {
      var cp = commonPrefix(cands.map(function (c) { return c.name; }));
      if (cp.length > base.length) inputEl.value = head + dirPart + cp;
      else { echoCommand(val); render(cands.map(function (c) { return c.name + (NS.vfs.isDir(c.node) ? '/' : ''); }).join('   ') + '\n', 'bq-sys'); }
    }
    moveCaretEnd();
  }
  function commonPrefix(arr) {
    if (!arr.length) return '';
    var p = arr[0];
    for (var i = 1; i < arr.length; i++) { while (arr[i].indexOf(p) !== 0) p = p.slice(0, -1); }
    return p;
  }

  // ── public ──────────────────────────────────────────────────────────
  // Clear the transcript but keep the live CLI line (the last child).
  function clear() { stopLiveTimer(); var n; while ((n = outEl.firstChild) && n !== cliEl) outEl.removeChild(n); scrollToEnd(); }
  function focus() { if (inputEl) inputEl.focus(); }

  function init() {
    outEl = document.getElementById('bq-output');
    inputEl = document.getElementById('bq-input');
    promptEl = document.getElementById('bq-prompt');
    cliEl = document.getElementById('bq-cli');
    mirrorEl = document.getElementById('bq-mirror');
    formEl = cliEl;
    formEl.addEventListener('submit', onSubmit);
    inputEl.addEventListener('keydown', onKeyDown);
    // keep the mirror/cursor synced with typing, caret moves, and selection
    ['input', 'keyup', 'click', 'select'].forEach(function (ev) { inputEl.addEventListener(ev, updateMirror); });
    inputEl.addEventListener('focus', function () { cliEl.classList.add('focused'); updateMirror(); });
    inputEl.addEventListener('blur', function () { cliEl.classList.remove('focused'); });
    // clicking anywhere in the terminal focuses the input (unless selecting text)
    document.getElementById('bq-terminal-pane').addEventListener('mouseup', function () {
      if (!String(window.getSelection())) focus();
    });
    refreshPrompt();
    updateMirror();
    focus();
  }

  function submit(line) { inputEl.value = line; return onSubmit(); }

  NS.terminal = {
    init: init, io: io, clear: clear, focus: focus, submit: submit,
    write: function (s) { io.write(s); }, writeErr: function (s) { io.writeErr(s); },
    sys: sys, banner: banner, refreshPrompt: refreshPrompt, liveCountdown: liveCountdown,
    sendKey: sendKey,                                      // R75: drive the less/more pager (also used by the self-test)
    takeInterrupt: function () { var i = interruptReq; interruptReq = false; return i; },   // R: consume a Ctrl+C (bq-autowait + the self-test)
    getHistory: function () { return history.slice(); },   // R23: for `history` + download
    setHistory: function (h) { history = (h || []).slice(); histIdx = history.length; pending = ''; },   // R147: a Resume restores it
    busy: function () { return running || !!awaitingRead || !!awaitingKey; },   // R147: a command (or its read/pager) is in flight
    // record a non-command marker in the history log (e.g. a Spell Mastery flip).
    // It is a `#` comment, so recalling + running it via Up/Down is a safe no-op.
    noteHistory: function (text) { history.push('# ' + String(text)); histIdx = history.length; }
  };
})(window.bashquest = window.bashquest || {});
