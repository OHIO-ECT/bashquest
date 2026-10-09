/*
 * Bashquest self-test. Loaded by test/selftest.html (which mirrors index.html
 * plus this script). It waits for boot, drives the terminal exactly as a
 * player would, and writes a PASS/FAIL summary into #selftest-result so a
 * headless `--dump-dom` run can read it. Not part of the shipped app.
 */
(function () {
  'use strict';
  var NS = window.bashquest;
  // R147: start with no resume records, so a leftover from real play on this
  // origin cannot pop the boot Resume offer over the suite (this runs before boot).
  try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('bashquest.resume.') === 0) localStorage.removeItem(k); }); } catch (e) {}
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // transcript text only - exclude the live CLI line (now the last child of #bq-output)
  function outText() {
    var o = document.getElementById('bq-output'), t = '';
    for (var n = o.firstChild; n; n = n.nextSibling) { if (n.id === 'bq-cli') continue; t += (n.innerText || n.textContent || ''); }
    return t;
  }

  async function ready() {
    for (var i = 0; i < 300; i++) { if (NS.ready || NS.bootError) return; await delay(50); }
  }

  async function run() {
    await ready();
    var T = NS.terminal, S = NS.state, V = NS.vfs;
    var log = [];
    function check(name, cond) { log.push([name, !!cond]); }
    async function seg(cmd) { var b = outText().length; await T.submit(cmd); return outText().slice(b); }

    if (NS.bootError) { check('boot', false); return finish(log, 'BOOT ERROR: ' + NS.bootError); }
    check('boot', true);
    // boot default is a fresh RANDOM dungeon (the starter is via the menu)
    check('boot-random', NS.game.isRandom() && V.exists('/entrance/stairs', {}));
    check('boot-apprentice', NS.game.gameMode() === 'apprentice');   // boot defaults to the gentle mode
    check('codebox-boot', !document.getElementById('bq-code-box').hidden &&
      document.getElementById('bq-code-field').value === NS.game.code());
    NS.game.startStarter();          // swap to the original quest for the assertions below
    await delay(20);
    check('starter-loaded', !NS.game.isRandom() && V.exists('/entrance/cellar', {}));
    check('codebox-hidden-starter', document.getElementById('bq-code-box').hidden);
    check('start-hp-10', S.session.env.HP === '10' && S.hp() === 10);
    // R49(b): a new PC starts armed (dagger 1d6) and armored (leather, AC 12),
    // and the starting gear NOW sits in the backpack ($I) too (user 2026-06-14)
    // so it shows as equipped glowing chips and the inventory stays consistent.
    check('start-gear', S.session.env.WEAPON === 'dagger' && S.session.env.WDICE === '1' && S.session.env.WSIDES === '6' &&
      S.session.env.ARMOR === 'leather' && S.session.env.AC === '12' && S.session.env.I === 'dagger,leather');
    check('ubuntu-prompt', /adventurer@catacombs/.test(document.getElementById('bq-prompt').innerHTML) && /bq-pr-wd/.test(document.getElementById('bq-prompt').innerHTML));

    await T.submit('cat scroll.txt');
    check('entrance-scroll', /awaken/i.test(outText()));   // 'awaken' is in the scroll, not the prompt
    // R48: scroll commands marked with backticks become bright-yellow ANSI at
    // fetch (util.colorizeCmds); no raw backticks survive in the displayed text.
    var entSc = V.readFile('/entrance/scroll.txt', {});
    check('scroll-colorized', entSc.ok && /\x1b\[1;33mls\x1b\[0m/.test(entSc.content) && entSc.content.indexOf('`') < 0);

    // default `ll` alias (= ls -alh) is present from the start
    check('ll-registered', S.session.aliases.ll === 'ls -alh');   // mastery-aware: starter is non-SM -> ls -alh
    await T.submit('ll');
    check('ll-lists', /scroll/.test(outText()) && /cellar/.test(outText()));

    // GNU-faithful ls: long format, and piped ls is single-column (no colour)
    var sLong = await seg('ls -al');
    check('ls-long', /drwxr-xr-x/.test(sLong) && /-rw-r--r--/.test(sLong) && /total \d/.test(sLong));
    // piped ls is one-per-line; wc -l should equal the visible (non-dot) count
    var visN = V.listDir('/entrance', {}).entries.filter(function (e) { return e.name.charAt(0) !== '.'; }).length;
    var sPipe = await seg('ls | wc -l');
    check('ls-pipe-wc', new RegExp('(^|\\D)' + visN + '(\\D|$)').test(sPipe.replace('ls | wc -l', '')));

    // fuller SGR: attributes (bold/underline), 256-colour, and ls inline colour
    await T.submit('echo -e "\\e[1;4;35mglow\\e[0m \\e[38;5;208m256\\e[0m"');
    var html = document.getElementById('bq-output').innerHTML;
    check('sgr-attrs', /text-decoration:underline/.test(html) && /font-weight:700/.test(html) && /glow/.test(html));
    check('sgr-256-color', /color:rgb\(255,\s*135,\s*0\)/.test(html));
    check('ls-dir-blue', /color:#729fcf/i.test(html));   // Ubuntu dircolors: dirs bold-blue

    await T.submit('ls -F');
    check('ls-shows-cellar', /cellar\//.test(outText()));

    await T.submit('cd cellar');
    check('cwd-cellar', S.session.cwd === '/entrance/cellar');

    await T.submit('./treasure');
    check('amulet', S.hasItem('amulet'));
    check('loot-vanishes', !V.exists('/entrance/cellar/treasure', {}));   // R35: collected loot leaves the room

    await T.submit('echo $I');
    check('echo-I-amulet', /amulet/.test(outText()));

    await T.submit('cd armoury');
    await T.submit('./sword');
    check('sword', S.hasItem('sword'));

    // potion -> interactive read
    var pp = T.submit('./potion'); await delay(40);
    await T.submit('y'); await pp;
    check('hp-15', S.session.env.HP === '15');

    // statue combat (we have sword + HP); feed strikes until resolved.
    // Bump HP so a string of unlucky rolls can't trigger the game-over reset
    // mid-test (the fight stays winnable; this only removes RNG flakiness).
    await T.submit('cd chamber');
    await T.submit('export HP=999');
    await T.submit('export AC=99');                  // foe-hit fix: a foe needs MTOTAL >= $AC; at AC 99 it can NEVER reach us
    var sfStart = outText().length;
    var sf = T.submit('./statue'); await delay(40);
    for (var k = 0; k < 40; k++) {
      if (!V.exists('/entrance/cellar/armoury/chamber/statue', {})) break;
      if (S.hp() != null && S.hp() <= 0) break;
      await T.submit('500'); await delay(20);
    }
    await sf.catch(function () {});
    check('statue-defeated', V.exists('/entrance/cellar/armoury/chamber/rubble', {}) && !V.exists('/entrance/cellar/armoury/chamber/statue', {}));
    // R36: combat is d20-vs-AC with HP attrition; each round opens with a
    // labelled "You ... - Foe ..." status line (HP-first, readable layout).
    var sfText = outText().slice(sfStart);
    check('combat-d20', /d20=\d/.test(sfText) && /vs AC \d/.test(sfText) &&
      /You HP \d+\/\d+\s+AC \d+\s+Atk \+\d/.test(sfText) && /Stone Sentinel HP \d+\/\d+\s+AC \d+\s+Atk \+\d/.test(sfText));
    // the foe respects $AC on NORMAL rolls: at AC 99 every non-crit roll falls
    // short, so the foe MISSES (regression for the `-ge AC` -> `-ge $AC` fix - a
    // foe used to ALWAYS hit). A natural-20 crit still lands (it ignores AC), so
    // we no longer assert zero damage taken.
    check('combat-foe-respects-ac', /Stone Sentinel misses/.test(sfText));
    await T.submit('export AC=12');                  // restore the default AC for later assertions

    if (V.exists('/entrance/cellar/armoury/chamber/treasure', {})) {
      await T.submit('./treasure');
      // R34: the purse adds to the numeric $GOLD total, shown atop the Backpack
      check('gold-coins', (parseInt(S.session.env.GOLD, 10) || 0) >= 25 && /\bgp\b/.test(document.getElementById('bq-gold').innerHTML));
      var sGoldStat = await seg('status');
      check('status-gold', /Gold:\s+\d+ gp/.test(sGoldStat) && !V.exists('/entrance/cellar/armoury/chamber/treasure', {}));
    } else { check('gold-coins', false); check('status-gold', false); }

    // hidden scriptorium branch (revealed by the cellar treasure earlier)
    check('scriptorium-revealed', V.isDirPath('/entrance/cellar/scriptorium', {}));
    await T.submit('cd /entrance/cellar/scriptorium');
    await T.submit('find . -name key');
    check('find-key', /shelves\/dusty\/key/.test(outText()));
    var sGrep = await seg('grep -n rune runes scroll.txt');
    check('grep-multifile-prefix', /runes:\d+:/.test(sGrep) && /scroll\.txt:\d+:/.test(sGrep));
    await T.submit('cp shelves/dusty/key .');
    check('key-copied', V.exists('/entrance/cellar/scriptorium/key', {}));
    await T.submit('./lock');
    check('gem', S.hasItem('gem'));

    // ── R6: hidden Vault/Forge branch (cp, rm, mv) ──────────────────────
    await T.submit('cd /entrance');
    var sPlain = await seg('ls'), sAll = await seg('ls -a');
    check('vault-hidden', !/\.vault/.test(sPlain) && /\.vault/.test(sAll));   // ls -a reveals it
    await T.submit('cd .vault');
    await T.submit('cp orb socket-left');
    await T.submit('cp orb socket-right');
    await T.submit('./door');
    check('vault-door', V.exists('/entrance/.vault/socket-left', {}) && V.exists('/entrance/.vault/socket-right', {}));
    await T.submit('rm cracked-orb');
    await T.submit('mv rusted-blade anvil');
    await T.submit('./forge');
    check('vault-forge-blade', S.hasItem('blade') && !V.exists('/entrance/.vault/cracked-orb', {}));

    // ── R7: Garden branch - chapel altar (.bless) -> courtyard fountain ──
    await T.submit('cd /entrance/chapel');
    var altP = T.submit('./altar'); await delay(30); await T.submit('y'); await altP;
    check('altar-bless', V.exists('/entrance/chapel/.bless', {}) && !V.exists('/entrance/chapel/.curse', {}));
    await T.submit('cd courtyard');
    await T.submit('export HP=10');
    await T.submit('./fountain');
    check('fountain-heals', S.hp() === 15);

    // ── R11: portal puzzle - ln -s a doorway, the gate lstat-checks it ───
    await T.submit('ln -s aviary/hall portal');
    await T.submit('./gate');
    check('portal-link', V.isLinkPath('/entrance/chapel/courtyard/portal', {}) && S.hasItem('wayfarer'));

    // ── R9: library tome (read-loop + case, randomized pages) ───────────
    await T.submit('cd library');
    var tomeP = T.submit('./tome'); await delay(30);
    for (var tp = 0; tp < 3; tp++) { await T.submit(''); await delay(15); }
    await tomeP.catch(function () {});
    check('tome-lore', S.hasItem('lore'));

    // ── R10: copyable spells - cp mend into another room, cast it ───────
    await T.submit('cd /entrance/chapel/courtyard/aviary');
    await T.submit('export HP=8');
    await T.submit('cp ../library/mend .');
    await T.submit('./mend');
    check('spell-mend-copyable', S.hp() === 14 && V.exists('/entrance/chapel/courtyard/aviary/mend', {}));

    // ── R7: feed the griffon (touch a meal) ─────────────────────────────
    await T.submit('touch meal');
    await T.submit('./griffon');
    check('griffon-fed', S.hasItem('feather') && !V.exists('/entrance/chapel/courtyard/aviary/meal', {}));

    // ── R8: ranged duel in the high hall (distinct from the statue) ─────
    await T.submit('cd hall');
    await T.submit('export HP=999');
    var arP = T.submit('./socket-archer'); await delay(30);
    for (var ar = 0; ar < 80; ar++) {
      if (S.hasItem('quiver')) break;
      await T.submit('1'); await delay(8);
    }
    await arP.catch(function () {});
    check('archer-quiver', S.hasItem('quiver'));

    // ── R13: spire -> elevator (symlink) -> satellite deck assembly ─────
    await T.submit('cd /entrance/spire');
    check('spire-elevator-link', V.isLinkPath('/entrance/spire/elevator', {}));   // the lift is a symlink
    await T.submit('cd elevator');                          // points DOWN at the foyer initially
    check('elevator-down-foyer', S.session.cwd === '/entrance/spire/foyer');
    await T.submit('cd ..');
    await T.submit('./button');                             // flip UP: rewrites .direction, re-points the link
    check('button-flips-direction', V.readFile('/entrance/spire/.direction', {}).content.indexOf('up') === 0 &&
      V.resolve('/entrance/spire/elevator', { followFinal: false }).node.target === '.deck');
    await T.submit('cd elevator');                          // now climbs to the satellite deck (.deck)
    check('elevator-up-deck', S.session.cwd === '/entrance/spire/.deck');
    // decode the three base64 fragments, concatenate in order, verify by sha256
    await T.submit('base64 -d fragment-1 > payload');
    await T.submit('base64 -d fragment-2 >> payload');
    await T.submit('base64 -d fragment-3 >> payload');
    var sAsm = await seg('./assemble');
    check('deck-assembly', S.hasItem('star-chart') && /star-chart/.test(sAsm));
    // a WRONG payload is rejected (fingerprint mismatch), no reward
    await T.submit('export I=');                            // drop the chart to retest the failure path
    await T.submit('echo garbage > payload');
    var sBad = await seg('./assemble');
    check('deck-assembly-rejects', /fingerprint is wrong/.test(sBad) && !S.hasItem('star-chart'));

    // coreutils smoke: pipes, base64 round-trip, sed, sha256sum
    await T.submit('cd /entrance/cellar/scriptorium');
    await T.submit('echo hello | base64 | base64 -d');
    check('base64-roundtrip', /hello/.test(outText()));
    await T.submit('echo abc | sed s/b/X/');
    check('sed-subst', /aXc/.test(outText()));
    await T.submit('echo -n abc | sha256sum');
    check('sha256', /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/.test(outText()));

    // ── D1: backgrounded jobs (`cmd &`, jobs, wait) ─────────────────────
    var bBg = outText().length;
    await T.submit('sleep 1 &');                         // returns at once (does NOT block 1s)
    check('bg-nonblocking', /started in the background/.test(outText().slice(bBg)));
    var sJobs = await seg('jobs');                       // the sleep is still running
    check('bg-jobs', /\[\d+\].*Running/.test(sJobs));
    await T.submit('wait');                              // block until the job finishes
    check('bg-wait-done', /\]\+  Done/.test(outText()) && NS.interpreter.listJobs().length === 0);
    // a backgrounded export does NOT leak (subshell), proving isolation
    await T.submit('unset BGV'); await T.submit('export BGV=1 &'); await T.submit('wait');
    check('bg-subshell-isolated', !S.session.env.BGV);

    // $SHELL game-over reset
    await T.submit('cd ..');
    await T.submit('export PROBE=zzz');
    await T.submit('/bin/bash');     // == $SHELL -> reset
    check('reset-entrance', S.session.cwd === '/entrance');
    check('reset-cleared-I', S.session.env.I === 'dagger,leather');   // loot wiped; only the re-granted starting gear remains
    check('reset-cleared-probe', !S.session.env.PROBE);
    check('reset-hp-10', S.session.env.HP === '10');
    check('ll-survives-reset', S.session.aliases.ll === 'ls -alh');   // non-SM starter -> ls -alh after reset

    // ── R18: procedurally-generated random dungeon ──────────────────────
    var gA = NS.generator.generate(99, { depth: 5 });
    var gB = NS.generator.generate(99, { depth: 5 });
    check('rand-deterministic', JSON.stringify(gA.entries) === JSON.stringify(gB.entries));
    // Custom allows a 1-level delve: the single room holds the amulet
    var g1 = NS.generator.generate(5, { depth: 1 });
    check('rand-depth-1', g1.meta.depth === 1 && g1.entries.some(function (e) {
      return /^\/entrance\/[^\/]+\/amulet$/.test(e.path) && e.exec;
    }));

    // R25: branchiness scales with the `branch` knob. Count the most non-vault
    // dir children any single room has (a fork). branch:0 stays linear (max 1);
    // a high branch produces at least one real fork (max >= 2).
    function maxFanout(entries) {
      var kids = {};
      entries.forEach(function (e) {
        if (e.type === 'dir' && !/\/(vault|cache|strongroom|rift|arena|\.shrine|foyer|\.deck|crucible)$/.test(e.path)) {   // R31 trial + R12/R21 endgame sub-rooms excluded
          var parent = e.path.slice(0, e.path.lastIndexOf('/')) || '/';
          kids[parent] = (kids[parent] || 0) + 1;
        }
      });
      var m = 0; for (var k in kids) if (kids[k] > m) m = kids[k];
      return m;
    }
    check('branch-linear', maxFanout(NS.generator.generate(7, { depth: 8, branch: 0 }).entries) === 1);
    check('branch-forky', maxFanout(NS.generator.generate(7, { depth: 8, branch: 0.9 }).entries) >= 2);

    // R25: forks skew DEEPER. Over several seeds, the deep half of the dungeon
    // accumulates more (non-vault) branch rooms than the shallow half.
    function halfCounts(seed) {
      var g = NS.generator.generate(seed, { depth: 12, branch: 0.8 }), maxD = 0;
      var endgame = /\/(vault|cache|strongroom|rift|arena|\.shrine|foyer|\.deck|crucible)$/;   // sub-rooms, not maze rooms
      g.entries.forEach(function (e) { if (e.type === 'dir' && !endgame.test(e.path)) { var d = e.path.split('/').length - 2; if (d > maxD) maxD = d; } });
      var shallow = 0, deep = 0, mid = maxD / 2;
      g.entries.forEach(function (e) {
        if (e.type !== 'dir' || /\/(vault|cache|strongroom|rift|arena|\.shrine|foyer|\.deck|crucible)$/.test(e.path)) return;   // R31 trial + R12/R21 endgame excluded
        var d = e.path.split('/').length - 2;
        if (d <= 0) return;
        if (d <= mid) shallow++; else deep++;
      });
      return [shallow, deep];
    }
    var sh = 0, dp = 0;
    [3, 11, 21, 42, 99, 123].forEach(function (s) { var c = halfCounts(s); sh += c[0]; dp += c[1]; });
    check('fork-depth-weighted', dp > sh);

    // R26: breadcrumb hints in SOME rooms (not all), more often deeper, and a
    // true-path hint names the actual next room on the spine.
    var gh = NS.generator.generate(31, { depth: 12, branch: 0.6 });
    var hintEntries = gh.entries.filter(function (e) { return /\/hint$/.test(e.path); });
    var roomCount = gh.entries.filter(function (e) { return e.type === 'dir'; }).length;
    check('hint-some-not-all', hintEntries.length >= 1 && hintEntries.length < roomCount);
    function hintHalves(seed) {
      var g = NS.generator.generate(seed, { depth: 12, branch: 0.6 }), maxD = 0;
      g.entries.forEach(function (e) { if (e.type === 'dir') { var d = e.path.split('/').length - 2; if (d > maxD) maxD = d; } });
      var s2 = 0, d2 = 0, mid = maxD / 2;
      g.entries.forEach(function (e) { if (/\/hint$/.test(e.path)) { var d = e.path.split('/').length - 2; if (d <= mid) s2++; else d2++; } });
      return [s2, d2];
    }
    var hs = 0, hd = 0; [1, 7, 13, 29, 55, 88].forEach(function (s) { var c = hintHalves(s); hs += c[0]; hd += c[1]; });
    check('hint-depth-weighted', hd > hs);
    var spineNames = gh.meta.rooms, spath = '/entrance', breadcrumbOK = false;
    for (var hi = 0; hi < spineNames.length - 1; hi++) {
      spath = spath + '/' + spineNames[hi];
      var he = gh.entries.filter(function (e) { return e.path === spath + '/hint'; })[0];
      if (he && he.content.indexOf(spineNames[hi + 1]) >= 0) { breadcrumbOK = true; break; }
    }
    check('hint-breadcrumb-true', breadcrumbOK);

    NS.game.newRandom({ seed: 4242, depth: 6 });   // preset 'normal' -> branch 0.3 (a real maze)
    await delay(20);
    check('rand-entrance', V.exists('/entrance/stairs', {}) && V.exists('/entrance/scroll.txt', {}));
    check('rand-cwd', S.session.cwd === '/entrance');

    // the dungeon is now a maze, so SEARCH the tree for the amulet room
    function findAmulet(pp) {
      if (V.exists(pp + '/amulet', {})) return pp;
      var r = V.listDir(pp, {}); if (!r.ok) return null;
      var ds = r.entries.filter(function (e) { return V.isDir(e.node) && e.name.charAt(0) !== '.'; });
      for (var i = 0; i < ds.length; i++) { var f = findAmulet(pp + '/' + ds[i].name); if (f) return f; }
      return null;
    }
    var p = findAmulet('/entrance');
    check('rand-depth', !!p && (p.split('/').length - 2) === 6);   // amulet sits at the spine's bottom
    check('rand-amulet-at-bottom', !!p && V.exists(p + '/amulet', {}));

    var sEntr = await seg('cat scroll.txt');
    check('rand-entrance-scroll', /Amulet/.test(sEntr));

    // win path: take the amulet, climb back to the entrance, escape
    await T.submit('cd ' + p);
    await T.submit('./amulet');
    check('rand-amulet-taken', S.hasItem('amulet'));
    await T.submit('cd /entrance');
    var sWin = await seg('./stairs');
    check('rand-win', /ESCAPED THE DUNGEON|YOU WIN/.test(sWin));
    // winning pops the fireworks window: title, code + copy, ducky phrase, and
    // (R14) a final status summary + download/Totality/Close actions (no New
    // Quest button here - that only lives on the main menu)
    check('win-popup', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'You Escaped!' &&
      !!document.getElementById('bq-fireworks') &&
      document.getElementById('bq-win-code-field').value === NS.game.code() &&
      !!document.getElementById('bq-win-code-copy') &&
      /Ducky for the win!/.test(document.getElementById('bq-modal-body').innerHTML) &&
      !!document.querySelector('#bq-modal-body .bq-winpop-ducky img[src*="ducky"]'));
    check('win-summary', !!document.querySelector('#bq-modal-body .bq-win-summary') &&
      /Level/.test(document.getElementById('bq-modal-body').innerHTML) &&
      !document.querySelector('#bq-modal-body [data-act="new-game"]') &&
      !!document.querySelector('#bq-modal-body [data-act="win-image"]') &&
      !!document.querySelector('#bq-modal-body [data-act="win-history"]'));
    document.querySelector('#bq-modal [data-act="modal-close"]').click();

    // ── R12/R21: alternate endings - slay the pit boss, or the secret shrine ─
    NS.game.newRandom({ seed: 2025, preset: 'casual' });   // casual = shallow, quick
    await delay(20);
    var ap = findAmulet('/entrance');
    check('boss-generated', !!ap && V.exists(ap + '/rift/arena/pitboss', {}) && V.exists(ap + '/.shrine/commune', {}));
    // R12: descend the rift, gear up, and auto-attack the boss to a 'boss' win
    await T.submit('cd ' + ap + '/rift/arena');
    await T.submit('export HP=999'); await T.submit('export ATK=12');
    await T.submit('bq-equip weapon two-handed-sword 4 4 0 5');
    var bossP = T.submit('./pitboss'); await delay(40); await T.submit('auto');
    for (var bk = 0; bk < 400; bk++) {
      if (!V.exists(ap + '/rift/arena/pitboss', {})) break;
      if (S.hp() != null && S.hp() <= 0) break;
      await delay(25);
    }
    await bossP.catch(function () {});
    check('boss-win', V.exists(ap + '/rift/arena/carcass', {}) && !V.exists(ap + '/rift/arena/pitboss', {}) &&
      !document.getElementById('bq-modal').hidden && document.getElementById('bq-modal-title-text').textContent === 'The Pit Boss Falls!');
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    // R21: the hidden shrine -> a third, secret ending
    await T.submit('cd ' + ap + '/.shrine');
    await T.submit('./commune'); await delay(20);
    check('secret-win', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'The Hidden Path' &&
      /Hidden Path|understanding/.test(document.getElementById('bq-modal-body').innerHTML));
    document.querySelector('#bq-modal [data-act="modal-close"]').click();

    // ── R24/R27/R29: warden gate -> creds -> su -> locked treasure ──────
    NS.game.newRandom({ seed: 1234, preset: 'normal' });
    await delay(20);
    var gate = NS.game.gate();
    check('gate-exists', !!gate && !!gate.user && !!gate.pw);
    await T.submit('cd ' + gate.room);
    var sLock = await seg('./strongbox');
    check('treasure-locked', /Permission denied/.test(sLock) && !S.hasItem(gate.reward));
    // ls -l must tell the TRUTH: the strongbox is the guard's, mode rwx------
    var sLsl = await seg('ls -l');
    check('ls-l-locked', /-rwx------/.test(sLsl) && sLsl.indexOf(gate.user) >= 0);
    await T.submit('export HP=999');
    // R45: a fled foe KEEPS its wounds. Pretend the warden was beaten down to 3
    // HP, re-enter, and its first HP readout must resume at 3/10, not reset to
    // 10/10. Then RUN AWAY! once -- the warden is NOT defeated, it still stands.
    V.writeFile(gate.room + '/.hp-chmod-warden', '3', {});
    var b45 = outText().length;
    var flee = T.submit('./chmod-warden'); await delay(40);
    var firstRound = outText().slice(b45);
    await T.submit('run'); await flee.catch(function () {});
    check('combat-flee', V.exists(gate.room + '/chmod-warden', {}) && !V.exists(gate.room + '/carcass', {}));
    check('foe-keeps-damage', /Warden HP 3\/10\b/.test(firstRound) && V.exists(gate.room + '/.hp-chmod-warden', {}));
    // R47: defeat the warden via AUTO-ATTACK -- type `auto` once and the fight
    // resolves itself, no more input. (Also exercises warden victory + cleanup.)
    var wf = T.submit('./chmod-warden'); await delay(30);
    await T.submit('auto');
    for (var wk = 0; wk < 200; wk++) { if (V.exists(gate.room + '/carcass', {})) break; await delay(25); }
    await wf.catch(function () {});
    // victory clears the wound memory: carcass present, the per-creature .hp gone
    check('warden-defeated', V.exists(gate.room + '/carcass', {}) && !V.exists(gate.room + '/.hp-chmod-warden', {}));
    check('auto-attack', V.exists(gate.room + '/carcass', {}));   // it died with no further keypresses
    // the corpse is plain-text lore (cat carcass), NOT the runnable fight -- so
    // it cannot be re-run to re-farm XP/loot, and the live warden file is gone.
    var carcN = V.resolve(gate.room + '/carcass', {});
    var sCarc = await seg('cat carcass');
    check('carcass-inert', carcN.ok && carcN.node.type === 'file' && !carcN.node.exec &&
      /Chmod Warden/.test(sCarc) && !V.exists(gate.room + '/chmod-warden', {}));
    // R46: open the strongbox by RUNNING it as the guard (transient), not by
    // persistently becoming them. Wrong password -> no loot, still yourself.
    var suBad = T.submit('su ' + gate.user + ' ./strongbox'); await delay(30); await T.submit('nope'); await suBad;
    check('su-bad-pw', S.session.user === 'adventurer' && !S.hasItem(gate.reward));
    var xpBox = parseInt(S.session.env.XP, 10) || 0;        // strongbox grants XP for the su/perms flow
    var suRun = T.submit('su ' + gate.user + ' ./strongbox'); await delay(30); await T.submit(gate.pw); await suRun;
    check('su-runas-loot', S.hasItem(gate.reward) && !V.exists(gate.room + '/strongbox', {}) &&
      (parseInt(S.session.env.XP, 10) || 0) > xpBox);
    check('su-reverts', S.session.user === 'adventurer');   // ran AS them, did not BECOME them
    // plain `su <user>` still persistently becomes them (whoami confirms)
    var suP = T.submit('su ' + gate.user); await delay(30); await T.submit(gate.pw); await suP;
    var sWho = await seg('whoami');
    check('su-persistent', S.session.user === gate.user && sWho.indexOf(gate.user) >= 0);
    await T.submit('su adventurer');
    check('su-back', S.session.user === 'adventurer');

    // ── R39 XP/level + R37 weapons + R38 armor (equip + HUD stats) ──────
    await T.submit('export XP=0'); await T.submit('export LVL=1'); await T.submit('export ATK=0');
    await T.submit('export MAXHP=10'); await T.submit('export HP=10');
    await T.submit('bq-xp 100');                  // R49c curve: L2 at 100 XP
    check('xp-levelup', S.session.env.LVL === '2' && parseInt(S.session.env.MAXHP, 10) === 20 &&
      parseInt(S.session.env.ATK, 10) === 1 && parseInt(S.session.env.HP, 10) === 20);
    await T.submit('bq-xp 900');                  // total 1000 -> jump straight to level 5
    check('xp-multilevel', S.session.env.LVL === '5' && parseInt(S.session.env.ATK, 10) === 4);
    // R37: equip a weapon -> damage dice + to-hit land in env and status
    await T.submit('bq-equip weapon mace 2 4 1 0');
    check('equip-weapon', S.session.env.WEAPON === 'mace' && S.session.env.WDICE === '2' &&
      S.session.env.WSIDES === '4' && S.session.env.WBONUS === '1');
    var sStat = await seg('status');
    check('status-weapon', /Mace 2d4\+1/.test(sStat) && /Level:\s+5/.test(sStat) && /\+4 to hit/.test(sStat));
    // R38: armor + shield raise AC cumulatively over base 10
    await T.submit('bq-equip armor leather 2');
    check('equip-armor', parseInt(S.session.env.AC, 10) === 12 && S.session.env.ARMOR === 'leather');
    await T.submit('bq-equip shield shield 1');
    check('equip-shield', parseInt(S.session.env.AC, 10) === 13);
    // the HUD stat block reflects level / XP bar / weapon / AC
    var statsTxt = document.getElementById('bq-stats').textContent;
    check('hud-stats', /LVL/.test(statsTxt) && /XP/.test(statsTxt) && /Mace/.test(statsTxt) && /13/.test(statsTxt) &&
      !!document.querySelector('#bq-stats .bq-xp-fill'));
    // equipped gear gets a green glow in the backpack (the chip carries bq-chip-equipped)
    await T.submit('export I=mace,ruby');
    var ichips = document.querySelectorAll('#bq-inv .bq-chip');
    var maceChip = [].filter.call(ichips, function (c) { return /mace/.test(c.textContent); })[0];
    var rubyChip = [].filter.call(ichips, function (c) { return /ruby/.test(c.textContent); })[0];
    check('equipped-glow', !!maceChip && maceChip.classList.contains('bq-chip-equipped') &&
      !!rubyChip && !rubyChip.classList.contains('bq-chip-equipped'));

    // ── R28: find/tree/cat honour permissions on a locked directory ─────
    NS.vfs.mkdirp('/entrance/lockbox', {});
    NS.vfs.writeFile('/entrance/lockbox/secret', 'XYZZY', {});
    NS.vfs.chown('/entrance/lockbox', 'ghost', {});
    NS.vfs.chmod('/entrance/lockbox', 448, {});   // 0700: adventurer (other) gets nothing
    var sFind = await seg('find /entrance/lockbox -name secret');
    check('find-perm', /Permission denied/.test(sFind) && !/lockbox\/secret/.test(sFind));
    var sTree = await seg('tree /entrance/lockbox');
    check('tree-perm', /error opening dir/.test(sTree) && !/XYZZY/.test(sTree));
    var sCat = await seg('cat /entrance/lockbox/secret');
    check('cat-perm', /Permission denied/.test(sCat) && !/XYZZY/.test(sCat));

    // ── R31: group perms + the two trial-unlock methods ─────────────────
    await T.submit('cd /entrance');
    // (a) a chown-seal: a folder owned by a phantom at 0700 is unreachable
    // until a beaten trial hands it to you.
    NS.vfs.mkdirp('/entrance/seal-a', {}); NS.vfs.writeFile('/entrance/seal-a/loot', 'AAA', {});
    NS.vfs.chown('/entrance/seal-a', 'phantom', {}); NS.vfs.chmod('/entrance/seal-a', 448, {});   // 0700
    var sSealA = await seg('cd seal-a');
    check('seal-chown-locked', /Permission denied/.test(sSealA) && S.session.cwd === '/entrance');
    await T.submit('bq-unlock chown seal-a'); await T.submit('cd seal-a');
    check('seal-chown-opens', S.session.cwd === '/entrance/seal-a');
    await T.submit('cd /entrance');
    // (b) a guild-seal: a folder with ONLY group rwx (0070), opened by joining
    NS.vfs.mkdirp('/entrance/seal-b', {}); NS.vfs.writeFile('/entrance/seal-b/loot', 'BBB', {});
    NS.vfs.chown('/entrance/seal-b', 'phantom', {}); NS.vfs.chgrp('/entrance/seal-b', 'ironguild', {});
    NS.vfs.chmod('/entrance/seal-b', 56, {});   // 0070: group rwx, owner/other nothing
    var sSealB = await seg('cd seal-b');
    check('seal-guild-locked', /Permission denied/.test(sSealB));
    await T.submit('bq-join ironguild'); await T.submit('cd seal-b');
    check('seal-guild-opens', S.session.cwd === '/entrance/seal-b');
    var sGroups = (await seg('groups')).replace('groups', '');   // unglue echoed cmd from output
    check('groups-cmd', /\bironguild\b/.test(sGroups) && /\badventurer\b/.test(sGroups));
    await T.submit('cd /entrance');
    // the generator plants a multi-challenge trial: a guardian whose victory
    // runs an unlock hook, guarding a sealed sub-vault (owner/group locked).
    var trial = NS.generator.generate(77, { depth: 8, branch: 0.6 });
    var unlockFoe = trial.entries.filter(function (e) { return /bq-unlock chown|bq-join /.test(e.content || ''); });
    var sealedDir = trial.entries.filter(function (e) { return e.type === 'dir' && /\/(cache|strongroom)$/.test(e.path) && (e.owner || e.group); });
    check('trial-generated', unlockFoe.length >= 1 && sealedDir.length >= 1);

    // ── R13-style procedural relay/spire (button + elevator symlink + base64/sha256) ─
    var grelay = NS.generator.generate(55, { depth: 8, branch: 0.6 });
    var rbtn = grelay.entries.filter(function (e) { return /\/button$/.test(e.path) && /ln -s \.deck/.test(e.content || ''); })[0];
    var rasm = grelay.entries.filter(function (e) { return /\/\.deck\/assemble$/.test(e.path) && /sha256sum payload/.test(e.content || ''); })[0];
    check('relay-generated', !!rbtn && !!rasm);
    if (rbtn) {
      var spire = rbtn.path.slice(0, rbtn.path.lastIndexOf('/'));
      NS.game.newRandom({ seed: 55, depth: 8, branch: 0.6 });   // same seed+opts -> same dungeon as the structural gen
      await delay(20);
      await T.submit('cd ' + spire);
      await T.submit('cd elevator');                            // the lift starts pointing DOWN at the foyer
      check('relay-elevator-down', /\/foyer$/.test(S.session.cwd));
      await T.submit('cd ..');
      await T.submit('./button');                               // flip UP: rewrites .direction, re-points at .deck
      check('relay-button-flips', V.readFile(spire + '/.direction', {}).content.indexOf('up') === 0 &&
        V.resolve(spire + '/elevator', { followFinal: false }).node.target === '.deck');
      await T.submit('cd elevator');
      check('relay-deck-reached', /\/\.deck$/.test(S.session.cwd));
      await T.submit('base64 -d fragment-1 > payload');
      await T.submit('base64 -d fragment-2 >> payload');
      await T.submit('base64 -d fragment-3 >> payload');
      var rInvBefore = (S.session.env.I || '');
      var sRasm = await seg('./assemble');                      // sha256 fingerprint matches -> a gem drops
      check('relay-assembled', /relay blazes|drops/.test(sRasm) && (S.session.env.I || '') !== rInvBefore);
    } else { check('relay-elevator-down', false); check('relay-button-flips', false); check('relay-deck-reached', false); check('relay-assembled', false); }

    // ── R52: chasing "stalker" - an opt-in relentless hunter ────────────
    var gStalk = NS.generator.generate(55, { depth: 8, branch: 0.6 });
    var prowler = gStalk.entries.filter(function (e) { return /\/prowler$/.test(e.path) && /bq-stalk wake/.test(e.content || ''); })[0];
    check('stalker-generated', !!prowler && gStalk.entries.some(function (e) { return /DEN|Wake it and it will HUNT/.test(e.content || ''); }));
    if (prowler) {
      var lair = prowler.path.slice(0, prowler.path.lastIndexOf('/'));
      NS.game.newRandom({ seed: 55, depth: 8, branch: 0.6 });
      await delay(20);
      await T.submit('cd ' + lair);
      await T.submit('export HP=99999'); await T.submit('export MAXHP=99999');
      // running it WARNS + asks to confirm; 'n' declines (no hunt starts)
      var dn = T.submit('./prowler'); await delay(30); await T.submit('n'); await dn.catch(function () {});
      check('stalker-warns', /begin the hunt/i.test(outText()) && !(S.session.stalker && S.session.stalker.active));
      // 'y' wakes it + launches the background pursuit
      var wk = T.submit('./prowler'); await delay(30); await T.submit('y'); await wk.catch(function () {});
      check('stalker-wakes', !!(S.session.stalker && S.session.stalker.active) && S.session.stalker.room === lair);
      // it strikes ON ITS OWN: a hunt tick bites while you hold still
      var hpB = parseInt(S.session.env.HP, 10) || 0;
      await T.submit('bq-stalk hunt');
      check('stalker-bites', (parseInt(S.session.env.HP, 10) || 0) < hpB && /rakes you for/.test(outText()));
      // flee: cd away, and the next tick chases the prowler into your new room
      await T.submit('cd ..');
      await T.submit('bq-stalk hunt');
      check('stalker-chases', V.exists(S.session.cwd + '/prowler', {}) && S.session.stalker.room === S.session.cwd && /slinks into the room behind you/.test(outText()));
      // turn and fight: auto-attack it to death -> a carcass, the hunt over
      await T.submit('export HP=99999'); await T.submit('export ATK=30');
      await T.submit('bq-equip weapon greatsword 6 8 5 6');
      var sRoom = S.session.cwd;
      var fp = T.submit('./prowler'); await delay(30); await T.submit('auto');
      for (var sk = 0; sk < 300; sk++) { if (!(S.session.stalker && S.session.stalker.active)) break; await delay(20); }
      await fp.catch(function () {});
      check('stalker-slain', !S.session.stalker && V.exists(sRoom + '/carcass', {}) && !V.exists(sRoom + '/prowler', {}));
    } else { check('stalker-warns', false); check('stalker-wakes', false); check('stalker-bites', false); check('stalker-chases', false); check('stalker-slain', false); }

    // ── R30: spellbook (basics known, grimoire lists all, learning adds) ─
    NS.game.newRandom({ seed: 9, preset: 'casual' });
    await delay(20);
    var sSpells = await seg('spells');
    check('spells-basics', /\bls\b/.test(sSpells) && /\bwhoami\b/.test(sSpells) && !/\bsed\b/.test(sSpells));
    var sGrim = (await seg('grimoire')).replace(/\x1b\[[0-9;]*m/g, '');   // strip ANSI: the 3-column grimoire wraps each name in colour codes
    check('grimoire-all', /\bsed\b/.test(sGrim) && /unlearned/.test(sGrim));
    await T.submit('bq-learn sed');
    var sSpells2 = await seg('spells');
    check('spell-learned', /\bsed\b/.test(sSpells2));

    // a spellstone teaches its spell then crumbles to dust (consumed, like loot)
    var stone = NS.generator.generate(42, { depth: 9, branch: 0.5 }).entries
      .filter(function (e) { return /\/spellstone$/.test(e.path) && /bq-learn (\w+)/.test(e.content || ''); })[0];
    check('spellstone-exists', !!stone);
    if (stone) {
      var stSpell = /bq-learn (\w+)/.exec(stone.content)[1];
      NS.game.newRandom({ seed: 42, depth: 9, branch: 0.5 });
      await delay(20);
      await T.submit('cd ' + stone.path.slice(0, stone.path.lastIndexOf('/')));
      await T.submit('.' + stone.path.slice(stone.path.lastIndexOf('/')));
      check('spellstone-consumed', !V.exists(stone.path, {}) && !!(NS.state.session.spells || {})[stSpell]);
    } else { check('spellstone-consumed', false); }

    // potion arithmetic regression: `let HP=HP+(-5)` parens broke the `let`,
    // leaving HP unchanged. A healing potion must actually move HP now.
    // Search a spread of seeds for one that plants a healing potion (the exact
    // seed shifts whenever the generator's RNG draws change, e.g. a new puzzle).
    var heal = null, healSeed = 123;
    for (var phs = 123; phs < 170 && !heal; phs++) {
      heal = NS.generator.generate(phs, { depth: 9, branch: 0.5 }).entries
        .filter(function (e) { return /-potion$/.test(e.path) && /let HP=HP\+/.test(e.content || ''); })[0];
      if (heal) healSeed = phs;
    }
    check('potion-heal-exists', !!heal);
    if (heal) {
      NS.game.newRandom({ seed: healSeed, depth: 9, branch: 0.5 });
      await delay(20);
      var proom = heal.path.slice(0, heal.path.lastIndexOf('/'));
      await T.submit('cd ' + proom);
      await T.submit('export HP=10');
      var pp = T.submit('.' + heal.path.slice(heal.path.lastIndexOf('/')));
      await delay(30); await T.submit('y'); await pp.catch(function () {});
      check('potion-heals-hp', S.hp() > 10);
      // R41: the same potion can instead be POCKETED (effect hidden) then drunk later
      NS.game.newRandom({ seed: healSeed, depth: 9, branch: 0.5 });
      await delay(20);
      await T.submit('cd ' + proom); await T.submit('export HP=10');
      var pname = heal.path.slice(heal.path.lastIndexOf('/') + 1);
      var tkp = T.submit('./' + pname); await delay(30); await T.submit('t'); await tkp.catch(function () {});
      check('potion-pocketed', S.hasItem(pname) && !V.exists(heal.path, {}) && S.hp() === 10);
      var sDrink = await seg('drink ' + pname);
      check('potion-drink-later', S.hp() > 10 && !S.hasItem(pname));
      // R41: gems sell for DIFFERENT values (ruby 75, diamond 90 - raised 2026-06-13)
      await T.submit('export GOLD=0'); await T.submit('export I=ruby,diamond');
      await T.submit('bq-sell ruby');
      check('sell-gem-value', (parseInt(S.session.env.GOLD, 10) || 0) === 75 && !S.hasItem('ruby'));
      await T.submit('bq-sell diamond');
      check('sell-gem-varies', (parseInt(S.session.env.GOLD, 10) || 0) === 165 && !S.hasItem('diamond'));
    }

    // R36: generated monsters carry d20 stats (AC, HP pool, to-hit roll)
    var gmon = NS.generator.generate(55, { depth: 8, branch: 0.5 }).entries
      .filter(function (e) { return /MHP=\d/.test(e.content || '') && /RANDOM % 20/.test(e.content || ''); })[0];
    check('monster-d20-stats', !!gmon && /vs AC \d/.test(gmon.content));
    // crits/fumbles: a natural 20 is a CRITICAL HIT (auto-hit, double damage), a
    // natural 1 an automatic miss - wired for BOTH the player ($ROLL) and the
    // foe ($MROLL) in every d20 body.
    check('crit-wired', !!gmon && /if \[ "\$ROLL" = "20" \]/.test(gmon.content) && /CRITICAL HIT!/.test(gmon.content) &&
      /if \[ "\$MROLL" = "20" \]/.test(gmon.content) && /natural 1/.test(gmon.content));
    // R33: a roster foe wears a bash-flavoured fun name (a hyphenated slug file)
    // and announces the original Rogue creature as its (type).
    var gfoe = NS.generator.generate(55, { depth: 8, branch: 0.5 }).entries
      .filter(function (e) { return /MHP=\d/.test(e.content || '') && /\/[a-z]+-[a-z-]+$/.test(e.path); })[0];
    check('monster-fun-name', !!gfoe && /\([a-z][a-z ]*\) bars your way/.test(gfoe.content || ''));
    // ── R32: Bestiary - foes record themselves (bq-seen), shown in a window ──
    var gseen = NS.generator.generate(55, { depth: 8, branch: 0.5 }).entries
      .filter(function (e) { return /bq-seen "/.test(e.content || ''); })[0];
    check('monster-records-seen', !!gseen);
    NS.game.newRandom({ seed: 8, preset: 'casual' });   // bestiary resets each delve
    await delay(20);
    check('bestiary-empty', Object.keys(S.session.bestiary || {}).length === 0);
    // the Bestiary menu row hides until a foe has been catalogued (synced on open)
    document.getElementById('bq-menu-btn').click();
    check('bestiary-menu-hidden-empty', document.querySelector('#bq-menu [data-act="bestiary"]').style.display === 'none');
    document.getElementById('bq-menu-btn').click();      // close
    await T.submit('bq-seen "bat" "Fork-bomb Bat" 2');
    await T.submit('bq-seen "bat" "Fork-bomb Bat" 2');   // fought twice
    await T.submit('bq-seen "orc" "Octal Orc" 4');
    check('bestiary-recorded', (S.session.bestiary || {}).bat && S.session.bestiary.bat.count === 2 &&
      S.session.bestiary.bat.dmg === 2 && S.session.bestiary.orc);
    // now that foes are catalogued, the menu row appears
    document.getElementById('bq-menu-btn').click();
    check('bestiary-menu-shown', document.querySelector('#bq-menu [data-act="bestiary"]').style.display !== 'none');
    document.getElementById('bq-menu-btn').click();      // close
    var sBest = await seg('bestiary');
    check('bestiary-cmd', /Fork-bomb Bat/.test(sBest) && /\(bat\)/.test(sBest) && /fought 2 times/.test(sBest));
    document.querySelector('#bq-menu [data-act="bestiary"]').click();
    await delay(10);
    var bestBody = document.getElementById('bq-modal-body').innerHTML;
    check('bestiary-window', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'Bestiary' &&
      /Fork-bomb Bat/.test(bestBody) && /Octal Orc/.test(bestBody) && /bq-bestiary/.test(bestBody));
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    // R32: a clickable Bestiary chip LEADS the backpack once a foe is met
    var firstChip = document.querySelector('#bq-inv .bq-chip');
    check('bestiary-backpack-chip', !!firstChip && firstChip.classList.contains('bq-chip-bestiary') &&
      firstChip.getAttribute('data-act') === 'bestiary');
    firstChip.click(); await delay(10);
    check('bestiary-chip-opens', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'Bestiary');
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    // R34: generated gold drops increment the numeric $GOLD total
    var ggold = NS.generator.generate(7, { depth: 8, branch: 0.5 }).entries
      .filter(function (e) { return /let GOLD=GOLD\+\d/.test(e.content || ''); })[0];
    check('gold-script', !!ggold);
    // R36: ATK/AC are tracked player stats, shown in status
    var sStat = await seg('status');
    check('status-atk-ac', /Attack:\s+\+\d/.test(sStat) && /AC:\s+\d/.test(sStat) && S.session.env.AC === '12');   // R49: base 10 + starting leather

    // ── R19/R20: adventure codes + difficulty setup screen ──────────────
    var enc = NS.share.encode({ seed: 305419896, preset: 'custom', depth: 9, dmgScale: 1.5, hp: 12 });
    var dec = NS.share.decode(enc.toLowerCase());   // decode is case/dash-forgiving
    check('share-roundtrip', !!dec && dec.seed === 305419896 && dec.preset === 'custom' &&
      dec.depth === 9 && dec.dmgScale === 1.5 && dec.hp === 12 && dec.gameMode === 'guru');
    var bad = (enc.charAt(0) === 'A' ? 'B' : 'A') + enc.slice(1);
    check('share-checksum-rejects', NS.share.decode(bad) === null && NS.share.decode('not a code') === null);

    // Game Mode rides the (BigInt-expanded) adventure code. guru = the legacy
    // default, so a no-mode code is byte-identical to the old encoder.
    var base = { seed: 305419896, preset: 'normal', depth: 7, dmgScale: 1, hp: 10 };
    var cApp = NS.share.encode({ seed: base.seed, preset: 'normal', depth: 7, dmgScale: 1, hp: 10, gameMode: 'apprentice' });
    var cIt = NS.share.encode({ seed: base.seed, preset: 'normal', depth: 7, dmgScale: 1, hp: 10, gameMode: 'itadmin' });
    var cGu = NS.share.encode({ seed: base.seed, preset: 'normal', depth: 7, dmgScale: 1, hp: 10, gameMode: 'guru' });
    var cDef = NS.share.encode(base);   // no gameMode -> guru
    check('gamemode-roundtrip', NS.share.decode(cApp).gameMode === 'apprentice' &&
      NS.share.decode(cIt).gameMode === 'itadmin' && NS.share.decode(cGu).gameMode === 'guru');
    check('gamemode-guru-stable', cGu === cDef && NS.share.decode(cDef).gameMode === 'guru' &&
      NS.share.decode(cApp).seed === base.seed && NS.share.decode(cApp).depth === 7 && cApp !== cGu);

    // The generator gates its puzzle/mechanic pool by mode. Markers that only a
    // higher tier plants (relay/stalker/warden/awk/sed/trial/etc.):
    function gmPaths(seed, gm) { return NS.generator.generate(seed, { depth: 8, branch: 0.6, gameMode: gm }).entries.map(function (e) { return e.path; }).join('\n'); }
    var ABOVE_APP = /\/chmod-warden\b|\/strongbox\b|\/assemble\b|\/fragment-|\/\.deck\b|\/cache\b|\/strongroom\b|\/census\b|\/ledger\b|\/seal-true\b|\/logbook\b|\/west-roster\b|\/litany\b|\/heads\b|\/horror\b|\/banish\b|\/prowler\b/;
    var GURU_ONLY = /\/assemble\b|\/fragment-|\/prowler\b|\/census\b|\/litany\b/;
    var appClean = true, appPuzzle = false;
    for (var gs = 1; gs <= 6; gs++) { var pa = gmPaths(gs, 'apprentice'); if (ABOVE_APP.test(pa)) appClean = false; if (/riddle-wisp|mirror-lock/.test(pa)) appPuzzle = true; }
    check('gamemode-apprentice', appClean && appPuzzle);   // only basic puzzles, never the higher-tier set-pieces
    var itOk = false, itClean = true;
    for (var gi = 1; gi <= 8; gi++) { var pii = gmPaths(gi, 'itadmin'); if (/\/chmod-warden\b|\/cache\b|\/strongroom\b/.test(pii)) itOk = true; if (GURU_ONLY.test(pii)) itClean = false; }
    check('gamemode-itadmin', itOk && itClean);             // perms/trials yes, relay/stalker/awk/sed no
    var guruRich = false;
    for (var gg = 1; gg <= 6 && !guruRich; gg++) { if (/\/assemble\b|\/chmod-warden\b|\/prowler\b/.test(gmPaths(gg, 'guru'))) guruRich = true; }
    check('gamemode-guru', guruRich);                       // the full gamut
    check('gamemode-meta', NS.generator.generate(5, { gameMode: 'apprentice' }).meta.gameMode === 'apprentice' &&
      NS.generator.generate(5, {}).meta.gameMode === 'guru');   // default (no mode) = guru

    NS.game.newRandom({ seed: 777, preset: 'brutal' });
    await delay(20);
    check('preset-brutal-hp', S.session.env.HP === '8');
    var code777 = NS.game.code(), dec777 = NS.share.decode(code777);
    check('preset-code', !!dec777 && dec777.seed === 777 && dec777.preset === 'brutal' && dec777.depth === 11);

    // New Game opens the setup modal (R20); Casual begins a casual delve
    localStorage.removeItem('bashquest.newQuestPrefs');   // a clean form (no saved prefs) so the HTML defaults show
    document.querySelector('#bq-menu [data-act="new-game"]').click();
    await delay(20);
    var modalEl = document.getElementById('bq-modal');
    check('ng-modal', !modalEl.hidden && !!document.querySelector('input[name="bq-ng-diff"]') && !!document.getElementById('bq-ng-code') &&
      document.getElementById('bq-modal-title-text').textContent === 'New Quest');
    // R146 (+ follow-up): SM + Roaming + Trick Monsters + Black Market + Monster
    // Abilities all default ON (checkbox CHECKED)
    check('r146-defaults-on', document.getElementById('bq-ng-mastery').checked === true &&
      document.getElementById('bq-ng-respawn').checked === true &&
      document.getElementById('bq-ng-tricks').checked === true &&
      document.getElementById('bq-ng-market').checked === true &&
      document.getElementById('bq-ng-monabil').checked === true);
    // Game Mode / Class / Death Rules are native dropdowns with default values;
    // the window (.bq-modal-card) is resizable.
    var gmS = document.getElementById('bq-ng-gamemode'), clsS = document.getElementById('bq-ng-cls'), dthS = document.getElementById('bq-ng-death');
    check('ng-dropdowns', gmS && gmS.tagName === 'SELECT' && gmS.value === 'apprentice' &&
      clsS && clsS.tagName === 'SELECT' && clsS.value === 'adventurer' &&
      dthS && dthS.tagName === 'SELECT' && dthS.value === 'merciful');
    var card = modalEl.querySelector('.bq-modal-card');
    check('ng-resizable', !!card && card.querySelectorAll('.bq-resize').length === 8);   // fully resizable from any edge/corner (was CSS resize:both)
    // each choice's description rides ON its option text ("Name - description")
    check('ng-opt-desc', / - /.test(gmS.options[gmS.selectedIndex].text) && /basic commands/i.test(gmS.options[gmS.selectedIndex].text) &&
      Array.prototype.some.call(clsS.options, function (o) { return /Warrior - /.test(o.text) && /mace/i.test(o.text); }));
    document.querySelector('input[name="bq-ng-diff"][value="casual"]').checked = true;
    document.querySelector('[data-act="ng-begin"]').click();
    await delay(30);
    // R124: the UI Begin now defaults to the all-10 "Default" abilities method, so
    // there is NO CON bump on top of the preset's base HP (was the Standard Array).
    var conBump = 0;
    check('ng-begin-casual', modalEl.hidden && NS.game.isRandom() && (parseInt(S.session.env.HP, 10) || 0) === 15 + conBump);

    // entering the brutal dungeon's code rebuilds that exact dungeon
    document.querySelector('#bq-menu [data-act="new-game"]').click();
    await delay(20);
    document.getElementById('bq-ng-code').value = code777;
    document.querySelector('[data-act="ng-begin"]').click();
    await delay(30);
    check('ng-begin-code', NS.game.seed() === 777 && NS.game.code() === code777 && (parseInt(S.session.env.HP, 10) || 0) === 8 + conBump);
    check('codebox-updates', document.getElementById('bq-code-field').value === code777);

    // New Quest options PERSIST to localStorage and pre-fill the form on re-open.
    localStorage.removeItem('bashquest.newQuestPrefs');                 // start clean
    document.querySelector('#bq-menu [data-act="new-game"]').click(); await delay(20);
    document.getElementById('bq-ng-mastery').checked = false;
    document.getElementById('bq-ng-tricks').checked = true;
    document.getElementById('bq-ng-market').checked = true;
    document.getElementById('bq-ng-monabil').checked = true;
    document.getElementById('bq-ng-mut-glass').checked = true;
    document.getElementById('bq-ng-cls').value = 'scribe';
    document.getElementById('bq-ng-death').value = 'classic';
    document.getElementById('bq-ng-gamemode').value = 'guru';
    document.querySelector('input[name="bq-ng-diff"][value="hard"]').checked = true;
    document.querySelector('[data-act="ng-begin"]').click(); await delay(30);
    check('ng-prefs-saved', !!localStorage.getItem('bashquest.newQuestPrefs'));
    document.querySelector('#bq-menu [data-act="new-game"]').click(); await delay(20);   // re-open -> form pre-fills
    check('ng-prefs-restored',
      document.getElementById('bq-ng-mastery').checked === false &&
      document.getElementById('bq-ng-tricks').checked === true &&
      document.getElementById('bq-ng-market').checked === true &&
      document.getElementById('bq-ng-monabil').checked === true &&
      document.getElementById('bq-ng-mut-glass').checked === true &&
      document.getElementById('bq-ng-cls').value === 'scribe' &&
      document.getElementById('bq-ng-death').value === 'classic' &&
      document.getElementById('bq-ng-gamemode').value === 'guru' &&
      document.querySelector('input[name="bq-ng-diff"][value="hard"]').checked === true);
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    localStorage.removeItem('bashquest.newQuestPrefs');                 // don't pollute later tests

    // menu rework: Settings flyout + the standard About box (src/iz-about.js)
    document.querySelector('[data-act="settings-toggle"]').click();
    var sub = document.getElementById('bq-settings-menu');
    check('settings-flyout', sub.classList.contains('open') &&
      !!sub.querySelector('[data-act="cycle-dark-mode"]') &&
      !!sub.querySelector('[data-act="hivis"]') &&
      !!sub.querySelector('[data-act="clear-local"]'));
    document.querySelector('[data-act="settings-toggle"]').click();
    check('settings-flyout-closes', !sub.classList.contains('open'));

    document.querySelector('#bq-menu [data-act="about"]').click();
    await delay(10);
    var aboutCard = document.querySelector('.iz-about-card');
    var aboutBody = aboutCard ? aboutCard.textContent : '';
    check('about-card', !!aboutCard && window.IzAbout.isOpen() &&
      /About Bashquest/.test(aboutBody) && /Bashcrawl/.test(aboutBody) && /Rogue/.test(aboutBody) &&
      /Bruce R\. Tong/.test(aboutBody) && /Douglas R\. Bowie/.test(aboutBody) &&
      !/Saunders/.test(aboutBody));
    if (aboutCard) aboutCard.querySelector('.iz-about-close').click();
    check('about-closes', !window.IzAbout.isOpen() && !document.querySelector('.iz-about-overlay'));

    // ── R2/R3/R4/R5/R16 ──────────────────────────────────────────────────
    // R2: Tab completes COMMAND names on the first word, files elsewhere
    var inEl = document.getElementById('bq-input');
    function pressTab() { inEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })); }
    inEl.value = 'gre'; pressTab();
    var tabCmd = inEl.value;
    inEl.value = 'cat scr'; pressTab();
    var tabFile = inEl.value;
    inEl.value = '';
    check('tab-complete-cmd', tabCmd === 'grep ');
    check('tab-complete-file', tabFile === 'cat scroll.txt ');

    // R4: in-world man pages
    var sMan = await seg('man ls');
    check('man-page', /NAME/.test(sMan) && /torch/.test(sMan) && /DESCRIPTION/.test(sMan));
    var sMan2 = await seg('man frobnicate');
    check('man-missing', /No manual entry for frobnicate/.test(sMan2));
    // help points at man and gives an example
    var sHelp = await seg('help');
    check('help-mentions-man', /man <command>/.test(sHelp) && /man ls/.test(sHelp));

    // R5: backspace - in-chunk collapse, and DOM erase across writes.
    // Success renders "aX"; a broken \b would render "abcX" instead. (The
    // echoed command line contains literal backslash-b text, never "abcX".)
    var sBs = await seg('printf "abc\\b\\bX\\n"');
    check('backspace-chunk', /aX/.test(sBs) && !/abcX/.test(sBs));
    var sBs2 = await seg('echo -n abc; printf "\\b\\bX\\n"');
    check('backspace-erase', /aX/.test(sBs2) && !/abcX/.test(sBs2));

    // R16: the minimap renders as a tree listing with connectors
    check('map-tree', /├──|└──/.test(document.getElementById('bq-map').innerHTML));

    // R3: Settings > Status Panel toggles the HUD sidebar
    document.querySelector('[data-act="toggle-hud"]').click();
    var hudEl = document.getElementById('bq-hud'), hudHidden = hudEl.hidden;
    document.querySelector('[data-act="toggle-hud"]').click();
    check('hud-toggle', hudHidden === true && hudEl.hidden === false);

    // R23: history lists typed commands; download builds a text artifact
    var sHist = await seg('history');
    check('history-cmd', /\bman ls\b/.test(sHist) && /\d+\s+cat scroll\.txt/.test(sHist));
    var histText = NS.menu.buildHistoryText();
    check('history-download', /# Bashquest command history/.test(histText) && /man ls/.test(histText) &&
      !!document.querySelector('#bq-menu [data-act="download-history"]'));
    // R17: a Docs entry in the hamburger menu (opens docs/index.html)
    check('docs-menu', !!document.querySelector('#bq-menu [data-act="docs"]'));
    // CLI flyout submenu holds Show Status / Show Quest / Download History
    check('cli-flyout', !!document.querySelector('#bq-menu [data-act="cli-toggle"]') &&
      !!document.querySelector('#bq-cli-menu [data-act="show-status"]') &&
      !!document.querySelector('#bq-cli-menu [data-act="show-quest"]') &&
      !!document.querySelector('#bq-cli-menu [data-act="download-history"]'));
    document.querySelector('#bq-menu [data-act="cli-toggle"]').click();
    check('cli-flyout-opens', document.getElementById('bq-cli-menu').classList.contains('open'));
    document.querySelector('#bq-menu [data-act="cli-toggle"]').click();

    // rest at the entrance: a blank Enter heals 1 HP, rate-limited to 1/sec
    NS.game.startStarter(); await delay(20);
    await T.submit('export HP=5'); await T.submit('export MAXHP=10');
    await T.submit('');
    check('rest-heal', S.hp() === 6);
    await T.submit('');                       // immediate second Enter is rate-limited
    check('rest-rate-limit', S.hp() === 6);
    await T.submit('cd cellar'); await T.submit('');   // not the entrance -> no heal
    check('rest-only-entrance', S.hp() === 6);

    // ── R41/R42/R43: Spell-Mastery shop + interactive gating ────────────
    NS.game.newRandom({ seed: 2024, preset: 'normal', mastery: true });
    await delay(20);
    check('mastery-on', S.session.gated === true && V.exists('/entrance/shop', {}));
    // R43: a typed pipe is refused until the feat is bought (script-side pipes
    // are untouched -- proven by running the shop, which pipes internally)
    var gPipe = await seg('echo hi | wc -l');
    check('gate-pipe-blocked', /metamagic feat/.test(gPipe) && !/\b1\b/.test(gPipe.replace(/echo hi \| wc -l/, '')));
    var gLsa = await seg('ls -a');
    check('gate-flag-blocked', /heightening for/.test(gLsa) && !/scroll\.txt/.test(gLsa.replace(/ls -a/, '')));
    // the long/human listing is FREE even in mastery (ll = ls -lh, ls -l); only
    // -a (reveal hidden) stays earned. Nothing bought yet, so these must work.
    var mLl = await seg('ll'); var mLsl = await seg('ls -l');
    check('ll-free-in-mastery', !/heightening for/.test(mLl) && /scroll|shop/.test(mLl) && !/heightening for/.test(mLsl));
    // ll is mastery-aware on a LIVE toggle too: SM-Off -> ls -alh (reveals
    // dotfiles), SM-On -> ls -lh. (Restore mastery ON for the rest of the block.)
    check('ll-sm-on', S.session.aliases.ll === 'ls -lh');
    NS.game.toggleMastery();
    check('ll-sm-off', !S.session.gated && S.session.aliases.ll === 'ls -alh');
    NS.game.toggleMastery();
    check('ll-sm-back', S.session.gated && S.session.aliases.ll === 'ls -lh');
    await T.submit('export GOLD=50');                     // afford a flask below
    var bShop = outText().length;
    var shopP2 = T.submit('./shop'); await delay(20);
    var bEnter = outText().length;
    await T.submit(''); await delay(20);                  // Enter alone is a no-op: the shop stays open + redraws
    var afterEnter = outText().slice(bEnter);
    check('shop-enter-noop', /Non-Rotating Stock/.test(afterEnter) && !/step away/.test(afterEnter));
    // R: the shop renders TWO columns - some line carries BOTH a rotating price
    // and a non-rotating price (two "gp"); the rotating column is grouped under
    // Weapons / Armor / Shield sub-headers; the prompt is Gold + Select Choice.
    check('shop-two-column', afterEnter.split('\n').some(function (ln) { return (ln.match(/\bgp\b/g) || []).length >= 2; }) &&
      /Weapons/.test(afterEnter) && /Armor/.test(afterEnter) && /Shield/.test(afterEnter) &&
      /Select Choice/.test(afterEnter) && /Gold: \d+ gp/.test(afterEnter));
    await T.submit('7'); await delay(20);                 // F8: buy the Healing Flask (slot 7) -> into the pack, not an instant heal
    check('shop-flask-pocketed', S.hasItem('healing-flask') && (NS.state.session.potions || {})['healing-flask']);
    // R50: the Sell submenu lists pack items numbered with a guessed price RANGE
    var bSell = outText().length;
    await T.submit('s'); await delay(20);                 // open the sell submenu (lists the flask)
    var sellMenu = outText().slice(bSell);
    await T.submit('1'); await delay(20);                 // pick item #1 to sell
    // (assert on text past the live-timer offset desync - see CLAUDE.md gotcha)
    check('shop-sell-submenu', /item from your pack/.test(sellMenu) && /Healing Flask/.test(sellMenu) &&
      /~\d+-\d+ gp/.test(sellMenu) && !S.hasItem('healing-flask'));
    await T.submit('q'); await shopP2.catch(function () {});
    var shopOut = outText().slice(bShop);
    check('script-not-gated', /Rotating Stock/.test(shopOut) && S.session.env.GOLD != null);
    // R41: rotating stock (weapons/armor/shield/scroll) under the live countdown
    // header, beside the Non-Rotating Stock column. (Assert static text - the
    // timer span mutates, so don't pin the digits in a sliced transcript.)
    check('shop-rotating-gear', /Rotating Stock/.test(shopOut) && /Non-Rotating Stock/.test(shopOut) && /\+\d+ AC/.test(shopOut));
    // buy the feat + heightening; now they weave for the player
    await T.submit('bq-feat pipe'); await T.submit('bq-heighten ls a');
    var gPipe2 = await seg('echo hi | wc -l');
    check('gate-pipe-bought', /\b1\b/.test(gPipe2.replace(/echo hi \| wc -l/, '')));
    var gLsa2 = await seg('ls -a');
    check('gate-flag-bought', /\bshop\b/.test(gLsa2));
    // R41: sudo is refused until purchased, then runs one command as root
    var gSudo = await seg('sudo whoami');
    check('sudo-refused', /not in the sudoers/.test(gSudo));
    await T.submit('bq-sudoer');
    var gSudo2 = await seg('sudo whoami');
    check('sudo-granted', /\broot\b/.test(gSudo2.replace('sudo whoami', '')) && S.session.user === 'adventurer');
    // R30/R42: find + tree are "see the whole map" spells, GATED in mastery until
    // learned, the bare command runs in an APPRENTICE form (R51): it shows only
    // rooms already VISITED (here just the entrance), not the whole map, with a
    // note. Learning upgrades them to the full, whole-map version. (The
    // script-exempt path is the same ctx.interactive mechanism proven above.)
    var gFind = await seg('find . -name scroll.txt');
    check('gate-find-apprentice', /apprentice find/.test(gFind) && /\.\/scroll\.txt/.test(gFind) &&
      (gFind.match(/scroll\.txt/g) || []).length <= 4);   // entrance's scroll (+ echoed cmd), not every room's
    var gTree = await seg('tree');
    check('gate-tree-apprentice', /apprentice tree/.test(gTree) && /unexplored/.test(gTree) && /├──|└──/.test(gTree));
    await T.submit('bq-learn find'); await T.submit('bq-learn tree');
    var gFind2 = await seg('find . -name scroll.txt');   // full: now finds every room's scroll.txt
    check('gate-find-learned', /\.\/scroll\.txt/.test(gFind2) && !/apprentice/.test(gFind2) && (gFind2.match(/scroll\.txt/g) || []).length > 5);
    var gTree2 = await seg('tree');
    check('gate-tree-learned', /├──|└──/.test(gTree2) && !/apprentice/.test(gTree2) && !/unexplored/.test(gTree2));

    // Spell Mastery header BADGE: reflects the delve's mastery (On here), and a
    // click toggles it LIVE - On gates power, Off frees everything immediately.
    // Spell Mastery: the header "SM" badge is a read-only indicator (red on /
    // white off, via is-off + tooltip); the TOGGLE lives on Settings > Spell
    // Mastery (an On/Off pill). Clicking the badge does nothing.
    var mBadge = document.getElementById('bq-mastery-badge');
    var mToggle = document.querySelector('#bq-menu [data-act="toggle-mastery"]');
    var mPill = function () { return document.querySelector('[data-role="bq-mastery-menu-state"]').textContent; };
    check('mastery-badge-on', !!mBadge && !mBadge.classList.contains('is-off') && /is: on/.test(mBadge.title) &&
      !!mToggle && mPill() === 'On' && S.session.gated === true);
    check('mastery-badge-inert', !mBadge.getAttribute('data-act'));   // not clickable
    // turning it OFF requires a confirmation first (it flags the prompt + history)
    mToggle.click();
    check('mastery-off-confirm', !document.getElementById('bq-modal').hidden &&
      /SM-Off/.test(document.getElementById('bq-modal-body').innerHTML) && /history/i.test(document.getElementById('bq-modal-body').innerHTML) &&
      S.session.gated === true);   // not toggled until confirmed
    document.querySelector('#bq-modal [data-act="mastery-off-go"]').click();   // confirm
    check('mastery-toggle-off', mBadge.classList.contains('is-off') && /is: off/.test(mBadge.title) && mPill() === 'Off' && S.session.gated === false);
    // with mastery OFF, a red (SM-Off) flag leads the prompt, and the flip is logged in history
    check('mastery-prompt-smoff', /bq-pr-smoff/.test(document.getElementById('bq-prompt').innerHTML) && /SM-Off/.test(document.getElementById('bq-prompt').innerHTML));
    check('mastery-history-note', NS.terminal.getHistory().some(function (h) { return /Spell Mastery turned OFF/.test(h); }));
    var sPipeFree = await seg('echo hi | wc -l');         // gating gone: a pipe works with no feat bought
    check('mastery-off-ungates', /\b1\b/.test(sPipeFree.replace(/echo hi \| wc -l/, '')));
    mToggle.click();                                      // turn back ON - no confirm needed
    check('mastery-toggle-on', !mBadge.classList.contains('is-off') && /is: on/.test(mBadge.title) && mPill() === 'On' && S.session.gated === true &&
      !/SM-Off/.test(document.getElementById('bq-prompt').innerHTML));

    // ── R44: Totality Mode (cd / seal, Ubuntu superset, root finale) ─────
    NS.game.newRandom({ seed: 314, preset: 'casual' });
    await delay(20);
    // outside TM the world beyond the catacombs is sealed (cd / refused)
    var sSeal = await seg('cd /');
    check('tm-cd-sealed', /sealed/.test(sSeal) && S.session.cwd === '/entrance');
    // the win window offers an Enter Totality Mode button; drive it directly
    NS.game.enterTotality();
    await delay(20);
    check('tm-active', NS.game.isTotality() === true && S.session.totality === true);
    check('tm-home', S.session.cwd === '/home/adventurer/entrance' && S.session.env.HOME === '/home/adventurer');
    check('tm-ubuntu-tree', V.isDirPath('/bin', {}) && V.isDirPath('/etc', {}) && V.isDirPath('/usr', {}) && V.isDirPath('/var', {}) && V.isDirPath('/root', {}));
    check('tm-dungeon-nested', V.exists('/home/adventurer/entrance/scroll.txt', {}) && V.exists('/home/adventurer/entrance/stairs', {}));
    // R44: finale pieces sit at RANDOMIZED, seed-driven locations (replayable) -
    // same seed reproduces them, different seeds move them.
    var tA = NS.generator.totality(101), tB = NS.generator.totality(202), tC = NS.generator.totality(101);
    check('tm-loc-deterministic', tA.meta.sudoRoom === tC.meta.sudoRoom && tA.meta.throneRoom === tC.meta.throneRoom);
    check('tm-loc-randomized', /^\/(opt|usr|var|srv|mnt)\//.test(tA.meta.sudoRoom) &&
      (tA.meta.sudoRoom !== tB.meta.sudoRoom || tA.meta.throneRoom !== tB.meta.throneRoom));
    // the system is POPULATED: a TM armory weapon, a shop outside the dungeon, a foe
    check('tm-populated',
      tA.entries.some(function (e) { return /\/runesteel-greatsword$/.test(e.path); }) &&
      tA.entries.some(function (e) { return /\/shop$/.test(e.path) && e.path.indexOf('/home/adventurer/entrance') !== 0; }) &&
      tA.entries.some(function (e) { return /MHP=\d/.test(e.content || '') && /^\/(opt|usr|var|srv|mnt)\//.test(e.path); }));
    // R44: the upper-world shop sells PREMIUM stock - its script carries the
    // premium flag (bq-gear fixed <mastery> 1), and the TM gear tables outclass
    // the base tables. The re-rooted entrance shop stays on the base tier.
    var upShop = tA.entries.filter(function (e) { return /\/shop$/.test(e.path) && e.path.indexOf('/home/adventurer/entrance') !== 0; })[0];
    var inShop = tA.entries.filter(function (e) { return e.path === '/home/adventurer/entrance/shop'; })[0];
    var baseTopGp = Math.max.apply(null, NS.generator.WEAPONS.map(function (w) { return w.gp; }));
    var tmMinGp = Math.min.apply(null, NS.generator.TM_WEAPONS.map(function (w) { return w.gp; }));
    check('tm-shop-premium',
      !!upShop && /bq-gear fixed \d 1/.test(upShop.content || '') &&
      !!inShop && /bq-gear fixed \d 0/.test(inShop.content || '') &&
      NS.generator.TM_WEAPONS.length > 0 && tmMinGp > baseTopGp);
    // and the standard dirs are full of believable system files (not empty folders)
    check('tm-system-files',
      tA.entries.filter(function (e) { return e.path.indexOf('/usr/bin/') === 0; }).length > 20 &&
      tA.entries.some(function (e) { return e.path === '/bin/bash'; }) &&
      tA.entries.some(function (e) { return e.path === '/etc/sudoers'; }) &&
      tA.entries.some(function (e) { return e.path === '/lib/libc.so.6'; }));
    // the LIVE delve: a /etc/motd breadcrumb names the random charm room, and the
    // entry banner auto-prints the goal + the path to root
    var tm = NS.game.tmInfo();
    check('tm-motd-breadcrumb', V.readFile('/etc/motd', {}).ok && V.readFile('/etc/motd', {}).content.indexOf(tm.sudoRoom) >= 0);
    check('tm-banner-goal', /GOAL:/.test(outText()) && /sudo cat \/etc\/shadow/.test(outText()) && /su root/.test(outText()));
    // and it WARNS about the harsher death rules + points at Save/Load (with a wink)
    check('tm-banner-warn', /DEATH IS HARSHER|wipes your hard-won gear/.test(outText()) && /Save Quest/.test(outText()) && /scummer/i.test(outText()));
    // `quest` reprints the WHOLE briefing in TM so the player can re-read it
    var sQuestTM = await seg('quest');
    check('tm-quest-briefing', /GOAL:/.test(sQuestTM) && /sudo cat \/etc\/shadow/.test(sQuestTM) && /DEATH IS HARSHER/.test(sQuestTM) && /scummer/i.test(sQuestTM));
    // the standard dirs really are full in the LIVE delve too
    check('tm-system-files-live', V.listDir('/usr/bin', {}).entries.length > 20 && V.listDir('/bin', {}).entries.length > 20 && V.listDir('/etc', {}).entries.length > 8);
    // in TM the seal is lifted - cd / works
    await T.submit('cd /');
    check('tm-cd-root-ok', S.session.cwd === '/');
    // /root is permission-locked (owner root, 0700) until you BECOME root
    var sRootLock = await seg('cd /root');
    check('tm-root-locked', /Permission denied/.test(sRootLock) && S.session.cwd === '/');
    // gain sudo from the (random) charm room; /etc/shadow is unreadable until read AS root
    await T.submit('cd ' + tm.sudoRoom);
    await T.submit('./sudo');
    check('tm-sudo-token', S.session.sudoer === true && !V.exists(tm.sudoExe, {}));
    var sShadowLock = await seg('cat /etc/shadow');
    check('tm-shadow-locked', /Permission denied/.test(sShadowLock));
    var rootpw = NS.game.rootpw();
    var sShadow = await seg('sudo cat /etc/shadow');
    check('tm-shadow-sudo', !!rootpw && sShadow.indexOf('root:' + rootpw) >= 0);
    // su root with the recovered word of power, then walk into the (random) throne
    var suP = T.submit('su root'); await delay(20); await T.submit(rootpw); await suP;
    check('tm-became-root', S.session.user === 'root');
    await T.submit('cd ' + tm.throneRoom);
    check('tm-throne', S.session.cwd === tm.throneRoom);
    // slay the Red Dragon Sudozar (big stick + auto) -> Sword of Root + ending
    await T.submit('export HP=99999'); await T.submit('export MAXHP=99999'); await T.submit('export ATK=20');
    await T.submit('bq-equip weapon excalibur 6 8 5 6');
    var dragonP = T.submit('./sudozar'); await delay(40); await T.submit('auto');
    for (var dk = 0; dk < 800; dk++) {
      if (!V.exists(tm.throneRoom + '/sudozar', {})) break;
      if (S.hp() != null && S.hp() <= 0) break;
      await delay(20);
    }
    await dragonP.catch(function () {});
    check('tm-sword-of-root', S.hasItem('sword-of-root') && !V.exists(tm.throneRoom + '/sudozar', {}) &&
      V.exists(tm.throneRoom + '/carcass', {}));
    check('tm-victory-window', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'The Sword of Root' &&
      /Sudozar|Sword of Root/.test(document.getElementById('bq-modal-body').innerHTML));
    document.querySelector('#bq-modal [data-act="modal-close"]').click();

    // R141: a Totality death-respawn RELOCATES the sudo charm (so a memorised
    // location is worthless) and re-points the /etc/motd breadcrumb at the new room.
    NS.game.enterTotality(); await delay(30);
    var r141a = NS.game.tmInfo().sudoRoom;
    check('r141-charm-before', V.exists(r141a + '/sudo', {}) && V.readFile('/etc/motd', {}).content.indexOf(r141a) >= 0);
    NS.game.reset(); await delay(30);                          // simulate a TM death-respawn
    var r141b = NS.game.tmInfo().sudoRoom;
    check('r141-charm-moved', r141b !== r141a && V.exists(r141b + '/sudo', {}) && !V.exists(r141a + '/sudo', {}));
    var r141motd = V.readFile('/etc/motd', {}).content;
    check('r141-motd-repointed', r141motd.indexOf(r141b) >= 0 && r141motd.indexOf(r141a) < 0);
    check('r141-meta-tracks', NS.game.tmInfo().sudoExe === r141b + '/sudo');
    NS.game.reset(); await delay(30);                          // a second death moves it AGAIN
    var r141c = NS.game.tmInfo().sudoRoom;
    check('r141-charm-moves-again', r141c !== r141b && V.exists(r141c + '/sudo', {}));

    // ── R54: dev / cheat console (bq-cheat) ─────────────────────────────
    NS.game.newRandom({ seed: 4242, preset: 'casual' });
    await delay(20);
    NS.state.session.dev = false; NS.state.session.god = false; NS.state.session.noclip = false;
    var cOff = await seg('bq-cheat god');                  // gated until enabled
    check('cheat-gated', /dev mode is off/.test(cOff) && !S.session.god);
    var mOff = await seg('man bq-cheat');                   // the man page does not exist yet
    check('cheat-man-hidden', /No manual entry for bq-cheat/.test(mOff));
    await T.submit('bq-cheat on');
    check('cheat-enable', S.session.dev === true);
    var mDev = await seg('man bq-cheat');                   // now in dev mode, the page exists
    check('cheat-man-dev', /BQ-CHEAT/.test(mDev) && /noclip/.test(mDev) && !/No manual entry/.test(mDev));
    await T.submit('bq-cheat give ruby'); await T.submit('bq-cheat gold 777');
    check('cheat-give-gold', S.hasItem('ruby') && S.session.env.GOLD === '777');
    await T.submit('bq-cheat lvl 9');
    check('cheat-lvl', S.session.env.LVL === '9' && parseInt(S.session.env.ATK, 10) === 8 && parseInt(S.session.env.MAXHP, 10) === 90);
    await T.submit('bq-cheat learnall');
    check('cheat-learnall', !!(S.session.spells || {}).sed && !!(S.session.spells || {}).find);
    // god mode: damage cannot drop HP (emit clamps it back up to MAXHP)
    await T.submit('bq-cheat god');
    await T.submit('export HP=1'); await T.submit('export HP=$((HP-50))');
    check('cheat-god', S.session.god === true && (parseInt(S.session.env.HP, 10) || 0) >= parseInt(S.session.env.MAXHP, 10));
    // noclip: a permission-locked dir becomes reachable
    NS.vfs.mkdirp('/entrance/devlock', {}); NS.vfs.chown('/entrance/devlock', 'ghost', {}); NS.vfs.chmod('/entrance/devlock', 448, {});
    await T.submit('bq-cheat noclip');
    var cClip = await seg('cd /entrance/devlock');
    check('cheat-noclip', S.session.cwd === '/entrance/devlock' && !/Permission denied/.test(cClip));
    // tp anywhere
    await T.submit('bq-cheat tp /entrance');
    check('cheat-tp', S.session.cwd === '/entrance');
    // fullmap: the GUI map charts the WHOLE folder tree; unvisited rooms render gray
    await T.submit('bq-cheat fullmap');
    check('cheat-fullmap', S.session.fullmap === true && /bq-map-unseen/.test(document.getElementById('bq-map').innerHTML));
    // reveal: chart every room (now all "seen")
    var revBefore = NS.game.discoveredList().length;
    await T.submit('bq-cheat reveal');
    check('cheat-reveal', NS.game.discoveredList().length > revBefore);
    // dev mode PERSISTS across a New Quest, and the reminder REPRINTS so the
    // persistence is visible (user 2026-06-14: it looked like it reset). newRandom
    // clears the screen, so any "dev mode" text after it is the fresh reprint.
    NS.state.session.dev = true;
    NS.game.newRandom({ seed: 7, preset: 'normal' }); await delay(20);
    check('cheat-persists-newquest', S.session.dev === true &&
      /dev mode/.test(document.getElementById('bq-output').textContent));
    S.session.env.HP = '3';
    await T.submit('bq-cheat heal');   // still FUNCTIONS after the New Quest
    check('cheat-works-after-newquest', S.session.env.HP === S.session.env.MAXHP);
    // R140: a constrained subcommand with NO/bad arg LISTS its legal values (dev on);
    // the choices are sourced from the same tables, shared with the TAB completer.
    check('r140-choices-export', NS.builtins.cheatChoices('win').indexOf('bossrush') >= 0 &&
      NS.builtins.cheatChoices('mastery').join(',') === 'on,off' &&
      NS.builtins.cheatChoices('equip').join(',') === 'weapon,armor,shield' &&
      NS.builtins.cheatChoices('equip', 'armor').indexOf('leather') >= 0 &&
      NS.builtins.cheatChoices('hp') === null);
    check('r140-win-lists', /totality/.test(await seg('bq-cheat win')) && /bossrush/.test(await seg('bq-cheat win')));
    check('r140-give-lists', /\bmace\b/.test(await seg('bq-cheat give')));
    check('r140-equip-lists-slots', /weapon/.test(await seg('bq-cheat equip')) && /shield/.test(await seg('bq-cheat equip')));
    check('r140-bad-win', /ending/.test(await seg('bq-cheat win notARealEnding')));
    NS.state.session.god = false; NS.state.session.noclip = false; NS.state.session.dev = false; NS.state.session.fullmap = false;   // clear sticky cheats

    // ── R143: killing your OWN shell ($$ / PID 1337) is fatal ──────────────
    check('r143-pid-dollar', (await seg('echo $$')).indexOf(String(NS.coreutils.SHELL_PID)) >= 0);
    NS.game.newRandom({ seed: 11, preset: 'casual', deathMode: 'classic' }); await delay(20);
    var genKill = S.session.generation;
    await T.submit('kill $$'); await delay(20);                    // $$ -> the shell PID -> game over
    check('r143-kill-self-fatal', S.session.generation > genKill && S.session.cwd === '/entrance');
    NS.game.newRandom({ seed: 11, preset: 'casual' }); await delay(20);
    var genOther = S.session.generation;
    await T.submit('kill 1402'); await delay(20);                 // some OTHER pid (ps aux): a harmless no-op, no reset
    check('r143-kill-other-ok', S.session.generation === genOther && !NS.coreutils.procs().some(function (p) { return p.pid === 1402; }));
    S.session.procs = null;   // restore the pristine process table for the later R84 ps/top tests (procs() lazily re-seeds)

    // user rule: NEVER any em/en dashes anywhere in the rendered app
    document.querySelector('#bq-menu [data-act="getting-started"]').click();
    await delay(10);
    var noDash = !new RegExp('[' + String.fromCharCode(8211, 8212) + ']').test(document.body.innerHTML);   // built at run time so this file holds none
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    check('no-em-en-dashes', noDash);

    // ── R15: Save / Load round-trips the WHOLE run through a share code ──
    NS.game.newRandom({ seed: 31337, preset: 'casual' });
    await delay(20);
    var saveCode0 = NS.game.code();
    NS.vfs.mkdirp('/entrance/vault-x', {});
    await T.submit('cd /entrance/vault-x');
    await T.submit('export GOLD=777'); await T.submit('export I=ruby,diamond'); await T.submit('export HP=42');
    await T.submit('touch save-marker');
    NS.game.visit('/entrance/vault-x');
    var saveCode = await NS.game.saveState();
    check('save-builds-code', typeof saveCode === 'string' && saveCode.length > 20);
    // disrupt: a different dungeon wipes position, gold, inventory, the marker
    NS.game.newRandom({ seed: 888, preset: 'normal' });
    await delay(20);
    check('save-disrupted', S.session.cwd === '/entrance' && S.session.env.I === 'dagger,leather' && !V.exists('/entrance/vault-x/save-marker', {}));
    var lr = await NS.game.loadState(saveCode);
    check('load-ok', !!(lr && lr.ok));
    check('load-restores-pos', S.session.cwd === '/entrance/vault-x');
    check('load-restores-player', S.session.env.GOLD === '777' && /ruby/.test(S.session.env.I) && /diamond/.test(S.session.env.I) && S.session.env.HP === '42');
    check('load-restores-vfs', V.exists('/entrance/vault-x/save-marker', {}));    // the mutated tree, not the fresh dungeon
    check('load-restores-code', NS.game.code() === saveCode0);
    check('load-restores-map', NS.game.discoveredList().indexOf('/entrance/vault-x') >= 0);
    // a corrupt / empty code is reported, not thrown
    var lrBad = await NS.game.loadState('not-a-real-save-code');
    check('load-bad-code', lrBad && lrBad.ok === false);

    // R15: Save/Load Quest lives in its own flyout submenu, and the quest code
    // round-trips through the downloadable .csv container.
    check('saveload-flyout', !!document.querySelector('#bq-menu [data-act="saveload-toggle"]') &&
      !!document.querySelector('#bq-saveload-menu [data-act="save-progress"]') &&
      !!document.querySelector('#bq-saveload-menu [data-act="load-progress"]'));
    document.querySelector('#bq-menu [data-act="saveload-toggle"]').click();
    check('saveload-flyout-opens', document.getElementById('bq-saveload-menu').classList.contains('open'));
    var qcsv = NS.menu.buildQuestCsv(saveCode);
    check('quest-csv-roundtrip', /(^|\r\n)code,/.test(qcsv) && NS.menu.parseQuestCsv(qcsv) === saveCode);

    // R44 + R15: a save made INSIDE Totality Mode round-trips the whole Ubuntu
    // world AND the TM flag (cd-seal stays lifted, home stays under ~).
    NS.game.enterTotality();
    await delay(20);
    var tmSudoRoom = NS.game.tmInfo().sudoRoom;
    await T.submit('cd ' + tmSudoRoom); await T.submit('./sudo');
    var tmCode = await NS.game.saveState();
    NS.game.newRandom({ seed: 5, preset: 'casual' });            // disrupt: leaves TM
    await delay(20);
    check('tm-save-disrupt', NS.game.isTotality() === false && S.session.totality === false);
    var tlr = await NS.game.loadState(tmCode);
    check('tm-save-restores', !!(tlr && tlr.ok) && NS.game.isTotality() === true && S.session.totality === true &&
      S.session.cwd === tmSudoRoom && V.isDirPath('/root', {}) && S.session.sudoer === true);

    // ── R55 / R61 / R65 / R66 / R68 batch ───────────────────────────────────
    // Start a known deterministic dungeon (out of TM) for these checks.
    NS.game.newRandom({ seed: 12345, preset: 'hard' });
    await delay(20);

    // R68: a near-miss typo suggests the closest real command; a far-off one does not.
    var dym = await seg('cdd');                 // one edit from `cd`
    check('did-you-mean', /command not found/.test(dym) && /Did you mean/.test(dym) && /\bcd\b/.test(dym));
    var dym2 = await seg('xyzzyqwerty');        // nothing close
    check('did-you-mean-none', /command not found/.test(dym2) && !/Did you mean/.test(dym2));

    // R65: command-coverage report - in status and the Download History artifact.
    await T.submit('pwd'); await T.submit('echo hi | cat');
    var covSt = await seg('status');
    check('coverage-status', /Commands:\s+\d+ \/ \d+ taught/.test(covSt));
    var cov = NS.game.commandCoverage();
    check('coverage-counts', cov.total > 0 && cov.used.indexOf('cd') >= 0 && cov.used.indexOf('echo') >= 0 && cov.used.indexOf('cat') >= 0);
    var artifact = NS.menu.buildHistoryText();
    check('coverage-artifact', /Command coverage:/.test(artifact) && /# used:/.test(artifact) && /Hints used:/.test(artifact));

    // R66: the hint command spends the tracked budget; status reports it.
    var h0 = NS.game.hintsInfo().used, hb = NS.game.hintsInfo().budget;
    await T.submit('hint');
    check('hint-cmd-counts', NS.game.hintsInfo().used === h0 + 1 && hb > 0);
    check('hint-status', /Hints:\s+\d+ \/ \d+ used/.test(await seg('status')));

    // R61: the Daily Challenge seed is deterministic and starts that exact dungeon.
    var ds1 = NS.menu.dailySeed(), ds2 = NS.menu.dailySeed();
    check('daily-deterministic', ds1 === ds2 && ds1 === (ds1 >>> 0));
    NS.menu.startDaily(); await delay(20);
    check('daily-starts', NS.game.isRandom() && (NS.game.seed() >>> 0) === ds1);

    // R55: the generator stamps a per-floor recommended band, and an under-prepared
    // player gets a NON-blocking caution descending - shown once per deepening band.
    NS.game.newRandom({ seed: 999, preset: 'hard' });
    await delay(20);
    var lv = NS.share.level('hard');
    var g999 = NS.generator.generate(999, { seed: 999, preset: 'hard', depth: lv.depth, dmgScale: lv.dmgScale, hp: lv.hp, encScale: lv.encScale, lootScale: lv.lootScale, branch: lv.branch });
    var deepRoom = null, df = 0;
    for (var rp999 in g999.meta.floorOf) { var fl = g999.meta.floorOf[rp999]; if (fl > df) { df = fl; deepRoom = rp999; } }
    check('floor-bands', !!g999.meta.floorRec && !!g999.meta.floorRec[df] && !!deepRoom && df >= 3);
    // weaken the player, then "enter" a deep room
    var E = S.session.env;
    E.LVL = '1'; E.AC = '10'; E.ATK = '0'; E.WHIT = '0'; E.MAXHP = '10'; E.HP = '10';
    S.session.dangerFloor = 0;
    var warn1 = ''; NS.game.onEnter(deepRoom, { interactive: true, io: { write: function (s) { warn1 += s; }, writeErr: function () {} } });
    check('underprepared-warn', /favours about/.test(warn1) && /Lvl \d/.test(warn1) && S.session.dangerFloor === df);
    var warn2 = ''; NS.game.onEnter(deepRoom, { interactive: true, io: { write: function (s) { warn2 += s; }, writeErr: function () {} } });
    check('underprepared-once', warn2 === '');   // once per band: re-entry stays quiet

    // ── R56 / R62 / R63 / R67 / R70 batch ───────────────────────────────────
    NS.game.newRandom({ seed: 1, preset: 'normal' });   // mastery OFF: pipes are free
    await delay(20);
    // R56: the new text tools (the result never appears in the echoed command).
    check('r56-rev', /cba/.test(await seg('printf "abc\\n" | rev')));
    check('r56-tr', /hello/.test(await seg('printf "HELLO\\n" | tr A-Z a-z')));
    check('r56-awk', /yes/.test(await seg("printf \"x yes z\\n\" | awk '{print $2}'")));
    var nlOut = await seg('printf "x\\ny\\n" | nl');
    check('r56-nl', /1/.test(nlOut) && /2/.test(nlOut));
    check('r56-coverage', NS.game.commandCoverage().used.indexOf('awk') >= 0);
    check('r56-man', /transmute|swaps or strips/i.test(await seg('man tr')));
    await T.submit('printf "a\\nb\\nc\\n" > f1'); await T.submit('printf "a\\nB\\nc\\n" > f2');
    var dN = await seg('diff f1 f2');
    check('r56-diff', /2c2/.test(dN) && /< b/.test(dN) && /> B/.test(dN));
    var dU = await seg('diff -u f1 f2');
    check('r56-diff-u', /@@/.test(dU) && /-b/.test(dU) && /\+B/.test(dU));

    // Theme defaults to Light on a fresh install (user 2026-10-09); init()
    // only reads prefs, so re-running it on cleared storage leaves no residue.
    NS.theme.clearLocal(); NS.theme.init(); NS.theme.refreshBadges();
    var darkPill = document.querySelector('[data-role="bq-dark-state"]');
    check('theme-default-light', NS.theme.theme() === 'light' &&
      document.documentElement.dataset.theme === 'light' && (!darkPill || darkPill.textContent === 'Light'));

    // R70: accessibility toggles - colorblind defaults OFF, sound defaults ON.
    check('r70-defaults', NS.theme.colorblind() === false && NS.theme.soundOn() === true);
    NS.theme.toggleColorblind();
    check('r70-cb-on', NS.theme.colorblind() === true && document.documentElement.classList.contains('bq-cb'));
    NS.theme.toggleColorblind();
    check('r70-cb-off', NS.theme.colorblind() === false);
    NS.theme.toggleSound();                                        // ON -> OFF
    check('r70-sound-off', NS.theme.soundOn() === false);
    NS.theme.toggleSound();                                        // OFF -> ON
    var sndThrew = false; try { NS.theme.playSound('level'); } catch (e) { sndThrew = true; }
    check('r70-sound', NS.theme.soundOn() === true && !sndThrew);

    // R62: run stats + achievements.
    NS.game.newRandom({ seed: 2, preset: 'normal' });
    await delay(20);
    var foes0 = NS.game.runStats().foes;
    await T.submit('bq-xp 40');                 // an XP award marks a foe defeated
    check('r62-foe-count', NS.game.runStats().foes === foes0 + 1);
    var wsum = NS.game.winSummary();
    check('r62-winsummary', typeof wsum.time === 'string' && typeof wsum.foesDefeated === 'number' &&
      typeof wsum.deaths === 'number' && typeof wsum.floorsReached === 'number');
    var bdg = NS.game.badges('secret');
    check('r62-badges', bdg.indexOf('First Blood') >= 0 && bdg.indexOf('Deathless') >= 0);

    // R63: unlockables persisted in localStorage, applied (gold only) on a normal
    // start and SKIPPED on a fair (coded/daily) start.
    NS.game.clearTrophies();
    check('r63-empty', (NS.game.trophies().total || 0) === 0);
    NS.game.recordVictory('boss', ['First Blood']);
    var tr1 = NS.game.trophies();
    check('r63-record', tr1.total === 1 && tr1.wins.boss === 1 && tr1.badges['First Blood'] === 1);
    check('r63-perks', NS.game.unlockPerks().length >= 1);
    NS.game.newRandom({ seed: 3, preset: 'normal' });           // not fair -> perks apply
    await delay(20);
    check('r63-perk-applied', (parseInt(S.session.env.GOLD, 10) || 0) >= 25);
    NS.game.newRandom({ seed: 3, preset: 'normal', fair: true });   // fair -> no perks
    await delay(20);
    check('r63-perk-fair-skips', (parseInt(S.session.env.GOLD, 10) || 0) === 0);
    NS.game.clearTrophies();

    // R67: guided tutorial advances on the right command and ends on completion / skip.
    NS.game.startTutorial(); await delay(20);
    check('r67-start', !!S.session.tutorial && S.session.tutorial.step === 0 && V.exists('/entrance/chamber', {}));
    await T.submit('ls');            check('r67-step1', !!S.session.tutorial && S.session.tutorial.step === 1);
    await T.submit('cat scroll.txt'); check('r67-step2', !!S.session.tutorial && S.session.tutorial.step === 2);
    await T.submit('cd chamber');    check('r67-step3', !!S.session.tutorial && S.session.tutorial.step === 3);
    await T.submit('cat scroll.txt'); check('r67-complete', S.session.tutorial === null);
    NS.game.startTutorial(); await delay(20);
    await T.submit('skip');          check('r67-skip', S.session.tutorial === null);
    // R117: the tutorial is GATED - off-path commands are BLOCKED (don't run) until
    // the step's expected command is given; the cd step must be `cd chamber`.
    NS.game.startTutorial(); await delay(20);
    await T.submit('cd chamber');    check('r117-blocks-offpath', !!S.session.tutorial && S.session.tutorial.step === 0 && S.session.cwd === '/entrance');   // wrong (step 1 wants ls) -> blocked, did NOT move
    await T.submit('help');          check('r117-blocks-other', !!S.session.tutorial && S.session.tutorial.step === 0);
    await T.submit('ls');            check('r117-allows-onpath', !!S.session.tutorial && S.session.tutorial.step === 1);   // on-path -> advances
    await T.submit('cat scroll.txt');
    await T.submit('cd ..');         check('r117-cd-must-be-chamber', !!S.session.tutorial && S.session.tutorial.step === 2 && S.session.cwd === '/entrance');   // wrong cd -> blocked, did NOT move
    await T.submit('cd chamber');    check('r117-cd-chamber-ok', !!S.session.tutorial && S.session.tutorial.step === 3 && /chamber/.test(S.session.cwd));
    await T.submit('skip');          check('r117-skip-still-works', S.session.tutorial === null);

    // ── R53 / R57 / R58 / R59 / R60 / R64 / R69 / death-rules batch ─────────
    var hardLv = NS.share.level('hard');
    function hardCfg(sd) { return { seed: sd, preset: 'hard', depth: hardLv.depth, dmgScale: hardLv.dmgScale, hp: hardLv.hp, encScale: hardLv.encScale, lootScale: hardLv.lootScale, branch: hardLv.branch }; }

    // R69: named save slots round-trip through localStorage.
    NS.game.clearSlots();
    NS.game.newRandom({ seed: 31, preset: 'normal' }); await delay(20);
    await T.submit('export GOLD=123');
    var sres = await NS.game.saveSlot('checkpoint-1');
    check('r69-save', !!(sres && sres.ok) && NS.game.listSlots().length === 1 && NS.game.listSlots()[0].name === 'checkpoint-1');
    NS.game.newRandom({ seed: 32, preset: 'casual' }); await delay(20);          // disrupt
    var lres = await NS.game.loadSlot('checkpoint-1');
    check('r69-load', !!(lres && lres.ok) && S.session.env.GOLD === '123' && (NS.game.seed() >>> 0) === 31);
    NS.game.deleteSlot('checkpoint-1');
    check('r69-delete', NS.game.listSlots().length === 0);

    // R57: classes shape the fresh start, and re-apply after a death-reset.
    NS.game.newRandom({ seed: 33, preset: 'normal', cls: 'warrior' }); await delay(20);
    check('r57-warrior', S.session.env.CLASS === 'Warrior' && S.session.env.WEAPON === 'mace' &&
      parseInt(S.session.env.MAXHP, 10) === 15 && S.session.env.ATK === '1');
    check('r57-status', /Class:\s+Warrior/.test(await seg('status')));
    await T.submit('$SHELL'); await delay(20);                                   // die: class persists
    check('r57-death-keeps-class', S.session.env.CLASS === 'Warrior' && S.session.env.WEAPON === 'mace');
    NS.game.newRandom({ seed: 33, preset: 'normal', cls: 'rogue' }); await delay(20);
    check('r57-rogue', S.session.env.CLASS === 'Rogue' && parseInt(S.session.env.AC, 10) === 13 &&
      parseInt(S.session.env.GOLD, 10) >= 25 && !!S.session.spells.find && NS.game.hintsInfo().budget >= 10);   // Normal: max(3,7)+3

    // R58: magic scrolls exist in the world, and their effects work.
    var g58 = null;
    for (var ms = 1; ms <= 40 && !g58; ms++) { var gg58 = NS.generator.generate(ms, hardCfg(ms)); if (gg58.entries.some(function (e) { return /\/scroll-of-(mapping|passage|seeing)$/.test(e.path); })) g58 = gg58; }
    check('r58-scrolls-generated', !!g58);
    NS.game.newRandom({ seed: 33, preset: 'normal' }); await delay(20);
    var scOut = '';
    var fakeCtx = { interactive: true, io: { write: function (s) { scOut += s; }, writeErr: function (s) { scOut += s; } } };
    S.session.potions = { 'blue-potion': { hp: 14, harmful: false, msg: 'x' }, 'red-potion': { hp: -5, harmful: true, msg: 'y' } };
    NS.game.castScroll('identify', fakeCtx);
    check('r58-identify', /blue-potion:\s+restores 14 HP/.test(scOut) && /red-potion:\s+POISON/.test(scOut));
    scOut = '';
    var before58 = NS.game.discoveredList().length;
    NS.game.castScroll('mapping', fakeCtx);
    check('r58-mapping', NS.game.discoveredList().length >= before58 && /map|secrets/i.test(scOut));
    scOut = '';
    var cwd58 = S.session.cwd;
    NS.game.castScroll('teleport', fakeCtx);
    check('r58-teleport', S.session.cwd !== cwd58 && /world folds/i.test(scOut));
    NS.game.clearAfflictions();                                                  // a teleport can land on a trap
    // R58: poison afflicts (timed), and is purged by a healing draught.
    await T.submit('bq-afflict poison 3 2');
    check('r58-poison-ticks', NS.game.afflictionList().some(function (a) { return a.kind === 'poison'; }) &&
      /Afflicted:/.test(await seg('status')));
    S.session.potions['heal-me'] = { hp: 8, harmful: false, msg: 'warmth' };
    S.session.env.I = 'heal-me,' + (S.session.env.I || '');
    await T.submit('drink heal-me');
    check('r58-heal-cures', !NS.game.afflictionList().some(function (a) { return a.kind === 'poison'; }));

    // R59: traps generate (meta.trapOf), arm on entry, and stay quiet once disarmed.
    var g59 = null, sd59 = 0;
    for (var ts = 1; ts <= 40 && !g59; ts++) { var gg59 = NS.generator.generate(ts, hardCfg(ts)); if (Object.keys(gg59.meta.trapOf || {}).length) { g59 = gg59; sd59 = ts; } }
    check('r59-traps-generated', !!g59);
    if (g59) {
      NS.game.newRandom({ seed: sd59, preset: 'hard' }); await delay(20);
      var trapRoom = Object.keys(g59.meta.trapOf)[0];
      var tOut = '';
      var tCtx = { interactive: true, io: { write: function (s) { tOut += s; }, writeErr: function () {} } };
      S.session.cwd = trapRoom;                                                  // stand in the room
      NS.game.onEnter(trapRoom, tCtx);
      check('r59-trap-arms', /A TRAP!/.test(tOut) && NS.game.afflictionList().some(function (a) { return a.kind === 'trap'; }));
      NS.game.clearAfflictions();                                                // stop the timer before it bites
      S.session.disarmedTraps[trapRoom] = true;
      tOut = '';
      NS.game.onEnter(trapRoom, tCtx);
      check('r59-trap-disarmed-quiet', tOut.indexOf('A TRAP!') < 0 && !NS.game.afflictionList().length);
    } else { check('r59-trap-arms', false); check('r59-trap-disarmed-quiet', false); }
    // R59 fairness: the FIRST trap tick is a GRACE (no damage), and the per-tick
    // bite is CAPPED at ~a quarter of MAXHP so a low-HP delver is never one-shot.
    NS.game.clearAfflictions();
    var troom = S.session.cwd;
    V.writeFile(troom + '/testsnare', '#!/bin/bash\necho ow\n', { exec: true });
    S.session.env.HP = '20'; S.session.env.MAXHP = '20';
    NS.game.afflict('trap', 9999, 99, { room: troom, label: 'Snare', everyMs: 999999, grace: true, trap: { file: 'testsnare', label: 'Snare' } });
    NS.game.tickAffliction('trap');                                            // tick 1 = grace, no damage
    check('r59-trap-grace', S.hp() === 20);
    NS.game.tickAffliction('trap');                                            // tick 2 = capped bite (99 -> ceil(20*0.25)=5)
    check('r59-trap-cap', S.hp() === 15);
    NS.game.clearAfflictions(); S.session.disarmedTraps = {};

    // R53: a command-puzzle is guaranteed per delve; play the chmod one through.
    var g53 = null, sd53 = 0;
    for (var ps = 1; ps <= 60 && !g53; ps++) { var gg53 = NS.generator.generate(ps, hardCfg(ps)); if (gg53.entries.some(function (e) { return /\/banish$/.test(e.path); })) { g53 = gg53; sd53 = ps; } }
    check('r53-generated', NS.generator.generate(11, hardCfg(11)).entries.some(function (e) { return /\/(riddle-wisp|tally-hydra|banish|mirror-lock|recite)$/.test(e.path); }));
    check('r53-chmod-found', !!g53);
    if (g53) {
      var pRoom = g53.entries.filter(function (e) { return /\/banish$/.test(e.path); })[0].path.replace(/\/banish$/, '');
      NS.game.newRandom({ seed: sd53, preset: 'hard' }); await delay(20);
      await T.submit('cd ' + pRoom);
      NS.game.clearAfflictions();                                                // in case the route also armed a trap
      await T.submit('export GOLD=0');
      var pre53 = await seg('./banish');
      check('r53-chmod-refuses', /Strip it first/.test(pre53));
      await T.submit('chmod -x horror');
      var win53 = await seg('./banish');
      check('r53-chmod-solves', /collapses into harmless dust/.test(win53) && parseInt(S.session.env.GOLD, 10) === 30 &&
        !V.exists(pRoom + '/horror', {}) && !V.exists(pRoom + '/banish', {}));
    } else { check('r53-chmod-refuses', false); check('r53-chmod-solves', false); }
    // uniq (added for the hydra): adjacent-dupe collapse + counts
    var uOut = await seg('printf "a\\na\\nb\\n" | uniq -c');
    check('r53-uniq', /2 a/.test(uOut) && /1 b/.test(uOut));

    // R60: the crafting station forges a weapon from both reagents.
    var g60 = null, sd60 = 0;
    for (var cs = 1; cs <= 60 && !g60; cs++) { var gg60 = NS.generator.generate(cs, hardCfg(cs)); if (gg60.entries.some(function (e) { return /\/smelt$/.test(e.path); })) { g60 = gg60; sd60 = cs; } }
    check('r60-generated', !!g60);
    if (g60) {
      var cRoom = g60.entries.filter(function (e) { return /\/smelt$/.test(e.path); })[0].path.replace(/\/smelt$/, '');
      NS.game.newRandom({ seed: sd60, preset: 'hard' }); await delay(20);
      await T.submit('cd ' + cRoom);
      NS.game.clearAfflictions();
      var cold = await seg('./smelt');
      check('r60-cold', /BOTH reagents/.test(cold));
      // reagents are now scattered 1-2 rooms back; gather them via relative paths
      var land60 = cRoom.slice(0, cRoom.lastIndexOf('/')), gran60 = land60.slice(0, land60.lastIndexOf('/'));
      check('r60-reagents-scattered', !V.exists(cRoom + '/iron-shard', {}) && !V.exists(cRoom + '/dragon-ember', {}) &&
        V.exists(land60 + '/iron-shard', {}) && V.exists(gran60 + '/dragon-ember', {}));
      await T.submit('mv ../iron-shard crucible/');
      await T.submit('mv ../../dragon-ember crucible/');
      var hot = await seg('./smelt');
      check('r60-forges', /STARFORGED BLADE/.test(hot) && S.session.env.WEAPON === 'starforged-blade' && S.hasItem('starforged-blade'));
    } else { check('r60-cold', false); check('r60-forges', false); }

    // R64: assignment code round-trip, graded report in status + the artifact.
    var asgCode = await NS.menu.buildAssignment({ title: 'Lab 1', preset: 'casual', req: ['ls', 'grep', 'pipe'] });
    var asg = await NS.menu.parseAssignment(asgCode);
    check('r64-roundtrip', !!asg && asg.t === 'Lab 1' && asg.r.length === 3 && asgCode.indexOf('BQA1.') === 0);
    check('r64-bad-code', (await NS.menu.parseAssignment('BQA1.garbage')) === null && (await NS.menu.parseAssignment('nope')) === null);
    NS.game.startAssignment(asg); await delay(20);
    check('r64-starts', NS.game.isRandom() && !!S.session.assignment && S.session.assignment.title === 'Lab 1');
    await T.submit('ls');
    var rep0 = NS.game.assignmentReport();
    check('r64-partial', rep0.done >= 1 && rep0.done < rep0.total);
    await T.submit('echo needle | grep needle');                                 // grep AND pipe at once
    var rep1 = NS.game.assignmentReport();
    check('r64-complete', rep1.done === 3 && /Assignment: Lab 1 - 3 \/ 3/.test(await seg('status')));
    var art64 = NS.menu.buildHistoryText();
    check('r64-artifact', /# ASSIGNMENT: Lab 1/.test(art64) && /\[PASS\] grep/.test(art64) && /Result: 3 \/ 3/.test(art64));
    await T.submit('$SHELL'); await delay(20);                                   // death keeps the assignment
    check('r64-survives-death', !!S.session.assignment && S.session.assignment.title === 'Lab 1');
    NS.game.newRandom({ seed: 35, preset: 'normal' }); await delay(20);          // a new quest ends it
    check('r64-cleared-by-new', S.session.assignment === null);

    // ── R113/R114: quest log - DERIVED from the goal + fetch + assignment + deeds ──
    NS.game.newRandom({ seed: 77, preset: 'normal' }); await delay(20);
    var ql = NS.game.questLog();
    var qMain = ql.filter(function (q) { return q.cat === 'Main'; })[0];
    check('r113-main', !!qMain && qMain.size === 'L' && qMain.done === false && /Amulet/.test(qMain.name));
    var qDeeds = ql.filter(function (q) { return q.cat === 'Deed'; });
    check('r113-deeds-listed', qDeeds.length === 6 && qDeeds.every(function (q) { return q.done === false; }));
    NS.game.recordDeed('puzzle');                                                  // a recorded deed strikes through
    var qPuzzle = NS.game.questLog().filter(function (q) { return q.cat === 'Deed' && /puzzle/i.test(q.name); })[0];
    check('r113-deed-done', !!qPuzzle && qPuzzle.done === true);
    document.querySelector('#bq-hud [data-act="quest-log"]').click(); await delay(10);   // the scroll icon opens the modal
    var qBody = document.getElementById('bq-modal-body').innerHTML;
    check('r113-modal-opens', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'Quest Log' &&
      /Amulet/.test(qBody) && /bq-quest-cat-main/.test(qBody));
    check('r113-strikethrough', /bq-quest-item is-done/.test(qBody));              // the completed puzzle deed
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    // R114: an assignment becomes a custom quest whose objectives strike through
    var asgQ = await NS.menu.parseAssignment(await NS.menu.buildAssignment({ title: 'Lab Q', preset: 'casual', req: ['ls', 'grep'] }));
    NS.game.startAssignment(asgQ); await delay(20);
    var qAsg = NS.game.questLog().filter(function (q) { return q.cat === 'Assignment'; })[0];
    check('r114-assignment-quest', !!qAsg && qAsg.name === 'Lab Q' && qAsg.custom === true &&
      qAsg.objectives.length === 2 && qAsg.objectives.every(function (o) { return o.done === false; }));
    await T.submit('ls');
    var qAsg2 = NS.game.questLog().filter(function (q) { return q.cat === 'Assignment'; })[0];
    var lsObj = qAsg2.objectives.filter(function (o) { return o.name === 'ls'; })[0];
    check('r114-objective-strikes', !!lsObj && lsObj.done === true && qAsg2.done === false);
    check('r114-html', /bq-quest-cat-assignment/.test(NS.game.questLogHtml()) && /bq-quest-objs/.test(NS.game.questLogHtml()) && /Lab Q/.test(NS.game.questLogHtml()));

    // ── R115: acquired quests (store + discovery + completion) + R116: XP worth ──
    NS.game.newRandom({ seed: 123, preset: 'normal' }); await delay(20);
    var sq = S.session.quests || [];
    check('r115-seeded', sq.length >= 2 && sq.some(function (q) { return q.id === 'start-gold'; }) && sq.some(function (q) { return q.id === 'start-explore'; }));
    // the seeded quests merge into the quest log as Side quests carrying a reward
    var qSide = NS.game.questLog().filter(function (q) { return q.cat === 'Side' && /Amass 100 gold/.test(q.name); })[0];
    check('r115-in-log', !!qSide && qSide.done === false && !!qSide.reward && qSide.reward.xp === 30);
    // completion is DERIVED from the goal vs. live state
    check('r115-goal-gold', NS.game.questGoalDone({ type: 'gold', n: 100 }) === false && (function () { S.session.env.GOLD = '150'; return NS.game.questGoalDone({ type: 'gold', n: 100 }); })() === true);
    check('r115-goal-visit', NS.game.questGoalDone({ type: 'visit', target: NS.state.ENTRANCE }) === true && NS.game.questGoalDone({ type: 'visit', target: '/entrance/nowhere-xyz' }) === false);
    // completing a quest claims it once and awards its worth (XP)
    var xp115 = parseInt(S.session.env.XP, 10) || 0;
    var qctx = { interactive: true, env: S.session.env, io: { write: function () {} } };
    NS.game.checkQuests(qctx);
    var goldQ = (S.session.quests || []).filter(function (q) { return q.id === 'start-gold'; })[0];
    check('r115-complete-awards', !!goldQ && goldQ.claimed === true && (parseInt(S.session.env.XP, 10) || 0) >= xp115 + 30 &&
      NS.game.questLog().filter(function (q) { return /Amass 100 gold/.test(q.name); })[0].done === true);
    var xp115b = parseInt(S.session.env.XP, 10) || 0;
    NS.game.checkQuests(qctx);                                                     // a second pass must NOT re-award
    check('r115-claim-once', (parseInt(S.session.env.XP, 10) || 0) === xp115b);
    // scout quests are DISCOVERED on entering side rooms (gathered as you explore)
    var lvN = NS.share.level('normal');
    var g123 = NS.generator.generate(123, { seed: 123, preset: 'normal', depth: lvN.depth, dmgScale: lvN.dmgScale, hp: lvN.hp, encScale: lvN.encScale, lootScale: lvN.lootScale, branch: lvN.branch });
    var foundScout = false, rms = Object.keys(g123.meta.floorOf);
    for (var ri = 0; ri < rms.length && !foundScout; ri++) {
      NS.game.onEnter(rms[ri], qctx);
      foundScout = (S.session.quests || []).some(function (q) { return q.id.indexOf('scout-') === 0; });
    }
    check('r115-discovers', foundScout);
    // acquired quests ride Save/Load
    var qsave = await NS.game.saveState();
    NS.game.newRandom({ seed: 9, preset: 'normal' }); await delay(20);
    var qload = await NS.game.loadState(qsave); await delay(20);
    check('r115-saveload', !!(qload && qload.ok) && (S.session.quests || []).some(function (q) { return q.id === 'start-gold' && q.claimed === true; }));
    // R116: the quest log shows what a quest is worth - deed XP base + a reward chip
    var qlR = NS.game.questLog();
    var qPz = qlR.filter(function (q) { return q.cat === 'Deed' && /puzzle/i.test(q.name); })[0];
    check('r116-deed-reward', !!qPz && !!qPz.reward && qPz.reward.xp === 35);
    var qhtml = NS.game.questLogHtml();
    check('r116-html-chip', /bq-quest-reward/.test(qhtml) && /\+30 XP/.test(qhtml) && /\+35 XP/.test(qhtml));
    // R119: the terminal `quest` command lists the PRIMARY quests too (full log)
    var qOut = await seg('quest');
    check('r119-quest-full', /\(Main\)/.test(qOut) && /\(Side\)/.test(qOut) && /\(Deed\)/.test(qOut) && /\+35 XP/.test(qOut) && /Amulet of Bash/.test(qOut));

    NS.game.newRandom({ seed: 35, preset: 'normal' }); await delay(20);           // clear the assignment for later tests

    // Death rules: MERCIFUL is the default (keeps the pack); hardcore rolls a
    // whole new dungeon; classic still wipes when chosen.
    NS.game.newRandom({ seed: 36, preset: 'normal' }); await delay(20);          // no deathMode given
    check('death-default-merciful', NS.game.deathMode() === 'merciful');
    await T.submit('export GOLD=88'); await T.submit('export I=ruby');
    await T.submit('$SHELL'); await delay(20);
    check('death-merciful', S.session.env.GOLD === '88' && S.hasItem('ruby') &&
      S.session.env.HP === S.session.env.MAXHP && /MERCIFUL RULES/.test(outText()));
    NS.game.newRandom({ seed: 36, preset: 'normal', deathMode: 'classic' }); await delay(20);
    await T.submit('export I=ruby');
    await T.submit('$SHELL'); await delay(20);
    check('death-classic-wipes', S.session.env.I === 'dagger,leather' && !/ruby/.test(S.session.env.I));   // looted ruby wiped; starting gear re-granted
    var hcBefore = NS.game.code();
    NS.game.newRandom({ seed: 37, preset: 'casual', deathMode: 'hardcore' }); await delay(20);
    await T.submit('export GOLD=55');
    await T.submit('$SHELL'); await delay(20);
    // R91: a hardcore re-roll is a FRESH casual dungeon, so it grants the casual
    // starting stipend rather than 0 - the point is the 55 gold did NOT carry over.
    check('death-hardcore', NS.game.isRandom() && NS.game.code() !== hcBefore &&
      (parseInt(S.session.env.GOLD, 10) || 0) !== 55 && /HARDCORE/.test(outText()));

    // ── R75: less / more pager ────────────────────────────────────────────
    // less + more are registered and in the coverage list; a short text dumps,
    // a long one pages (Space reveals the next screen, q quits), driven headless
    // by terminal.sendKey.
    var covL = NS.game.commandCoverage();
    check('r75-registered', !!NS.coreutils.table.less && !!NS.coreutils.table.more &&
      covL.used.concat(covL.unused).indexOf('less') >= 0);
    var cwdL = S.session.cwd;
    var bigLines = []; for (var bi = 1; bi <= 30; bi++) bigLines.push('PGLINE-' + bi);
    V.writeFile(cwdL + '/bigscroll', bigLines.join('\n') + '\n', { exec: false });
    var lessStart = outText().length;
    var lp = T.submit('less bigscroll'); await delay(50);
    // page 1 only (PAGE=20): lines 1..20 shown, 21..30 still hidden. (No leading
    // \b on PGLINE-1: outText glues the echo line onto the first page line.)
    var firstPage = outText().slice(lessStart);
    check('r75-first-page', /PGLINE-1\n/.test(firstPage) && /PGLINE-20\b/.test(firstPage) && !/PGLINE-21\b/.test(firstPage));
    T.sendKey(' '); await delay(30);                         // page forward -> reveal 21..30
    T.sendKey('q'); await delay(30);                         // quit the pager
    await lp.catch(function () {});
    var lessAll = outText().slice(lessStart);
    check('r75-advances', /PGLINE-21\b/.test(lessAll) && /PGLINE-30\b/.test(lessAll));

    // ── R78: Sysadmin class, unlocked by a Totality win ───────────────────
    if (NS.game.clearTrophies) NS.game.clearTrophies();
    check('r78-locked', NS.game.classUnlocked('adventurer') && !NS.game.classUnlocked('sysadmin'));
    NS.game.recordVictory('totality', []);
    check('r78-unlocks', NS.game.classUnlocked('sysadmin'));
    NS.game.newRandom({ seed: 5, preset: 'normal', cls: 'sysadmin' }); await delay(20);
    check('r78-applies', S.session.env.CLASS === 'Sysadmin' && S.session.sudoer === true &&
      !!S.session.spells.chmod && !!S.session.spells.chown && !!S.session.spells.groups);
    if (NS.game.clearTrophies) NS.game.clearTrophies();
    NS.game.newRandom({ seed: 5, preset: 'normal', cls: 'sysadmin' }); await delay(20);   // now locked -> falls back
    check('r78-fallback', S.session.env.CLASS === 'Adventurer');

    // ── R73: assignment deeds ─────────────────────────────────────────────
    var asgD = await NS.menu.parseAssignment(await NS.menu.buildAssignment({ title: 'Deeds', preset: 'casual', req: ['ls', 'deed:puzzle'] }));
    check('r73-builds', !!asgD && asgD.r.indexOf('deed:puzzle') >= 0);
    NS.game.startAssignment(asgD); await delay(20);
    await T.submit('ls');
    var repD0 = NS.game.assignmentReport();
    check('r73-deed-pending', repD0.items.some(function (i) { return i.cmd === 'deed:puzzle' && !i.ok; }));
    NS.game.recordDeed('puzzle');
    var repD1 = NS.game.assignmentReport();
    check('r73-deed-done', repD1.items.some(function (i) { return i.cmd === 'deed:puzzle' && i.ok; }) && repD1.done === 2);
    check('r73-artifact', /\[PASS\] deed: solve a command puzzle/.test(NS.menu.buildHistoryText()));
    await T.submit('$SHELL'); await delay(20);               // a death keeps the assignment + deeds
    check('r73-survives-death', !!(S.session.deeds && S.session.deeds.puzzle) && !!S.session.assignment);

    // ── R80: mastery curriculum presets ───────────────────────────────────
    var asgC = await NS.menu.parseAssignment(await NS.menu.buildAssignment({ title: 'Week 3', preset: 'casual', req: ['grep'], feats: ['pipe'], heightenings: ['grep:i'] }));
    check('r80-builds', !!asgC && asgC.m === 1 && asgC.f.indexOf('pipe') >= 0 && asgC.h.indexOf('grep:i') >= 0);
    NS.game.startAssignment(asgC); await delay(20);
    check('r80-grants', S.session.gated === true && S.session.feats.pipe === true && S.session.heightenings['grep:i'] === true);
    await T.submit('$SHELL'); await delay(20);               // grants survive a death-reset
    check('r80-survives-death', S.session.gated === true && S.session.feats.pipe === true && S.session.heightenings['grep:i'] === true);
    var asgP = await NS.menu.parseAssignment(await NS.menu.buildAssignment({ title: 'Plain', preset: 'casual', req: ['ls'] }));
    NS.game.startAssignment(asgP); await delay(20);
    check('r80-plain-no-mastery', S.session.gated === false && asgP.m === undefined);

    // R71: the procedural puzzle pool gained the read-and-answer family
    // (cut/awk/diff/tac/comm). Their checker commands must exist...
    check('r71-cmds-exist', !!NS.coreutils.table.cut && !!NS.coreutils.table.awk &&
      !!NS.coreutils.table.diff && !!NS.coreutils.table.tac && !!NS.coreutils.table.comm);
    // ...and across a spread of seeds the generator plants at least one of them
    // (each marker file is unique to one new puzzle). Deterministic in the seeds.
    function collectNames(node, acc) {
      if (!node || !node.children) return acc;
      for (var ck in node.children) { acc[ck] = true; collectNames(node.children[ck], acc); }
      return acc;
    }
    var puzzleMarks = {};
    for (var psd = 1; psd <= 24; psd++) {
      NS.game.newRandom({ seed: psd, preset: 'hard', mastery: true });
      collectNames(NS.vfs.getRoot(), puzzleMarks);
    }
    var newMarks = ['ledger', 'census', 'seal-true', 'logbook', 'west-roster'].filter(function (m) { return puzzleMarks[m]; });
    check('r71-new-puzzles-planted', newMarks.length >= 1);

    // ── R83/R87/R86: new coreutils (a non-mastery dungeon so pipes/redirs are free)
    NS.game.newRandom({ seed: 9, preset: 'normal' }); await delay(20);
    var room83 = S.session.cwd;
    check('r83-registered', !!NS.coreutils.table.stat && !!NS.coreutils.table.who && !!NS.coreutils.table.which &&
      !!NS.coreutils.table.rmdir && !!NS.coreutils.table.umask && !!NS.coreutils.table.tee);
    await T.submit('echo hello > sfile');
    var statOut = await seg('stat sfile');
    check('r83-stat', /File: sfile/.test(statOut) && /regular file/.test(statOut) && /Access: \(0\d{3}\//.test(statOut));
    var whichOut = await seg('which grep');
    check('r83-which', /\/usr\/bin\/grep/.test(whichOut));
    var teeOut = await seg('echo teelo | tee teef');
    check('r83-tee', /teelo/.test(teeOut) && (V.readFile(room83 + '/teef', {}).content || '').indexOf('teelo') >= 0);
    await T.submit('mkdir emptyd');
    await T.submit('rmdir emptyd');
    check('r83-rmdir', !V.exists(room83 + '/emptyd', {}));
    var umOut = await seg('umask');
    check('r83-umask', /0\d{3}/.test(umOut));
    // R87 xxd + strings
    await T.submit('printf "ABCD" > hf');
    var xxdOut = await seg('xxd hf');
    check('r87-xxd', /4142 4344/.test(xxdOut) && /ABCD/.test(xxdOut));
    V.writeFile(room83 + '/binf', '\x01\x02hidden\x00secretword', { exec: false });
    var strOut = await seg('strings binf');
    check('r87-strings', /hidden/.test(strOut) && /secretword/.test(strOut));
    // R86 tar + gzip/gunzip
    await T.submit('mkdir tdir'); await T.submit('echo a1 > tdir/a'); await T.submit('echo b1 > tdir/b');
    await T.submit('tar -cf t.tar tdir');
    var tlist = await seg('tar -tf t.tar');
    check('r86-tar', V.exists(room83 + '/t.tar', {}) && /tdir\/a/.test(tlist));
    await T.submit('rm -r tdir');
    await T.submit('tar -xf t.tar');
    check('r86-tar-extract', V.exists(room83 + '/tdir/a', {}) && (V.readFile(room83 + '/tdir/a', {}).content || '').indexOf('a1') >= 0);
    await T.submit('echo squeezeme > gz.txt');
    await T.submit('gzip gz.txt'); await delay(20);
    check('r86-gzip', !V.exists(room83 + '/gz.txt', {}) && V.exists(room83 + '/gz.txt.gz', {}));
    await T.submit('gunzip gz.txt.gz'); await delay(20);
    check('r86-gunzip', V.exists(room83 + '/gz.txt', {}) && (V.readFile(room83 + '/gz.txt', {}).content || '').indexOf('squeezeme') >= 0);

    // ── R85: services + logs ──────────────────────────────────────────────
    check('r85-registered', !!NS.coreutils.table.systemctl && !!NS.coreutils.table.journalctl && !!NS.coreutils.table.shutdown);
    var sysAll = await seg('systemctl');
    check('r85-list', /nginx/.test(sysAll) && /catacombs/.test(sysAll));
    var sysFail = await seg('systemctl --failed');
    check('r85-failed', /nginx/.test(sysFail) && /failed/.test(sysFail));
    var jcOut = await seg('journalctl -u nginx');
    check('r85-journal', /nginx/.test(jcOut) && /Failed/.test(jcOut));
    await T.submit('systemctl start nginx');
    check('r85-start', S.session.services['nginx.service'].active === true);
    var shutOut = await seg('shutdown');
    check('r85-shutdown', /denied|root/.test(shutOut) && S.hp() > 0);

    // ── R88: network diagnostics ──────────────────────────────────────────
    check('r88-registered', !!NS.coreutils.table.ip && !!NS.coreutils.table.ping && !!NS.coreutils.table.traceroute && !!NS.coreutils.table.dig && !!NS.coreutils.table.arp);
    var ipOut = await seg('ip a');
    check('r88-ip', /eth0/.test(ipOut) && /10\.0\.0\.1/.test(ipOut));
    var ipHelp = await seg('ip');                                  // bare ip -> usage pointing at `ip a`
    check('r88-ip-help', /Usage: ip/.test(ipHelp) && /ip a/.test(ipHelp) && !/eth0/.test(ipHelp));
    var pingOut = await seg('ping catacombs');
    check('r88-ping', /PING catacombs/.test(pingOut) && /icmp_seq=1/.test(pingOut) && /0% packet loss/.test(pingOut));
    var pingBad = await seg('ping nowhere.invalid');
    check('r88-ping-unknown', /not known/.test(pingBad));
    var digOut = await seg('dig gateway');
    check('r88-dig', /ANSWER SECTION/.test(digOut) && /10\.0\.0\.254/.test(digOut));
    var digBogus = await seg('dig nowhere.invalid');              // unknown name -> a bogus A record, not NXDOMAIN
    check('r88-dig-bogus', /ANSWER SECTION/.test(digBogus) && /\bIN\s+A\s+\d+\.\d+\.\d+\.\d+/.test(digBogus) && !/NXDOMAIN/.test(digBogus));

    // ── R84: system-info simulation (procs + gauges) ──────────────────────
    check('r84-registered', !!NS.coreutils.table.ps && !!NS.coreutils.table.top && !!NS.coreutils.table.kill &&
      !!NS.coreutils.table.free && !!NS.coreutils.table.df && !!NS.coreutils.table.du && !!NS.coreutils.table.uptime &&
      !!NS.coreutils.table.uname && !!NS.coreutils.table.lscpu && !!NS.coreutils.table.lsblk && !!NS.coreutils.table.dmesg && !!NS.coreutils.table.env);
    var psAll = await seg('ps aux');
    check('r84-ps', /PID/.test(psAll) && /cryptominer/.test(psAll) && /\b666\b/.test(psAll));
    var psMine = await seg('ps');                                  // no args -> only my own
    check('r84-ps-self', /bash/.test(psMine) && !/cryptominer/.test(psMine));
    var topOut = await seg('top');
    check('r84-top', /load average/.test(topOut) && /cryptominer/.test(topOut) && /%Cpu/.test(topOut));
    var killBad = await seg('kill 1');
    check('r84-kill-init', /not permitted/.test(killBad));
    await T.submit('kill 666');                                    // slay the hog
    var psAfter = await seg('ps aux');
    check('r84-kill', !/cryptominer/.test(psAfter));
    var freeOut = await seg('free -h');
    check('r84-free', /Mem:/.test(freeOut) && /Gi/.test(freeOut));
    var dfOut = await seg('df -h');
    check('r84-df', /Filesystem/.test(dfOut) && /\/dev\/sda1/.test(dfOut) && /Mounted on/.test(dfOut));
    await T.submit('mkdir dudir'); await T.submit('echo hello-there-disk > dudir/f');
    var duOut = await seg('du -s dudir');
    check('r84-du', /\d+\s+dudir/.test(duOut));
    var unameOut = await seg('uname -a');
    check('r84-uname', /Linux/.test(unameOut) && /x86_64/.test(unameOut));
    var envOut = await seg('env');
    check('r84-env', /HP=/.test(envOut) && /GOLD=/.test(envOut));
    check('r84-misc', /load average/.test(await seg('uptime')) && /Architecture/.test(await seg('lscpu')) &&
      /NAME/.test(await seg('lsblk')) && /Linux version/.test(await seg('dmesg')));

    // ── R81: theme packs (vocabulary rides the adventure code) ────────────
    check('r81-themes-exist', NS.generator.THEMES.length >= 5 && NS.generator.THEMES[0].key === 'catacombs');
    // theme 0 code is the legacy 12-char form, byte-identical to a pre-theme encode
    var c0 = NS.share.encode({ seed: 42, preset: 'normal', depth: 7, dmgScale: 1, hp: 10, gameMode: 'guru', theme: 0 });
    var cNo = NS.share.encode({ seed: 42, preset: 'normal', depth: 7, dmgScale: 1, hp: 10, gameMode: 'guru' });
    check('r81-theme0-legacy', c0.replace(/-/g, '').length === 12 && c0 === cNo && NS.share.decode(c0).theme === 0);
    // a themed code is 13 chars and carries the theme through decode
    var c3 = NS.share.encode({ seed: 42, preset: 'normal', depth: 7, dmgScale: 1, hp: 10, gameMode: 'guru', theme: 3 });
    var d3 = NS.share.decode(c3);
    check('r81-themed-code', c3.replace(/-/g, '').length === 13 && d3.theme === 3 && d3.seed === 42 && d3.preset === 'normal' && d3.gameMode === 'guru');
    // theme 0 dungeon paths are IDENTICAL to a no-theme generate (same seed) - back-compat
    var pathsOf = function (g) { return JSON.stringify(g.entries.map(function (e) { return e.path; })); };
    var cfg81 = { preset: 'normal', depth: 7, dmgScale: 1, encScale: 1, lootScale: 1, branch: 0.3, gameMode: 'guru' };
    var gA = NS.generator.generate(9, cfg81), gB = NS.generator.generate(9, { preset: 'normal', depth: 7, dmgScale: 1, encScale: 1, lootScale: 1, branch: 0.3, gameMode: 'guru', theme: 0 });
    check('r81-theme0-identical', pathsOf(gA) === pathsOf(gB));
    // a themed dungeon uses the theme's vocabulary + hostname
    NS.game.newRandom({ seed: 5, preset: 'normal', theme: 1 }); await delay(20);   // greenwood
    check('r81-themed-host', S.session.env.HOSTNAME === 'greenwood' && NS.game.theme() === 1 && NS.game.themeName() === 'Greenwood');
    var roomsG = NS.generator.generate(5, { preset: 'normal', depth: 7, dmgScale: 1, encScale: 1, lootScale: 1, branch: 0.3, gameMode: 'guru', theme: 1 })
      .entries.filter(function (e) { return e.type === 'dir'; }).map(function (e) { return e.path.split('/').pop(); });
    check('r81-themed-rooms', roomsG.some(function (n) { return NS.generator.THEMES[1].rooms.indexOf(n) >= 0; }));
    // theme-specific MONSTERS: each non-catacombs theme has a full 27-name roster
    // (difficulty-ordered), and generated foes use the themed name (catacombs keeps base)
    check('theme-monster-rosters', NS.generator.THEMES[1].mon.length === 27 && NS.generator.THEMES[4].mon[26] === 'the Balefire Dragon' &&
      !NS.generator.THEMES[0].mon);   // catacombs has no override
    var monG = NS.generator.generate(5, { preset: 'normal', depth: 7, dmgScale: 1, encScale: 1.6, lootScale: 1, branch: 0.3, gameMode: 'guru', theme: 4 })
      .entries.filter(function (e) { return /bq-seen/.test(e.content || ''); });
    var perdMon = NS.generator.THEMES[4].mon;
    check('r81-themed-monster', monG.length > 0 && monG.some(function (e) { return perdMon.some(function (n) { return e.content.indexOf('"' + n + '"') >= 0; }); }));
    // theme-specific ENDINGS: each theme reskins amulet/boss/secret win prose
    check('theme-endings', NS.generator.THEMES[1].endings.amulet.title === 'Out of the Greenwood' &&
      NS.generator.THEMES[3].endings.secret.grats === 'ABSOLUTION.' && NS.generator.THEMES[4].endings.boss.title === 'The Forge Goes Cold' &&
      !NS.generator.THEMES[0].endings);   // catacombs uses the generic ENDINGS
    // the themed code round-trips through Save/Load back to the same theme
    NS.game.newRandom({ seed: 5, preset: 'normal', theme: 2 }); await delay(20);   // fey
    check('r81-code-themed', (NS.game.code() || '').replace(/-/g, '').length === 13 && NS.game.theme() === 2);
    NS.game.newRandom({ seed: 1, preset: 'normal' }); await delay(20);             // back to catacombs for later tests
    check('r81-default-catacombs', S.session.env.HOSTNAME === 'catacombs' && NS.game.theme() === 0);

    // R94-R97: six MORE themes (Stacks/Starship/Cloud/Frostfell/Necropolis/Clockwork)
    check('new-themes', NS.generator.THEMES.length === 11 && NS.generator.THEMES[5].key === 'stacks' &&
      NS.generator.THEMES[10].key === 'clockwork' && NS.generator.THEMES[8].mon.length === 27 && !!NS.generator.THEMES[6].endings.amulet);
    // codec now carries a 4-bit theme (>8 themes) and round-trips a high index
    var cHi = NS.share.encode({ seed: 77, preset: 'hard', depth: 9, dmgScale: 1.3, hp: 10, gameMode: 'guru', theme: 10 });
    var dHi = NS.share.decode(cHi);
    check('codec-4bit-theme', cHi.replace(/-/g, '').length === 13 && dHi.theme === 10 && dHi.seed === 77 && dHi.preset === 'hard');
    // R98: themed TRAP mechanisms (a perdition dungeon uses ember-jet/lava-vent/cinder-trap, not tripwire)
    var perdTraps = ['ember-jet', 'lava-vent', 'cinder-trap'], gT = null;
    for (var tt = 1; tt <= 30 && !gT; tt++) { var ggt = NS.generator.generate(tt, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru', theme: 4 }); if (Object.keys(ggt.meta.trapOf || {}).length) gT = ggt; }
    check('r98-themed-traps', !!gT && Object.keys(gT.meta.trapOf).every(function (rm) { return perdTraps.indexOf(gT.meta.trapOf[rm].file) >= 0; }));
    // R102: per-theme entry cue exists
    check('r102-theme-cue', typeof NS.theme.playThemeCue === 'function');
    // pickup ALWAYS asks equip-or-store (user 2026-06-13): a found weapon script prompts + has both branches
    var wpk = NS.generator.generate(7, { preset: 'normal', depth: 7, dmgScale: 1, encScale: 1, lootScale: 1.6, branch: 0.3, gameMode: 'guru' })
      .entries.filter(function (e) { return /You find a well-balanced/.test(e.content || ''); })[0];
    check('pickup-equip-or-store', !!wpk && /stow it\?/.test(wpk.content) && /bq-equip weapon/.test(wpk.content) && !/-z "\$WEAPON"/.test(wpk.content));

    // ── R82: SSH portals (travel to a themed realm and back; pack carries) ──
    NS.game.newRandom({ seed: 7, preset: 'normal' }); await delay(20);
    check('r82-registered', !!NS.builtins.table.ssh && !!NS.builtins.table.logout && NS.game.realmList().length >= 4);
    var sshList = await seg('ssh');
    check('r82-list', /greenwood\.realm/.test(sshList) && /known_hosts/.test(sshList));
    var sshBad = await seg('ssh adventurer@nowhere.realm');
    check('r82-bad-host', /Could not resolve hostname/.test(sshBad));
    await T.submit('export I=ruby'); await T.submit('export GOLD=123');
    var homeHost = S.session.env.HOSTNAME;
    // ssh in: host-key fingerprint (yes), then the wayfarers' pass
    var sshGo = T.submit('ssh adventurer@greenwood.realm'); await delay(40);
    await T.submit('yes'); await delay(30);
    await T.submit('wayfarer'); await delay(30);
    await sshGo.catch(function () {});
    check('r82-entered', S.session.env.HOSTNAME === 'greenwood' && NS.game.inRealm() && NS.game.realmDepth() === 1 &&
      S.hasItem('ruby') && S.session.env.GOLD === '123');               // pack + gold carried across
    check('r82-realm-world', V.exists('/entrance/stairs', {}) && NS.game.theme() === 1 && /greenwood/.test(S.session.env.HOSTNAME));
    // exit back home: world + hostname restored, pack still carried
    await T.submit('exit'); await delay(30);
    check('r82-returned', S.session.env.HOSTNAME === homeHost && !NS.game.inRealm() && NS.game.realmDepth() === 0 && S.hasItem('ruby'));
    // known_hosts remembered: a second connect skips the fingerprint (password only)
    var ssh2 = T.submit('ssh adventurer@greenwood.realm'); await delay(40);
    await T.submit('wayfarer'); await delay(30);
    await ssh2.catch(function () {});
    check('r82-known-host', NS.game.inRealm() && S.session.env.HOSTNAME === 'greenwood');
    await T.submit('logout'); await delay(30);
    check('r82-logout', !NS.game.inRealm() && S.session.env.HOSTNAME === homeHost);
    var manSsh = await seg('man ssh');
    check('r82-man', /wayfarer/.test(manSsh) && /realm/.test(manSsh));

    // ── R103: SSH fetch-quests (courier -> realm relic -> deliver home) ────
    NS.game.newRandom({ seed: 9, preset: 'normal' }); await delay(20);
    check('r103-courier-planted', V.exists('/entrance/courier', {}));
    S.session.fetchQuest = null;
    await T.submit('cd /entrance');
    var assignOut = await seg('./courier');                          // assign a contract
    var fq = S.session.fetchQuest;
    check('r103-quest-assigned', !!fq && !!fq.relic && NS.game.realmList().indexOf(fq.realm) >= 0);
    check('r103-pw-hint', /wayfarer/.test(assignOut) && /man ssh/.test(assignOut));   // courier reveals how to auth
    if (fq) {
      var gold0 = parseInt(S.session.env.GOLD, 10) || 0;
      var go = T.submit('ssh adventurer@' + fq.realm); await delay(40);
      await T.submit('yes'); await delay(30); await T.submit('wayfarer'); await delay(30);
      await go.catch(function () {});
      check('r103-relic-in-realm', NS.game.inRealm() && V.exists('/entrance/' + fq.relic, {}));
      await T.submit('./' + fq.relic);                               // grab the relic
      check('r103-relic-taken', S.hasItem(fq.relic));
      await T.submit('exit'); await delay(30);                       // carry it home
      check('r103-relic-home', !NS.game.inRealm() && S.hasItem(fq.relic));
      await T.submit('./courier');                                   // deliver for gold
      check('r103-delivered', !S.session.fetchQuest && !S.hasItem(fq.relic) && (parseInt(S.session.env.GOLD, 10) || 0) > gold0);
    } else { check('r103-relic-in-realm', false); check('r103-relic-taken', false); check('r103-relic-home', false); check('r103-delivered', false); }

    // ── R99: opt-in TRICK MONSTERS (off = byte-identical; on = a trick set-piece) ──
    var r99cfg = { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru' };
    var pNo = JSON.stringify(NS.generator.generate(9, r99cfg).entries.map(function (e) { return e.path; }));
    var pOff = JSON.stringify(NS.generator.generate(9, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru', tricks: false }).entries.map(function (e) { return e.path; }));
    check('r99-off-identical', pNo === pOff);   // toggle OFF must not shift the maze
    var sawTrick = false;
    for (var tk = 1; tk <= 16 && !sawTrick; tk++) {
      if (NS.generator.generate(tk, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru', tricks: true })
        .entries.some(function (e) { return /\/(chest|horror|disperse)$/.test(e.path); })) sawTrick = true;
    }
    check('r99-trick-planted', sawTrick);
    // the encrypted-horror's cipher base64-decodes to the exact weakness its script checks
    var gH = null;
    for (var hh = 1; hh <= 20 && !gH; hh++) { var ggh = NS.generator.generate(hh, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.15, lootScale: 0.85, branch: 0.5, gameMode: 'guru', tricks: true }); if (ggh.entries.some(function (e) { return /\/horror$/.test(e.path); })) gH = ggh; }
    if (gH) {
      var hroom = gH.entries.filter(function (e) { return /\/horror$/.test(e.path); })[0].path.replace(/\/horror$/, '');
      var cipherE = gH.entries.filter(function (e) { return e.path === hroom + '/cipher'; })[0];
      var horrorE = gH.entries.filter(function (e) { return e.path === hroom + '/horror'; })[0];
      var word = (cipherE && cipherE.content) ? atob(cipherE.content.trim()) : '';
      check('r99-horror-cipher', !!cipherE && !!horrorE && !!word && horrorE.content.indexOf('"$ANS" = "' + word + '"') >= 0);
    } else { check('r99-horror-cipher', false); }
    // R99 v2: fork-bomb / zombie / symlink-serpent set-pieces all appear (tricks on)
    var sawFork = false, sawZombie = false, sawSerpent = false;
    for (var tv = 1; tv <= 40; tv++) {
      var gv = NS.generator.generate(tv, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru', tricks: true });
      gv.entries.forEach(function (e) {
        if (/\/fork-bomb$/.test(e.path)) sawFork = true;
        if (/\/zombie$/.test(e.path) && /kill -9/.test(e.content || '')) sawZombie = true;
        if (/\/serpent$/.test(e.path) && e.type === 'link') sawSerpent = true;
      });
    }
    check('r99v2-mechanics', sawFork && sawZombie && sawSerpent);
    // the zombie is a defunct PROCESS in ps that `kill -9` reaps
    S.session.procs = null;
    await T.submit('bq-zombie wake');
    var psZ = await seg('ps aux');
    check('r99v2-zombie-proc', /\[zombie\] <defunct>/.test(psZ) && /\b6666\b/.test(psZ));
    await T.submit('kill -9 6666');
    check('r99v2-zombie-reaped', !/zombie/.test(await seg('ps aux')));

    // ── R112: monsters sometimes drop GEAR with a magic plus scaled by the HP gap ──
    var sawGearDrop = false, gearDropOk = true;
    for (var gd = 1; gd <= 20; gd++) {
      NS.generator.generate(gd, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru' }).entries.forEach(function (e) {
        if (e.content && /was guarding a/.test(e.content)) {
          sawGearDrop = true;
          if (!/PLUS=/.test(e.content) || !/GAP=/.test(e.content) || !/bq-equip/.test(e.content)) gearDropOk = false;
        }
      });
    }
    check('r112-gear-drops', sawGearDrop && gearDropOk);

    // ── Totality finale: dragon hoard (warded until kill) + /bin delegation + loot ──
    var tmG = NS.generator.totality(123, { preset: 'normal', depth: 7, dmgScale: 1, branch: 0.3, encScale: 1, lootScale: 1 });
    var throne = tmG.meta.throneRoom;
    var hoardE = tmG.entries.filter(function (e) { return e.path === throne + '/hoard'; })[0];
    var wardE = tmG.entries.filter(function (e) { return e.path === throne + '/.dragon-ward'; })[0];
    var sudoE = tmG.entries.filter(function (e) { return e.path === throne + '/sudozar'; })[0];
    check('hoard-warded', !!hoardE && !!wardE && /\.dragon-ward/.test(hoardE.content) && /runesteel-greatsword/.test(hoardE.content) && /GOLD\+3000/.test(hoardE.content));
    check('hoard-unlocks-on-kill', !!sudoE && /rm -f \.dragon-ward/.test(sudoE.content));
    // TM /bin executables DELEGATE to the real command (not silent no-ops) - user 2026-06-13
    var binGrep = tmG.entries.filter(function (e) { return e.path === '/bin/grep'; })[0];
    check('tm-bin-delegates', !!binGrep && /grep "\$@"/.test(binGrep.content));
    // R142: a bare run (no args + no pipe) prints a usage pointer; unimplemented names say so
    check('r142-bin-usage-hint', !!binGrep && /needs arguments or piped input/.test(binGrep.content) && /\[ -t 0 \]/.test(binGrep.content));
    var binPy = tmG.entries.filter(function (e) { return e.path === '/usr/bin/python3'; })[0];
    check('r142-bin-unimplemented', !!binPy && /not installed in the catacombs/.test(binPy.content) && !/python3 "\$@"/.test(binPy.content));
    // the new `[ -t 0 ]` test: fd 0 is a terminal at the top level, NOT behind a pipe
    NS.game.newRandom({ seed: 5, preset: 'normal', mastery: false }); await delay(20);   // non-mastery so the pipe is free
    check('r142-test-t-tty', /R=0\b/.test((await seg('[ -t 0 ]; echo R=$?')).replace(/\x1b\[[0-9;]*m/g, '')));
    check('r142-test-t-piped', /R=1\b/.test((await seg('echo x | [ -t 0 ]; echo R=$?')).replace(/\x1b\[[0-9;]*m/g, '')));
    // loot economy: monster gold drops are bigger now (min casual drop well above the old floor)
    var bigGold = [];
    for (var lg = 1; lg <= 8; lg++) {
      NS.generator.generate(lg, { preset: 'casual', depth: 5, dmgScale: 0.6, encScale: 0.7, lootScale: 1.3, branch: 0.12, gameMode: 'guru' }).entries.forEach(function (e) {
        if (e.content && e.content.indexOf('bq-seen') >= 0) { var m = /let GOLD=GOLD\+(\d+)/.exec(e.content); if (m) bigGold.push(parseInt(m[1], 10)); }
      });
    }
    check('loot-gold-bigger', bigGold.length > 0 && Math.min.apply(null, bigGold) >= 20);   // was >=8 before the bump
    // ── R90: gold drops scale UP with lootScale (every casual monster gold drop
    // is bigger than the 5-floor base; min would be 5 unscaled, >=8 proves scaling)
    var casGold = [];
    for (var gs90 = 1; gs90 <= 8; gs90++) {
      NS.generator.generate(gs90, { preset: 'casual', depth: 5, dmgScale: 0.6, encScale: 0.7, lootScale: 1.3, branch: 0.12, gameMode: 'guru' }).entries.forEach(function (e) {
        if (e.content && e.content.indexOf('bq-seen') >= 0) { var m = /let GOLD=GOLD\+(\d+)/.exec(e.content); if (m) casGold.push(parseInt(m[1], 10)); }
      });
    }
    check('r90-gold-bigger', casGold.length > 0 && Math.min.apply(null, casGold) >= 8);

    // ── R91: per-preset starting-gold stipend (skipped on a fair race) ────
    if (NS.game.clearTrophies) NS.game.clearTrophies();
    check('r91-levels-startgold', NS.share.LEVELS[0].startGold === 60 && NS.share.LEVELS[1].startGold === 30);
    NS.game.newRandom({ seed: 8, preset: 'casual' }); await delay(20);
    check('r91-stipend', (parseInt(S.session.env.GOLD, 10) || 0) >= 60);
    NS.game.newRandom({ seed: 8, preset: 'casual', fair: true }); await delay(20);
    check('r91-fair-skips', (parseInt(S.session.env.GOLD, 10) || 0) === 0);

    // ── R92: difficulty-scaled shop economy (cheaper buys + better sell-back) ─
    NS.game.newRandom({ seed: 8, preset: 'casual' }); await delay(20);
    var ecC = NS.game.econ();
    check('r92-econ-casual', ecC.buy < 1 && ecC.sell > 1);
    await T.submit('export GOLD=0'); await T.submit('export I=ruby');
    await T.submit('bq-sell ruby');
    check('r92-sell-bonus', (parseInt(S.session.env.GOLD, 10) || 0) === 113);   // ruby 75 * 1.5 (casual sell bonus)
    NS.game.newRandom({ seed: 8, preset: 'normal' }); await delay(20);
    check('r92-econ-normal', NS.game.econ().buy === 1 && NS.game.econ().sell === 1);

    // ── R89: random / respawning monsters ─────────────────────────────────
    NS.game.newRandom({ seed: 12, preset: 'normal', respawn: true }); await delay(20);
    check('r89-on', NS.game.respawnInfo().on === true);
    var gg89 = NS.generator.generate(12, { preset: 'normal', depth: 7, dmgScale: 1, hp: 10, encScale: 1, lootScale: 1, branch: 0.3, gameMode: 'guru' });
    var fr89 = Object.keys(gg89.meta.floorOf).filter(function (p) { return /^\/entrance\/[^/]+$/.test(p); })[0];
    check('r89-floorroom', !!fr89);
    await T.submit('cd ' + fr89);
    var before89 = Object.keys(V.resolve(fr89, { followFinal: true }).node.children);
    V.writeFile(fr89 + '/carcass', 'a dead thing rots here\n', { exec: false });
    var spawned89 = NS.game.respawnTick(true);
    var after89 = V.resolve(fr89, { followFinal: true }).node.children;
    var newF89 = Object.keys(after89).filter(function (n) { return before89.indexOf(n) < 0 && n !== 'carcass' && after89[n].type === 'file'; });
    check('r89-respawn', spawned89 >= 1 && !after89.carcass && newF89.length >= 1);
    V.writeFile(fr89 + '/carcass', 'x\n', { exec: false });
    V.rm(fr89 + '/carcass', { force: true });                       // razing the body stops the room respawning
    check('r89-rm-carcass-stops', NS.game.respawnTick(true) === 0);
    NS.game.newRandom({ seed: 12, preset: 'normal' }); await delay(20);   // off when not requested (the UI/boot pass respawn:true)
    check('r89-off-default', NS.game.respawnInfo().on === false);
    // the respawn's sealed strongbox grants floor-scaled XP when the Infiltrator cracks it
    var rfLocked = null;
    for (var rf = 1; rf <= 50 && !rfLocked; rf++) { var fol = NS.generator.respawnFoe(5, 9, rf, { dmgScale: 1 }); if (fol.locked) rfLocked = fol.locked; }
    check('xp-respawn-strongbox', !!rfLocked && /bq-xp \d+/.test(rfLocked.content));

    // ── R93: Infiltrator class (steal sealed loot past its lock) ──────────
    check('r93-class-listed', !!(NS.game.CLASSES && NS.game.CLASSES.infiltrator) && NS.game.classUnlocked('infiltrator'));
    NS.game.newRandom({ seed: 3, preset: 'normal', cls: 'infiltrator' }); await delay(20);
    check('r93-applies', S.session.env.CLASS === 'Infiltrator' && S.session.infiltrator === true && !!S.session.spells.find);
    var sroom = S.session.cwd;
    V.writeFile(sroom + '/strongbox', '#!/bin/bash\nexport I="ruby,$I"\nrm -f "$0"\n', { exec: true });
    V.chown(sroom + '/strongbox', 'crypt', {}); V.chmod(sroom + '/strongbox', parseInt('700', 8), {});
    check('r93-sealed', !V.canAccess(V.resolve(sroom + '/strongbox', { followFinal: true }).node, 'x', 'adventurer'));
    await T.submit('export HP=999'); await T.submit('export MAXHP=999');
    for (var si93 = 0; si93 < 14 && !S.hasItem('ruby'); si93++) { await T.submit('steal strongbox'); }
    check('r93-steal', S.hasItem('ruby') && !V.exists(sroom + '/strongbox', {}));
    NS.game.newRandom({ seed: 3, preset: 'normal', cls: 'adventurer' }); await delay(20);
    var sroom2 = S.session.cwd;
    V.writeFile(sroom2 + '/box2', '#!/bin/bash\necho hi\n', { exec: true });
    V.chown(sroom2 + '/box2', 'crypt', {}); V.chmod(sroom2 + '/box2', parseInt('700', 8), {});
    var noSteal = await seg('steal box2');
    check('r93-needs-class', /Infiltrator/.test(noSteal) && !S.session.infiltrator);

    // gear/treasure pickups ALLOW DUPLICATES now (stack in the pack to sell);
    // they never refuse-and-delete (user 2026-06-13).
    var sawGear = false, gearOk = true;
    for (var gc = 1; gc <= 12; gc++) {
      NS.generator.generate(gc, { preset: 'hard', depth: 9, dmgScale: 1, encScale: 1, lootScale: 1.5, branch: 0.4, gameMode: 'guru' }).entries.forEach(function (e) {
        if (e.content && /(You find a well-balanced|You find a suit of|and pocket it|stow it\?)/.test(e.content)) {
          sawGear = true;
          if (/You already carry|Nothing of worth/.test(e.content) || !/export I=/.test(e.content)) gearOk = false;
        }
      });
    }
    check('gear-dupes-allowed', sawGear && gearOk);

    // XP for USING utility items: spellstones (learn), magic scrolls (use),
    // and the relay solve - growth/mastery actions, not loot pickups.
    var sawStone = false, stoneXp = true, sawScroll = false, scrollXp = true, sawAsm = false, asmXp = true;
    for (var ux = 1; ux <= 24; ux++) {
      NS.generator.generate(ux, { preset: 'normal', depth: 8, dmgScale: 1, encScale: 1.5, lootScale: 1.6, branch: 0.5, gameMode: 'guru' }).entries.forEach(function (e) {
        var c = e.content || '';
        if (/\/spellstone$/.test(e.path)) { sawStone = true; if (!/bq-xp/.test(c)) stoneXp = false; }
        if (/\/scroll-of-/.test(e.path)) { sawScroll = true; if (!/bq-xp/.test(c)) scrollXp = false; }
        if (/\/assemble$/.test(e.path)) { sawAsm = true; if (!/bq-xp/.test(c)) asmXp = false; }
      });
    }
    check('xp-spellstone', sawStone && stoneXp);
    check('xp-magic-scroll', sawScroll && scrollXp);
    check('xp-relay-solve', sawAsm && asmXp);
    // ...and that XP SCALES with dungeon floor: every spellstone's award equals
    // round(20 * (1 + (floor-1)*0.5)), and deeper ones exceed the floor-1 base.
    var scaleOk = true, sawDeep = false, sawAny = false;
    for (var xf = 1; xf <= 30; xf++) {
      var gxf = NS.generator.generate(xf, { preset: 'normal', depth: 9, dmgScale: 1, encScale: 1.5, lootScale: 1.6, branch: 0.5, gameMode: 'guru' });
      var fo = gxf.meta.floorOf;
      gxf.entries.forEach(function (e) {
        if (!/\/spellstone$/.test(e.path)) return;
        var fl = fo[e.path.replace(/\/spellstone$/, '')]; if (fl == null) return;
        var m = /bq-xp (\d+)/.exec(e.content || ''), want = Math.round(20 * (1 + (Math.max(1, fl) - 1) * 0.5));
        sawAny = true;
        if (!m || parseInt(m[1], 10) !== want) scaleOk = false;
        if (fl >= 2 && m && parseInt(m[1], 10) > 20) sawDeep = true;
      });
    }
    check('xp-scales-floor', sawAny && scaleOk && sawDeep);
    // live: a found spellstone grants XP and crumbles
    var gstone = null, sdSt = 0;
    for (var st = 1; st <= 30 && !gstone; st++) { var gg = NS.generator.generate(st, { preset: 'normal', depth: 8, dmgScale: 1, encScale: 1.5, lootScale: 1.6, branch: 0.5, gameMode: 'guru' }); var sp = gg.entries.filter(function (e) { return /\/spellstone$/.test(e.path); })[0]; if (sp) { gstone = sp.path; sdSt = st; } }
    if (gstone) {
      NS.game.newRandom({ seed: sdSt, preset: 'normal', depth: 8, dmgScale: 1, encScale: 1.5, lootScale: 1.6, branch: 0.5 }); await delay(20);
      await T.submit('cd ' + gstone.replace(/\/spellstone$/, '')); NS.game.clearAfflictions();
      var xpBefore = parseInt(S.session.env.XP, 10) || 0;
      await T.submit('./spellstone');
      check('xp-spellstone-live', (parseInt(S.session.env.XP, 10) || 0) > xpBefore && !V.exists(gstone, {}));
    } else { check('xp-spellstone-live', false); }
    // live: picking up a gem you ALREADY hold STACKS it in the pack (to sell), not refused
    NS.game.newRandom({ seed: 5, preset: 'normal' }); await delay(20);
    var aroom = S.session.cwd;
    await T.submit('export I=ruby');
    V.writeFile(aroom + '/agate', '#!/bin/bash\necho "You find a glittering ruby and pocket it."\nexport I="ruby,$I"\nrm -f "$0"\n', { exec: true });
    var dupOut = await seg('./agate');
    var dupInv = String(S.session.env.I || '').split(',');
    var rubies = dupInv.filter(function (x) { return NS.util.baseItem(x) === 'ruby'; }).length;   // R132: stacked as ruby + ruby.1
    check('dup-pickup-stacks', /pocket it/.test(dupOut) && !/Nothing of worth/.test(dupOut) && rubies === 2 &&
      dupInv.indexOf('ruby') >= 0 && dupInv.indexOf('ruby.1') >= 0);

    // player-facing `equip`/`wield`/`wear`: swap to gear you ALREADY carry
    NS.game.newRandom({ seed: 7, preset: 'normal' }); await delay(20);
    await T.submit('export I=mace,short-bow,plate,ruby'); await T.submit('export WEAPON=mace');
    await T.submit('equip short-bow');
    check('equip-swaps-weapon', S.session.env.WEAPON === 'short-bow' && S.session.env.WSIDES === '6');
    await T.submit('wield mace');
    check('wield-alias', S.session.env.WEAPON === 'mace' && S.session.env.WSIDES === '4');
    await T.submit('wear plate');
    check('wear-armor', S.session.env.ARMOR === 'plate' && (parseInt(S.session.env.AARM, 10) || 0) === 8);
    var notMine = await seg('equip large-shield');     // not in the pack
    check('equip-not-carried', /not carrying/i.test(notMine));
    var notGear = await seg('equip ruby');             // carried, but not equippable (R110: also not a magic item)
    check('equip-not-gear', /not something you can equip/i.test(notGear));

    // ── `ll` uses -a whenever -a is available (user follow-up) ────────────
    NS.game.newRandom({ seed: 4, preset: 'normal', mastery: true }); await delay(20);
    check('ll-mastery-plain', S.session.aliases.ll === 'ls -lh');     // -a still an earned switch
    await T.submit('bq-heighten ls a');
    check('ll-after-heighten', S.session.aliases.ll === 'ls -alh');   // bought -a -> ll reveals dotfiles
    NS.game.newRandom({ seed: 4, preset: 'normal', mastery: false }); await delay(20);
    check('ll-nonmastery', S.session.aliases.ll === 'ls -alh');       // SM off -> -a always free

    // ── D5: combat hardening ──────────────────────────────────────────────
    var foeD5 = NS.generator.generate(3, hardCfg(3)).entries.filter(function (e) { return /bq-seen/.test(e.content || '') && /fight\(\)/.test(e.content || ''); })[0];
    check('d5-maxhp-no-bump', !!foeD5 && !/-gt "\$MAXHP"/.test(foeD5.content) && /if \[ -z "\$MAXHP" \]; then MAXHP=\$HP/.test(foeD5.content));
    check('d5-round-cap', !!foeD5 && /ROUNDS" -gt 300/.test(foeD5.content));
    // pit-boss relic debuff is capped (a hoarder cannot trivialise it)
    await T.submit('export I=a,b,c,d,e,f,g,h,i,j,k,l,m,n,o');   // 15 items -> 45 uncapped -> 30
    await T.submit('bq-bossprep');
    check('d5-boss-debuff-cap', S.session.env.BOSS_DEBUFF === '30');
    // the archer's Enter FIRES the last aim (a real shot), not a guaranteed miss
    NS.game.startStarter(); await delay(30);
    var archerD5 = V.readFile('/entrance/chapel/courtyard/aviary/hall/socket-archer', {});
    check('d5-archer-enter', archerD5.ok && archerD5.content.indexOf('if [ -z "$AIM" ]; then AIM="$LASTAIM"') >= 0 && archerD5.content.indexOf('= aim $LASTAIM') >= 0);
    // the statue (hand-authored d20 fight) also seeds-not-bumps MAXHP + has the cap
    var statueD5 = V.readFile('/entrance/cellar/armoury/chamber/statue', {});
    check('d5-statue-hardened', statueD5.ok && !/-gt "\$MAXHP"/.test(statueD5.content) && /ROUNDS" -gt 300/.test(statueD5.content));

    // ── R106: D20 ability scores (STR/DEX/CON/INT/WIS/CHA) ─────────────────
    // the modifier helper: floor((score-10)/2)
    check('r106-mod-helper', NS.util.abilityMod(10) === 0 && NS.util.abilityMod(18) === 4 &&
      NS.util.abilityMod(14) === 2 && NS.util.abilityMod(8) === -1);
    // R120: 5e-style point-buy - every score starts at 8 (floor), 27-point budget
    check('r106-pointbuy', NS.game.pointBuyCost(8) === 0 && NS.game.pointBuyCost(15) === 9 &&
      NS.game.pointBuyCost(10) === 2 && NS.game.pointBuyCost(18) === 9 && NS.game.POINTBUY_BUDGET === 27 &&
      NS.game.POINTBUY_MIN === 8 && NS.game.POINTBUY_MAX === 15);
    // a random roll stays inside the heroic 10-18 band
    var rollOk = true; for (var rr = 0; rr < 40; rr++) { var ra = NS.game.rollAbilities(); NS.util.ABILITY_KEYS.forEach(function (k) { if (ra[k] < 10 || ra[k] > 18) rollOk = false; }); }
    check('r106-roll-band', rollOk);
    // DEFAULT (no chosen abilities) is all-10 / DMGBON 0 -> combat byte-identical
    NS.game.newRandom({ seed: 21, preset: 'normal' }); await delay(20);
    var defOk = NS.util.ABILITY_KEYS.every(function (k) { return (parseInt(S.session.env[k], 10) || 0) === 10; });
    check('r106-default-allten', defOk && S.session.env.DMGBON === '0');
    // chosen abilities fold into to-hit (ATK), damage (DMGBON), AC (DEX), HP (CON)
    NS.game.newRandom({ seed: 21, preset: 'normal', abilities: { STR: 16, DEX: 14, CON: 14, INT: 12, WIS: 11, CHA: 10 } }); await delay(20);
    var e106 = S.session.env;
    check('r106-scores-set', e106.STR === '16' && e106.DEX === '14' && e106.CON === '14' && e106.INT === '12');
    check('r106-str-tohit', (parseInt(e106.ATK, 10) || 0) === 3 && e106.DMGBON === '3');        // STR 16 -> +3
    check('r106-dex-ac', (parseInt(e106.AC, 10) || 0) === 14);                                  // 10 + leather 2 + DEX +2
    check('r106-con-hp', (parseInt(e106.MAXHP, 10) || 0) === 14 && e106.HP === '14');           // 10 + CON +2 *2
    // the build re-applies from current.abilities on a death-reset. afterLoad runs
    // freshEnv FIRST (ATK 0 / base AC 12 / base MAXHP 10), THEN applyAbilities, so
    // reset that baseline here and confirm applyAbilities rebuilds the FULL build.
    e106.STR = '10'; e106.DEX = '10'; e106.CON = '10'; e106.DMGBON = '0';
    e106.ATK = '0'; e106.AC = '12'; e106.MAXHP = '10'; e106.HP = '10';
    NS.game.applyAbilities();
    check('r106-survives-reset', S.session.env.STR === '16' && S.session.env.DMGBON === '3' &&
      (parseInt(S.session.env.ATK, 10) || 0) === 3 && (parseInt(S.session.env.AC, 10) || 0) === 14 &&
      (parseInt(S.session.env.MAXHP, 10) || 0) === 14);
    // the d20 combat template adds $DMGBON to the player's melee damage roll
    var foe106 = NS.generator.generate(3, hardCfg(3)).entries.filter(function (e) { return /bq-seen/.test(e.content || '') && /fight\(\)/.test(e.content || ''); })[0];
    check('r106-dmgbon-in-combat', !!foe106 && /HIT=\$\(\( HIT \+ WBONUS \+ DMGBON \)\)/.test(foe106.content));
    // status prints the ability line
    check('r106-status-shows', /Abilities:/.test(await seg('status')) && /STR 16/.test(await seg('status')));
    // About box carries the OGL/ORC + d20pfsrd licence notice
    var aboutTxt = [].concat(NS.menu.about.about).join(' ');
    check('r106-about-ogl', /Open Game License/.test(aboutTxt) && /ORC License/.test(aboutTxt) && /d20pfsrd/.test(aboutTxt));

    // ── R133: the WEAPON's governing ability drives to-hit + damage (STR for
    // melee, DEX for ranged), and DMG is a visible stat ───────────────────────
    check('r133-weapon-ranged-helper',
      NS.builtins.weaponRanged('short-bow') === true &&
      NS.builtins.weaponRanged('shuriken') === true &&
      NS.builtins.weaponRanged('dagger') === false);
    // a STR 16 / DEX 12 build: the default dagger is MELEE -> STR +3 to hit, DMGBON 3
    NS.game.newRandom({ seed: 21, preset: 'normal', abilities: { STR: 16, DEX: 12, CON: 10, INT: 10, WIS: 10, CHA: 10 } }); await delay(20);
    var e133 = S.session.env;
    check('r133-melee-str', e133.WRANGED !== '1' && (parseInt(e133.ATK, 10) || 0) === 3 && e133.DMGBON === '3' && e133.WABL === '3');
    var nullio = { env: e133, io: { write: function () {} } };
    // equip a RANGED short-bow -> the to-hit + damage ability swaps to DEX (+1)
    NS.builtins.table['bq-equip'](nullio, ['weapon', 'short-bow', '1', '6', '0', '0']);
    check('r133-ranged-dex', e133.WRANGED === '1' && (parseInt(e133.ATK, 10) || 0) === 1 && e133.DMGBON === '1' && e133.WABL === '1');
    // back to a melee dagger -> swaps back to STR (+3); the delta telescopes exactly
    NS.builtins.table['bq-equip'](nullio, ['weapon', 'dagger', '1', '6', '1', '0']);
    check('r133-melee-swap-back', e133.WRANGED !== '1' && (parseInt(e133.ATK, 10) || 0) === 3 && e133.DMGBON === '3' && e133.WABL === '3');
    // DMG is surfaced in status, the HUD stat box, and the character sheet
    check('r133-status-damage', /Damage:/.test(await seg('status')));
    NS.hud.render();
    check('r133-hud-damage', /\bDMG\b/.test((document.getElementById('bq-stats') || {}).innerHTML || ''));
    check('r133-cs-damage', /Damage/.test(NS.game.characterSheetHtml()));

    // R120: a point-buy spread starting at 8 - all-8 costs nothing, and a 5e-style
    // 27-point spread (15/14/13/12/10/8) spends exactly the budget.
    check('r120-floor8', NS.game.pointBuySpent({ STR: 8, DEX: 8, CON: 8, INT: 8, WIS: 8, CHA: 8 }) === 0 &&
      NS.game.pointBuySpent({ STR: 15, DEX: 14, CON: 13, INT: 12, WIS: 10, CHA: 8 }) === 27);
    // R121: a DEX PENALTY (score < 10) LOWERS AC (not clamped at +0), on the fresh
    // build AND through a recomputeAC (equip). R122: a CON penalty LOWERS MAXHP.
    NS.game.newRandom({ seed: 21, preset: 'normal', abilities: { STR: 10, DEX: 8, CON: 8, INT: 10, WIS: 10, CHA: 10 } }); await delay(20);
    var ePen = S.session.env;
    check('r121-dex-penalty', ePen.DEX === '8' && (parseInt(ePen.AC, 10) || 0) === 11);            // 10 + leather 2 + DEX -1
    NS.builtins.recomputeAC(ePen);
    check('r121-dex-penalty-recompute', (parseInt(ePen.AC, 10) || 0) === 11);                       // recompute keeps the -1
    check('r122-con-penalty', (parseInt(ePen.MAXHP, 10) || 0) === 8 && ePen.HP === '8');            // 10 + CON -1 *2 = 8
    // a CON BONUS still raises MAXHP (symmetry)
    NS.game.newRandom({ seed: 21, preset: 'normal', abilities: { STR: 10, DEX: 10, CON: 14, INT: 10, WIS: 10, CHA: 10 } }); await delay(20);
    check('r122-con-bonus', (parseInt(S.session.env.MAXHP, 10) || 0) === 14);                        // 10 + CON +2 *2

    // ── R126: pickup never heals; status HP reads env.HP (not MAXHP) ───────
    NS.game.newRandom({ seed: 5, preset: 'normal' }); await delay(20);
    S.session.env.MAXHP = '38'; S.session.env.HP = '24'; S.emit();
    await T.submit('bq-take ruby-potion 8 0 "a test draught"');                  // TAKE stows the effect, must NOT heal
    check('r126-take-no-heal', S.session.env.HP === '24' && S.session.env.MAXHP === '38' && S.hasItem('ruby-potion'));
    check('r126-status-hp', /HP:\s*24 \/ 38/.test((await seg('status')).replace(/\x1b\[[0-9;]*m/g, '')));   // status shows live HP, never auto-full

    // ── R127: a spellstone teaches (and names) a spell you do NOT already know ─
    S.session.spells = { grep: true };
    var learn1 = (await seg('bq-learn grep find sed')).replace(/\x1b\[[0-9;]*m/g, '');
    check('r127-learn-first-unknown', S.session.spells.find === true && !S.session.spells.sed && /\bfind\b/.test(learn1) && /learn/i.test(learn1));
    S.session.spells = { grep: true, find: true, sed: true };
    check('r127-learn-all-known', /already mastered/.test((await seg('bq-learn grep find sed')).replace(/\x1b\[[0-9;]*m/g, '')));
    var stone = null;                                                            // the generated spellstone hands bq-learn the WHOLE pool
    for (var ssd = 1; ssd <= 40 && !stone; ssd++) { stone = NS.generator.generate(ssd, { depth: 9, branch: 0.6 }).entries.filter(function (en) { return /\/spellstone$/.test(en.path); })[0]; }
    check('r127-spellstone-pool', !!stone && ((stone.content.match(/bq-learn ([^\n]+)/) || ['', ''])[1].trim().split(/\s+/).length >= 5));

    // ── R132: stacked duplicates get unique names; one glows; equip/sell by copy ─
    NS.game.newRandom({ seed: 5, preset: 'normal' }); await delay(20);
    S.session.env.I = 'mace,mace'; S.session.env.WEAPON = 'mace';
    NS.state.dedupeInventory();
    check('r132-dedupe', S.session.env.I === 'mace,mace.1');
    NS.state.dedupeInventory();
    check('r132-dedupe-idempotent', S.session.env.I === 'mace,mace.1');           // re-running does not double-suffix
    NS.hud.render();
    check('r132-one-glow', document.querySelectorAll('#bq-inv .bq-chip-equipped').length === 1);
    S.session.env.I = 'spear,spear.1'; S.session.env.WEAPON = '';                 // equip a .1 copy -> base stats
    await T.submit('equip spear.1');
    check('r132-equip-copy', S.session.env.WEAPON === 'spear');
    S.session.env.I = 'ruby,ruby.1';                                              // sell a .1 copy -> leaves the base
    var sell132 = (await seg('bq-sell ruby.1')).replace(/\x1b\[[0-9;]*m/g, '');
    check('r132-sell-copy', S.session.env.I === 'ruby' && /Sold Ruby/.test(sell132));
    // selling the LAST copy of an EQUIPPED held item unequips it (no stale stats)
    S.session.env.I = 'spear'; S.session.env.WEAPON = 'spear'; S.session.env.WDICE = '2'; S.session.env.WSIDES = '3';
    await seg('bq-sell spear');
    check('sell-unequips-last', S.session.env.WEAPON === '' && (S.session.env.I || '') === '');
    // but selling a SPARE copy keeps it equipped (another copy remains in the pack)
    S.session.env.I = 'spear,spear.1'; S.session.env.WEAPON = 'spear';
    await seg('bq-sell spear.1');
    check('sell-spare-stays-equipped', S.session.env.WEAPON === 'spear' && S.session.env.I === 'spear');

    // ── R134: tilde (~) expansion in command ARGUMENTS -> $HOME ────────────
    NS.game.newRandom({ seed: 5, preset: 'normal' }); await delay(20);            // base game: HOME = /entrance
    check('r134-echo-tilde', (await seg('echo ~')).indexOf('/entrance') >= 0);
    check('r134-echo-tilde-path', (await seg('echo ~/scroll.txt')).indexOf('/entrance/scroll.txt') >= 0);
    var qlit = await seg("echo '~/x'");                                            // quoted -> literal, no expansion
    check('r134-quoted-literal', /~\/x/.test(qlit) && qlit.indexOf('/entrance/x') < 0);   // the EXPANDED form must be absent (prompt shows ~/entrance, so don't match bare /entrance)
    check('r134-midword-literal', /a~b/.test(await seg('echo a~b')));              // mid-word ~ stays literal
    NS.game.enterTotality(); await delay(30);                                      // TM: HOME = /home/adventurer, cd-seal lifted
    check('r134-echo-tilde-tm', (await seg('echo ~')).indexOf('/home/adventurer') >= 0);
    await T.submit('cd ~');                                                        // cd ~ returns to HOME
    check('r134-cd-tilde-tm', S.session.cwd === '/home/adventurer');
    var sc134 = (await seg('cat ~/scroll.txt')).replace(/\x1b\[[0-9;]*m/g, '');    // the briefing's `cat ~/scroll.txt` now works
    check('r134-cat-tilde-tm', /TOTALITY MODE/.test(sc134));
    NS.game.newRandom({ seed: 5, preset: 'normal' }); await delay(20);            // reset out of TM for later tests

    // ── R137: the Sudozar (+ pit-boss) status line shows the FOE's AC + Atk ──
    var tm137 = NS.generator.totality(12345, { preset: 'normal', depth: 7, dmgScale: 1, branch: 0.3, encScale: 1, lootScale: 1 });
    var sudo137 = tm137.entries.filter(function (e) { return /Lord of Permissions/.test(e.content || '') && /fight\(\)/.test(e.content || ''); })[0];
    check('r137-sudozar-ac', !!sudo137 && /AC 20  Atk \+9  Rage/.test(sudo137.content));   // the FOE status line now carries AC + Atk
    var boss137 = NS.generator.generate(42, { depth: 9, branch: 0.5 }).entries.filter(function (e) { return /pit boss/.test(e.content || '') && /Kernel Panic/.test(e.content || ''); })[0];
    check('r137-pitboss-ac', !!boss137 && /AC 17  Atk \+\d  Rage/.test(boss137.content));

    // ── R138: Totality has NO effect on Spell Mastery either way - it PRESERVES
    //    the player's setting through entry AND a death-respawn (the reported bug
    //    was a Sudozar death auto-enabling SM the player never turned on).
    // (a) SM OFF stays off across TM entry + a TM death-reset (the bug case):
    NS.game.newRandom({ seed: 5, preset: 'normal', mastery: false }); await delay(20);
    check('r138-sm-off-base', S.session.gated === false);
    NS.game.enterTotality(); await delay(30);
    check('r138-tm-keeps-off', S.session.totality === true && S.session.gated === false && S.session.env.MASTERY === '');
    NS.game.reset('died to Sudozar', true); await delay(20);                                  // the death-respawn must NOT auto-enable SM
    check('r138-death-keeps-off', S.session.gated === false && S.session.env.MASTERY === '');
    // (b) SM ON likewise rides through unchanged (TM does not force it off):
    NS.game.newRandom({ seed: 5, preset: 'normal', mastery: true }); await delay(20);
    check('r138-sm-on-base', S.session.gated === true && S.session.env.MASTERY === '1');
    NS.game.enterTotality(); await delay(30);
    check('r138-tm-keeps-on', S.session.gated === true && S.session.env.MASTERY === '1' && S.session.totality === true);
    NS.game.newRandom({ seed: 5, preset: 'normal' }); await delay(20);                        // reset out of TM for later tests

    // ── R131: HUD ATK/AC tooltips show the math ────────────────────────────
    NS.hud.render();
    var statsHtml131 = document.getElementById('bq-stats').innerHTML;
    check('r131-tooltips', /bq-stat-atk[^>]*title="To hit \+/.test(statsHtml131) && /title="AC \d+:/.test(statsHtml131));

    // ── R130: spells/grimoire list owned feats + heightenings (mastery) ────
    NS.game.newRandom({ seed: 5, preset: 'normal', mastery: true }); await delay(20);
    S.session.feats = { pipe: true }; S.session.heightenings = { 'grep:i': true };
    var grim130 = (await seg('grimoire')).replace(/\x1b\[[0-9;]*m/g, '');
    check('r130-grimoire-powers', /Metamagic feats:/.test(grim130) && /pipe/.test(grim130) && /Heightened Spells:/.test(grim130) && /grep -i/.test(grim130));
    NS.game.newRandom({ seed: 5, preset: 'normal' }); await delay(20);                        // non-mastery: free note
    check('r130-grimoire-free', /Spell Mastery is off/.test((await seg('spells')).replace(/\x1b\[[0-9;]*m/g, '')));

    // ── R129: a stowed magic gear drop keeps its +N when equipped later ────
    S.session.enchants = { dagger: 2 };
    await seg('equip dagger');                                                                // dagger base +1, enchant +2 -> WBONUS 3
    check('r129-enchant-applied', (parseInt(S.session.env.WBONUS, 10) || 0) === 3 && (parseInt(S.session.env.WHIT, 10) || 0) === 2);

    // ── R128: cat carcass ALWAYS notes - a respawn warning when Roaming Monsters
    //    is on, a neutral honest line when off ── + R89: status surfaces the toggle
    NS.game.newRandom({ seed: 5, preset: 'normal', respawn: true }); await delay(20);
    check('r89-status-on', /Roaming:\s+on/.test((await seg('status')).replace(/\x1b\[[0-9;]*m/g, '')));
    V.writeFile(S.session.cwd + '/carcass', 'Here lies a slain foe.\n', {});
    check('r128-carcass-hint', /wandering scavengers/.test((await seg('cat carcass')).replace(/\x1b\[[0-9;]*m/g, '')));
    NS.game.newRandom({ seed: 5, preset: 'normal', respawn: false }); await delay(20);         // respawn OFF -> neutral note
    check('r89-status-off', /Roaming:\s+off/.test((await seg('status')).replace(/\x1b\[[0-9;]*m/g, '')));
    V.writeFile(S.session.cwd + '/carcass', 'Here lies a slain foe.\n', {});
    var off128 = (await seg('cat carcass')).replace(/\x1b\[[0-9;]*m/g, '');
    check('r128-carcass-neutral', /Cold and harmless/.test(off128) && !/wandering scavengers/.test(off128));

    // ── R136: the Totality shop stocks the FULL magic/premium catalog ──────
    var has136 = NS.generator.totality(99, { preset: 'normal', depth: 7, dmgScale: 1, branch: 0.3, encScale: 1, lootScale: 1 })
      .entries.some(function (e) { return /\/shop$/.test(e.path) && /bq-gear fixed 0 1 1/.test(e.content || ''); });
    check('r136-tm-shop-full', has136);

    // ── R: Ctrl+C interrupts auto-attack -> falls back to round-by-round ────
    check('ctrlc-autowait-0', (await NS.builtins.table['bq-autowait']()) === 0);     // no interrupt -> 0 (keep auto)
    var ccSleep = T.submit('sleep 1'); await delay(60);                              // a running script (running === true)
    document.getElementById('bq-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
    check('ctrlc-sets-interrupt', NS.terminal.takeInterrupt() === true);             // Ctrl+C while running arms the flag
    await ccSleep;
    check('ctrlc-not-at-prompt', (document.getElementById('bq-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true })), NS.terminal.takeInterrupt() === false));   // NOT armed at the prompt (copy still works)
    // the generated combat bodies route the auto pause through bq-autowait
    var foeCC = NS.generator.generate(55, { depth: 8, branch: 0.5 }).entries.filter(function (e) { return /fight\(\)/.test(e.content || '') && /bq-seen/.test(e.content || ''); })[0];
    check('ctrlc-combat-wired', !!foeCC && /bq-autowait \|\| \{ AUTO=0/.test(foeCC.content) && /Ctrl\+C to stop/.test(foeCC.content));

    // ── R109: twelve Pathfinder body slots (the equipment framework) ───────
    NS.game.newRandom({ seed: 31, preset: 'normal' }); await delay(20);
    var slots109 = NS.game.bodySlots(), keys109 = slots109.map(function (s) { return s.key; });
    check('r109-slots-defined', slots109.length === 15 &&
      keys109.indexOf('weapon') >= 0 && keys109.indexOf('shield') >= 0 && keys109.indexOf('armor') >= 0 &&
      keys109.indexOf('ring1') >= 0 && keys109.indexOf('ring2') >= 0 && keys109.indexOf('neck') >= 0);
    // the twelve worn slots live in session.slots; armor is env-driven (not in it)
    check('r109-worn-twelve', NS.game.wornSlotKeys().length === 12 && NS.game.wornSlotKeys().indexOf('armor') < 0);
    // the worn slots start EMPTY (R110 fills them) so combat numbers are unchanged
    var empty109 = NS.game.wornSlotKeys().every(function (k) { return NS.game.slotOccupant(k) === ''; });
    check('r109-slots-empty', empty109 && (parseInt(S.session.env.AC, 10) || 0) === 12);
    // existing gear re-slots sensibly: weapon -> weapon, armor -> armor
    check('r109-gear-reslotted', NS.game.slotOccupant('armor') === 'leather' && NS.game.slotOccupant('weapon') === 'dagger');
    // bq-slot places + clears a worn item; a bad slot key is refused (no change)
    await T.submit('bq-slot belt belt-of-giants');
    check('r109-bq-slot-put', NS.game.slotOccupant('belt') === 'belt-of-giants');
    await T.submit('bq-slot clear belt');
    check('r109-bq-slot-clear', NS.game.slotOccupant('belt') === '');
    await T.submit('bq-slot bogus thing');
    check('r109-bq-slot-bad', !S.session.slots.bogus);
    // status shows the Gear section; the HUD renders all 15 slot rows
    var st109 = await seg('status');
    check('r109-status', /Gear:/.test(st109) && /Weapon Dagger/.test(st109) && /open slot/.test(st109));
    NS.hud.render();
    // R125: the equipment grid is now a MODAL opened from the gear icon on the ATK
    // stat line (the old collapsible #bq-equip sidebar pane + its toggle are gone).
    check('r125-equip-html', (NS.hud.equipHtml().match(/class="bq-slot[ "]/g) || []).length === 15);
    var gearIcon = document.querySelector('#bq-hud [data-act="gear-window"]');
    check('r125-gear-icon', !!gearIcon && !document.getElementById('bq-equip') && !document.getElementById('bq-equip-h'));
    gearIcon.click(); await delay(10);
    var gmBody = document.getElementById('bq-modal-body');
    check('r125-gear-modal', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'Gear' &&
      gmBody.querySelectorAll('.bq-slot').length === 15);
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    // the status panel is resizable widthwise: dragging the splitter sets the HUD width
    var sp = document.getElementById('bq-hud-splitter'), hudEl = document.getElementById('bq-hud');
    var hudWok = false;
    if (sp && hudEl && typeof PointerEvent !== 'undefined') {
      sp.dispatchEvent(new PointerEvent('pointerdown', { clientX: 600, pointerId: 7, bubbles: true }));
      sp.dispatchEvent(new PointerEvent('pointermove', { clientX: 500, pointerId: 7, bubbles: true }));   // drag left -> wider
      sp.dispatchEvent(new PointerEvent('pointerup', { clientX: 500, pointerId: 7, bubbles: true }));
      hudWok = /^\d+px$/.test(hudEl.style.flexBasis) && parseInt(hudEl.style.flexBasis, 10) >= 180;
    }
    check('hud-resizable', hudWok);
    // Backpack + Map are collapsible but DEFAULT OPEN; their headers toggle them
    var invB = document.getElementById('bq-inv'), invH = document.getElementById('bq-inv-h');
    var mapB = document.getElementById('bq-map'), mapH = document.getElementById('bq-map-h');
    check('panes-open-default', !!invB && invB.hidden === false && !!mapB && mapB.hidden === false &&
      !!invH && /Backpack/.test(invH.textContent) && !!mapH && /Map/.test(mapH.textContent));
    invH.click(); mapH.click();
    check('panes-collapse', invB.hidden === true && mapB.hidden === true && invH.getAttribute('aria-expanded') === 'false');
    NS.hud.render();   // a re-render must not reopen them
    check('panes-collapse-sticks', invB.hidden === true && mapB.hidden === true);
    invH.click(); mapH.click();
    check('panes-reopen', invB.hidden === false && mapB.hidden === false);
    // the stats box has a red-d20 character-sheet icon (tooltip "Full Character Sheet")
    var csBtn = document.querySelector('.bq-cs-btn[data-act="character-sheet"]');
    var csHtml = NS.game.characterSheetHtml();
    check('char-sheet-content', !!csBtn && /Abilities/.test(csHtml) && /Saving Throws/.test(csHtml) &&
      /Equipment/.test(csHtml) && /bq-cs-abil/.test(csHtml) && /STR/.test(csHtml));
    check('char-sheet-icon', !!csBtn && csBtn.title === 'Full Character Sheet' && !!csBtn.querySelector('svg polygon'));
    csBtn.click();
    var csBody = (document.getElementById('bq-modal-body') || {}).textContent || '';
    check('char-sheet-opens', /Abilities/.test(csBody) && /Saving Throws/.test(csBody) && /Backpack/.test(csBody));
    // the modal window is fully resizable: 8 edge/corner handles, anchored to the
    // CARD (not the full-screen overlay) so they sit at the window's own edges
    var rzCard = document.querySelector('.bq-modal-card');
    var rzSE = document.querySelector('.bq-modal-card .bq-resize-se');
    check('modal-resizable', document.querySelectorAll('.bq-modal-card .bq-resize').length === 8 &&
      !!document.querySelector('.bq-modal-card .bq-resize-n') && !!document.querySelector('.bq-modal-card .bq-resize-sw') &&
      !!rzSE && rzSE.offsetParent === rzCard);
    if (NS.menu && NS.menu.closeModal) NS.menu.closeModal();
    // the Map pane has a Zoom button that opens the map in a larger modal
    var mapZoom = document.querySelector('.bq-map-zoom[data-act="map-zoom"]');
    check('map-zoom-btn', !!mapZoom && mapZoom.title === 'Zoom the map' && !!mapZoom.querySelector('svg'));
    mapZoom.click();
    var mapBody = document.getElementById('bq-modal-body');
    check('map-zoom-opens', !!mapBody && !!mapBody.querySelector('.bq-map-zoomed') &&
      (!!mapBody.querySelector('.bq-map-tree') || /uncharted/.test(mapBody.textContent)));
    if (NS.menu && NS.menu.closeModal) NS.menu.closeModal();
    // a worn item rides Save/Load
    await T.submit('bq-slot neck periapt');
    var code109 = await NS.game.saveState();
    NS.game.newRandom({ seed: 99, preset: 'normal' }); await delay(20);   // disrupt
    var lr109 = await NS.game.loadState(code109);
    check('r109-save-rides', !!(lr109 && lr109.ok) && NS.game.slotOccupant('neck') === 'periapt');

    // ── R110: magic items fill the body slots and grant bonuses ────────────
    var MI = NS.generator.MAGIC_ITEMS;
    var slotTypes110 = ['belt', 'body', 'chest', 'eyes', 'feet', 'hands', 'head', 'headband', 'neck', 'ring', 'shoulders'];
    var per4 = slotTypes110.every(function (s) { return MI.filter(function (it) { return it.slot === s; }).length >= 4; });
    check('r110-catalog', MI.length >= 44 && per4);
    NS.game.newRandom({ seed: 41, preset: 'normal' }); await delay(20);
    var e110 = S.session.env;
    var ac0 = parseInt(e110.AC, 10) || 0;        // base 12 (leather + DEX 10)
    // a +1 AC ring lands in ring1 and raises AC
    await T.submit('export I=ring-of-protection,$I');
    await T.submit('equip ring-of-protection');
    check('r110-equip-ac', NS.game.slotOccupant('ring1') === 'ring-of-protection' && (parseInt(e110.AC, 10) || 0) === ac0 + 1);
    // a +2 STR belt raises STR and the STR-derived to-hit + damage
    await T.submit('export I="belt-of-giant-strength,$I"');
    await T.submit('equip belt-of-giant-strength');
    check('r110-str-item', (parseInt(e110.STR, 10) || 0) === 12 && (parseInt(e110.ATK, 10) || 0) === 1 && e110.DMGBON === '1');
    // a +2 CON amulet raises MAXHP by 2 (one CON modifier point x2)
    var mh0 = parseInt(e110.MAXHP, 10) || 0;
    await T.submit('export I="amulet-of-health,$I"');
    await T.submit('equip amulet-of-health');
    check('r110-con-item', NS.game.slotOccupant('neck') === 'amulet-of-health' && (parseInt(e110.MAXHP, 10) || 0) === mh0 + 2);
    // a second ring fills ring2 (auto-pick)
    await T.submit('export I="ring-of-force-shield,$I"');
    await T.submit('equip ring-of-force-shield');
    check('r110-ring-autopick', NS.game.slotOccupant('ring2') === 'ring-of-force-shield');
    // unequipping reverses the bonus exactly (STR + to-hit back to base)
    await T.submit('bq-slot clear belt');
    check('r110-unequip', (parseInt(e110.STR, 10) || 0) === 10 && (parseInt(e110.ATK, 10) || 0) === 0 && e110.DMGBON === '0' && NS.game.slotOccupant('belt') === '');
    // selling a worn ring frees its slot AND reverses its AC
    var acBeforeSell = parseInt(e110.AC, 10) || 0;
    await T.submit('bq-sell ring-of-force-shield');
    check('r110-sell-unequips', NS.game.slotOccupant('ring2') === '' && !S.hasItem('ring-of-force-shield') && (parseInt(e110.AC, 10) || 0) === acBeforeSell - 2);
    // the shop's fixed wares carry magic items (the full set comes from R111)
    var wares = NS.builtins.fixedWares(false, false);
    var miNames = {}; MI.forEach(function (it) { miNames[it.n] = it; });
    var sawMagicWare = wares.some(function (w) { return /export I=/.test(w.action || '') && Object.keys(miNames).some(function (n) { return (w.action || '').indexOf('equip ' + n) >= 0; }); });
    check('r110-shop-sells', sawMagicWare);
    // the whole equipped set rides Save/Load (slots + composed AC)
    var acNow = parseInt(e110.AC, 10) || 0;
    var code110 = await NS.game.saveState();
    NS.game.newRandom({ seed: 7, preset: 'hard' }); await delay(20);   // disrupt
    var lr110 = await NS.game.loadState(code110);
    check('r110-save-rides', !!(lr110 && lr110.ok) && NS.game.slotOccupant('ring1') === 'ring-of-protection' &&
      NS.game.slotOccupant('neck') === 'amulet-of-health' && (parseInt(S.session.env.AC, 10) || 0) === acNow);
    // a fresh delve with NO magic items is byte-identical (AC 12, STR 10, DMGBON 0)
    NS.game.newRandom({ seed: 41, preset: 'normal' }); await delay(20);
    check('r110-default-clean', (parseInt(S.session.env.AC, 10) || 0) === 12 && S.session.env.STR === '10' && S.session.env.DMGBON === '0' &&
      NS.builtins.slotSum('ac') === 0);

    // ── R108: monster ability-score stat blocks (clean-room, determinism-safe) ──
    var dAb = NS.generator.monsterAbilities({ ac: 20, hp: 24, th: 7, dmg: 12, type: 'dragon' });
    check('r108-derive-dragon', dAb.STR === 34 && dAb.DEX === 13 && dAb.CON === 33 && dAb.INT === 16 && dAb.WIS === 16 && dAb.CHA === 16);
    var kAb = NS.generator.monsterAbilities({ ac: 11, hp: 3, th: 0, dmg: 2, type: 'kestrel' });
    check('r108-derive-beast', kAb.STR === 10 && kAb.DEX === 8 && kAb.CON === 12 && kAb.INT === 2 && kAb.WIS === 12 && kAb.CHA === 5);
    var byType = NS.generator.monsterAbilitiesByType('dragon');
    check('r108-by-type', byType.STR === 34 && byType.CON === 33);
    var unk = NS.generator.monsterAbilitiesByType('totally-made-up-thing');
    check('r108-by-type-default', unk.STR >= 3 && unk.INT === 7 && unk.WIS === 11);
    // the Bestiary surfaces the stat block once a foe is catalogued
    NS.game.newRandom({ seed: 51, preset: 'normal' }); await delay(20);
    await T.submit('bq-seen dragon Sudo-Dragon 12');
    var best108 = await seg('bestiary');
    check('r108-bestiary-shows', /Sudo-Dragon/.test(best108) && /STR 34/.test(best108) && /CON 33/.test(best108));

    // ── R145: Monster Abilities mode (opt-in; STR/DEX drive combat + ranged foes) ──
    // the combat helper: a ranged TYPE governs by DEX + opens with a volley; a melee
    // type governs by STR; the damage modifier is bounded 0..3 (no inflated explosion).
    var mcSnake = NS.generator.monsterCombat({ ac: 12, hp: 5, th: 0, dmg: 3 }, 'snake');
    var mcOrc = NS.generator.monsterCombat({ ac: 13, hp: 7, th: 1, dmg: 4 }, 'orc');
    var mcDragon = NS.generator.monsterCombat({ ac: 20, hp: 24, th: 7, dmg: 12 }, 'dragon');
    check('r145-combat-helper', mcSnake.ranged === true && mcSnake.gov === 'DEX' &&
      mcOrc.ranged === false && mcOrc.gov === 'STR' &&
      mcDragon.dmgMod <= 3 && mcDragon.dmgMod >= 0);   // STR 34 -> +12 mod CLAMPED to 3
    // the maze + loot are BYTE-IDENTICAL with the flag on/off (it draws no rng); only
    // the monster SCRIPTS change - so an entered adventure code still rebuilds the maze.
    var g145off = NS.generator.generate(777, { preset: 'normal', depth: 6 });
    var g145on = NS.generator.generate(777, { preset: 'normal', depth: 6, monsterAbilities: true });
    var paths145off = g145off.entries.map(function (e) { return e.path; }).join('|');
    var paths145on = g145on.entries.map(function (e) { return e.path; }).join('|');
    check('r145-maze-identical', paths145off === paths145on && paths145off.length > 0);
    var foePaths145 = g145off.entries.filter(function (e) { return /fight\(\)/.test(e.content || ''); }).map(function (e) { return e.path; });
    var byPath145 = {}; g145on.entries.forEach(function (e) { byPath145[e.path] = e; });
    var combatDiffers145 = foePaths145.some(function (p) {
      var a = g145off.entries.filter(function (e) { return e.path === p; })[0];
      return a && byPath145[p] && a.content !== byPath145[p].content;
    });
    check('r145-combat-differs', foePaths145.length > 0 && combatDiffers145);
    // a ranged foe's ON script carries the opening volley (scan several depths/seeds so
    // at least one ranged TYPE is guaranteed to spawn)
    var sawVolley145 = false;
    [777, 778, 779, 91, 142].forEach(function (sd) {
      var gg = NS.generator.generate(sd, { preset: 'normal', depth: 8, monsterAbilities: true });
      if (gg.entries.some(function (e) { return /opening shot/.test(e.content || ''); })) sawVolley145 = true;
    });
    check('r145-ranged-volley', sawVolley145);
    // OFF reproduces byte-for-byte (no monster-ability flag passed -> the old scripts)
    var g145off2 = NS.generator.generate(777, { preset: 'normal', depth: 6 });
    check('r145-off-reproduces', g145off.entries.map(function (e) { return e.content; }).join('') === g145off2.entries.map(function (e) { return e.content; }).join(''));
    // status surfaces the mode
    NS.game.newRandom({ seed: 51, preset: 'normal', monsterAbilities: true }); await delay(20);
    check('r145-status-shows', /Monsters:\s+ability-driven/.test(await seg('status')));
    NS.game.newRandom({ seed: 51, preset: 'normal' }); await delay(20);
    check('r145-status-off', !/Monsters:\s+ability-driven/.test(await seg('status')));

    // ── R107: 5e-style saving throws (d20 + ability mod vs a DC) ───────────
    NS.game.newRandom({ seed: 61, preset: 'normal', abilities: { STR: 10, DEX: 14, CON: 10, INT: 10, WIS: 10, CHA: 10 } }); await delay(20);
    check('r107-save-bonus', NS.game.saveBonus('DEX') === 2 && NS.game.saveBonus('CON') === 0);   // DEX 14 -> +2; CON 10 -> +0; LVL 1
    // a +2-save item (Cloak of Resistance) raises EVERY save
    await T.submit('export I="cloak-of-resistance,$I"');
    await T.submit('equip cloak-of-resistance');
    check('r107-item-save', NS.game.saveBonus('DEX') === 4 && NS.game.saveBonus('CON') === 2);
    // natural 20 always saves, natural 1 always fails (regardless of the DC)
    var hiOk = true, loOk = true;
    for (var sv7 = 0; sv7 < 80; sv7++) { var s = NS.game.savingThrow('CON', 1000); if (s.total !== s.roll + s.bonus) hiOk = false; if (s.success && s.roll !== 20) hiOk = false; }
    for (var sv8 = 0; sv8 < 80; sv8++) { var s2 = NS.game.savingThrow('CON', -1000); if (!s2.success && s2.roll !== 1) loOk = false; }
    check('r107-nat20-nat1', hiOk && loOk);
    // status shows the saving-throw line
    check('r107-status-saves', /Saves:/.test(await seg('status')));

    // ── R111: black market (opt-in; OFF byte-identical; full magic stock) ──
    var bmCfg = { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru' };
    var bmNo = JSON.stringify(NS.generator.generate(9, bmCfg).entries.map(function (e) { return e.path; }));
    var bmOff = JSON.stringify(NS.generator.generate(9, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru', blackMarket: false }).entries.map(function (e) { return e.path; }));
    check('r111-off-identical', bmNo === bmOff);   // toggle OFF must not shift the maze
    var sawMarket = false;
    for (var bm = 1; bm <= 16 && !sawMarket; bm++) {
      if (NS.generator.generate(bm, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.5, gameMode: 'guru', blackMarket: true })
        .entries.some(function (e) { return /\/black-market$/.test(e.path) && /bq-gear fixed 0 1 1/.test(e.content || ''); })) sawMarket = true;
    }
    check('r111-planted', sawMarket);
    // the FULL stock carries the whole magic catalog + premium gear + spell tomes
    NS.state.session.blackMarketBought = {};
    var fullW = NS.builtins.fixedWares(false, true, true);
    var miCount = NS.generator.MAGIC_ITEMS.length;
    var hasAllMagic = NS.generator.MAGIC_ITEMS.every(function (it) { return fullW.some(function (w) { return w.mi === it.n; }); });
    var hasPremium = fullW.some(function (w) { return w.mi === 'vorpal-blade'; });
    var hasSpell = fullW.some(function (w) { return w.mi === 'spell:grep'; });
    check('r111-full-stock', hasAllMagic && hasPremium && hasSpell && fullW.length >= miCount + 5);
    // buying a curio removes it from EVERY market room (shared session.blackMarketBought)
    NS.state.session.blackMarketBought = { 'ring-of-protection': true };
    var filtered = NS.builtins.fixedWares(false, true, true);
    check('r111-shared-removal', !filtered.some(function (w) { return w.mi === 'ring-of-protection'; }) && (fullW.length - filtered.length) === 1);
    NS.state.session.blackMarketBought = {};
    // the regular shop is UNCHANGED (full off) - still just a few magic items, not the whole catalog
    var regW = NS.builtins.fixedWares(false, false);
    var regMagic = regW.filter(function (w) { return w.mi && NS.generator.MAGIC_BY_NAME[w.mi]; }).length;
    check('r111-regular-shop-small', regMagic <= 3);

    // ── R98: theme v2 voice - themed loot adjectives + set-piece flavor lines ──
    // (only the addTreasure gem flavor is themed; hoard/sealed/flawless treasures
    // keep their own wording in every theme, so assert with .some, not .every)
    function r98Treasure(theme) {
      var all = [];
      for (var s = 1; s <= 14; s++) {
        NS.generator.generate(s, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1.6, branch: 0.6, gameMode: 'guru', theme: theme })
          .entries.forEach(function (e) { if (/and pocket it/.test(e.content || '')) all.push(e); });
      }
      return all;
    }
    var catLoot = r98Treasure(0), grnLoot = r98Treasure(1);
    // catacombs (theme 0) still has "a glittering <gem>" treasures (byte-identical)
    check('r98-catacombs-loot', catLoot.some(function (e) { return /a glittering /.test(e.content); }));
    // greenwood loot uses a THEMED adjective, and NEVER "a glittering"
    var grnAdj = ['dew-bright', 'moss-girt', 'sun-warmed', 'root-cradled'];
    check('r98-themed-loot', grnLoot.length > 0 &&
      grnLoot.some(function (e) { return grnAdj.some(function (a) { return e.content.indexOf(a) >= 0; }); }) &&
      !grnLoot.some(function (e) { return /a glittering /.test(e.content); }));
    // greenwood set-piece scrolls carry a themed voice line; catacombs scrolls do NOT
    var grnGen = NS.generator.generate(3, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.6, gameMode: 'guru', theme: 1 });
    var grnVoiceLines = ['holds its breath', 'from the briar', 'close behind you'];
    var sawVoice = grnGen.entries.some(function (e) { return /scroll\.txt$/.test(e.path || '') && grnVoiceLines.some(function (v) { return (e.content || '').indexOf(v) >= 0; }); });
    var catGen98 = NS.generator.generate(3, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1.3, lootScale: 1, branch: 0.6, gameMode: 'guru', theme: 0 });
    var catHasVoice = catGen98.entries.some(function (e) { return /scroll\.txt$/.test(e.path || '') && grnVoiceLines.some(function (v) { return (e.content || '').indexOf(v) >= 0; }); });
    check('r98-themed-voice', sawVoice && !catHasVoice);

    // ── R100: ascension mutators (opt-in; gen-side Double Foes OFF byte-identical) ──
    var r100A = JSON.stringify(NS.generator.generate(9, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1, lootScale: 1, branch: 0.5, gameMode: 'guru' }).entries.map(function (e) { return e.path; }));
    var r100B = JSON.stringify(NS.generator.generate(9, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1, lootScale: 1, branch: 0.5, gameMode: 'guru', doubleFoes: false }).entries.map(function (e) { return e.path; }));
    check('r100-double-off-identical', r100A === r100B);
    function r100Foes(df) {
      var n = 0;
      for (var s = 1; s <= 6; s++) {
        NS.generator.generate(s, { preset: 'hard', depth: 9, dmgScale: 1.3, encScale: 1, lootScale: 1, branch: 0.5, gameMode: 'guru', doubleFoes: df }).entries.forEach(function (e) { if (/bq-seen/.test(e.content || '')) n++; });
      }
      return n;
    }
    check('r100-double-foes', r100Foes(true) > r100Foes(false));
    // No Shops removes every shop
    NS.game.newRandom({ seed: 8, preset: 'normal', mutators: { noShops: true } }); await delay(20);
    check('r100-no-shops', !V.exists('/entrance/shop', {}) && NS.game.mutators().noShops === true);
    NS.game.newRandom({ seed: 8, preset: 'normal' }); await delay(20);
    var baseMax = parseInt(S.session.env.MAXHP, 10) || 0, baseAtk = parseInt(S.session.env.ATK, 10) || 0;
    check('r100-shop-default', V.exists('/entrance/shop', {}));
    // Glass Cannon: half max HP, harder hits
    NS.game.newRandom({ seed: 8, preset: 'normal', mutators: { glass: true } }); await delay(20);
    check('r100-glass', (parseInt(S.session.env.MAXHP, 10) || 0) === Math.max(1, Math.ceil(baseMax / 2)) && (parseInt(S.session.env.ATK, 10) || 0) === baseAtk + 2);
    // Permadeath forces a full-wipe over merciful
    NS.game.newRandom({ seed: 8, preset: 'normal', deathMode: 'merciful', mutators: { permadeath: true } }); await delay(20);
    check('r100-permadeath', NS.game.deathMode() === 'classic');
    // Fog of War hides off-path explored rooms from the map
    NS.game.newRandom({ seed: 8, preset: 'normal', mutators: { fog: true } }); await delay(20);
    var entF = V.getRoot().children.entrance;
    var sib = entF ? Object.keys(entF.children).filter(function (k) { return entF.children[k].type === 'dir'; })[0] : null;
    var fogOk = false;
    if (sib) { NS.game.visit('/entrance/' + sib); NS.state.setCwd('/entrance'); fogOk = S.session.mutators.fog === true && NS.hud.mapTreeHtml().indexOf(sib) < 0; }
    check('r100-fog', fogOk);
    // status lists the active mutators; they ride Save/Load
    NS.game.newRandom({ seed: 8, preset: 'normal', mutators: { glass: true, fog: true } }); await delay(20);
    check('r100-status', /Mutators:/.test(await seg('status')));
    var r100code = await NS.game.saveState();
    NS.game.newRandom({ seed: 3, preset: 'hard' }); await delay(20);
    var r100lr = await NS.game.loadState(r100code);
    check('r100-save-rides', !!(r100lr && r100lr.ok) && NS.game.mutators().glass === true && NS.game.mutators().fog === true);

    // ── R104: Boss Rush - themed champions back-to-back, no maze ──────────────
    var br = NS.generator.bossRush(7);
    var nThemes = NS.generator.THEMES.length;
    var brArenas = br.entries.filter(function (e) { return e.type === 'dir' && /\/arena-\d\d$/.test(e.path); });
    var brBosses = br.entries.filter(function (e) { return e.exec && /bq-seen/.test(e.content || '') && /fight\(\)/.test(e.content || ''); });
    check('r104-gauntlet', br.meta.bossRush === true && brArenas.length === nThemes && brBosses.length === nThemes &&
      br.entries.some(function (e) { return /\/arena-01\/arena-02$/.test(e.path); }));   // a nested chain
    check('r104-final-win', brBosses.filter(function (e) { return /bq-victory bossrush/.test(e.content); }).length === 1 &&
      brBosses.some(function (e) { return /let HP=HP\+45/.test(e.content); }));           // last wins; others give a second wind
    // startBossRush drops you in the gauntlet with a champion's loadout
    NS.game.startBossRush(); await delay(30);
    check('r104-loadout', S.session.env.WEAPON === 'two-handed-sword' && (parseInt(S.session.env.MAXHP, 10) || 0) === 130 &&
      S.session.env.ARMOR === 'plate' && V.isDirPath('/entrance/arena-01', {}));

    // ── R105: faculty scoreboard - record runs, leaderboard + CSV export ──────
    NS.game.clearScoreboard();
    NS.game.newRandom({ seed: 9, preset: 'normal' }); await delay(20);
    await T.submit('export GOLD=200'); await T.submit('export LVL=5'); await T.submit('ls'); await T.submit('cat scroll.txt');
    var sbEntry = NS.game.recordScore('amulet');
    check('r105-record', !!sbEntry && sbEntry.ending === 'amulet' && typeof sbEntry.score === 'number' && sbEntry.score > 0 &&
      NS.game.scoreboard().length === 1 && sbEntry.level === 5);
    // CSV: a header + one data row; a second run sorts in
    var sbCsv = NS.game.scoreboardCsv();
    check('r105-csv', /name,cls,ending,score/.test(sbCsv) && sbCsv.split('\n').length === 2);
    NS.game.recordScore('boss');
    check('r105-two', NS.game.scoreboard().length === 2 && NS.game.scoreboardCsv().split('\n').length === 3);
    // the Scoreboard menu entry opens the leaderboard modal
    document.querySelector('#bq-menu [data-act="scoreboard"]').click();
    var sbBody = (document.getElementById('bq-modal-body') || {}).textContent || '';
    check('r105-modal', !!document.querySelector('#bq-menu [data-act="scoreboard"]') && /Download CSV/.test(sbBody));
    if (NS.menu && NS.menu.closeModal) NS.menu.closeModal();
    NS.game.clearScoreboard();
    check('r105-clear', NS.game.scoreboard().length === 0);

    // ── R101: Daily Challenge leaderboard - local best per daily seed ──────────
    NS.game.clearDailyBests();
    var dseed = NS.menu.dailySeed();
    check('r101-empty', NS.game.dailyBestFor(dseed) === null);
    // a Daily run (daily:true) records its best via recordScore
    NS.game.newRandom({ seed: dseed, preset: 'normal', daily: true }); await delay(20);
    await T.submit('export LVL=4'); await T.submit('export GOLD=100'); await T.submit('ls');
    NS.game.recordScore('amulet');
    var dBest = NS.game.dailyBestFor(dseed);
    check('r101-records', !!dBest && dBest.score > 0);
    var dHi = dBest.score;
    // a LOWER score does not replace; a HIGHER one does
    NS.game.recordDailyBest(dseed, { score: dHi - 50, time: '0:10', floor: 1, ending: 'boss', date: 'x' });
    check('r101-keeps-best', NS.game.dailyBestFor(dseed).score === dHi);
    NS.game.recordDailyBest(dseed, { score: dHi + 100, time: '0:20', floor: 3, ending: 'secret', date: 'y' });
    check('r101-beats-best', NS.game.dailyBestFor(dseed).score === dHi + 100 && NS.game.dailyBestFor(dseed).floor === 3);
    // the Daily Challenge menu opens the best + play modal
    document.querySelector('#bq-menu [data-act="daily-challenge"]').click();
    var dlBody = (document.getElementById('bq-modal-body') || {}).textContent || '';
    check('r101-modal', /Play Today/.test(dlBody) && /Your best today/.test(dlBody));
    if (NS.menu && NS.menu.closeModal) NS.menu.closeModal();
    NS.game.clearDailyBests();
    check('r101-clear', NS.game.dailyBestFor(dseed) === null);

    // ── R147: resume where you left off (autosave + the boot offer) ─────────
    var G = NS.game, RP = 'bashquest.resume.';
    function rKeys() { var out = []; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(RP) === 0) out.push(k); } return out.sort(); }
    function rHead(code) { try { return JSON.parse(localStorage.getItem(RP + code)); } catch (e) { return null; } }
    async function rRec(code) { var h = rHead(code); return h ? JSON.parse(await NS.util.gunzipB64(h.data)) : null; }
    // everything a Resume must bring back EXACTLY (on this page or in the reload iframe)
    function rPrint(BQ) {
      var Ss = BQ.state.session, e = Ss.env;
      return JSON.stringify({ code: BQ.game.code(), cwd: Ss.cwd, I: e.I, HP: e.HP, MAXHP: e.MAXHP, XP: e.XP, LVL: e.LVL, GOLD: e.GOLD,
        cls: e.CLASS, hist: BQ.terminal.getHistory(), map: BQ.game.discoveredList().slice().sort(),
        spells: Object.keys(Ss.spells || {}).sort(), vfs: JSON.stringify(BQ.vfs.getRoot()) });
    }
    // a real stretch of play: walk into a room that holds loot, pick it up, change
    // the filesystem, take damage, earn XP and gold (Spell Mastery off, so > is free)
    async function rPlay(BQ) {
      var T2 = BQ.terminal, hit = null;
      function walk(n, path, re) {
        if (hit || !n || n.type !== 'dir' || n.mode != null || n.owner) return;
        var names = Object.keys(n.children).sort();
        names.forEach(function (nm) { var c = n.children[nm]; if (!hit && path !== '/entrance' && c.type === 'file' && c.exec && re.test(c.content || '')) hit = { dir: path, file: nm }; });
        names.forEach(function (nm) { if (nm.charAt(0) !== '.') walk(n.children[nm], path + '/' + nm, re); });
      }
      walk(BQ.vfs.getRoot().children.entrance, '/entrance', /pocket it\./);              // a gem goes into the pack ($I)
      if (!hit) walk(BQ.vfs.getRoot().children.entrance, '/entrance', /scoop up/);     // else a gold pile
      if (!hit) return null;
      await T2.submit('cd ' + hit.dir);
      BQ.game.clearAfflictions();                    // a trap in that room must not tick during the test
      await T2.submit('./' + hit.file);
      await T2.submit('touch resume-marker');
      await T2.submit('mkdir resume-den');
      await T2.submit('echo "kept across a reload" > resume-den/note.txt');
      await T2.submit('export HP=$((HP-3))');
      await T2.submit('bq-xp 40');
      await T2.submit('export GOLD=$((GOLD+17))');
      return hit;
    }
    async function rMake(seed) { G.newRandom({ seed: seed, preset: 'normal' }); await delay(5); var c = G.code(); await T.submit('ls'); await G.resumeSettled(); return c; }

    G.clearResumes();
    check('r147-clean', rKeys().length === 0);
    // a fresh, untouched dungeon is never recorded (the boot one included)
    G.newRandom({ seed: 147001, preset: 'normal' }); await delay(450);
    var c1 = G.code();
    check('r147-fresh-not-saved', rKeys().length === 0 && !G.resumeInfo().armed && G.resumeInfo().resumable);
    var hit1 = await rPlay(NS); await G.resumeSettled();
    var h1 = rHead(c1);
    check('r147-play', !!hit1 && S.session.cwd === hit1.dir && !V.exists(hit1.dir + '/' + hit1.file, {}) && S.hasItem(hit1.file) &&
      V.exists(hit1.dir + '/resume-den/note.txt', {}) && parseInt(S.session.env.HP, 10) < parseInt(S.session.env.MAXHP, 10));
    check('r147-saved-after-command', !!h1 && h1.v === 1 && h1.code === c1 && h1.floor >= 1 && h1.depth >= 1 && h1.lvl >= 1 &&
      typeof h1.secs === 'number' && rKeys().join() === RP + c1);
    G.runStats().start -= 600000;                     // ten minutes into the run
    await T.submit('pwd'); await G.resumeSettled();
    var rec1 = await rRec(c1);
    check('r147-timer-seconds', rHead(c1).secs >= 600 && rHead(c1).secs < 700);
    check('r147-vet-fresh', G.vetResume(RP + c1, rHead(c1), rec1) === true);   // the writer and the ONE validator agree
    check('r147-rec-shape', rec1.save.code === c1 && rec1.save.cwd === hit1.dir && rec1.hist[rec1.hist.length - 1] === 'pwd' && rec1.fair === false);
    var print1 = rPrint(NS), stats1 = JSON.stringify([G.runStats().foes, G.runStats().deaths]);
    // disrupt (a different, untouched dungeon), then take the boot-offer path
    G.newRandom({ seed: 147002, preset: 'hard' }); await delay(20);
    var cand = await G.findResume();
    check('r147-find', G.code() !== c1 && !!cand && cand.w.code === c1);
    NS.menu.offerResume(cand);
    var mEl = document.getElementById('bq-modal'), mBody = document.getElementById('bq-modal-body');
    var btns = Array.prototype.map.call(mBody.querySelectorAll('.bq-modal-actions button'), function (b) { return b.textContent; });
    check('r147-offer-shows', !mEl.hidden && NS.menu.modalLocked() && document.getElementById('bq-modal-title-text').textContent === 'Resume Your Adventure?' &&
      mBody.textContent.indexOf(c1) >= 0 && /Floor/.test(mBody.textContent) && /Time Played\s*1\d:\d\d/.test(mBody.textContent));
    check('r147-offer-buttons', btns.join('|') === 'Start fresh|Resume');
    var badPunct = new RegExp('[' + String.fromCharCode(8211, 8212, 8230) + ']');   // en dash, em dash, ellipsis: built at run time so this file holds none
    check('r147-offer-text', !badPunct.test(mBody.textContent) && !/\blevels?\b/i.test(mBody.textContent));
    check('r147-offer-no-close', getComputedStyle(mEl.querySelector('.bq-win-close')).display === 'none');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    mEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));            // a backdrop click
    check('r147-offer-stays', !mEl.hidden && rKeys().indexOf(RP + c1) >= 0 && G.code() !== c1);   // never resumed or dropped silently
    mBody.querySelector('[data-act="resume-go"]').click();
    await G.resumeSettled();
    check('r147-resume-closes', mEl.hidden && !NS.menu.modalLocked());
    check('r147-resume-identical', rPrint(NS) === print1);
    check('r147-resume-timer', /^1\d:\d\d$/.test(G.winSummary().time) && Date.now() - G.runStats().start >= 600000);
    check('r147-resume-stats', JSON.stringify([G.runStats().foes, G.runStats().deaths]) === stats1 && !G.runStats().loadedSave);
    check('r147-resume-restamped', G.resumeInfo().armed && rHead(c1).when >= h1.when);
    await T.submit('ls'); await G.resumeSettled();
    check('r147-resume-continues', (await rRec(c1)).hist.slice(-1)[0] === 'ls');
    // Start fresh: closes, deletes ONLY that record, keeps the fresh dungeon
    G.newRandom({ seed: 147003, preset: 'casual' }); await delay(20);
    var freshCode = G.code(), cand2 = await G.findResume();
    NS.menu.offerResume(cand2);
    mBody.querySelector('[data-act="resume-fresh"]').click();
    check('r147-fresh-deletes', mEl.hidden && !!cand2 && cand2.w.code === c1 && rKeys().indexOf(RP + c1) < 0 &&
      G.code() === freshCode && S.session.cwd === '/entrance');
    check('r147-fresh-none-left', (await G.findResume()) === null);

    // corrupt, old-version and wrong-typed records are skipped AND deleted; a good one behind them still wins
    var c4 = await rMake(147004), c5 = await rMake(147005), c6 = await rMake(147006);
    G.newRandom({ seed: 147007, preset: 'normal' }); await delay(5);      // untouched, so findResume may offer
    var h5 = rHead(c5); h5.v = 0; h5.when = Date.now() + 60000; localStorage.setItem(RP + c5, JSON.stringify(h5));
    var r6 = await rRec(c6), h6 = rHead(c6); r6.save.env.HP = { hp: 10 };
    h6.data = await NS.util.gzipB64(JSON.stringify(r6)); h6.when = Date.now() + 70000; localStorage.setItem(RP + c6, JSON.stringify(h6));
    localStorage.setItem(RP + 'ZZZZ-ZZZZ-ZZZZ', JSON.stringify({ v: 1, code: 'ZZZZ-ZZZZ-ZZZZ', when: Date.now() + 80000, data: 'gnot-gzip' }));
    var cand4 = await G.findResume();
    check('r147-corrupt-skipped', !!cand4 && cand4.w.code === c4);
    check('r147-corrupt-deleted', rKeys().join() === RP + c4);

    // the cap: at most five records, the oldest pruned first (an unreadable one before any)
    G.clearResumes();
    var capCodes = [];
    for (var ci = 0; ci < 7; ci++) { capCodes.push(await rMake(147100 + ci)); await delay(3); }
    var kept = rKeys();
    check('r147-cap-5', G.RESUME_MAX === 5 && kept.length === 5 && kept.indexOf(RP + capCodes[0]) < 0 && kept.indexOf(RP + capCodes[1]) < 0 &&
      capCodes.slice(2).every(function (c) { return kept.indexOf(RP + c) >= 0; }));
    localStorage.setItem(RP + 'BROKEN', '{not json');
    await rMake(147200);
    check('r147-cap-prunes-broken-first', rKeys().length === 5 && rKeys().indexOf(RP + 'BROKEN') < 0 && rKeys().indexOf(RP + capCodes[2]) < 0);

    // races and modes with no code of their own never save: Daily, Boss Rush, an ssh realm
    G.clearResumes();
    NS.menu.startDaily(); await delay(5);
    await T.submit('ls'); await T.submit('touch daily-marker'); await G.resumeSettled(); await delay(450);
    check('r147-daily-none', rKeys().length === 0 && !G.resumeInfo().resumable);
    G.startBossRush(); await delay(5);
    await T.submit('ls'); await T.submit('cat scroll.txt'); await G.resumeSettled(); await delay(450);
    check('r147-bossrush-none', rKeys().length === 0 && !G.resumeInfo().resumable);
    var cR = await rMake(147300);
    check('r147-realm-enter', G.enterRealm('greenwood.realm') === true && !G.resumeInfo().resumable);
    await T.submit('ls'); await G.resumeSettled();
    check('r147-realm-none', rKeys().join() === RP + cR && (await rRec(cR)).save.code === cR);
    G.exitRealm();
    check('r147-realm-home-again', G.code() === cR && G.resumeInfo().resumable);

    // a win ends the run: the record goes and later commands do not bring it back
    var cW = await rMake(147400);
    check('r147-win-before', rKeys().indexOf(RP + cW) >= 0);
    NS.menu.showWin('amulet'); NS.menu.closeModal();
    await T.submit('ls'); await G.resumeSettled(); await delay(450);
    check('r147-win-removes', rKeys().indexOf(RP + cW) < 0 && G.resumeInfo().finished && !G.resumeInfo().resumable);
    G.clearTrophies(); G.clearScoreboard();
    // a hardcore death discards the dungeon, and its record with it
    G.newRandom({ seed: 147500, preset: 'normal', deathMode: 'hardcore' }); await delay(5);
    var cH = G.code(); await T.submit('ls'); await G.resumeSettled();
    check('r147-hardcore-before', rKeys().indexOf(RP + cH) >= 0);
    G.reset(); await delay(450);
    check('r147-hardcore-removes', G.code() !== cH && rKeys().indexOf(RP + cH) < 0 && !G.resumeInfo().armed);
    // a classic death keeps the SAME run: the record is overwritten with the post-death state
    G.newRandom({ seed: 147600, preset: 'normal', deathMode: 'classic' }); await delay(5);
    var cC = G.code();
    await T.submit('touch doomed-marker'); await T.submit('export GOLD=99'); await G.resumeSettled();
    check('r147-classic-before', (await rRec(cC)).save.env.GOLD === '99');
    G.reset(); await delay(500); await G.resumeSettled();     // an idle death (like a poison tick) is saved once it settles
    var recC = await rRec(cC);
    check('r147-classic-death-overwrites', !!recC && recC.deaths === 1 && recC.save.cwd === '/entrance' && recC.save.env.GOLD !== '99' &&
      JSON.stringify(recC.save.vfs).indexOf('doomed-marker') < 0);
    // a merciful death keeps the pack, and so does the record
    G.newRandom({ seed: 147700, preset: 'normal', deathMode: 'merciful' }); await delay(5);
    var cM = G.code();
    await T.submit('export GOLD=88'); await G.resumeSettled();
    G.reset(); await delay(500); await G.resumeSettled();
    var recM = await rRec(cM);
    check('r147-merciful-death-keeps', !!recM && recM.deaths === 1 && recM.save.env.GOLD === '88' && recM.save.cwd === '/entrance');

    // the ONE validator is type-restricted: any unknown key, wrong type, or version mismatch discards
    var vw = rHead(cM), vr = recM;
    function vet(mut) {
      var w2 = JSON.parse(JSON.stringify(vw)), r2 = JSON.parse(JSON.stringify(vr)), o = mut(w2, r2) || {};
      return G.vetResume(o.key || RP + cM, w2, r2);
    }
    check('r147-vet-good', vet(function () {}) === true);
    check('r147-vet-rejects', [
      function (w) { w.v = 2; },                                          // format version mismatch
      function (w, r) { r.save.v = 99; },                                 // R15 snapshot version mismatch
      function (w) { w.secs = -5; },
      function (w) { w.extra = 1; },                                      // unknown header key
      function (w, r) { r.save.surprise = true; },                        // unknown snapshot key
      function (w, r) { delete r.save.spells; },
      function (w, r) { r.save.env = ['HP']; },
      function (w, r) { r.save.env.HP = { n: 3 }; },
      function (w, r) { r.save.vfs.children.entrance.type = 'blob'; },
      function (w, r) { r.save.vfs.children.entrance.children.x = { type: 'file', name: 'x', content: 42 }; },
      function (w, r) { r.hist.push(7); },
      function (w, r) { r.fq = 'greenwood.realm'; },
      function (w, r) { r.save.kind = 'starter'; },
      function (w, r) { r.save.totality = true; },
      function (w, r) { r.save.code = 'AAAA-AAAA-AAAA'; },
      function () { return { key: RP + 'SOMETHING-ELSE' }; }
    ].every(function (m) { return vet(m) === false; }));
    check('r147-vet-nonobject', G.vetResume(RP + cM, null, vr) === false && G.vetResume(RP + cM, vw, null) === false && G.vetResume(RP + cM, vw, []) === false);

    // a full or blocked localStorage silently means no resume, never an error
    var realSet = Storage.prototype.setItem, realGet = Storage.prototype.getItem, realKey = Storage.prototype.key;
    Storage.prototype.setItem = function (k) { if (String(k).indexOf(RP) === 0) { var qe = new Error('quota'); qe.name = 'QuotaExceededError'; throw qe; } return realSet.apply(this, arguments); };
    var qThrew = false, qRes = null;
    try { await T.submit('ls'); qRes = await G.resumeSettled(); } catch (e) { qThrew = true; }
    Storage.prototype.setItem = function () { throw new Error('blocked'); };
    Storage.prototype.getItem = function () { throw new Error('blocked'); };
    Storage.prototype.key = function () { throw new Error('blocked'); };
    var bThrew = false, bRes = null, bFind;
    try { await T.submit('pwd'); bRes = await G.resumeSettled(); G.newRandom({ seed: 147800, preset: 'normal' }); bFind = await G.findResume(); } catch (e) { bThrew = true; }
    Storage.prototype.setItem = realSet; Storage.prototype.getItem = realGet; Storage.prototype.key = realKey;
    check('r147-quota-silent', !qThrew && qRes === false);
    check('r147-blocked-silent', !bThrew && bRes === false && bFind === null);

    // manual save slots are untouched, and a Load becomes the resume point
    G.clearSlots(); G.clearResumes();
    var cS = await rMake(147900);
    await T.submit('export GOLD=4321');
    var slotRes = await G.saveSlot('r147-slot');
    G.newRandom({ seed: 147901, preset: 'casual' }); await delay(5);
    var slotLoad = await G.loadSlot('r147-slot'); await G.resumeSettled();
    check('r147-slots-still-work', !!(slotRes && slotRes.ok) && !!(slotLoad && slotLoad.ok) && G.code() === cS &&
      S.session.env.GOLD === '4321' && G.runStats().loadedSave === true && G.listSlots().length === 1);
    check('r147-load-writes-record', (await rRec(cS)).save.env.GOLD === '4321');
    G.deleteSlot('r147-slot');
    G.clearResumes();
    check('r147-clear', rKeys().length === 0);

    // ── R148: resume follow-ups (fight rounds, codes with a record, Manage Saves,
    // the starter and Totality) ───────────────────────────────────────────────
    function tap(root, sel) { var b = root && root.querySelector(sel); if (b) b.click(); return !!b; }   // a missing button fails a check, never throws
    function nodeAt(root, path) {
      var n = root, parts = path.split('/').filter(Boolean);
      for (var i = 0; i < parts.length; i++) { if (!n || n.type !== 'dir') return null; n = n.children[parts[i]]; }
      return n || null;
    }
    function hpfOf(root, f) { var n = nodeAt(root, f.dir + '/.hp-' + f.file); return n ? n.content : null; }
    // an ordinary d20 foe in an open room, with enough HP to survive a 1-damage hit
    function findFoe(BQ) {
      var hit = null;
      (function walk(n, path) {
        if (hit || !n || n.type !== 'dir' || n.mode != null || n.owner) return;
        Object.keys(n.children).sort().forEach(function (nm) {
          var c = n.children[nm], m = c.type === 'file' && c.exec && /\nfight\(\) \{\n  ROUNDS=/.test(c.content || '') && /\nMHP=(\d+)\n/.exec(c.content);
          if (!hit && m && /bq-checkpoint/.test(c.content) && parseInt(m[1], 10) >= 4) hit = { dir: path, file: nm, full: parseInt(m[1], 10) };
        });
        Object.keys(n.children).sort().forEach(function (nm) { if (nm.charAt(0) !== '.') walk(n.children[nm], path + '/' + nm); });
      })(BQ.vfs.getRoot().children.entrance, '/entrance');
      return hit;
    }
    function outOf(doc) {
      var o = doc.getElementById('bq-output'), t = '';
      for (var n = o.firstChild; n; n = n.nextSibling) { if (n.id === 'bq-cli') continue; t += (n.textContent || ''); }
      return t;
    }
    async function atSwing(doc) { for (var i = 0; i < 100; i++) { if (/flee: $/.test(outOf(doc))) return true; await delay(20); } return false; }
    // walk into the foe's room, hardened (HP 999) with a 1-damage weapon that always connects
    async function rArm(BQ, f) {
      await BQ.terminal.submit('cd ' + f.dir);
      BQ.game.clearAfflictions();
      await BQ.terminal.submit('export HP=999 MAXHP=999 ATK=30 WDICE=1 WSIDES=1 WBONUS=0 DMGBON=0');
    }
    // swing round by round until the foe's wound file shows damage (a fumble just misses)
    async function rWound(BQ, doc, f) {
      for (var i = 0; i < 12; i++) {
        await atSwing(doc); await BQ.game.resumeSettled();
        var v = hpfOf(BQ.vfs.getRoot(), f);
        if (v !== null && parseInt(v, 10) < f.full) return v;
        BQ.terminal.submit('');
        await delay(20);
      }
      return null;
    }

    // the generated fight loops (foe, pit boss, Sudozar) and the starter's statue all checkpoint each round
    var gen148 = NS.generator.generate(148001, { preset: 'normal', depth: 7 });
    var genFoe = gen148.entries.filter(function (e) { return e.exec && /\nfight\(\) \{\n  ROUNDS=/.test(e.content || ''); })[0];
    var genBoss = gen148.entries.filter(function (e) { return e.exec && /\(pit boss\) heaves up/.test(e.content || ''); })[0];
    var genSudo = NS.generator.totality(148002, { preset: 'normal', depth: 7, dmgScale: 1, branch: 0.3, encScale: 1, lootScale: 1 })
      .entries.filter(function (e) { return e.exec && /Lord of Permissions\) uncoils/.test(e.content || ''); })[0];
    var cpRe = /\n  echo -n "\$MHP" > "\$HPF"\n  bq-checkpoint\n  echo\n/;
    check('r148-fights-checkpoint', !!genFoe && !!genBoss && !!genSudo && cpRe.test(genFoe.content) && cpRe.test(genBoss.content) && cpRe.test(genSudo.content));
    var spyN = 0, realCp = G.checkpoint;
    G.checkpoint = function () { spyN++; return realCp(); };
    NS.builtins.table['bq-checkpoint']({ interactive: true });
    NS.builtins.table['bq-checkpoint']({ interactive: false });
    G.checkpoint = realCp;
    check('r148-checkpoint-scripts-only', spyN === 1);

    // a reload mid-fight keeps both sides' damage (the record is written each round)
    G.clearResumes();
    G.newRandom({ seed: 148010, preset: 'normal' }); await delay(5);
    var cF = G.code(), foe = findFoe(NS);
    await rArm(NS, foe); await G.resumeSettled();
    var fightP = T.submit('./' + foe.file);
    await atSwing(document); await G.resumeSettled();
    var fr0 = await rRec(cF);
    check('r148-fight-round1-saved', !!foe && hpfOf(fr0.save.vfs, foe) === String(foe.full) && fr0.save.env.HP === S.session.env.HP &&
      fr0.hist[fr0.hist.length - 1] === './' + foe.file && T.busy());
    var midFoe = await rWound(NS, document, foe), midHp = S.session.env.HP, midRec = await rRec(cF), midRaw = localStorage.getItem(RP + cF);
    check('r148-fight-round-saved', midFoe !== null && hpfOf(midRec.save.vfs, foe) === midFoe && midRec.save.env.HP === midHp);
    T.submit('run'); await fightP; await G.resumeSettled();
    localStorage.setItem(RP + cF, midRaw);                    // as if the tab had closed mid-fight
    G.newRandom({ seed: 148011, preset: 'normal' }); await delay(5);
    var fRes = await G.resumeByCode(cF);
    check('r148-fight-resumed', !!fRes.ok && G.code() === cF && S.session.cwd === foe.dir && S.session.env.HP === midHp &&
      hpfOf(V.getRoot(), foe) === midFoe && !T.busy());
    var fOut = outText().length, againP = T.submit('./' + foe.file);
    await atSwing(document);
    check('r148-fight-foe-kept-wounds', outText().slice(fOut).indexOf('HP ' + midFoe + '/' + foe.full) >= 0);
    T.submit('run'); await againP;

    // starting a code that already has a record offers it, and nothing saves until the player picks
    var mEl8 = document.getElementById('bq-modal'), mBody8 = document.getElementById('bq-modal-body');
    var prefsKey = 'bashquest.newQuestPrefs', prefsOld = localStorage.getItem(prefsKey);
    async function newQuestCode(code) {
      tap(document, '#bq-menu [data-act="new-game"]');
      document.getElementById('bq-ng-code').value = code;
      tap(document, '#bq-modal-body [data-act="ng-begin"]');
      for (var i = 0; i < 50 && mEl8.hidden; i++) await delay(10);
    }
    var cA = await rMake(148101); await T.submit('export GOLD=4242'); await G.resumeSettled();
    var whenA = rHead(cA).when;
    G.newRandom({ seed: 148102, preset: 'normal' }); await delay(5);
    await newQuestCode(cA);
    check('r148-code-offer', G.code() === cA && !mEl8.hidden && NS.menu.modalLocked() &&
      document.getElementById('bq-modal-title-text').textContent === 'Resume Your Adventure?' &&
      mBody8.textContent.indexOf('already has unfinished progress') >= 0 && G.resumeInfo().pending && !G.resumeInfo().resumable);
    await T.submit('ls'); await G.resumeSettled();
    check('r148-code-offer-holds', rHead(cA).when === whenA);   // the fresh copy behind the offer did not overwrite the record
    tap(mBody8, '[data-act="resume-go"]'); await delay(20); await G.resumeSettled();
    check('r148-code-offer-resume', mEl8.hidden && G.code() === cA && S.session.env.GOLD === '4242' && !G.resumeInfo().pending);
    G.newRandom({ seed: 148102, preset: 'normal' }); await delay(5);
    await newQuestCode(cA);
    tap(mBody8, '[data-act="resume-fresh"]');
    check('r148-code-offer-fresh', mEl8.hidden && rKeys().indexOf(RP + cA) < 0 && G.code() === cA && S.session.env.GOLD !== '4242' &&
      !G.resumeInfo().pending && G.resumeInfo().resumable);
    await T.submit('ls'); await G.resumeSettled();
    check('r148-code-fresh-saves', (await rRec(cA)).save.env.GOLD !== '4242');
    // a re-pasted assignment code finds its record, assignment and all
    var asg8 = await NS.menu.buildAssignment({ seed: 148201, preset: 'normal', title: 'R148 check', req: ['ls'] });
    G.startAssignment(await NS.menu.parseAssignment(asg8)); var cG = G.code();
    await T.submit('ls'); await T.submit('export GOLD=777'); await G.resumeSettled();
    G.newRandom({ seed: 148202, preset: 'normal' }); await delay(5);
    tap(document, '#bq-menu [data-act="assignment"]');
    document.getElementById('bq-asg-code').value = asg8;
    tap(document, '#bq-modal-body [data-act="asg-start"]');
    for (var aw = 0; aw < 50 && !(G.code() === cG && !mEl8.hidden); aw++) await delay(10);
    check('r148-assignment-offer', G.code() === cG && !mEl8.hidden && G.resumeInfo().pending);
    tap(mBody8, '[data-act="resume-go"]'); await delay(20); await G.resumeSettled();
    check('r148-assignment-resume', S.session.env.GOLD === '777' && !!S.session.assignment && S.session.assignment.title === 'R148 check');
    if (prefsOld === null) localStorage.removeItem(prefsKey); else localStorage.setItem(prefsKey, prefsOld);

    // the Bashcrawl starter saves under STARTER, and Play Bashcrawl Quest offers it
    G.startStarter(); await delay(20);
    var statue8 = nodeAt(V.getRoot(), '/entrance/cellar/armoury/chamber/statue');
    check('r148-statue-checkpoint', !!statue8 && /echo -n "\$MHP" > "\$HPF"[^\n]*\n  bq-checkpoint\n/.test(statue8.content));
    check('r148-starter-fresh-not-saved', rKeys().indexOf(RP + 'STARTER') < 0 && G.resumeInfo().resumable && G.resumeInfo().key === RP + 'STARTER');
    await T.submit('cd cellar'); await G.resumeSettled();
    var hSt = rHead('STARTER'), rSt = await rRec('STARTER');
    check('r148-starter-saved', !!hSt && hSt.code === 'STARTER' && rSt.save.kind === 'starter' && G.vetResume(RP + 'STARTER', hSt, rSt) === true);
    G.newRandom({ seed: 148301, preset: 'normal' }); await delay(5);
    tap(document, '#bq-menu [data-act="original-quest"]');
    for (var sw = 0; sw < 50 && mEl8.hidden; sw++) await delay(10);
    check('r148-starter-offer', !mEl8.hidden && mBody8.textContent.indexOf('Bashcrawl Quest') >= 0 && mBody8.textContent.indexOf('Adventure Code') < 0);
    tap(mBody8, '[data-act="resume-go"]'); await delay(20); await G.resumeSettled();
    check('r148-starter-resume', mEl8.hidden && !G.isRandom() && S.session.cwd === '/entrance/cellar' && G.resumeInfo().key === RP + 'STARTER');

    // Totality saves under TM-<seed>; a resume rebuilds the world it started in
    G.enterTotality();
    var tmSeed = G.seed() >>> 0, tmKey = 'TM-' + tmSeed.toString(36).toUpperCase(), tmHome = G.homeRoom(), tm0 = G.tmInfo();
    check('r148-tm-fresh-not-saved', rKeys().indexOf(RP + tmKey) < 0 && G.resumeInfo().key === RP + tmKey);
    await T.submit('touch tm-marker'); await T.submit('export GOLD=31337'); await G.resumeSettled();
    var hTm = rHead(tmKey), rTm = await rRec(tmKey);
    check('r148-tm-saved', !!hTm && hTm.code === tmKey && rTm.save.totality === true && rTm.tms === tm0.sudoRoom &&
      G.vetResume(RP + tmKey, hTm, rTm) === true);
    var badTm = JSON.parse(JSON.stringify(rTm)); badTm.save.seed = (tmSeed + 1) >>> 0;
    var badRnd = JSON.parse(JSON.stringify(midRec)); badRnd.tms = '/opt/x';
    check('r148-tm-vet', G.vetResume(RP + tmKey, hTm, badTm) === false && G.vetResume(RP + cF, JSON.parse(midRaw), badRnd) === false &&
      G.vetResume(RP + cF, JSON.parse(midRaw), midRec) === true);
    G.newRandom({ seed: 148401, preset: 'normal' }); await delay(5);
    var tmRes = await G.resumeByCode(tmKey);
    var tmPristine = V.snapshot().pristine;
    check('r148-tm-resume', !!tmRes.ok && G.isTotality() && S.session.totality && S.session.cwd === tmHome && V.exists(tmHome + '/tm-marker', {}) &&
      S.session.env.GOLD === '31337' && G.tmInfo().sudoRoom === tm0.sudoRoom && G.rootpw() === tm0.rootpw);
    check('r148-tm-pristine-is-world', !!tmPristine && !nodeAt(tmPristine, tmHome + '/tm-marker') && !!nodeAt(tmPristine, tm0.sudoRoom + '/sudo'));
    G.reset('R148 test death'); await delay(20);
    check('r148-tm-death-restarts-world', G.isTotality() && S.session.cwd === tmHome && !V.exists(tmHome + '/tm-marker', {}) &&
      G.tmInfo().sudoRoom !== tm0.sudoRoom && V.exists(G.tmInfo().sudoRoom + '/sudo', {}));
    await T.submit('ls'); await G.resumeSettled();

    // Manage Saves lists every record; the run being played has no Resume button
    tap(document, '#bq-menu [data-act="manage-saves"]');
    var listRows = mBody8.querySelectorAll('.bq-resume-list tbody tr');
    var tmBtn = mBody8.querySelector('[data-act="resume-saved"][data-code="' + tmKey + '"]');
    check('r148-manage-lists', listRows.length === G.listResumes().length && listRows.length >= 4 && !tmBtn &&
      mBody8.textContent.indexOf('Playing now') >= 0 && mBody8.textContent.indexOf('Totality Mode') >= 0 && /Floor \d+ of \d+/.test(mBody8.textContent) &&
      !!mBody8.querySelector('[data-act="resume-saved"][data-code="STARTER"]') && !!mBody8.querySelector('[data-act="resume-saved"][data-code="' + cA + '"]'));
    tap(mBody8, '[data-act="resume-saved"][data-code="STARTER"]');
    for (var mw = 0; mw < 50 && G.isTotality(); mw++) await delay(10);
    await G.resumeSettled();
    check('r148-manage-resume', mEl8.hidden && !G.isTotality() && G.resumeInfo().key === RP + 'STARTER' && S.session.cwd === '/entrance/cellar' &&
      rKeys().indexOf(RP + tmKey) >= 0);
    tap(document, '#bq-menu [data-act="manage-saves"]');
    tap(mBody8, '[data-act="resume-del"][data-code="' + tmKey + '"]');
    check('r148-manage-delete', rKeys().indexOf(RP + tmKey) < 0 && !mEl8.hidden &&
      mBody8.textContent.indexOf('Deleted the saved progress for Totality Mode.') >= 0);
    NS.menu.closeModal();
    // tickets are per record: deleting one record never drops another run's write
    var pTk = G.autosave(); G.discardResume(cA);
    check('r148-ticket-per-record', (await pTk) === true && rKeys().indexOf(RP + 'STARTER') >= 0 && rKeys().indexOf(RP + cA) < 0);
    // a restored run is home: resuming from inside an ssh realm leaves the realm stack
    await rMake(148501); G.enterRealm('greenwood.realm');
    var inRealm = G.realmDepth() === 1;
    await G.resumeByCode('STARTER');
    check('r148-resume-leaves-realm', inRealm && G.realmDepth() === 0 && !G.inRealm() && G.resumeInfo().key === RP + 'STARTER');
    G.clearResumes();

    // ── R147 reload: drive the REAL app in an iframe across true page reloads ──
    G.startBossRush(); await delay(20);               // this page stops recording (Boss Rush never saves)
    G.clearResumes();
    var fr = document.createElement('iframe');
    fr.style.cssText = 'position:absolute;left:-3000px;top:0;width:1100px;height:760px;border:0';
    function frLoad(go) {
      return new Promise(function (res) { fr.addEventListener('load', function () { res(); }, { once: true }); go(); }).then(async function () {
        for (var i = 0; i < 200; i++) { var B = fr.contentWindow && fr.contentWindow.bashquest; if (B && B.ready) break; await delay(25); }
        await delay(400);                             // the async boot offer settles well inside this
        return fr.contentWindow;
      });
    }
    var FW = await frLoad(function () { fr.src = 'index.html'; document.body.appendChild(fr); });
    function fDoc() { return FW.document; }
    function fModal() { return fDoc().getElementById('bq-modal'); }
    check('r147-reload-boot-no-offer', fModal().hidden && rKeys().length === 0);
    FW.bashquest.game.newRandom({ seed: 147777, preset: 'normal' });   // a known dungeon, Spell Mastery off
    var fCode = FW.bashquest.game.code(), fHit = await rPlay(FW.bashquest);
    FW.bashquest.game.runStats().start -= 600000;
    await FW.bashquest.terminal.submit('pwd'); await FW.bashquest.game.resumeSettled();
    var fPrint = rPrint(FW.bashquest);
    check('r147-reload-saved', !!fHit && FW.bashquest.state.hasItem(fHit.file) && rKeys().join() === RP + fCode);
    FW = await frLoad(function () { FW.location.reload(); });
    var fBody = fDoc().getElementById('bq-modal-body');
    var fBtns = Array.prototype.map.call(fBody.querySelectorAll('.bq-modal-actions button'), function (b) { return b.textContent; });
    check('r147-reload-offer', !fModal().hidden && fModal().classList.contains('is-locked') && fBody.textContent.indexOf(fCode) >= 0 &&
      fBtns.join('|') === 'Start fresh|Resume' && FW.bashquest.game.code() !== fCode);
    fDoc().dispatchEvent(new FW.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('r147-reload-not-silent', !fModal().hidden && FW.bashquest.game.code() !== fCode);
    fBody.querySelector('[data-act="resume-go"]').click();
    await FW.bashquest.game.resumeSettled();
    check('r147-reload-resume-identical', fModal().hidden && rPrint(FW.bashquest) === fPrint);
    check('r147-reload-timer', /^1\d:\d\d$/.test(FW.bashquest.game.winSummary().time));
    FW = await frLoad(function () { FW.location.reload(); });
    check('r147-reload-offer-again', !fModal().hidden);
    tap(fDoc(), '#bq-modal-body [data-act="resume-fresh"]');
    var fS = FW.bashquest.state.session;
    check('r147-reload-fresh', fModal().hidden && rKeys().length === 0 && FW.bashquest.game.code() !== fCode && fS.cwd === '/entrance' &&
      fS.env.I === 'dagger,leather' && FW.bashquest.terminal.getHistory().length === 0);
    FW = await frLoad(function () { FW.location.reload(); });
    check('r147-reload-none-after-fresh', fModal().hidden);
    FW.bashquest.menu.startDaily(); await FW.bashquest.terminal.submit('ls'); await FW.bashquest.terminal.submit('touch daily-marker');
    FW.bashquest.game.startBossRush(); await FW.bashquest.terminal.submit('ls'); await delay(450);
    FW = await frLoad(function () { FW.location.reload(); });
    check('r147-reload-daily-bossrush-none', fModal().hidden && rKeys().length === 0);
    var oldH = JSON.parse(JSON.stringify(vw)); oldH.v = 0;                 // a sound record from an OLD format version
    localStorage.setItem(RP + cM, JSON.stringify(oldH));
    localStorage.setItem(RP + 'ZZZZ-ZZZZ-ZZZZ', '{"v":1,"code":"ZZZZ-ZZZZ-ZZZZ","when":1,"data":"gAAAA"}');
    FW = await frLoad(function () { FW.location.reload(); });
    check('r147-reload-corrupt-ignored', fModal().hidden && rKeys().length === 0);
    // R148: a TRUE reload in the middle of a fight round, then Resume: both sides keep their damage
    FW.bashquest.game.newRandom({ seed: 148777, preset: 'normal' });
    var rfCode = FW.bashquest.game.code(), rfFoe = findFoe(FW.bashquest);
    await rArm(FW.bashquest, rfFoe);
    FW.bashquest.terminal.submit('./' + rfFoe.file);          // left mid-fight: the reload ends this page
    var rfMid = await rWound(FW.bashquest, fDoc(), rfFoe), rfHp = FW.bashquest.state.session.env.HP;
    check('r148-reload-fight-mid', rfMid !== null && rKeys().join() === RP + rfCode);
    FW = await frLoad(function () { FW.location.reload(); });
    check('r148-reload-fight-offer', !fModal().hidden && fDoc().getElementById('bq-modal-body').textContent.indexOf(rfCode) >= 0);
    tap(fDoc(), '#bq-modal-body [data-act="resume-go"]');
    await delay(30); await FW.bashquest.game.resumeSettled();
    var rfS = FW.bashquest.state.session;
    check('r148-reload-fight-resume', fModal().hidden && FW.bashquest.game.code() === rfCode && rfS.cwd === rfFoe.dir && rfS.env.HP === rfHp &&
      hpfOf(FW.bashquest.vfs.getRoot(), rfFoe) === rfMid && !FW.bashquest.terminal.busy());
    // R148: the Bashcrawl starter survives a true reload too (Resume waits for its files)
    FW.bashquest.game.startStarter(); await delay(20);
    await FW.bashquest.terminal.submit('cd chapel'); await FW.bashquest.game.resumeSettled();
    FW = await frLoad(function () { FW.location.reload(); });
    var rsBody = fDoc().getElementById('bq-modal-body');
    check('r148-reload-starter-offer', !fModal().hidden && rsBody.textContent.indexOf('Bashcrawl Quest') >= 0);
    tap(rsBody, '[data-act="resume-go"]');
    for (var rsw = 0; rsw < 100 && FW.bashquest.game.isRandom(); rsw++) await delay(20);
    check('r148-reload-starter-resume', fModal().hidden && !FW.bashquest.game.isRandom() && FW.bashquest.state.session.cwd === '/entrance/chapel');
    FW.bashquest.game.clearResumes();
    FW.bashquest.game.newRandom({ seed: 147778, preset: 'normal' });
    await FW.bashquest.terminal.submit('ls'); await FW.bashquest.game.resumeSettled();
    check('r147-reload-before-clear', rKeys().length === 1);
    FW = await frLoad(function () { fDoc().querySelector('[data-act="clear-local"]').click(); });   // the real menu row (it reloads)
    check('r147-clear-local', rKeys().length === 0 && fModal().hidden);
    fr.remove();

    finish(log, null);
  }

  function finish(log, note) {
    var pass = log.every(function (x) { return x[1]; });
    var summary = (pass ? 'ALL PASS' : 'FAIL') + ' :: ' +
      log.map(function (x) { return x[0] + '=' + (x[1] ? '1' : '0'); }).join(' | ') +
      (note ? ' :: ' + note : '');
    var div = document.createElement('div');
    div.id = 'selftest-result';
    div.setAttribute('data-pass', pass ? '1' : '0');
    div.textContent = summary;
    document.body.appendChild(div);
    window.__selftest = { pass: pass, log: log, note: note };
  }

  function runGuarded() { run().catch(function (e) { window.__selftestError = String(e && e.stack || e); }); }
  if (document.readyState === 'complete') runGuarded();
  else window.addEventListener('load', runGuarded);
})();
