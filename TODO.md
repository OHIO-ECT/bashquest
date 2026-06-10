# Bashquest - TODO

Ranked feature backlog. See [CLAUDE.md](CLAUDE.md) for project notes and
[README.md](README.md) for the end-user blurb.

## Remaining (ranked S -> L; best pick first)

| ID | Feature | Tier | PreReq |
| --- | --- | --- | --- |
| R29 | Make `whoami` matter: it already prints `$USER`, but it must report the EFFECTIVE user and update after `su` (so a player can confirm who they are before trying a locked folder), and it needs a `man whoami` page + a slot in the `help` spell list. The su-aware part needs R24; the docs can land anytime | S | R24 |
| R28 | `find` honours user permissions: it cannot descend into or list directories/files the effective user has no rights to (like real `find` reporting "Permission denied" and skipping them), so it can't be used to peek past a locked folder before you `su`. Same enforcement for `tree`/`ls -R` | S | R24 |
| R30 | Spellbook (learnable commands): the adventurer starts knowing only BASIC spells (`ls`/`cd`/`cat`/`pwd`/`help`...) and LEARNS new ones along the way (taught by scrolls, teachers, encounters, or pickups), tracked in session state. Two views: a command that lists every spell in the game (the full grimoire) and one that lists only the spells the adventurer currently KNOWS. `help` should reflect known spells. Open design point: whether casting an unlearned spell is refused (hard gate) or merely untracked - decide when building | M | - |
| R17 | User docs in `docs/`, modelled on `w:\ene\docs` (index.html, student.html, faculty.html + docs.css): a landing page, a student "how to play" guide, and a faculty guide; link them from a `Docs` entry in the hamburger menu | M | - |
| R14 | Win/end screen + "you escaped" state, with a final `status` summary and New Game prompt | M | R12 |
| R27 | Treasure is locked behind its guardian: loot in a Room cannot be collected until you defeat the monster/challenge, which yields the user/password to `su` and grant yourself rights to the treasure file. No fight, no loot | M | R24 |
| R24 | Encounters gate the path AND enforce it with real permissions: a Room's monster/trap cannot be fled (`cd ..`/bypass blocked or punished) until beaten, and beating it yields a username + password. The way onward is a lower folder/file the adventurer has NO rights to - you must `su <user>` with those creds to gain rights and pass. Needs a VFS ownership/mode (rwx) model enforced by `cd`/`cat`/`ls`/`./`, plus an `su` builtin (prompts for pw, switches effective user) and working `chmod`/`chown` | L | - |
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

- ~~F1: rewrite the hotrack-inherited `CLAUDE.md`.~~ DONE - CLAUDE.md now
  documents the real architecture + UX decisions, and is the project's
  persistent-memory store (never-commit rule recorded there).
- F2: `selftest.html` lives in the repo root as a regression harness; consider
  moving it under `test/` once a path-rewrite (so `../iz.css` and `dungeon/`
  resolve from a subdir) is in place. Serve from `w:\tools` to run it today.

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
- Verification: headless-browser `--dump-dom` self-test, 85/85 assertions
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
  depth-weighted/breadcrumb-true, with the win path searching the floor maze
  for the amulet), plus screenshots. (M)
