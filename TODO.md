# Bashquest - TODO

Ranked feature backlog. See [CLAUDE.md](CLAUDE.md) for project notes and
[README.md](README.md) for the end-user blurb.

## Remaining (ranked S -> L; best pick first)

| ID | Feature | Tier | PreReq |
| --- | --- | --- | --- |
| R33 | Rename every monster with a fun bash/Linux-style name that mixes a creature with a Linux concept (e.g. "Fork-bomb Bat", "Segfault Serpent", "Zombie Process", "Sudo Dragon", "Null-pointer Wraith"), keeping the OLD Rogue name at the end in parens, which becomes the monster's `(type)` from now on. Covers the generator's roster (`MONSTERS` in generator.js) AND the hand-authored encounters (statue, warden, griffon, archer); the `(type)` is the canonical category the Bestiary (R32) groups by | S | - |
| R17 | User docs in `docs/`, modelled on `w:\ene\docs` (index.html, student.html, faculty.html + docs.css): a landing page, a student "how to play" guide, and a faculty guide; link them from a `Docs` entry in the hamburger menu | M | - |
| R14 | Win/end screen + "you escaped" state, with a final `status` summary and New Game prompt | M | R12 |
| R32 | Bestiary: a hamburger-menu entry opening a window that catalogs the monsters the player has encountered (this run) - fun name, `(type)`, and what they have learned (damage, times fought). Encounters are recorded via a hidden `bq-seen <type>` hook the monster scripts call, tracked in session state (like the spellbook). Pairs with R33's name/`(type)` split | M | - |
| R42 | Spell "heightening" - a command's advanced SWITCHES are gated: the basic form is free/known, power flags are bought at the shop and added to the spell. PROPOSED split (refine when building): DEFAULT = bare command + most forgiving form (`grep <pat> <file>`, `ls`, `ls -F`, `find -name`, `sed s///`); HEIGHTEN (purchase) = precision/power flags - grep `-i`/`-n`/`-v`/`-o`/`-c`/`-r`/`-E`, ls `-l`/`-a`/`-R`/`-h`, find `-type`/`-maxdepth`/`-exec`, sed `-i`. Principle: bare/forgiving = free; precision, inversion, recursion, in-place = heighten. Needs per-flag gating in the arg parsers | M | R41 |
| R43 | Shell operators as purchasable "metamagic feats". PROPOSED split (refine when building): DEFAULT = single commands + `;` sequencing; METAMAGIC (buy at shop) = the pipe (\|, the marquee feat), conditional chaining (`&&`, \|\|), redirections (`>`, `>>`, `<`), command substitution (`$()`/backticks), globbing (`*`, `?`), here-docs (`<<`). Principle: one command at a time is free; composing/redirecting/substituting is a bought feat. CAVEAT: gating is lexer/parser-level and must apply ONLY to interactive player input (`runLine`), NOT to authored/generated scripts (`runScript`) - those rely on pipes/redirects heavily | M | R41 |
| R41 | Shop(s) on the early floors of a dungeon: SELL backpack items for gold and BUY items + spells/commands. Items/spells are ALSO findable as treasure, EXCEPT two that are shop-only at fixed prices: `find` 9999 gp, `sudo` 99999 gp. Everything else gets a price + drop-rate scaled to power (more powerful = rarer AND pricier). Needs a shop UI (room script or modal), a price/scarcity table, and buy/sell wired to `$GOLD` (R34, shipped), the spellbook (R30), and weapons/armor (R37/R38, shipped - tables carry `gp` prices already) | L | - |
| R44 | Totality Mode (TM) - an endgame/new-game-plus. The Win window gains a button that challenges the player to continue in TM; accepting drops them back at `~/entrance` with a prompt to type `cd /`. `cd /` (and `cd ~`) are GATED until TM is active (a TM flag in state) - outside TM the wider system is unreachable. Entering TM reseeds a typical Ubuntu 24.04 directory tree from `/` (bin/etc/home/usr/var/opt/root...) as a SUPERSET that still contains the original dungeon: home `~` holds `/entrance` as a child, so the base game tree lives on inside it. Seed the Ubuntu tree with the SAME count + distribution of bashquest content (monsters/challenges, shop(s), hints, treasure) as a normal dungeon. GOAL: claim the Sword of Root, guarded by the feared Red Dragon Sudozar, Lord of Permissions (a sudo/root-gated finale - ties into R24 perms and the `sudo` shop item). `~/scroll.txt` explains TM and its goal. Leans on the win window, the generator, R24 (permissions), and R12 (boss-style fight) | L | - |
| R31 | Richer encounter unlocks + multi-challenge rooms (extends the shipped R24). Add a GROUP layer to the VFS perms (owner/group/other rwx + the adventurer's group memberships), then on victory a challenge unlocks its folder by ONE randomly-chosen method: (a) `chown` the folder to adventurer, (b) `chgrp` it to a group adventurer is already in, (c) add adventurer to a group that the folder allows, (d) hand over a username/pw for `su` (today's method), or (e) grant the adventurer's group rwx on the folder. A room may hold MULTIPLE challenges, each unlocking ONE folder, and the player does NOT know which folder a challenge opens until it is beaten. No treasure in the room can be collected until ALL its challenges are complete. Needs `chgrp`/`groups` (and a `newgrp`/usermod-style add), group bits in `canAccess`, and per-room challenge tracking | L | - |
| R12 | Rift -> arena -> pit boss: a multi-hit boss (`let`, escalating damage), buffed/weakened by items collected; victory writes an `exit`/`end` and wins the game | L | - |
| R13 | Spire -> elevator -> satellite: a `button` that flips an elevator `.direction`, a door symlink, and a base64/`sha256sum` assembly puzzle that builds an item from fragments | L | - |
| R15 | Save/Load via a share code (LZ-string) like hotrack, so progress can round-trip a URL | L | - |
| R21 | Multiple ways to win: alternate endings beyond the single goal path - e.g. escape with the Amulet vs. slay the pit boss vs. a secret/pacifist ending discovered via exploration; each gets its own end-screen text and `status` summary | L | R14 |

## Deferred (intentionally not now)

- Backgrounded `&` jobs + timers (elevator auto-closing doors). The single-tab
  REPL makes timed doors hostile; doors stay open. Revisit only if a genuinely
  time-based puzzle is wanted. (Foreground `sleep` DOES work now - real wait,
  capped at 5s - added with R5 for countdown effects.)
- A full bash here-string/array (`IFS`, `arr=(...)`, `${arr[*]}`) layer.
  The interpreter doesn't parse bare array literals; clean-room content
  avoids them. Add only if a room needs arrays to teach them.
- WASM/real-bash backend. Against the no-build-step deployment; the JS
  interpreter is the chosen path.

## Fixes (cleanups noticed while building)

- ~~F7: a defeated foe could be re-fought via its corpse.~~ DONE - victory did
  `mv <name> carcass`, which just RENAMED the live combat script, so `./carcass`
  (or `./rubble` for the statue) re-ran the whole fight at full HP and re-farmed
  XP + loot. Now victory writes a plain-TEXT `carcass`/`rubble` describing the
  dead creature (no exec bit) and `rm`s the live file - the new
  `generator.corpse()` helper plus the statue's inline here-doc. (`carcass-inert`
  regression test.)
- ~~F1: rewrite the hotrack-inherited `CLAUDE.md`.~~ DONE - CLAUDE.md now
  documents the real architecture + UX decisions, and is the project's
  persistent-memory store (never-commit rule recorded there).
- ~~F2: `selftest.html` lives in the repo root as a regression harness; consider
  moving it under `test/`.~~ DONE - moved to `test/selftest.html`. Instead of
  rewriting every path, the page carries a single `<base href="../">` so its
  repo-root-relative URLs (`../iz.css`, `src/*.js`, `images/`, AND main.js's
  shared `dungeon/` fetch, which could not be rewritten without breaking
  index.html) all resolve from `bashquest/` unchanged. Self-test URL is now
  `/bashquest/test/selftest.html`; still serve from `w:\tools`. Verified via CDP
  (Edge 149 dropped `--dump-dom`/`--screenshot`): `{pass:true, n:124, fails:[]}`.
- ~~F6: the `su` "Password: " prompt put the cursor on the NEXT line.~~ DONE -
  `.bq-cli` was `display: flex` (block-level), so the live input always started
  a new line; after a no-newline write (su's `Password:` prompt, any `echo -n`) it
  dropped below. Now `display: inline-flex`, so the input flows right after the
  prompt text. Normal prompts still sit on their own line (prior output ends
  with a newline or a block echo div).
- ~~F5: `ls -l` lied about owner/mode.~~ DONE - `lsMode` derived the mode from
  only the exec bit and the owner column used the VIEWER (`$USER`), so a locked
  `strongbox` (owner wardenNN, mode 0700) showed as `-rwxr-xr-x adventurer
  adventurer` - making "Permission denied" look like a bug. Now `lsMode` formats
  the real `vfs.modeOf` rwx bits and the owner column uses `vfs.ownerOf`, so it
  shows `-rwx------ wardenNN wardenNN`. (`ls-l-locked` regression test.)
- ~~F4: random-dungeon potions never changed HP.~~ DONE - `potionScript` emitted
  `let HP=HP+(-5)`; the unquoted `(-5)` lexed as a subshell, so `-5` ran as a
  command ("not found") and `let HP=HP+` did nothing. Now sign-based
  (`let HP=HP-5` / `let HP=HP+8`), with a `potion-heals-hp` regression test.

## Done

- Chrome: ECT header (ducky + "ECT Bashquest" / "Plundering the CLI"),
  Dark/Light/Auto cycle + High-Visibility, hamburger menu (New Game, Show
  Quest/Status, Getting Started, About, red Clear All Local Data), modal,
  Firefox reload-resets. (S/M)
- Theme architecture: CSS vars in `:root` / `[data-theme=dark]` / auto-dark
  media query; terminal + HUD colours derive from them. (S)
- VFS: dirs/files/symlinks, derived-hidden dotfiles, exec bit, `stat` vs
  `lstat` (`followFinal`), ELOOP cap, all mutations (`mv`/`cp`/`rm`/`touch`/
  `chmod`/`ln`/`mkdirp`/here-doc writes), seed + instant reseed. (L)
- Mini-bash interpreter: lexer (quotes, `$()`/backtick balancing, here-doc
  body capture incl. nested/quoted delimiters), recursive-descent parser
  (lists/`&&`/`||`/pipes/`if`/`while`/`for`/`case`/functions/`[[ ]]`/redirs),
  expander (params `${}` `${#}` `${:-}`, `$@`/`$?`/`$RANDOM`, command sub,
  arithmetic `$(())`, field splitting, glob), fully-async executor with
  control signals (`exit`/`return`/`break`/`continue`/`reset`), pipelines,
  redirections (`>`/`>>`/`<`/`<<`/`<<<`/`&>`/`2>`). (L)
- Builtins: `cd` `pwd` `export` `unset` `alias` `read` (suspends for input)
  `echo` `printf` `let` `test`/`[`/`[[` (shared `evalCond`) `pushd`/`popd`/
  `dirs` `source`/`.` `exit`/`return`/`break`/`continue` `type` `whoami`
  `clear` `help` `shift` `:` `true`/`false`. (M)
- Coreutils: `ls` (colour + `-F`/`-a`) `cat` `cp` `mv` `rm` `touch` `mkdir`
  `ln`/`unlink` `chmod` `grep` (`-q`/`-o`/`-i`/`-v`/`-c`/`-n`) `sed`
  (`s///`, `-i`) `cut` `basename`/`dirname` `find` (`-name`/`-type`) `tree`
  `seq` `head`/`tail`/`wc`/`sort` `base64` (`-d`) `sha256sum` (`-c`, Subtle
  Crypto + pure-JS fallback) `sleep`/`man`/`file` stubs. (L)
- Terminal: streamed ANSI-aware renderer, command history (Up/Down), Tab
  completion of file/dir names, mid-script `read` suspend/resume. (M)
- HUD: HP bar (colour + flash), inventory chips with procedural SVG glyphs,
  discovered-rooms minimap (no pre-spoiling). (M)
- Game glue: room discovery, `status`/`quest` builtins, opening banner,
  `$SHELL` game-over reset (re-seed + wipe + back to entrance). (M)
- Content (clean-room, MIT): entrance -> cellar -> armoury -> chamber main
  path (scrolls + treasure/sword/potion + statue combat), plus a hidden
  scriptorium branch (find/grep/cp/lock puzzle -> gem). (M)
- Default `ll` alias (= `ls -alh`), seeded in the session and after reset;
  players can still add their own with `alias`. (S)
- Players start with 10 HP; the potion is now a heal (10 -> 15) instead of a
  gate, and the statue's "drink first" check was dropped. (S)
- All `scroll` files renamed to `scroll.txt` (manifest + banner / Getting
  Started / quest / `man` / README all updated to `cat scroll.txt`). (S)
- Ubuntu 24.04-faithful command output: `ls` long format (`-l`/`-a`/`-h`),
  GNU column layout, locale-style sort, colour gated to a TTY (no ANSI leak in
  pipes, single-column when piped); GNU messages/format for `mkdir` / `cp` /
  `mv` / `grep` (multi-file `file:` prefixes) / `wc`. (M)
- Real terminal feel: the live command line is inline at the END of the output
  flow (prompt + cursor sit right after the latest output and scroll with it,
  not a detached bottom bar), with an Ubuntu-coloured prompt and a blinking
  reverse-video block cursor (transparent input over a mirror span). (M)
- R18: procedurally-generated random dungeons (inspired by Rogue,
  `w:\tools\reference\rogue`).
  Seeded RNG (`rng.js`, mulberry32) + `generator.js` build a depth-scaled chain of
  rooms (dirs) with runnable encounter/item scripts: the Rogue monster roster K..D
  by depth, randomized potion identities (the rainbow-colour shuffle), gemstone +
  weapon/armor loot, side `vault` branches, and the Amulet-of-Bash goal (take it,
  climb back to `./stairs` to escape). `game.js` switches dungeons (starter vs.
  random; `$SHELL`/Restart re-seeds the current one); "New Random Dungeon" menu
  entry; deterministic in the seed (groundwork for R19/R20). (L)
- Random dungeon is the DEFAULT adventure: boot seeds a fresh random dungeon
  immediately (no network needed) and `New Game` rolls another; the
  hand-authored starter is fetched in the background and lives behind the
  `Play Original Quest` menu entry (friendly message if it has not loaded).
  The ASCII Bashquest load screen shows on EVERY dungeon (the random intro
  adds the depth/seed line, then "You stand at the entrance"). (S)
- R19 + R20: difficulty + shareable adventure codes (`share.js`). `New Game`
  opens a setup screen (R20) with hostbound's ladder - Casual / Normal / Hard /
  Brutal / Extreme + Custom sandbox (depth, foe damage, vitality selects) -
  scaling depth, monster damage (`dmgScale`), encounter odds (`encScale`),
  loot abundance (`lootScale`), and starting HP (reapplied on death reset).
  Every random dungeon gets a 12-char Crockford-base32 adventure code (52-bit
  payload: version/seed/preset/depth/dmg/HP + checksum char) shown in the
  banner and `status`; entering one in the setup screen regenerates the
  IDENTICAL dungeon (R19). Decode is case/dash-forgiving (I/L->1, O->0). (M)
- R34 gold currency: gold is a running numeric `$GOLD` total (env, default 0)
  rather than a one-off inventory chip - drops do `let GOLD=GOLD+n` (the
  generator's `goldScript`, monster spoils when the reward is gold not a gem,
  and the statue's 25gp purse). Shown as its own gold line atop the Backpack
  HUD panel and in `status`. Gems/items still live in `$I`. (M)
- Rest-healing at the entrance: pressing Enter on a blank line while at
  `~/entrance` (the safe home room) recovers 1 HP, rate-limited to 1 HP/second
  (`Date.now()` gate so spamming Enter does not heal faster) and capped at
  `$MAXHP` (`terminal.js restHeal`). Taught in both entrance scrolls. (S)
- R45 RUN AWAY! + R46 su run-as: each combat round you can type `run` to flee,
  which provokes one free Attack of Opportunity (the foe's d20 vs your AC, or a
  parting shot for the archer) before the fight ends with the foe still
  standing; wired into `d20Body`, the statue, and the archer. A fled foe now
  KEEPS the damage it took: the script saves its HP to a hidden per-CREATURE
  file (`.hp-$(basename $0)`, so foes never collide even in a shared room) on
  flee and reads it back on re-entry (cleared on victory / reset), so re-engaging
  resumes the same battered foe instead of a full-HP one. And `su` now
  supports `su <user> <executable>` / `su <user> -c "<cmd>"` - authenticate,
  run that ONE command AS the user, then revert (you do NOT persistently become
  them, so a guarded file's rights are untouched); plain `su <user>` still
  becomes them. The warden's hint and the gate flow now teach
  `su <user> ./strongbox`. (M each)
- R37 + R38 + R39 + R40 + R47 combat depth batch:
  - R40 roster: the `MONSTERS` table is the full A-Z Rogue line-up (26, tuned
    `[name, ac, hp, th, dmg, xp]`, clean-room not copied). `addMonster` spawns
    via a depth-weighted band (`pickTier`) - on-tier mostly, capped so end-game
    horrors stay off early floors; vault foes +2 tiers.
  - R37 weapons: a found weapon enters `$I` AND auto-equips an empty slot
    (prompt to swap otherwise) through the hidden `bq-equip`. Equipped state is
    env (`WEAPON`/`WDICE`/`WSIDES`/`WBONUS`/`WHIT`); d20 to-hit is `ATK+WHIT`,
    damage is a real `WDICE`d`WSIDES`+`WBONUS` dice loop (unarmed 1d3). The
    `WEAPONS` table carries dice + `gp` price (Dagger 1d6/3 ... Two-handed 4d4/75).
  - R38 armor + shields: `bq-equip armor|shield` sets `ARMOR`/`AARM`,
    `SHIELD`/`ASHD` and recomputes `AC = 10 + AARM + ASHD` (Leather +2 ... Plate
    +8; Shield +1, Large +2). `ARMORS`/`SHIELDS` tables carry `gp` price.
  - R39 XP/level: env `XP`/`LVL`; the hidden `bq-xp <n>` (run by victory blocks)
    awards XP, every 1000 = a level (max 99, +10 MAXHP and heal + +1 ATK each),
    multi-level on big awards. Reset each delve.
  - HUD/status: a `.bq-stats` block under the HP bar shows Lv (XP) / ATK
    (with weapon dice) / AC (with armor); `status` prints the same.
  - R47 auto-attack: type `auto`/`a` in combat to flip `AUTO=1`; the loop then
    skips the prompt and swings each round (short `sleep` to watch) until the
    fight ends. No mid-auto break (blocking `read` can't poll a keypress).
    Wired into `d20Body`, the `statue`, and the `archer` (repeats `LASTAIM`). (M/L)
- R35 collected loot vanishes: a pickup script `rm -f "$0"`s its own file once
  the item is in inventory ($0 resolves to the invoked `./name`), so a looted
  thing leaves the room instead of lingering in `ls`. Applied to the generator
  treasure/gem/gold/weapon/armor, the monster `spoils`, the R27 `strongbox`,
  the `amulet`, and the hand-authored treasure/sword/coins/potion; potions only
  vanish when actually drunk, and a spellstone crumbles once used. The copyable
  spell scripts (light/mend) and puzzle mechanisms (lock, altar, gate, forge,
  tome) deliberately stay. (S)
- R36 d20 combat system: every encounter is now a turn-by-turn d20 fight, not a
  single roll. The shared `generator.js` `d20Body` builds the loop - each round
  the PC rolls `d20 + $ATK + weapon` vs the foe's AC (meet-or-beat hits, then
  roll weapon damage off the foe's HP pool); the foe rolls `d20 + its to-hit`
  vs the PC's `$AC`; attrition until one side hits 0 HP, with the rolls shown
  each round. New player stats `$ATK` (0) and `$AC` (10) live in env and show
  in `status` (R37/R38/R39 will raise them via weapons/armor/level). Monsters
  get `{ac,hp,th,dmg}` derived by roster index (R40 tunes). Reworked the
  generated `monsterScript`/`wardenScript` and the hand-authored `statue`; the
  `archer` keeps its distinct ranged duel. Output is colourised (cyan die,
  green/red hits, dim misses) with a `Your HP X/$MAXHP - Foe HP A/B` summary
  line each round; the statue and archer are colourised too. (L)
- R24 + R27 + R28 + R29 permissions/`su` subsystem: the VFS gained an
  owner+mode (owner/other rwx, no groups) model - nodes are world-open by
  default, only an explicit owner+mode locks one. `session.user` is the
  effective user; `su <user>` prompts for the password (won from a guardian)
  and switches it; `su adventurer` returns home. Enforced at the COMMAND layer
  (cd needs x, cat/ls need r + traversal x via `vfs.canReach`, `./script`
  needs x), so the game's own privileged mutations are never blocked. `chmod`
  takes octal modes now and `chown` works. R28: `find`/`tree` skip locked dirs
  ("Permission denied" / "[error opening dir]") so you can't peek past a gate.
  R29: `whoami` reports the effective user (and `man whoami`/`su`/`chown`).
  R24/R27 dungeon: the generator plants a warden gate (guaranteed once,
  occasional deeper) - a `warden` whose victory runs the hidden `bq-reveal`
  to surrender username+password, and a `strongbox` owned by that user at mode
  0700, so only after `su` can you `./strongbox` and loot it. Credentials live
  in `session.users` (seeded from `meta.users`, restored on death so a gate is
  re-passable). (L)
- R30 Spellbook: the adventurer starts each delve knowing only BASIC spells
  (ls/cd/cat/pwd/echo/help/clear/whoami/man/quest/status/spells/grimoire) and
  LEARNS the rest along the way. `spells` lists your book; `grimoire` lists
  every spell with learned/unlearned marks; `help` now shows your known spells.
  The hidden `bq-learn` teaches one; random dungeons scatter `spellstone`
  pickups that teach a command. NOT a hard gate - unlearned spells still work,
  the book is a collectible/progress tracker. (M)
- R22 Adventure > Floor > Room: random dungeons are now FLOORS of rooms, not a
  bare chain. `opts.depth` counts floors; each floor is a set of sibling rooms
  off a landing, exactly one of which is the stairs down (it becomes the next
  floor's landing), the rest dead ends (side chambers, vaults). The deepest
  floor holds the amulet. `floorWidth` scales rooms-per-floor with difficulty
  and depth (branch 0 = a linear 1-room-per-floor chain). Scrolls/banner/
  difficulty descriptions/depth select all speak Floor language; landing and
  dead-end scrolls are identical until you enter (the maze stays real). (L)
- R26 breadcrumb hints: SOME rooms hold a `hint` file (`cat hint`). On the true
  path it NAMES the next correct room; in a dead end it warns you have strayed.
  `hintChance` rises with floor depth (~0.12 -> ~0.72) and is never every room,
  so a lost player gets a fighting chance that improves the deeper (harder) it
  gets. The entrance scroll teaches the mechanic. (M)
- R25 branching dungeons: random dungeons are now a maze, not a single chain.
  The generator builds a `spine` (the one true path; only its deepest room
  holds the amulet) and hangs dead-end branches off it, forking more and
  longer as the new `branch` knob rises. Difficulty drives it (Casual 0.12
  nearly linear -> Extreme 0.9 a labyrinth); Custom defaults 0.3. Spine and
  mid-branch room scrolls are identical and no longer name the way down (so the
  maze is real); only a dead-end's last scroll reveals the rock wall. Forks are
  depth-weighted (a `depthFactor` ~0.4 near the entrance -> ~1.2 at the bottom),
  so the maze tightens as you near the goal. Room names draw from one shuffled
  pool with suffix-on-exhaustion; `meta.amuletPath` records the goal. branch
  rides the preset index in the adventure code, so a code rebuilds the
  identical maze. (L)
- Hand-authored side branches for the Bashcrawl Quest (clean-room, MIT):
  - R6 hidden `.vault` (found via `ls -a`) teaching cp/rm/mv: copy the one orb
    into two sockets to open the door, then rm a cracked-orb + mv a rusted
    blade onto the anvil and `./forge` it into a keen `blade`.
  - R7 `chapel` garden branch: `altar` writes a hidden `.bless`/`.curse`
    dotfile; the `courtyard` `fountain` reads it (blessed water heals, cursed
    scalds, floored at 1); the `aviary` `griffon` is a creature you feed by
    `touch meal` (drops a `feather`).
  - R8 ranged `archer` duel in the `hall` (call aim 1/2/3 vs the $RANDOM wind;
    foe has its own vitality) - deliberately distinct from the melee statue.
  - R9 `library` `tome`: a read-loop + case lesson on grep/find/tree whose
    opening page is $RANDOM-shuffled; finishing grants `lore`.
  - R10 copyable spell scripts in the library: `light` (ls -aF reveal) and
    `mend` (restore HP, cap 20) - `cp` one into any room, cast with `./`
    (cp clones the exec bit, so copies keep their power).
  - R11 portal puzzle in the courtyard: `ln -s aviary/hall portal` then
    `./gate`, which lstat-checks `[ -L portal ]` and `[ -d portal ]`, brands
    you a `wayfarer`, and opens `cd portal` as a shortcut. (M x6)
- R23 `history` command (numbered, bash-style, right-aligned) reading the
  terminal's session history; `man history` documents it; a `Download History`
  main-menu entry saves the numbered commands (+ a header with the date and
  adventure code) as a `.txt` for faculty grading; `history > file` also works
  via redirection. (S)
- R2 + R3 + R4 + R5 + R16 quality-of-life batch: Tab completes COMMAND names
  on the first word (builtins + coreutils + aliases + functions, hidden bq-*
  excluded; falls back to filename completion); Settings gains a Status Panel
  On/Off row that hides the HUD sidebar; `man <cmd>` prints a one-paragraph
  in-world Adventurer's Manual page for every taught command (bold NAME/
  DESCRIPTION headers, wrapped prose); the renderer honours backspace `\b`
  (collapses char+\b inside a chunk AND erases already-rendered output across
  writes, never past a newline or into an echoed command line) and `sleep` is
  now a real wait capped at 5s so countdown effects animate; the minimap is a
  `tree`-style directory listing (├──/└── connectors, current room
  highlighted, ancestors synthesized). (S x5)
- Victory popup: winning a random dungeon (./stairs with the amulet) runs the
  hidden `bq-victory` builtin, which opens an ENE-style "You Escaped!" window
  with procedural canvas fireworks, a congratulations message, the Adventure
  Code with a copy icon, and the ducky + "Ducky for the win!" at the bottom. (S)
- Terminology adopted (user 2026-06-10): Adventure = a set of Floors, Floor =
  a set of Rooms, Room = one directory. Player-facing text now counts "rooms
  deep" (banner, difficulty descriptions, Custom depth select); true Floors
  are backlog item R22. (S)
- ENE-style standalone windows for all modals (New Quest / Getting Started /
  About): dark-green title bar with the window name + close, draggable by
  the title bar, re-centers on reopen (modelled on ENE `.floating-console`). (S)
- Menu rework: rows are New Quest / Play Bashcrawl Quest / Show Quest / Show
  Status / Settings / Getting Started / About - no dividers; Settings is a
  flyout (opens left) holding Dark Mode, High Visibility, Clear All Local
  Data. About rebuilt as a hostbound-style centered card with Authors (Bowie,
  Tong) and an Inspirations section linking Bashcrawl and Rogue. (S)
- Header rework: tagline "Plundering the CLI" moved to the LEFT next to the
  title (ellipsizes, hides <=720px - menu takes precedence); an Adventure Code
  widget (read-only field + copy icon, random dungeons only) sits left of the
  hamburger. (S)
- R1: full SGR set in the terminal renderer - 16 standard/bright colours,
  256-colour (`38;5;N`), truecolour (`38;2;r;g;b`), backgrounds, and
  attributes (bold/dim/italic/underline/strike/inverse); non-SGR escape
  sequences are swallowed cleanly. (S)
- Verification: headless-browser `--dump-dom` self-test, 124/124 assertions
  (boot, random-by-default boot, starter swap, start-HP, scroll, ls long/pipe,
  SGR attrs/256-colour, Ubuntu prompt, cd, inventory, read, combat, reveal,
  find/cp/grep puzzle, base64/sed/sha256, `$SHELL` reset, ll, random dungeon
  determinism/structure/win path, win popup, adventure-code round-trip/
  checksum, presets, setup-screen begin via difficulty and via code, command
  and filename Tab completion, man pages, backspace rendering, tree minimap,
  HUD toggle, no-dash guard, vault cp/rm/mv forge, chapel bless + fountain
  heal, portal ln -s/lstat, library tome read-loop, copyable mend spell,
  griffon feed, ranged archer duel, history command + download artifact, R25
  branch-linear/forky + fork-depth-weighted, R26 hints some-not-all/
  depth-weighted/breadcrumb-true, R24 warden-gate su flow (treasure locked ->
  warden defeated -> su effective -> treasure looted), R28 find/tree/cat
  permission denial, R29 whoami effective, R30 spells/grimoire/learn, R45
  foe-keeps-damage (resume at saved HP), R47 auto-attack (warden auto-resolves),
  R39 xp-levelup + multi-level, R37 equip-weapon + status, R38 equip-armor/shield
  AC, R37/R38/R39 HUD stat block, carcass-inert (a corpse is non-runnable text),
  with the win path searching the floor maze for the amulet), plus screenshots. (M)
