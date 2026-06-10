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

  var outEl, inputEl, promptEl, formEl;
  var history = [], histIdx = 0, pending = '';
  var running = false;
  var awaitingRead = null;     // resolver fn while a script is blocked on read

  // ── streamed rendering (ANSI SGR + HTML escape) ─────────────────────
  function render(text, baseClass) {
    var reEsc = /\x1b\[([0-9;]*)m/g;
    var html = '', last = 0, m;
    var color = null, bold = false;
    function cls() { return [baseClass, bold ? 'bq-ansi-b' : '', color || ''].filter(Boolean).join(' '); }
    function emit(s) {
      if (!s) return;
      s = s.replace(/\x08/g, '');                     // drop backspaces (anim deferred)
      html += '<span class="' + cls() + '">' + U.escapeHtml(s) + '</span>';
    }
    while ((m = reEsc.exec(text))) {
      emit(text.slice(last, m.index));
      last = reEsc.lastIndex;
      var codes = m[1].split(';').filter(function (s) { return s !== ''; });
      if (!codes.length) codes = ['0'];
      codes.forEach(function (c) {
        if (c === '0') { color = null; bold = false; }
        else if (c === '1') bold = true;
        else if (c === '31') color = 'bq-ansi-red';
        else if (c === '32') color = 'bq-ft-dir';
        else if (c === '33') color = 'bq-ft-exec';
        else if (c === '36') color = 'bq-ft-link';
      });
    }
    emit(text.slice(last));
    outEl.insertAdjacentHTML('beforeend', html);
    scrollToEnd();
  }
  function scrollToEnd() { outEl.scrollTop = outEl.scrollHeight; }

  var io = {
    isTTY: true,                                      // ls --color=auto etc. colour only at the prompt
    write: function (s) { render(String(s), ''); },
    writeErr: function (s) { render(String(s), 'bq-stderr'); },
    readLine: function (prompt) {
      if (prompt) render(String(prompt), '');
      setPrompt('');                                  // hide the $ prompt mid-read
      return new Promise(function (resolve) { awaitingRead = resolve; });
    }
  };

  // banners / system lines (used by game.js)
  function sys(s) { render(String(s) + '\n', 'bq-sys'); }
  function banner(s) { render(String(s), 'bq-banner'); }

  // ── prompt ──────────────────────────────────────────────────────────
  function promptText() {
    var u = NS.state.session.env.USER || 'adventurer';
    return u + ':' + U.tildeDisplay(NS.state.session.cwd) + '$ ';
  }
  function setPrompt(text) { promptEl.textContent = (text == null) ? promptText() : text; }
  function refreshPrompt() { setPrompt(promptText()); }

  function echoCommand(line) {
    var p = U.escapeHtml(promptText());
    outEl.insertAdjacentHTML('beforeend', '<div class="bq-echo"><span class="bq-prompt-echo">' + p + '</span>' + U.escapeHtml(line) + '</div>');
    scrollToEnd();
  }
  function echoRead(line) { render(U.escapeHtml ? line + '\n' : line + '\n', ''); }

  // ── submit ──────────────────────────────────────────────────────────
  async function onSubmit(e) {
    if (e) e.preventDefault();
    var val = inputEl.value;

    if (awaitingRead) {                               // feed a blocked `read`
      inputEl.value = '';
      render(U.escapeHtml(val) + '\n', '');
      var r = awaitingRead; awaitingRead = null;
      r(val);
      return;
    }
    if (running) return;

    inputEl.value = '';
    echoCommand(val);
    if (val.trim() !== '') { history.push(val); }
    histIdx = history.length; pending = '';

    if (val.trim() === '') { refreshPrompt(); return; }

    running = true;
    try { await NS.interpreter.runLine(val, io); }
    catch (err) { io.writeErr('bashquest: ' + (err && err.message || 'error') + '\n'); if (window.console) console.error(err); }
    running = false;
    if (!awaitingRead) refreshPrompt();
    if (NS.hud) NS.hud.render();
  }

  // ── history + Tab ───────────────────────────────────────────────────
  function onKeyDown(e) {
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
  function moveCaretEnd() { var v = inputEl.value; setTimeout(function () { inputEl.setSelectionRange(v.length, v.length); }, 0); }

  function complete() {
    var val = inputEl.value;
    var mm = /(^|[\s=])([^\s=]*)$/.exec(val);
    var frag = mm ? mm[2] : val;
    var head = val.slice(0, val.length - frag.length);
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
  function clear() { outEl.innerHTML = ''; }
  function focus() { if (inputEl) inputEl.focus(); }

  function init() {
    outEl = document.getElementById('bq-output');
    inputEl = document.getElementById('bq-input');
    promptEl = document.getElementById('bq-prompt');
    formEl = document.getElementById('bq-input-form');
    formEl.addEventListener('submit', onSubmit);
    inputEl.addEventListener('keydown', onKeyDown);
    // clicking anywhere in the terminal focuses the input (unless selecting text)
    document.getElementById('bq-terminal-pane').addEventListener('mouseup', function () {
      if (!String(window.getSelection())) focus();
    });
    refreshPrompt();
    focus();
  }

  function submit(line) { inputEl.value = line; return onSubmit(); }

  NS.terminal = {
    init: init, io: io, clear: clear, focus: focus, submit: submit,
    write: function (s) { io.write(s); }, writeErr: function (s) { io.writeErr(s); },
    sys: sys, banner: banner, refreshPrompt: refreshPrompt
  };
})(window.bashquest = window.bashquest || {});
