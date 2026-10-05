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

  // R40: the full A-Z Rogue line-up (all 26 letters), tuned for our d20 model
  // and ordered easy -> deadly (tier 0 = weakest). Each row is
  // [funName, AC, HP, to-hit, dmg-die-sides, XP, type]. HIGHER AC = harder to
  // hit (meet-or-beat). XP is the award on defeat (R39: 1000 XP = a level).
  // R33: every foe wears a bash/Linux-flavoured name (a creature crossed with a
  // command-line concept), and the original Rogue creature rides along as its
  // `type` (the canonical category the Bestiary, R32, will group by). Stats are
  // clean-room tuned (inspired by Rogue's relative difficulty, not copied).
  // addMonster picks a depth-weighted tier so deadlier foes lurk deeper, once
  // the player has had a chance to gear up.
  var MONSTERS = [
    ['Kernel Kestrel', 11, 3, 0, 2, 1, 'kestrel'],        ['Fork-bomb Bat', 11, 3, 0, 2, 2, 'bat'],          ['Echo Emu', 11, 4, 0, 3, 2, 'emu'],
    ['Segfault Snake', 12, 5, 0, 3, 3, 'snake'],          ['Hashbang Hobgoblin', 12, 6, 1, 4, 4, 'hobgoblin'],    ['Init Ice-Monster', 13, 6, 1, 3, 6, 'ice monster'],
    ['Octal Orc', 13, 7, 1, 4, 6, 'orc'],                 ['Zombie Process', 12, 9, 1, 4, 8, 'zombie'],       ['Regex Rattlesnake', 13, 7, 2, 4, 10, 'rattlesnake'],
    ['Loopback Leprechaun', 14, 6, 2, 3, 12, 'leprechaun'],    ['Cronjob Centaur', 14, 9, 2, 5, 17, 'centaur'],     ['Quota Quagga', 14, 10, 2, 5, 20, 'quagga'],
    ['Awk Aquator', 15, 10, 2, 4, 24, 'aquator'],         ['Null-pointer Nymph', 15, 8, 3, 4, 37, 'nymph'],       ['Token Treant', 15, 12, 3, 5, 45, 'treant'],
    ['Yaml Yeti', 15, 11, 3, 6, 50, 'yeti'],
    ['Wildcard Wraith', 16, 11, 3, 5, 55, 'wraith'],      ['Daemon Flytrap', 16, 12, 3, 5, 80, 'venus flytrap'], ['Xargs Xeroc', 16, 12, 4, 6, 100, 'xeroc'],
    ['Permission Phantom', 17, 13, 4, 6, 120, 'phantom'], ['Tarball Troll', 17, 15, 4, 7, 120, 'troll'],     ['Unicode Unicorn', 18, 14, 5, 7, 190, 'black unicorn'],
    ['Mutex Medusa', 18, 14, 5, 7, 200, 'medusa'],        ['Vim Vampire', 18, 16, 5, 8, 350, 'vampire'],   ['Grep Griffin', 19, 18, 6, 9, 2000, 'griffin'],
    ['Journald Jabberwock', 19, 20, 6, 10, 3000, 'jabberwock'],['Sudo Dragon', 20, 24, 7, 12, 5000, 'dragon']
  ];
  // R108: a clean-room Pathfinder-style ability-score STAT BLOCK for every foe,
  // DERIVED from its combat stats + creature type (pure function -> determinism-
  // safe: no rng, no roster reindex). These are DESCRIPTIVE (shown in the
  // Bestiary, and the basis for any R107 monster save) - the roster's ac/th/dmg
  // stay the authoritative combat numbers, so abilities are NOT re-applied to
  // combat (that would double-count). Physical scores scale with the foe's might;
  // mental scores come from a per-archetype profile (a bat is dim, a dragon
  // brilliant). Monsters may exceed the heroic 10-18 PC band (a dragon is mighty).
  var MENTAL_RULES = [
    [/dragon/, [16, 16, 16]],
    [/vampire|medusa|nymph|unicorn|leprechaun|phantom|wraith|jabberwock|griffin/, [13, 13, 14]],
    [/hobgoblin|orc|centaur|troll|yeti|xeroc/, [9, 10, 8]],
    [/treant|flytrap|aquator/, [6, 12, 6]],
    [/zombie|ice monster/, [3, 8, 4]],
    [/bat|snake|rattlesnake|kestrel|emu|quagga/, [2, 12, 5]]
  ];
  function monsterAbilities(st) {
    var type = (st && (st.type || st.t)) || '';
    var ms = [7, 11, 8];                                   // default: a wary, ordinary mind
    for (var i = 0; i < MENTAL_RULES.length; i++) if (MENTAL_RULES[i][0].test(type)) { ms = MENTAL_RULES[i][1]; break; }
    var STR = Math.max(3, 8 + (st.dmg || 2) + (st.th || 0) * 2);
    var DEX = Math.max(3, 8 + Math.floor(((st.ac || 10) - 10) / 2));
    var CON = Math.max(3, 9 + (st.hp || 3));
    return { STR: STR, DEX: DEX, CON: CON, INT: ms[0], WIS: ms[1], CHA: ms[2] };
  }
  // map a canonical creature TYPE (the MONSTERS 7th field) back to its roster row,
  // so the Bestiary can show a stat block for a foe given only its type.
  var MON_BY_TYPE = {}; MONSTERS.forEach(function (m) { MON_BY_TYPE[m[6]] = m; });
  function monsterAbilitiesByType(type) {
    var m = MON_BY_TYPE[type];
    if (m) return monsterAbilities({ ac: m[1], hp: m[2], th: m[3], dmg: m[4], type: type });
    return monsterAbilities({ ac: 13, hp: 8, th: 2, dmg: 4, type: type || '' });   // hand-authored / unknown foe: a middling block
  }
  // R145: foe TYPES that fight at RANGE (spitters / gazers / cursers / water-jets) -
  // they govern by DEX and open with a volley; everything else is melee (STR).
  var RANGED_TYPES = { snake: 1, rattlesnake: 1, nymph: 1, medusa: 1, phantom: 1, wraith: 1, aquator: 1 };
  // R145: the COMBAT layer derived from a foe's ability block (only used in Monster
  // Abilities mode). The governing ability (STR melee / DEX ranged) folds a BOUNDED
  // modifier (0..3) into the foe's damage - bounded so a flavor-inflated score (a
  // dragon's STR 34) can't blow up the tuned balance - and a ranged foe opens with a
  // volley. Pure (no rng), so passing it never shifts the maze.
  function monsterCombat(st, type) {
    var ab = monsterAbilities({ ac: st.ac, hp: st.hp, th: st.th, dmg: st.dmg, type: type });
    var ranged = !!RANGED_TYPES[type];
    var gov = ranged ? 'DEX' : 'STR';
    var dmgMod = Math.max(0, Math.min(3, NS.util.abilityMod(ab[gov])));
    return { ranged: ranged, gov: gov, dmgMod: dmgMod };
  }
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
  // R37 weapons: name, damage dice (d s), damage bonus (base +1 plus magical),
  // to-hit bonus (magical), shop price. Found weapons are non-magical (b=1,h=0);
  // the shop (R41) will sell magical variants. Drives the d20 damage roll.
  // R133: `r:1` marks a RANGED weapon (its to-hit + damage use DEX, not STR -
  // builtins.recomputeAttack reads the flag by name on equip; not in the emitted
  // script, so generation stays byte-identical).
  var WEAPONS = [
    { n: 'dagger', d: 1, s: 6, b: 1, h: 0, gp: 3 },
    { n: 'shuriken', d: 1, s: 2, b: 1, h: 0, gp: 5, r: 1 },
    { n: 'spear', d: 2, s: 3, b: 1, h: 0, gp: 5 },
    { n: 'mace', d: 2, s: 4, b: 1, h: 0, gp: 8 },
    { n: 'short-bow', d: 1, s: 6, b: 1, h: 0, gp: 15, r: 1 },
    { n: 'long-sword', d: 3, s: 4, b: 1, h: 0, gp: 15 },
    { n: 'two-handed-sword', d: 4, s: 4, b: 1, h: 0, gp: 75 }
  ];
  // R38 armor + shields: name, AC bonus (cumulative over base 10), shop price.
  var ARMORS = [
    { n: 'leather', ac: 2, gp: 5 }, { n: 'ring-mail', ac: 3, gp: 30 }, { n: 'scale-mail', ac: 4, gp: 75 },
    { n: 'chain-mail', ac: 5, gp: 150 }, { n: 'half-plate', ac: 6, gp: 300 }, { n: 'plate', ac: 8, gp: 700 }
  ];
  var SHIELDS = [{ n: 'shield', ac: 1, gp: 10 }, { n: 'large-shield', ac: 2, gp: 40 }];
  // R44: end-game gear that exists ONLY in Totality Mode - stronger than anything
  // in the base tables, so the post-win world has something worth plundering.
  var TM_WEAPON = { n: 'runesteel-greatsword', d: 5, s: 6, b: 3, h: 2, gp: 1200 };
  var TM_ARMOR = { n: 'mithril-plate', ac: 10, gp: 2000 };
  var TM_SHIELD = { n: 'aegis', ac: 3, gp: 500 };
  // R44: the rotating stock for the upper-world (Totality Mode) shop - magical
  // variants and apex pieces, every one stronger and dearer than the base
  // tables, so the post-win shop is worth its gold. The single apex of each
  // (TM_WEAPON/ARMOR/SHIELD, also the free armory find) caps its table.
  var TM_WEAPONS = [
    { n: 'flame-tongue', d: 3, s: 6, b: 2, h: 1, gp: 300 },
    { n: 'frost-brand', d: 4, s: 6, b: 2, h: 1, gp: 600 },
    { n: 'vorpal-blade', d: 4, s: 8, b: 3, h: 2, gp: 1000 },
    TM_WEAPON
  ];
  var TM_ARMORS = [
    { n: 'elven-chain', ac: 7, gp: 400 },
    { n: 'dragon-scale', ac: 9, gp: 900 },
    TM_ARMOR
  ];
  var TM_SHIELDS = [
    { n: 'bulwark', ac: 4, gp: 900 },
    TM_SHIELD
  ];
  // R110: magic items for the eleven worn body slots (ref d20pfsrd.com magic
  // items; clean-room - reproduce the mechanical IDEA, never the text). Each is
  // {n, slot, gp} + any of {ac, str, dex, con, int, wis, cha, save, atk, dmg}.
  // `ac` and `save` are RESUMMED (recomputeAC / R107 saves); ability + atk + dmg
  // are applied as deltas on equip. At least four per slot, spread across the
  // archetypes (martial STR/AC, finesse DEX, arcane INT, divine WIS, social CHA,
  // defensive save) so every character type finds useful ones.
  var MAGIC_ITEMS = [
    // belt - the physical-ability boosters
    { n: 'belt-of-giant-strength', slot: 'belt', str: 2, gp: 400 },
    { n: 'belt-of-incredible-dexterity', slot: 'belt', dex: 2, gp: 400 },
    { n: 'belt-of-mighty-constitution', slot: 'belt', con: 2, gp: 400 },
    { n: 'belt-of-physical-perfection', slot: 'belt', str: 1, dex: 1, con: 1, gp: 1200 },
    // body - robes worn over (or instead of) armor
    { n: 'robe-of-the-archmagi', slot: 'body', ac: 2, save: 1, gp: 1500 },
    { n: 'monks-robe', slot: 'body', ac: 1, gp: 500 },
    { n: 'robe-of-stars', slot: 'body', save: 2, gp: 800 },
    { n: 'vestments-of-faith', slot: 'body', wis: 1, save: 1, gp: 900 },
    // chest - vests and shirts
    { n: 'shirt-of-resistance', slot: 'chest', save: 1, gp: 400 },
    { n: 'mantle-of-faith', slot: 'chest', ac: 1, gp: 500 },
    { n: 'jerkin-of-vigor', slot: 'chest', con: 1, gp: 600 },
    { n: 'breastplate-charm', slot: 'chest', ac: 1, save: 1, gp: 900 },
    // eyes - lenses and goggles
    { n: 'eyes-of-the-eagle', slot: 'eyes', save: 1, gp: 300 },
    { n: 'goggles-of-night', slot: 'eyes', int: 1, gp: 400 },
    { n: 'lenses-of-detection', slot: 'eyes', wis: 1, gp: 500 },
    { n: 'third-eye-gem', slot: 'eyes', int: 1, save: 1, gp: 900 },
    // feet - boots
    { n: 'boots-of-speed', slot: 'feet', ac: 1, gp: 600 },
    { n: 'boots-of-elvenkind', slot: 'feet', dex: 1, gp: 400 },
    { n: 'boots-of-striding', slot: 'feet', con: 1, gp: 500 },
    { n: 'winged-boots', slot: 'feet', dex: 1, ac: 1, gp: 1000 },
    // hands - gloves and gauntlets
    { n: 'gauntlets-of-ogre-power', slot: 'hands', str: 2, gp: 400 },
    { n: 'gloves-of-dexterity', slot: 'hands', dex: 2, gp: 400 },
    { n: 'gloves-of-arrow-snaring', slot: 'hands', ac: 1, gp: 500 },
    { n: 'grasping-gauntlets', slot: 'hands', str: 1, atk: 1, gp: 800 },
    // head - helms and crowns
    { n: 'helm-of-brilliance', slot: 'head', int: 1, gp: 600 },
    { n: 'crown-of-command', slot: 'head', cha: 2, gp: 700 },
    { n: 'helm-of-comprehension', slot: 'head', wis: 1, gp: 500 },
    { n: 'helm-of-teleportation', slot: 'head', int: 1, save: 1, gp: 900 },
    // headband - the mental-ability boosters
    { n: 'headband-of-intellect', slot: 'headband', int: 2, gp: 400 },
    { n: 'headband-of-inspired-wisdom', slot: 'headband', wis: 2, gp: 400 },
    { n: 'headband-of-alluring-charisma', slot: 'headband', cha: 2, gp: 400 },
    { n: 'headband-of-mental-prowess', slot: 'headband', int: 1, wis: 1, cha: 1, gp: 1200 },
    // neck - amulets, periapts, necklaces
    { n: 'amulet-of-natural-armor', slot: 'neck', ac: 2, gp: 800 },
    { n: 'amulet-of-health', slot: 'neck', con: 2, gp: 400 },
    { n: 'periapt-of-wisdom', slot: 'neck', wis: 2, gp: 400 },
    { n: 'necklace-of-warding', slot: 'neck', save: 2, gp: 700 },
    // ring - worn in either ring slot (ring1/ring2)
    { n: 'ring-of-protection', slot: 'ring', ac: 1, gp: 400 },
    { n: 'ring-of-force-shield', slot: 'ring', ac: 2, gp: 800 },
    { n: 'ring-of-evasion', slot: 'ring', save: 2, gp: 1000 },
    { n: 'ring-of-mighty-fists', slot: 'ring', atk: 1, dmg: 1, gp: 600 },
    // shoulders - cloaks and mantles
    { n: 'cloak-of-resistance', slot: 'shoulders', save: 2, gp: 500 },
    { n: 'cloak-of-protection', slot: 'shoulders', ac: 1, gp: 600 },
    { n: 'cloak-of-the-bat', slot: 'shoulders', dex: 1, gp: 700 },
    { n: 'mantle-of-spell-resistance', slot: 'shoulders', save: 1, ac: 1, gp: 1000 }
  ];
  var MAGIC_BY_NAME = {}; MAGIC_ITEMS.forEach(function (it) { MAGIC_BY_NAME[it.n] = it; });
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

  // ── R81: theme packs ─────────────────────────────────────────────────────
  // A theme swaps the generator's VOCABULARY only - the maze, mechanics, and the
  // monster STATS/canonical type are untouched, so a seed reproduces the same
  // dungeon in any theme. Theme 0 (catacombs) reuses the existing pools verbatim,
  // so old codes + direct generate() calls are byte-identical. v1 themes the
  // high-frequency surfaces (room names, atmosphere, sensory prose, hostname,
  // banner/entrance flavour) + monster name PREFIXES (the creature noun comes
  // from the canonical `type`, so the Bestiary still groups correctly). The full
  // per-theme voice (floor/gate/trial/puzzle prose) is v2. `monPrefix` is indexed
  // by tier mod length, so a short list still covers all 28 tiers.
  var THEMES = [
    { key: 'catacombs', name: 'Catacombs', host: 'catacombs', rooms: ROOM_NAMES, atmos: ATMOS, sense: SENSE, monPrefix: null,
      blurb: 'a lightless warren of crypts and old bone' },
    { key: 'greenwood', name: 'Greenwood', host: 'greenwood',
      rooms: ['glade', 'thicket', 'hollow', 'dell', 'copse', 'bower', 'grove', 'briar', 'fen', 'glen', 'covert', 'spinney', 'holt', 'dingle', 'weald', 'clearing', 'brake', 'fernway', 'root-cellar', 'mossbank'],
      atmos: ['dappled with green light', 'thick with pollen', 'woven through with roots', 'humming with bees', 'carpeted in soft moss', 'tangled with bramble', 'fragrant with loam', 'overgrown and wild', 'veiled in spore-mist', 'warm with summer rot'],
      sense: ['A bird calls, then falls silent.', 'Something rustles in the undergrowth.', 'The air is sweet with sap.', 'Leaves whisper overhead.', 'A twig snaps somewhere close.', 'Sunlight needles through the canopy.', 'Far off, a stag bellows.'],
      mon: ['Forest Sprite', 'Thorn-Moth', 'Briar-Hen', 'Grass-Adder', 'Bramble-Hob', 'Frostfern Lurker', 'Gnarl-Orc', 'Rotwood Husk', 'Vine-Adder', 'Hollow Pixie', 'Antler-Centaur', 'Bracken-Stag', 'Bog-Lurker', 'Wood Dryad', 'Elder Treant', 'Hoarfrost Elk', 'Greenmantle Wraith', 'Maw-Blossom', 'Mimic-Stump', 'Moss-Phantom', 'Moss-Giant', 'White Hart', 'Gorgon-Vine', 'Sap-Drinker', 'Storm-Griffon', 'Tanglehorn Wyrm', 'Heartwood Dragon'],
      endings: {
        amulet: { title: 'Out of the Greenwood', grats: 'CONGRATULATIONS!', text: 'You bore the Amulet of Bash up through root and thorn and back into the sun. The wild wood keeps its other secrets - but not this one.' },
        boss: { title: 'The Wild Hunt Broken', grats: 'VICTORY!', text: 'You met the beast in its own thicket and laid it low. The greenwood quiets; even the brambles draw back to let you pass.' },
        secret: { title: "The Grove's Blessing", grats: 'COMMUNION.', text: 'You found the hidden grove and laid down your blade. The wood took your measure and named you friend - an ending few delvers ever earn.' }
      },
      blurb: 'a sunken wood where the ruins have gone to root and thorn' },
    { key: 'fey', name: 'Fey Wilds', host: 'glamoure',
      rooms: ['ringfort', 'glamour', 'mirrorpool', 'mound', 'wisp-walk', 'moonglade', 'thornring', 'hush', 'dreamfen', 'gossamer', 'starwell', 'foxglove', 'silvermere', 'twilight', 'nevergreen', 'lullaby', 'will-o-way', 'dewfall', 'faewarren', 'mothlight'],
      atmos: ['lit by no moon yet glowing', 'sweet and wrong-smelling', 'humming a tune you half-know', 'hung with cobweb-silver', 'too quiet by half', 'shimmering at the edges', 'cool and dream-thick', 'scattered with toadstool rings', 'bright with cold faerie-fire', 'folded oddly in on itself'],
      sense: ['A bell rings with no bell to ring it.', 'Something laughs, small and silver.', 'The air tastes of honey and iron.', 'Lights drift past at the corner of your eye.', 'A voice almost says your name.', 'Petals fall upward.', 'Time feels loose here.'],
      mon: ['Pixie', 'Glow-Moth', 'Will-o-Wisp', 'Glass-Adder', 'Bogle', 'Frost-Sprite', 'Redcap', 'Hollow-One', 'Mirror-Snake', 'Leprechaun King', 'Pooka', 'Kelpie', 'Mire-Drinker', 'Moon-Nymph', 'Oak Dryad', 'Snow-Fae', 'Gossamer Wraith', 'Lure-Blossom', 'Changeling', 'Hush-Phantom', 'Troll Knight', 'Unseelie Hart', 'Gorgon-Maiden', 'Glamour-Lich', 'Star-Griffon', 'Tithe-Wyrm', 'the Erlking'],
      endings: {
        amulet: { title: 'Back Through the Ring', grats: 'CONGRATULATIONS!', text: 'You carried the Amulet of Bash out of the glamour before the fae could keep you. Mortals who leave the wilds with their prize - and their names - are rarer than you know.' },
        boss: { title: 'The Bargain Won', grats: 'VICTORY!', text: 'You faced the lord of the revel on its own dancing-ground and did not blink. The court bows; the way out opens like a door that was always there.' },
        secret: { title: 'The True Name', grats: 'ENLIGHTENMENT.', text: 'You found what the fae hide best and spoke no wish at all. To want nothing in the wilds is the one move they cannot counter. A secret ending.' }
      },
      blurb: 'a glamoured otherworld where nothing is quite what it seems' },
    { key: 'gothic', name: 'Ravenmoor', host: 'ravenmoor',
      rooms: ['chancel', 'crypt', 'belfry', 'sacristy', 'mausoleum', 'cloister', 'nave', 'charnel', 'reliquary', 'vault', 'gallery', 'oratory', 'undercroft', 'rookery', 'sepulchre', 'transept', 'lychgate', 'ossuary', 'cellar', 'garret'],
      atmos: ['draped in moth-eaten velvet', 'cold and candle-lit', 'reeking of grave-lilies', 'hung with cobwebbed portraits', 'silent but for dripping wax', 'thick with funeral incense', 'lined with cracked marble', 'shuttered against the moon', 'furred with grey dust', 'echoing with old hymns'],
      sense: ['A clock ticks somewhere unseen.', 'A raven croaks beyond the glass.', 'The air is cold as a coffin.', 'A portrait\'s eyes seem to follow.', 'Wax drips and hisses.', 'A floorboard groans overhead.', 'Wind moans in the chimney.'],
      mon: ['Crypt-Bat', 'Grave-Moth', 'Carrion-Crow', 'Coffin-Adder', 'Grave-Hob', 'Hoarfrost Wight', 'Ghoul', 'Risen Corpse', 'Tomb-Cobra', 'Imp-Sexton', 'Hooded Rider', 'Nightmare', 'Blood-Leech', 'Pale Bride', 'Gallows Treant', 'Snow-Revenant', 'Mourning Wraith', 'Strangle-Lily', 'Lurking Mimic', 'Cloister Phantom', 'Crypt-Troll', 'Pale Hart', 'Stone-Gaze Medusa', 'the Count', 'Belfry Griffon', 'Jabbering Horror', 'the Crimson Lord'],
      endings: {
        amulet: { title: 'Dawn Over Ravenmoor', grats: 'CONGRATULATIONS!', text: 'You climbed out of the crypts with the Amulet of Bash as the first grey light touched the moor. Whatever watched from the portraits, it watches an empty stair now.' },
        boss: { title: 'The Master Laid to Rest', grats: 'VICTORY!', text: 'You cornered the thing in its own black chapel and ended its long hunger. Ravenmoor exhales; the clocks, for once, agree on the hour.' },
        secret: { title: 'The Unlit Candle', grats: 'ABSOLUTION.', text: 'You found the shrine behind the shrine and made no prayer for yourself. Some are saved by the sword; you, by mercy withheld and given. Rarely seen.' }
      },
      blurb: 'a moonlit estate of crypts, belfries, and patient hungers' },
    { key: 'hellscape', name: 'Perdition', host: 'perdition',
      rooms: ['forge', 'pit', 'brimstone', 'ashfall', 'cinderhall', 'slagway', 'embergate', 'furnace', 'crucible', 'magma-vent', 'scoria', 'firebreak', 'cauldron', 'sulphur-fen', 'charpit', 'gehenna', 'flue', 'clinker', 'pyre', 'smeltway'],
      atmos: ['glowing with banked coals', 'choked with sulphur-smoke', 'roaring with distant flame', 'paved in cracked obsidian', 'shimmering with heat-haze', 'raining soft grey ash', 'hot enough to blister', 'lit blood-red from below', 'reeking of brimstone', 'streaked with cooling slag'],
      sense: ['Something vast shifts in the magma.', 'Cinders sting your eyes.', 'The air sears your lungs.', 'A chain rattles in the smoke.', 'Rock cracks with the heat.', 'A whip-crack echoes far below.', 'The floor is hot underfoot.'],
      mon: ['Cinder-Imp', 'Ash-Moth', 'Soot-Vulture', 'Slag-Adder', 'Brimstone-Hob', 'Frost-Damned', 'Hell-Orc', 'Burnt Husk', 'Magma-Serpent', 'Pyre-Imp', 'Ash-Centaur', 'Cinder-Steed', 'Lava-Leech', 'Ember-Nymph', 'Charwood Treant', 'Frost-in-Hell', 'Smoke-Wraith', 'Maw-of-Coals', 'Slag-Mimic', 'Cinder-Phantom', 'Forge-Troll', 'Nightmare Steed', 'Cinder-Gorgon', 'Soul-Drinker', 'Brimstone Griffon', 'Gibbering Pyre', 'the Balefire Dragon'],
      endings: {
        amulet: { title: 'Out of the Fire', grats: 'CONGRATULATIONS!', text: 'You hauled the Amulet of Bash up out of the pit while the brimstone roared at your heels. The forge keeps everything it takes - but it did not keep you.' },
        boss: { title: 'The Forge Goes Cold', grats: 'VICTORY!', text: 'You stood in the heat and broke the thing that ruled it. For the first time in an age, Perdition is quiet, and the embers begin, at last, to cool.' },
        secret: { title: 'The Quenched Flame', grats: 'TEMPERANCE.', text: 'You found the still place at the heart of the fire and let your weapon cool. To walk out of Hell having taken nothing of its rage - that is the rarest ending of all.' }
      },
      blurb: 'a forge-pit of brimstone, slag, and things that will not cool' },
    { key: 'stacks', name: 'The Stacks', host: 'archive',
      rooms: ['stacks', 'scriptorium', 'reading-room', 'carrel', 'annex', 'repository', 'atrium', 'mezzanine', 'sub-basement', 'rare-books', 'folio-room', 'map-room', 'periodicals', 'catalogue', 'index-hall', 'rotunda', 'vault', 'cloister', 'ledger-hall', 'microfiche'],
      atmos: ['silent but for turning pages', 'walled floor-to-ceiling in books', 'thick with the smell of old paper', 'lit by green-shaded lamps', 'labyrinthine with shelving', 'hazed with drifting dust', 'crowded with card-catalogues', 'hushed as a held breath', 'stacked with crumbling folios', 'cross-indexed past all reason'],
      sense: ['A page turns somewhere unseen.', 'A book thuds to the floor.', 'The air is dry and papery.', 'A catalogue drawer rattles shut.', 'Something reshelves itself.', 'A distant whisper of indexing.', 'The silence presses on your ears.'],
      mon: ['Bookworm', 'Paper-Moth', 'Ink-Crow', 'Margin-Adder', 'Errata-Imp', 'Frost-Folio', 'Foliant-Brute', 'Mildew-Husk', 'Index-Serpent', 'Footnote-Sprite', 'Catalogue-Centaur', 'Ledger-Mare', 'Silverfish Swarm', 'Marginalia-Nymph', 'Tome-Treant', 'Glacier-Codex', 'Redaction-Wraith', 'Devouring Atlas', 'Mimic-Folio', 'Whisper-Phantom', 'Folio-Golem', 'Pale Scribe', 'Gorgon-Glossary', 'Palimpsest-Lich', 'Quill-Griffin', 'Gibbering Index', 'the Librarian Prime'],
      endings: {
        amulet: { title: 'Checked Out', grats: 'CONGRATULATIONS!', text: 'You carried the Amulet of Bash past the last turnstile and out of the Stacks. The catalogue will record that one entry, at least, was never returned.' },
        boss: { title: 'The Stacks Reshelved', grats: 'VICTORY!', text: 'You faced the thing that ruled the archive and closed it like a book. The shelves settle; somewhere, an index quietly corrects itself.' },
        secret: { title: 'The Last Footnote', grats: 'MARGINALIA.', text: "You found the citation no catalogue admits to and read it to the end. To finish the footnote rather than the fight - a scholar's ending, and a rare one." }
      },
      blurb: 'an endless library where the shelves have long outgrown their building' },
    { key: 'starship', name: 'Derelict', host: 'aurora',
      rooms: ['airlock', 'bridge', 'engine-room', 'cargo-bay', 'med-bay', 'crew-quarters', 'reactor', 'hydroponics', 'corridor', 'maintenance', 'observation', 'cryo-bay', 'hangar', 'comms', 'galley', 'data-core', 'escape-pods', 'life-support', 'junction', 'spine'],
      atmos: ['lit by failing emergency strips', 'cold with vented atmosphere', 'humming with dying machinery', 'strewn with floating debris', 'flickering between dark and red', 'sealed behind frost-rimed glass', 'echoing with hull-creak', 'choked with coolant vapour', 'dark but for console-glow', 'scarred by an old fire'],
      sense: ['A hull plate groans under pressure.', 'An alarm chirps once and dies.', 'The air recycler wheezes.', 'Something drifts past in the dark.', 'A console flickers to life, then off.', 'A distant bulkhead seals itself.', 'Static crackles on a dead channel.'],
      mon: ['Maint-Drone', 'Spark-Moth', 'Scrap-Gull', 'Cable-Adder', 'Salvage-Hob', 'Coolant-Wight', 'Breach-Brute', 'Husk-Crewman', 'Servo-Serpent', 'Repair-Sprite', 'Loader-Mech', 'Rover-Unit', 'Bilge-Leech', 'Holo-Nymph', 'Hull-Treant', 'Cryo-Revenant', 'Vacuum-Wraith', 'Devourer-Pod', 'Mimic-Crate', 'Static-Phantom', 'Breach-Golem', 'Pale Astronaut', 'Gorgon-Sensor', 'Core-Lich', 'Patrol-Drone', 'Gibbering AI', 'the Rogue Reactor-Mind'],
      endings: {
        amulet: { title: 'Abandon Ship', grats: 'CONGRATULATIONS!', text: 'You reached the escape pods with the Amulet of Bash and blew the bolts. The derelict tumbles on into the dark behind you, its secret yours.' },
        boss: { title: 'The Core Stabilized', grats: 'VICTORY!', text: "You stood in the reactor's glare and put down the thing that ran the ship. The alarms fall silent; for the first time in years, the Aurora is merely dead, not haunted." },
        secret: { title: 'The Last Transmission', grats: 'SIGNAL.', text: 'You found the sealed data-core and sent the truth home rather than fighting your way out. Some are saved by the pod; you, by the message. Rarely done.' }
      },
      blurb: 'a derelict starship adrift, its crew long gone and its systems failing' },
    { key: 'cloud', name: 'The Cloud', host: 'rack-01',
      rooms: ['cold-aisle', 'hot-aisle', 'rack-row', 'server-hall', 'patch-panel', 'ups-room', 'crac-unit', 'cage', 'meet-me-room', 'fiber-vault', 'battery-room', 'generator-bay', 'noc', 'spine-row', 'leaf-row', 'staging', 'decom-pile', 'loading-dock', 'tape-vault', 'mantrap'],
      atmos: ['roaring with cooling fans', 'blinking with a thousand status LEDs', 'cold as a meat locker', 'cabled past comprehension', 'humming at mains frequency', 'lit by blue rack-glow', 'tangled with fiber runs', 'sealed behind a mantrap door', 'warm where a fan has failed', 'striped with hot and cold aisles'],
      sense: ['A fan bearing whines and fails.', 'A drive chatters somewhere.', 'The air-con cycles with a thunk.', 'An alert LED turns from green to red.', 'A patch cable swings, unplugged.', 'A UPS beeps a low-battery warning.', 'The white noise of fans presses in.'],
      mon: ['Script-Kiddie', 'Packet-Moth', 'Bot-Crawler', 'Null-Route Adder', 'Daemon-Hob', 'Frostbit-Node', 'Brute-Forcer', 'Zombie-Host', 'Worm', 'Cron-Sprite', 'Load-Balancer', 'Mare-Process', 'Leech-Bot', 'Cache-Nymph', 'Rack-Treant', 'Cold-Storage Wight', 'Packet-Wraith', 'Fork-Bomber', 'Honeypot-Mimic', 'Phantom-Process', 'Server-Golem', 'Pale Sysadmin', 'Gorgon-Firewall', 'Root-Lich', 'Edge-Griffin', 'Gibbering Cluster', 'the Kernel Panic'],
      endings: {
        amulet: { title: 'Graceful Shutdown', grats: 'CONGRATULATIONS!', text: 'You carried the Amulet of Bash out of the data hall and badged through the last door. The racks blink on behind you, none the wiser.' },
        boss: { title: 'Panic Resolved', grats: 'VICTORY!', text: 'You traced the fault to its source and killed it at the root. The cluster comes green again, one rack at a time, and the floor goes quiet but for the fans.' },
        secret: { title: 'Read-Only Friday', grats: 'UPTIME.', text: "You found the one console nobody dares touch and changed nothing at all. To leave the system exactly as you found it is the sysadmin's highest art. Rarely achieved." }
      },
      blurb: 'a humming data-center of endless racks, where something has gone very wrong' },
    { key: 'frostfell', name: 'Frostfell', host: 'frostfell',
      rooms: ['ice-cave', 'glacier', 'crevasse', 'snowdrift', 'frost-hall', 'rime-grotto', 'frozen-fall', 'snowmelt', 'icefall', 'berg', 'floe', 'snow-tunnel', 'frost-vault', 'glacier-heart', 'cold-spring', 'snowfield', 'ice-bridge', 'frozen-lake', 'hoarfrost-hall', 'blizzard-gap'],
      atmos: ['glittering with hoarfrost', 'cold enough to crack stone', 'blue with glacier-light', 'silent under deep snow', 'hung with sword-long icicles', 'swept by a killing wind', 'sheathed in black ice', 'dim through driven snow', 'still as a frozen breath', 'rimed white on every surface'],
      sense: ['Ice groans deep in the glacier.', 'Your breath crackles and freezes.', 'Snow hisses down somewhere near.', 'A crevasse yawns in the dark.', 'The wind keens through a gap.', 'Something heavy shifts the snow.', 'The cold bites at your fingers.'],
      mon: ['Frost-Sprite', 'Snow-Moth', 'Ice-Hawk', 'Frost-Adder', 'Snow-Hob', 'Ice-Wight', 'Frost-Orc', 'Frozen-Husk', 'Rime-Serpent', 'Snow-Pixie', 'Frost-Stag', 'Snow-Mare', 'Ice-Leech', 'Frost-Nymph', 'Ice-Treant', 'Hoarfrost Yeti', 'Blizzard-Wraith', 'Frost-Maw', 'Ice-Mimic', 'Snow-Phantom', 'Glacier-Troll', 'White Stag', 'Gorgon-of-Ice', 'Frostbite-Lich', 'Frost-Griffin', 'Gibbering Blizzard', 'the Glacier Wyrm'],
      endings: {
        amulet: { title: 'Out of the Cold', grats: 'CONGRATULATIONS!', text: 'You bore the Amulet of Bash up out of the ice and felt the wind drop at last. The Frostfell keeps its dead; it did not keep you.' },
        boss: { title: 'The Long Winter Broken', grats: 'VICTORY!', text: "You met the cold's own heart and did not freeze. The glacier groans, shifts, and begins - impossibly - to thaw." },
        secret: { title: 'The Still Pool', grats: 'STILLNESS.', text: 'You found the one place the wind never reaches and were content to be still. To rest in the cold rather than flee it - the rarest warmth of all.' }
      },
      blurb: 'a glacier-bound waste of ice caverns where the cold itself hunts' },
    { key: 'necropolis', name: 'Necropolis', host: 'duat',
      rooms: ['burial-chamber', 'antechamber', 'hypostyle', 'sanctuary', 'offering-hall', 'sarcophagus-room', 'treasury', 'false-door', 'serdab', 'well-shaft', 'colonnade', 'shrine', 'embalming-room', 'canopic-vault', 'pylon-gate', 'causeway', 'mortuary', 'star-chamber', 'reliquary', 'catacomb'],
      atmos: ['painted with fading hieroglyphs', 'thick with embalming spice', 'gold-leafed and grave-cold', 'heaped with funerary goods', 'sealed against the living', 'lit by a single shaft of sun', 'carved with watching gods', 'dry as a thousand-year tomb', 'hung with linen shrouds', 'silent since the burial'],
      sense: ['Sand hisses from the ceiling.', 'A scarab skitters into a crack.', 'The air is dry and spiced.', 'A painted eye seems to follow.', 'Something shifts in its wrappings.', 'A far-off chant rises and fades.', 'Dust sifts from a cartouche.'],
      mon: ['Scarab', 'Tomb-Moth', 'Vulture', 'Asp', 'Tomb-Hob', 'Frost-Shabti', 'Tomb-Guard', 'Mummified Husk', 'Sand-Serpent', 'Ushabti', 'Sphinx-Cub', 'Funeral-Mare', 'Grave-Leech', 'Lotus-Nymph', 'Acacia-Treant', 'Frost-Revenant', 'Shroud-Wraith', 'Devouring Lotus', 'Canopic-Mimic', 'Ka-Phantom', 'Clay-Golem', 'Pale Priest', 'Gorgon-of-Sand', 'Pharaoh-Lich', 'Sphinx', 'Gibbering Sandstorm', "the God-King's Wrath"],
      endings: {
        amulet: { title: 'Out of the Duat', grats: 'CONGRATULATIONS!', text: "You bore the Amulet of Bash up the well-shaft and into the desert sun. The tomb seals again behind you; the god-king's account is short one treasure." },
        boss: { title: 'The God-King Unmade', grats: 'VICTORY!', text: 'You faced the thing the priests embalmed against death itself and ended its long reign. The hieroglyphs crack; the dynasty is finally, truly over.' },
        secret: { title: 'The Weighing of the Heart', grats: "MA'AT.", text: 'You found the hidden scale and let your heart be weighed rather than your blade. Lighter than a feather, it seems - the rarest passage out of the Duat.' }
      },
      blurb: 'a sealed Egyptian tomb-complex, gold-heaped and jealously guarded by the dead' },
    { key: 'clockwork', name: 'Clockwork City', host: 'cogwright',
      rooms: ['gearworks', 'boiler-room', 'clocktower', 'foundry', 'workshop', 'steam-vault', 'pneumatic-hall', 'spring-room', 'escapement', 'flywheel-pit', 'bellows-room', 'assembly-line', 'tinker-shop', 'furnace-row', 'governor-hall', 'cog-gallery', 'piston-bay', 'manometer-room', 'automaton-bay', 'mainspring-vault'],
      atmos: ['ticking with a thousand gears', 'venting white steam', 'smelling of oil and hot brass', 'lit by hissing gas-jets', 'clanking in mechanical rhythm', 'strung with copper piping', 'geared floor-to-ceiling', 'wreathed in escaping steam', 'glinting with polished brass', 'thrumming with pent pressure'],
      sense: ['A great gear engages with a clunk.', 'Steam shrieks from a relief valve.', 'The air is hot with brass and oil.', 'A pendulum swings past, ticking.', 'Something winds itself, whirring.', 'A pressure-gauge needle climbs.', 'Pistons hammer somewhere below.'],
      mon: ['Cog-Sprite', 'Gear-Moth', 'Brass-Crow', 'Spring-Adder', 'Tinker-Hob', 'Frost-Automaton', 'Iron-Brute', 'Rusted-Husk', 'Piston-Serpent', 'Clockwork-Imp', 'Steam-Centaur', 'Brass-Mare', 'Oil-Leech', 'Aether-Nymph', 'Iron-Treant', 'Frostgear Golem', 'Steam-Wraith', 'Crusher-Maw', 'Lockbox-Mimic', 'Phantom-Mechanism', 'Foundry-Golem', 'Pale Artificer', 'Gorgon-Gauge', 'Mainspring-Lich', 'Brass-Griffin', 'Gibbering Engine', 'the Grand Orrery'],
      endings: {
        amulet: { title: 'Clocked Out', grats: 'CONGRATULATIONS!', text: 'You carried the Amulet of Bash past the last governor and out the foundry gate. The city ticks on behind you, one tooth richer in legend and one treasure poorer.' },
        boss: { title: 'The Mainspring Wound Down', grats: 'VICTORY!', text: 'You faced the engine at the city heart and let its great mainspring run out. The gears slow, sigh, and stop; the Clockwork City keeps perfect time, at last, with silence.' },
        secret: { title: 'The Perfect Escapement', grats: 'PRECISION.', text: "You found the one mechanism that needed no fixing and left it ticking true. To improve nothing because nothing could be improved - the engineer's rarest victory." }
      },
      blurb: 'a brass-and-steam city of endless gears, wound by no hand anyone living remembers' }
  ];
  function titleType(t) { return String(t).split(/[\s-]+/).map(cap).join(' '); }
  // The fun-name for monster tier `i` under the active theme: theme 0 keeps the
  // hand-authored bash name; a theme with a full `mon` roster uses its themed
  // name (difficulty-ordered to match the tier); the Bestiary still groups by the
  // unchanged canonical `type` (MONSTERS[i][6]). `i % len` is a safety for short rosters.
  function monName(theme, i) {
    var m = MONSTERS[i];
    if (theme && theme.mon && theme.mon.length) return theme.mon[i % theme.mon.length];
    return m[0];
  }
  // R98 (theme v2 voice): themed TRAP mechanisms per theme - the trap `file` (what
  // you `rm`/`chmod -x` to disarm) and its hit `label`. Catacombs keeps the exact
  // original 3 in order, so theme 0's `rng.pick` is byte-identical. Other themes
  // are their own worlds, so different traps shift nothing back-compat.
  var THEME_TRAPS = {
    catacombs:  [{ file: 'tripwire', label: 'The tripwire sears you' }, { file: 'glyph', label: 'The glyph scorches you' }, { file: 'rune-snare', label: 'The rune-snare bites you' }],
    greenwood:  [{ file: 'thorn-snare', label: 'The thorn-snare rakes you' }, { file: 'nettle-vine', label: 'The nettle-vine stings you' }, { file: 'bramble-noose', label: 'The bramble-noose cinches tight' }],
    fey:        [{ file: 'glamour-trap', label: 'The glamour turns on you' }, { file: 'pixie-snare', label: 'The pixie-snare needles you' }, { file: 'thorn-ring', label: 'The thorn-ring closes on you' }],
    gothic:     [{ file: 'gargoyle', label: 'The gargoyle claws you' }, { file: 'blood-rune', label: 'The blood-rune drains you' }, { file: 'iron-maiden', label: 'The iron-maiden bites shut' }],
    hellscape:  [{ file: 'ember-jet', label: 'The ember-jet scalds you' }, { file: 'lava-vent', label: 'The lava-vent burns you' }, { file: 'cinder-trap', label: 'The cinder-trap sears you' }],
    stacks:     [{ file: 'falling-shelf', label: 'The falling shelf crushes you' }, { file: 'ink-jet', label: 'The ink-jet blinds you' }, { file: 'paper-shredder', label: 'The shredder snags you' }],
    starship:   [{ file: 'plasma-leak', label: 'The plasma-leak burns you' }, { file: 'vent-jet', label: 'The vent-jet freezes you' }, { file: 'airlock-snare', label: 'The airlock cycles on you' }],
    cloud:      [{ file: 'live-wire', label: 'The live wire shocks you' }, { file: 'coolant-jet', label: 'The coolant-jet freezes you' }, { file: 'laser-grid', label: 'The laser-grid slices you' }],
    frostfell:  [{ file: 'ice-spike', label: 'The ice-spike impales you' }, { file: 'crevasse', label: 'The crevasse swallows your footing' }, { file: 'frost-jet', label: 'The frost-jet bites you' }],
    necropolis: [{ file: 'dart-trap', label: 'The dart-trap stings you' }, { file: 'sand-snare', label: 'The sand-snare drags you down' }, { file: 'curse-glyph', label: 'The curse-glyph withers you' }],
    clockwork:  [{ file: 'gear-snap', label: 'The gears snap at you' }, { file: 'steam-vent', label: 'The steam-vent scalds you' }, { file: 'spring-spike', label: 'The spring-spike jabs you' }]
  };
  // R98 (theme v2 voice): per-theme LOOT adjectives + set-piece flavor lines. The
  // helpers below index these by an ALREADY-DRAWN value (the gem / the floor), so
  // NO new rng is consumed and the maze/structure stays byte-identical (only the
  // theme's flavour TEXT changes). Catacombs (theme 0) is absent here -> it keeps
  // its exact pre-R98 wording, so the self-test's theme-0 seeds are untouched.
  var THEME_VOICE = {
    greenwood:  { loot: ['a dew-bright', 'a moss-girt', 'a sun-warmed', 'a root-cradled'], voice: ['The green wood holds its breath.', 'Something old watches from the briar.', 'The thorns draw back, then close behind you.'] },
    fey:        { loot: ['a glamoured', 'a moon-pale', 'a wish-bright', 'a silver-touched'], voice: ['The glamour thickens here.', 'A bargain hangs unspoken in the air.', 'Nothing in this place is quite as it seems.'] },
    gothic:     { loot: ['a grave-cold', 'a tarnished', 'a velvet-wrapped', 'a candle-lit'], voice: ['The portraits seem to lean in.', 'A clock ticks where no clock hangs.', 'The cold here has a patient hunger.'] },
    hellscape:  { loot: ['a soot-blackened', 'an ember-warmed', 'a slag-crusted', 'a brimstone-kissed'], voice: ['The heat presses like a hand.', 'Something vast turns in the magma below.', 'The forge remembers everything it takes.'] },
    stacks:     { loot: ['a dust-jacketed', 'a leather-bound', 'a gilt-edged', 'a vellum-wrapped'], voice: ['The silence here indexes you.', 'A page turns with no hand to turn it.', 'The catalogue quietly notes your passing.'] },
    starship:   { loot: ['a vacuum-sealed', 'a frost-rimed', 'a salvaged', 'a static-charged'], voice: ['A bulkhead seals somewhere unseen.', 'The dead ship logs your position.', 'Emergency lights stutter, then hold.'] },
    cloud:      { loot: ['a rack-mounted', 'a blinking', 'a cold-stored', 'a fiber-spooled'], voice: ['A fan fails, and the silence grows.', 'An alert escalates, unattended.', 'The cluster routes quietly around you.'] },
    frostfell:  { loot: ['a frost-glazed', 'a rime-crusted', 'a glacier-blue', 'a snow-buried'], voice: ['The cold leans in to listen.', 'Ice groans deep in the glacier.', 'The wind drops to a waiting hush.'] },
    necropolis: { loot: ['a gold-leafed', 'a linen-wrapped', 'a tomb-sealed', 'a hieroglyph-carved'], voice: ['The painted gods watch, and wait.', 'Sand sifts from a cracking cartouche.', 'The dead keep their long accounts.'] },
    clockwork:  { loot: ['a brass-cased', 'a clockwork', 'a steam-warmed', 'a finely-geared'], voice: ['A great gear engages, unseen.', 'The city ticks you into its schedule.', 'Pressure climbs somewhere far below.'] }
  };
  // a themed loot adjective for gem `g` (indexed by the gem, no new rng draw);
  // catacombs keeps the original "a glittering <gem>".
  function lootFlavor(g) {
    var v = THEME_VOICE[activeTheme.key];
    var adj = v ? v.loot[(GEMS.indexOf(g) + (g.length || 0)) % v.loot.length] : 'a glittering';
    return adj + ' ' + g;
  }
  // a themed set-piece flavor line for a floor (indexed by the floor, no new rng
  // draw); catacombs returns '' so its scrolls are byte-identical.
  function themeVoice(floor) {
    var v = THEME_VOICE[activeTheme.key];
    return v ? '\n' + v.voice[((floor || 1) - 1) % v.voice.length] : '';
  }
  function themeAt(idx) { return THEMES[(idx | 0)] || THEMES[0]; }
  // The theme in force for THIS generate() pass. Module-scoped so the module-level
  // scroll/monster helpers can read it; set at the top of generate()/totality().
  // Theme 0 reuses ROOM_NAMES/ATMOS/SENSE, so its rng draws + output are unchanged.
  var activeTheme = THEMES[0];

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  // Highlight a TYPEABLE command in scroll prose (bright yellow). Scrolls are
  // printed by  cat , which does NOT interpret \e, so we embed the real ESC
  // byte here (unlike combat scripts, which echo -e a "\e..." literal).
  function hi(s) { return '\x1b[1;33m' + s + '\x1b[0m'; }
  function fileize(s) { return s.replace(/ /g, '-'); }
  // R33: a foe's file name is its fun name lower-cased and hyphenated
  // (e.g. "Fork-bomb Bat" -> "fork-bomb-bat"), so  ./fork-bomb-bat  reads right.
  function slug(s) { return String(s).toLowerCase().replace(/\s+/g, '-'); }
  function trueHintText(next, rng) { return rng.pick(TRUE_HINTS).replace('%', next) + '\n'; }
  function deadHintText(rng) { return rng.pick(DEAD_HINTS) + '\n'; }

  function generate(seed, opts) {
    opts = opts || {};
    var rng = NS.rng.create(seed);
    var depth = opts.depth || 7;
    var dmgScale = opts.dmgScale || 1;            // R20 difficulty hooks:
    var encScale = opts.encScale || 1;            //   monster-encounter odds
    var lootScale = opts.lootScale || 1;          //   item abundance (scarcity)
    // R145: opt-in "Monster Abilities" mode (a SESSION flag, NOT in the adventure
    // code - like tricks/respawn). When ON, a foe's STR/DEX visibly DRIVE combat
    // (STR -> harder melee hits, DEX -> a ranged opener) and some types fight at
    // RANGE. It draws NO rng (monsterAbilities is pure), so the MAZE + loot are
    // byte-identical to OFF for the same seed; only the monster SCRIPTS change.
    var monAbil = !!opts.monsterAbilities;
    // R90: gold per drop scales UP with lootScale and INVERSELY with floor count,
    // so easier/shorter delves pay more gold per kill (fewer kills to fund the
    // shop). Anchored so a Normal 7-floor delve is ~1x; clamped 0.8..1.6.
    var goldScale = lootScale * Math.min(1.6, Math.max(0.8, 7 / depth));
    // Game Mode: how much bash DEPTH the planted challenges demand. apprentice
    // (rank 0) plants only basic puzzles; itadmin (1) adds perms + text tools;
    // guru (2) is the full gamut. Defaults to GURU when unset so direct
    // generate() calls + every PRE-mode adventure code reproduce unchanged.
    var MODE_RANK = { apprentice: 0, itadmin: 1, guru: 2 };
    var modeRank = (opts.gameMode != null && MODE_RANK[opts.gameMode] != null) ? MODE_RANK[opts.gameMode] : 2;
    var gameMode = (modeRank === 0) ? 'apprentice' : (modeRank === 1) ? 'itadmin' : 'guru';
    var themeIdx = opts.theme | 0; activeTheme = themeAt(themeIdx);   // R81: vocabulary theme (0 = catacombs, unchanged)
    var tricksOn = !!opts.tricks;   // R99: opt-in "trick monsters" (gated so OFF is byte-identical)
    var bmOn = !!opts.blackMarket;  // R111: opt-in "black market" (gated so OFF is byte-identical)
    var doubleFoes = !!opts.doubleFoes;   // R100: "Double Foes" mutator (~2x monster spawn rate; OFF byte-identical)
    var entries = [];
    function add(path, type, content, exec, target, owner, mode, group) { entries.push({ path: path, type: type, content: content, exec: !!exec, target: target, owner: owner, mode: mode, group: group }); }
    function dir(p) { add(p, 'dir'); }
    function dirLocked(p, owner, mode, group) { add(p, 'dir', null, false, null, owner, mode, group); }   // R24/R31: a locked room
    function file(p, c) { add(p, 'file', c, false); }
    function exe(p, c) { add(p, 'file', c, true); }
    function exeOwned(p, c, owner, mode) { add(p, 'file', c, true, null, owner, mode); }   // R24: locked script

    // R24/R27: credential store + one guaranteed "warden gate" per dungeon
    // (a locked strongbox a defeated warden surrenders the key to).
    var usersMap = {}, gateInfo = null, gatePlaced = false, trialPlaced = false, relayPlaced = false, stalkerPlaced = false;
    var puzzlePlaced = false, forgePlaced = false, trickPlaced = false, bmPlaced = false;   // R53 command-puzzle + R60 crafting + R99 trick foe + R111 black market (each guaranteed once, floor 2+)
    var floorOf = {};   // R55: room path -> its floor number, for the under-prepared warning
    var trapOf = {};    // R59: room path -> {file, dmg, label} (read by game.onEnter)
    var GUARDS = ['warden', 'keeper', 'gaoler', 'sentinel', 'castellan', 'turnkey', 'jailer'];
    var WORDS = ['ironhasp', 'blackgate', 'dustkey', 'grimlock', 'coldvault', 'runeward', 'ashbolt', 'nightlatch'];
    function makeUser() {
      var u = rng.pick(GUARDS) + rng.range(10, 99), pw = rng.pick(WORDS) + rng.range(100, 999);
      usersMap[u] = pw;
      return { user: u, pw: pw };
    }
    function lockGate(roomPath, floor, total) {
      var g = makeUser(), rew = rng.pick(GEMS);
      exe(roomPath + '/chmod-warden', wardenScript(g.user, floor, total, dmgScale));   // R144: file matches the fun name "Chmod Warden" (like generated foes)
      exeOwned(roomPath + '/strongbox', strongboxScript(rew, g.user, floor), g.user, 0x1C0);   // 0700: only the guard may run it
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
    var namePool = rng.shuffle(activeTheme.rooms);   // R81: themed room names (theme 0 = ROOM_NAMES, identical draws)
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
    exe('/entrance/shop', shopScript(rng, !!opts.mastery));   // R41: a shop on the first floor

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
        floorOf[rp] = f;   // R55: tag this room's floor for the under-prepared warning
        if (r === special && lastFloor) {
          file(rp + '/scroll.txt', amuletRoomScroll(f, floors, roomNames[r], rng));
          exe(rp + '/amulet', amuletScript());
          addPitBoss(rp, floors);        // R12: the rift -> arena -> pit boss (a 2nd win)
          addSecretShrine(rp, rng);      // R21: a hidden shrine (a 3rd, secret win)
          amuletPath = rp;
        } else if (r === special) {
          populate(rp, f, floors);                  // the stairwell; its scroll is the NEXT floor's landing scroll
        } else {
          file(rp + '/scroll.txt', deadEndScroll(f, floors, roomNames[r], rng));
          // R24/R27: a warden gate (guaranteed once on floor 1, then occasional).
          // Game Mode gates the heavier set-pieces: gate+trial need IT Admin
          // (rank 1), relay+stalker need Guru (rank 2). For guru every guard is
          // true, so the chain is byte-identical and old codes reproduce exactly.
          if (modeRank >= 1 && ((!gatePlaced && f === 1) || (f > 1 && rng.chance(0.12)))) {
            lockGate(rp, f, floors);
          } else if (modeRank >= 1 && ((!trialPlaced && f >= 2) || (f >= 2 && rng.chance(0.10)))) {
            trialRoom(rp, f, floors); trialPlaced = true;       // R31: a multi-challenge trial
          } else if (modeRank >= 2 && ((!relayPlaced && f >= 2) || (f >= 2 && rng.chance(0.07)))) {
            addRelay(rp, f, floors); relayPlaced = true;        // R13-style spire/relay puzzle
          } else if (modeRank >= 2 && ((!stalkerPlaced && f >= 2) || (f >= 2 && rng.chance(0.05)))) {
            addStalkerLair(rp, f, floors); stalkerPlaced = true;   // R52: an opt-in chasing hunter
          } else if ((!puzzlePlaced && f >= 2) || (f >= 2 && rng.chance(0.08))) {
            addPuzzle(rp, f, floors); puzzlePlaced = true;         // R53: a command-puzzle encounter
          } else if ((!forgePlaced && f >= 2) || (f >= 2 && rng.chance(0.05))) {
            addCrafting(rp, f, floors); forgePlaced = true;        // R60: a crafting station
          } else if (tricksOn && ((!trickPlaced && f >= 2) || (f >= 2 && rng.chance(0.12)))) {
            addTrickFoe(rp, f, floors); trickPlaced = true;        // R99: a trick monster (OPT-IN; OFF short-circuits before any rng)
          } else if (bmOn && ((!bmPlaced && f >= 2) || (f >= 2 && rng.chance(0.15)))) {
            addBlackMarket(rp); bmPlaced = true;                   // R111: a black-market fence (OPT-IN; OFF short-circuits before any rng)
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

    // R55: a recommended stat band per floor, derived from that floor's
    // monster tier - read by game.onEnter to warn an under-prepared player.
    var floorRec = {};
    for (var fr = 1; fr <= floors; fr++) floorRec[fr] = recommend(fr);

    return {
      entries: entries,
      meta: { seed: rng.seed, depth: depth, floors: floors, branch: branch, gameMode: gameMode, theme: themeIdx, themeName: activeTheme.name, host: activeTheme.host, rooms: trueRooms, potions: potionColors, amuletPath: amuletPath, users: usersMap, gate: gateInfo, floorOf: floorOf, floorRec: floorRec, trapOf: trapOf }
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
      // R100 Double Foes mutator: ~double the monster spawn rate (the rng.chance
      // still draws once, so OFF is byte-identical; ON just spawns more often).
      var mc = (0.3 + i * 0.05) * encScale;
      if (rng.chance(doubleFoes ? Math.min(0.97, mc * 2) : Math.min(0.9, mc))) addMonster(roomPath, i, total, 1);
      if (rng.chance(0.32 * lootScale)) addPotion(roomPath);
      if (rng.chance(0.42 * lootScale)) addTreasure(roomPath, i);
      if (rng.chance(0.12 * lootScale)) addWeapon(roomPath);
      if (rng.chance(0.10 * lootScale)) addArmor(roomPath);
      if (rng.chance(0.14)) addSpellstone(roomPath, i);     // R30: learn a new spell (i = floor)
      if (rng.chance(0.10 * lootScale)) addMagicScroll(roomPath, i);   // R58: mapping/passage/seeing
      if (i >= 2 && rng.chance(0.07 * encScale)) addTrap(roomPath, i, total);   // R59
    }
    // R58: a one-shot magic scroll (its effect lives in the bq-scroll builtin).
    function addMagicScroll(roomPath, floor) {
      var kind = rng.pick(['mapping', 'passage', 'seeing']);
      exe(roomPath + '/scroll-of-' + kind, magicScrollScript(kind, floor));
    }
    // R59: an armed trap - the room wounds you every few seconds (game.onEnter
    // + the JS affliction engine) until its mechanism is rm'd or chmod -x'd.
    function addTrap(roomPath, i, total) {
      if (trapOf[roomPath]) return;
      var k = rng.pick(THEME_TRAPS[activeTheme.key] || THEME_TRAPS.catacombs);   // R98: themed trap mechanism
      trapOf[roomPath] = { file: k.file, dmg: Math.max(1, Math.round((1 + i * 0.4) * dmgScale)), label: k.label };
      exe(roomPath + '/' + k.file, trapFileScript(k.file));
    }

    // ── R53: command-puzzle encounters ───────────────────────────────────────
    // Foes/challenges beaten by USING the right command, not (only) combat.
    // Each plants a teaching scroll, a mechanism script that CHECKS the player
    // did it, and a reward (gold + XP). One is guaranteed on a floor-2+ dead
    // end; more appear by chance. The sed puzzle is left out of Spell-Mastery
    // delves (its -i switch is shop-gated there).
    var puzzleFloor = 1;   // set by addPuzzle before dispatch; read by puzzleReward to scale its XP
    function addPuzzle(roomPath, floor, total) {
      puzzleFloor = floor;   // every puzzle runs synchronously here, so this is fresh for puzzleReward
      // R71: the read-and-answer puzzles (cut/awk/diff/tac/comm) need no pipe or
      // redirect, so they are Spell-Mastery-safe. Game Mode ranks each puzzle by
      // bash depth; the pool is the ranked list filtered to <= modeRank IN THE
      // SAME ORDER, so guru (rank 2) yields the exact original pool and old codes
      // reproduce. apprentice (0): grep/rev. itadmin (1): + hydra/chmod/cut/diff/
      // tac/comm. guru (2): + awk/sed. The sed puzzle is also mastery-excluded.
      var ranked = [[puzzleGrep, 0], [puzzleHydra, 1], [puzzleChmod, 1], [puzzleRev, 0],
        [puzzleCut, 1], [puzzleAwk, 2], [puzzleDiff, 1], [puzzleTac, 1], [puzzleComm, 1]];
      var pool = ranked.filter(function (p) { return p[1] <= modeRank; }).map(function (p) { return p[0]; });
      if (!opts.mastery && modeRank >= 2) pool.push(puzzleSed);
      rng.pick(pool)(roomPath, floor, total);
    }
    // The read-and-answer family share a shape: a teaching scroll, a data file,
    // and a `read ANS` checker that pays puzzleReward (which records the `puzzle`
    // deed, R73) on the right answer and stings on a wrong one.
    function answerPuzzle(roomPath, data, scroll, exeName, answer, who, deedNote) {
      for (var k in data) file(roomPath + '/' + k, data[k]);
      file(roomPath + '/scroll.txt', scroll);
      exe(roomPath + '/' + exeName, '#!/bin/bash\n' +
        'echo -n "Your answer: "\nread ANS\n' +
        'if [ "$ANS" = "' + answer + '" ]; then\n' +
        '  echo -e "' + hi('Correct. The way opens.') + '"\n' +
        puzzleReward(deedNote) +
        '  rm -f "$0"\nelse\n' + puzzleSting(who) + 'fi\n');
    }
    // R71: cut a sigil from a |-delimited ledger.
    function puzzleCut(roomPath) {
      var names = rng.shuffle(['warden', 'smith', 'herald', 'vintner', 'mason', 'cooper']).slice(0, 5);
      var sigils = rng.shuffle(['ash-fork', 'red-key', 'bone-coin', 'glass-eye', 'tin-star', 'salt-ring']).slice(0, 5);
      var wi = rng.int(5), who = names[wi], sigil = sigils[wi], rows = [];
      for (var i = 0; i < 5; i++) rows.push((i + 1) + '|' + names[i] + '|' + sigils[i]);
      answerPuzzle(roomPath, { ledger: rows.join('\n') + '\n' },
        'A TOLL-WRAITH guards the arch, a ledger in its skeletal hand.\n\n' +
        'It passes you only for the SIGIL of the ' + who + '. The  ledger  lists each\n' +
        'name with its sigil - three fields split by  |  :\n\n' +
        '    ' + hi("cut -d'|' -f2,3 ledger") + '   (or just  ' + hi('grep ' + who + ' ledger') + ' )\n\n' +
        'Then pay the toll:  ' + hi('./toll-wraith') + '\n',
        'toll-wraith', sigil, 'wraith', '(cut: slice the field you need.)');
    }
    // R71: read a column with awk (regex pattern, the bounded awk supports /re/).
    function puzzleAwk(roomPath) {
      var names = rng.shuffle(['Bram', 'Odo', 'Pell', 'Mab', 'Wren', 'Tace', 'Sims']).slice(0, 5);
      var ranks = rng.shuffle(['CAPTAIN', 'SCOUT', 'COOK', 'HEALER', 'PORTER', 'MARSHAL']).slice(0, 5);
      var posts = rng.shuffle(['gate', 'well', 'crypt', 'tower', 'larder', 'bridge']).slice(0, 5);
      var wi = rng.int(5), want = ranks[wi], answer = names[wi], rows = [];
      for (var i = 0; i < 5; i++) rows.push(ranks[i] + ' ' + names[i] + ' ' + posts[i]);
      answerPuzzle(roomPath, { census: rng.shuffle(rows).join('\n') + '\n' },
        'A ROLL-CALLER bars the stair, demanding the watch roster be read aloud.\n\n' +
        'Name the guard whose rank is ' + want + '. The  census  has three columns -\n' +
        'rank, name, post - so pluck the name from the matching line:\n\n' +
        '    ' + hi("awk '/" + want + "/{print $2}' census") + '\n\n' +
        'Then answer it:  ' + hi('./roll-caller') + '\n',
        'roll-caller', answer, 'roll-caller', '(awk: pull any column you like.)');
    }
    // R71: diff two near-identical seals to find the forged word.
    function puzzleDiff(roomPath) {
      var words = rng.shuffle(['oath', 'crown', 'river', 'shield', 'candle', 'raven', 'anchor']).slice(0, 5);
      var forged = rng.pick(['cipher', 'wraith', 'gallows', 'ember', 'thorn']);
      var fi = rng.int(5), copy = words.slice(); copy[fi] = forged;
      answerPuzzle(roomPath, { 'seal-true': words.join('\n') + '\n', 'seal-forged': copy.join('\n') + '\n' },
        'A GHOST-NOTARY hovers over two near-identical seals, one a FORGERY.\n\n' +
        'Find the single word the forger changed - set them side by side:\n\n' +
        '    ' + hi('diff seal-true seal-forged') + '\n\n' +
        'The line marked  >  is the forgery. Name that word:  ' + hi('./ghost-notary') + '\n',
        'ghost-notary', forged, 'notary', '(diff: spot the one changed line.)');
    }
    // R71: tac/tail to read the LAST entry of a logbook.
    function puzzleTac(roomPath) {
      var bane = rng.pick(['nightshade', 'quicklime', 'wolfsbane', 'coldiron', 'starwater', 'silverdust']);
      var entries = rng.shuffle(['The beast shrugged off our spears.', 'Fire only angered it.',
        'It fears neither steel nor flame.', 'We lost two more at the ford.', 'The old maps were wrong.']).slice(0, 4);
      entries.push('LAST ENTRY - its one bane is ' + bane + '.');
      answerPuzzle(roomPath, { logbook: entries.join('\n') + '\n' },
        'A REVENANT SCRIBE clutches a logbook; its FINAL entry holds the key.\n\n' +
        'The bane it names is in the LAST line - read the log bottom-up:\n\n' +
        '    ' + hi('tac logbook') + '   (or  ' + hi('tail -n 1 logbook') + ' )\n\n' +
        'Then speak the bane:  ' + hi('./revenant-scribe') + '\n',
        'revenant-scribe', bane, 'revenant', '(tac / tail: read the end first.)');
    }
    // R71: comm -12 to find the one name two sorted rosters share.
    function puzzleComm(roomPath) {
      var pool = rng.shuffle(['ash', 'bell', 'cairn', 'dusk', 'elm', 'fen', 'gale', 'holly', 'iron', 'jet']);
      var shared = pool[0];
      var listA = [shared].concat(pool.slice(1, 4)).sort();
      var listB = [shared].concat(pool.slice(4, 7)).sort();
      answerPuzzle(roomPath, { 'west-roster': listA.join('\n') + '\n', 'east-roster': listB.join('\n') + '\n' },
        'TWO SPECTRAL WARDENS bar the way, each holding a roster of the dead.\n\n' +
        'Only the name on BOTH rosters may pass. The lists are sorted - find the\n' +
        'name they share:\n\n' +
        '    ' + hi('comm -12 west-roster east-roster') + '\n\n' +
        'Then give the shared name:  ' + hi('./spectral-wardens') + '\n',
        'spectral-wardens', shared, 'wardens', '(comm -12: the names two lists share.)');
    }
    function puzzleReward(deed) {
      return '  bq-xp ' + scaleXp(35, puzzleFloor) + '\n' +      // XP scales with dungeon floor (gold stays flat)
        '  let GOLD=GOLD+30\n' +
        '  export GOLD\n' +
        '  bq-deed puzzle\n' +                          // R73: an assignment can require solving a puzzle
        '  echo "Its hoard clatters down: 30 gold. (Total: $GOLD gp.)  ' + deed + '"\n';
    }
    function puzzleSting(who) {
      return '  echo "Wrong. The ' + who + ' stings you!"\n' +
        '  let HP=HP-3\n  export HP\n  echo "HP is now $HP."\n' +
        '  if [ "$HP" -le 0 ]; then echo "The dark claims you..."; unset I; unset HP; $SHELL; fi\n';
    }
    function puzzleGrep(roomPath) {
      var word = rng.pick(['moonlight', 'salt', 'cold-iron', 'birdsong', 'embers', 'silver']);
      var fluff = rng.shuffle(['It remembers the old wars and mutters their names.', 'It hoards dead words the way dragons hoard gold.',
        'Its laughter is the sound of pages tearing.', 'It was a librarian once, they say, before the dark.',
        'It cannot abide an unanswered question.', 'Many delvers fed it; few fed it the right word.',
        'It coils tighter when it lies.', 'The stones beneath it are scratched with tallies.']).slice(0, 6);
      fluff.splice(rng.int(fluff.length), 0, 'Its bane, plainly written: weakness: ' + word);
      file(roomPath + '/lore', fluff.join('\n') + '\n');
      file(roomPath + '/scroll.txt', 'A RIDDLE-WISP bars the way, a question mark of pale fire.\n\n' +
        'Its bane is buried somewhere in the  lore  - too long to read line by line.\n' +
        'Sift it the adventurer\'s way:  ' + hi('grep weakness lore') + '\n\n' +
        'Then answer it:  ' + hi('./riddle-wisp') + '\n');
      exe(roomPath + '/riddle-wisp', '#!/bin/bash\n' +
        'echo "The Riddle-Wisp coils: \'Name my bane, little spark, or feed me.\'"\n' +
        'echo -n "Your answer: "\nread ANS\n' +
        'if [ "$ANS" = "' + word + '" ]; then\n' +
        '  echo -e "' + hi('The wisp shrieks apart into harmless motes!') + '"\n' +
        puzzleReward('(grep is mightier than the sword.)') +
        '  rm -f "$0"\nelse\n' + puzzleSting('wisp') + 'fi\n');
    }
    function puzzleHydra(roomPath) {
      var kinds = rng.shuffle(['hissing', 'gnashing', 'weeping', 'burning', 'frost', 'venom', 'shrieking', 'stone']).slice(0, 3 + rng.int(3));
      var heads = [];
      kinds.forEach(function (k) { var n = rng.range(2, 5); for (var z = 0; z < n; z++) heads.push(k + '-head'); });
      file(roomPath + '/heads', rng.shuffle(heads).join('\n') + '\n');
      file(roomPath + '/scroll.txt', 'A TALLY-HYDRA fills the room, heads beyond easy counting.\n\n' +
        'It demands to know how many KINDS of head it wears. The  heads  file\n' +
        'lists every one - count the kinds the adventurer\'s way:\n\n' +
        '    ' + hi('sort heads | uniq | wc -l') + '\n\n' +
        'Then face it:  ' + hi('./tally-hydra') + '\n' +
        '(In Spell Mastery the Pipe must be bought - or count by eye with ' + hi('sort heads') + ' .)\n');
      exe(roomPath + '/tally-hydra', '#!/bin/bash\n' +
        'echo "The Tally-Hydra\'s heads speak in chorus: \'HOW MANY KINDS ARE WE?\'"\n' +
        'echo -n "Your answer: "\nread ANS\n' +
        'if [ "$ANS" = "' + kinds.length + '" ]; then\n' +
        '  echo -e "' + hi('The hydra nods all its heads at once, and unknots itself into mist!') + '"\n' +
        puzzleReward('(sort | uniq | wc -l: the counting charm.)') +
        '  rm -f "$0"\nelse\n' + puzzleSting('hydra') + 'fi\n');
    }
    function puzzleChmod(roomPath) {
      file(roomPath + '/scroll.txt', 'A SEALED HORROR writhes in the corner, all hooks and hunger. Steel will\n' +
        'not bite it - its power is the EXECUTE BIT itself.\n\n' +
        'Strip it:  ' + hi('chmod -x horror') + '   then banish it:  ' + hi('./banish') + '\n\n' +
        '(Touching the horror while it has power - ' + hi('./horror') + ' - is unwise.)\n');
      exe(roomPath + '/horror', '#!/bin/bash\n' +
        'echo "The horror lashes out as you touch it!"\n' +
        'let HP=HP-4\nexport HP\necho "HP is now $HP."\n' +
        'if [ "$HP" -le 0 ]; then echo "The dark claims you..."; unset I; unset HP; $SHELL; fi\n');
      exe(roomPath + '/banish', '#!/bin/bash\n' +
        'if [ -x horror ]; then\n' +
        '  echo "Power still crackles through the horror. Strip it first:  chmod -x horror"\n' +
        'else\n' +
        '  echo -e "' + hi('Unbound, the horror collapses into harmless dust.') + '"\n' +
        puzzleReward('(chmod -x: the binding charm.)') +
        '  rm -f horror\n  rm -f "$0"\nfi\n');
    }
    function puzzleRev(roomPath) {
      // A wide pool so the pass-word rarely repeats between delves (the solution
      // is always  rev keystone , never recall). Single lowercase tokens - they
      // are stored reversed in the keystone and typed back verbatim at the lock.
      var secret = rng.pick([
        'emberlight', 'saltward', 'glasskey', 'duskrune', 'ironlatch', 'palecandle',
        'moonhollow', 'ashkeeper', 'grimward', 'stormglass', 'nightforge', 'cinderveil',
        'frostbind', 'hollowmark', 'ravenstone', 'thorngate', 'wyrmcandle', 'gloomlatch',
        'silverhush', 'dawnshard', 'mossgrave', 'runeshadow', 'blackthorn', 'emberwane',
        'shadewick', 'boneharrow', 'starlatch', 'mirefrost', 'dimkeeper', 'oakenrune',
        'hexbriar', 'paleglass', 'lanternfen', 'coldhearth', 'witchbind', 'gravelight'
      ]);
      file(roomPath + '/keystone', secret.split('').reverse().join('') + '\n');
      file(roomPath + '/scroll.txt', 'A MIRROR-LOCK seals the alcove here. Its keystone bears the pass-word -\n' +
        'but carved BACKWARD, as mirrors write.\n\n' +
        'Read it the right way round:  ' + hi('rev keystone') + '\n' +
        'Then speak it:  ' + hi('./mirror-lock') + '\n');
      exe(roomPath + '/mirror-lock', '#!/bin/bash\n' +
        'echo "The mirror-lock asks, in a voice like sliding glass: \'The word?\'"\n' +
        'echo -n "Your answer: "\nread ANS\n' +
        'if [ "$ANS" = "' + secret + '" ]; then\n' +
        '  echo -e "' + hi('The lock turns itself inside out and falls open!') + '"\n' +
        puzzleReward('(rev: the mirror charm.)') +
        '  rm -f "$0"\nelse\n  echo "The lock stays shut. (Mirrors lie unless rev\'d.)"\nfi\n');
    }
    function puzzleSed(roomPath) {
      file(roomPath + '/litany', 'Blessed be the lamplight and the long stair.\n' +
        'Blessed be the blighted hush between the stones.\n' +
        'Blessed be the rope, the chalk, the spare candle.\n' +
        'Blessed be the blighted names of those who fell.\n' +
        'Blessed be the way back up.\n');
      file(roomPath + '/scroll.txt', 'A CORRUPTED GUARDIAN kneels at a lectern, reciting a litany that has\n' +
        'rotted in its mouth - the word  blighted  where  blessed  things should be.\n\n' +
        'Cleanse the text itself:  ' + hi("sed -i 's/blighted/gentle/' litany") + '\n' +
        'Then bid it recite:  ' + hi('./recite') + '\n');
      exe(roomPath + '/recite', '#!/bin/bash\n' +
        'if grep -q blighted litany; then\n' +
        '  echo "The guardian\'s tongue stumbles on the corrupt verses. Cleanse the litany first."\n' +
        'else\n' +
        '  echo -e "' + hi('The guardian recites clean and true, bows, and dissolves into light.') + '"\n' +
        puzzleReward('(sed -i: the transmuting charm.)') +
        '  rm -f "$0"\nfi\n');
    }

    // ── R99: opt-in TRICK MONSTERS - encounters that TEACH a command. Gated by
    // the `tricks` New Quest toggle (dispatch short-circuits when off, so OFF
    // delves are byte-identical). Each reuses an existing pattern (d20Body /
    // read-and-answer). v1 = mimic / encrypted-horror / swarm; v2 (2026-06-13) =
    // fork-bomb (glob-rm a brood), zombie (ps + kill -9), symlink-serpent (ls -l /
    // rm the link). The zombie's defunct PROCESS is registered by `bq-zombie wake`.
    function addBlackMarket(roomPath) {   // R111: a fence selling the premium + full magic stock
      exe(roomPath + '/black-market', blackMarketScript());
    }
    function addTrickFoe(roomPath, floor, total) {
      puzzleFloor = floor;   // floor-scaled XP for the reward (shared puzzleReward)
      rng.pick([trickMimic, trickCipher, trickSwarm, trickForkBomb, trickZombie, trickSerpent])(roomPath, floor, total);
    }
    function trickMimic(roomPath, floor, total) {                  // a CHEST that is really a monster (teaches stat/file)
      var t = Math.min(MONSTERS.length - 1, Math.max(2, 1 + floor + rng.range(0, 2))), m = MONSTERS[t];
      var st = { ac: m[1], hp: Math.max(4, m[2]), th: m[3], dmg: Math.max(2, Math.round(m[4] * dmgScale)), xp: m[5] };
      file(roomPath + '/scroll.txt', 'A CHEST sits alone here, its lid invitingly ajar - loot for the taking?\n\n' +
        'Wise delvers LOOK before they leap. Inspect it first:\n    ' + hi('stat chest') + '   or   ' + hi('file chest') + '\n' +
        'Then, if you dare:  ' + hi('./chest') + '\n');
      exe(roomPath + '/chest', monsterScript('Mimic', 'chest', st, rng.pick(GEMS), 0, 'mimic'));
    }
    function trickCipher(roomPath, floor, total) {                 // weakness base64-encoded (teaches base64 -d)
      var word = rng.pick(['silence', 'sunlight', 'cold-iron', 'true-name', 'salt', 'daybreak']);
      file(roomPath + '/cipher', btoa(word) + '\n');
      file(roomPath + '/scroll.txt', 'An ENCRYPTED HORROR coils here. Its one weakness is written on the wall,\n' +
        'but SCRAMBLED in the cipher\'s tongue.\n\nDecode it:  ' + hi('base64 -d cipher') + '\n' +
        'Then speak the word:  ' + hi('./horror') + '\n');
      exe(roomPath + '/horror', '#!/bin/bash\n' +
        'echo "The Encrypted Horror rasps: \'Name what unmakes me, little spark.\'"\n' +
        'echo -n "Your answer: "\nread ANS\n' +
        'if [ "$ANS" = "' + word + '" ]; then\n' +
        '  echo -e "' + hi('You speak it true - the horror unravels into static and is gone!') + '"\n' +
        puzzleReward('(base64 -d: the decoding charm.)') +
        '  rm -f "$0"\nelse\n' + puzzleSting('horror') + 'fi\n');
    }
    function trickSwarm(roomPath, floor, total) {                  // many files; clear with a glob/xargs
      dir(roomPath + '/swarm');
      var n = 5 + rng.range(0, 4);
      for (var i = 0; i < n; i++) file(roomPath + '/swarm/gnat-' + (i + 1), 'a biting gnat\n');
      file(roomPath + '/scroll.txt', 'A SWARM of biting gnats fills the room - far too many to swat one by one.\n\n' +
        'Clear them ALL at once with a glob (or pipe the list to xargs):\n' +
        '    ' + hi('rm swarm/*') + '   or   ' + hi('ls swarm | xargs -I{} rm swarm/{}') + '\n' +
        '(In Spell Mastery the glob/pipe is bought - or  ' + hi('rm swarm/gnat-1') + '  them one by one.)\n' +
        'Then seal the room:  ' + hi('./disperse') + '\n');
      exe(roomPath + '/disperse', '#!/bin/bash\n' +
        'if [ -n "$(ls swarm)" ]; then\n' +
        '  echo "The swarm still boils around you. Clear them ALL first ( rm swarm/* )."\n' +
        'else\n' +
        '  echo -e "' + hi('With the last gnat gone, the swarm scatters to nothing!') + '"\n' +
        puzzleReward('(one glob clears a whole swarm.)') +
        '  rm -f "$0"\nfi\n');
    }
    // R99 v2 ----------------------------------------------------------------
    function trickForkBomb(roomPath, floor, total) {               // spawns copies; clear with a glob (teaches rm + "don't run it")
      file(roomPath + '/scroll.txt', 'A FORK-BOMB sits here, ' + hi(':(){ :|:& };:') + ' scratched on its shell.\n\n' +
        'TRIGGER it ( ' + hi('./fork-bomb') + ' ) and it spits out a swarm of copies. Then\n' +
        'sweep the WHOLE brood in one glob and seal the room:\n' +
        '    ' + hi('rm fork-bomb clone-*') + '\n    ' + hi('./contain') + '\n' +
        '(In Spell Mastery the glob is bought - or  ' + hi('rm clone-1') + '  them one by one.)\n');
      exe(roomPath + '/fork-bomb', '#!/bin/bash\n' +
        'echo "The fork-bomb DETONATES, flinging copies into every corner!"\n' +
        'for i in 1 2 3 4 5 6 7 8; do echo "a ticking copy of the bomb" > clone-$i; done\n' +
        'echo -e "Eight clones skitter out ( ' + hi('ls') + ' ). Do not feed them - wipe them ALL: ' + hi('rm fork-bomb clone-*') + '"\n');
      exe(roomPath + '/contain', '#!/bin/bash\n' +
        'if [ -e fork-bomb ] || [ -n "$(ls | grep clone)" ]; then\n' +
        '  echo "The brood still spreads. Sweep it ALL ( ' + hi('rm fork-bomb clone-*') + ' ), then ./contain."\n' +
        '  let HP=HP-2; export HP; echo "(A clone bites: -2 HP, now $HP.)"\n' +
        '  if [ "$HP" -le 0 ]; then echo "Consumed by copies. The dark claims you..."; unset I; unset HP; $SHELL; fi\n' +
        'else\n' +
        '  echo -e "' + hi('The room falls silent - the fork-bomb is contained!') + '"\n' +
        puzzleReward('(rm with a glob: clear a whole brood in one stroke.)') +
        '  rm -f "$0"\nfi\n');
    }
    function trickZombie(roomPath, floor, total) {                 // a defunct PROCESS - reap it with ps + kill -9
      file(roomPath + '/scroll.txt', 'A ZOMBIE shambles here, stuck \x1b[2m<defunct>\x1b[0m. Hack it and it knits itself\n' +
        'back together - steel is useless. It is a PROCESS that will not die. Reap it:\n' +
        '    ' + hi('ps aux') + '       find its PID (the  [zombie] <defunct>  line)\n' +
        '    ' + hi('kill -9 <pid>') + '   the signal nothing survives\n' +
        'Then face the room again:  ' + hi('./zombie') + '\n');
      exe(roomPath + '/zombie', '#!/bin/bash\n' +
        'bq-zombie wake\n' +
        'if ps aux | grep --quiet "\\[zombie\\]"; then\n' +
        '  echo "You hack the zombie apart - and it knits back together and RISES. No blade ends this thing."\n' +
        '  echo -e "It runs as a defunct PROCESS: find it ( ' + hi('ps aux') + ' ) and ' + hi('kill -9 <pid>') + '."\n' +
        '  let HP=HP-3; export HP; echo "(Its claws rake you: -3 HP, now $HP.)"\n' +
        '  if [ "$HP" -le 0 ]; then echo "The zombie drags you down. The dark claims you..."; unset I; unset HP; $SHELL; fi\n' +
        'else\n' +
        '  echo -e "' + hi('Its process reaped, the zombie crumbles to still dust. It does not rise again.') + '"\n' +
        puzzleReward('(kill -9: the signal nothing survives.)') +
        '  rm -f "$0"\nfi\n');
    }
    function trickSerpent(roomPath, floor, total) {                // a SYMLINK foe - sever the link, not the coil (ls -l / rm)
      add(roomPath + '/serpent', 'link', null, false, '.coil');    // serpent -> .coil (a symlink)
      exe(roomPath + '/.coil', '#!/bin/bash\n' +
        'echo "You strike the serpent\'s COIL - it constricts and FLINGS you back down the passage!"\n' +
        'let HP=HP-2; export HP\n  cd ..\n' +
        'echo "(Thrown from the room: -2 HP, now $HP. Chasing its coils is folly.)"\n' +
        'if [ "$HP" -le 0 ]; then echo "It crushes the breath from you. The dark claims you..."; unset I; unset HP; $SHELL; fi\n');
      file(roomPath + '/scroll.txt', 'A SYMLINK SERPENT coils here - but it is never quite where it seems.\n\n' +
        'It is a LINK, pointing at its coil elsewhere. ' + hi('ls -l serpent') + ' bares the trick\n' +
        '( serpent -> .coil ). Do NOT chase the coil ( ' + hi('./serpent') + ' flings you away ) -\n' +
        'SEVER THE LINK ITSELF:  ' + hi('rm serpent') + '\nThen be sure:  ' + hi('./serpent-bane') + '\n');
      exe(roomPath + '/serpent-bane', '#!/bin/bash\n' +
        'if [ -L serpent ]; then\n' +
        '  echo "The serpent still writhes - you struck its coils, not the LINK. ' + hi('rm serpent') + ' severs it (the link, not  .coil )."\n' +
        'else\n' +
        '  echo -e "' + hi('With the link severed, the Symlink Serpent unravels into nothing!') + '"\n' +
        puzzleReward('(rm a symlink removes the LINK itself, not its target - lstat.)') +
        '  rm -f "$0"\n  rm -f .coil\nfi\n');
    }

    // ── R60: a crafting station - combine reagents in the crucible ──────────
    // The crucible + smelt stay in this dead-end, but the two reagents are NOT
    // here - they are SCATTERED in nearby chambers the player passed (iron-shard
    // one room back, dragon-ember two rooms back), so the forge becomes a small
    // fetch quest teaching relative paths + cross-room `mv`. Placement is
    // deterministic (string ops, no rng) so seeded dungeons reproduce exactly.
    function addCrafting(roomPath, floor, total) {
      function up(p, n) { var parts = p.split('/'); return parts.slice(0, Math.max(2, parts.length - n)).join('/'); }
      var ironRoom = up(roomPath, 1);          // one room back (this floor's landing)
      var emberRoom = up(roomPath, 2);         // two rooms back
      file(roomPath + '/scroll.txt', 'A FORGE-SHRINE, cold but expectant. A stone CRUCIBLE squats at its heart -\n' +
        'but its reagents are GONE, scattered through the chambers you passed.\n\n' +
        'Hunt them down and carry BOTH into the crucible, then fire it:\n' +
        '    ' + hi('mv ../iron-shard crucible/') + '       (it lies one room back)\n' +
        '    ' + hi('mv ../../dragon-ember crucible/') + '    (it lies two rooms back)\n' +
        '    ' + hi('./smelt') + '\n\n' +
        'Lost? ' + hi('ls ..') + ' and ' + hi('ls ../..') + ' show what waits in those rooms.\n');
      dir(roomPath + '/crucible');
      file(ironRoom + '/iron-shard', 'A shard of star-iron, cold and impossibly heavy. (For the forge-shrine deeper in.)\n');
      file(emberRoom + '/dragon-ember', 'An ember that never cools, pulsing like a small heart. (For the forge-shrine deeper in.)\n');
      exe(roomPath + '/smelt', '#!/bin/bash\n' +
        'if [ -f crucible/iron-shard ] && [ -f crucible/dragon-ember ]; then\n' +
        '  echo "The crucible roars to life. Star-iron drinks the ember\'s fire..."\n' +
        '  echo -e "' + hi('A STARFORGED BLADE rises from the crucible! (3d6+2, +1 to hit)') + '"\n' +
        '  bq-equip weapon starforged-blade 3 6 2 1\n' +
        '  export I="starforged-blade,$I"\n' +
        '  bq-xp ' + scaleXp(30, floor) + '\n' +        // forging XP scales with dungeon floor
        '  bq-deed forge\n' +                           // R73: an assignment can require forging a blade

        '  rm -f crucible/iron-shard\n  rm -f crucible/dragon-ember\n  rm -f "$0"\n' +
        'else\n' +
        '  echo "The crucible sits cold. It wants BOTH reagents placed within - and they are not here yet."\n' +
        '  echo -e "  Fetch them from the nearby chambers:  ' + hi('mv ../iron-shard crucible/') + '   and   ' + hi('mv ../../dragon-ember crucible/') + ' , then ' + hi('./smelt') + '"\n' +
        'fi\n');
    }
    function addSpellstone(roomPath, floor) {
      var SPELLS = ['grep', 'find', 'sed', 'cut', 'chmod', 'su', 'ln', 'base64', 'sha256sum', 'sort', 'wc', 'tree', 'tail', 'head'];
      // R127: the rng pick is the PRIMARY spell (one draw, unchanged -> byte-identical);
      // the rest of the pool follows in fixed order (no extra rng) as fallbacks, so
      // bq-learn always finds an UNKNOWN spell to teach even if the player's class
      // already knows the primary.
      var primarySpell = rng.pick(SPELLS);
      var spellPool = [primarySpell].concat(SPELLS.filter(function (s) { return s !== primarySpell; }));
      exe(roomPath + '/spellstone', spellstoneScript(spellPool, floor));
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

    // ── R31: a multi-challenge TRIAL room ───────────────────────────────────
    // The room holds TWO sealed sub-vaults, each with a gem, and TWO guardians.
    // Each guardian, when beaten, unlocks ONE vault by a DIFFERENT means -- one
    // by handing you ownership ( chown ), one by admitting you to its guild
    // ( bq-join + group rwx ). You do not know which guardian opens which vault
    // until it falls, and no gem is reachable until its vault is unsealed, so
    // ALL the treasure needs ALL the trials. (Group bits in vfs.canAccess.)
    function trialRoom(roomPath, floor, total) {
      file(roomPath + '/scroll.txt', trialScroll(floor, total, roomNames_(roomPath), rng));
      var owner = 'sealwarden' + rng.range(10, 99), guild = 'sealguild' + rng.range(10, 99);
      var seals = [
        { folder: 'cache', dirLock: [owner, 0x1C0, null], unlock: 'bq-unlock chown cache' },         // 0700 -> chown opens it
        { folder: 'strongroom', dirLock: [owner, 0x038, guild], unlock: 'bq-join ' + guild }          // 0070 group rwx -> join opens it
      ];
      var t1 = pickTier(floor, total), t2 = Math.min(MONSTERS.length - 1, t1 + 1);   // two distinct foes
      [t1, t2].forEach(function (tier, k) {
        var sl = seals[k];
        dirLocked(roomPath + '/' + sl.folder, sl.dirLock[0], sl.dirLock[1], sl.dirLock[2]);
        var gem = rng.pick(GEMS);
        exe(roomPath + '/' + sl.folder + '/' + gem, treasureScript('a ' + gem + ' sealed in the ' + sl.folder, gem));
        var m = MONSTERS[tier], fn = slug(m[0]);
        var st = { ac: m[1], hp: m[2], th: m[3], dmg: Math.max(1, Math.round(m[4] * dmgScale)), xp: m[5] };
        exe(roomPath + '/' + fn, trialFoeScript(m[0], fn, st, sl.unlock, m[6]));
      });
    }
    function roomNames_(p) { return p.slice(p.lastIndexOf('/') + 1); }

    // ── R12: rift -> arena -> pit boss (an alternate victory) ───────────────
    function addPitBoss(roomPath, floors) {
      var rift = roomPath + '/rift';
      dir(rift);
      file(rift + '/scroll.txt', riftScroll());
      var arena = rift + '/arena';
      dir(arena);
      file(arena + '/scroll.txt', arenaScroll());
      exe(arena + '/pitboss', bossScript(floors, dmgScale));
    }
    // ── R21: a hidden shrine (found via ls -a) -> a secret/pacifist victory ──
    function addSecretShrine(roomPath, rng) {
      var shrine = roomPath + '/.shrine';
      dir(shrine);
      file(shrine + '/scroll.txt', shrineScroll());
      exe(shrine + '/commune', communeScript());
    }
    // ── R13-style RELAY/SPIRE puzzle (procedural) ───────────────────────────
    // A dead-end room becomes a spire: a `button` flips a hidden `.direction`
    // and RE-POINTS the `elevator` symlink between the ground `foyer` (down) and
    // the hidden `.deck` observation deck (up). The deck holds three base64
    // `fragment-*` files; decoded and concatenated IN ORDER they form a payload
    // whose sha256 the `assemble` script checks (the target hash is baked at
    // generation time via the sync `coreutils.sha256js`). Solving it grants a
    // gem. NOTE: the `foyer`/`.deck` sub-rooms are excluded from the self-test's
    // structural branch/fork counts (like vault/rift/.shrine).
    function addRelay(roomPath, floor, total) {
      file(roomPath + '/scroll.txt', relayScroll());                 // overwrite the generic dead-end scroll
      exe(roomPath + '/button', relayButtonScript());
      add(roomPath + '/elevator', 'link', null, false, 'foyer');     // points DOWN at the foyer to start
      dir(roomPath + '/foyer');
      file(roomPath + '/foyer/scroll.txt', relayFoyerScroll());
      var deck = roomPath + '/.deck';
      dir(deck);
      var phrase = relayPhrase(rng);                                 // 3 deterministic ASCII lines
      var target = NS.coreutils.sha256js(phrase.join(''));           // sha256 of the assembled payload
      for (var i = 0; i < phrase.length; i++) file(deck + '/fragment-' + (i + 1), btoa(phrase[i]) + '\n');
      file(deck + '/scroll.txt', relayDeckScroll());
      exe(deck + '/assemble', relayAssembleScript(target, rng.pick(GEMS), floor));
    }
    // ── R52: a chasing hunter's den (an OPT-IN relentless encounter) ───────
    // The room holds a sleeping `prowler`. Running it shows a warning + asks to
    // confirm; on yes it wakes the stalker (session.stalker) and launches a
    // background `&` pursuit loop (D1) that follows the player room-to-room and
    // strikes on its own. All the live logic is in the `bq-stalk` builtin.
    function addStalkerLair(roomPath, floor, total) {
      file(roomPath + '/scroll.txt', denScroll());
      var st = {
        ac: 13, hp: 14 + floor * 3, th: Math.min(7, 2 + Math.floor(floor / 2)),
        dmg: Math.max(3, Math.round(4 * dmgScale)), xp: 50 + floor * 20
      };
      exe(roomPath + '/prowler', stalkerLairScript(st));
    }

    // R40: a depth-weighted spawn band (like Rogue's lvl_mons + lev_add). The
    // band centres on the floor's difficulty, usually picks on-tier, sometimes
    // easier, rarely a notch harder - and a hard cap keeps end-game horrors off
    // the early floors.
    function pickTier(i, total) {
      var span = MONSTERS.length - 1;
      var center = (total <= 1) ? span : Math.round(((i - 1) / (total - 1)) * span);
      var t = center + rng.range(-3, 1);
      var cap = Math.min(span, center + 2);
      if (t > cap) t = cap;
      if (t < 0) t = 0;
      return t;
    }
    // R55: the stats a floor "favours". From the floor's centre monster tier
    // (the same band pickTier rolls around): AC to dodge its swings, Atk to land
    // yours, HP to weather a few hits, and a level to have grown into them.
    function recommend(floor) {
      var span = MONSTERS.length - 1;
      var tier = (floors <= 1) ? span : Math.round(((floor - 1) / (floors - 1)) * span);
      if (tier < 0) tier = 0; if (tier > span) tier = span;
      var m = MONSTERS[tier];        // [name, ac, hp, th, dmg, xp, type]
      return {
        lvl: Math.max(1, Math.round(tier / 3) + 1),
        ac: 11 + m[3],                                   // foe needs ~11+ to hit you
        atk: Math.max(0, m[1] - 18),                     // a mid roll + weapon connects
        hp: Math.max(10, Math.round(m[4] * dmgScale) * 3),
        foe: m[6]
      };
    }
    function addMonster(roomPath, i, total, mult) {
      var tier = pickTier(i, total);
      if ((mult || 1) > 1) tier = Math.min(MONSTERS.length - 1, tier + 2);   // R40: vault foes are a notch deadlier
      var m = MONSTERS[tier], name = monName(activeTheme, tier), type = m[6];                      // R33: fun name + Rogue (type)
      var st = {                                                            // R40 d20 stats straight from the tuned roster
        ac: m[1],
        hp: Math.max(2, Math.round(m[2] * (mult || 1))),
        th: m[3],
        dmg: Math.max(1, Math.round(m[4] * dmgScale * (mult || 1))),
        xp: Math.max(1, Math.round(m[5] * (mult || 1)))                     // R39: XP award on defeat
      };
      var reward = rng.chance(0.5) ? rng.pick(GEMS) : null;       // null reward => a gold drop (R34)
      // R112: ~1/3 of would-be GEM drops become a GEAR drop instead - DECIDED
      // deterministically (tier%3, no new rng draw) so the maze stays byte-identical;
      // the magic "plus" is computed at KILL time from the HP gap (see monsterScript).
      var gear = (reward && tier % 3 === 0) ? gearForTier(tier) : null;
      if (gear) reward = null;
      var goldAmt = Math.round((12 + rng.range(0, 16 + tier * 2)) * goldScale);   // R90 + user 2026-06-13: bigger drops so shop gear is reachable
      var fname = slug(name);
      var combat = monAbil ? monsterCombat(st, type) : null;   // R145: ability-driven combat (OFF -> null -> byte-identical script)
      exe(roomPath + '/' + fname, monsterScript(name, fname, st, reward, goldAmt, type, gear, combat));
    }
    function addPotion(roomPath) {
      var color = rng.pick(potionColors);
      exe(roomPath + '/' + color + '-potion', potionScript(color, potionMap[color]));
    }
    function addTreasure(roomPath, i) {
      if (rng.chance(0.4)) { exe(roomPath + '/gold', goldScript(Math.round(rng.range(25, 60 + i * 8) * goldScale))); }   // R34/R90 + 2026-06-13: bigger gold piles
      else { var g = rng.pick(GEMS); exe(roomPath + '/' + g, treasureScript(lootFlavor(g), g)); }   // R98: themed loot adjective (no new rng draw)
    }
    function addWeapon(roomPath) { var w = rng.pick(WEAPONS); exe(roomPath + '/' + w.n, weaponScript(w)); }
    function addArmor(roomPath) {
      if (rng.chance(0.3)) { var s = rng.pick(SHIELDS); exe(roomPath + '/' + s.n, shieldScript(s)); }
      else { var a = rng.pick(ARMORS); exe(roomPath + '/' + a.n, armorScript(a)); }
    }
  }

  // ── script templates (plain bash, run by the interpreter) ──────────────
  // R22: a dungeon is FLOORS of rooms. The entrance is Floor 1's landing.
  function entranceScroll(rng) {
    return 'You stand at the mouth of ' + activeTheme.blurb + '. No two delvings are alike.\n\n' +   // R81: themed opener
      'Your spells (type the ' + hi('highlighted') + ' part):\n' +
      '    ' + hi('ls') + '              look around the room\n' +
      '    ' + hi('cd <room>') + '       enter a room   ( ' + hi('cd ..') + '  goes back )\n' +
      '    ' + hi('cat scroll.txt') + '  read the scroll here\n' +
      '    ' + hi('./<thing>') + '       use a thing    ( with  ' + hi('ls -F') + ' , things end in * )\n\n' +
      'This is FLOOR 1. Several rooms open from this landing; ONE holds the\n' +
      'stairs down to the next floor, the rest are dead ends. Search them --\n' +
      ' ' + hi('cd') + '  into a room,  ' + hi('cd ..') + '  to return -- and descend, floor by floor.\n\n' +
      'Far below waits the Amulet of Bash. Take it, then carry it back to these\n' +
      ' stairs*  and climb out to win ( ' + hi('./stairs') + ' ). Some rooms hold a  hint  --\n' +
      'read it with  ' + hi('cat hint') + ' . Beware: the deeper you go, the deadlier the dark.\n\n' +
      'A  shop*  stands here. Run  ' + hi('./shop') + '  to buy and sell\n' +
      '(gold you loot is spent here). This entrance is safe. Wounded? Rest here\n' +
      '-- press Enter on an empty line to recover 1 HP a second, until whole.\n';
  }
  // A floor landing (Floor 2+). Identical in tone whether it is the true
  // descent or not, so the maze stays real (R25); it just frames the floor.
  function floorScroll(floor, total, rng, width) {
    return 'FLOOR ' + floor + ' of ' + total + ' -- ' + rng.pick(activeTheme.atmos) + '.\n' + rng.pick(activeTheme.sense) + '\n\n' +
      'Rooms open from this landing. One holds the stairs down to Floor ' + (floor + 1) + ';\n' +
      'the others end in cold stone. Search them ( ' + hi('cd') + '  in,  ' + hi('cd ..') + '  back), and\n' +
      'watch for a  hint  ( ' + hi('cat hint') + ' ) that may name the way down.\n';
  }
  function amuletRoomScroll(floor, total, name, rng) {
    return cap(name) + ' -- ' + rng.pick(activeTheme.atmos) + '.\n' + rng.pick(activeTheme.sense) + '\n\n' +
      'Floor ' + floor + ' of ' + total + ', the deepest dark. Your descent ends\n' +
      'here. The Amulet of Bash rests in the black: ' + hi('./amulet') + '  to take it,\n' +
      'then climb back to the entrance and  ' + hi('./stairs') + '  to escape.\n\n' +
      'But escape is not the only way out. A  rift  splits this floor\n' +
      '( ' + hi('cd rift') + ' ), and not every door here answers to a plain torch\n' +
      '( ' + hi('ls -a') + ' )...\n';
  }
  function deadEndScroll(floor, total, name, rng) {
    return cap(name) + ' -- ' + rng.pick(activeTheme.atmos) + '.\n' + rng.pick(activeTheme.sense) + '\n\n' +
      'Floor ' + floor + ' of ' + total + '. The room chokes shut here -- a wall of\n' +
      'fallen rock, no stairs down. Not the way. Back to the landing:  ' + hi('cd ..') + '\n' +
      themeVoice(floor);   // R98: a themed flavor line (empty for catacombs -> byte-identical)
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
      '  let AC=AC+2; export AC\n' +              // the amulet wards +2 AC while carried (recomputeAC keeps it)
      '  echo -e "' + hi('The Amulet of Bash wards you: +2 AC (now $AC).') + '"\n' +
      '  echo\n' +
      '  echo "Now retrace your steps ( ' + hi('cd ..') + ' , again and again ) to the entrance"\n' +
      '  echo "and run  ' + hi('./stairs') + '  to climb out and win."\n' +
      'fi\n' +
      'rm -f "$0"\n';                            // R35: the pedestal is bare once taken
  }
  // R36 d20 combat body, shared by generated monsters and the warden gate.
  // st = {ac, hp, th, dmg}. Each round: PC rolls d20 + ATK + weapon bonus vs
  // the foe's AC; on a hit, roll weapon damage off its HP pool. Then the foe
  // rolls d20 + its to-hit vs the PC's $AC. Attrition until one HP <= 0.
  // `victory` is the bash that runs the instant the foe drops (before return).
  function d20Body(name, st, victory, gameoverMsg, typeLabel, combat) {
    // ANSI colours (rendered by terminal.js SGR): green = your hits, red = the
    // foe's, cyan = the die, dim = misses, bold = the HP summary line.
    var GRN = '\\e[1;32m', RED = '\\e[1;31m', CYN = '\\e[36m', BCY = '\\e[1;36m', BMA = '\\e[1;35m', DIM = '\\e[2m', YEL = '\\e[1;33m', RST = '\\e[0m';
    // R145: the ability-driven combat layer. `combat` is null when Monster Abilities
    // mode is off -> dmgMod 0, ranged false, every expression below is BYTE-IDENTICAL
    // to the base script (so an OFF dungeon reproduces the old foe exactly).
    var dmgMod = (combat && combat.dmgMod) ? combat.dmgMod : 0;   // STR (melee) / DEX (ranged) folded into the foe's damage
    var ranged = !!(combat && combat.ranged);
    function fdmg() { return 'RANDOM % ' + st.dmg + ' + 1' + (dmgMod ? ' + ' + dmgMod : ''); }
    // R33: announce the foe's fun name with its (type) once, when the fight opens.
    var introVerb = ranged ? 'takes aim from across the chamber' : 'bars your way';
    var intro = typeLabel ? 'echo -e "' + DIM + 'A ' + name + ' (' + typeLabel + ') ' + introVerb + '.' + RST + '"\n' : '';
    // R145: a RANGED foe looses an opening volley before you can close to melee - a
    // DEX-flavoured first strike (reusing the archer feel as a generated foe).
    var volley = ranged ?
      'echo\n' +
      'echo -e "' + DIM + 'The ' + name + ' strikes from across the chamber before you can close...' + RST + '"\n' +
      'VROLL=$(( RANDOM % 20 + 1 ))\n' +
      'VWOUND=$(( ' + fdmg() + ' ))\n' +
      'if [ "$VROLL" = "20" ]; then VWOUND=$(( VWOUND * 2 )); fi\n' +
      'if [ "$VROLL" != "1" ] && [ "$(( VROLL + ' + st.th + ' ))" -ge "$AC" ]; then\n' +
      '  let HP=HP-VWOUND; export HP\n' +
      '  echo -e "  ' + RED + 'Its opening shot HITS for $VWOUND!' + RST + '  HP now $HP."\n' +
      '  if [ "$HP" -le 0 ]; then gameover; fi\n' +
      'else\n' +
      '  echo -e "  ' + DIM + 'Its opening shot goes wide as you close the distance.' + RST + '"\n' +
      'fi\n'
      : '';
    return '#!/bin/bash\n' +
      '# d20 combat (R36): you and the ' + name + ' trade attack rolls vs AC.\n' +
      'HPF=".hp-$(basename $0)"\n' +                         // R45: per-creature wound file, unique even if a room holds several foes
      'MHP=' + st.hp + '\n' +
      'if [ -f "$HPF" ]; then MHP=$(cat "$HPF"); fi\n' +     // R45: resume a foe you wounded then fled
      'WDICE=${WDICE:-1}; WSIDES=${WSIDES:-3}; WBONUS=${WBONUS:-0}; WHIT=${WHIT:-0}\n' +   // R37: equipped weapon (unarmed = 1d3)
      'BON=$(( ATK + WHIT ))\n' +
      'AUTO=0\n' +                                           // R47: auto-attack flag
      'ROUNDS=0\n' +                                         // D5: round counter (stalemate guard)
      'if [ -z "$MAXHP" ]; then MAXHP=$HP; export MAXHP; fi\n' +   // D5: only SEED MAXHP if unset - never bump it up from HP

      'bq-seen "' + (typeLabel || 'foe') + '" "' + name + '" ' + (st.dmg || 0) + '\n' +   // R32: record in the bestiary
      intro +
      'gameover() {\n  echo\n  echo -e "' + RED + gameoverMsg + RST + '"\n  unset I\n  unset HP\n  $SHELL\n}\n' +
      'fight() {\n' +
      '  ROUNDS=$(( ROUNDS + 1 ))\n' +                       // D5: a hard round-cap so a god-mode stalemate can never hang the recursion
      '  if [ "$ROUNDS" -gt 300 ]; then\n' +
      '    echo\n    echo -e "' + DIM + 'Neither of you can land a telling blow. You break off, spent.' + RST + '"\n' +
      '    echo -n "$MHP" > "$HPF"\n    return\n  fi\n' +
      '  echo -n "$MHP" > "$HPF"\n  bq-checkpoint\n' +       // R148: both sides' damage is on record, so a reload mid-fight plays like fleeing
      '  echo\n' +                                          // blank line: separate each round so the log scans
      '  echo -e "' + DIM + 'You ' + RST + GRN + 'HP $HP/$MAXHP' + RST + DIM + '  AC $AC  Atk +$BON' + RST + '     -     ' + DIM + cap(name) + ' ' + RST + RED + 'HP $MHP/' + st.hp + RST + DIM + '  AC ' + st.ac + '  Atk +' + st.th + RST + '"\n' +
      // R47: auto-attack -- once on, skip the prompt and keep swinging. R: a Ctrl+C
      // during the auto pause (bq-autowait) drops AUTO back to 0 -> round-by-round.
      '  if [ "$AUTO" = "1" ]; then\n' +
      '    echo -e "  ' + DIM + '(auto-attacking... Ctrl+C to stop)' + RST + '"\n' +
      '    bq-autowait || { AUTO=0; echo -e "  ' + YEL + 'Auto-attack stopped - back to round-by-round.' + RST + '"; }\n' +
      '  fi\n' +
      '  if [ "$AUTO" = "1" ]; then\n' +
      '    SWING=""\n' +
      '  else\n' +
      // R: typeable choices are coloured - [Enter] green, auto cyan, run red.
      '    echo -ne "Attack ' + name + '   ' + GRN + '[Enter]' + RST + ' = ${WEAPON:-unarmed}, \\e[1;36mauto' + RST + ' = autoattack, ' + RED + 'run' + RST + ' = flee: "\n' +
      '    read SWING\n' +
      '  fi\n' +
      // R45: RUN AWAY! -- fleeing provokes one free Attack of Opportunity
      '  case "$SWING" in\n' +
      '    run|RUN|Run|r|R|flee|Flee)\n' +
      '      AOO=$(( RANDOM % 20 + 1 ))\n' +
      '      if [ "$(( AOO + ' + st.th + ' ))" -ge $AC ]; then\n' +
      '        WOUND=$(( ' + fdmg() + ' ))\n' +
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
      '    auto|AUTO|Auto|a|A)\n' +                          // R47: flip auto on, then swing this round too
      '      AUTO=1\n' +
      '      echo -e "' + YEL + 'You settle into a relentless rhythm -- attacking until the ' + name + ' falls or you do.' + RST + '"\n' +
      '    ;;\n' +
      '  esac\n' +
      '  echo\n' +                                          // blank line: the prompt ends, the blows land
      '  ROLL=$(( RANDOM % 20 + 1 ))\n' +
      '  TOTAL=$(( ROLL + BON ))\n' +
      '  HIT=0; RN=0\n' +                                    // R37: roll the equipped weapon dice (WDICE d WSIDES + WBONUS)
      '  while [ "$RN" -lt "$WDICE" ]; do HIT=$(( HIT + RANDOM % WSIDES + 1 )); RN=$(( RN + 1 )); done\n' +
      '  HIT=$(( HIT + WBONUS + DMGBON ))\n' +
      '  if [ "$ROLL" = "20" ]; then\n' +                    // R: natural 20 = CRITICAL HIT (auto-hit, double damage)
      '    HIT=$(( HIT * 2 )); MHP=$(( MHP - HIT ))\n' +
      '    echo -e "  ' + YEL + 'CRITICAL HIT! You strike for $HIT' + RST + '   ' + DIM + '(natural 20)' + RST + '"\n' +
      '  elif [ "$ROLL" = "1" ]; then\n' +                   // R: natural 1 = automatic miss (fumble)
      '    echo -e "  ' + DIM + 'You fumble and miss   (natural 1)' + RST + '"\n' +
      '  elif [ "$TOTAL" -ge ' + st.ac + ' ]; then\n' +
      '    MHP=$(( MHP - HIT ))\n' +
      '    echo -e "  ' + GRN + 'You hit for $HIT' + RST + '   ' + DIM + '(d20=$ROLL +$BON = $TOTAL vs AC ' + st.ac + ')' + RST + '"\n' +
      '  else\n' +
      '    echo -e "  ' + DIM + 'You miss   (d20=$ROLL +$BON = $TOTAL vs AC ' + st.ac + ')' + RST + '"\n' +
      '  fi\n' +
      '  if [ "$MHP" -le 0 ]; then\n' +
      '    echo\n' +
      victory +
      '    rm -f "$HPF"\n' +                                 // R45: clear the wound memory on death
      '    return\n' +
      '  fi\n' +
      '  MROLL=$(( RANDOM % 20 + 1 ))\n' +
      '  MTOTAL=$(( MROLL + ' + st.th + ' ))\n' +
      '  WOUND=$(( ' + fdmg() + ' ))\n' +
      '  if [ "$MROLL" = "20" ]; then\n' +                   // foe crit
      '    WOUND=$(( WOUND * 2 )); let HP=HP-WOUND; export HP\n' +
      '    echo -e "  ' + RED + 'CRITICAL! The ' + name + ' hits you for $WOUND' + RST + '   ' + DIM + '(natural 20)' + RST + '"\n' +
      '    if [ "$HP" -le 0 ]; then gameover; return; fi\n' +
      '  elif [ "$MROLL" = "1" ]; then\n' +                  // foe fumble
      '    echo -e "  ' + DIM + 'The ' + name + ' fumbles and misses   (natural 1)' + RST + '"\n' +
      '  elif [ "$MTOTAL" -ge $AC ]; then\n' +
      '    let HP=HP-WOUND\n' +
      '    export HP\n' +
      '    echo -e "  ' + RED + 'The ' + name + ' hits you for $WOUND' + RST + '   ' + DIM + '(d20=$MROLL +' + st.th + ' = $MTOTAL vs AC $AC)' + RST + '"\n' +
      '    if [ "$HP" -le 0 ]; then gameover; return; fi\n' +
      '  else\n' +
      '    echo -e "  ' + DIM + 'The ' + name + ' misses   (d20=$MROLL +' + st.th + ' = $MTOTAL vs AC $AC)' + RST + '"\n' +
      '  fi\n' +
      '  fight\n' +
      '}\n' +
      volley +                                              // R145: ranged foes open with a volley (empty for melee/off)
      'fight\n';
  }
  // XP for NON-combat rewards (puzzles, crafting, relay, spellstone, magic
  // scroll) scales with dungeon FLOOR, so a deep solve is worth more than a
  // shallow one and the reward keeps pace with the steepening level curve.
  // Linear: floor 1 = base, +50% of base per floor deeper. Pure arithmetic (no
  // rng), so seeded dungeons are unaffected. (Combat XP already scales, by foe tier.)
  function scaleXp(base, floor) { return Math.round(base * (1 + (Math.max(1, floor || 1) - 1) * 0.5)); }
  // Leave a corpse where a foe died -- a plain TEXT file you  cat  to examine,
  // NOT the live combat script. (The old `mv name carcass` renamed the still-
  // runnable fight: `./carcass` would re-fight at full HP and re-farm XP + loot.)
  // `cat << 'CARC' > file` writes without the exec bit, so it is read-only lore.
  function corpse(file, desc) {
    return "    cat << 'CARC' > " + file + '\n' +
      desc + '\n' +
      'CARC\n';
  }
  // R112: pick a tier-appropriate gear drop (deterministic - no rng). Mostly a
  // weapon (the marquee drop); 1-in-5 armor, 1-in-5 shield. Slot stats come from
  // the base tables; the magic "plus" is added at KILL time (magicGearSpoils).
  function gearForTier(tier) {
    var p = tier % 5;
    if (p === 3) return { slot: 'armor', g: ARMORS[Math.min(ARMORS.length - 1, Math.floor(tier / 5))] };
    if (p === 4) return { slot: 'shield', g: SHIELDS[tier % SHIELDS.length] };
    return { slot: 'weapon', g: WEAPONS[Math.min(WEAPONS.length - 1, Math.floor(tier / 4))] };
  }
  // The gear drop's `spoils` body. The magic PLUS is computed at RUN time from the
  // HP GAP (the foe's HP pool vs your $MAXHP): a kill well above your weight class
  // yields a more magical item (+0..+3). The plus binds when you EQUIP it.
  function magicGearSpoils(foeName, gear, foeHp) {
    var g = gear.g, slot = gear.slot, nm = g.n.replace(/-/g, ' ');
    var verb = slot === 'weapon' ? 'Wield' : slot === 'armor' ? 'Wear' : 'Bear';
    var eq = slot === 'weapon'
      ? 'bq-equip weapon ' + g.n + ' ' + g.d + ' ' + g.s + ' $((' + g.b + '+PLUS)) $((' + g.h + '+PLUS))'
      : 'bq-equip ' + slot + ' ' + g.n + ' $((' + g.ac + '+PLUS))';
    return 'PLUS=0\n' +
      'if [ "${MAXHP:-10}" -gt 0 ]; then GAP=$(( ' + foeHp + ' * 100 / MAXHP )); if [ "$GAP" -ge 200 ]; then PLUS=3; elif [ "$GAP" -ge 120 ]; then PLUS=2; elif [ "$GAP" -ge 70 ]; then PLUS=1; fi; fi\n' +
      'NM="' + nm + '"; if [ "$PLUS" -gt 0 ]; then NM="+$PLUS ' + nm + '"; fi\n' +
      'if [ "$PLUS" -gt 0 ]; then bq-enchant ' + g.n + ' $PLUS; fi\n' +   // R129: the enchantment is REMEMBERED so a stowed drop keeps it
      'echo "The ' + foeName + ' was guarding a $NM!"\n' +
      'export I="' + g.n + ',$I"\n' +
      'echo -ne "' + verb + ' the $NM now, or stow it? (\\e[1;33m[Enter]\\e[0m=equip, \\e[1;33ms\\e[0m=stow): "\n' +
      'read A\n' +
      'case "$A" in\n' +
      '  s|S|stow|store|n|N|no) echo "You stow the $NM. ( ' + hi('equip ' + g.n) + ' later to wield it - its enchantment is kept.)" ;;\n' +
      '  *) ' + eq + '; echo "You ready the $NM." ;;\n' +
      'esac\n';
  }
  function monsterScript(name, fname, st, reward, goldAmt, type, gear, combat) {
    var spoils = gear
      ? magicGearSpoils(name, gear, st.hp)                        // R112: a magic gear drop (plus scales with the HP gap)
      : reward
      ? 'echo "You loot ' + reward + ' from the ' + name + '."\n' +   // dupes stack to sell (user 2026-06-13)
        'export I="' + reward + ',$I"\n'
      : 'let GOLD=GOLD+' + goldAmt + '\n' +                       // R34: gold drop
        'export GOLD\n' +
        'echo "You loot ' + goldAmt + ' gold from the ' + name + '. (Total: $GOLD gp.)"\n';
    var victory = '    echo "The ' + name + ' falls!"\n' +
      '    bq-xp ' + (st.xp || 1) + '\n' +       // R39: experience for the kill
      "    cat << 'EOF' > spoils\n" +
      '#!/bin/bash\n' +
      spoils +
      'rm -f "$0"\n' +                          // R35: the spoils vanish once collected
      'EOF\n' +
      '    chmod +x spoils\n' +
      corpse('carcass', 'Here lies the ' + name + ' (' + type + '), slain by your hand.\nNothing of the fight remains but cooling meat and the smell of iron.') +
      '    rm -f ' + fname + '\n' +              // R35: the live foe is gone; a carcass you can  cat  is left
      '    echo "It dropped something ( ' + hi('./spoils') + ' ); the carcass remains ( ' + hi('cat carcass') + ' )."\n';
    return d20Body(name, st, victory, 'The ' + name + ' lands the killing blow. The dark claims you...', type, combat);
  }
  // R89: a standalone respawn foe for the random-monster tick engine (game.js).
  // Centres the tier band on the room's FLOOR (deeper = deadlier), jittered +-1,
  // and returns plain DATA so game.js can plant it into the VFS. The d20 fight is
  // the same monsterScript every other foe uses (so it drops a carcass that can
  // re-haunt, gives XP/loot, flees with wounds, etc.). 1-in-4 it also guards a
  // LOCKED strongbox (owner-sealed) that only the Infiltrator can crack (R93).
  function respawnFoe(floorIdx, depth, seed, opts) {
    opts = opts || {};
    var rng = NS.rng.create((seed >>> 0) || 1);
    var span = MONSTERS.length - 1, dmgScale = opts.dmgScale || 1;
    var center = Math.round(span * Math.min(1, (floorIdx || 1) / Math.max(2, (depth || 7))));
    var tier = Math.min(span, Math.max(0, center + (rng.range(-1, 1))));     // mostly on-tier, +-1
    var m = MONSTERS[tier], name = monName(activeTheme, tier), type = m[6];
    var st = { ac: m[1], hp: Math.max(2, m[2]), th: m[3], dmg: Math.max(1, Math.round(m[4] * dmgScale)), xp: m[5] };
    var reward = rng.chance(0.5) ? rng.pick(GEMS) : null;
    var goldAmt = 5 + rng.range(0, 8 + tier);
    var fname = slug(name);
    var combat = opts.monsterAbilities ? monsterCombat(st, type) : null;   // R145: roaming respawns honour the mode too
    var foe = { name: name, fname: fname, type: type, tier: tier, script: monsterScript(name, fname, st, reward, goldAmt, type, null, combat) };
    if (rng.chance(0.25)) {
      var gem = rng.pick(GEMS);
      foe.locked = { name: 'strongbox', gem: gem,
        content: '#!/bin/bash\necho "You crack the sealed strongbox: a glittering ' + gem + '!"\nexport I="' + gem + ',$I"\nbq-xp ' + scaleXp(20, floorIdx) + '\nrm -f "$0"\n' };   // reward the steal (scales with floor)
    }
    return foe;
  }
  function potionScript(color, fx) {
    var name = fx[0], hp = fx[1], msg = fx[2], harm = fx[3];
    var item = color + '-potion';
    // drink-now branch (effect applied inline, then the flask is consumed)
    var drink = '    echo "' + msg + '"\n';
    if (hp !== 0) {
      // sign-based, NO parens: unquoted "(-5)" lexes as a subshell and breaks
      drink += '    let HP=HP' + (hp < 0 ? '-' + Math.abs(hp) : '+' + hp) + '\n    export HP\n    echo "HP is now $HP."\n';
      if (harm) {
        drink += '    if [ "$HP" -le 0 ]; then\n' +
          '      echo "The poison stops your heart. The dark claims you..."\n' +
          '      unset I\n      unset HP\n      $SHELL\n    fi\n' +
          // R58: a survived poison keeps gnawing - a short timed affliction.
          '    bq-afflict poison 3 2\n' +
          '    echo -e "\\e[2mThe venom lingers in your blood...\\e[0m"\n';
      }
    }
    drink += '    rm -f "$0"\n';                 // R35: a drunk potion is consumed
    // R41: take it INTO the pack (effect hidden until drunk) via bq-take, or drink now, or leave.
    return '#!/bin/bash\n' +
      'echo "A ' + color + ' potion rests here. Its draught is a mystery until tasted."\n' +
      'echo -ne "\\e[1;32m(d)rink\\e[0m it, \\e[1;36m(t)ake\\e[0m it for your pack, or \\e[1;31m(l)eave\\e[0m it? "\n' +
      'read A\n' +
      'case "$A" in\n' +
      '  d|D|drink|y|Y|yes)\n' +
      drink +
      '  ;;\n' +
      '  t|T|take)\n' +
      '    bq-take ' + item + ' ' + hp + ' ' + (harm ? 1 : 0) + ' "' + msg + '"\n' +
      '    rm -f "$0"\n' +                       // R35: it leaves the floor, now in your pack
      '  ;;\n' +
      '  *)\n    echo "You leave the ' + color + ' potion untouched."\n  ;;\n' +
      'esac\n';
  }
  // R59: the trap's MECHANISM file. Running it directly is unwise (it bites);
  // the actual per-tick wounding lives in game.js (the affliction engine reads
  // meta.trapOf). Disarm = rm it or chmod -x it - the tick checks the VFS.
  function trapFileScript(fname) {
    return '#!/bin/bash\n' +
      'echo "You prod the ' + fname + '. It flares angrily!"\n' +
      'let HP=HP-2\nexport HP\necho "HP is now $HP."\n' +
      'echo -e "Disarm it instead:  \\e[1;33mrm ' + fname + '\\e[0m  or  \\e[1;33mchmod -x ' + fname + '\\e[0m"\n' +
      'if [ "$HP" -le 0 ]; then echo "The trap stops your heart. The dark claims you..."; unset I; unset HP; $SHELL; fi\n';
  }
  // R58: a one-shot magic scroll. Consumed on reading (rm FIRST - the passage
  // scroll changes the cwd, after which "$0" would resolve in the wrong room).
  function magicScrollScript(kind, floor) {
    var fx = { mapping: 'Sigils blaze and a map sears itself into your mind.',
               passage: 'The world folds like parchment.',
               seeing: 'Your eyes prickle; hidden natures bare themselves.' }[kind];
    var verb = kind === 'passage' ? 'teleport' : kind === 'seeing' ? 'identify' : 'mapping';
    return '#!/bin/bash\n' +
      'echo "You unfurl the scroll-of-' + kind + '. ' + fx + '"\n' +
      'rm -f "$0"\n' +
      'bq-xp ' + scaleXp(15, floor) + '\n' +    // using a magic scroll earns XP (scales with floor; one-shot, consumed)
      'bq-scroll ' + verb + '\n';               // (xp before the effect: passage teleports, changing the room)
  }
  function treasureScript(flavor, item) {
    // user 2026-06-13: a duplicate is KEPT (stacked in the pack to sell), never
    // refused-and-deleted - so finding a second ruby is loot, not a dead pickup.
    return '#!/bin/bash\n' +
      'echo "You find ' + flavor + ' and pocket it."\n' +
      'export I="' + item + ',$I"\n' +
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
  // R37: a found weapon goes in the pack and ALWAYS asks equip-or-stow (user
  // 2026-06-13: no more silent auto-equip - you choose every time). [Enter]/e
  // equips, s stows; either way it stays in `$I` so `equip <name>` works later.
  function pickupScript(name, findLine, eq, verb) {
    // ALWAYS add to the pack (duplicates stack so you can sell the spare - user
    // 2026-06-13) and ALWAYS ask equip-or-stow (no silent auto-equip).
    var nm = name.replace(/-/g, ' ');
    return '#!/bin/bash\n' +
      'echo "' + findLine + '"\n' +
      'export I="' + name + ',$I"\n' +
      'echo -ne "' + verb + ' the ' + nm + ' now, or stow it? (\\e[1;33m[Enter]\\e[0m=equip, \\e[1;33ms\\e[0m=stow): "\n' +
      'read A\n' +
      'case "$A" in\n' +
      '  s|S|stow|store|n|N|no) echo "You stow the ' + nm + ' in your pack. (' + verb + ' it later:  ' + hi('equip ' + name) + ')" ;;\n' +
      '  *) ' + eq + ' ;;\n' +       // [Enter] or e/y/anything-else = equip
      'esac\n' +
      'rm -f "$0"\n';                            // R35
  }
  function weaponScript(w) {
    return pickupScript(w.n, 'You find a well-balanced ' + w.n.replace(/-/g, ' ') + '  (' + w.d + 'd' + w.s + ' damage).',
      'bq-equip weapon ' + w.n + ' ' + w.d + ' ' + w.s + ' ' + w.b + ' ' + w.h, 'Wield');
  }
  function armorScript(a) {
    return pickupScript(a.n, 'You find a suit of ' + a.n.replace(/-/g, ' ') + '  (+' + a.ac + ' AC).',
      'bq-equip armor ' + a.n + ' ' + a.ac, 'Wear');
  }
  function shieldScript(s) {
    return pickupScript(s.n, 'You find a ' + s.n.replace(/-/g, ' ') + '  (+' + s.ac + ' AC).',
      'bq-equip shield ' + s.n + ' ' + s.ac, 'Bear');
  }
  // R110: a human-readable bonus list for a magic item, and a pickup that adds it
  // to the pack and offers to don it ( equip <name>  routes it to its body slot ).
  function magicDesc(it) {
    var parts = [];
    ['str', 'dex', 'con', 'int', 'wis', 'cha'].forEach(function (a) { if (it[a]) parts.push('+' + it[a] + ' ' + a.toUpperCase()); });
    if (it.ac) parts.push('+' + it.ac + ' AC');
    if (it.save) parts.push('+' + it.save + ' saves');
    if (it.atk) parts.push('+' + it.atk + ' to hit');
    if (it.dmg) parts.push('+' + it.dmg + ' damage');
    return parts.join(', ');
  }
  function magicItemScript(it) {
    return pickupScript(it.n, 'You find a ' + it.n.replace(/-/g, ' ') + '  (' + magicDesc(it) + ').',
      'equip ' + it.n, 'Don');
  }
  // R30: a spellstone teaches one command (a "spell") when touched. R127: it is
  // handed the whole ordered pool so bq-learn teaches (and NAMES) the first spell
  // you do not already know - never a silent no-op.
  function spellstoneScript(pool, floor) {
    var spells = Array.isArray(pool) ? pool.join(' ') : pool;
    return '#!/bin/bash\n' +
      'echo "A rune-etched spellstone hums underfoot. As you touch it, knowledge floods in."\n' +
      'bq-learn ' + spells + '\n' +
      'bq-xp ' + scaleXp(20, floor) + '\n' +     // learning a spell is real growth (scales with floor; one-shot)
      'echo "The spellstone crumbles to dust, its lesson spent."\n' +
      'rm -f "$0"\n';                            // R35: the spellstone is consumed once used
  }
  // R24/R27: a warden guards a locked strongbox. Beating it surrenders the
  // username + password (bq-reveal); the strongbox itself is owned by that
  // user with mode 0700, so only after  su <user>  can you  ./strongbox .
  function wardenScript(guard, floor, total, dmgScale) {
    var st = { ac: 12, hp: 10, th: 2, dmg: Math.max(2, Math.round(3 * dmgScale)) };
    // R33: the gate-keeper is the "Chmod Warden"; its type stays `warden` (the
    // file, the su flow and the corpse text are unchanged).
    var victory = '    echo "The Chmod Warden falls, and with its last breath surrenders its secret."\n' +
      '    bq-xp 60\n' +                         // R39: a mini-boss is worth a good chunk of XP
      '    bq-reveal ' + guard + '\n' +
      corpse('carcass', 'Here lies the Chmod Warden, slain at its post.\nIts ring of keys is spent and its long watch is ended.') +
      '    rm -f chmod-warden\n';
    return d20Body('Chmod Warden', st, victory, 'The Chmod Warden cuts you down. The dark claims you...', 'warden');
  }
  // ── R41: the shopkeeper ─────────────────────────────────────────────────
  // A first-floor merchant. BUY items / spells (and the shop-only  find  and
  // sudo ), SELL backpack items for gold, all wired to the running $GOLD total
  // (R34). In Spell-Mastery dungeons it also sells the metamagic FEATS (R43)
  // and command HEIGHTENINGS (R42) the adventurer needs to compose commands.
  // The whole thing is plain bash run as a script, so it may freely use pipes /
  // command substitution that interactive input would have to buy first.
  // A merchant. Stock + buying + the TWO-column render all live in the bq-gear
  // builtin now (rotating left + live timer, non-rotating right - see
  // builtins.fixedWares). The bash is just the loop: stash the fixed wares,
  // redraw the table, read a choice. Any number buys (bq-gear validates);
  // s sells, q quits. It runs AS a script, so it may freely pipe / $() that
  // interactive input would have to buy first.
  function shopScript(rng, mastery, premium, full) {
    return '#!/bin/bash\n' +
      'echo -e "\\e[1;33mThe shopkeeper, a hooded figure behind a plank counter, looks you over.\\e[0m"\n' +
      'bq-gear fixed ' + (mastery ? '1' : '0') + ' ' + (premium ? '1' : '0') + ' ' + (full ? '1' : '0') + '\n' +   // R136: <mastery> <premium> <full> stock tier
      'while true; do\n' +
      '  echo\n' +
      '  bq-gear menu\n' +                                                // two columns: rotating (+ live timer) | non-rotating
      '  echo -e "  (\\e[1;33mS\\e[0m)ell an item from your pack   /   (\\e[1;33mQ\\e[0m)uit Shop"\n' +
      '  echo -e "  \\e[2mGold: $GOLD gp\\e[0m"\n' +
      '  echo -ne "  \\e[1;33mSelect Choice\\e[0m: "\n' +
      '  read CH\n' +
      '  case "$CH" in\n' +
      '    s|S) bq-sellmenu ;;\n' +                                       // R50: numbered sell submenu
      '    q|Q) echo "You step away from the counter."; break ;;\n' +
      '    "") ;;\n' +                                                    // Enter alone just redraws
      '    *) bq-gear buy "$CH" ;;\n' +                                   // any slot number buys; bq-gear shrugs at the rest
      '  esac\n' +
      'done\n';
  }
  // R111: the black market - the SAME shop machinery (bq-gear), but a premium +
  // FULL stock: the whole R110 magic-item catalog, premium (Totality-table) gear,
  // and spell tomes. `bq-gear fixed 0 1 1` = mastery off / premium on / full on.
  // session.blackMarketBought is shared, so a curio bought in one market room is
  // gone from every market room this delve (it is ALWAYS THE SAME SHOP).
  function blackMarketScript() {
    return '#!/bin/bash\n' +
      'echo -e "\\e[1;35mA black-market fence melts out of the shadows. \\"Coin for the finest curios,\\" it murmurs.\\e[0m"\n' +
      'bq-gear fixed 0 1 1\n' +                                           // premium + FULL magic catalog
      'while true; do\n' +
      '  echo\n' +
      '  bq-gear menu\n' +
      '  echo -e "  (\\e[1;33mS\\e[0m)ell an item from your pack   /   (\\e[1;33mQ\\e[0m)uit Market"\n' +
      '  echo -e "  \\e[2mGold: $GOLD gp\\e[0m"\n' +
      '  echo -ne "  \\e[1;33mSelect Choice\\e[0m: "\n' +
      '  read CH\n' +
      '  case "$CH" in\n' +
      '    s|S) bq-sellmenu ;;\n' +
      '    q|Q) echo "The fence fades back into the dark."; break ;;\n' +
      '    "") ;;\n' +
      '    *) bq-gear buy "$CH" ;;\n' +
      '  esac\n' +
      'done\n';
  }
  // R31: the trial room's scroll, and a guardian whose victory unlocks a vault.
  function trialScroll(floor, total, name, rng) {
    return cap(name) + ' -- a Trial Hall, ' + rng.pick(activeTheme.atmos) + '.\n' + rng.pick(activeTheme.sense) + '\n\n' +
      'Floor ' + floor + ' of ' + total + '. Two sealed vaults ( ' + hi('ls') + ' ) guard a gem\n' +
      'apiece, and two guardians keep them. Each guardian you best breaks ONE\n' +
      'seal -- by a different art: one yields ownership ( the vault becomes\n' +
      'yours), one admits you to its guild ( see  ' + hi('groups') + ' ). Until a seal breaks,\n' +
      ' ' + hi('cd') + '  into its vault is "Permission denied". Best BOTH to claim BOTH gems.\n' +
      themeVoice(floor);   // R98: a themed flavor line (empty for catacombs -> byte-identical)
  }
  function trialFoeScript(name, fname, st, unlockCmd, type) {
    var victory = '    echo "The ' + name + ' falls, and a seal it kept gives way!"\n' +
      '    bq-xp ' + (st.xp || 20) + '\n' +
      '    ' + unlockCmd + '\n' +
      corpse('remains-' + fname, 'Here lies the ' + name + ' (' + type + '), a trial-keeper undone.') +
      '    rm -f ' + fname + '\n' +
      '    echo "( ' + hi('cat remains-' + fname) + ' )"\n';
    return d20Body(name, st, victory, 'The ' + name + ' overcomes you. The dark claims you...', type);
  }
  // ── R12 pit boss + R21 secret shrine (alternate / secret victories) ──────
  function riftScroll() {
    return 'A RIFT splits the floor here, breathing heat from somewhere far below.\n\n' +
      'You came for the Amulet, and it is yours for the taking. But there is\n' +
      'another way to end this delve: descend into the rift, into the arena of\n' +
      'the PIT BOSS, and put the brute down. Win by escape, or win by slaughter.\n\n' +
      'Down you go:  ' + hi('cd arena') + '\n';
  }
  function arenaScroll() {
    return 'THE ARENA. A pit of cracked stone under a sky of rock. Something vast\n' +
      'shifts in the dark across from you -- the  pitboss* .\n\n' +
      'This is the hardest fight in the dungeon. Its fury GROWS every round, so\n' +
      'end it fast -- but every relic you carry saps its strength, so come laden.\n\n' +
      'Challenge it:  ' + hi('./pitboss') + '   (slay it to win, no Amulet needed.)\n';
  }
  function shrineScroll() {
    return 'A FORGOTTEN SHRINE, hidden from any plain torch. You found it only by\n' +
      'looking into the dark ( ' + hi('ls -a') + ' ).\n\n' +
      'No treasure rests here, no foe guards it -- only a worn stone and a deep\n' +
      'quiet. Some delvers escape with the Amulet; some slay the Pit Boss. A\n' +
      'rare few kneel here instead, and find a different kind of victory.\n\n' +
      'Kneel:  ' + hi('./commune') + '\n';
  }
  function communeScript() {
    return '#!/bin/bash\n' +
      'echo -e "\\e[1;33mYou kneel at the forgotten shrine and let the dungeon\'s weight fall away.\\e[0m"\n' +
      'echo "Neither escape nor slaughter -- only understanding. The catacombs release you."\n' +
      'bq-victory secret\n';
  }
  // ── R13-style relay/spire puzzle scrolls + scripts (procedural) ─────────
  function relayPhrase(rng) {                       // 3 deterministic ASCII lines -> the payload
    var a = ['ORBIT', 'AZIMUTH', 'VECTOR', 'APOGEE', 'PARALLAX', 'ZENITH', 'DECLINATION'];
    var b = ['relay', 'beacon', 'signal', 'uplink', 'lattice', 'transit'];
    return [
      rng.pick(a) + ' KEY ' + rng.range(10, 99) + '\n',
      rng.pick(b) + ' lock ' + rng.range(100, 999) + '\n',
      'seal catacombs ' + rng.range(1000, 9999) + '\n'
    ];
  }
  function relayScroll() {
    return 'A slender SPIRE punches up through the rock here, crowned by a dead relay\n' +
      'dish. At its foot waits an  elevator  -- but it only goes where it is pointed.\n\n' +
      'A  button  works the lift, flipping it between the ground  foyer  and the\n' +
      'observation deck far above:\n\n' +
      '    ' + hi('./button') + '       flip the lift (it rewrites a hidden  .direction )\n' +
      '    ' + hi('cd elevator') + '    ride it once it points UP\n\n' +
      'Peek at the wiring if you like:  ' + hi('ls -a') + '  shows the  .direction  marker,\n' +
      'and  ' + hi('ls -l') + '  shows where the elevator currently points.\n';
  }
  function relayFoyerScroll() {
    return 'The elevator FOYER. Bare rock at the bottom of the shaft -- nothing here\n' +
      'to plunder. Ride back up: leave ( ' + hi('cd ..') + ' ), flip the lift\n' +
      '( ' + hi('./button') + ' ), then  ' + hi('cd elevator') + ' .\n';
  }
  function relayDeckScroll() {
    return 'THE OBSERVATION DECK crowns the spire. The relay dish points at the dark\n' +
      'sky, its key shattered into three coded  fragments .\n\n' +
      'Decode each (they are scrambled in base64) and pour them IN ORDER into one\n' +
      ' payload . Use  >  to start the file, then  >>  to add to it:\n\n' +
      '    ' + hi('base64 -d fragment-1 > payload') + '\n' +
      '    ' + hi('base64 -d fragment-2 >> payload') + '\n' +
      '    ' + hi('base64 -d fragment-3 >> payload') + '\n\n' +
      'Then key the relay; it checks the payload fingerprint with sha256sum:\n\n' +
      '    ' + hi('./assemble') + '\n';
  }
  function relayButtonScript() {
    return '#!/bin/bash\n' +
      '# R13-style relay lift: flips a hidden .direction and RE-POINTS the elevator\n' +
      '# symlink (rm + ln -s) between the ground foyer (down) and the deck (up).\n' +
      'DIR=down\n' +
      '[ -f .direction ] && DIR=$(cat .direction)\n' +
      'if [ "$DIR" = "down" ]; then\n' +
      '  echo up > .direction\n' +
      '  rm -f elevator\n' +
      '  ln -s .deck elevator\n' +
      '  echo "The lift shudders and climbs. The elevator now opens on the OBSERVATION DECK."\n' +
      '  echo -e "Step in:  \\e[1;33mcd elevator\\e[0m"\n' +
      'else\n' +
      '  echo down > .direction\n' +
      '  rm -f elevator\n' +
      '  ln -s foyer elevator\n' +
      '  echo "The lift settles back to the ground foyer."\n' +
      'fi\n';
  }
  function relayAssembleScript(target, reward, floor) {
    return '#!/bin/bash\n' +
      'if grep --quiet ' + reward + ' <<< "$I"; then\n' +
      '  echo "The relay is already keyed; the ' + reward + ' it paid you is in your pack."\n' +
      '  exit 0\n' +
      'fi\n' +
      'if [ ! -e payload ]; then\n' +
      '  echo "The relay socket is empty. Assemble the three fragments first:"\n' +
      '  echo -e "    \\e[1;33mbase64 -d fragment-1 > payload\\e[0m"\n' +
      '  echo -e "    \\e[1;33mbase64 -d fragment-2 >> payload\\e[0m"\n' +
      '  echo -e "    \\e[1;33mbase64 -d fragment-3 >> payload\\e[0m"\n' +
      '  echo -e "Then key the relay:  \\e[1;33m./assemble\\e[0m"\n' +
      '  exit 1\n' +
      'fi\n' +
      'SUM=$(sha256sum payload)\n' +
      'case "$SUM" in\n' +
      '  ' + target + '*)\n' +
      '    echo "The fragments lock together and the relay blazes white."\n' +
      '    echo "A ' + reward + ' drops from the dish into your hand."\n' +
      '    export I="' + reward + ',$I"\n' +
      '    bq-xp ' + scaleXp(35, floor) + '\n' +         // relay XP scales with dungeon floor (like the puzzles)
      '    bq-deed relay\n' +                            // R73: an assignment can require the relay
      '    ;;\n' +
      '  *)\n' +
      '    echo "The relay rejects the payload -- the fingerprint is wrong."\n' +
      '    echo "Check the ORDER (1, then 2, then 3), and that you used  >  then  >> ."\n' +
      '    echo -e "Verify yourself:  \\e[1;33msha256sum payload\\e[0m"\n' +
      '    ;;\n' +
      'esac\n';
  }
  // ── R52: chasing-hunter den scroll + the `prowler` lair/combat script ───
  function denScroll() {
    return 'A reeking DEN, its floor matted with old fur and gnawed bone. Something\n' +
      'here does not sleep so much as WAIT.\n\n' +
      'A  prowler*  lies curled in the dark. Wake it and it will HUNT you without\n' +
      'rest -- padding from room to room after you, striking on its own. You can\n' +
      'flee, but only its death (or yours) ends the hunt.\n\n' +
      'Rouse it ONLY if you mean to:  ' + hi('./prowler') + '\n';
  }
  function stalkerLairScript(st) {
    return '#!/bin/bash\n' +
      '# R52: sleeping stalker. First run = warn + confirm + wake + launch the\n' +
      '# background pursuit loop; once awake, running it (wherever it has chased\n' +
      '# you) is the fight. All state + combat live in the bq-stalk builtin.\n' +
      'if bq-stalk active; then\n' +
      '  bq-stalk fight\n' +
      'else\n' +
      '  echo -e "\\e[1;31mTHE DEN OF A HUNTER.\\e[0m  Wake it and it hunts you without rest:"\n' +
      '  echo "it pads from room to room after you and strikes ON ITS OWN. You can flee,"\n' +
      '  echo "but only its death (or yours) ends the hunt -- not a fight you start and"\n' +
      '  echo "walk away from."\n' +
      '  echo -ne "  \\e[1;33mWake the hunter and begin the hunt? (y/N)\\e[0m: "\n' +
      '  read ANS\n' +
      '  case "$ANS" in\n' +
      '    y|Y|yes|YES)\n' +
      '      bq-stalk wake "Prowler" ' + st.ac + ' ' + st.hp + ' ' + st.th + ' ' + st.dmg + ' ' + st.xp + '\n' +
      '      echo -e "\\e[1;31mIt opens one eye. The hunt begins.\\e[0m  Run, or turn and fight ( \\e[1;33m./prowler\\e[0m )."\n' +
      '      while bq-stalk active; do sleep 4; bq-stalk hunt; done &\n' +
      '    ;;\n' +
      '    *) echo "You step back from the den. It settles. The hunt can wait." ;;\n' +
      '  esac\n' +
      'fi\n';
  }
  // R12: a multi-hit pit boss. Its RAGE (bonus damage) climbs each round (a real
  // `let` escalation), but its HP pool is sapped by every relic you carry
  // (bq-bossprep). Slaying it runs  bq-victory boss  - a second way to win, no
  // amulet needed. Modelled on d20Body, with the rage twist + the win trigger.
  function bossScript(floors, dmgScale) {
    var GRN = '\\e[1;32m', RED = '\\e[1;31m', CYN = '\\e[36m', BCY = '\\e[1;36m', BMA = '\\e[1;35m', DIM = '\\e[2m', YEL = '\\e[1;33m', RST = '\\e[0m';
    var base = 28 + floors * 4;
    var ac = 17, th = Math.min(8, 3 + Math.floor(floors / 3));
    var dmg = Math.max(3, Math.round(3 * dmgScale));
    var name = 'Kernel Panic';
    return '#!/bin/bash\n' +
      '# R12 pit boss: rage (damage) climbs each round; the relics you carry sap it.\n' +
      'bq-bossprep\n' +
      'HPF=".hp-$(basename $0)"\n' +
      'MHP=$(( ' + base + ' - BOSS_DEBUFF ))\n' +
      'if [ "$MHP" -lt 15 ]; then MHP=15; fi\n' +
      'BMAX=$MHP\n' +
      'if [ -f "$HPF" ]; then MHP=$(cat "$HPF"); fi\n' +
      'WDICE=${WDICE:-1}; WSIDES=${WSIDES:-3}; WBONUS=${WBONUS:-0}; WHIT=${WHIT:-0}\n' +
      'BON=$(( ATK + WHIT ))\n' +
      'RAGE=0\n' +
      'AUTO=0\n' +
      'if [ -z "$MAXHP" ]; then MAXHP=$HP; export MAXHP; fi\n' +
      'bq-seen "pit boss" "' + name + '" ' + (dmg + 6) + '\n' +
      'echo -e "' + DIM + 'The ' + name + ' (pit boss) heaves up from the rift. Its fury will only grow.' + RST + '"\n' +
      'gameover() {\n  echo\n  echo -e "' + RED + 'The ' + name + ' overwhelms you in the arena. The dark claims you...' + RST + '"\n  unset I\n  unset HP\n  $SHELL\n}\n' +
      'fight() {\n' +
      '  echo -n "$MHP" > "$HPF"\n  bq-checkpoint\n' +       // R148: a reload mid-fight keeps both sides' damage
      '  echo\n' +
      '  echo -e "' + DIM + 'You ' + RST + GRN + 'HP $HP/$MAXHP' + RST + DIM + '  AC $AC  Atk +$BON' + RST + '     -     ' + DIM + name + ' ' + RST + RED + 'HP $MHP/$BMAX' + RST + DIM + '  AC ' + ac + '  Atk +' + th + '  Rage +$RAGE' + RST + '"\n' +
      '  if [ "$AUTO" = "1" ]; then\n    echo -e "  ' + DIM + '(auto-attacking... Ctrl+C to stop)' + RST + '"\n    bq-autowait || { AUTO=0; echo -e "  ' + YEL + 'Auto-attack stopped - back to round-by-round.' + RST + '"; }\n  fi\n  if [ "$AUTO" = "1" ]; then\n    SWING=""\n  else\n' +
      '    echo -ne "Attack ' + name + '   ' + GRN + '[Enter]' + RST + ' = ${WEAPON:-unarmed}, ' + BCY + 'auto' + RST + ' = autoattack, ' + RED + 'run' + RST + ' = flee: "\n    read SWING\n  fi\n' +
      '  case "$SWING" in\n' +
      '    run|RUN|Run|r|R|flee|Flee)\n' +
      '      AOO=$(( RANDOM % 20 + 1 ))\n' +
      '      if [ "$(( AOO + ' + th + ' ))" -ge $AC ]; then\n        WOUND=$(( RANDOM % ' + dmg + ' + 1 + RAGE ))\n        let HP=HP-WOUND\n        export HP\n        echo -e "' + RED + 'You flee -- the ' + name + ' rakes you for $WOUND!' + RST + '  HP now $HP."\n        if [ "$HP" -le 0 ]; then gameover; return; fi\n      else\n        echo -e "' + DIM + 'You break from the arena; its claw just misses.' + RST + '"\n      fi\n' +
      '      echo -n "$MHP" > "$HPF"\n      echo -e "' + YEL + 'You retreat up the rift. The ' + name + ' still rages below.' + RST + '"\n      return\n    ;;\n' +
      '    auto|AUTO|Auto|a|A)\n      AUTO=1\n      echo -e "' + YEL + 'You commit to the kill -- trading blows until one of you falls.' + RST + '"\n    ;;\n' +
      '  esac\n' +
      '  echo\n  ROLL=$(( RANDOM % 20 + 1 ))\n  TOTAL=$(( ROLL + BON ))\n' +
      '  HIT=0; RN=0\n  while [ "$RN" -lt "$WDICE" ]; do HIT=$(( HIT + RANDOM % WSIDES + 1 )); RN=$(( RN + 1 )); done\n  HIT=$(( HIT + WBONUS + DMGBON ))\n' +
      '  if [ "$ROLL" = "20" ]; then\n    HIT=$(( HIT * 2 )); MHP=$(( MHP - HIT ))\n    echo -e "  ' + YEL + 'CRITICAL HIT! You strike for $HIT' + RST + '   ' + DIM + '(natural 20)' + RST + '"\n  elif [ "$ROLL" = "1" ]; then\n    echo -e "  ' + DIM + 'You fumble and miss   (natural 1)' + RST + '"\n  elif [ "$TOTAL" -ge ' + ac + ' ]; then\n    MHP=$(( MHP - HIT ))\n    echo -e "  ' + GRN + 'You hit for $HIT' + RST + '   ' + DIM + '(d20=$ROLL +$BON = $TOTAL vs AC ' + ac + ')' + RST + '"\n  else\n    echo -e "  ' + DIM + 'You miss   (d20=$ROLL +$BON = $TOTAL vs AC ' + ac + ')' + RST + '"\n  fi\n' +
      '  if [ "$MHP" -le 0 ]; then\n    echo\n    echo -e "' + YEL + 'The ' + name + ' shatters into static and is gone. The arena falls silent.' + RST + '"\n    bq-xp ' + (1500 + floors * 200) + '\n    rm -f "$HPF"\n' +
      corpse('carcass', 'Here lies the ' + name + ' (pit boss), undone in its own arena.\nThe rift it crawled from has sealed for good.') +
      '    rm -f pitboss\n    bq-victory boss\n    return\n  fi\n' +
      '  RAGE=$(( RAGE + 1 ))\n' +
      '  MROLL=$(( RANDOM % 20 + 1 ))\n  MTOTAL=$(( MROLL + ' + th + ' ))\n' +
      '  WOUND=$(( RANDOM % ' + dmg + ' + 1 + RAGE ))\n  if [ "$MROLL" = "20" ]; then\n    WOUND=$(( WOUND * 2 )); let HP=HP-WOUND; export HP\n    echo -e "  ' + RED + 'CRITICAL! The ' + name + ' hits you for $WOUND' + RST + '   ' + DIM + '(natural 20, rage +$RAGE)' + RST + '"\n    if [ "$HP" -le 0 ]; then gameover; return; fi\n  elif [ "$MROLL" = "1" ]; then\n    echo -e "  ' + DIM + 'The ' + name + ' fumbles and misses   (natural 1)' + RST + '"\n  elif [ "$MTOTAL" -ge $AC ]; then\n    let HP=HP-WOUND\n    export HP\n    echo -e "  ' + RED + 'The ' + name + ' hits you for $WOUND' + RST + '   ' + DIM + '(d20=$MROLL +' + th + ' = $MTOTAL vs AC $AC, rage +$RAGE)' + RST + '"\n    if [ "$HP" -le 0 ]; then gameover; return; fi\n  else\n    echo -e "  ' + DIM + 'The ' + name + ' misses   (d20=$MROLL +' + th + ' = $MTOTAL vs AC $AC)' + RST + '"\n  fi\n' +
      '  fight\n}\nfight\n';
  }
  function strongboxScript(reward, guard, floor) {
    return '#!/bin/bash\n' +
      'if grep --quiet ",' + reward + ',' + '" <<< ",$I,"; then\n' +   // whole-field match (R-fix)
      '  echo "The strongbox is bare -- you already took the ' + reward + '."\n' +
      'else\n' +
      '  echo "The strongbox knows the hand of ' + guard + ' and clicks open: a ' + reward + '!"\n' +
      '  export I="' + reward + ',$I"\n' +
      '  bq-xp ' + scaleXp(25, floor) + '\n' +   // reward learning the su/permission flow (scales with floor)
      'fi\n' +
      'rm -f "$0"\n';                            // R35: the emptied strongbox is gone
  }

  // WEAPONS/ARMORS/SHIELDS are exported so the shop's rotating-stock builtin
  // (R41, bq-gear) can draw from the same tables.
  // ── R44: Totality Mode ──────────────────────────────────────────────────
  // A new-game-plus that bursts the dungeon open into a small but believable
  // Ubuntu 24.04 filesystem. The original delve survives intact as ~/entrance
  // (the SAME generated content - monsters, shop, hints, treasure, amulet -
  // simply re-rooted under the home directory). The new goal: the Sword of
  // Root, locked in /root behind the permission model and guarded by the Red
  // Dragon Sudozar, Lord of Permissions. It is reached only by becoming root
  // ( sudo to read /etc/shadow, then su root ), tying the whole R24 perms
  // system into one finale.
  var TM_HOME = '/home/adventurer';
  // R44/R141: the pool of believable stash-room locations for TM's randomized
  // wares (sudo charm / shop / armory / scattered hoards). Module-scope so the
  // R141 death-relocation (`relocateTmSudo`) draws from the SAME pool as generation.
  var TM_STASH_PARENTS = ['/opt', '/usr/local', '/usr/share', '/usr/games', '/var/lib', '/var/cache', '/srv', '/mnt'];
  var TM_STASH_NAMES = ['toolshed', 'depot', 'cache', 'kit', 'quartermaster', 'armory', 'vault', 'lab', 'forge',
    'works', 'yard', 'crypt', 'hold', 'bunker', 'reliquary', 'stash', 'annex', 'cellar'];
  function totality(seed, opts) {
    opts = opts || {};
    activeTheme = THEMES[0];   // R81: Totality stays Ubuntu/catacombs-neutral, never a theme
    var rng = NS.rng.create((seed >>> 0) ^ 0x70741174);
    var entries = [];
    function add(p, type, content, exec, target, owner, mode) { entries.push({ path: p, type: type, content: content, exec: !!exec, target: target, owner: owner, mode: mode }); }
    function dir(p) { add(p, 'dir'); }
    function dirOwned(p, owner, mode) { add(p, 'dir', null, false, null, owner, mode); }
    function file(p, c) { add(p, 'file', c, false); }
    function fileOwned(p, c, owner, mode) { add(p, 'file', c, false, null, owner, mode); }
    function exe(p, c) { add(p, 'file', c, true); }
    function exeOwned(p, c, owner, mode) { add(p, 'file', c, true, null, owner, mode); }

    // 1) the re-rooted inner dungeon (the entire base game, intact)
    var base = generate(seed, opts);
    var FROM = '/entrance', TO = TM_HOME + '/entrance';
    function reroot(p) { return (p === FROM) ? TO : (p && p.indexOf(FROM + '/') === 0 ? TO + p.slice(FROM.length) : p); }
    base.entries.forEach(function (e) {
      entries.push({ path: reroot(e.path), type: e.type, content: e.content, exec: e.exec, target: e.target, owner: e.owner, mode: e.mode, group: e.group });
    });

    // 2) the Ubuntu 24.04 skeleton (dirs) + believable system files so that
    //    roaming the wider world turns up real content, not bare directories.
    ['/bin', '/sbin', '/lib', '/lib64', '/dev', '/proc', '/sys', '/run', '/mnt', '/media', '/srv', '/boot',
     '/usr', '/usr/bin', '/usr/sbin', '/usr/lib', '/usr/share', '/usr/local', '/usr/local/bin', '/usr/games',
     '/etc', '/etc/sudoers.d', '/var', '/var/log', '/var/lib', '/var/cache', '/var/mail', '/tmp', '/opt', '/home'].forEach(dir);
    dir(TM_HOME);
    file('/etc/os-release', 'PRETTY_NAME="Ubuntu 24.04 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nHOME_URL="https://www.ubuntu.com/"\n');
    file('/etc/hostname', 'catacombs\n');
    file('/etc/passwd', 'root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\nadventurer:x:1000:1000:Adventurer:' + TM_HOME + ':/bin/bash\n');
    file('/etc/hosts', '127.0.0.1\tlocalhost\n127.0.1.1\tcatacombs\n::1\tlocalhost ip6-localhost\n');
    file('/etc/fstab', '# <file system> <mount point> <type> <options> <dump> <pass>\n/dev/sda1 / ext4 errors=remount-ro 0 1\n');
    file('/etc/group', 'root:x:0:\nsudo:x:27:\nadventurer:x:1000:\n');
    file('/var/log/syslog', 'catacombs systemd[1]: Reached target Multi-User System.\ncatacombs sudo[666]: a vast wing-beat was logged near /root, then silence.\n');
    file('/var/log/auth.log', 'catacombs sshd[404]: Connection closed by the dark.\ncatacombs su[13]: FAILED su for root by adventurer\n');
    file('/usr/share/doc-README', 'The catacombs run on Ubuntu now. Everything is a file; you are a file.\n');
    file('/boot/grub-cfg', '# GRUB - boots the catacombs. Do not edit unless you ARE root.\n');
    file(TM_HOME + '/.bashrc', '# ~/.bashrc - sourced by interactive non-login shells\nexport PS1="\\u@\\h:\\w$ "\nalias ll="ls -alh"\n');
    file(TM_HOME + '/.profile', '# ~/.profile\nif [ -n "$BASH_VERSION" ]; then . ~/.bashrc; fi\n');
    file(TM_HOME + '/.bash_history', 'cd entrance\ncat /etc/motd\nsudo cat /etc/shadow\nsu root\ncd /root\n');
    file(TM_HOME + '/.bash_logout', '# ~/.bash_logout: executed when a login shell exits\n');
    file(TM_HOME + '/scroll.txt', tmHomeScroll());

    // 2b) fill the standard dirs with believable command binaries + config so the
    //     system reads like a real Ubuntu box, not a tree of empty folders. The
    //     "binaries" are empty exec files (running one is a harmless no-op; the
    //     real commands are the interpreter's builtins). NOTE: a /bin/bash file is
    //     safe - the interpreter resolves the $SHELL death-sentinel by NAME before
    //     ever touching the file (interpreter.js), so the game-over still fires.
    // user 2026-06-13: a TM "binary" must DO something. Each one delegates to the
    // bare command of the same name, so /bin/grep, /usr/bin/sort, /sbin/ip, etc.
    // actually run the real built-in/coreutil; a name with no implementation
    // (python3, vim, gcc...) reports "command not found" - never a silent no-op.
    // (The $SHELL death-sentinel is matched by the interpreter BEFORE file content,
    // so a path-run /bin/bash still resets; the bare `bash` invoked here does not.)
    // R142: a TM "binary" must give FEEDBACK, not silently no-op. A name with a real
    // builtin/coreutil DELEGATES when given args/input (so `/usr/bin/grep foo file`
    // works) but a BARE run (no args + no pipe, via the R142 `[ -t 0 ]` test) prints a
    // usage pointer; a name with NO implementation (python3/vim/gcc...) says so plainly.
    function binKnown(n) {
      return !!(NS.builtins && NS.builtins.table && NS.builtins.table[n]) ||
             !!(NS.coreutils && NS.coreutils.table && NS.coreutils.table[n]);
    }
    function binStub(n) {
      if (!binKnown(n)) {
        return '#!/bin/bash\necho "' + n + ': not installed in the catacombs - that program is just a husk here."\n';
      }
      return '#!/bin/bash\n' +
        'if [ "$#" -eq 0 ] && [ -t 0 ]; then\n' +
        '  echo "' + n + ': needs arguments or piped input - try  man ' + n + '  to see what it does."\n' +
        'else\n' +
        '  ' + n + ' "$@"\n' +
        'fi\n';
    }
    function bins(d, s) { s.split(' ').forEach(function (n) { exe(d + '/' + n, binStub(n)); }); }
    bins('/bin', 'bash sh dash cat ls cp mv rm mkdir rmdir ln chmod chown chgrp echo pwd grep egrep sed gzip gunzip tar dd df du ps kill sleep date hostname dmesg sync stty mount umount touch true false');
    bins('/usr/bin', 'awk find sort uniq wc head tail cut tr tee xargs less more vi vim nano python3 perl ruby node gcc g++ make cmake git ssh scp sftp curl wget rsync man whoami id env printenv top htop free file stat base64 sha256sum md5sum diff patch zip unzip jq tmux apt dpkg pip3 systemctl journalctl crontab sudo su passwd getent locale clear history');
    bins('/sbin', 'init fsck mkfs swapon reboot shutdown halt poweroff ifconfig route ip iptables sysctl modprobe lsmod fdisk parted blkid');
    bins('/usr/sbin', 'sshd cron rsyslogd useradd userdel usermod groupadd visudo service nginx named ntpd');
    bins('/lib', 'libc.so.6 libm.so.6 libpthread.so.0 libdl.so.2 librt.so.1 ld-linux-x86-64.so.2 libstdc++.so.6 libz.so.1');
    bins('/usr/lib', 'libssl.so.3 libcrypto.so.3 libcurl.so.4 libsqlite3.so.0 libreadline.so.8 libncurses.so.6');
    // more /etc config (the kind ls /etc should turn up), incl. a couple of subdirs
    file('/etc/resolv.conf', 'nameserver 127.0.0.53\noptions edns0 trust-ad\nsearch catacombs\n');
    file('/etc/sudoers', '# /etc/sudoers - edit with visudo\nDefaults env_reset\nroot ALL=(ALL:ALL) ALL\n%sudo ALL=(ALL:ALL) ALL\n');
    file('/etc/crontab', '# m h dom mon dow user  command\n17 *  * * * root  cd / && run-parts --report /etc/cron.hourly\n');
    file('/etc/profile', '# /etc/profile - system-wide shell startup\nexport PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"\n');
    file('/etc/bash.bashrc', '# /etc/bash.bashrc - system-wide bashrc\n[ -z "$PS1" ] && return\n');
    file('/etc/timezone', 'Etc/UTC\n');
    file('/etc/machine-id', 'cafebabedeadbeef0badc0ffeefacade\n');
    file('/etc/issue', 'Ubuntu 24.04 LTS \\n \\l\n');
    file('/etc/nsswitch.conf', 'passwd: files systemd\ngroup:  files systemd\nhosts:  files dns\n');
    file('/etc/shells', '/bin/sh\n/bin/bash\n/usr/bin/bash\n');
    dir('/etc/ssh'); file('/etc/ssh/sshd_config', 'Port 22\nPermitRootLogin no\nPasswordAuthentication yes\n');
    dir('/etc/apt'); file('/etc/apt/sources.list', 'deb http://archive.ubuntu.com/ubuntu noble main restricted universe multiverse\n');
    dir('/etc/network'); file('/etc/network/interfaces', 'auto lo\niface lo inet loopback\n');
    // /proc + /dev so even the kernel surfaces feel inhabited
    file('/proc/version', 'Linux version 6.8.0-catacombs (root@catacombs) (gcc 13.2.0) #1 SMP\n');
    file('/proc/cpuinfo', 'processor\t: 0\nmodel name\t: Spectral Core i7 @ 6.66GHz\ncpu cores\t: 8\n');
    file('/proc/meminfo', 'MemTotal:       16384000 kB\nMemFree:         8192000 kB\n');
    file('/proc/uptime', '66613.00 31337.00\n');
    file('/proc/mounts', '/dev/sda1 / ext4 rw,relatime 0 0\nproc /proc proc rw 0 0\n');
    bins('/dev', 'null zero full random urandom tty console sda sda1 sr0 loop0');   // device-node placeholders
    // a fuller /var + /boot
    file('/var/log/kern.log', 'catacombs kernel: [    0.000000] Booting the catacombs...\n');
    file('/var/log/dpkg.log', '2024-04-25 06:06:06 status installed bash:amd64 5.2.21-2ubuntu4\n');
    dir('/var/lib/dpkg'); file('/var/lib/dpkg/status', 'Package: bash\nStatus: install ok installed\nVersion: 5.2.21-2ubuntu4\n');
    bins('/boot', 'vmlinuz initrd.img System.map');
    dir('/usr/share/doc'); dir('/usr/share/man');
    file('/usr/share/doc-README', 'The catacombs run on Ubuntu now. Everything is a file; you are a file.\n');

    // 3) RANDOMIZED content scattered through the system (seed-driven, so every
    //    delve into TM differs): danger, hoards, a shop, an armory, and the sudo
    //    charm - all in random stash rooms, not fixed paths. This is what gives
    //    Totality Mode its replayability.
    var STASH_PARENTS = TM_STASH_PARENTS, STASH_NAMES = TM_STASH_NAMES;   // R141: module-scope pool (shared with relocateTmSudo)
    var usedRooms = {};
    function pickStash() {
      for (var t = 0; t < 60; t++) {
        var p = rng.pick(STASH_PARENTS) + '/' + rng.pick(STASH_NAMES);
        if (!usedRooms[p]) { usedRooms[p] = true; dir(p); return p; }
      }
      return null;
    }
    function tmMonster(roomPath) {
      var tier = MONSTERS.length - 1 - rng.range(0, 5);            // end-game band (top 6, tuned up)
      if (tier < 0) tier = 0;
      var m = MONSTERS[tier];
      var st = { ac: m[1] + 1, hp: Math.round(m[2] * 1.3), th: m[3] + 1, dmg: Math.max(2, Math.round(m[4] * 1.3)), xp: m[5] * 2 };
      var reward = rng.chance(0.5) ? rng.pick(GEMS) : null;
      exe(roomPath + '/' + slug(m[0]), monsterScript(m[0], slug(m[0]), st, reward, 15 + rng.range(0, 40), m[6]));
    }
    function tmLoot(roomPath) {
      var roll = rng.range(0, 3);
      if (roll === 0) { exe(roomPath + '/gold', goldScript(rng.range(40, 160))); }
      else if (roll === 1) { var g = rng.pick(GEMS); exe(roomPath + '/' + g, treasureScript('a flawless ' + g, g)); }
      else if (roll === 2) { var w = WEAPONS[rng.range(3, WEAPONS.length - 1)]; exe(roomPath + '/' + w.n, weaponScript(w)); }
      else { var a = ARMORS[rng.range(2, ARMORS.length - 1)]; exe(roomPath + '/' + a.n, armorScript(a)); }
    }

    // the sudo charm: a randomly-placed stash holds it (replayable location)
    var sudoRoom = pickStash();
    file(sudoRoom + '/scroll.txt', toolshedScroll());
    exe(sudoRoom + '/sudo', toolshedSudoScript());
    var sudoExe = sudoRoom + '/sudo';
    // a shop with end-game gear, and an armory with a guaranteed TM weapon/armor/shield
    var shopRoom = pickStash();
    file(shopRoom + '/scroll.txt', tmShopScroll());
    exe(shopRoom + '/shop', shopScript(rng, false, true, true));   // R136: premium + FULL (whole magic catalog + TM gear) - an end-game shop worth the gold
    var armRoom = pickStash();
    file(armRoom + '/scroll.txt', tmArmoryScroll());
    exe(armRoom + '/' + TM_WEAPON.n, weaponScript(TM_WEAPON));
    exe(armRoom + '/' + TM_ARMOR.n, armorScript(TM_ARMOR));
    exe(armRoom + '/' + TM_SHIELD.n, shieldScript(TM_SHIELD));
    // scattered danger + hoards
    var nStash = 5 + rng.range(0, 4);
    for (var si = 0; si < nStash; si++) {
      var rp = pickStash();
      if (!rp) break;
      file(rp + '/scroll.txt', tmStashScroll(rng));
      if (rng.chance(0.75)) tmMonster(rp);
      if (rng.chance(0.65)) tmLoot(rp);
    }

    // root's word of power (fixed - /etc/shadow IS always /etc/shadow, the lesson),
    // plus a breadcrumb in /etc/motd that names the random sudo stash this delve.
    var rootpw = 'permission-' + rng.range(1000, 9999);
    fileOwned('/etc/shadow', 'root:' + rootpw + ':20089:0:99999:7:::\ndaemon:*:20089:0:99999:7:::\nadventurer:!:20089:0:99999:7:::\n', 'root', 0x180);   // 0600: only root may read
    file('/etc/motd', tmMotd(sudoRoom));

    // 4) the finale: /root (0700) -> a randomly-named throne room -> Sudozar
    var throneName = rng.pick(['throne', 'sanctum', 'keep', 'demesne', 'innermost', 'holdfast']);
    var throneRoom = '/root/' + throneName;
    dirOwned('/root', 'root', 0x1C0);                                  // 0700
    fileOwned('/root/scroll.txt', rootScroll(throneName), 'root', 0x180);
    dirOwned(throneRoom, 'root', 0x1C0);
    fileOwned(throneRoom + '/scroll.txt', throneScroll(), 'root', 0x180);
    exeOwned(throneRoom + '/sudozar', sudozarScript(opts.dmgScale || 1), 'root', 0x1C0);
    // user 2026-06-13: the dragon's HOARD - apex relics + a king's ransom - is
    // WARDED while Sudozar lives (the `.dragon-ward` marker) and lies open only
    // AFTER it is slain (its victory rm's the ward). Owned by root, mode 0700.
    fileOwned(throneRoom + '/.dragon-ward', 'The hoard is warded by the living dragon.\n', 'root', 0x180);
    exeOwned(throneRoom + '/hoard', hoardScript(), 'root', 0x1C0);

    var users = {}; for (var u in base.meta.users) users[u] = base.meta.users[u];
    users.root = rootpw;

    return {
      entries: entries,
      meta: {
        totality: true, seed: (seed >>> 0), home: TM_HOME, homeRoom: TO,
        rootpw: rootpw, sword: 'sword-of-root',
        sudoRoom: sudoRoom, sudoExe: sudoExe, throneRoom: throneRoom, shopRoom: shopRoom, armRoom: armRoom,
        amuletPath: reroot(base.meta.amuletPath), users: users,
        gate: base.meta.gate ? { room: reroot(base.meta.gate.room), user: base.meta.gate.user, pw: base.meta.gate.pw, reward: base.meta.gate.reward } : null,
        inner: base.meta
      }
    };
  }
  // R141: a TM death reseeds the pristine world (the sudo charm back at its ORIGINAL
  // `home` stash), so the player could memorise it. After the reseed, relocate the
  // charm to a fresh stash room (different from `home`), rewrite the /etc/motd
  // breadcrumb to name it, and return the new room - so each respawn hides it anew.
  // `seed` varies per death (the game passes one), so the new room differs each time.
  // Pure relocation on the LIVE vfs; no effect outside Totality Mode.
  function relocateTmSudo(home, seed) {
    if (!home || !NS.vfs) return home;
    var rng = NS.rng.create((seed >>> 0) ^ 0x5A17D0);
    var nu = null;
    for (var t = 0; t < 80; t++) {
      var cand = rng.pick(TM_STASH_PARENTS) + '/' + rng.pick(TM_STASH_NAMES);
      if (cand !== home && !NS.vfs.exists(cand + '/sudo', { followFinal: true })) { nu = cand; break; }
    }
    if (!nu) return home;                                   // no fresh room found: leave it put
    NS.vfs.rm(home + '/sudo', { force: true });             // tear down the charm reseed just restored
    NS.vfs.rm(home + '/scroll.txt', { force: true });
    NS.vfs.rm(home, { force: true });                       // rmdir the now-empty home stash (no-op if not empty)
    NS.vfs.mkdirp(nu);                                      // plant it fresh in the new stash
    NS.vfs.writeFile(nu + '/scroll.txt', toolshedScroll(), { exec: false });
    NS.vfs.writeFile(nu + '/sudo', toolshedSudoScript(), { exec: true });
    NS.vfs.writeFile('/etc/motd', tmMotd(nu), { exec: false });   // re-point the breadcrumb
    return nu;
  }
  function tmHomeScroll() {
    return 'TOTALITY MODE\n\n' +
      'You escaped the catacombs -- and the walls of the world fell away with them.\n' +
      'You stand now in your HOME ( ' + hi('~') + ' = ' + TM_HOME + ' ), inside a whole living\n' +
      'system. Your old delve survives as a child of home:\n\n' +
      '    ' + hi('cd entrance') + '   the dungeon you know, every room intact\n' +
      '    ' + hi('cd /') + '         the root of the world, now UNSEALED\n\n' +
      'Roam it like any Linux box -- ' + hi('ls /') + ' , then dig through  /opt  /usr  /var\n' +
      ' /srv  for hoards, foes, a shop, and an armory. It is bigger and meaner\n' +
      'than the dungeon, so come well-armed; the gear up here is far finer.\n\n' +
      'YOUR QUEST: claim the  Sword of Root , locked in  /root , the lair of the\n' +
      'superuser. The door bars you ( ' + hi('cd /root') + '  is Permission denied ), for\n' +
      'only  root  may enter, and root is the Red Dragon  Sudozar , Lord of\n' +
      'Permissions.\n\n' +
      'To pass, you must BECOME root:\n\n' +
      '  1.  Find a  sudo  charm hidden somewhere in the system. The last admin\n' +
      '      left one behind -- read  ' + hi('cat /etc/motd') + '  to learn where. Run it.\n' +
      '  2.  ' + hi('sudo cat /etc/shadow') + '  to read root\'s word of power.\n' +
      '  3.  ' + hi('su root') + '  with that word, then  ' + hi('cd /root') + '  and slay Sudozar.\n';
  }
  function tmMotd(sudoRoom) {
    return '#######################################################\n' +
      '#  catacombs  -  Ubuntu 24.04 LTS                      #\n' +
      '#######################################################\n\n' +
      'Last sysadmin notes (this login was lost to the dark):\n\n' +
      ' * The Sword of Root is sealed in  /root . Only root may enter.\n' +
      ' * I left a spare  sudo  charm in  ' + sudoRoom + ' .  Run it ( ' + hi('./sudo') + ' ).\n' +
      ' * root\'s password is written in  /etc/shadow  -- sudo can read it.\n' +
      ' * Then:  su root ,  cd /root , and may the kernel keep you.\n';
  }
  function tmShopScroll() {
    return 'A back-alley SHOP, half data-centre and half pawn-shop, its racks heavy\n' +
      'with second-hand gear far finer than anything in the dungeon below.\n\n' +
      'Trade here:  ' + hi('./shop') + '   (spend the gold you plunder up here).\n';
  }
  function tmArmoryScroll() {
    return 'An ARMORY, left by adventurers who never made it to /root. Take what you\n' +
      'can carry -- you will need every edge against Sudozar.\n\n' +
      'Look:  ' + hi('ls') + ' , then lift a piece:  ' + hi('./<name>') + ' .\n';
  }
  function tmStashScroll(rng) {
    return 'A ' + rng.pick(['storeroom', 'cache', 'side-vault', 'maintenance bay', 'supply closet', 'sub-level', 'disused lab']) +
      ' off the main path, ' + rng.pick(activeTheme.atmos) + '. ' + rng.pick(activeTheme.sense) + '\n\n' +
      'See what is here:  ' + hi('ls') + '\n';
  }
  function toolshedScroll() {
    return 'A cramped stash off the main path, reeking of oil and cold iron. Some\n' +
      'administrator left their tools here in a great hurry.\n\n' +
      'Among the clutter rests a  sudo  charm. Take it:  ' + hi('./sudo') + '\n' +
      'With it you may run a single command as root at a time ( ' + hi('sudo <command>') + ' ).\n';
  }
  function toolshedSudoScript() {
    return '#!/bin/bash\n' +
      'echo "You pocket the brass sudoers token, still warm from another hand."\n' +
      'bq-sudoer\n' +
      'echo -e "Try it on what only root may read:  \\e[1;33msudo cat /etc/shadow\\e[0m"\n' +
      'rm -f "$0"\n';
  }
  function rootScroll(throneName) {
    return 'THE LAIR OF ROOT. You stand where only the superuser may stand.\n\n' +
      'The air is hot and stinks of sulphur. Ahead, the  ' + throneName + '  glows red.\n' +
      'Go on:  ' + hi('cd ' + throneName) + '\n';
  }
  function throneScroll() {
    return 'THE THRONE OF PERMISSIONS. Coiled upon a mountain of revoked keys sits\n' +
      'the Red Dragon  sudozar* , Lord of Permissions. In one claw it pins the\n' +
      'shining  Sword of Root .\n\n' +
      'This is the last fight. Sudozar rages hotter every round, so end it fast.\n\n' +
      'Draw steel:  ' + hi('./sudozar') + '   (type  ' + hi('auto') + '  to commit to the kill).\n';
  }
  // The Red Dragon Sudozar - the R44 finale boss. Modelled on the R12 pit boss
  // (escalating RAGE), but its victory grants the Sword of Root and fires the
  // 'totality' ending. It owns /root, so you must be root to even reach it.
  // user 2026-06-13: the dragon-hoard - apex TM relics + a huge gold payout. It
  // WARDS itself (a flame-gout, -3 HP) while `.dragon-ward` exists, and only pays
  // out once Sudozar is slain (its victory removes the ward).
  function hoardScript() {
    return '#!/bin/bash\n' +
      'if [ -f .dragon-ward ]; then\n' +
      '  echo "Sudozar coils over its hoard, alive and watchful - you will not lift a coin while it breathes."\n' +
      '  echo -e "Slay it first:  \\e[1;33m./sudozar\\e[0m"\n' +
      '  let HP=HP-3; export HP; echo "(A warning gout of flame catches you: -3 HP, now $HP.)"\n' +
      '  if [ "$HP" -le 0 ]; then echo "The dragonfire takes you. The dark claims you..."; unset I; unset HP; $SHELL; fi\n' +
      'else\n' +
      '  echo -e "\\e[1;33mThe dragon-hoard lies open: a king\'s ransom in gold and three apex relics!\\e[0m"\n' +
      '  let GOLD=GOLD+3000; export GOLD\n' +
      '  export I="runesteel-greatsword,mithril-plate,aegis,$I"\n' +
      '  bq-equip weapon runesteel-greatsword 5 6 3 2\n' +
      '  bq-equip armor mithril-plate 10\n' +
      '  bq-equip shield aegis 3\n' +
      '  bq-xp 2000\n' +
      '  echo "You take the Runesteel Greatsword, the Mithril Plate, and the Aegis, and rake up 3000 gold. (Total: $GOLD gp.)"\n' +
      '  rm -f "$0"\n' +
      'fi\n';
  }
  function sudozarScript(dmgScale) {
    var GRN = '\\e[1;32m', RED = '\\e[1;31m', CYN = '\\e[36m', BCY = '\\e[1;36m', BMA = '\\e[1;35m', DIM = '\\e[2m', YEL = '\\e[1;33m', RST = '\\e[0m';
    var name = 'Sudozar', ac = 20, th = 9, dmg = Math.max(5, Math.round(6 * (dmgScale || 1))), hp = 140;
    return '#!/bin/bash\n' +
      '# R44 finale: the Red Dragon Sudozar, Lord of Permissions. Rage climbs each round.\n' +
      'HPF=".hp-$(basename $0)"\n' +
      'MHP=' + hp + '\n' +
      'BMAX=$MHP\n' +
      'if [ -f "$HPF" ]; then MHP=$(cat "$HPF"); fi\n' +
      'WDICE=${WDICE:-1}; WSIDES=${WSIDES:-3}; WBONUS=${WBONUS:-0}; WHIT=${WHIT:-0}\n' +
      'BON=$(( ATK + WHIT ))\n' +
      'RAGE=0\n' +
      'AUTO=0\n' +
      'if [ -z "$MAXHP" ]; then MAXHP=$HP; export MAXHP; fi\n' +
      'bq-seen "red dragon" "' + name + '" ' + (dmg + 8) + '\n' +
      'echo -e "' + DIM + 'The Red Dragon ' + name + ' (Lord of Permissions) uncoils, wings spread. Its fury will only grow.' + RST + '"\n' +
      'gameover() {\n  echo\n  echo -e "' + RED + name + ' burns you to ash upon the throne. The dark claims you...' + RST + '"\n  unset I\n  unset HP\n  $SHELL\n}\n' +
      'fight() {\n' +
      '  echo -n "$MHP" > "$HPF"\n  bq-checkpoint\n' +       // R148: a reload mid-fight keeps both sides' damage
      '  echo\n' +
      '  echo -e "' + DIM + 'You ' + RST + GRN + 'HP $HP/$MAXHP' + RST + DIM + '  AC $AC  Atk +$BON' + RST + '     -     ' + DIM + name + ' ' + RST + RED + 'HP $MHP/$BMAX' + RST + DIM + '  AC ' + ac + '  Atk +' + th + '  Rage +$RAGE' + RST + '"\n' +
      '  if [ "$AUTO" = "1" ]; then\n    echo -e "  ' + DIM + '(auto-attacking... Ctrl+C to stop)' + RST + '"\n    bq-autowait || { AUTO=0; echo -e "  ' + YEL + 'Auto-attack stopped - back to round-by-round.' + RST + '"; }\n  fi\n  if [ "$AUTO" = "1" ]; then\n    SWING=""\n  else\n' +
      '    echo -ne "Attack ' + name + '   ' + GRN + '[Enter]' + RST + ' = ${WEAPON:-unarmed}, ' + BCY + 'auto' + RST + ' = autoattack, ' + RED + 'run' + RST + ' = flee: "\n    read SWING\n  fi\n' +
      '  case "$SWING" in\n' +
      '    run|RUN|Run|r|R|flee|Flee)\n' +
      '      AOO=$(( RANDOM % 20 + 1 ))\n' +
      '      if [ "$(( AOO + ' + th + ' ))" -ge $AC ]; then\n        WOUND=$(( RANDOM % ' + dmg + ' + 1 + RAGE ))\n        let HP=HP-WOUND\n        export HP\n        echo -e "' + RED + 'You turn to flee -- ' + name + ' rakes you for $WOUND!' + RST + '  HP now $HP."\n        if [ "$HP" -le 0 ]; then gameover; return; fi\n      else\n        echo -e "' + DIM + 'You scramble back; its claw just misses.' + RST + '"\n      fi\n' +
      '      echo -n "$MHP" > "$HPF"\n      echo -e "' + YEL + 'You retreat from the throne. ' + name + ' still coils over the Sword.' + RST + '"\n      return\n    ;;\n' +
      '    auto|AUTO|Auto|a|A)\n      AUTO=1\n      echo -e "' + YEL + 'You commit to the kill -- trading blows until one of you falls.' + RST + '"\n    ;;\n' +
      '  esac\n' +
      '  echo\n  ROLL=$(( RANDOM % 20 + 1 ))\n  TOTAL=$(( ROLL + BON ))\n' +
      '  HIT=0; RN=0\n  while [ "$RN" -lt "$WDICE" ]; do HIT=$(( HIT + RANDOM % WSIDES + 1 )); RN=$(( RN + 1 )); done\n  HIT=$(( HIT + WBONUS + DMGBON ))\n' +
      '  if [ "$ROLL" = "20" ]; then\n    HIT=$(( HIT * 2 )); MHP=$(( MHP - HIT ))\n    echo -e "  ' + YEL + 'CRITICAL HIT! You strike for $HIT' + RST + '   ' + DIM + '(natural 20)' + RST + '"\n  elif [ "$ROLL" = "1" ]; then\n    echo -e "  ' + DIM + 'You fumble and miss   (natural 1)' + RST + '"\n  elif [ "$TOTAL" -ge ' + ac + ' ]; then\n    MHP=$(( MHP - HIT ))\n    echo -e "  ' + GRN + 'You hit for $HIT' + RST + '   ' + DIM + '(d20=$ROLL +$BON = $TOTAL vs AC ' + ac + ')' + RST + '"\n  else\n    echo -e "  ' + DIM + 'You miss   (d20=$ROLL +$BON = $TOTAL vs AC ' + ac + ')' + RST + '"\n  fi\n' +
      '  if [ "$MHP" -le 0 ]; then\n    echo\n    echo -e "' + YEL + name + ' shudders, its scales going dark. The Lord of Permissions is overthrown.' + RST + '"\n    bq-xp 5000\n    rm -f "$HPF"\n' +
      '    if grep --quiet sword-of-root <<< "$I"; then :; else export I="sword-of-root,$I"; fi\n' +
      '    echo -e "' + YEL + 'You prise the  Sword of Root  free of its claw. The whole system answers to you now.' + RST + '"\n' +
      '    rm -f .dragon-ward\n' +              // user 2026-06-13: the wards die with the dragon - its hoard lies open
      '    echo -e "' + YEL + 'Its wards gutter out. The dragon-hoard lies open behind the throne ( ' + RST + '\\e[1;33m./hoard\\e[0m' + YEL + ' ).' + RST + '"\n' +
      corpse('carcass', 'Here lies the Red Dragon ' + name + ' (Lord of Permissions),\nundone upon its own throne. The Sword of Root has changed hands.') +
      '    rm -f sudozar\n    bq-victory totality\n    return\n  fi\n' +
      '  RAGE=$(( RAGE + 1 ))\n' +
      '  MROLL=$(( RANDOM % 20 + 1 ))\n  MTOTAL=$(( MROLL + ' + th + ' ))\n' +
      '  WOUND=$(( RANDOM % ' + dmg + ' + 1 + RAGE ))\n  if [ "$MROLL" = "20" ]; then\n    WOUND=$(( WOUND * 2 )); let HP=HP-WOUND; export HP\n    echo -e "  ' + RED + 'CRITICAL! ' + name + ' hits you for $WOUND' + RST + '   ' + DIM + '(natural 20, rage +$RAGE)' + RST + '"\n    if [ "$HP" -le 0 ]; then gameover; return; fi\n  elif [ "$MROLL" = "1" ]; then\n    echo -e "  ' + DIM + name + ' fumbles and misses   (natural 1)' + RST + '"\n  elif [ "$MTOTAL" -ge $AC ]; then\n    let HP=HP-WOUND\n    export HP\n    echo -e "  ' + RED + name + ' hits you for $WOUND' + RST + '   ' + DIM + '(d20=$MROLL +' + th + ' = $MTOTAL vs AC $AC, rage +$RAGE)' + RST + '"\n    if [ "$HP" -le 0 ]; then gameover; return; fi\n  else\n    echo -e "  ' + DIM + name + ' misses   (d20=$MROLL +' + th + ' = $MTOTAL vs AC $AC)' + RST + '"\n  fi\n' +
      '  fight\n}\nfight\n';
  }

  // ── R104: Boss Rush - the themed bosses, back-to-back, no maze ───────────
  // A linear chain of arenas (one per theme), each holding that realm's apex
  // foe with escalating stats. You descend ( cd ) from champion to champion;
  // beating one heals you and points at the next; the last fires the 'bossrush'
  // win. game.js gives the delver a champion's loadout so it is a pure fight.
  function pad2(n) { return ('0' + n).slice(-2); }
  function bossRushFoe(name, type, st, last, nextArena) {
    var GRN = '\\e[1;32m', YEL = '\\e[1;33m', RST = '\\e[0m';
    var victory = '    echo "The ' + name + ' falls!"\n' +
      '    bq-xp ' + (st.xp || 200) + '\n' +
      (last
        ? '    echo -e "' + GRN + '================  THE GAUNTLET IS WON  ================' + RST + '"\n    bq-victory bossrush\n'
        : '    let HP=HP+45; if [ "$HP" -gt "$MAXHP" ]; then HP=$MAXHP; fi; export HP\n' +   // a second wind between champions
          '    echo -e "You catch your breath (+45 HP, now $HP). One champion down -- descend: ' + YEL + 'cd ' + nextArena + RST + '"\n') +
      corpse('carcass-' + slug(name), 'Here lies the ' + name + ' (' + type + '), a gauntlet champion undone.') +
      '    rm -f ' + slug(name) + '\n';
    return d20Body(name, st, victory, 'The ' + name + ' lays you low. The gauntlet has beaten you...', type);
  }
  function bossRush(seed) {
    activeTheme = THEMES[0];                     // reset; each arena names its boss from its own theme
    var entries = [];
    function add(p, t, c, x) { entries.push({ path: p, type: t, content: (c == null ? undefined : c), exec: !!x }); }
    add('/entrance', 'dir');
    var arenas = THEMES.length;                  // one per theme
    add('/entrance/scroll.txt', 'file',
      'THE GAUNTLET.\n\nNo maze. No amulet. No mercy. ' + arenas + ' realms, ' + arenas + ' champions,\n' +
      'one after another, each deadlier than the last. Beat one and you catch a\n' +
      'second wind before the next. Fall once and the run is over.\n\n' +
      'Descend:  ' + hi('cd arena-01') + '   ( ' + hi('status') + '  shows your champion\'s loadout.)\n');
    var path = '/entrance';
    for (var idx = 0; idx < arenas; idx++) {
      var th = THEMES[idx];
      var arena = 'arena-' + pad2(idx + 1);
      path = path + '/' + arena;
      add(path, 'dir');
      var topTier = MONSTERS.length - 1;
      var nm = (th.mon && th.mon.length) ? th.mon[topTier % th.mon.length] : MONSTERS[topTier][0];
      var type = MONSTERS[topTier][6];
      var last = (idx === arenas - 1);
      var next = last ? null : ('arena-' + pad2(idx + 2));
      var st = { ac: 16 + Math.floor(idx / 3), hp: 22 + idx * 7, th: 6 + Math.floor(idx / 3), dmg: 7 + Math.floor(idx / 2), xp: 350 + idx * 150 };
      var atm = th.atmos || ATMOS;
      add(path + '/scroll.txt', 'file',
        'ARENA ' + (idx + 1) + ' of ' + arenas + ' -- ' + th.name + '. ' + atm[idx % atm.length] + '.\n\n' +
        'The realm fields its champion: the ' + nm + ' (' + type + ').\n' +
        'Draw steel:  ' + hi('./' + slug(nm)) + '   (' + hi('auto') + '  commits to the kill.)\n' +
        (last ? '\nThis is the last of them. End it, and the gauntlet is yours.\n' : ''));
      add(path + '/' + slug(nm), 'file', bossRushFoe(nm, type, st, last, next), true);
    }
    return { entries: entries, meta: { seed: (seed >>> 0), bossRush: true, arenas: arenas, host: 'gauntlet' } };
  }

  NS.generator = { generate: generate, totality: totality, relocateTmSudo: relocateTmSudo, bossRush: bossRush, WEAPONS: WEAPONS, ARMORS: ARMORS, SHIELDS: SHIELDS,
    TM_WEAPONS: TM_WEAPONS, TM_ARMORS: TM_ARMORS, TM_SHIELDS: TM_SHIELDS,
    MAGIC_ITEMS: MAGIC_ITEMS, MAGIC_BY_NAME: MAGIC_BY_NAME, magicItemScript: magicItemScript, magicDesc: magicDesc,   // R110
    monsterAbilities: monsterAbilities, monsterAbilitiesByType: monsterAbilitiesByType,   // R108: clean-room stat blocks
    monsterCombat: monsterCombat,   // R145: ability-driven combat layer (ranged + bounded damage mod)
    respawnFoe: respawnFoe,   // R89: a level-appropriate foe for the respawn tick engine
    THEMES: THEMES };          // R81: theme packs (vocabulary only)
})(window.bashquest = window.bashquest || {});
