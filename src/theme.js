/*
 * Bashquest theme + accessibility prefs. Patterned on hotrack/src/menu.js.
 *
 * Dark Mode cycles ENE-style: Auto -> Dark -> Light -> Auto, shown on a
 * single menu row with a state pill. High-Visibility is a separate toggle.
 *
 * Only these two prefs persist to localStorage; game state is in-memory and
 * re-seeded on load, so every reload already yields a fresh dungeon. On
 * Firefox we additionally honour the ECT "reload resets to defaults" rule by
 * clearing the prefs on boot so a fresh load looks like a fresh install.
 */
(function (NS) {
  'use strict';

  var TH_KEY = 'bashquest.theme';
  var HV_KEY = 'bashquest.hivis';
  var THEMES = ['auto', 'light', 'dark'];
  var LABELS = { auto: 'Auto', dark: 'Dark', light: 'Light' };
  var NEXT   = { auto: 'dark', dark: 'light', light: 'auto' };
  var currentTheme = 'auto';

  function refreshDarkBadge() {
    var el = document.querySelector('[data-role="bq-dark-state"]');
    if (el) el.textContent = LABELS[currentTheme] || 'Auto';
  }
  function applyTheme(mode) {
    if (THEMES.indexOf(mode) < 0) mode = 'auto';
    currentTheme = mode;
    document.documentElement.dataset.theme = mode;
    refreshDarkBadge();
  }
  function setTheme(mode) {
    applyTheme(mode);
    try { localStorage.setItem(TH_KEY, mode); } catch (e) {}
  }
  function cycleTheme() { setTheme(NEXT[currentTheme] || 'auto'); }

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

  function clearLocal() {
    try { localStorage.removeItem(TH_KEY); localStorage.removeItem(HV_KEY); } catch (e) {}
  }

  // ECT rule: a Firefox reload must reset to defaults (not Firefox's normal
  // form/pref restoration). We clear the persisted prefs on boot there.
  function resetFFDefaults() {
    if (!/Firefox\//.test(navigator.userAgent)) return;
    clearLocal();
  }

  function init() {
    resetFFDefaults();
    var t = null, v = null;
    try { t = localStorage.getItem(TH_KEY); v = localStorage.getItem(HV_KEY); } catch (e) {}
    applyTheme(THEMES.indexOf(t) >= 0 ? t : 'auto');
    applyHiVis(v === '1');
  }

  NS.theme = {
    init: init,
    cycleTheme: cycleTheme,
    toggleHiVis: toggleHiVis,
    refreshDarkBadge: refreshDarkBadge,
    clearLocal: clearLocal
  };
})(window.bashquest = window.bashquest || {});
