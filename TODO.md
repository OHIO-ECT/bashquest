# Bashquest - TODO

Ranked feature backlog. See [CLAUDE.md](CLAUDE.md) for project notes and
[README.md](README.md) for the end-user blurb.

## Remaining (ranked S -> L; best pick first)

| ID  | Feature | PreReq | Tier |
|-----|---------|--------|------|
| R1  | `ls --color` on by default + map a fuller SGR set in the terminal renderer | - | S |
| R2  | Tab-complete command names (builtins/coreutils) when the token is the first word | - | S |
| R3  | HUD "status panel" toggle in the menu (show/hide the sidebar) | - | S |
| R4  | `man <cmd>` shows a one-paragraph in-world man page per taught command | - | S |
| R5  | Backspace (`\b`) animation support in the renderer (for countdown effects) | - | S |
| R6  | Vault/Forge branch (hidden, off the entrance): teaches `cp`/`mv`/`rm` via an orb-duplication puzzle + a forge that reforges a blade | - | M |
| R7  | Garden branch (chapel -> courtyard -> aviary): blessing/curse state files (`.bless`/`.curse`), a fountain that heals or harms, a creature you must feed | R6 | M |
| R8  | A second combat style (ranged/`$RANDOM` duel) distinct from the statue, in the aviary `hall` | R7 | M |
| R9  | Library room: a `tome` that teaches `grep`/`find`/`tree` with a randomized multi-page lesson (uses `read` loop + `case`) | R7 | M |
| R10 | Spells: copyable scripts you `cp` into a room and run (e.g. a `light` spell, a `mend` spell that restores HP) | - | M |
| R11 | Portal puzzle: create a symlink door with `ln -s` to open a shortcut between two rooms (uses lstat `[ -L ]`) | - | M |
| R12 | Rift -> arena -> pit boss: a multi-hit boss (`let`, escalating damage), buffed/weakened by items collected; victory writes an `exit`/`end` and wins the game | R6,R7 | L |
| R13 | Spire -> elevator -> satellite: a `button` that flips an elevator `.direction`, a door symlink, and a base64/`sha256sum` assembly puzzle that builds an item from fragments | R11 | L |
| R14 | Win/end screen + "you escaped" state, with a final `status` summary and New Game prompt | R12 | M |
| R15 | Save/Load via a share code (LZ-string) like hotrack, so progress can round-trip a URL | - | L |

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

- F1: `bashquest/CLAUDE.md` still carries hotrack-inherited notes (drag/drop,
  `ui.cellPx`, room panes, gp/water budgets, Scenario Builder) that do not
  apply to this terminal game. Rewrite it to document the real architecture
  (VFS + lexer/parser/async interpreter + terminal/HUD) and the actual UX
  decisions. The headless-Edge verify harness section is still accurate.
- F2: `selftest.html` lives in the repo root as a regression harness; consider
  moving it under `test/` once a path-rewrite (so `../iz.css` and `dungeon/`
  resolve from a subdir) is in place. Serve from `w:\tools` to run it today.
- ~~F3: keep the bashcrawl reference out of the deploy bundle.~~ DONE - the
  user moved it out of the repo to `w:\tools\bashcrawl-stable-2024.02.09`.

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
- Verification: headless-Edge `--dump-dom` self-test, 20/20 assertions
  (boot, scroll, ls, cd, inventory, read, combat, reveal, find/cp puzzle,
  base64/sed/sha256, $SHELL reset) + populated screenshot. (M)
