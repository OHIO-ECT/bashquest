# Bashquest - Project Notes for Claude

A browser game that teaches the Linux/POSIX command line by exploring a
dungeon with a **real mini-bash interpreter written in JavaScript**.
Directories are rooms, `scroll.txt` files are lore, executable files are
encounters/puzzles. Sibling app to `w:\tools\hotrack` / `w:\ene`; inherits the
ECT branding rules from [w:\tools\CLAUDE.md](w:/tools/CLAUDE.md).

See [TODO.md](TODO.md) for the ranked backlog and [README.md](README.md) for
the end-user blurb. This file is the **non-obvious things a future Claude needs
to know** before touching the code.

> **This file IS the persistent memory for this project.** Record durable user
> preferences, feedback, and decisions here (under the relevant section, or
> "Working style") - not in a separate memory store. Check here first.
>
> **Never commit.** The user always commits/pushes themselves (and runs
> `git-go.bat`). Make + verify changes, then stop and report. Don't offer to.

## Terminology (user-set, 2026-06-10 - use these words everywhere)

- **Adventure** = a set of Floors (the whole thing you play; an Adventure Code
  regenerates one).
- **Floor** = a set of Rooms.
- **Room** = one directory (in human terms a folder).

The random generator builds the Adventure > Floor > Room model (R22): each
Floor is a set of sibling Rooms with one stairs-down to the next Floor;
player-facing text counts "floors deep" - NEVER "levels".

## What this app is (and is NOT)

It is a terminal game: one big terminal pane + a game HUD (HP bar, inventory,
minimap). It is **not** the hotrack data-center sim. If you see notes elsewhere
about drag/drop, racks, `ui.cellPx`, room panes, gp/water/space budgets,
Scenario Builder, Edit Room, or Add Custom Device, that is stale hotrack
baggage and does **not** apply here.

## Deployment constraints (load-bearing)

- **HTTP-only**, deployed at <https://www.its.ohio.edu/tools/bashquest> under
  `/tools/bashquest/`. `fetch()` is always available; the app fetches the
  dungeon at load.
- **IIFE-on-`window.bashquest`, no build step, no ES modules.** Every file in
  `src/` is `(function (NS) { ... })(window.bashquest = window.bashquest || {})`
  and is loaded by an ordinary `<script>` tag in [index.html](index.html).
  "The source files ARE the deployed app." Don't add a bundler.
- **No image data in HTML/JS.** All image assets live in `images/` (the header
  ducky is `images/ducky-small-canvas-clear-bashquest.png`). Procedural SVG
  generated in JS is fine (HUD glyphs, minimap) - it's not an asset.
- **Relative `../iz.css`.** Resolves because the app lives one level under the
  served root in production. See the verify note below for the local gotcha.

## Architecture

Script load order (see index.html): `util state vfs lexer parser expand
coreutils builtins interpreter rng generator share game hud terminal theme
menu main`.

- [src/vfs.js](src/vfs.js) - the dungeon as a mutable in-memory tree. Nodes are
  `dir` / `file{exec,content}` / `link{target}`. `resolve(path,{followFinal})`
  walks symlinks component-by-component: `followFinal:true` is a **stat** (cd,
  `-e`, `-f`); `false` is an **lstat** (`ls`, `[ -L ]`). Mutations
  (`mv`/`cp`/`rm`/`touch`/`chmod`/`ln`/`mkdirp`/here-doc writes) emit a change
  event the HUD listens to. `seed(entries)` builds the tree + a pristine clone;
  `reseed()` restores it instantly (used by reset).
- [src/lexer.js](src/lexer.js) - tokenizer. Quotes, `$()`/backtick/`${}`
  balancing inside WORDs, and **here-doc bodies captured verbatim** until the
  delimiter (so a script that here-docs a *new* script works - the inner text
  is only re-lexed when that file is run).
- [src/parser.js](src/parser.js) - recursive descent: lists, `&&`/`||`, pipes,
  `if`/`while`/`for`/`case`, function defs, `[[ ]]`, redirs (`> >> < << <<< &> 2>`).
- [src/expand.js](src/expand.js) - `$VAR`/`${...}`/`${#}`/`${:-}`, `$@`/`$?`/
  the live `$RANDOM`, command substitution `$()`/backtick (async), arithmetic
  `$(())`, IFS field splitting, and a small `*`/`?` glob.
- [src/interpreter.js](src/interpreter.js) - the **fully-async** AST executor.
  Resolution order: shell function -> builtin -> `./path` script -> coreutil ->
  127. Control flow uses thrown signals `{__ctl:'exit'|'return'|'break'|
  'continue'|'reset'}`. `runLine` (terminal) and `runCaptured` (command sub).
- [src/builtins.js](src/builtins.js) / [src/coreutils.js](src/coreutils.js) -
  shell builtins vs "external" commands; `evalCond` is shared by `[`/`test`/`[[`.
  `history` (R23) reads the terminal's session history; `man` (R4) prints
  in-world `MAN_PAGES`; `sleep` is a real wait capped at 5s. `su` (R24) prompts
  for a password and switches `session.user`; `whoami` (R29) reports it;
  `spells`/`grimoire` (R30) show the spellbook. Hidden `bq-*` builtins (excluded
  from completion/help/grimoire): `bq-victory` (amulet-guarded win window),
  `bq-reveal <user>` (a defeated guardian surrenders creds), `bq-learn <spell>`
  (content teaches a spell), `bq-xp <n>` (R39 award XP + level up), `bq-equip
  weapon|armor|shield ...` (R37/R38 set the equipped slot + recompute `$AC`).
- **Permissions / `su` (R24, R27, R28, R29):** the VFS has an owner+mode model
  (`vfs.canAccess`/`canReach`; owner-vs-other rwx, no groups). Nodes are
  WORLD-OPEN by default - only an explicit `owner`+`mode` locks one, so the
  whole existing dungeon is unaffected. Effective user is `state.session.user`
  ('root' bypasses all; default 'adventurer'). Enforced at the COMMAND layer,
  NOT in `resolve()`, so the game's own privileged mutations never trip it: cd
  needs x on the target, cat/find/tree need r + ancestor-traverse x (`canReach`
  walks the path), `./script` needs x. `chmod` parses octal; `chown` works.
  Credentials live in `state.session.users` (user->pw), seeded from
  `generator` `meta.users` and RESTORED by `game.afterLoad` on a death-reset so
  a gate stays re-passable. The generator plants a "warden gate": a `warden`
  whose victory runs `bq-reveal`, guarding a `strongbox` owned by that user at
  mode 0700 (R27) - `game.gate()` exposes it for tests.
- **Spellbook (R30):** `state.session.spells` is the set of known spell names,
  re-seeded with `game.BASIC_SPELLS` each load. `bq-learn` adds one;
  `spellstone` pickups in random dungeons teach (and crumble once used). NOT a
  hard gate - unknown spells still run.
- **Gold currency (R34):** `$GOLD` is a running numeric total (env, default 0),
  NOT an inventory chip. Gold drops do `let GOLD=GOLD+n` (the generator's
  `goldScript`, monster spoils with a null gem reward, the statue purse). Shown
  as its own line atop the Backpack HUD panel (`hud.js renderInv`, `.bq-gold`)
  and in `status`. Gems/items stay in `$I`. **Loot vanishes (R35):** every
  pickup script ends with `rm -f "$0"` (`$0` is the invoked `./name`) so a
  collected thing leaves the room; potions only `rm` when actually drunk, and a
  `spellstone` crumbles once used. The COPYABLE spell scripts (light/mend) and
  puzzle mechanisms (lock/altar/gate/forge/tome) keep their files.
- **Combat is d20 (R36):** every fight is bash in the encounter script (no JS
  combat engine). Player stats live in env: `$ATK` (to-hit bonus, default 0;
  R37 weapons / R39 level raise it) and `$AC` (default 10; R38 armor raises it),
  shown in `status`. The shared `generator.js` `d20Body(name, st, victory,
  gameoverMsg)` builds the loop: each round the PC rolls `d20 + ATK + weapon`
  vs the foe's AC (meet-or-beat hits, then roll weapon damage off the foe's
  `MHP` pool); the foe rolls `d20 + its to-hit` vs `$AC`; attrition until one
  HP <= 0. `monsterScript`/`wardenScript` and the hand-authored `statue` use
  this; the `archer` (R8) deliberately keeps its DISTINCT ranged-duel mechanic,
  and `griffon` is a feed puzzle, not combat.
  - **Corpse on death:** victory writes a plain-TEXT `carcass` (statue: `rubble`)
    describing the dead foe and `rm`s the live creature file. It must NOT be the
    renamed combat script (the old `mv name carcass` was re-runnable: `./carcass`
    re-fought at full HP and re-farmed XP + loot). The `generator.corpse(file,
    desc)` helper here-docs the text with NO exec bit (`cat carcass` to read it;
    `./carcass` is "Permission denied"). The `archer` instead self-guards (its
    `grep quiver` check no-ops a re-run). (`carcass-inert` regression test.)
  - **R40 roster:** the `MONSTERS` table is now the full A-Z Rogue line-up (26
    entries), difficulty-ordered as `[name, ac, hp, th, dmg-die-sides, xp]`
    (clean-room tuned, not copied; higher AC = harder to hit). `addMonster`
    spawns by a DEPTH-WEIGHTED band (`pickTier`): the band centres on the
    floor's difficulty, usually on-tier, sometimes easier, rarely +1 harder,
    with a hard cap so a dragon never shows on floor 1. Vault foes get +2 tiers.
    `st.dmg` is the SINGLE damage-die sides (`RANDOM % dmg + 1`), scaled by
    `dmgScale`.
  - **R37 weapons / R38 armor (equipped slots):** found weapons/armor go in
    `$I` AND auto-equip an empty slot (prompt to swap if one is filled), via the
    hidden `bq-equip` builtin. Equipped state is env: weapon `WEAPON`/`WDICE`/
    `WSIDES`/`WBONUS`/`WHIT`; defense `ARMOR`+`AARM`, `SHIELD`+`ASHD` with
    `AC = 10 + AARM + ASHD` recomputed by `bq-equip`. d20Body to-hit is
    `BON = ATK + WHIT`; damage rolls `WDICE`d`WSIDES` + `WBONUS` (a real dice
    loop; unarmed default 1d3 via `${WDICE:-1}` etc.). The generator's
    `WEAPONS`/`ARMORS`/`SHIELDS` tables carry dice/AC/`gp` price (price is for
    R41 shops). The starter `sword` calls `bq-equip weapon sword 1 6 0 2` so the
    HUD reflects it (the `statue` still hard-codes its own `BON=ATK+2`).
  - **R39 XP/level:** env `XP` (0) + `LVL` (1). The hidden `bq-xp <n>` builtin
    (called by monster/warden victory blocks) adds XP; every 1000 = a level
    (max 99), each level +10 `MAXHP` (and heals it) and +1 `ATK`; one big award
    can cross several levels. Reset to 0/1 each delve via `freshEnv`.
  - **HUD/status:** a `.bq-stats` block under the HP bar shows `Lv` (XP), `ATK`
    (`ATK+WHIT`, weapon dice), `AC` (armor+shield) - `hud.js renderStats`,
    `#bq-stats`. `status` prints the same plus Level/weapon/armor lines.
  - **R47 auto-attack:** typing `auto`/`a` at the swing prompt sets `AUTO=1`;
    thereafter the loop SKIPS the `read` and swings every round (a short
    `sleep 0.4` so it is watchable) until the fight ends one way or the other.
    There is no mid-auto break (the blocking `read` model can't poll a keypress)
    - committing to auto is the trade. Wired into `d20Body`, the `statue`, and
    the `archer` (which repeats `LASTAIM`).
  Output is COLOURISED via `echo -e` ANSI
  (cyan die, green your hits, red the foe's, dim misses), and each round opens
  with a `Your HP X/$MAXHP  -  <Foe> HP A/B` summary line. `$MAXHP` (env, set
  at dungeon load, clamped up at combat start) drives the player's X/Y.
  **R45 RUN AWAY!:** typing `run` (a `case` on the read input) provokes one free
  Attack of Opportunity (the foe's d20 vs `$AC`) then returns - the foe is NOT
  defeated (the AoO is the cost). **A fled foe KEEPS its wounds:** the script
  derives a PER-CREATURE wound file `HPF=".hp-$(basename $0)"` (so two foes in
  one room never collide - though `populate` currently plants at most one
  monster per directory, the vault's foe being a level down), writes its current
  HP there on flee (`echo -n` so there is no trailing newline), reads it back at
  the top of the next run (`if [ -f "$HPF" ]; then MHP=$(cat "$HPF")`), and
  `rm -f "$HPF"` on victory. So re-engaging resumes the same battered foe, not a
  fresh one. Death/`$SHELL`/reset wipes it for free (reseed restores the pristine
  tree, which has no `.hp-*`). The hand-authored `statue` (`MHP`) and `archer`
  (`FOE`) carry the same per-creature persistence. NOTE: `.hp-*` is a plain VFS
  file, so a player who knows redirection can `echo 1 > .hp-warden` to cheat (or
  `cat` it to peek) - acceptable for a teaching game (it only cheats yourself,
  and the script runs AS the player so file perms can't lock it without also
  locking the script); move it to JS-side state behind a `bq-*` builtin if real
  tamper-resistance is ever wanted.
- **`su` run-as (R46):** `su <user> <executable>` / `su <user> -c "<cmd>"`
  authenticates, runs that ONE command as the user via
  `interpreter.runScriptContent` (shared env, so its `export` persists), then
  reverts `session.user`. You do NOT become them, so a guarded file's rights
  are untouched - you just run it as the owner. Plain `su <user>` still becomes
  them persistently; `su adventurer` returns home. The warden gate teaches
  `su <user> ./strongbox`.
- [src/terminal.js](src/terminal.js) - REPL, streamed ANSI renderer (incl.
  backspace `\b`: collapses in-chunk, erases rendered output across writes,
  never past a newline/echo line), and **rest-healing**: pressing Enter on a
  blank line while at `~/entrance` (the safe home room) recovers 1 HP, rate-
  limited to 1 HP/second (`Date.now()` gate, so spamming Enter does not heal
  faster) and capped at `$MAXHP` (`restHeal`). History (Up/Down), Tab completion (R2:
  first word completes COMMAND names from builtins/coreutils/aliases/functions,
  hidden `bq-*` excluded; otherwise filenames), and `io.readLine()` which suspends a running
  script for input. The live command line (`#bq-cli`) is the LAST child of the
  scrolling `#bq-output`, so the prompt + cursor sit at the end of the output
  flow like a real terminal; output is inserted with
  `cliEl.insertAdjacentHTML('beforebegin', ...)`. A transparent `<input>` over a
  mirror span draws the typed text + a reverse-video block cursor (`updateMirror`).
- [src/hud.js](src/hud.js) - HP bar, inventory chips (procedural SVG), and the
  discovered-rooms minimap, rendered as a `tree`-style directory listing
  (R16: ├──/└── connectors, current room highlighted, undiscovered ancestors
  synthesized; reveals only visited rooms - no pre-spoiling).
- [src/game.js](src/game.js) - room discovery, `status`/`quest` builtins, the
  banner, the `$SHELL` game-over reset, and **which dungeon is loaded**: a
  procedural random one (the DEFAULT adventure) vs. the hand-authored starter.
  The VFS keeps ONE pristine snapshot (the last thing seeded), so
  `$SHELL`/Restart re-seeds the CURRENT dungeon; `newRandom(opts)` generates +
  seeds a fresh one, `startStarter()` loads the starter (cached in
  `setStarter`; friendly message if the background fetch hasn't landed/failed).
- [src/rng.js](src/rng.js) + [src/generator.js](src/generator.js) - R18
  procedural dungeons (inspired by Rogue, `w:\tools\reference\rogue`). `rng.js` is a
  seeded mulberry32 (deterministic - same seed => same dungeon, the basis for
  R19/R20). `generator.generate(seed, opts)` returns `{entries, meta}` of VFS
  records; the scripts it emits are plain bash the interpreter runs (keep them
  in the supported subset). `opts.depth` / `opts.dmgScale` are the difficulty
  hooks (plus `opts.encScale` for monster odds, `opts.lootScale` for item
  abundance, and `opts.branch` for maze width). **R22 Adventure > Floor > Room:**
  `opts.depth` counts FLOORS. Each floor is a SET of sibling rooms hanging off a
  landing; exactly ONE room is the stairs down (it becomes the next floor's
  landing), the rest are dead ends (side chambers, vaults). The true path is the
  chain of stairwells; the deepest floor holds the amulet (`meta.amuletPath`).
  `floorWidth(floor)` = 1 when `branch` is 0 (linear), else 2..7 widening with
  `branch` AND floor depth (R25: the maze widens with difficulty and as you
  descend). Landing/dead-end/amulet scrolls are IDENTICAL in tone and never
  reveal which sibling is the descent (a real maze) - a dead-end's scroll only
  shows the rock wall once you enter it, and entering the stairwell announces
  the next floor. **R26 hints:** `maybeTrueHint` drops a `hint` file (read with
  `cat hint`) in SOME landings naming the true next room; dead ends sometimes
  get a "wrong way" hint. `hintChance` rises with floor depth (~0.12 -> ~0.72),
  never every room. Names come from one shuffled pool via `nextName()`
  (suffixes on exhaustion). NOTE: `vault` is reserved for treasure side-rooms -
  never a room name.
- [src/share.js](src/share.js) - R19/R20: the difficulty ladder
  (`NS.share.LEVELS`: Casual/Normal/Hard/Brutal/Extreme; Custom = sandbox) and
  the adventure-code codec. Each preset also carries `encScale`/`lootScale`/
  `branch` (the maze knob: Casual 0.12 -> Extreme 0.9). `encode({seed,preset,
  depth,dmgScale,hp})` packs 52 bits (version 2 / seed 32 / preset 3 / depth 5
  / dmg*10 5 / hp 5) into 11 Crockford-base32 chars + 1 checksum char, formatted
  `XXXX-XXXX-XXXX`; `decode` is case/dash-forgiving (I/L->1, O->0), returns
  null on any malformed/checksum-failed code, and restores enc/loot/branch from
  the preset (Custom defaults branch 0.3). dmgScale quantizes to 0.1 steps (max
  3.1), depth/hp max 31. (branch/enc/loot are NOT packed - they ride the preset
  index, so the same code rebuilds the same maze.)
- [src/main.js](src/main.js) - boot: start a fresh random dungeon immediately
  (`game.newRandom({})`, no network needed), then fetch `dungeon/manifest.json`
  and room files in the background into `game.setStarter()` so the "Play
  Bashcrawl Quest" menu entry can swap dungeons. `NS.ready` is set (and
  `NS.bootError` on failure) after that fetch settles.
- **Content** lives in [dungeon/](dungeon/) as plain files + a manifest, NOT in
  JS. It is **clean-room original, MIT** - reproduce mechanics, never copy the
  text/code of any GPL source. The GPL reference game (bashcrawl) lives OUTSIDE
  this repo at `w:\tools\reference\bashcrawl-stable-2024.02.09`, so it never
  ships with the app. Consult it for mechanics only; never paste its text/code.
  The hand-authored starter ("Play Bashcrawl Quest") tree, off `/entrance`:
  the `cellar` main path (treasure->amulet, hidden `scriptorium`, `armoury` ->
  `chamber` statue); a hidden `.vault` (R6, found via `ls -a`) teaching
  cp/rm/mv (orb-into-two-sockets door, then rm a cracked-orb + mv a blade onto
  the anvil to forge a `blade`); and the `chapel` garden branch (R7): `altar`
  writes a `.bless`/`.curse` dotfile that the `courtyard` `fountain` reads
  (heal/scald) -> `library` (R9 `tome`: read-loop + case randomized grep/find/
  tree lesson; R10 copyable `light`/`mend` spell scripts) and `aviary` (feed
  the `griffon` via `touch meal`) -> `hall` (R8 ranged `archer` duel, distinct
  from the melee statue). R11 portal: in the courtyard, `ln -s aviary/hall
  portal` then `./gate` (lstat `[ -L ]`). Authored scripts must stay in the
  interpreter's supported subset.

## Invariants (do not break)

1. **The executor is async end-to-end.** A mid-script `read` does
   `await ctx.io.readLine()`. Never make a command path synchronous in a way
   that can't suspend for input.
2. **Here-doc bodies are opaque until the delimiter** (lexer) and only expanded
   at run time per the quoted/unquoted delimiter. This is what makes
   script-writes-a-script work; don't "helpfully" re-scan them early.
3. **stat vs lstat** (`followFinal`) is load-bearing for door/portal puzzles.
   `ls` and `[ -L ]` must lstat; `cd`/`-e`/`-f` must stat.
4. **Game state is in-memory and re-seeded on load/reset.** Only theme + hi-vis
   persist to localStorage. A reload always yields a fresh dungeon (this also
   satisfies the ECT "Firefox reload resets" rule for free).
5. **Authored content stays within the interpreter's supported subset.** We
   control the scripts, so write them to parse cleanly; unsupported syntax must
   degrade to a friendly message, never a crash.
6. **No whitespace between the `#bq-cli` child tags** in the HTML. `#bq-output`
   is `white-space: pre-wrap`, so inter-tag newlines/indentation become rendered
   text nodes that push the input cursor onto its own indented line. Keep the
   prompt/wrap/mirror/input tags adjacent (see index.html).

## UX decisions the user has made (don't reverse without asking)

- **Header is "ECT Bashquest" only** (no Scripps/McClure lines). Logo is the
  project ducky at 36px. Subtitle "Plundering the CLI" (no hyphen) sits on the
  LEFT next to the title; it ellipsizes and then hides (<=720px) when width
  runs short - the menu and Adventure Code widget take precedence
  (user 2026-06-10).
- **Header Adventure Code widget** left of the hamburger: read-only field with
  the current code + copy icon (inline SVG, clipboard API with execCommand
  fallback, 1.2s checkmark feedback). Shown for random dungeons only
  (`game.js updateCodeBox()` on every dungeon load); the "Adventure Code"
  label hides <=1020px (user 2026-06-10).
- **Menu rows (top to bottom, NO dividers):** `New Quest`, `Play Bashcrawl
  Quest`, `Show Quest`, `Show Status`, `Download History` (R23: saves the
  numbered command history as a `.txt` for faculty grading), `Settings`
  (flyout), `Getting Started`, `About` (user 2026-06-10).
- **Settings is a flyout submenu** opening to the LEFT of the menu (same
  ENE-light surface), holding Dark Mode, High Visibility, Status Panel (R3:
  On/Off pill, hides the HUD sidebar; not persisted), and Clear All Local
  Data; it closes whenever the main menu closes (user 2026-06-10).
- **Dark Mode cycles ENE-style** (`Auto → Dark → Light → Auto`) on one menu row
  with a state pill.
- **Menu surface is ENE-light** (white/dark-surface, green border, sycamore
  hover), not iz.css's solid dark-green dropdown.
- **Never use `…` (ellipsis) in menu entries.** Modal prose may; menu rows
  must not.
- **Title-case every word in a menu entry** (`New Quest`, `Show Quest`,
  `Clear All Local Data`).
- **Clear All Local Data renders in red** (`.hr-menu-danger`).
- **Victory popup on winning a random dungeon** (user 2026-06-10): the stairs
  script runs the hidden `bq-victory` builtin (guarded on carrying the amulet),
  which opens the "You Escaped!" window - canvas fireworks (procedural, loop
  self-stops when the modal closes), congratulations text, the Adventure Code
  with copy icon, and at the very bottom the ducky image + "Ducky for the
  win!".
- **Modals are ENE-style standalone windows** (user 2026-06-10: "Look at
  w:\ene standalone windows. I like the style of those" - see ENE's
  `.floating-console`): dark-green (#024230) title bar carrying the window
  name (bold white, 13px) + an &times; close button, 2px green-dark border,
  8px radius, deep shadow, draggable by the title bar (pointer events,
  re-centers on next open). Window titles: `New Quest`, `Getting Started`,
  `About Bashquest` - set via `showModal(title, html)`; bodies have no h2.
- **About is a hostbound-style centered card**: ducky logo, one-liner, Authors
  (Dr. Douglas R. Bowie, Professor Bruce R. Tong - NOT Brandon Saunders, user
  2026-06-10), an Inspirations section linking Bashcrawl
  (gitlab.com/slackermedia/bashcrawl) and Rogue (Wikipedia + the
  github.com/Davidslv/rogue source mirror), the McClure School
  link, and a copyright line.
- **The random dungeon is the default adventure** (boot rolls a fresh Normal
  one); the hand-authored starter lives behind the `Play Bashcrawl Quest` menu
  entry (user 2026-06-10).
- **`New Quest` opens the R20 setup screen** (difficulty ladder + adventure-code
  entry), it does NOT start a dungeon directly; boot stays frictionless (no
  modal). The current dungeon's code shows in its banner and in `status`.

## Theme architecture

`html[data-theme="auto|light|dark"]` + `html.hr-hivis`. CSS variables defined
three times in styles.css: `:root` (light), `html[data-theme="dark"]`, and
`@media (prefers-color-scheme: dark) html[data-theme="auto"]`. The HUD/chrome
colours derive from those tokens. **Watch out:** the auto-dark block's
properties are indented 4 spaces (nested in `@media`); a 2-space-indented
edit/replace_all will silently miss it - keep all three blocks in sync.

The terminal pane is deliberately NOT themed - it always uses the Ubuntu 24.04
GNOME-Terminal look (aubergine `#300A24` bg, white fg) regardless of light/dark.
The 16 SGR colours are the Tango palette in `terminal.js` `SGR_PAL` (bold
brightens fg 0-7, like GNOME's default); `ls` uses Ubuntu dircolors (dirs
`01;34`, exec `01;32`, links `01;36`); the prompt is the Ubuntu coloured
`\u@\h:\w$` (user@host bold-green `.bq-pr-uh`, path bold-blue `.bq-pr-wd`),
with `HOSTNAME=catacombs`.

## Verification harness

Headless Edge against an in-page self-test. [test/selftest.js](test/selftest.js)
(loaded by [test/selftest.html](test/selftest.html)) waits for boot, drives the
terminal like a player, writes a PASS/FAIL line into `#selftest-result`, AND
parks the structured result on `window.__selftest = {pass, log, note}` (read
that via CDP). The harness lives under `test/` (F2); the page carries a
`<base href="../">` so its repo-root-relative paths (`../iz.css`, `src/*.js`,
`images/`, and main.js's `dungeon/` fetch) all resolve from `bashquest/`
unchanged. So a future move is just the move - no per-path rewrite.

**Gotcha:** still serve from the **parent** `w:\tools` (not the repo root) so
`../iz.css` and `dungeon/` resolve like production. Serving the repo root makes
`../iz.css` escape the server root and 404 (the header collapses + the menu
shows by default - that's the symptom). The self-test URL is now
`/bashquest/test/selftest.html`.

**Edge 149 broke `--dump-dom` AND `--screenshot`** (both silently emit nothing
in `--headless=new`; even a `data:` URL dumps 0 bytes - it is the environment,
not the page). Read the result over CDP instead: launch with
`--remote-debugging-port=PORT`, GET `http://localhost:PORT/json`, open the page
target's `webSocketDebuggerUrl`, and `Runtime.evaluate`
`JSON.stringify(window.__selftest)` in a poll loop until it is non-null (the
suite takes ~10s of real time; `--virtual-time-budget` does NOT apply over a
live WS). A working `System.Net.WebSockets.ClientWebSocket` PowerShell driver
returned `{"pass":true,"n":124,"fails":[]}`. Pitfalls found: do NOT pre-kill
`msedge.exe` (it wedges the new instance's devtools server), and parse `/json`
with `Invoke-WebRequest` + `ConvertFrom-Json` (`Invoke-RestMethod` flaked).

```powershell
# from w:\tools
python -m http.server 8849
$edge='C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$port=9361
& $edge --headless=new --disable-gpu --remote-debugging-port=$port `
  --user-data-dir=$env:TEMP\bq-edge http://localhost:8849/bashquest/test/selftest.html
# then over CDP: GET http://localhost:$port/json -> page target ->
#   Runtime.evaluate JSON.stringify(window.__selftest) until non-null
```

## Working style with this user

- **NEVER USE EM DASHES or EN DASHES. EVER.** (user 2026-06-10, emphatic). Not
  in UI text, docs, comments, or replies - and no `&mdash;`/`&ndash;` HTML
  entities either (they render as the banned characters). Use a hyphen "-" or
  rewrite the sentence.
- **Never commit/push** - the user always does it. (See top of file.)
- **Auto mode = make the reasonable call and keep going.** Don't ask clarifying
  questions; the user will redirect.
- Bias toward small, focused edits with concrete file-path/line references. The
  user reads diffs.
- After non-trivial UI changes, run the headless-Edge self-test and include a
  screenshot. They scan images faster than text.
- `TodoWrite` for genuinely multi-step work; skip it for tightly-scoped edits.
- Bundle unrequested cleanups into a fix and log them under **Fixes** in TODO.md.
- **Showing the TODO backlog** - when the user asks to "show todos" (or any
  equivalent), show **Remaining**, then **Deferred**, then **Fixes** - do NOT
  show the **Done** section (user 2026-06-09). Render **Remaining** as **one
  unified table ranked S → L** best-pick-first across tiers, with columns in
  this order: **ID, Feature, Tier, PreReq** - PreReq is the RIGHTMOST column
  (user 2026-06-09) and lists still-queued task IDs that must ship first, `-`
  when none. (The `## Done` section still lives in TODO.md; it's just omitted
  when displaying.)
