# Bashquest - TODO

Ranked feature backlog. See [CLAUDE.md](CLAUDE.md) for project notes and
[README.md](README.md) for the end-user blurb.

## Remaining (ranked S -> L; best pick first)

| ID | Feature | Tier | PreReq |
| --- | --- | --- | --- |
| R2 | Tab-complete command names (builtins/coreutils) when the token is the first word | S | - |
| R3 | HUD "status panel" toggle in the menu (show/hide the sidebar) | S | - |
| R4 | `man <cmd>` shows a one-paragraph in-world man page per taught command | S | - |
| R5 | Backspace (`\b`) animation support in the renderer (for countdown effects) | S | - |
| R16 | Make the minimap look like an actual directory tree (indented rows with `├──`/`└──` connectors, like `tree` output) instead of the current depth-column graph - the dungeon IS a directory tree (rework `hud.js` `renderMap`) | S | - |
| R6 | Vault/Forge branch (hidden, off the entrance): teaches `cp`/`mv`/`rm` via an orb-duplication puzzle + a forge that reforges a blade | M | - |
| R7 | Garden branch (chapel -> courtyard -> aviary): blessing/curse state files (`.bless`/`.curse`), a fountain that heals or harms, a creature you must feed | M | R6 |
| R8 | A second combat style (ranged/`$RANDOM` duel) distinct from the statue, in the aviary `hall` | M | R7 |
| R9 | Library room: a `tome` that teaches `grep`/`find`/`tree` with a randomized multi-page lesson (uses `read` loop + `case`) | M | R7 |
| R10 | Spells: copyable scripts you `cp` into a room and run (e.g. a `light` spell, a `mend` spell that restores HP) | M | - |
| R11 | Portal puzzle: create a symlink door with `ln -s` to open a shortcut between two rooms (uses lstat `[ -L ]`) | M | - |
| R17 | User docs in `docs/`, modelled on `w:\ene\docs` (index.html, student.html, faculty.html + docs.css): a landing page, a student "how to play" guide, and a faculty guide; link them from a `Docs` entry in the hamburger menu | M | - |
| R14 | Win/end screen + "you escaped" state, with a final `status` summary and New Game prompt | M | R12 |
| R12 | Rift -> arena -> pit boss: a multi-hit boss (`let`, escalating damage), buffed/weakened by items collected; victory writes an `exit`/`end` and wins the game | L | R6,R7 |
| R13 | Spire -> elevator -> satellite: a `button` that flips an elevator `.direction`, a door symlink, and a base64/`sha256sum` assembly puzzle that builds an item from fragments | L | R11 |
| R15 | Save/Load via a share code (LZ-string) like hotrack, so progress can round-trip a URL | L | - |
| R21 | Multiple ways to win: alternate endings beyond the single goal path - e.g. escape with the Amulet vs. slay the pit boss vs. a secret/pacifist ending discovered via exploration; each gets its own end-screen text and `status` summary | L | R14 |
| R22 | Floors: restructure random dungeons to the Adventure > Floor > Room model (terms set 2026-06-10) - each Floor is a directory holding a SET of Rooms (side chambers, dead ends, a vault) plus a `stairs` down to the next Floor; difficulty depth counts Floors; minimap + scrolls speak Floor/Room language | L | - |

## Deferred (intentionally not now)

- Timed/backgrounded `&` + real `sleep` (elevator auto-closing doors). The
  single-tab REPL makes timed doors hostile; doors stay open. Revisit only
  if a genuinely time-based puzzle is wanted.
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
- Verification: headless-browser `--dump-dom` self-test, 58/58 assertions
  (boot, random-by-default boot, starter swap, start-HP, scroll, ls long/pipe,
  SGR attrs/256-colour, Ubuntu prompt, cd, inventory, read, combat, reveal,
  find/cp/grep puzzle, base64/sed/sha256, `$SHELL` reset, ll, random dungeon
  determinism/structure/win path, adventure-code round-trip/checksum, presets,
  setup-screen begin via difficulty and via code), plus screenshots. (M)
