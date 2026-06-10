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

  // Rogue's monster line-up, easy -> deadly (lvl_mons order). The 3rd value is
  // the foe's damage magnitude; d20 AC/HP/to-hit (R36) are derived by index in
  // addMonster (the 2nd value is legacy and no longer read).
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
  // R26: breadcrumb hints. TRUE-PATH hints name the next correct room (% is
  // filled in); DEAD-END hints just warn you have strayed. Seeded in SOME
  // rooms, more often the deeper you are.
  var TRUE_HINTS = ['A cold draft flows in from the % . Fresh air means a way down.',
    'Scratched into the wall: "the way down lies through the % ".',
    'Bootprints in the dust lead off toward the % .',
    'A torn map-scrap, smeared but legible: "...descend by the % ...".',
    'You hear water and far echoes from the % -- the deeper dark is that way.'];
  var DEAD_HINTS = ['The air here is stale and going nowhere. This is not the road down.',
    'Dust lies thick and undisturbed -- no one descends this way. Turn back.',
    'A scratch on the wall, then nothing: "dead end ahead".',
    'Cold and still, with no draft at all. The way down is not here.'];

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function fileize(s) { return s.replace(/ /g, '-'); }
  function trueHintText(next, rng) { return rng.pick(TRUE_HINTS).replace('%', next) + '\n'; }
  function deadHintText(rng) { return rng.pick(DEAD_HINTS) + '\n'; }

  function generate(seed, opts) {
    opts = opts || {};
    var rng = NS.rng.create(seed);
    var depth = opts.depth || 7;
    var dmgScale = opts.dmgScale || 1;            // R20 difficulty hooks:
    var encScale = opts.encScale || 1;            //   monster-encounter odds
    var lootScale = opts.lootScale || 1;          //   item abundance (scarcity)
    var entries = [];
    function add(path, type, content, exec, target, owner, mode) { entries.push({ path: path, type: type, content: content, exec: !!exec, target: target, owner: owner, mode: mode }); }
    function dir(p) { add(p, 'dir'); }
    function file(p, c) { add(p, 'file', c, false); }
    function exe(p, c) { add(p, 'file', c, true); }
    function exeOwned(p, c, owner, mode) { add(p, 'file', c, true, null, owner, mode); }   // R24: locked script

    // R24/R27: credential store + one guaranteed "warden gate" per dungeon
    // (a locked strongbox a defeated warden surrenders the key to).
    var usersMap = {}, gateInfo = null, gatePlaced = false;
    var GUARDS = ['warden', 'keeper', 'gaoler', 'sentinel', 'castellan', 'turnkey', 'jailer'];
    var WORDS = ['ironhasp', 'blackgate', 'dustkey', 'grimlock', 'coldvault', 'runeward', 'ashbolt', 'nightlatch'];
    function makeUser() {
      var u = rng.pick(GUARDS) + rng.range(10, 99), pw = rng.pick(WORDS) + rng.range(100, 999);
      usersMap[u] = pw;
      return { user: u, pw: pw };
    }
    function lockGate(roomPath, floor, total) {
      var g = makeUser(), rew = rng.pick(GEMS);
      exe(roomPath + '/warden', wardenScript(g.user, floor, total, dmgScale));
      exeOwned(roomPath + '/strongbox', strongboxScript(rew, g.user), g.user, 0x1C0);   // 0700: only the guard may run it
      if (!gatePlaced) { gateInfo = { room: roomPath, user: g.user, pw: g.pw, reward: rew }; gatePlaced = true; }
    }

    // per-game potion identities: colour -> effect (the Rogue shuffle)
    var colors = rng.shuffle(POTION_COLORS);
    var potionMap = {};
    for (var pi = 0; pi < POTION_FX.length; pi++) potionMap[colors[pi]] = POTION_FX[pi];
    var potionColors = colors.slice(0, POTION_FX.length);

    var branch = (opts.branch != null) ? opts.branch : 0;   // R25: 0 = linear; higher = wider floors
    var floors = depth;                                      // R22: depth now counts FLOORS

    // Unique room-name source. Every room on every floor draws from one
    // shuffled pool; when it runs dry we suffix so names never collide.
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

    // ── R22: Adventure -> Floor -> Room ──────────────────────────────────
    // Each FLOOR is a SET of sibling rooms hanging off a landing. Exactly one
    // room is the STAIRS DOWN (it becomes the next floor's landing); the rest
    // are dead ends (side chambers, vaults). The true path is the chain of
    // stairwells; the deepest floor holds the amulet. Floor width scales with
    // `branch` and depth (R25), so the maze widens with difficulty and depth.
    dir('/entrance');
    file('/entrance/scroll.txt', entranceScroll(rng));
    exe('/entrance/stairs', stairsScript());

    var landing = '/entrance', amuletPath = '/entrance', trueRooms = [];
    for (var f = 1; f <= floors; f++) {
      var lastFloor = (f === floors);
      var width = floorWidth(f, floors);
      if (f > 1) file(landing + '/scroll.txt', floorScroll(f, floors, rng, width));   // floor 1 keeps the entrance scroll
      var roomNames = [];
      for (var w = 0; w < width; w++) roomNames.push(nextName());
      var special = rng.int(width);                 // the stairs-down (or, on the last floor, the amulet room)
      maybeTrueHint(landing, f, floors, roomNames[special]);   // R26 breadcrumb toward the true room

      for (var r = 0; r < width; r++) {
        var rp = landing + '/' + roomNames[r];
        dir(rp);
        if (r === special && lastFloor) {
          file(rp + '/scroll.txt', amuletRoomScroll(f, floors, roomNames[r], rng));
          exe(rp + '/amulet', amuletScript());
          amuletPath = rp;
        } else if (r === special) {
          populate(rp, f, floors);                  // the stairwell; its scroll is the NEXT floor's landing scroll
        } else {
          file(rp + '/scroll.txt', deadEndScroll(f, floors, roomNames[r], rng));
          // R24/R27: a warden gate (guaranteed once on floor 1, then occasional)
          if ((!gatePlaced && f === 1) || (f > 1 && rng.chance(0.12))) {
            lockGate(rp, f, floors);
          } else {
            populate(rp, f, floors);
            if (rng.chance(0.18)) vault(rp, f, floors);
            if (rng.chance(hintChance(f, floors))) file(rp + '/hint', deadHintText(rng));   // R26 "wrong way"
          }
        }
      }
      trueRooms.push(roomNames[special]);
      if (!lastFloor) landing = landing + '/' + roomNames[special];   // descend into the stairwell
    }

    return {
      entries: entries,
      meta: { seed: rng.seed, depth: depth, floors: floors, branch: branch, rooms: trueRooms, potions: potionColors, amuletPath: amuletPath, users: usersMap, gate: gateInfo }
    };

    // ── floor width: rooms per floor. branch 0 = a single stairwell (linear);
    // otherwise 2+, widening with difficulty and depth so deeper floors are
    // more of a maze. Capped so a floor never sprawls unreadably. ───────────
    function floorWidth(floor, total) {
      if (branch <= 0) return 1;
      var w = 2 + Math.round(branch * 3 + branch * 2 * (floor / total));
      return Math.max(2, Math.min(7, w));
    }

    // R26 hint frequency: rises with floor depth (~0.12 up top -> ~0.72 near
    // the bottom). Never every room: capped below 1, and the roll can miss.
    function hintChance(floor, total) { return Math.min(0.72, 0.12 + 0.6 * ((floor - 1) / Math.max(1, total - 1))); }
    function maybeTrueHint(roomPath, floor, total, nextName) {
      if (!nextName || floor >= total) return;      // last floor has no stairs down
      if (rng.chance(hintChance(floor, total))) file(roomPath + '/hint', trueHintText(nextName, rng));
    }

    // ── room population ──────────────────────────────────────────────────
    function populate(roomPath, i, total) {
      if (rng.chance(Math.min(0.9, (0.3 + i * 0.05) * encScale))) addMonster(roomPath, i, total, 1);
      if (rng.chance(0.32 * lootScale)) addPotion(roomPath);
      if (rng.chance(0.42 * lootScale)) addTreasure(roomPath, i);
      if (rng.chance(0.12 * lootScale)) addWeapon(roomPath);
      if (rng.chance(0.10 * lootScale)) addArmor(roomPath);
      if (rng.chance(0.14)) addSpellstone(roomPath);     // R30: learn a new spell
    }
    function addSpellstone(roomPath) {
      var SPELLS = ['grep', 'find', 'sed', 'cut', 'chmod', 'su', 'ln', 'base64', 'sha256sum', 'sort', 'wc', 'tree', 'tail', 'head'];
      exe(roomPath + '/spellstone', spellstoneScript(rng.pick(SPELLS)));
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
      var m = MONSTERS[idx], name = m[0];
      var st = {                                                            // R36 d20 stats (R40 will tune the full roster)
        ac: 11 + Math.round(idx * 0.36),                                    // ascending AC 11..20
        hp: Math.max(2, Math.round((3 + idx * 0.9) * (mult || 1))),         // HP pool
        th: Math.floor(idx / 3),                                           // to-hit bonus 0..8
        dmg: Math.max(1, Math.round(m[2] * dmgScale * (mult || 1)))         // damage magnitude
      };
      var reward = rng.chance(0.5) ? rng.pick(GEMS) : null;       // null reward => a gold drop (R34)
      var goldAmt = 3 + rng.range(0, 6 + idx);
      exe(roomPath + '/' + fileize(name), monsterScript(name, fileize(name), st, reward, goldAmt));
    }
    function addPotion(roomPath) {
      var color = rng.pick(potionColors);
      exe(roomPath + '/' + color + '-potion', potionScript(color, potionMap[color]));
    }
    function addTreasure(roomPath, i) {
      if (rng.chance(0.4)) { exe(roomPath + '/gold', goldScript(rng.range(5, 20 + i * 3))); }   // R34: numeric gold
      else { var g = rng.pick(GEMS); exe(roomPath + '/' + g, treasureScript('a glittering ' + g, g)); }
    }
    function addWeapon(roomPath) { var w = rng.pick(WEAPONS); exe(roomPath + '/' + w, pickupScript('a well-balanced ' + w, w, 'You heft it. Your strikes will bite harder.')); }
    function addArmor(roomPath) { var a = rng.pick(ARMORS); exe(roomPath + '/' + a, pickupScript('a suit of ' + a.replace('-', ' '), a, 'You buckle it on. Blows will hurt less.')); }
  }

  // ── script templates (plain bash, run by the interpreter) ──────────────
  // R22: a dungeon is FLOORS of rooms. The entrance is Floor 1's landing.
  function entranceScroll(rng) {
    return 'You stand at the mouth of an unfamiliar dungeon. No two delvings are alike.\n\n' +
      'Your spells:\n' +
      '    ls              look around the room\n' +
      '    cd <room>       enter a room   ( cd ..  goes back )\n' +
      '    cat scroll.txt  read the scroll here\n' +
      '    ./<thing>       use a thing    ( with  ls -F , things end in * )\n\n' +
      'This is FLOOR 1. Several rooms open from this landing; ONE holds the\n' +
      'stairs down to the next floor, the rest are dead ends. Search them --\n' +
      ' cd  into a room,  cd ..  to return -- and descend, floor by floor.\n\n' +
      'Far below waits the Amulet of Bash. Take it, then carry it back to these\n' +
      ' stairs*  and climb out to win. Some rooms hold a  hint  -- read it with\n' +
      ' cat hint . Beware: the deeper you go, the deadlier the dark.\n\n' +
      'This entrance is safe. Wounded? Rest here -- press Enter on an empty line\n' +
      'to recover 1 HP a second, until you are whole again.\n';
  }
  // A floor landing (Floor 2+). Identical in tone whether it is the true
  // descent or not, so the maze stays real (R25); it just frames the floor.
  function floorScroll(floor, total, rng, width) {
    return 'FLOOR ' + floor + ' of ' + total + ' -- ' + rng.pick(ATMOS) + '.\n' + rng.pick(SENSE) + '\n\n' +
      'Rooms open from this landing. One holds the stairs down to Floor ' + (floor + 1) + ';\n' +
      'the others end in cold stone. Search them ( cd  in,  cd ..  back), and\n' +
      'watch for a  hint  ( cat hint ) that may name the way down.\n';
  }
  function amuletRoomScroll(floor, total, name, rng) {
    return cap(name) + ' -- ' + rng.pick(ATMOS) + '.\n' + rng.pick(SENSE) + '\n\n' +
      'Floor ' + floor + ' of ' + total + ', the deepest dark. Your descent ends\n' +
      'here. Something powerful rests in the black -- take it.\n';
  }
  function deadEndScroll(floor, total, name, rng) {
    return cap(name) + ' -- ' + rng.pick(ATMOS) + '.\n' + rng.pick(SENSE) + '\n\n' +
      'Floor ' + floor + ' of ' + total + '. The room chokes shut here -- a wall of\n' +
      'fallen rock, no stairs down. Not the way. Back to the landing:  cd ..\n';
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
      'fi\n' +
      'rm -f "$0"\n';                            // R35: the pedestal is bare once taken
  }
  // R36 d20 combat body, shared by generated monsters and the warden gate.
  // st = {ac, hp, th, dmg}. Each round: PC rolls d20 + ATK + weapon bonus vs
  // the foe's AC; on a hit, roll weapon damage off its HP pool. Then the foe
  // rolls d20 + its to-hit vs the PC's $AC. Attrition until one HP <= 0.
  // `victory` is the bash that runs the instant the foe drops (before return).
  function d20Body(name, st, victory, gameoverMsg) {
    // ANSI colours (rendered by terminal.js SGR): green = your hits, red = the
    // foe's, cyan = the die, dim = misses, bold = the HP summary line.
    var GRN = '\\e[1;32m', RED = '\\e[1;31m', CYN = '\\e[36m', DIM = '\\e[2m', YEL = '\\e[1;33m', RST = '\\e[0m';
    return '#!/bin/bash\n' +
      '# d20 combat (R36): you and the ' + name + ' trade attack rolls vs AC.\n' +
      'HPF=".hp-$(basename $0)"\n' +                         // R45: per-creature wound file, unique even if a room holds several foes
      'MHP=' + st.hp + '\n' +
      'if [ -f "$HPF" ]; then MHP=$(cat "$HPF"); fi\n' +     // R45: resume a foe you wounded then fled
      'WATK=0; WDMG=3\n' +                                   // unarmed: +0 to hit, 1d3 damage
      'if grep --quiet -E "sword|blade|mace|axe|spear|rapier|dagger" <<< "$I"; then WATK=2; WDMG=6; fi\n' +
      'BON=$(( ATK + WATK ))\n' +
      'if [ -z "$MAXHP" ] || [ "$HP" -gt "$MAXHP" ]; then MAXHP=$HP; export MAXHP; fi\n' +
      'gameover() {\n  echo\n  echo -e "' + RED + gameoverMsg + RST + '"\n  unset I\n  unset HP\n  $SHELL\n}\n' +
      'fight() {\n' +
      '  echo -e "  ' + DIM + 'Your HP' + RST + ' ' + GRN + '$HP/$MAXHP' + RST + '     -     ' + DIM + cap(name) + ' HP' + RST + ' ' + RED + '$MHP/' + st.hp + RST + '"\n' +
      '  echo -n "Strike the ' + name + '   (Enter to swing, type  run  to flee):  "\n' +
      '  read SWING\n' +
      // R45: RUN AWAY! -- fleeing provokes one free Attack of Opportunity
      '  case "$SWING" in\n' +
      '    run|RUN|Run|r|R|flee|Flee)\n' +
      '      AOO=$(( RANDOM % 20 + 1 ))\n' +
      '      if [ "$(( AOO + ' + st.th + ' ))" -ge AC ]; then\n' +
      '        WOUND=$(( RANDOM % ' + st.dmg + ' + 1 ))\n' +
      '        let HP=HP-WOUND\n' +
      '        export HP\n' +
      '        echo -e "' + RED + 'You turn to flee -- the ' + name + ' takes a free swing and HITS for $WOUND!' + RST + '  HP now $HP."\n' +
      '        if [ "$HP" -le 0 ]; then gameover; return; fi\n' +
      '      else\n' +
      '        echo -e "' + DIM + 'You break away clean; the ' + name + "'s parting blow misses." + RST + '"\n' +
      '      fi\n' +
      '      echo -n "$MHP" > "$HPF"\n' +                     // R45: the foe keeps the damage it took
      '      echo -e "' + YEL + 'You flee the ' + name + '. It still stands, watching you go.' + RST + '"\n' +
      '      return\n' +
      '    ;;\n' +
      '  esac\n' +
      '  ROLL=$(( RANDOM % 20 + 1 ))\n' +
      '  TOTAL=$(( ROLL + BON ))\n' +
      '  if [ "$TOTAL" -ge ' + st.ac + ' ]; then\n' +
      '    HIT=$(( RANDOM % WDMG + 1 ))\n' +
      '    MHP=$(( MHP - HIT ))\n' +
      '    echo -e "You roll ' + CYN + 'd20=$ROLL' + RST + ' +$BON = $TOTAL vs AC ' + st.ac + '  ' + GRN + '->  HIT for $HIT!' + RST + '"\n' +
      '  else\n' +
      '    echo -e "You roll ' + CYN + 'd20=$ROLL' + RST + ' +$BON = $TOTAL vs AC ' + st.ac + '  ' + DIM + '->  miss.' + RST + '"\n' +
      '  fi\n' +
      '  if [ "$MHP" -le 0 ]; then\n' +
      '    echo\n' +
      victory +
      '    rm -f "$HPF"\n' +                                 // R45: clear the wound memory on death
      '    return\n' +
      '  fi\n' +
      '  MROLL=$(( RANDOM % 20 + 1 ))\n' +
      '  MTOTAL=$(( MROLL + ' + st.th + ' ))\n' +
      '  if [ "$MTOTAL" -ge AC ]; then\n' +
      '    WOUND=$(( RANDOM % ' + st.dmg + ' + 1 ))\n' +
      '    let HP=HP-WOUND\n' +
      '    export HP\n' +
      '    echo -e "The ' + name + ' rolls ' + CYN + 'd20=$MROLL' + RST + ' +' + st.th + ' = $MTOTAL vs your AC $AC  ' + RED + '->  HIT for $WOUND!' + RST + '"\n' +
      '    if [ "$HP" -le 0 ]; then gameover; return; fi\n' +
      '  else\n' +
      '    echo -e "The ' + name + ' rolls ' + CYN + 'd20=$MROLL' + RST + ' +' + st.th + ' = $MTOTAL vs your AC $AC  ' + DIM + '->  miss.' + RST + '"\n' +
      '  fi\n' +
      '  fight\n' +
      '}\n' +
      'fight\n';
  }
  function monsterScript(name, fname, st, reward, goldAmt) {
    var spoils = reward
      ? 'if grep --quiet ' + reward + ' <<< "$I"; then\n' +
        '  echo "You have already taken the ' + reward + '."\n' +
        'else\n' +
        '  echo "You loot ' + reward + ' from the ' + name + '."\n' +
        '  export I="' + reward + ',$I"\n' +
        'fi\n'
      : 'let GOLD=GOLD+' + goldAmt + '\n' +                       // R34: gold drop
        'export GOLD\n' +
        'echo "You loot ' + goldAmt + ' gold from the ' + name + '. (Total: $GOLD gp.)"\n';
    var victory = '    echo "The ' + name + ' falls!"\n' +
      "    cat << 'EOF' > spoils\n" +
      '#!/bin/bash\n' +
      spoils +
      'rm -f "$0"\n' +                          // R35: the spoils vanish once collected
      'EOF\n' +
      '    chmod +x spoils\n' +
      '    mv ' + fname + ' carcass\n' +
      '    echo "It dropped something. Try:  ./spoils"\n';
    return d20Body(name, st, victory, 'The ' + name + ' lands the killing blow. The dark claims you...');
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
      // sign-based, NO parens: unquoted "(-5)" lexes as a subshell and breaks
      body += '  let HP=HP' + (hp < 0 ? '-' + Math.abs(hp) : '+' + hp) + '\n' +
        '  export HP\n' +
        '  echo "HP is now $HP."\n';
      if (harm) {
        body += '  if [ "$HP" -le 0 ]; then\n' +
          '    echo "The poison stops your heart. The dark claims you..."\n' +
          '    unset I\n    unset HP\n    $SHELL\n' +
          '  fi\n';
      }
    }
    body += '  rm -f "$0"\n' +                  // R35: a drunk potion is consumed
      'else\n  echo "You leave the ' + color + ' potion untouched."\nfi\n';
    return body;
  }
  function treasureScript(flavor, item) {
    return '#!/bin/bash\n' +
      'if grep --quiet ' + item + ' <<< "$I"; then\n' +
      '  echo "Nothing of worth remains here."\n' +
      'else\n' +
      '  echo "You find ' + flavor + ' and pocket it."\n' +
      '  export I="' + item + ',$I"\n' +
      'fi\n' +
      'rm -f "$0"\n';                            // R35: collected loot leaves the room
  }
  // R34: a pile of gold adds to the running $GOLD total (a currency, not a chip).
  function goldScript(amount) {
    return '#!/bin/bash\n' +
      'let GOLD=GOLD+' + amount + '\n' +
      'export GOLD\n' +
      'echo "You scoop up ' + amount + ' gold. (Total: $GOLD gp.)"\n' +
      'rm -f "$0"\n';
  }
  function pickupScript(flavor, item, note) {
    return '#!/bin/bash\n' +
      'if grep --quiet ' + item + ' <<< "$I"; then\n' +
      '  echo "You already carry ' + flavor + '."\n' +
      'else\n' +
      '  echo "You find ' + flavor + '. ' + note + '"\n' +
      '  export I="' + item + ',$I"\n' +
      'fi\n' +
      'rm -f "$0"\n';                            // R35
  }
  // R30: a spellstone teaches one command (a "spell") when touched.
  function spellstoneScript(spell) {
    return '#!/bin/bash\n' +
      'echo "A rune-etched spellstone hums underfoot. As you touch it, knowledge floods in."\n' +
      'bq-learn ' + spell + '\n' +
      'echo "The spellstone crumbles to dust, its lesson spent."\n' +
      'rm -f "$0"\n';                            // R35: the spellstone is consumed once used
  }
  // R24/R27: a warden guards a locked strongbox. Beating it surrenders the
  // username + password (bq-reveal); the strongbox itself is owned by that
  // user with mode 0700, so only after  su <user>  can you  ./strongbox .
  function wardenScript(guard, floor, total, dmgScale) {
    var st = { ac: 12, hp: 10, th: 2, dmg: Math.max(2, Math.round(3 * dmgScale)) };
    var victory = '    echo "The warden falls, and with its last breath surrenders its secret."\n' +
      '    bq-reveal ' + guard + '\n' +
      '    mv warden carcass\n';
    return d20Body('warden', st, victory, 'The warden cuts you down. The dark claims you...');
  }
  function strongboxScript(reward, guard) {
    return '#!/bin/bash\n' +
      'if grep --quiet ' + reward + ' <<< "$I"; then\n' +
      '  echo "The strongbox is bare -- you already took the ' + reward + '."\n' +
      'else\n' +
      '  echo "The strongbox knows the hand of ' + guard + ' and clicks open: a ' + reward + '!"\n' +
      '  export I="' + reward + ',$I"\n' +
      'fi\n' +
      'rm -f "$0"\n';                            // R35: the emptied strongbox is gone
  }

  NS.generator = { generate: generate };
})(window.bashquest = window.bashquest || {});
