/*
 * Bashquest theme + accessibility prefs. Patterned on hotrack/src/menu.js.
 *
 * Dark Mode cycles ENE-style: Auto -> Dark -> Light -> Auto, shown on a
 * single menu row with a state pill. The first-run default is Light (user
 * 2026-10-09, matching Inflight); a stored choice of any of the three is
 * honoured. High-Visibility is a separate toggle.
 *
 * Only these two prefs persist to localStorage here; game state is re-seeded
 * on load, so every reload already yields a fresh dungeon (R147 may OFFER an
 * autosaved run over it, but never restores one without a click). On
 * Firefox we additionally honour the ECT "reload resets to defaults" rule by
 * clearing the prefs on boot so a fresh load looks like a fresh install.
 */
(function (NS) {
  'use strict';

  var TH_KEY = 'bashquest.theme';
  var HV_KEY = 'bashquest.hivis';
  var CB_KEY = 'bashquest.colorblind';   // R70
  var SND_KEY = 'bashquest.sound';        // R70
  var THEMES = ['auto', 'light', 'dark'];
  var LABELS = { auto: 'Auto', dark: 'Dark', light: 'Light' };
  var NEXT   = { auto: 'dark', dark: 'light', light: 'auto' };
  var DEFAULT_THEME = 'light';
  var currentTheme = DEFAULT_THEME;

  function refreshDarkBadge() {
    var el = document.querySelector('[data-role="bq-dark-state"]');
    if (el) el.textContent = LABELS[currentTheme] || LABELS[DEFAULT_THEME];
  }
  function applyTheme(mode) {
    if (THEMES.indexOf(mode) < 0) mode = DEFAULT_THEME;
    currentTheme = mode;
    document.documentElement.dataset.theme = mode;
    refreshDarkBadge();
  }
  function setTheme(mode) {
    applyTheme(mode);
    try { localStorage.setItem(TH_KEY, mode); } catch (e) {}
  }
  function cycleTheme() { setTheme(NEXT[currentTheme] || DEFAULT_THEME); }

  function hiVisOn() { return document.documentElement.classList.contains('hr-hivis'); }
  function applyHiVis(on) {
    document.documentElement.classList.toggle('hr-hivis', !!on);
    var st = document.querySelector('[data-role="bq-hivis-state"]');
    if (st) { st.textContent = on ? 'On' : 'Off'; st.classList.toggle('is-off', !on); }
  }
  function toggleHiVis() {
    var on = !hiVisOn();
    applyHiVis(on);
    try { localStorage.setItem(HV_KEY, on ? '1' : '0'); } catch (e) {}
  }

  // ── R70: colorblind-safe palette ────────────────────────────────────────
  // Toggles an `html.bq-cb` class; the terminal swaps to its Okabe-Ito SGR
  // palette (terminal.activePal reads NS.theme.colorblind()) and styles.css
  // recolours the HUD bars. Off by default; persisted.
  function colorblind() { return document.documentElement.classList.contains('bq-cb'); }
  function applyColorblind(on) {
    document.documentElement.classList.toggle('bq-cb', !!on);
    var st = document.querySelector('[data-role="bq-cb-state"]');
    if (st) { st.textContent = on ? 'On' : 'Off'; st.classList.toggle('is-off', !on); }
    if (NS.hud && NS.hud.render) NS.hud.render();
    // Already-rendered terminal output keeps its baked-in colours; the new
    // palette takes effect on the next command's output (combat, ls, ...).
  }
  function toggleColorblind() {
    var on = !colorblind(); applyColorblind(on);
    try { localStorage.setItem(CB_KEY, on ? '1' : '0'); } catch (e) {}
  }

  // ── R70: optional sound effects (Web Audio, no asset files) ──────────────
  // Short procedural tones for hit / heal / loot / level / win. Off by default;
  // persisted. The AudioContext is created lazily and resumed on first use
  // (browsers require a gesture, which the toggle itself provides).
  var soundEnabled = false, audioCtx = null;
  var TONES = {
    hit:   { f: [180], type: 'square',   dur: 0.12, gain: 0.16 },
    heal:  { f: [620, 820], type: 'sine', dur: 0.22, gain: 0.13 },
    loot:  { f: [880, 1175], type: 'triangle', dur: 0.16, gain: 0.13 },
    level: { f: [523, 659, 784], type: 'sine', dur: 0.42, gain: 0.16 },
    win:   { f: [523, 659, 784, 1047], type: 'sine', dur: 0.72, gain: 0.18 }
  };
  // R102: a short ENTRY CUE per theme - a distinct little motif played once when a
  // themed dungeon loads, so each world has its own voice. Keyed by THEME key.
  var THEME_CUES = {
    catacombs:  { f: [196, 147], type: 'sine', dur: 0.5, gain: 0.11 },
    greenwood:  { f: [392, 523, 659], type: 'triangle', dur: 0.5, gain: 0.11 },
    fey:        { f: [880, 1175, 1568], type: 'sine', dur: 0.5, gain: 0.09 },
    gothic:     { f: [294, 233, 175], type: 'sine', dur: 0.6, gain: 0.11 },
    hellscape:  { f: [110, 87, 73], type: 'sawtooth', dur: 0.6, gain: 0.11 },
    stacks:     { f: [523, 494, 440], type: 'sine', dur: 0.45, gain: 0.09 },
    starship:   { f: [440, 880, 587], type: 'square', dur: 0.45, gain: 0.09 },
    cloud:      { f: [660, 660, 990], type: 'square', dur: 0.45, gain: 0.08 },
    frostfell:  { f: [1047, 1319, 1568], type: 'sine', dur: 0.5, gain: 0.09 },
    necropolis: { f: [220, 277, 330], type: 'triangle', dur: 0.55, gain: 0.10 },
    clockwork:  { f: [330, 392, 330, 466], type: 'square', dur: 0.5, gain: 0.09 }
  };
  function audio() {
    if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; } }
    return audioCtx;
  }
  function soundOn() { return soundEnabled; }
  function playSpec(spec) {
    if (!soundEnabled || !spec) return;
    var c = audio(); if (!c) return;
    try { if (c.state === 'suspended') c.resume(); } catch (e) {}
    var now = c.currentTime, step = spec.dur / spec.f.length;
    spec.f.forEach(function (f, i) {
      var osc = c.createOscillator(), g = c.createGain(), t0 = now + i * step;
      osc.type = spec.type; osc.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(spec.gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + step);
      osc.connect(g); g.connect(c.destination);
      osc.start(t0); osc.stop(t0 + step + 0.03);
    });
  }
  function playSound(kind) { playSpec(TONES[kind]); }
  function playThemeCue(key) { playSpec(THEME_CUES[key]); }
  function applySound(on) {
    soundEnabled = !!on;
    var st = document.querySelector('[data-role="bq-sound-state"]');
    if (st) { st.textContent = on ? 'On' : 'Off'; st.classList.toggle('is-off', !on); }
  }
  function toggleSound() {
    applySound(!soundEnabled);
    try { localStorage.setItem(SND_KEY, soundEnabled ? '1' : '0'); } catch (e) {}
    if (soundEnabled) playSound('loot');   // a confirmation blip
  }

  function clearLocal() {
    try { localStorage.removeItem(TH_KEY); localStorage.removeItem(HV_KEY); localStorage.removeItem(CB_KEY); localStorage.removeItem(SND_KEY); } catch (e) {}
  }

  // ECT rule: a Firefox reload must reset to defaults (not Firefox's normal
  // form/pref restoration). We clear the persisted prefs on boot there.
  function resetFFDefaults() {
    if (!/Firefox\//.test(navigator.userAgent)) return;
    clearLocal();
  }

  function init() {
    resetFFDefaults();
    var t = null, v = null, cb = null, snd = null;
    try { t = localStorage.getItem(TH_KEY); v = localStorage.getItem(HV_KEY); cb = localStorage.getItem(CB_KEY); snd = localStorage.getItem(SND_KEY); } catch (e) {}
    applyTheme(THEMES.indexOf(t) >= 0 ? t : DEFAULT_THEME);
    applyHiVis(v === '1');
    applyColorblind(cb === '1');   // R70: colorblind defaults OFF
    applySound(snd !== '0');       // R70: sound defaults ON (off only if explicitly turned off)
  }

  // Re-sync the menu pills to current state (the menu is built AFTER init, so
  // its pills start at the static defaults; this reflects persisted prefs).
  function refreshBadges() {
    refreshDarkBadge();
    applyHiVis(hiVisOn());
    applyColorblind(colorblind());
    applySound(soundEnabled);
  }

  NS.theme = {
    init: init,
    cycleTheme: cycleTheme,
    toggleHiVis: toggleHiVis,
    toggleColorblind: toggleColorblind, colorblind: colorblind,   // R70
    toggleSound: toggleSound, soundOn: soundOn, playSound: playSound, playThemeCue: playThemeCue,   // R102
    refreshDarkBadge: refreshDarkBadge, refreshBadges: refreshBadges,
    theme: function () { return currentTheme; }, DEFAULT_THEME: DEFAULT_THEME,
    clearLocal: clearLocal
  };
})(window.bashquest = window.bashquest || {});
