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
    var sPipe = await seg('ls | wc -l');
    check('ls-pipe-wc', /(^|\D)2(\D|$)/.test(sPipe.replace(/ls \| wc -l/, '')));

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

    // coreutils smoke: pipes, base64 round-trip, sed, sha256sum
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

    NS.game.newRandom({ seed: 4242, depth: 6 });
    await delay(20);
    check('rand-entrance', V.exists('/entrance/stairs', {}) && V.exists('/entrance/scroll.txt', {}));
    check('rand-cwd', S.session.cwd === '/entrance');

    // follow the spine (the non-vault child each level) to the deepest room
    var p = '/entrance';
    for (var d = 0; d < 30; d++) {
      var r = V.listDir(p, {}); if (!r.ok) break;
      var ds = r.entries.filter(function (e) { return V.isDir(e.node) && e.name.charAt(0) !== '.' && e.name !== 'vault'; });
      if (!ds.length) break;
      p = p + '/' + ds[0].name;
    }
    check('rand-depth', (p.split('/').length - 2) === 6);
    check('rand-amulet-at-bottom', V.exists(p + '/amulet', {}));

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
