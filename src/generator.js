/*
 * Bashquest procedural dungeon generator (R18). Inspired by classic Rogue
 * (w:\tools\reference\rogue): a depth-scaled chain of rooms, the monster roster K..D in
 * difficulty order, randomized potion identities (the rainbow-colour shuffle),
 * gemstone loot, and the Amulet-of-Yendor goal (take it, climb back out).
 *
 * generate(seed, opts) -> { entries, meta } where entries are VFS seed records
 * ({path,type,exec,content}) and the scripts are plain bash the interpreter
 * runs. Rooms are directories; encounters/items are executable scripts.
 *
 * Deterministic in `seed` (via NS.rng), so the same code rebuilds the same
 * dungeon - the basis for shareable adventure codes (R19) and difficulty (R20).
 */
(function (NS) {
  'use strict';

  // Rogue's monster line-up, easy -> deadly (lvl_mons order). roll = the foe's
  // attack die; dmg = vitality lost on a miss.
  var MONSTERS = [
    ['kestrel', 5, 2], ['emu', 5, 2], ['bat', 6, 2], ['snake', 6, 3], ['hobgoblin', 7, 3],
    ['ice monster', 7, 3], ['rattlesnake', 7, 4], ['orc', 8, 4], ['zombie', 8, 4], ['leprechaun', 8, 3],
    ['centaur', 9, 5], ['quagga', 9, 5], ['aquator', 9, 5], ['nymph', 10, 4], ['yeti', 10, 6],
    ['venus flytrap', 10, 6], ['troll', 11, 7], ['wraith', 11, 6], ['phantom', 12, 7], ['xeroc', 12, 7],
    ['black unicorn', 12, 8], ['medusa', 13, 8], ['vampire', 13, 9], ['griffin', 14, 9], ['jabberwock', 15, 10], ['dragon', 16, 12]
  ];
  // NOTE: 'vault' is reserved for side-branch rooms, so it must NOT appear here.
  var ROOM_NAMES = ['crypt', 'cavern', 'gallery', 'ossuary', 'hollow', 'warren', 'catacomb', 'grotto', 'reliquary',
    'undercroft', 'barrow', 'tomb', 'cistern', 'oubliette', 'sepulchre', 'rookery', 'larder', 'foundry', 'mine',
    'tunnel', 'antechamber', 'rotunda', 'crawlway', 'sump', 'gaol', 'charnel', 'crypts', 'vestry', 'hypogeum', 'kiln'];
  var POTION_COLORS = ['amber', 'aquamarine', 'black', 'blue', 'brown', 'clear', 'crimson', 'cyan', 'ecru', 'gold',
    'green', 'grey', 'magenta', 'orange', 'pink', 'plaid', 'purple', 'red', 'silver', 'tan',
    'tangerine', 'topaz', 'turquoise', 'vermilion', 'violet', 'white', 'yellow'];
  // effect: [name, hp-delta, message, harmful]
  var POTION_FX = [
    ['healing', 8, 'You begin to feel better.', false],
    ['extra healing', 14, 'You feel much better now!', false],
    ['gain strength', 3, 'You feel stronger now. What bulging muscles!', false],
    ['poison', -5, 'You feel very sick now.', true],
    ['blindness', 0, 'Oh, bummer! Everything is dark! Help!', false],
    ['confusion', 0, 'Wait, what is going on here? Huh? What? Who?', false],
    ['haste self', 0, 'You feel yourself moving faster.', false],
    ['levitation', 0, 'Oh wow -- you are floating in the air!', false]
  ];
  var GEMS = ['agate', 'amethyst', 'carnelian', 'diamond', 'emerald', 'garnet', 'jade', 'opal', 'pearl', 'peridot', 'ruby', 'sapphire', 'topaz', 'zircon'];
  var WEAPONS = ['blade', 'mace', 'axe', 'spear', 'rapier'];
  var ARMORS = ['leather', 'ring-mail', 'chain-mail', 'plate'];
  var ATMOS = ['damp and echoing', 'cold as a tomb', 'thick with dust', 'lit by no torch', 'silent as the grave',
    'reeking of mildew', 'choked with cobwebs', 'carved from black rock', 'strewn with old bones', 'slick with cave-slime'];
  var SENSE = ['Something skitters in the dark.', 'Water drips somewhere far off.', 'The air tastes of iron.',
    'Your torch gutters.', 'A cold draft stirs from below.', 'Bones crunch underfoot.', 'A low growl rolls through the stone.'];

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function fileize(s) { return s.replace(/ /g, '-'); }

  function generate(seed, opts) {
    opts = opts || {};
    var rng = NS.rng.create(seed);
    var depth = opts.depth || 7;
    var dmgScale = opts.dmgScale || 1;            // R20 difficulty hooks:
    var encScale = opts.encScale || 1;            //   monster-encounter odds
    var lootScale = opts.lootScale || 1;          //   item abundance (scarcity)
    var entries = [];
    function add(path, type, content, exec, target) { entries.push({ path: path, type: type, content: content, exec: !!exec, target: target }); }
    function dir(p) { add(p, 'dir'); }
    function file(p, c) { add(p, 'file', c, false); }
    function exe(p, c) { add(p, 'file', c, true); }

    // per-game potion identities: colour -> effect (the Rogue shuffle)
    var colors = rng.shuffle(POTION_COLORS);
    var potionMap = {};
    for (var pi = 0; pi < POTION_FX.length; pi++) potionMap[colors[pi]] = POTION_FX[pi];
    var potionColors = colors.slice(0, POTION_FX.length);

    var branch = (opts.branch != null) ? opts.branch : 0;   // R25: 0 = linear; higher = forkier

    // Unique room-name source. The spine and every dead-end branch draw from
    // one shuffled pool; when it runs dry we suffix so names never collide.
    var namePool = rng.shuffle(ROOM_NAMES);
    var nameIdx = 0, usedNames = {};
    function nextName() {
      var n;
      do {
        n = (nameIdx < namePool.length) ? namePool[nameIdx]
          : namePool[nameIdx % namePool.length] + '-' + (1 + Math.floor(nameIdx / namePool.length));
        nameIdx++;
      } while (usedNames[n]);
      usedNames[n] = true;
      return n;
    }

    // ── entrance ────────────────────────────────────────────────────────
    var spine = [];
    for (var si = 0; si < depth; si++) spine.push(nextName());
    dir('/entrance');
    file('/entrance/scroll.txt', entranceScroll(spine[0]));
    exe('/entrance/stairs', stairsScript());

    // ── the true path (spine), with dead-end branches hung off it (R25) ──
    var path = '/entrance', amuletPath = '/entrance';
    for (var i = 0; i < depth; i++) {
      path = path + '/' + spine[i];
      dir(path);
      if (i === depth - 1) {
        file(path + '/scroll.txt', amuletRoomScroll(i, depth, spine[i], rng));
        exe(path + '/amulet', amuletScript());
        amuletPath = path;
      } else {
        file(path + '/scroll.txt', roomScroll(i, depth, spine[i], rng, i === 0));
        populate(path, i, depth);
        if (i > 0 && rng.chance(0.22)) vault(path, i, depth);
        attachBranches(path, i, depth);
      }
    }

    return {
      entries: entries,
      meta: { seed: rng.seed, depth: depth, branch: branch, rooms: spine, potions: potionColors, amuletPath: amuletPath }
    };

    // ── dead-end branches: forks that NEVER reach the amulet ──────────────
    // Attempt count and branch length both scale with `branch`, so Casual is
    // nearly linear and Extreme is a thicket. A dead end is a real room chain:
    // monsters, loot, sometimes a vault -- worth exploring, but a trap for the
    // lost. Only the spine's deepest room holds the amulet.
    function attachBranches(parentPath, depthIdx, total) {
      if (branch <= 0) return;
      // Forks grow MORE likely the deeper the room: the maze tightens as you
      // near the goal (monsters/loot already escalate with depth, so the whole
      // dungeon ramps together). depthFactor ~0.4 at the entrance -> ~1.2 at
      // the bottom; it lifts both the fork odds and the number of attempts.
      var depthFactor = 0.4 + 0.8 * (depthIdx / Math.max(1, total - 1));
      var odds = Math.min(0.95, branch * depthFactor);
      var tries = 1 + Math.round(branch * 2 * depthFactor);   // up to ~3 attempts deep when forkiest
      for (var b = 0; b < tries; b++) {
        if (!rng.chance(odds)) continue;
        growDeadEnd(parentPath, depthIdx, 1 + rng.int(1 + Math.round(branch * 2)), total);   // 1..~3 rooms
      }
    }
    function growDeadEnd(parentPath, depthIdx, len, total) {
      var p = parentPath;
      for (var k = 0; k < len; k++) {
        p = p + '/' + nextName();
        dir(p);
        var d = depthIdx + k + 1, terminal = (k === len - 1);
        file(p + '/scroll.txt', terminal ? deadEndScroll(d, total, U_base(p), rng) : roomScroll(d, total, U_base(p), rng, false));
        populate(p, d, total);
        if (terminal && rng.chance(0.3)) vault(p, d, total);
      }
    }
    function U_base(p) { return p.slice(p.lastIndexOf('/') + 1); }

    // ── room population ──────────────────────────────────────────────────
    function populate(roomPath, i, total) {
      if (rng.chance(Math.min(0.9, (0.3 + i * 0.05) * encScale))) addMonster(roomPath, i, total, 1);
      if (rng.chance(0.32 * lootScale)) addPotion(roomPath);
      if (rng.chance(0.42 * lootScale)) addTreasure(roomPath, i);
      if (rng.chance(0.12 * lootScale)) addWeapon(roomPath);
      if (rng.chance(0.10 * lootScale)) addArmor(roomPath);
    }
    function vault(roomPath, i, total) {
      var v = roomPath + '/vault';
      dir(v);
      file(v + '/scroll.txt', 'A walled-off  vault . Treasure glints within -- but it is guarded.\nFortune favours the bold (and the well-armed).\n');
      addMonster(v, i + 2, total, 1.2);
      // a guaranteed hoard
      var g1 = rng.pick(GEMS), g2 = rng.pick(GEMS);
      exe(v + '/hoard', treasureScript('a heap of ' + g1 + 's and ' + g2 + 's', g1));
    }

    function addMonster(roomPath, i, total, mult) {
      var idx = Math.floor((i / Math.max(1, total - 1)) * (MONSTERS.length - 1)) + rng.range(-1, 2);
      if (idx < 0) idx = 0; if (idx >= MONSTERS.length) idx = MONSTERS.length - 1;
      var m = MONSTERS[idx], name = m[0], roll = m[1], dmg = Math.max(1, Math.round(m[2] * dmgScale * (mult || 1)));
      var reward = rng.chance(0.5) ? rng.pick(GEMS) : 'gold';
      exe(roomPath + '/' + fileize(name), monsterScript(name, fileize(name), roll, dmg, reward));
    }
    function addPotion(roomPath) {
      var color = rng.pick(potionColors);
      exe(roomPath + '/' + color + '-potion', potionScript(color, potionMap[color]));
    }
    function addTreasure(roomPath, i) {
      if (rng.chance(0.4)) { exe(roomPath + '/gold', treasureScript('a scatter of gold coins', 'gold')); }
      else { var g = rng.pick(GEMS); exe(roomPath + '/' + g, treasureScript('a glittering ' + g, g)); }
    }
    function addWeapon(roomPath) { var w = rng.pick(WEAPONS); exe(roomPath + '/' + w, pickupScript('a well-balanced ' + w, w, 'You heft it. Your strikes will bite harder.')); }
    function addArmor(roomPath) { var a = rng.pick(ARMORS); exe(roomPath + '/' + a, pickupScript('a suit of ' + a.replace('-', ' '), a, 'You buckle it on. Blows will hurt less.')); }
  }

  // ── script templates (plain bash, run by the interpreter) ──────────────
  function entranceScroll(first) {
    return 'You stand at the mouth of an unfamiliar dungeon. No two delvings are alike.\n\n' +
      'Your spells:\n' +
      '    ls              look around the room\n' +
      '    cd <room>       enter a room   ( cd ..  goes back )\n' +
      '    cat scroll.txt  read the scroll here\n' +
      '    ./<thing>       use a thing    ( with  ls -F , things end in * )\n\n' +
      'Descend and plunder. Far below waits the Amulet of Bash. Take it, then\n' +
      'carry it back to these  stairs*  and climb out to win. Beware -- the\n' +
      'deeper you go, the deadlier the dark.\n\n' +
      'The stairs down lead into the  ' + first + '.\n';
  }
  // A normal room (spine or mid-branch). It deliberately does NOT name the
  // way down -- the dungeon is a maze (R25) and only the deepest spine room
  // holds the amulet. Several passages may lead away; only one descends.
  function roomScroll(i, total, name, rng, firstRoom) {
    var s = cap(name) + ' -- ' + rng.pick(ATMOS) + '.\n' + rng.pick(SENSE) + '\n\n';
    if (firstRoom) {
      s += 'Things rest in the gloom. Reveal them with  ls -F  (a trailing * is a\n' +
        'thing you can use). To use one, run it with  ./  in front, e.g.  ./gold .\n\n';
    }
    s += 'Depth ' + (i + 1) + ' of ' + total + '. Passages lead away into the dark.\n' +
      'Only one descends toward the Amulet; others end in cold stone. Explore,\n' +
      'and  cd ..  to turn back when a way runs out.';
    return s + '\n';
  }
  function amuletRoomScroll(i, total, name, rng) {
    return cap(name) + ' -- ' + rng.pick(ATMOS) + '.\n' + rng.pick(SENSE) + '\n\n' +
      'Depth ' + (i + 1) + ' of ' + total + '. This is the deepest dark, and your\n' +
      'descent ends here. Something powerful rests in the black -- take it.\n';
  }
  function deadEndScroll(i, total, name, rng) {
    return cap(name) + ' -- ' + rng.pick(ATMOS) + '.\n' + rng.pick(SENSE) + '\n\n' +
      'Depth ' + (i + 1) + ' of ' + total + '. The passage chokes shut here -- a\n' +
      'wall of fallen rock, and no way on. This was not the road. Turn back:  cd ..\n';
  }
  function stairsScript() {
    return '#!/bin/bash\n' +
      'if grep --quiet amulet <<< "$I"; then\n' +
      '  echo "Amulet of Bash in hand, you climb the stairs into blinding daylight."\n' +
      '  echo "================  YOU ESCAPED THE DUNGEON. YOU WIN!  ================"\n' +
      '  echo "(Menu > New Quest to delve a fresh one.)"\n' +
      '  bq-victory\n' +
      'else\n' +
      '  echo "These stairs climb toward daylight -- but you carry no Amulet of Bash."\n' +
      '  echo "Descend deeper and find it first."\n' +
      'fi\n';
  }
  function amuletScript() {
    return '#!/bin/bash\n' +
      'if grep --quiet amulet <<< "$I"; then\n' +
      '  echo "You already bear the Amulet of Bash. Flee for the surface!"\n' +
      'else\n' +
      '  echo "On a black pedestal floats the Amulet of Bash, humming with power."\n' +
      '  echo "You take it. Deep in the stone, something vast stirs awake."\n' +
      '  export I="amulet,$I"\n' +
      '  echo\n' +
      '  echo "Now retrace your steps ( cd .. , again and again ) to the entrance"\n' +
      '  echo "and run  ./stairs  to climb out and win."\n' +
      'fi\n';
  }
  function monsterScript(name, fname, roll, dmg, reward) {
    return '#!/bin/bash\n' +
      'WEAPON=0; ARMOR=0\n' +
      'if grep --quiet -E "sword|blade|mace|axe|spear|rapier" <<< "$I"; then WEAPON=3; fi\n' +
      'if grep --quiet -E "leather|mail|plate|armour" <<< "$I"; then ARMOR=2; fi\n' +
      'gameover() {\n' +
      '  echo\n' +
      '  echo "You were slain by a ' + name + '. The dark claims you..."\n' +
      '  unset I\n' +
      '  unset HP\n' +
      '  $SHELL\n' +
      '}\n' +
      'fight() {\n' +
      '  echo -n "Strike the ' + name + '! (type a number) "\n' +
      '  read NUM\n' +
      '  YOU=$(( NUM % 5 + RANDOM % 6 + WEAPON + 1 ))\n' +
      '  FOE=$(( RANDOM % ' + roll + ' ))\n' +
      '  echo "You hit for $YOU.  The ' + name + ' hits for $FOE."\n' +
      '  if [ "$YOU" -gt "$FOE" ]; then\n' +
      '    echo\n' +
      '    echo "The ' + name + ' falls!"\n' +
      "    cat << 'EOF' > spoils\n" +
      '#!/bin/bash\n' +
      'if grep --quiet ' + reward + ' <<< "$I"; then\n' +
      '  echo "You have already taken the ' + reward + '."\n' +
      'else\n' +
      '  echo "You loot ' + reward + ' from the ' + name + '."\n' +
      '  export I="' + reward + ',$I"\n' +
      'fi\n' +
      'EOF\n' +
      '    chmod +x spoils\n' +
      '    mv ' + fname + ' carcass\n' +
      '    echo "It dropped something. Try:  ./spoils"\n' +
      '  else\n' +
      '    let "WOUND = ' + dmg + ' - ARMOR"\n' +
      '    if [ "$WOUND" -lt 1 ]; then WOUND=1; fi\n' +
      '    let HP=HP-WOUND\n' +
      '    export HP\n' +
      '    echo "Wounded for $WOUND!  Vitality now $HP."\n' +
      '    if [ "$HP" -le 0 ]; then gameover; else fight; fi\n' +
      '  fi\n' +
      '}\n' +
      'fight\n';
  }
  function potionScript(color, fx) {
    var name = fx[0], hp = fx[1], msg = fx[2], harm = fx[3];
    var body = '#!/bin/bash\n' +
      'echo "A ' + color + ' potion rests here. Its draught is a mystery until tasted."\n' +
      'echo -n "Drink it? (y/n) "\n' +
      'read A\n' +
      'if [ "$A" = "y" ] || [ "$A" = "yes" ]; then\n' +
      '  echo "' + msg + '"\n';
    if (hp !== 0) {
      body += '  let HP=HP+(' + hp + ')\n' +
        '  export HP\n' +
        '  echo "Vitality is now $HP."\n';
      if (harm) {
        body += '  if [ "$HP" -le 0 ]; then\n' +
          '    echo "The poison stops your heart. The dark claims you..."\n' +
          '    unset I\n    unset HP\n    $SHELL\n' +
          '  fi\n';
      }
    }
    body += 'else\n  echo "You leave the ' + color + ' potion untouched."\nfi\n';
    return body;
  }
  function treasureScript(flavor, item) {
    return '#!/bin/bash\n' +
      'if grep --quiet ' + item + ' <<< "$I"; then\n' +
      '  echo "Nothing of worth remains here."\n' +
      'else\n' +
      '  echo "You find ' + flavor + ' and pocket it."\n' +
      '  export I="' + item + ',$I"\n' +
      'fi\n';
  }
  function pickupScript(flavor, item, note) {
    return '#!/bin/bash\n' +
      'if grep --quiet ' + item + ' <<< "$I"; then\n' +
      '  echo "You already carry ' + flavor + '."\n' +
      'else\n' +
      '  echo "You find ' + flavor + '. ' + note + '"\n' +
      '  export I="' + item + ',$I"\n' +
      'fi\n';
  }

  NS.generator = { generate: generate };
})(window.bashquest = window.bashquest || {});
