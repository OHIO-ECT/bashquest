/*
 * Bashquest self-test. Loaded by test/selftest.html (which mirrors index.html
 * plus this script). It waits for boot, drives the terminal exactly as a
 * player would, and writes a PASS/FAIL summary into #selftest-result so a
 * headless `--dump-dom` run can read it. Not part of the shipped app.
 */
(function () {
  'use strict';
  var NS = window.bashquest;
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
    check('codebox-boot', !document.getElementById('bq-code-box').hidden &&
      document.getElementById('bq-code-field').value === NS.game.code());
    NS.game.startStarter();          // swap to the original quest for the assertions below
    await delay(20);
    check('starter-loaded', !NS.game.isRandom() && V.exists('/entrance/cellar', {}));
    check('codebox-hidden-starter', document.getElementById('bq-code-box').hidden);
    check('start-hp-10', S.session.env.HP === '10' && S.hp() === 10);
    check('ubuntu-prompt', /adventurer@catacombs/.test(document.getElementById('bq-prompt').innerHTML) && /bq-pr-wd/.test(document.getElementById('bq-prompt').innerHTML));

    await T.submit('cat scroll.txt');
    check('entrance-scroll', /awaken/i.test(outText()));   // 'awaken' is in the scroll, not the prompt

    // default `ll` alias (= ls -alh) is present from the start
    check('ll-registered', S.session.aliases.ll === 'ls -alh');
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
    var sf = T.submit('./statue'); await delay(40);
    for (var k = 0; k < 30; k++) {
      if (!V.exists('/entrance/cellar/armoury/chamber/statue', {})) break;
      if (S.hp() != null && S.hp() <= 0) break;
      await T.submit('500'); await delay(20);
    }
    await sf.catch(function () {});
    check('statue-defeated', V.exists('/entrance/cellar/armoury/chamber/rubble', {}) && !V.exists('/entrance/cellar/armoury/chamber/statue', {}));

    if (V.exists('/entrance/cellar/armoury/chamber/treasure', {})) {
      await T.submit('./treasure');
      check('coins', S.hasItem('coins'));
    } else { check('coins', false); }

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
    var arP = T.submit('./archer'); await delay(30);
    for (var ar = 0; ar < 80; ar++) {
      if (S.hasItem('quiver')) break;
      await T.submit('1'); await delay(8);
    }
    await arP.catch(function () {});
    check('archer-quiver', S.hasItem('quiver'));

    // coreutils smoke: pipes, base64 round-trip, sed, sha256sum
    await T.submit('cd /entrance/cellar/scriptorium');
    await T.submit('echo hello | base64 | base64 -d');
    check('base64-roundtrip', /hello/.test(outText()));
    await T.submit('echo abc | sed s/b/X/');
    check('sed-subst', /aXc/.test(outText()));
    await T.submit('echo -n abc | sha256sum');
    check('sha256', /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/.test(outText()));

    // $SHELL game-over reset
    await T.submit('cd ..');
    await T.submit('export PROBE=zzz');
    await T.submit('/bin/bash');     // == $SHELL -> reset
    check('reset-entrance', S.session.cwd === '/entrance');
    check('reset-cleared-I', (S.session.env.I || '') === '');
    check('reset-cleared-probe', !S.session.env.PROBE);
    check('reset-hp-10', S.session.env.HP === '10');
    check('ll-survives-reset', S.session.aliases.ll === 'ls -alh');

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
        if (e.type === 'dir' && !/\/vault$/.test(e.path)) {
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
      g.entries.forEach(function (e) { if (e.type === 'dir') { var d = e.path.split('/').length - 2; if (d > maxD) maxD = d; } });
      var shallow = 0, deep = 0, mid = maxD / 2;
      g.entries.forEach(function (e) {
        if (e.type !== 'dir' || /\/vault$/.test(e.path)) return;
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
    // winning pops the fireworks window: title, code + copy, ducky phrase
    check('win-popup', !document.getElementById('bq-modal').hidden &&
      document.getElementById('bq-modal-title-text').textContent === 'You Escaped!' &&
      !!document.getElementById('bq-fireworks') &&
      document.getElementById('bq-win-code-field').value === NS.game.code() &&
      !!document.getElementById('bq-win-code-copy') &&
      /Ducky for the win!/.test(document.getElementById('bq-modal-body').innerHTML) &&
      !!document.querySelector('#bq-modal-body .bq-winpop-ducky img[src*="ducky"]'));
    document.querySelector('#bq-modal [data-act="modal-close"]').click();

    // ── R24/R27/R29: warden gate -> creds -> su -> locked treasure ──────
    NS.game.newRandom({ seed: 1234, preset: 'normal' });
    await delay(20);
    var gate = NS.game.gate();
    check('gate-exists', !!gate && !!gate.user && !!gate.pw);
    await T.submit('cd ' + gate.room);
    var sLock = await seg('./strongbox');
    check('treasure-locked', /Permission denied/.test(sLock) && !S.hasItem(gate.reward));
    await T.submit('export HP=999');
    var wf = T.submit('./warden'); await delay(30);
    for (var wk = 0; wk < 60; wk++) { if (V.exists(gate.room + '/carcass', {})) break; await T.submit('7'); await delay(10); }
    await wf.catch(function () {});
    check('warden-defeated', V.exists(gate.room + '/carcass', {}));
    var suBad = T.submit('su ' + gate.user); await delay(30); await T.submit('nope'); await suBad;
    check('su-bad-pw', S.session.user === 'adventurer');
    var suOk = T.submit('su ' + gate.user); await delay(30); await T.submit(gate.pw); await suOk;
    check('su-effective', S.session.user === gate.user);
    var sWho = await seg('whoami');
    check('whoami-effective', sWho.indexOf(gate.user) >= 0 && S.session.user === gate.user);
    await T.submit('./strongbox');
    check('treasure-after-su', S.hasItem(gate.reward));
    await T.submit('su adventurer');
    check('su-back', S.session.user === 'adventurer');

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

    // ── R30: spellbook (basics known, grimoire lists all, learning adds) ─
    NS.game.newRandom({ seed: 9, preset: 'casual' });
    await delay(20);
    var sSpells = await seg('spells');
    check('spells-basics', /\bls\b/.test(sSpells) && /\bwhoami\b/.test(sSpells) && !/\bsed\b/.test(sSpells));
    var sGrim = await seg('grimoire');
    check('grimoire-all', /\bsed\b/.test(sGrim) && /unlearned/.test(sGrim));
    await T.submit('bq-learn sed');
    var sSpells2 = await seg('spells');
    check('spell-learned', /\bsed\b/.test(sSpells2));

    // potion arithmetic regression: `let HP=HP+(-5)` parens broke the `let`,
    // leaving HP unchanged. A healing potion must actually move HP now.
    var gp = NS.generator.generate(123, { depth: 9, branch: 0.5 });
    var heal = gp.entries.filter(function (e) { return /-potion$/.test(e.path) && /let HP=HP\+/.test(e.content || ''); })[0];
    check('potion-heal-exists', !!heal);
    if (heal) {
      NS.game.newRandom({ seed: 123, depth: 9, branch: 0.5 });
      await delay(20);
      var proom = heal.path.slice(0, heal.path.lastIndexOf('/'));
      await T.submit('cd ' + proom);
      await T.submit('export HP=10');
      var pp = T.submit('.' + heal.path.slice(heal.path.lastIndexOf('/')));
      await delay(30); await T.submit('y'); await pp.catch(function () {});
      check('potion-heals-hp', S.hp() > 10);
    }

    // ── R19/R20: adventure codes + difficulty setup screen ──────────────
    var enc = NS.share.encode({ seed: 305419896, preset: 'custom', depth: 9, dmgScale: 1.5, hp: 12 });
    var dec = NS.share.decode(enc.toLowerCase());   // decode is case/dash-forgiving
    check('share-roundtrip', !!dec && dec.seed === 305419896 && dec.preset === 'custom' &&
      dec.depth === 9 && dec.dmgScale === 1.5 && dec.hp === 12);
    var bad = (enc.charAt(0) === 'A' ? 'B' : 'A') + enc.slice(1);
    check('share-checksum-rejects', NS.share.decode(bad) === null && NS.share.decode('not a code') === null);

    NS.game.newRandom({ seed: 777, preset: 'brutal' });
    await delay(20);
    check('preset-brutal-hp', S.session.env.HP === '8');
    var code777 = NS.game.code(), dec777 = NS.share.decode(code777);
    check('preset-code', !!dec777 && dec777.seed === 777 && dec777.preset === 'brutal' && dec777.depth === 11);

    // New Game opens the setup modal (R20); Casual begins a casual delve
    document.querySelector('#bq-menu [data-act="new-game"]').click();
    await delay(20);
    var modalEl = document.getElementById('bq-modal');
    check('ng-modal', !modalEl.hidden && !!document.querySelector('input[name="bq-ng-diff"]') && !!document.getElementById('bq-ng-code') &&
      document.getElementById('bq-modal-title-text').textContent === 'New Quest');
    document.querySelector('input[name="bq-ng-diff"][value="casual"]').checked = true;
    document.querySelector('[data-act="ng-begin"]').click();
    await delay(30);
    check('ng-begin-casual', modalEl.hidden && NS.game.isRandom() && S.session.env.HP === '15');

    // entering the brutal dungeon's code rebuilds that exact dungeon
    document.querySelector('#bq-menu [data-act="new-game"]').click();
    await delay(20);
    document.getElementById('bq-ng-code').value = code777;
    document.querySelector('[data-act="ng-begin"]').click();
    await delay(30);
    check('ng-begin-code', NS.game.seed() === 777 && NS.game.code() === code777 && S.session.env.HP === '8');
    check('codebox-updates', document.getElementById('bq-code-field').value === code777);

    // menu rework: Settings flyout + hostbound-style About with inspirations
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
    var aboutBody = document.getElementById('bq-modal-body').innerHTML;
    check('about-card', !document.getElementById('bq-modal').hidden &&
      /slackermedia\/bashcrawl/.test(aboutBody) && /Rogue_\(video_game\)/.test(aboutBody) &&
      /Davidslv\/rogue/.test(aboutBody) &&
      /Bruce R\. Tong/.test(aboutBody) && /Douglas R\. Bowie/.test(aboutBody) &&
      !/Saunders/.test(aboutBody));
    document.querySelector('#bq-modal [data-act="modal-close"]').click();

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

    // user rule: NEVER any em/en dashes anywhere in the rendered app
    document.querySelector('#bq-menu [data-act="getting-started"]').click();
    await delay(10);
    var noDash = !/[–—]/.test(document.body.innerHTML);
    document.querySelector('#bq-modal [data-act="modal-close"]').click();
    check('no-em-en-dashes', noDash);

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

  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run);
})();
