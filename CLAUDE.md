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
  `$(())`, IFS field splitting, and a small `*`/`?` glob. **R134 tilde expansion:**
  at the TOP of `expandFields`, a LEADING unquoted `~` (alone or `~/...`) becomes
  `ctx.env.HOME` - so `cat ~/scroll.txt`, `ls ~/entrance`, AND `cd ~` resolve
  everywhere, not just `cd`. A quoted/escaped tilde starts with `"`/`'`/`\` (so the
  raw word's char 0 is not `~`) and stays literal; mid-word `a~b` stays literal;
  `~user` is left literal in v1. `$HOME` is `/entrance` in the base game (so `cd ~`
  goes to the entrance, allowed by the cd-seal) and `/home/adventurer` in Totality
  (where the seal is lifted and `~/scroll.txt` is the home scroll the TM banner
  points at). NOTE: this is separate from `util.tildeDisplay`, which COSMETICALLY
  shows base-game `/x` as `~/x` (there `~` reads as the dungeon root `/`); the
  EXPANSION goes to `$HOME`.
- [src/interpreter.js](src/interpreter.js) - the **fully-async** AST executor.
  Resolution order: shell function -> builtin -> `./path` script -> coreutil ->
  127. Control flow uses thrown signals `{__ctl:'exit'|'return'|'break'|
  'continue'|'reset'}`. `runLine` (terminal) and `runCaptured` (command sub).
  **R68 did-you-mean:** on a 127 (command not found), `nearestCommand` does a
  Levenshtein over the builtin+coreutil names (`bq-*` excluded) plus session
  aliases/functions and prints "Did you mean `X` ?" when something is within 1
  edit (short names) or 2 (longer) - only a suggestion, exit code stays 127.
  **D1 background jobs:** `execList` honours a list item's `&` separator -
  `startBackground` runs it in a subshell-isolated child ctx (env does NOT leak,
  bash-faithful) WITHOUT awaiting, so the prompt/script continues at once; a
  `[N]+ Done` prints on completion. `jobs`/`wait` builtins use the exported
  `listJobs`/`waitJobs`. Single-tab caveat: a background `read` would fight the
  foreground for keystrokes - keep background jobs to timers/output, and have
  game mechanics that must alter the player use a `bq-*` builtin (direct state),
  not subshell env.
- [src/builtins.js](src/builtins.js) / [src/coreutils.js](src/coreutils.js) -
  shell builtins vs "external" commands; `evalCond` is shared by `[`/`test`/`[[`.
  `history` (R23) reads the terminal's session history; `man` (R4) prints
  in-world `MAN_PAGES`; `sleep` is a real wait capped at 5s. **R56 text tools:**
  `tr`/`rev`/`tac`/`nl`/`fold`/`paste`/`comm`/`uniq` (string utilities), a bounded `awk`
  (optional `-F`, `pattern { action }` / `/regex/` / `NR<op>n` / `BEGIN`/`END`,
  `print` of `$0`/`$N`/`NR`/`NF`/strings), `xargs` (builds + runs a command
  from stdin words via `interpreter.runScriptContent`), and `diff` (LCS over the
  lines -> GNU "normal" format or `-u` unified); each has a `MAN_PAGES` entry and
  is in the R65 coverage list. **R75 `less`/`more`:** a forward pager
  (`coreutils.lessC`, registered as both names). In a script (`ctx.interactive`
  false) or when the text fits one screen (PAGE = `$LINES` or 20) it dumps like
  `cat`; interactively it shows a screenful then a reverse-video status line and
  pages via `ctx.io.readKey` (Space/f/PageDown forward, Enter/j/Down a line, G to
  end, q to quit). The transcript is append-only, so paging reveals text DOWNWARD
  (the `more` model) - it does NOT repaint a fixed screen. **R83 cheap commands:**
  `stat` (long inscription via `modeOf`/`ownerOf`/`groupOf`/`lsMode`), `who`,
  `which` (resolves against the builtin+coreutil tables -> `/usr/bin/<name>`,
  `bq-*` invisible), `rmdir` (refuses non-empty), `umask` (`session.umask`,
  default 022), `tee` (stdin -> files + stdout, `-a` appends). **R87 binary
  tools:** `xxd`/`hexdump` (16-byte hex+ASCII; `xxd -r` reverses) + `strings`
  (printable runs, `-n`). **R86 archive:** `tar` (`-c/-x/-t/-v/-f`, a `TAR:`+JSON
  node) + `gzip`/`gunzip` (async, a `GZ:`+`util.gzipB64` node; `gzip -d`==gunzip,
  `-k` keeps). **R85 services (STANDALONE faked systemd; full R84 is future):**
  a lazily-seeded `session.services` + `session.journal`, surfaced by `systemctl`
  (list / `status` / `start`|`stop`|`restart` / `--failed`), `journalctl`
  (`-u`/`-g`/`-n`), and root-only `shutdown` (flavour refusal). **R88 network
  (STANDALONE faked hosts; full R82 is future):** a static `HOSTS` map ->
  `ip a` (bare `ip` prints usage pointing at `ip a`), `ping` (`-c`), `traceroute`,
  `dig` (always answers: a known IP or a deterministic BOGUS A record, never
  NXDOMAIN), `arp`. **R84 system-info (STANDALONE faked /proc + process table):**
  a lazily-seeded `session.procs` (with a CPU/mem hog at PID 666) drives `ps`
  (`aux` = all, bare = yours), `top` (a sorted snapshot), `kill` (`-9`; PID 1
  refuses; **R143** PID `coreutils.SHELL_PID`=1337 - the player's own `-bash`, to
  which `$$` now expands - is FATAL: `kill $$`/`kill 1337` run `NS.game.reset()` +
  `throw {__ctl:'reset'}`, the `$SHELL` death flow, instead of a silent splice;
  Totality obeys the same shared-table rule); `free`/`df` (faked gauges), `du` (walks the REAL vfs subtree summing
  content bytes), and the static `uptime`/`uname`(`-a`/`-r`/...)/`lscpu`/`lsblk`/
  `dmesg`/`env` (dumps `ctx.env`). All of R83-R88 + R84 carry a `MAN_PAGES` entry
  + join `COVERAGE_CMDS`. `hint` (R66) is a builtin. `su` (R24) prompts
  for a password and switches `session.user`; `whoami` (R29) reports it;
  `spells`/`grimoire` (R30) show the spellbook. `groups` (R31) lists the
  player's guild memberships; `sudo` (R41) runs ONE command as root but only
  after it is bought (`session.sudoer`), else the classic "not in the sudoers
  file" refusal. Hidden `bq-*` builtins (excluded from completion/help/grimoire):
  `bq-victory` (amulet-guarded win window), `bq-reveal <user>` (a defeated
  guardian surrenders creds), `bq-learn <spell>` (content teaches a spell),
  `bq-xp <n>` (R39 award XP + level up), `bq-equip weapon|armor|shield ...`
  (R37/R38 set the equipped slot + recompute `$AC`), `bq-feat <key>` /
  `bq-heighten <cmd> <flag>` (R42/R43 grant a metamagic feat / command power
  flag), `bq-sudoer` (R41 grant the right to `sudo`), `bq-join <group>` /
  `bq-unlock chown|join|grant ...` (R31 a beaten trial opens its sealed vault).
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
  hard gate - unknown spells still run. **R127:** `bq-learn` takes a LIST - with
  multiple args it learns the FIRST one not already known and NAMES it (the
  graceful "already mastered" line if all are known); a single arg keeps the old
  behavior (learn-if-unknown, silent if known). `spellstoneScript` is now handed
  the WHOLE pool (the `rng.pick` primary first - ONE draw, byte-identical - then
  the rest of the pool in fixed order, no extra rng), so a stone never silently
  no-ops when the player's class already knows the primary spell. **R130:**
  `spells`/`grimoire` also print (via `builtins.printMasteryPowers`) a **Metamagic
  feats** + a **Heightened Spells** section (the label was "Heightenings" - renamed
  user 2026-06-15) from owned `session.feats`/`session.heightenings`
  (`grep:i` -> `grep -i`) when in Spell Mastery, else a "Spell Mastery is off: ...
  free" line - so the spellbook shows the player's whole bought kit, not just spells.
  `grimoire` lists every spell in **THREE columns** (user 2026-06-15): each cell is a
  green `*` (learned) / dim name (unlearned) padded to a fixed VISIBLE width (`COLW`
  20; ANSI codes don't count), 3 per row - so a selftest slicing it must STRIP ANSI
  (the name is wrapped in colour codes, breaking a raw `\bname\b` match).
- **Monster names (R33):** the `MONSTERS` roster row is now `[funName, ac, hp,
  th, dmg, xp, type]` - a bash/Linux-flavoured display name plus the original
  Rogue creature as the canonical `type` (what R32's Bestiary will group by).
  `addMonster` files a foe by `slug(funName)` (lower-hyphen), `d20Body(name, st,
  victory, gameoverMsg, typeLabel)` announces `<name> (<type>)` once at the top,
  and the carcass text names the `(type)`. The hand-authored statue/warden/
  archer/griffon got fun names too (Stone Sentinel/Chmod Warden/Socket Archer/
  Daemon Griffon) - the warden + archer keep their FILE names (`warden`,
  `archer`) so the gate/su flow and `.hp-*` persistence are unchanged.
- **Spell-Mastery (R42/R43):** a per-delve mode (`session.gated`) where the
  adventurer starts with the FREE tier (bare commands + `;` + forgiving forms)
  and BUYS power. **Defaults ON now** (boot is `newRandom({mastery:true})`).
  Sources of truth: `current.mastery` -> `session.gated` + `$MASTERY` env (set in
  `game.afterLoad`). Controls: the New Quest checkbox (ALWAYS opens CHECKED -
  user 2026-06-11; SM is the intended default), and a **live toggle** at
  **Settings > Spell Mastery** (`game.toggleMastery`
  -> `setMastery`, flips it for the running delve immediately + refreshes the
  prompt). A read-only header **"SM" badge** (`#bq-mastery-badge`, RED = on /
  WHITE = off, via `is-off` + tooltip, `game.updateMasteryBadge`) shows the state
  but is NOT clickable. When OFF, a red `(SM-Off)` flag leads the terminal prompt
  (`terminal.promptHtml`, `.bq-pr-smoff`). Turning it **OFF** first asks a
  confirmation modal (`menu.masteryOffConfirmHtml` -> `mastery-off-go`) since it
  leaves a trail; turning it back ON is free. Every flip is logged in the command
  history as a `#` comment (`terminal.noteHistory`, shows in `history` + the
  download). **Gating is INTERACTIVE-ONLY** (typed input), never scripts:
  - **R43 operators** (pipe, `&&`/`||`, redirs, `$()`, glob) are gated by
    `interpreter.gateInteractive(ast)` - an AST-walk run ONLY in `runLine`
    (`ctx.interactive` true via `makeTopCtx`). `runScript` forces
    `interactive:false`; `childCtx` propagates the flag. A missing feat prints a
    teaching message and the line does NOT run (status 2). `scanSpecials`
    detects `$()`/glob in raw words (single-quote-aware; `$(( ))` is arithmetic,
    free).
  - **R42 flags** (grep `-i/-n/-v/-o/-c/-r/-E`, ls `-a/-A/-R`, find
    `-type/-maxdepth/-exec`, sed `-i`) are gated in coreutils `gateFlags(ctx,
    cmd, args)` keyed on `ctx.interactive && session.gated && !state.hasHeighten`.
    NOTE: `ls -l` and `ls -h` are FREE even in mastery (the basic long/human
    listing that `ll` = `ls -lh` casts - user 2026-06-12); only `-a`/`-A` (reveal
    hidden) and `-R` (recurse) stay earned, so hidden rooms + the `.shrine`
    secret ending remain a bought power. The shop sells `Heighten ls -a` only.
  - **R30/R51 map-reveal SPELLS:** in mastery, an UNLEARNED `find`/`tree` runs an
    APPRENTICE form (not a refusal): `coreutils.spellApprentice(ctx, cmd)` (same
    `ctx.interactive && session.gated && !session.spells[cmd]` guard) makes find
    stop at, and tree mark `[unexplored]`, any dir NOT in `game.discoveredList()`
    (a `discoveredSet()`), so you see only rooms you have visited - not the whole
    maze or its hidden `.shrine`/`.deck`/dotfiles - plus a dim `apprenticeNote`.
    Learning (spellstone / `Tome of Find`/`Tome of Tree`) upgrades to the full
    whole-map version. Non-mastery + scripts always get the full version.
  - Ownership lives in `session.feats` (R43 keys: pipe/chain/redirect/cmdsub/
    glob) and `session.heightenings` (R42 keys `cmd:flag`), granted by `bq-feat`
    / `bq-heighten` (the shop calls these). `state.hasFeat`/`hasHeighten`
    short-circuit to true when `!gated`, so non-mastery dungeons are wholly
    unaffected (and the whole 124-test baseline stays green untouched).
- **Shop (R41):** the generator plants a guaranteed `/entrance/shop`
  (`shopScript(rng, mastery)`), a `while`-loop buy/sell menu wired to `$GOLD`.
  The shop runs AS a script (`interactive:false`) so it freely uses pipes/`$()`/
  `sed` that interactive input would have to buy. `sudo` is a real (minimal)
  builtin gated on `session.sudoer` (set by `bq-sudoer`).
  - **TWO COLUMNS, all rendered by `bq-gear` (JS).** The shop bash is now just
    `bq-gear fixed <mastery> <premium>` (stash this shop's non-rotating wares +
    its rotating-stock TIER) then a loop of
    `bq-gear menu` + read. `bq-gear menu` draws the whole table side by side:
    LEFT = the 6 ROTATING slots grouped under bold-cyan **Weapons / Armor /
    Shield / Spells** sub-headers (gp-sorted within each), under a LIVE
    `Rotating Stock: M:SS` header; RIGHT = the NON-rotating wares (slots 7+,
    gp-sorted low->high) under a `Non-Rotating Stock` header. The LEFT cell is a
    TIGHT row (`ROT_NAME_W` 22, so prices pull in) padded to `SHOP_COL` (44); the
    RIGHT cell is wider (`FIX_NAME_W` 32). Rotating stock is deterministic per
    `(NS.game.seed() ^ Math.floor(Date.now()/120000))` (`NS.rng.create`), so
    re-opening shows the SAME stock for the 2-minute bucket; draws from
    `generator.WEAPONS/ARMORS/SHIELDS`, OR (R44 premium) the stronger
    `generator.TM_WEAPONS/TM_ARMORS/TM_SHIELDS` tables when the shop set the
    premium flag - `bq-gear fixed` stashes it in `session.shopPremium` so `menu`
    AND `buy` (both call `currentGear()`) agree. ONLY the upper-world Totality
    Mode shop is premium (`shopScript(rng, false, true)`); the dungeon's own
    first-floor shop and the re-rooted TM entrance shop stay base-tier. The
    non-rotating wares live in `builtins.fixedWares(mastery, premium)` (healing
    flask - a Greater +20 HP one in premium - and Crown of Sudo always; the
    find/tree Tomes at 999 + feats + heightenings only in mastery), sorted by
    price, each carrying an `action` command line.
  - **`bq-gear buy <slot>`** buys ANY slot: 1-6 = rotating (equip / `bq-learn`
    the scroll); 7+ = `fixedWares[slot-7]`, deducting the price then running its
    `action` via `interpreter.runScriptContent` in the shop ctx. A non-number /
    out-of-range slot just "shrugs" - so the bash `case` is only `s|S`, `q|Q`,
    `"")` (Enter redraws), and `*) bq-gear buy "$CH"`.
  - **The header countdown is LIVE.** `bq-gear menu` registers
    `terminal.liveCountdown(hdrFn)` where `hdrFn` returns the WHOLE header line
    (`Rotating Stock: M:SS` padded + `Non-Rotating Stock`), so only `M:SS` ticks.
    The interval ticks ONLY while a script is blocked on read (`awaitingRead`);
    input freezes it; the next `bq-gear menu` redraw re-registers it. Because the
    span mutates in place, a self-test slicing the transcript by char offset can
    desync - assert on STATIC text (`Non-Rotating Stock`, `+N AC`) not the timer.
  - **The prompt row** is the `(S)ell / (Q)uit Shop` line, then `Gold: $GOLD gp`
    on its own line, then a `Select Choice:` prompt. Empty Enter redraws.
  - **Table layout:** `builtins.shopRow(key, name, price)` (exported) formats an
    aligned, coloured row (bright-yellow slot key, bold Title-Cased name,
    bright-green price, real ESC bytes, 50 visible cols). Both columns use it;
    blank left cells are `rpad('', 50)` so the right column stays aligned.
  - **Selling** goes through `bq-sell <item>`: a `GEM_VALUE` table (gems vary -
    ruby 50, diamond 60, agate 6...), gear at half its `gp`, potions 8, misc 5;
    the `amulet` is unsellable.
  - **R111 black market:** an OPT-IN New Quest toggle (`opts.blackMarket`, gated in
    the dead-end chain `bmOn && (...)` so OFF is BYTE-IDENTICAL, like tricks/respawn).
    When on, `addBlackMarket` plants a `black-market` fence in floor-2+ dead ends
    running `blackMarketScript` = the SAME `bq-gear` machinery but `bq-gear fixed 0 1
    1` (mastery off / premium / a new **FULL** flag). `builtins.fixedWares(mastery,
    premium, full)` with `full` stocks the WHOLE R110 `MAGIC_ITEMS` catalog + premium
    (`TM_WEAPONS/ARMORS/SHIELDS`) gear + spell tomes - each ware carries `mi` (its
    item/spell key). It is ALWAYS THE SAME SHOP: `bq-gear buy` marks `fw.mi` in
    `session.blackMarketBought` (shared), and `fixedWares(full)` filters bought keys,
    so a curio is gone from every market room. `blackMarketBought` re-seeds per delve
    (`afterLoad`) + rides Save/Load + hardcore `optsUsed`. The regular shop keeps its
    R110 ~3-item magic stock (the non-full path). NOTE: the shop loop blocks on
    `read`, so a self-test/screenshot must drive `bq-gear fixed`/`menu` directly, not
    run `./black-market`.
- **Potions to pack (R41):** the generated `potionScript` offers `(d)rink` /
  `(t)ake` / `(l)eave`. Take calls `bq-take <item> <hp> <0|1 harmful> "<msg>"`
  which stashes the (hidden) effect in `session.potions[item]` and adds the
  potion to `$I`; `drink <item>` (a basic spell) reveals + applies it later
  (poison can still `$SHELL`-kill via a thrown `{__ctl:'reset'}`), or sell it.
  The hand-authored STARTER potion stays a simple y/n drink (the `hp-15` test).
- **Typeable-command highlight (R48):** a recurring player confusion is "what do
  I READ vs TYPE". Convention: typeable commands/options are **bright yellow**
  (`\x1b[1;33m`). THREE mechanisms, one look:
  1. **JS surfaces** wrap with `\x1b[1;33m` - `game.cmd()` (banners, `help`,
     `quest`), `generator.hi()` (floor/dead-end/trial scrolls, combat victory/
     loot/amulet messages), `builtins.hi()` (`bq-learn`/`bq-take`/`bq-unlock`).
  2. **scroll.txt files** mark commands with **backticks** (`` `cat hint` ``);
     `util.colorizeCmds` converts them to ANSI at fetch (`main.js`, NON-exec
     files only - exec scripts keep real command-sub backticks). This is the
     only way to colour a `cat`-displayed file body (it can't interpret `\e`).
  3. **dungeon EXEC scripts** use `echo -e "\e[1;33m...\e[0m"` (griffon, gate;
     combat attack-prompt keys are `[Enter]` green / `auto` cyan / `run` red,
     and the Atk bonus is bright purple). The Getting Started modal's `<code>`
     is gold (`.bq-modal-card code`, theme-aware).
- **Bestiary (R32):** foes catalogue themselves as a fight opens via the hidden
  `bq-seen "<type>" "<funName>" <maxDmg>` hook - wired into `d20Body` (all
  generated foes + warden + trial foes) and the hand-authored statue/archer
  (NOT the griffon, a feed puzzle). Stored in `session.bestiary` keyed by
  `(type)` (the R33 split), `{name,type,dmg,count}`, fresh each delve. The
  `Bestiary` hamburger entry opens a window (`menu.bestiaryHtml`, `.bq-bestiary`
  table); the `bestiary` builtin prints the same to the terminal
  (`game.printBestiary`/`bestiaryList`). Once a foe is met, a clickable
  skull-iconed `Bestiary` chip LEADS the backpack (`hud.renderInv`, a
  `.bq-chip-bestiary` span carrying `data-act="bestiary"` so the menu's click
  delegate opens the window).
  - **R108 monster stat blocks:** every foe also shows a clean-room Pathfinder
    ability-score block in the Bestiary. `generator.monsterAbilities(st)` DERIVES
    STR/DEX/CON/INT/WIS/CHA from the foe's combat stats + type (STR from
    damage+to-hit, CON from HP, DEX from AC; mental from a per-type `MENTAL_RULES`
    profile), and `monsterAbilitiesByType(type)` looks the row up via `MON_BY_TYPE`
    so the Bestiary can show a block from just the stored `type`. It is a PURE
    function (no rng, never called inside `generate()`), so the maze is byte-
    identical - the MONSTERS table is NOT reindexed (that would break adventure-code
    reproducibility). The block is DESCRIPTIVE only (the roster's ac/th/dmg stay the
    authoritative combat numbers; abilities are NOT re-applied to combat). Surfaced
    in `game.printBestiary` (an indented mods line) + `menu.bestiaryHtml` (an
    Abilities column of `.bq-best-abil` chips). Monsters may exceed the 10-18 PC band
    (a dragon is STR 34). Reuses `util.abilityMod`; the basis for R107 monster saves.
  - **R145 Monster Abilities mode (OPT-IN; abilities DRIVE combat + ranged foes):** the
    R108 block above is descriptive; R145 makes it MATTER, behind a New Quest "Monster
    Abilities" checkbox -> `opts.monsterAbilities` -> `cfg.monsterAbilities` (a SESSION
    flag, NOT in the 54-bit code - like tricks/respawn/doubleFoes). **`generator.monsterCombat
    (st, type)`** returns `{ranged, gov, dmgMod}`: the governing ability (STR melee / DEX
    ranged via the `RANGED_TYPES` set: snake/rattlesnake/nymph/medusa/phantom/wraith/
    aquator) folds a BOUNDED `dmgMod = clamp(abilityMod(gov), 0, 3)` into the foe's
    damage (capped so a flavor-inflated STR 34 can't explode balance), and ranged foes
    open with a VOLLEY before melee. It is PURE (no rng) and `addMonster` builds it
    AFTER its rng draws, so the MAZE + loot are BYTE-IDENTICAL to OFF for the same seed
    - only the monster SCRIPTS change (an entered adventure code still rebuilds the same
    maze; the flag just makes the foes in it deadlier). Threaded:
    `addMonster`/`respawnFoe` pass `combat` to `monsterScript` -> **`d20Body(..., combat)`**,
    which is null OFF so every emitted expression is byte-identical (`fdmg()` = `RANDOM
    % dmg + 1` when `dmgMod` 0; `volley` = `''` when not ranged). Rides Save/Load +
    hardcore `optsUsed`; surfaced in `status` (`Monsters: ability-driven`). The DEFERRED
    full rebase (replacing the seed-reproducible roster numbers via a codec bump) was
    NOT taken - the opt-in flag is the determinism-safe path the codebase already uses.
- **Equipped-gear glow (HUD):** a backpack chip whose name matches the equipped
  `$WEAPON`/`$ARMOR`/`$SHIELD` gets a green glow (`.bq-chip-equipped`,
  `hud.renderInv`). **The starting dagger/leather now SIT IN `$I` too** (user
  2026-06-14, reversing the old equipped-only decision) so they show as glowing
  equipped chips and the pack matches the stat lines; `freshEnv` seeds
  `I='dagger,leather'`. A death-reset re-grants them via `freshEnv` (loot is still
  lost - the `*-wipes`/`reset-cleared-I` tests now expect `'dagger,leather'`, not
  empty). **Sell/swap keep the pack and slots in sync:** `builtins.doSell` now
  UNEQUIPS a held weapon/armor/shield when its LAST copy leaves `$I` (so the stat
  box / combat never use gear you sold; a SPARE copy keeps it equipped) -
  `sell-unequips-last` / `sell-spare-stays-equipped` tests.
- **R132 duplicate item names:** stacked copies of the same item in `$I` are
  disambiguated as `mace`, `mace.1`, `mace.2`... by **`state.dedupeInventory()`**
  (idempotent - it strips any existing `.N` to the base, then re-suffixes - and is
  hooked into `terminal.submit` AFTER every command, so pickups normalise before
  the HUD/status render). This fixes two things: the equipped-glow now lights only
  the EQUIPPED instance (the equipped env field holds the BASE name, so only the
  bare `mace` chip matches, not `mace.1`), and `equip`/`sell`/`drink` can target a
  specific copy. **`util.baseItem(name)`** strips a trailing `.<digits>` (item names
  are hyphenated, never dotted, so it is unambiguous); `builtins.equipItemB` /
  `sellValue` / `doSell` / `drinkB` look gear/gem/potion STATS up by the base name
  while removing the LITERAL copy from `$I` and keying `session.slots`/`potions` by
  the base. NOTE: a self-test that counts `$I` copies must count by `baseItem`
  (`mace` + `mace.1`), not by an exact-string match (the `dup-pickup-stacks` gotcha).
- **Groups + trials (R31):** the VFS gained a `group` layer - `canAccess` now
  resolves owner -> group (if the player is a member) -> other rwx; nodes carry
  an optional `group`, seeded like `owner`/`mode`. The player's memberships live
  in `session.groups` (default `{adventurer:true}`, re-seeded each delve).
  Commands: `groups` (builtin), `chgrp` (coreutil), and `chown user:group`.
  Hidden hooks: `bq-join <group>` adds a membership; `bq-unlock chown|join|grant
  <args>` is the privileged trial-unlock (chown a vault to adventurer / join its
  guild / chgrp+group-rwx). The generator's `trialRoom` (guaranteed once on the
  first floor-2+ dead end) plants TWO sealed sub-vaults (`cache` 0700 owner-
  locked, `strongroom` 0070 group-locked) each holding a gem, opened by TWO
  guardians (`trialFoeScript`) whose victory runs the matching unlock - so no
  gem is reachable until its trial falls, and ALL the loot needs ALL the trials
  (the perms ARE the per-room tracking). NOTE: trial sub-vaults are dirs named
  `cache`/`strongroom`; the self-test's branch/fork structural counts exclude
  them alongside `/vault$/`.
- **Three ways to win (R12/R14/R21):** the deepest floor's amulet room is the
  endgame hub. (1) **Amulet escape** - `./amulet` then climb to `./stairs`
  (`bq-victory amulet`, guarded on `$I`). (2) **Pit boss** - a `rift/arena/
  pitboss` planted in the amulet room (`generator.addPitBoss`); `bossScript` is
  a d20 fight whose RAGE bonus-damage climbs each round (`let`), HP pool sapped
  3/relic by `bq-bossprep`; victory -> `bq-victory boss`. (3) **Secret** - a
  hidden `.shrine/commune` (`ls -a` to find it) -> `bq-victory secret`. Each
  calls `menu.showWin(ending)`, which picks title/flavour from the `ENDINGS` map
  and appends a status summary (`game.winSummary`, `.bq-win-summary`). NOTE: the
  new sub-rooms (`rift`/`arena`/`.shrine`) are excluded from the self-test's
  branch/fork structural counts (like vaults).
  - **Win screen action row (user 2026-07-06):** `Download Image` / `Download
    History` (a procedural canvas "victory card" PNG + the command-history/
    coverage report, both named `YYYY-MM-DD_HH-MM-SS-<ending title>`) sit
    alongside `Enter Totality Mode` (hidden once already in TM) and `Close` - NO
    `New Quest` button here (that lives only on the main menu; a player who just
    won is more likely to want the image/history than to immediately restart).
    All on one line: `showWin` widens `.bq-modal-card` to 740px (`closeModal`
    resets it back to the 640px default for every other modal).
- **User docs (R17):** `docs/` (index/student/faculty + docs.css mirroring
  `w:\ene\docs` ECT-brand styling), opened by the `Docs` hamburger entry
  (`window.open('docs/index.html')`). Plain HTML, not part of the app bundle.
- **Gold currency (R34):** `$GOLD` is a running numeric total (env, default 0),
  NOT an inventory chip. Gold drops do `let GOLD=GOLD+n` (the generator's
  `goldScript`, monster spoils with a null gem reward, the statue purse). Shown
  as its own line atop the Backpack HUD panel (`hud.js renderInv`, `.bq-gold`)
  and in `status`. Gems/items stay in `$I`. **Loot vanishes (R35):** every
  pickup script ends with `rm -f "$0"` (`$0` is the invoked `./name`) so a
  collected thing leaves the room; potions only `rm` when actually drunk, and a
  `spellstone` crumbles once used. The COPYABLE spell scripts (light/mend) and
  puzzle mechanisms (lock/altar/gate/forge/tome) keep their files. **R90 bigger
  drops:** the generator computes `goldScale = lootScale * clamp(0.8..1.6, 7/
  depth)` (easier/shorter delves pay more per kill) and applies it to the monster
  `goldAmt` (now `5 + rng.range(0, 8+tier)`) AND the `addTreasure` gold (`rng.range
  (10, 30+i*4)`). Totality gold and the flat 30-gold puzzle reward stay UNSCALED
  (the latter keeps the `r53-chmod-solves` test's hard-coded 30 valid).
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
  - **Crits + fumbles (user 2026-06-12):** a **natural 20** (the raw `$ROLL`/
    `$MROLL` before bonuses) is a CRITICAL HIT - it AUTO-hits (ignores AC) and
    DOUBLES the rolled damage, shown as a bold `CRITICAL HIT!`/`CRITICAL!`; a
    **natural 1** is an automatic miss ("fumble"). Branch order in every body is
    `ROLL==20 -> ROLL==1 -> TOTAL>=AC -> miss`, keyed on the bare d20 (not the
    total). Wired for BOTH the player and the foe across `d20Body`, the pit boss
    + Sudozar, the `statue`, and the JS `stalkerFight`; the `archer` is aim-vs-
    wind (no d20) so it has none. (`crit-wired` test; the F10-regression
    `combat-foe-respects-ac` now allows a nat-20 to land at AC 99.)
  - **D5 combat hardening (from the 2026-06-12 audit):** (1) every recursive d20
    `fight()` now has a **round-cap** - `ROUNDS` inits to 0, increments at the top
    of `fight()`, and at `> 300` the fight breaks off (writes the foe's `.hp-*` and
    returns), so a god-mode stalemate can never hang the recursion (`d20Body` + the
    hand-authored `statue`; the boss/Sudozar rely on escalating RAGE). (2) MAXHP is
    now only **SEEDED if unset** (`if [ -z "$MAXHP" ]`) - the old `|| [ "$HP" -gt
    "$MAXHP" ]` auto-bump that could raise MAXHP above its true value is gone
    (all 4 bash bodies + the archer). (3) the pit-boss relic debuff
    (`builtins.bossprepB`) is **capped at 30** (was unbounded items x3), so a
    hoarder cannot trivialise the boss. (4) the `archer`'s **`[Enter]` now FIRES
    the last aim** (a real shot, `if [ -z "$AIM" ]; then AIM="$LASTAIM"`) instead
    of a guaranteed miss - matching melee where Enter = attack. (`d5-*` tests.)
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
    **Player-facing `equip`/`wield`/`wear <name>` (builtins `equipItemB`):** the
    pickup prompt used to be the ONLY chance to equip, so two carried weapons
    couldn't be swapped. This visible builtin equips a piece you ALREADY hold:
    it looks the stats back up by name from `WEAPONS`/`ARMORS`/`SHIELDS` (+ a tiny
    `SPECIAL_GEAR` map for the forged `starforged-blade`) and calls `equipB`.
    `hasItem` is whole-field exact, so `equip bow` won't match `short-bow`; the
    arg is `args.join('-')` so `equip short bow` also works. Nothing is lost (the
    old piece stays in `$I`, the HUD glow just moves); a name not in the pack or
    not gear is refused. The pickup "stow" messages now point at it. NOTE: the
    starting dagger/leather are NOW in `$I` (user 2026-06-14), so they ARE
    re-equippable and sellable like any other gear (the old "equipped-only,
    disposable starter" rule is gone).
  - **R133 weapon-typed attack ability + visible DMG (PC side):** the player's
    to-hit AND damage flow from the EQUIPPED weapon's governing ability - **STR for
    melee, DEX for ranged** - not STR unconditionally. The single source of truth is
    **`builtins.recomputeAttack(env)`**: it swaps the to-hit ABILITY portion of `$ATK`
    via a DELTA against a tracked **`$WABL`** (so the level / class / `it.atk` parts of
    `$ATK` survive), then RE-SUMS **`$DMGBON` = governing-ability mod + `slotSum('dmg')`**
    (worn-item damage). **`$WRANGED`** (`'1'`/`''`) is set on equip from
    **`builtins.weaponRanged(name)`**, which reads a new **`r:1`** flag on the
    `WEAPONS`/`TM_WEAPONS` rows (shuriken + short-bow are ranged); the emitted pickup
    scripts pass only dice, so they stay byte-identical (the flag is looked up by NAME).
    Callers route through `recomputeAttack` instead of folding STR by hand:
    `game.applyAbilities` (sets `WABL='0'` on the FRESH env, then recomputes),
    `builtins.equipB` (weapon swap), `builtins.slotB` (R110 magic-item place/clear -
    after `S.slots` is set, so `slotSum('dmg')` is current), and `doSell` (last-copy
    unequip). `applyItemStats` NO LONGER folds STR -> ATK/DMGBON or `it.dmg` -> DMGBON
    (recomputeAttack owns both), so R110 STR/DEX/dmg items telescope exactly and an
    all-10s melee delve is combat BYTE-IDENTICAL (WABL 0, DMGBON 0). `freshEnv` seeds
    `WRANGED=''`/`WABL='0'`; both ride a merciful revive (the `snapVitals` list) and
    are migrated in `loadState` for a pre-R133 save (no `$WABL` -> WABL = STR mod,
    WRANGED from the weapon, a no-op delta). **DMG is a visible stat:** `status`
    (`Damage: <Weapon> NdM+B per hit (STR|DEX)`), the HUD stat box (a `DMG` row between
    ATK and AC with a source-breakdown tooltip; mirror `#bq-stats` in selftest.html via
    `renderStats`), and the Character Sheet (a Damage vital). The bare display bonus is
    `WBONUS + DMGBON`. **The WEAPON name + dice ride the DMG line, not ATK** (user
    2026-06-14): ATK is the pure to-hit number across all three surfaces; the weapon
    (e.g. `Dagger`) is the DMG row's sub / leads the Damage line / is the Damage vital's
    bold. `status-weapon` still asserts `Mace 2d4+1` (the descriptor stays contiguous on
    the Damage line when DMGBON is 0). Parts (3)/(4) - making MONSTER abilities drive combat + ranged
    foes - are R145 (determinism-sensitive; the roster `ac/th/dmg/hp` are seed-repro).
  - **R39 XP/level:** env `XP` (0) + `LVL` (1). The hidden `bq-xp <n>` builtin
    (called by monster/warden victory blocks) adds XP; every 1000 = a level
    (max 99), each level +10 `MAXHP` (and heals it) and +1 `ATK`; one big award
    can cross several levels. Reset to 0/1 each delve via `freshEnv`. **Combat XP
    scales with the foe's tier** (deeper = more, via the roster `st.xp`).
  - **Non-combat XP scales with FLOOR (`generator.scaleXp(base, floor)`):** the
    USE/SOLVE/UNLOCK rewards - puzzles (`puzzleReward`, base 35), crafting/smelt
    (30), relay solve (35), spellstone learn (20), magic scroll use (15), the
    warden `strongbox` (25, for the su/permission flow) and the R89 respawn
    `strongbox` (20, for the Infiltrator steal) - multiply by `1 + (floor-1)*0.5`
    (floor 1 = base, +50%/floor deeper), so a deep reward is worth more and keeps
    pace with the steepening level curve. Pure arithmetic (no rng), so seeds are
    byte-identical. Loot PICKUPS (gold/gems/treasure) still grant NO XP (material
    reward only) - XP is for the technique, not the pickup; the strongboxes earn
    it because opening them is a distinct learned action (su, or steal) AFTER the
    fight. Puzzles set the floor via a `puzzleFloor` closure var in `addPuzzle`
    (read by `puzzleReward`) so the 10 puzzle fns need no new args; the others
    thread `floor` directly. GOLD rewards stay FLAT (the puzzle's 30 keeps
    `r53-chmod-solves` valid). (The warden strongbox's `grep` "already took"
    check was also comma-anchored, same whole-field fix as the gear pickups.)
  - **R49 survivability:** new PCs start LESS squishy. `freshEnv` equips a
    starting **dagger** (`WEAPON/WDICE/WSIDES/WBONUS/WHIT` = dagger 1d6+1) and
    **leather** (`ARMOR`=leather, `AARM`=2, base `AC`=12), and ALSO seeds
    `I='dagger,leather'` (user 2026-06-14) so the gear shows in the backpack as
    equipped chips. A `$SHELL` death-reset re-grants them via `freshEnv` (loot is
    still lost, so the wipe tests now expect `'dagger,leather'`). The XP-to-level
    curve is `builtins.levelForXp`
    (`T(L)=50*(L-1)*L`: L2@100, L3@300, L4@600, L5@1000 - fast early so `MAXHP`
    grows while fragile, steep late), replacing the old flat 1000/level. The
    remaining R49 levers (raise HP, soften the death penalty, gentler early
    floors, more healing, default Casual) are still backlog.
  - **HUD/status:** a `.bq-stats` block under the HP bar shows `LVL`, an `XP`
    progress bar that fills toward the next level (`.bq-xp-track/.bq-xp-fill`,
    using the R49c curve), `ATK` (`ATK+WHIT`, weapon dice), and `AC`
    (armor+shield) - `hud.js renderStats`, `#bq-stats`. `status` prints the same
    plus Level/weapon/armor lines, and `bq-xp` reports the XP earned + amount to
    the next level. The HUD HP bar's denominator is `$MAXHP` (matches `status`),
    not just the highest HP seen.
  - **R47 auto-attack:** typing `auto`/`a` at the swing prompt sets `AUTO=1`;
    thereafter the loop SKIPS the `read` and swings every round until the fight
    ends. The auto pause is now the **`bq-autowait` builtin** (replaces the bare
    `sleep 0.4`): it waits ~0.4s (watchable) then returns 1 if the player pressed
    **Ctrl+C**, so the bash does `bq-autowait || { AUTO=0; ... }` and **falls back to
    round-by-round** (user 2026-06-14, fixing the old "no mid-auto break"). Ctrl+C
    is caught in `terminal.onKeyDown` ONLY while a script is `running` (so copy still
    works at the prompt), setting an `interruptReq` flag that `terminal.takeInterrupt`
    consumes; a fresh command clears it. The combat body is now TWO `if [ "$AUTO" =
    "1" ]` blocks (autowait, then auto-swing-or-prompt) so the interrupted round
    PROMPTS rather than auto-swinging. Wired into `d20Body`, `bossScript`,
    `sudozarScript`, and the hand-authored `statue` + `archer` (which repeats
    `LASTAIM`). (`ctrlc-*` tests.)
  Output is COLOURISED and laid out to **scan quickly** (user 2026-06-12): each
  round is separated by a blank line and opens with a labelled status line
  `You HP X/$MAXHP  AC ..  Atk +..     -     <Foe> HP A/B  AC ..  Atk +..` (your
  HP green, the foe's red, the rest dim), then a blank line, then the two action
  lines which lead with the OUTCOME in colour and trail the dice math dim in
  parens: `  You hit for N   (d20=R +B = T vs AC ac)` (green) / `  You miss
  (...)` (dim) and `  The <Foe> hits you for W   (d20=...)` (red) / `misses`.
  This layout is shared across `d20Body`, the pit boss + Sudozar, the
  hand-authored `statue`, the JS `stalkerFight`, and the `archer` (a ranged
  aim-vs-wind duel, so it shows the player's AC only). `$MAXHP` (env, set at
  dungeon load, clamped up at combat start) drives the player's X/Y. **R137:** the
  hand-authored Sudozar (`sudozarScript`) + pit-boss (`bossScript`) bodies used to
  print only `<Foe> HP A/B  Rage +N` (no AC/Atk); they now match the shared layout
  - `<Foe> HP A/B  AC <ac>  Atk +<th>  Rage +N` (and the player line gained `Atk
  +$BON`) - so the dragon's AC is visible while choosing to fight.
  **R45 RUN AWAY!:** typing `run` (a `case` on the read input) provokes one free
  Attack of Opportunity (the foe's d20 vs `$AC`) then returns - the foe is NOT
  defeated (the AoO is the cost). **A fled foe KEEPS its wounds:** the script
  derives a PER-CREATURE wound file `HPF=".hp-$(basename $0)"` (so two foes in
  one room never collide - though `populate` currently plants at most one
  monster per directory, the vault's foe being a level down), writes its current
  HP there on flee (`echo -n` so there is no trailing newline) and, since R148,
  at the top of every round too (for the mid-fight resume save), reads it back at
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
- **Chasing stalker (R52):** an OPT-IN relentless hunter, all state in
  `session.stalker` (cleared on death/reset). The generator plants a `den` (a
  dead-end room, floor 2+, `addStalkerLair`/`stalkerLairScript`) holding a
  sleeping `prowler`. Running it WARNS + confirms (y/N), then `bq-stalk wake`
  inits the foe (capturing the prowler script in `st.script`) and the bash
  launches a background `&` pursuit loop (D1): `while bq-stalk active; do sleep 4;
  bq-stalk hunt; done &`. Each `bq-stalk hunt` tick MOVES the prowler file into
  the player's current room (rewrite at cwd + `rm` at the old room - the chase) or,
  if they held still, STRIKES on its own; `./prowler` where it has caught you runs
  `bq-stalk fight` (a JS d20 loop - flee resumes the hunt, slaying it leaves a
  carcass + XP). Crucially, ALL player-HP changes go through
  `NS.state.session.env` DIRECTLY, never `ctx.env` - the bg loop runs in a
  subshell whose env is an isolated copy (the D1 caveat). `st.fighting` pauses the
  hunt tick during a face-to-face fight so the single input channel never double-
  reads.
- **Dev / cheat console (R54):** a hidden `bq-cheat` builtin for the author,
  enabled by `?dev=1` (`main.js` sets `session.dev` BEFORE the boot `newRandom`, so
  it is on for the first delve too) or `bq-cheat on` (`session.dev`; STICKY across
  reset/New Quest, preserved in `state.reset`). It DOES persist across a New Quest -
  the only thing that used to reset was the **visible reminder** (printed once at
  boot), so it LOOKED like dev mode turned off (user 2026-06-14). Fixed by reprinting
  the `[dev mode] cheat console active ...` line in `game.afterLoad` on every FRESH
  load (`clearScreen && session.dev`) - so a New Quest re-confirms the console is
  still on; a death-reset (`clearScreen` false) stays quiet. (`cheat-persists-newquest`
  / `cheat-works-after-newquest` tests.) Subcommands touch `session`/`vfs` directly:
  `god` (invuln - `state.emit` CLAMPS `HP` up to `MAXHP` before listeners run, so
  a combat script's death check never sees <=0), `heal`, `noclip` (`vfs.canAccess`
  returns true), `sudoer`, `mastery on|off`, stat setters, `give`/`equip`/`learn`/
  `learnall`, `tp <path>` (warp past the cd-seal), `reveal`, `fullmap` (toggle
  `session.fullmap`: `hud.renderMap` then charts the WHOLE vfs tree live, marking
  rooms NOT in `discoveredList` gray via `.bq-map-unseen`), `win <ending>`. A
  dev-only `man bq-cheat` page (`coreutils.cheatManPage`, organized sections) only
  resolves while `session.dev`. Hidden from players (bq-* excluded from
  completion/help/grimoire). **R140 legal-arg listing + completion:** a constrained
  subcommand run with NO/bad arg LISTS its valid values bright-yellow, from the same
  tables it acts on - **`builtins.cheatChoices(sub, arg1)`** (give = WEAPONS/ARMORS/
  SHIELDS/MAGIC_ITEMS/gems; equip = the slot then that slot's gear; learn = `allSpells()`;
  win = the ending keys; mastery = on/off; tp = `discoveredList()`; numeric subs return
  null). The dev-only branch in `terminal.complete` (guarded `session.dev`, since
  `bq-cheat` is a hidden bq-*) Tab-completes the subcommand AND its arg from the shared
  **`builtins.cheatSubs`/`cheatChoices`** exports - the same registry the man page points
  at, so all three stay in sync. (`r140-*` tests.)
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
  script for input. **R75 `io.readKey(status)`** is the single-key sibling of
  `readLine` (the `less`/`more` pager): it suspends on `awaitingKey`, draws an
  optional reverse-video status line (`keyPromptEl`, removed when a key arrives),
  and `onKeyDown` consumes ONE key with no echo. `terminal.sendKey(k)` feeds it
  (used by real keystrokes AND the self-test to drive paging headlessly). The
  live command line (`#bq-cli`) is the LAST child of the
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
  - **R55 under-prepared warning (`game.onEnter`):** called from `builtins.cd`
    AFTER `visit`, but ONLY on typed cd (`ctx.interactive`), never in scripts.
    It reads the generator's per-floor band (`meta.floorRec[meta.floorOf[path]]`,
    see generator `recommend()`); if the player falls meaningfully short (2+ of
    Lvl/AC/Atk/HP, or notably under on HP) it prints a NON-blocking caution
    (yellow, or red when severe), then sets `session.dangerFloor` so it warns at
    most ONCE per deepening band. Sub-rooms (vault/rift/.shrine/...) and TM (its
    re-rooted paths aren't in `floorOf`) get no band, so no warning. Reset per
    delve + saved/restored.
  - **R65 command-coverage (`game.commandCoverage`):** a curated checklist of
    teachable CLI commands (`COVERAGE_CMDS`, intersected with the live
    builtin/coreutil tables) vs. what the student actually typed (parsed from
    `terminal.getHistory()`, split on `| & ;` and skipping `VAR=val` + `#` note
    lines). Shown in `status` and folded into the Download History artifact
    (`menu.buildHistoryText`, builds on R23). Returns `{used,unused,total}`.
  - **R66 hint budget (`hint` builtin + `game.hintsInfo`):** `session.hints =
    {used,budget,seen}` (budget = `max(3, floors)` for random dungeons, 5 else;
    reset per delve, saved/restored). The `hint` builtin reads this room's `hint`
    breadcrumb if present (else a generic nudge) and spends one; `cat hint` ALSO
    spends one (hook in coreutils `cat`, deduped per breadcrumb via `seen`
    keyed `cwd|fn`). Over budget still helps, just flags it. Shown in `status`
    and the grading artifact. `hint` is in `BASIC_SPELLS` so `help`/`grimoire`
    list it.
  - **R62 run stats + achievements:** `runStats` is at MODULE scope (survives the
    `$SHELL` death-reset, so deaths accumulate); `statsBegin()` starts a fresh run
    ONLY on a new dungeon (newRandom/startStarter/enterTotality/loadState), never
    in `afterLoad`. `statFoe()` (called from `bq-xp`) counts kills; `statDeath()`
    fires in `reset()`; a single `state.onChange(statsListener)` flags
    `tookDamage` on any HP drop. `winSummary()` gained time/foesDefeated/deaths/
    floorsReached, `badges(ending)` derives the pills (First Blood/Slayer/Pacifist/
    Untouched/Deathless|Phoenix/Save-scummer), and `reset()` prepends a red
    `deathReport()` to the death banner. The listener is ARMED only between
    `armStats()` (end of afterLoad / TM / load) and the next `afterLoad` start, so
    no spurious sounds/damage fire during a load's env churn.
  - **R63 unlockables (`game.trophies`/`recordVictory`/`applyUnlocks`):** wins are
    persisted to `localStorage['bashquest.trophies']` ({wins per ending, total,
    badges}); `menu.showWin` records the victory + badges. `applyUnlocks()` (in
    afterLoad) grants GOLD + a cosmetic `$TITLE` only - NEVER HP, so a code's
    starting HP stays exact - and is SKIPPED when `current.fair` (an entered code
    or the Daily Challenge) so those races stay even. The `Trophies` menu modal
    (`menu.trophiesHtml`) shows endings/badges/perks; `clearTrophies` is wired into
    Clear All Local Data.
  - **R67 guided tutorial (`game.startTutorial`):** a tiny scripted dungeon
    (`/entrance` + `chamber`) with a step machine in `session.tutorial`. The four
    steps (ls -> cat scroll.txt -> cd chamber -> cat scroll.txt) are CHECKED:
    `terminal.submit` calls `game.tutorialStep(line)` after each command, which
    advances when the step's `match` regex matches.
    `skip` ends it. A one-time `localStorage['bashquest.tutorialSeen']` flag drives
    a non-blocking boot pointer (main.js); the `Tutorial` menu entry always works.
    **R117 gating:** `terminal.submit` now calls **`game.tutorialGate(line)` BEFORE
    running the line** - while a tutorial is active it allows ONLY the current step's
    expected command (and `skip`), BLOCKING everything else with a nudge (so a student
    can't wander off the path). Each `TUT_STEPS` entry carries a `match` regex used by
    BOTH `tutorialGate` and `tutorialStep` (so gate-allow == advance, never drift);
    look/read steps are lenient on the arg, but the cd step must be `cd chamber` (not
    `cd ..`). `skip` calls `tutEnd` and returns false (so "skip" never runs as a
    command -> no 127). (`r117-*` tests.)
  - **R69 save slots (`game.listSlots`/`saveSlot`/`loadSlot`/`deleteSlot`):**
    named slots in `localStorage['bashquest.saveSlots']`, each holding a full
    R15 quest code + a timestamp + the adventure code. The Save/Load flyout's
    `Manage Saves` opens the panel (`menu.manageSavesHtml`; the click delegate
    now passes the clicked element so rows can carry `data-slot`). Cleared by
    Clear All Local Data (`game.clearSlots`). The R147 resume records are a
    SEPARATE store (`bashquest.resume.*`); since R148 the panel also lists them
    under an **Unfinished Adventures** heading (`game.listResumes`, Resume /
    Delete per record, "Playing now" for the run being played). Until R148 they
    were never listed here. A loaded slot simply becomes the resume record for
    that run. Clear All Local Data clears both.
  - **R57 classes (`game.CLASSES`/`applyClass`):** Adventurer (default) /
    Warrior (+5 HP, +1 ATK, mace 2d4+1) / Rogue (+1 AC, +25 gold, +3 hints,
    knows find) / Scribe (knows grep/sed/tree/wc; in mastery also the pipe
    feat and grep:i). Picked on New Quest (`opts.cls` -> `current.cls`), applied in
    afterLoad AFTER the spell seed and hints init (so a death-reset re-applies
    it), shown as `$CLASS` in `status`, persisted by Save/Load. **R78 Sysadmin:**
    a FIFTH class locked behind a Totality win - `CLASSES.sysadmin.lockedUntil =
    'totality'`, gated by `game.classUnlocked(key)` on `trophies().wins.totality`.
    `applyClass` grants sudoer + chmod/chown/groups spells + 1 hint, and FALLS
    BACK to Adventurer when a stale code/save selects it while locked. The New
    Quest popdown renders a locked class disabled (`.bq-ng-locked`, "(win Totality
    Mode to unlock)"); the Trophies modal advertises it. **R93 Infiltrator:** the
    thief class - sets `session.infiltrator` (cleared each `applyClass` unless
    chosen), +15 gold, +2 hints, knows find/grep (grep:i in mastery). Its move is
    the visible **`steal <thing>` builtin** (builtins.js `stealB`): on a sealed
    FILE you can see but not open (canAccess x/r both false), a level-sharpened
    roll (0.55..0.85) runs the loot script via `interpreter.runScriptContent`
    (past the perm gate); a botched pick wounds (lethal via `NS.game.reset`).
    Refuses directories (never steal a whole room) and refuses non-Infiltrators.
  - **R106 D20 ability scores (`game.applyAbilities`; first of the d20 chain):**
    six abilities **STR/DEX/CON/INT/WIS/CHA** in env, in the heroic **10-18** band.
    `freshEnv` DEFAULTS all six to 10 (so every modifier is +0 and a plain boot /
    code-entry / programmatic `newRandom({})` is combat BYTE-IDENTICAL to pre-R106);
    a New Quest character-creation choice raises them. The one source of truth for
    every ability bonus is **`util.abilityMod(score)` = floor((score-10)/2)**.
    `applyAbilities` (run in `afterLoad` AFTER `applyClass`, on the FRESH env so it
    is additive-on-base, NOT idempotent on a dirty env) folds the modifiers into the
    EXISTING flat combat stats - **STR -> `$ATK` (to-hit) + `$DMGBON` (the melee
    damage the d20 roll adds; bare `DMGBON` in `$(( ))` since the arith tokenizer
    can't parse `${:-}`)** (**R133 UPDATE:** to-hit + `$DMGBON` are now the EQUIPPED
    weapon's governing ability via `builtins.recomputeAttack` - STR for melee, DEX for
    ranged - so `applyAbilities` sets `WABL='0'` then calls it instead of folding STR
    directly), **DEX -> AC via `builtins.recomputeAC`** (so re-armoring
    keeps it; recompute is `10+AARM+ASHD+amulet+DEXmod`), **CON -> a one-time
    +2/point `$MAXHP` bump (healed to full)**; INT/WIS/CHA are carried for R107
    saves. The chosen scores live on **`current.abilities`** (NOT in the adventure
    code - a player choice like class), so they re-apply on a death-reset and ride
    Save/Load (`save.abilities`) + the hardcore re-roll (`optsUsed`) + NG+
    (`enterTotality`/`enterRealm`). New Quest "Abilities" methods: **R124 Default**
    (every ability 10, the DEFAULT pick now - `chosenAbilities` returns null so there
    is no `opts.abilities` and the delve is combat byte-identical; a player who just
    clicks Begin gets the stock hero), **Standard Array**
    (`game.STD_ARRAY` 15/14/13/12/11/10), **Point Buy** (R120: 5e-style -
    every score STARTS at the floor **`game.POINTBUY_MIN`=8** and is bought up to
    `POINTBUY_MAX`=15 within a 27-point `POINTBUY_BUDGET`, `game.POINTBUY_COST`
    `{8:0,9:1,10:2,11:3,12:4,13:5,14:7,15:9}`; so 8/9 are real PENALTIES; the modal
    grid's +/- `data-act="abil-inc|abil-dec"` route through the menu dispatch ->
    `adjustAbil` clamped to [MIN,MAX], with a live mod + budget readout), or **Random
    Roll** (`game.rollAbilities`, 4d6-drop-low rejected into 10-18 at Begin). `status`
    prints the six + mods; the About box carries an OGL / ORC + d20pfsrd.com clean-room
    notice. Monster ability scores were DEFERRED to R108 (its stated job - it reuses
    `util.abilityMod`).
    - **R121/R122 (penalties count, verified):** a sub-10 score (now reachable via
      R120 point-buy) gives a NEGATIVE `util.abilityMod`, and BOTH AC and HP apply it
      with no clamp at +0: `applyAbilities` does `AC += dexM` and (when `conM`)
      `MAXHP = max(1, MAXHP + conM*2); HP = MAXHP`, and `builtins.recomputeAC`
      RECOMPUTES `10+AARM+ASHD+amulet+dexM+slotSum` (so equip/unequip keep the DEX
      penalty). MAXHP floors at 1 (a CON penalty cannot kill on creation), AC has no
      floor. No code change was needed - the engine already handled negatives; the
      `r121-*`/`r122-*` selftests lock it in (DEX 8 -> AC 11 in leather; CON 8 ->
      MAXHP 8 at L1).
  - **R109 twelve body slots (`game.BODY_SLOTS`; the equipment framework):** two
    HELD items (weapon, shield) + the twelve Pathfinder body-slot TYPES (armor,
    belt, body, chest, eyes, feet, hands, head, headband, neck, **ring x2** =
    ring1/ring2, shoulders) -> `BODY_SLOTS` has 15 entries (`src` = weapon|shield|
    armor|slot). `armor` is the EXISTING body-armor env (`ARMOR`/`AARM`); the
    twelve other worn slots live in **`session.slots`** (`wornSlotKeys()`), EMPTY
    until R110 magic items fill them - so R109 changes no combat number (AC stays
    `10+AARM+ASHD+amulet+DEX`). `slotOccupant(key)` reads held+armor from env, the
    rest from `session.slots`. A hidden **`bq-slot <key> <item>` / `bq-slot clear
    <key>`** builtin (builtins.js `slotB`) places/clears a worn item - R110's magic
    items call it. **R125: the Gear grid is a MODAL, not a sidebar pane** (user
    2026-06-14). The old collapsible `#bq-equip` pane is GONE; the 15-slot grid now
    opens as a **Gear modal** from a **top-half-of-armor icon** (`hud` `GEAR_SVG`,
    cream-chip `.bq-cs-btn` style) that `hud.renderStats` renders on the **ATK stat
    line** (right-aligned via `.bq-stat-atk .bq-gear-btn { margin-left:auto }`, so it
    is NOT static HTML - like the LVL-line quest icon), `data-act="gear-window"` ->
    the menu click delegate -> `showModal('Gear', NS.hud.equipHtml())`.
    **`hud.equipHtml()`** builds the `.bq-equip` two-column `.bq-slot` grid (filled
    bright / empty dashed) shared by the modal. So index.html/selftest.html no longer
    carry `#bq-equip`/`#bq-equip-h` - do NOT re-add them. **Backpack (`#bq-inv-h`)
    and Map (`#bq-map-h`) are still collapsible panes, DEFAULT OPEN** - both go
    through one helper `hud.wireCollapse(headEl, bodyEl, openByDefault)`. The header
    buttons share the `.bq-hud-toggle` class whose font is set EXPLICITLY (not
    `inherit`) to the `.bq-hud-h` look (0.72rem/700/uppercase/accent) so "Gear" /
    "Map" - whose parent is the panel, not a `.bq-hud-h` - match "Backpack" exactly
    (user 2026-06-13). The Backpack toggle is `width:auto` so the gold widget sits
    beside it. The **Map tree uses a Courier monospace font** so the `tree`
    connectors align (`.bq-map-tree` font-family leads with `"Courier New"`). The
    Map header also has a **Zoom button** (`#bq-map-zoom`, magnifier, `data-act=
    "map-zoom"`) that opens the discovered-rooms tree in a larger resizable modal;
    the tree HTML is built once by **`hud.mapTreeHtml()`** (shared by `renderMap`
    and the modal) so both stay in sync.
    `status` prints filled slots + the open ones (the line is labelled **`Gear:`**).
    `session.slots` re-seeds per delve (`freshSlots()` in `afterLoad`), rides
    Save/Load (`save.slots`). Existing gear re-slots (weapon/armor/shield); potions/
    gems keep NO slot.
  - **R110 magic items (`generator.MAGIC_ITEMS`; fills the R109 slots):** a catalog
    of 44 clean-room items (`MAGIC_BY_NAME` for lookup), >=4 per worn slot, each
    `{n, slot, gp}` + any of `{ac, str, dex, con, int, wis, cha, save, atk, dmg}`.
    Equipping goes through **`bq-slot <key> <item>`** (builtins `slotB`) or the
    player-facing **`equip <name>`** (`equipItemB` routes a magic item to its slot;
    a `ring` fills the first free ring1/ring2). `builtins.applyItemStats(env, it,
    sign)` applies/reverses bonuses: **ability bonuses move the EFFECTIVE env score
    and fold the resulting MODIFIER delta into `$ATK`/`$DMGBON` (STR) and `$MAXHP`
    (CON)** - the deltas TELESCOPE exactly across stacking items, so order doesn't
    matter; **DEX + worn-item `ac` are RE-SUMMED in `recomputeAC` (via
    `builtins.slotSum('ac')`), never delta-accumulated**; `save` is summed on demand
    for R107. Unequip (`bq-slot clear`) reverses; **`doSell` takes a worn item OFF
    before selling** (frees the slot + reverses bonuses). The regular shop's
    `fixedWares` stocks ~3 magic items per delve (deterministic by `game.seed()`,
    capped at 800 gp for base / unlimited for premium); the FULL catalog vends at
    R111's black market. `gearGp` returns a magic item's gp so it sells at half.
    Worn items glow in the backpack HUD (`renderInv` adds `session.slots` occupants).
    Rides Save/Load + a merciful revive (`snapVitals`/the merciful branch clone
    `session.slots`). A delve with NO magic items is combat BYTE-IDENTICAL (every
    `slotSum`/delta is 0). **NOTE:** ability/HP/atk/dmg are DELTA-accumulated in env
    (so they survive TM/realm NG+ carry-over, which has no clean base to recompute
    from), while AC/saves are RE-SUMMED - keep that split when adding bonus kinds.
  - **R89 random/respawning monsters (`game.respawnTick`/`respawnInfo` +
    `generator.respawnFoe`):** New Quest "Roaming Monsters" toggle (`current.respawn`,
    rides Save/Load + hardcore `optsUsed`). **NOW ON BY DEFAULT** (user 2026-06-14):
    `main.js` boots `newRandom({...respawn:true})` and the checkbox opens CHECKED; it
    is a SESSION flag (NOT in the adventure code, so the maze stays byte-identical),
    and the BARE `newRandom({...})` default is still off (the self-tests pass explicit
    opts). **`status` shows a `Roaming:` line** (`respawnInfo().on`), and **`cat
    carcass`/`rubble` always notes** (coreutils `cat` hook): the scavenger warning +
    `rm` tip when on, an honest neutral line when off. A slow `setInterval` (18s;
    `respawnTick(true)`
    forces a full scan for tests) walks `meta.floorOf` for DISCOVERED rooms holding
    a `carcass`, ages a per-room mark, and after a couple ticks + an `encScale`-
    scaled `Math.random()` roll consumes the body and plants a fresh
    `generator.respawnFoe(floorIdx, depth, seed, {dmgScale})` (tier centred on the
    room's floor, the SAME `monsterScript` every foe uses, so it drops a carcass
    and re-haunts). `rm carcass` clears the mark -> that room stops respawning.
    ONLY when the player is an Infiltrator (`session.infiltrator`), 1-in-4
    respawns also write an owner-SEALED strongbox (`chown crypt`, `chmod 0700`)
    that ONLY R93's `steal` opens - it is gated in `spawnInRoom`, never dropping
    for other classes (it would be unopenable, unsellable dead content). Engine
    (re)starts at the end of `afterLoad`, stops at its top (across the load
    churn); never in starter/TM.
  - **R91 starting-gold stipend:** a per-preset `startGold` in `share.LEVELS`
    (Casual 60 -> Extreme 0; Custom 20), surfaced by `share.decode`, carried on
    `current.startGold`, folded into `applyUnlocks` (so it inherits the same
    `current.fair`/totality SKIP - races stay even). A hardcore re-roll grants the
    new dungeon's stipend (it is a fresh start, not a carry-over).
  - **R92 difficulty-scaled shop economy (`game.econ()` + builtins):** an `ECON`
    map keyed on `current.preset` returns `{buy, sell}` (Casual buy 0.6/sell 1.5
    -> Extreme sell 0.75; Normal 1x; Totality/starter/unknown 1x). `builtins`
    `currentGear` + `fixedWares` PRE-discount their prices by `buy` (display and
    charge agree; the Crown of Sudo gold-sink is exempt at price >= 9999) and
    `sellValue` multiplies by `sell`. Rides the preset, so an entered code's shop
    is identical for everyone (set on `current.preset` in newRandom AND loadState).
  - **Death rules (`current.deathMode`: classic | merciful | hardcore):** picked
    on New Quest, branch in `game.reset()`. MERCIFUL (R49d) restores the last
    healthy snapshot - `snapVitals()` runs on every emit while HP > 0 (so the
    gameover block's `unset I` can't erase it) capturing env vitals + spells/
    potions/feats/heightenings/groups/sudoer; after the reseed+afterLoad the
    snapshot is written back and HP = MAXHP. HARDCORE rolls a WHOLE new dungeon
    via `current.optsUsed` (same settings, fresh seed; statsBegin makes it a
    new run). Starter/TM fall back to classic. Persisted by Save/Load.
  - **R58/R59 afflictions (game.js engine + `bq-afflict`/`bq-scroll` builtins):**
    a JS setInterval tick engine. POISON: a survived harmful potion adds
    `afflict('poison', 3, 2)` (both the in-room drink branch via `bq-afflict`
    and the pocketed `drink` path); a healing draught cures it
    (`game.cureAffliction('poison')` - never the trap). TRAPS (R59): the
    generator stamps `meta.trapOf[room] = {file,dmg,label}` and plants the
    mechanism file (exec; running it bites); `game.onEnter` -> `checkTrap` arms
    a room-bound affliction (**6s ticks, with a GRACE first tick that does NO
    damage** and re-states the disarm - user 2026-06-13, "by the time I read the
    message I'm dying") that checks the VFS each tick. **Per-tick damage is CAPPED
    at ~ceil(MAXHP*0.25) (min 2)** in `tickAffliction` so a deep/extreme trap can
    never one-shot a low-HP delver (you always get the grace tick + several bites
    to react); poison keeps its flat dmg. The trap
    dies when the file is `rm`'d or `chmod -x`'d (sets `session.disarmedTraps`),
    and leaving the room silences it (it re-arms on re-entry). Ticks write
    straight to the terminal; HP <= 0 (after the god-mode clamp in emit) calls
    `reset()`. Afflictions show in `status` and are cleared by every load
    (`afterLoad`) - they do NOT ride Save/Load.
  - **R107 saving throws (5e-style; `game.savingThrow`/`saveBonus`):** a save is
    `d20 + saveBonus(ability)` vs a DC - ONE save per ability, NO 3e FORT/REF/WILL
    split. `saveBonus(ability)` = `util.abilityMod(env[ability])` + worn-item save
    (`builtins.slotSum('save')`, the R110 Cloak of Resistance / Ring of Evasion) +
    `floor(LVL/2)`. `savingThrow` rolls a nat 20 = auto-save, nat 1 = auto-fail.
    Wired where `afflict()` carries a `dc`: **traps** roll a DEX save (DC `12 +
    floor`, set in `checkTrap`) and **poison** rolls a CON save (DC 13, set at the
    `bq-afflict`/`drink` call sites) - a success HALVES that tick's bite (shown
    inline in `tickAffliction`). `status` prints a Saves line (the six bonuses).
    Monster-effect saves can reuse the same API (foes carry R108 ability scores).
  - **R58 magic scrolls:** `populate` scatters `scroll-of-mapping|passage|seeing`
    (exec, self-rm FIRST - passage changes the cwd, after which `$0` would
    resolve wrong). `bq-scroll` -> `game.castScroll`: mapping reveals the
    current floor's rooms (via `meta.floorOf`), passage teleports to a random
    reachable room (and runs `onEnter` there - a trap can be waiting), seeing
    reveals every pocketed potion's effect.
  - **R64 assignment mode (`game.startAssignment`/`assignmentReport`,
    `menu.buildAssignment`/`parseAssignment`):** an assignment code =
    `'BQA1.' + gzipB64(JSON {t: title, c: adventure code, r: required[]})`. The
    `Assignment` menu modal has a student section (paste -> `startAssignment`:
    decodes the adventure code, starts it `fair` + mastery OFF, then records
    `session.assignment = {title, req, from}` where `from` is the history length
    - grading counts ONLY commands typed after the start) and a faculty section
    (title + preset + a checkbox grid of the coverage commands plus the `pipe`/
    `redirect` concept tokens -> a copyable code). Progress shows in `status`;
    `menu.buildHistoryText` appends the graded `[PASS]` report (the hand-in).
    `session.assignment` SURVIVES the death-reset (state.reset leaves it; the
    reseed keeps the same dungeon) and rides Save/Load; any other new dungeon
    clears it.
    - **R73 deeds:** an assignment req token can be a `deed:<key>`
      (puzzle/forge/trap/relay/trial/win) instead of a command. `session.deeds`
      (a sibling of `assignment` - survives death, rides Save/Load, cleared on a
      new dungeon) is bumped by `game.recordDeed(key)`: the hidden `bq-deed`
      builtin (from the generated puzzle/forge/relay scripts), the trap-disarm
      tick (`trap`), `bq-victory` (`win`), and `bq-unlock` (`trial`).
      `assignmentReport` grades `deed:*` tokens against `session.deeds` and
      carries a friendly `label` (shown in `status` + the `[PASS]` report). The
      builder's "Required deeds" grid feeds them through the same `req` array.
    - **R80 mastery curriculum:** the builder's "Start owning (turns on Spell
      Mastery)" section ticks feats (pipe/chain/...) and heightenings
      (grep:i/...) the student STARTS with; they pack into the BQA1 code as
      `m`/`f`/`h`. A curriculum forces `dec.mastery = true` in `startAssignment`,
      and `game.applyAssignmentGrants()` (called from `startAssignment` AND
      re-applied in `afterLoad`) turns mastery on + grants them, so they survive
      a death-reset and ride Save/Load. No curriculum -> the R64 default (fair,
      mastery off) is unchanged.
  - **R15 Save/Load (`game.saveState`/`loadState`):** `saveState()` serializes
    the WHOLE run - the mutated `vfs.getRoot()` tree PLUS env + session (spells,
    groups, feats, potions, bestiary, credentials, totality) PLUS cwd + the
    discovered-rooms map - to JSON, then `util.gzipB64` (native
    `CompressionStream` gzip + base64url; a `'u'` raw fallback) so it drops into
    a `?save=` URL (read on boot in `main.js`). `loadState(code)` rebuilds the
    FRESH dungeon baseline first (regenerate from the saved adventure code for a
    random dungeon, or reseed the starter) so a later death still restarts clean,
    THEN overlays the saved tree via `vfs.setRoot(tree)` (which leaves `pristine`
    alone) and restores env/session/cwd/discovered. Menu: **Save/Load Quest**
    flyout -> **Save Quest** (Download CSV + read-only code) / **Load Quest**
    (Choose CSV File / paste code), `menu.js`. **R147 split:** `buildSave()`
    builds the snapshot OBJECT synchronously and `applySave(save, resume)` is
    the ONE restorer; `saveState`/`loadState` are thin gzip wrappers around
    them, and the R147 autosave reuses both (there is no second serializer). A
    Load of a random run also writes it as that run's resume record.
  - **R147 resume where you left off (owner-approved 2026-10-05; `game.noteCommand`
    / `autosave` / `findResume` / `resumeRun` / `vetResume`):** an opt-in autosave
    of the live run, so a reload or a closed tab need not cost the run.
    - **When it writes:** `terminal.onSubmit` calls `noteCommand()` after EVERY
      finished command. That ARMS the run (`current.armed`; a fresh, untouched
      dungeon, the boot one included, is never recorded) and writes at once. A
      `state.onChange` listener (`resumeListener`) also saves 400ms after an IDLE
      change (a poison or trap tick, resting, an idle death-reset) but skips while
      `terminal.busy()`, so a half-run script (loot granted, file not yet `rm`'d)
      is never captured. The one exception is a fight round (R148): every fight
      loop writes the foe's HP to its R45 wound file and runs the hidden
      `bq-checkpoint` builtin (`game.checkpoint`, scripts only) at the top of each
      round, a clean point, so a reload mid-fight keeps both sides' damage. (Through
      R147 a reload mid-fight resumed from just before that command.) `enterRealm`
      saves HOME just before an ssh trip (realms never save).
    - **The record** (`localStorage['bashquest.resume.<KEY>']`, KEY = `runKey()`:
      the adventure code, `STARTER`, or `TM-<seed in base36>` since R148; neither
      name can parse as a code): a plain header
      `{v:1, code, when, floor, depth, cls, lvl, secs, data}` (the offer's labels
      plus the prune timestamp; `code` holds the KEY) whose `data` is `util.gzipB64` of `{save:
      buildSave(), hist, foes, deaths, hurt, scum, fair, fq, fqn}` (plus `tms`, the
      sudo charm's current room, on a Totality record only). That is the
      R15 snapshot plus what a quest code leaves out on purpose: the terminal
      history (`terminal.setHistory` puts it back), the run timer as ACCUMULATED
      SECONDS (`runStats.start` is back-dated on resume, so time away never
      counts), the run stats, `current.fair`, and the R103 courier contract. A
      record is ~15-45KB (raw JSON would be 50-340KB, and the docroot origin's
      5MB of localStorage is shared by every tool). No Sets/Maps exist in the run
      state; the only conversions are the ones Save/Load already does
      (`discovered` map <-> array) plus the timer.
    - **Cap 5** (`RESUME_MAX`), pruned by `when` after each write (an unreadable
      header sorts oldest). A quota error drops the oldest OTHER record and
      retries, then gives up silently; every storage touch is try/catch, so full
      or blocked storage just means no resume. A write ticket per record
      (`resumeTicket[key]`, plus `resumeEpoch` that Clear bumps) drops a gzip that a
      newer save of THAT record or its delete overtook; until R148 one global ticket
      let a delete of one record drop another run's write.
    - **Never resumable** (`resumable()`): the Daily Challenge (`current.daily`, a
      race; this matches Save/Load, where a loaded daily stops counting as one),
      Boss Rush, ssh realms, the tutorial, a won run, and a run whose offer is
      still open (`current.offerPending`, R148). Through R147 Totality and the
      starter were excluded too (no code of their own); R148 keys them.
    - **Endings:** `menu.showWin` calls `finishRun()`, which deletes the record and
      sets `current.finished` so later commands never re-save it. A HARDCORE death
      deletes it (`reset` discards that dungeon). A classic or merciful death keeps
      the SAME run (same code, deaths counted), so its record is OVERWRITTEN with
      the post-death state: a reload can never undo a death.
    - **Boot:** unless a `?save=` link is present, `main.js` calls `findResume()`,
      which vets records newest first, DELETES each one that fails, and passes the
      first good one to `menu.offerResume`. That window is LOCKED (`.is-locked`: no
      close button, Escape and backdrop clicks ignored, terminal input blurred),
      titled "Resume Your Adventure?", lists the code, difficulty, floor, class and
      Lvl, time played and last played, and has exactly two buttons: `Start fresh`
      (deletes that record and keeps the boot dungeon) and `Resume` (`resumeRun` ->
      `applySave(save, {w, rec})`, which also restarts the respawn engine and the SM
      badge for the RESUMED run's settings). A resume earns no Save-scummer badge,
      since the run's stats simply carry on. `showModal`/`closeModal` always clear
      the lock, so no other window inherits it.
    - **`vetResume(key, w, rec)` is the ONE validator** and is strictly
      type-restricted: an unknown key, a wrong type, a version mismatch, or a
      snapshot that is not the run its key names (a random dungeon at that code,
      the starter, or the Totality run with that seed, R148) discards the whole
      record; it walks the entire VFS tree too. **Gotcha:** its
      `SAVE_KEYS` list mirrors `buildSave`. Add any new snapshot field there too,
      or every new record is silently discarded (`r147-vet-fresh` fails loudly).
      Bump `RESUME_VERSION` if the record shape changes.
    - **Not captured** (exactly as with Save/Load): shell functions
      (`session.funcs`), active afflictions, an awake stalker, and the faked
      services/process tables. Clear All Local Data calls `clearResumes(true)`,
      which also halts writes until its reload.
    - **R148 (the four R147 owner questions, answered 2026-10-05; user: "fix the
      BashQuest resume decision questions too", every recommended option):**
      - **Locked offer kept** ("Keep it locked").
      - **A started code offers its record** ("Both", part 1). New Quest with an
        Adventure Code, a pasted assignment code and Play Bashcrawl Quest call
        `menu.offerSavedRun()` -> `game.checkSavedRun()`, which sets
        `current.offerPending` until Resume or Start fresh, so the fresh copy behind
        the offer cannot overwrite the record (before R148 a re-pasted assignment
        code silently did, on the first command). The offer reads "This adventure
        already has unfinished progress" then.
      - **Manage Saves lists every record** ("Both", part 2; see R69 above).
        `game.resumeByCode` saves the run being left first, then resumes.
      - **Fights save each round** ("Save each round"): `d20Body`, the pit boss,
        Sudozar and the starter's `statue` run `echo -n "$MHP" > "$HPF"` then
        `bq-checkpoint` at the top of `fight()`. A reload mid-fight plays like
        fleeing, without the parting blow (said so in the faculty guide). Runs in
        progress when this shipped keep their old fight scripts in the saved tree.
      - **Starter and Totality resumable** ("Both"). A resumed Totality run
        REBUILDS its world: `generator.totality(seed, TM_GEN_OPTS)` is a pure
        function of the seed (the same options `enterTotality` uses), so
        `applySave` seeds that as pristine, overlays the saved tree, and restores
        `tmSudoHome` (R141's anchor) plus the charm's current room from `tms`. A
        death therefore restarts the Totality world, not the save. If the rebuild
        does not match the save (`rootpw`/`homeRoom` differ after a generator
        change) it falls back to the Load rule. Load Quest of a Totality code keeps
        its older rule (the saved tree becomes the restart point). A starter
        Resume waits for the boot fetch (`starterSettled`).
      - **Also fixed:** `applySave` clears `session.realmStack`, so `exit` after a
        Resume, Load or slot load can never drop you back into a realm you left.
  - **R44 Totality Mode (`game.enterTotality`, `isTotality`, `rootpw`,
    `homeRoom`):** a new-game-plus reached from the **Enter Totality Mode** button
    on any win window. It seeds `generator.totality(seed)` (a full Ubuntu `/` that
    CONTAINS the re-rooted delve at `~/entrance = /home/adventurer/entrance`),
    sets `session.totality`, keeps the player's gear (NG+), drops them at
    `~/entrance`. **R138: TM has NO effect on Spell Mastery either way** (user
    2026-06-14) - it neither forces SM off nor on, it PRESERVES the live setting.
    `enterTotality` captures `keepMastery = session.gated` and sets
    `current.mastery = keepMastery` (it does NOT clear `gated`/`feats`/
    `heightenings`), so SM rides across entry unchanged AND a TM death-reset
    (`afterLoad` -> `gated = current.mastery`) keeps it the SAME - never
    auto-enabling SM the player never turned on (the reported Sudozar-death bug).
    The flag unseals the **cd-seal** (see `builtins.cd`: outside TM,
    `cd` to a real path above `/entrance` is refused) and makes the prompt + map
    HOME-aware (`util.tildeDisplay`, `hud.renderMap` show `/` as `/`, `~` =
    `/home/adventurer`). `current.totality`/`homeRoom`/`homeDir`/`rootpw` drive
    `afterLoad` so a TM death-reset restarts at `~/entrance` (not the now-missing
    `/entrance`) and `terminal.restHeal` rests in the right room
    (`game.homeRoom()`). GOAL: the **Sword of Root** in `/root` (root-owned 0700),
    guarded by the Red Dragon **Sudozar** (`generator.sudozarScript`). The
    root-gated finale teaches the whole R24 perms stack: a `sudo` charm grants
    sudoer, `sudo cat /etc/shadow` (root 0600) reveals `meta.rootpw`, `su root`
    lets you enter `/root`, and slaying Sudozar exports `sword-of-root` then fires
    `bq-victory totality` (the `'totality'` ending, title "The Sword of Root", in
    `menu.js` `ENDINGS`).
  - **R82 SSH portals (`game.enterRealm`/`exitRealm` + builtins `ssh`/`logout`):**
    `ssh <user>@<realm>` travels to another themed realm and `exit`/`logout`
    returns - a SESSION STACK. `vfs.snapshot()`/`restore()` (new) capture BOTH the
    live tree AND the pristine baseline, so `enterRealm` pushes
    `{vfs snapshot, cwd, discovered, the `current` record, prompt user/host, users}`
    onto `session.realmStack`, then `generate()`s a deterministic themed realm
    (seed = hash(home seed, host); theme/preset from the `REALMS` map) and seeds it
    (its OWN pristine, so a realm death reseeds the realm, not home). The player's
    ENV + session (HP/GOLD/XP/$I/spells) is NOT reset - **your pack rides across**.
    `exitRealm` pops + `vfs.restore`s the exact world. The `ssh` builtin does the
    liturgy: first-connect host-key fingerprint (yes/no -> `session.knownHosts`),
    then the shared wayfarers' pass (`man ssh` reveals `wayfarer`) OR `ssh -i <key>`
    if you carry that item. A TYPED top-level `exit` inside a realm pops instead of
    exiting (guarded on `ctx.interactive && realmStack.length`, so scripts are
    unaffected). The realm hosts are in the R88 `HOSTS` map too (so `ping
    greenwood.realm` works). `realmStack` is cleared by newRandom/starter/TM.
    Save/Load inside a realm saves that realm standalone (the stack is not
    serialized - a v1 limitation; you are not stranded, the realm is a normal
    winnable dungeon).
  - **TM is POPULATED + REPLAYABLE (seed-driven):** `generator.totality(seed)`
    seeds a believable Ubuntu (system files across `/etc /var /usr /boot`) and
    scatters seed-randomized content through `/opt /usr/local /usr/share
    /usr/games /var/lib /var/cache /srv /mnt` via `pickStash()`: end-game-tuned
    monsters (`tmMonster`), hoards (`tmLoot`), a `shop`, and an `armory` of
    TM-only gear (`TM_WEAPON`/`TM_ARMOR`/`TM_SHIELD`, stronger than the base
    tables). The **sudo-charm room and the throne-room name are RANDOM per seed**
    (not the old fixed `/opt/toolshed` + `/root/throne`); `/etc/shadow` stays
    fixed (real Linux), and a `/etc/motd` breadcrumb NAMES this delve's charm
    room. `meta.sudoRoom`/`sudoExe`/`throneRoom` carry the chosen paths and
    `game.tmInfo()` exposes them (the self-test navigates by them, never by a
    literal path). `enterTotality` rolls a fresh `seed` each time, so the layout
    changes every delve. **R141 - the sudo charm MOVES on a TM death-respawn:** a TM
    death is classic (`vfs.reseed` restores the pristine tree, charm back at its
    ORIGINAL stash), which made the charm memorisable. `game.reset` now, right after
    the reseed and ONLY when `current.totality`, calls
    `generator.relocateTmSudo(current.tmSudoHome, randomSeed)` - it tears down the
    just-restored `sudo`+`scroll.txt` (+ rmdir the empty stash), plants them in a
    FRESH stash room (drawn from the module-scope `TM_STASH_PARENTS`/`TM_STASH_NAMES`
    pool, guaranteed `!= home`), and rewrites `/etc/motd` to name the new room.
    `current.meta.sudoRoom`/`sudoExe` are updated so `tmInfo` + the seedStartQuests
    "find the charm" target track it (afterLoad/seedStartQuests run AFTER the move).
    `current.tmSudoHome` (set in `enterTotality` = the ORIGINAL `meta.sudoRoom`) is
    the STABLE reseed anchor the relocation always tears down from - it never changes,
    while `current.meta.sudoRoom` follows the live spot. A fresh random seed per death
    varies the destination, so each respawn hides it anew. Not a re-roll of the whole
    TM (the rest of the layout - shop/armory/throne/Sword of Root - stays put).
    (`r141-*` tests.) The standard dirs are also filled with believable
    command binaries (`/bin /usr/bin /sbin /lib ...`, empty exec files via a
    `bins()` helper - a `/bin/bash` file is safe because the interpreter resolves
    the `$SHELL` death-sentinel by NAME before touching any file) and config
    files (`/etc/*`, `/proc/*`, `/dev/*`, `/var/log/*`), so the system reads like
    a real Ubuntu box, not empty folders. `game.tmBriefing(write)` is the shared
    goal+steps+death-warning text: `bannerTotality` prints it on entry (player
    stays at `~/entrance`), and `printQuest` REPRINTS the whole thing for `quest`
    so the rules can be re-read any time. The death warning is red and points at
    Save/Load Quest (TM death wipes gear + restarts fresh; a loaded save becomes
    the restart point) with a save-scumming wink.
- [src/rng.js](src/rng.js) + [src/generator.js](src/generator.js) - R18
  procedural dungeons (inspired by Rogue, `w:\tools\reference\rogue`). `rng.js` is a
  seeded mulberry32 (deterministic - same seed => same dungeon, the basis for
  R19/R20). `generator.generate(seed, opts)` returns `{entries, meta}` of VFS
  records; the scripts it emits are plain bash the interpreter runs (keep them
  in the supported subset). `opts.depth` / `opts.dmgScale` are the difficulty
  hooks (plus `opts.encScale` for monster odds, `opts.lootScale` for item
  abundance, and `opts.branch` for maze width). **Game Mode (`opts.gameMode`):**
  how much bash DEPTH the planted challenges demand - an axis ORTHOGONAL to
  difficulty (deadliness). `MODE_RANK = {apprentice:0, itadmin:1, guru:2}`,
  defaulting to **guru (full gamut)** when unset so direct `generate()` calls +
  every PRE-mode adventure code reproduce unchanged. The dead-end dispatch chain
  wraps each set-piece in `modeRank >= N && (existing cond)`: warden gate + trial
  need rank>=1 (IT Admin), relay + stalker need rank>=2 (Guru); puzzle + crafting
  always run. `addPuzzle` filters an ORDER-PRESERVED ranked pool by `rank <=
  modeRank` (grep/rev:0, hydra/chmod/cut/diff/tac/comm:1, awk/sed:2) so guru
  yields the exact original pool -> guru dungeons reproduce byte-for-byte (the
  `&&` short-circuits so guru consumes identical rng). The chosen mode rides the
  adventure code (`meta.gameMode`; see share.js). UI default = apprentice (boot +
  New Quest); the New Quest "Game Mode" radio group sits ABOVE the difficulty
  ladder. **R22 Adventure > Floor > Room:**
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
  never a room name. **R13-style relay puzzle (procedural):** `addRelay`
  (guaranteed once on a floor-2+ dead end, like the trial) turns that room into
  a spire: a `button` flips a `.direction` dotfile and re-points the `elevator`
  symlink between the ground `foyer` (down) and the hidden `.deck` (up); the
  deck holds three base64 `fragment-*` files that decode+concat into a payload
  whose sha256 `assemble` checks. The target hash is baked at GENERATION time
  via the sync `coreutils.sha256js` (exported for this) over a deterministic
  ASCII `relayPhrase(rng)`, and the fragments are `btoa(line)` - so the whole
  thing stays deterministic per seed. Solving it grants a gem. The `foyer` and
  `.deck` sub-rooms are excluded from the self-test's branch/fork structural
  counts (alongside `vault|cache|strongroom|rift|arena|.shrine|crucible`).
  **R53 command-puzzle encounters:** `addPuzzle` (in the dead-end chain after
  the stalker; guaranteed once on a floor-2+ dead end, more by chance 0.08)
  picks from a pool of room-puzzles, each = a teaching scroll + a checker
  script + a reward (`puzzleReward`: a floor-scaled XP award + 30 gold, AND
  `bq-deed puzzle` for R73): `puzzleGrep` (grep the
  beast's weakness out of `lore`, answer at a read prompt), `puzzleHydra`
  (count the KINDS of head: `sort heads | uniq | wc -l` - `uniq` was added to
  coreutils for this), `puzzleChmod` (`chmod -x horror` then `./banish`, the
  checker is `[ -x horror ]`), `puzzleRev` (`rev keystone` -> speak the word to
  `./mirror-lock`), and `puzzleSed` (`sed -i` cleanses a corrupted litany;
  EXCLUDED from Spell-Mastery delves where -i is shop-gated). **R71** added five
  read-and-answer puzzles via a shared `answerPuzzle(roomPath, data, scroll,
  exe, answer, who, deedNote)` helper (data file + scroll + a `read ANS` checker):
  `puzzleCut` (a sigil from a `|`-ledger), `puzzleAwk` (a `/regex/` column from a
  `census` - the bounded awk supports `/re/`, NOT `$1=="x"`), `puzzleDiff` (the
  forged word between two seals), `puzzleTac` (the last `logbook` entry),
  `puzzleComm` (the name two sorted rosters share via `comm -12`). These need NO
  pipe/redirect, so they are Spell-Mastery safe and sit in the BASE pool (only
  `puzzleSed` is mastery-excluded). Wrong answers
  sting (-3 HP with a death check). **R60 crafting:** `addCrafting` (same
  chain, chance 0.05, guaranteed once) plants a `crucible` DIR + `./smelt` in a
  dead-end, but SCATTERS the two reagents in nearby chambers the player passed -
  `iron-shard` one room back (`up(roomPath,1)`, the landing), `dragon-ember` two
  rooms back (`up(roomPath,2)`) - a small fetch quest teaching relative paths +
  cross-room `mv` (the scroll teaches `mv ../iron-shard crucible/` and
  `mv ../../dragon-ember crucible/`). Placement is DETERMINISTIC (string ops, no
  rng draw), so seeded dungeons still reproduce byte-for-byte. Bringing BOTH into
  the crucible then `./smelt` forges the `starforged-blade` (3d6+2, +1 hit;
  bq-equip + `$I`). The `crucible` dir is excluded from the structural counts.
- [src/share.js](src/share.js) - R19/R20: the difficulty ladder
  (`NS.share.LEVELS`: Casual/Normal/Hard/Brutal/Extreme; Custom = sandbox) and
  the adventure-code codec. Each preset also carries `encScale`/`lootScale`/
  `branch` (the maze knob: Casual 0.12 -> Extreme 0.9). `encode({gameMode,seed,
  preset,depth,dmgScale,hp})` packs **54 bits** (gameMode 2 / version 2 / seed 32
  / preset 3 / depth 5 / dmg*10 5 / hp 5) into 11 Crockford-base32 chars + 1
  checksum char, formatted `XXXX-XXXX-XXXX`. **54 bits exceeds Number's
  float-exact range, so pack/unpack are BigInt.** `decode` is case/dash-forgiving
  (I/L->1, O->0), returns null on any malformed/checksum-failed code, and restores
  enc/loot/branch from the preset (Custom defaults branch 0.3). dmgScale quantizes
  to 0.1 steps (max 3.1), depth/hp max 31. (branch/enc/loot are NOT packed - they
  ride the preset index.) **Game Mode** (`NS.share.MODES = [guru, apprentice,
  itadmin, guru]`) is the NEW top 2-bit field: it occupies bits that were 0 in
  every PRE-mode code, so old codes decode as `guru` (index 0 = the full-gamut
  behavior they were built under) with all other fields + checksum intact, and a
  new guru code packs byte-identically to the old encoder. So the same code +
  mode rebuilds the same dungeon. **R81 theme rides the code via LENGTH:** theme 0
  (catacombs) keeps the legacy **12-char** code byte-for-byte (`encode` early-returns
  the old layout); a non-zero theme adds a **4-bit** top field (`THEMED_BITS =
  [4].concat(BITS)`, 58 bits; widened from 3 when the roster passed 8 themes - 58
  still fits the 12 data chars' 60-bit cap) and renders a **13-char** code
  (`XXXX-XXXX-XXXXX`). `decode` tells them apart by length (12 -> theme 0, 13 ->
  read the 4-bit theme, 0-15), so old codes + default codes never move and only
  themed codes are longer. There are now **11 themes** (0 catacombs + greenwood/
  fey/ravenmoor/perdition + R94-R97 stacks/starship/cloud/frostfell/necropolis/
  clockwork), each with a 27-name `mon` roster + amulet/boss/secret `endings`.
- **R81 theme packs (`generator.THEMES`):** a theme swaps the generator's
  VOCABULARY only - the maze, mechanics, and the monster STATS/canonical `type`
  are untouched. THEMES[0] (catacombs) reuses the existing `ROOM_NAMES`/`ATMOS`/
  `SENSE` arrays, so its rng draws + output are byte-identical (back-compat). A
  module-level `activeTheme` is set at the top of `generate()` (and reset to
  THEMES[0] in `totality()`); the module-level scroll/monster helpers read it.
  `rng.pick(activeTheme.atmos/sense)` is one draw regardless of length, so
  atmosphere/sense never shift the maze; themes 1+ have shorter `rooms` arrays so
  their `rng.shuffle(rooms)` gives them their OWN deterministic maze (cross-theme
  same-seed mazes differ - acceptable; same code = same theme = same maze).
  Monster names: theme 0 keeps the hand-authored bash name; each other theme has a
  full **27-name `mon` roster** (difficulty-ordered to match the MONSTERS tiers),
  used by `monName(theme, i)`; the Bestiary still groups by the unchanged `type`
  (so e.g. "Brimstone-Hob (hobgoblin)"). The hand-authored warden/archer/trial
  foes keep their fixed names (theme-neutral). **Theme-specific ENDINGS** (user
  2026-06-13): each non-catacombs theme carries an `endings` map
  (amulet/boss/secret -> {title, grats, text}); `menu.winHtml` looks up
  `THEMES[theme].endings[ending]` first, else the generic `ENDINGS`. Totality's
  theme is 0 (no override), so its `totality` ending is always the generic one.
  The theme rides the code + Save/Load; `meta.host` -> `env.HOSTNAME` (prompt/who/
  uname) in `afterLoad`; New Quest has a **Theme** dropdown (built from `THEMES`).
- **2026-06-13 batch (themes + economy + QoL) - non-obvious bits:**
  - **R98 themed traps:** `generator.THEME_TRAPS` (per theme key); catacombs keeps
    the exact 3 in order so its `rng.pick` is byte-identical. **R102 per-theme
    sound:** `theme.playThemeCue(key)` (THEME_CUES), played from `afterLoad` only on
    a fresh load (`clearScreen`), not a death-reset.
  - **R99 trick monsters (OPT-IN, determinism-critical):** an `opts.tricks` flag
    (New Quest "Trick Monsters" checkbox; a SESSION flag, NOT in the code, like
    mastery). The dead-end dispatch branch is gated `tricksOn && (...)` so OFF
    SHORT-CIRCUITS before any `rng.chance` -> OFF delves are BYTE-IDENTICAL. v1 =
    `trickMimic` (a `chest` that is a `monsterScript` Mimic), `trickCipher`
    (base64-encoded weakness), `trickSwarm` (a `swarm/` dir cleared by glob/xargs).
    v2 = `trickForkBomb` (`fork-bomb` spawns `clone-1..8`; `rm fork-bomb clone-*`
    then `./contain`), `trickZombie` (`./reanimated` -> `bq-zombie wake` injects PID
    6666 `[zombie] <defunct>` into the `ps` table; reap with
    `ps aux | grep`/`kill -9 6666` - the `bq-zombie` builtin removes the proc, and
    `coreutils.procs` is EXPORTED so it can), `trickSerpent` (a `serpent` symlink to
    `.coil` that `cd`-loops; `[ -L serpent ]` + `rm serpent` then `./serpent-bane`).
  - **R103 ssh fetch-quests:** `plantCourier()` writes `/entrance/courier` (runs
    `bq-courier` -> `game.fetchQuestAct`) on every HOME random delve in `afterLoad`.
    The quest (`session.fetchQuest`) assigns a realm+relic; `enterRealm` lays the
    relic at the realm entrance if it is the target; it rides home in `$I` (R82);
    `./courier` pays escalating gold on delivery. Cleared on a new dungeon.
  - **Pickup overhaul (`generator.pickupScript`):** weapons/armor/shields ALWAYS
    prompt equip-or-stow (no auto-equip); duplicates ALWAYS stack in `$I` (no
    refuse-and-delete - `treasureScript`/`monsterScript` spoils dropped their grep
    checks too). `terminal.complete` tab-completes equip/wield/wear/drink/sell args
    from `$I`.
  - **R112 magic-scaled gear drops:** `generator.gearForTier(tier)` picks a
    deterministic weapon/armor/shield by `tier%5` (NO new rng draw - it reuses the
    already-rolled tier, so the rng sequence is unshifted); `addMonster` sets the 7th
    `monsterScript` arg `gear` only when `reward && tier%3===0` (and nulls the gem
    reward) so non-gear delves are byte-identical. `magicGearSpoils(foeName,gear,
    foeHp)` is the victory block: it computes a magic `+N` at KILL time from
    `GAP=foeHp*100/MAXHP` (>=200 -> +3, >=120 -> +2, >=70 -> +1, else +0) and
    offers equip-or-stow - a kill far above your weight class drops a more magical item.
    **R129 (the enchant PERSISTS):** the `+N` is recorded with `bq-enchant <item> $PLUS`
    into **`session.enchants`** (keyed by base name) on BOTH the equip and stow paths,
    and `builtins.equipItemB` folds the stored `+N` back into WBONUS/WHIT (weapon) or
    AARM/ASHD (armor/shield) when you equip it later - so STOWING a drop no longer
    strips its magic (the old gotcha). Rides Save/Load (`save.enchants`) + a merciful
    revive; cleared on a death-reset with the rest of the loot.
  - **Amulet ward:** `builtins.recomputeAC` adds **+2 AC** when `amulet` is in `$I`
    (the amulet pickup also bumps AC immediately); `bq-victory amulet` is a NO-OP in
    Totality (`session.totality`) so the amulet does not re-win there.
  - **Totality:** `bins()` now writes a `binStub(n)` = `<name> "$@"` so `/bin/*`
    DELEGATE to the real command (silent no-ops gone); the `$SHELL` sentinel still
    intercepts a path-run `/bin/bash` before content. The Red Dragon's `hoard`
    (apex TM relics + 3000 gold) is warded by a `.dragon-ward` file (a flame-gout if
    touched early) that the Sudozar victory `rm`s. **Loot economy raised:** monster
    gold `12+rng.range(0,16+tier*2)`, treasure gold `rng.range(25,60+i*8)`, gems
    `GEM_VALUE` ~1.5x (sell tests updated to 75/165/113).
- [src/main.js](src/main.js) - boot: start a fresh random dungeon immediately
  (`game.newRandom({mastery, gameMode:'apprentice', respawn, tricks, blackMarket,
  monsterAbilities})`, no network needed - **R146:** SM + Roaming + Trick Monsters +
  Black Market + Monster Abilities are all passed `true`, so a new player's FIRST
  delve has them ON, matching the New Quest checkbox defaults), then fetch `dungeon/manifest.json`
  and room files in the background into `game.setStarter()` so the "Play
  Bashcrawl Quest" menu entry can swap dungeons. `NS.ready` is set (and
  `NS.bootError` on failure) after that fetch settles. NOTE: `newRandom`'s INTERNAL
  `!!opts.x` fallbacks stay OFF (a bare `newRandom({})` is still tricks/market off),
  so the byte-identical determinism self-tests are unaffected - only this boot call
  and the two checkbox `checked` attrs flip the UI defaults.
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
  portal` then `./gate` (lstat `[ -L ]`). **R13 spire** (off `/entrance`): a
  `button` toggles a `.direction` dotfile and RE-POINTS the `elevator` symlink
  (`rm` + `ln -s`) between the ground `foyer` (down) and the hidden `.deck`
  satellite room (up) - physical `cd elevator` rides it; the deck has three
  base64 `fragment-*` files to decode + concatenate (`base64 -d fragment-1 >
  payload`, then `>>`) and `./assemble` checks the **sha256** fingerprint
  (hard-coded target) to grant `star-chart`. Authored scripts must stay in the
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
4. **Game state is in-memory and re-seeded on load/reset, and a reload always
   BOOTS a fresh dungeon.** localStorage holds PREFERENCES / meta (theme +
   hi-vis + a11y, trophies, save slots, scoreboard, daily bests, tutorial-seen,
   hud width, and New Quest prefs) plus, since **R147** (owner-approved
   2026-10-05), up to five opt-in **resume records** of the live run
   (`bashquest.resume.<KEY>`, see the R147 note under the R15 Save/Load
   entry). A record is only ever OFFERED, in a locked Resume / Start fresh
   window (at boot over that fresh dungeon, or when its code is started again,
   R148), or resumed by an explicit Resume click in Manage Saves (R148), and
   never restored silently. That
   keeps the ECT "Firefox reload resets" rule: the app comes up at its
   defaults, and only an explicit click brings a run back. Never add a path
   that restores a run without that click.
5. **Authored content stays within the interpreter's supported subset.** We
   control the scripts, so write them to parse cleanly; unsupported syntax must
   degrade to a friendly message, never a crash.
6. **No whitespace between the `#bq-cli` child tags** in the HTML. `#bq-output`
   is `white-space: pre-wrap`, so inter-tag newlines/indentation become rendered
   text nodes that push the input cursor onto its own indented line. Keep the
   prompt/wrap/mirror/input tags adjacent (see index.html).

## UX decisions the user has made (don't reverse without asking)

- **Bare `cd` (no argument) does NOTHING** - it never warps the player home to
  the entrance, unlike real bash's `cd` -> `$HOME` (`builtins.cd` returns 0 early
  on no target). Players move only on purpose, via an explicit room name or
  `cd ..`. The entrance scroll, the `cd` man page, and docs/student.html all
  teach `cd ..` (not bare `cd`); the R55 caution points at `cd ..`. Resting at
  the entrance is still a BLANK-line Enter (`terminal.restHeal`), unrelated to
  `cd` (user decision).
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
- **Menu rows (top to bottom, NO dividers):** `New Quest`, `Tutorial`,
  `Play Bashcrawl Quest`, `Arcade` (flyout: Daily Challenge (R61/R101) / Boss Rush
  (R104) / Scoreboard (R105) - user 2026-06-14), `Save/Load Quest`
  (flyout: Save Quest / Load Quest / Manage Saves), `CLI` (flyout), `Bestiary`,
  `Settings` (flyout), `Assignment` (R64, directly below Settings - user
  2026-06-12), `Getting Started`, `Docs`,
  `Trophies`, `About`. `Tutorial` sits directly
  below `New Quest`, and `Trophies` directly above `About` (user 2026-06-11).
  `Bestiary` only shows once a foe has been catalogued
  (`syncBestiaryEntry`, on menu open). `Trophies` (R63) and `Tutorial` (R67) are
  always shown. The Settings flyout holds Dark Mode, High Visibility, **Colorblind
  Mode** (R70), **Sound Effects** (R70), Status Panel, Spell Mastery, and Clear
  All Local Data.
- **Daily Challenge (R61):** `menu.startDaily` rolls a fresh dungeon from
  `menu.dailySeed()` - a 32-bit integer hashed from the UTC date (YYYYMMDD), so
  everyone playing the same calendar day races the IDENTICAL dungeon (preset
  `normal`, mastery follows the current setting). Deterministic gen + adventure
  codes already supported this; the menu entry is the whole feature.
  `menu.dailySeed`/`startDaily` are exported for the self-test. **R101 daily
  leaderboard:** the `Daily Challenge` row now opens a MODAL (`menu.dailyHtml`:
  date + your best today + a Play button -> `daily-play` -> `startDaily`). A daily
  run passes `daily: true` (-> `current.daily`); on a win `game.recordScore` calls
  `recordDailyBest(current.seed, ...)`, keeping the HIGHEST-scoring run per seed in
  `localStorage['bashquest.dailyBest']`. `dailyBestFor(seed)` reads it; cleared by
  Clear All Local Data.
- **2026-06-13 backlog batch (R98/R100/R104/R105) - non-obvious bits:**
  - **R98 theme v2 voice:** `generator.THEME_VOICE` (per theme.key: `loot`
    adjectives + `voice` lines; catacombs ABSENT so it keeps its exact wording).
    `lootFlavor(g)` indexes a loot adjective by the GEM, `themeVoice(floor)` indexes
    a voice line by the FLOOR - both pure (NO new rng draw), so theme-0 structure +
    every existing code reproduce byte-for-byte; only non-catacombs flavour TEXT
    moves. Applied in the treasure gem (`addTreasure`) + dead-end/trial scrolls (the
    gate room keeps the dead-end scroll, so it is themed too).
  - **R100 ascension mutators:** `current.mutators` (a `{fog,noShops,glass,
    doubleFoes,permadeath}` object; ride Save/Load + `optsUsed`, NOT the 54-bit code,
    like tricks/respawn). **Double Foes** is the ONLY gen-side one (`cfg.doubleFoes`
    just raises the monster `rng.chance` threshold - same draw count, so OFF is
    byte-identical). `game.applyMutators` (in afterLoad after `applyAbilities`) does
    the runtime ones: Fog (`hud.mapTreeHtml` filters the map to the cwd's ancestor
    path), No Shops (`removeShops` walks the vfs and rm's shop/black-market files),
    Glass Cannon (half `$MAXHP`, +2 `$ATK`/`$DMGBON`), Permadeath (forces
    `deathMode` classic over merciful). New Quest has 5 checkboxes; `status` lists
    the active set.
  - **R104 Boss Rush:** `Boss Rush` menu row -> `game.startBossRush` ->
    `generator.bossRush(seed)` = a NESTED arena chain (`/entrance/arena-01/arena-02/
    ...`), one per theme, each holding that theme's apex foe (`MONSTERS[last]` named
    via the theme roster) with escalating stats. `bossRushFoe` is a `d20Body` whose
    victory heals +45 and names the next arena, except the LAST which fires the new
    `bossrush` ending. `game.applyBossRushLoadout` (in afterLoad on `current.bossRush`)
    gives a champion kit (130 HP, greatsword, plate, 2 flasks) so it is a pure fight;
    it survives a death-reset (the seeded tree is pristine). `bannerBossRush` + an
    ENDINGS `bossrush` entry.
  - **R105 faculty scoreboard:** every win -> `game.recordScore(ending)` appends
    `{name,cls,ending,score,coverage,time,...}` to
    `localStorage['bashquest.scoreboard']` (capped 200). `scoreFor` = level*100 +
    gold/5 + foes*20 + coverage*15 + floors*30 - deaths*40. The `Scoreboard` menu
    row opens a ranked per-class table (`menu.scoreboardHtml`) with **Download CSV**
    (`scoreboardCsv` via the new `menu.downloadFile`). Cleared by Clear All Local Data.
- **CLI is a flyout submenu** holding the in-game-command actions: `Show Status`
  (`status`), `Show Quest` (`quest`), `Download History` (`history`, R23: saves
  the numbered command history as a `.txt` for faculty grading). Each row shows
  the underlying command as a muted monospace hint (`.bq-menu-cmd`, on a
  `.bq-menu-cli` flex row). `download-history` still downloads the file; the
  others run the command via `game.runCommand` (user 2026-06-11).
- **Save/Load Quest is a flyout submenu** (R15, like Settings, opens LEFT) with
  `Save Quest` / `Load Quest`. **Save Quest** packs the whole run into one
  gzip+base64url quest code and offers it two ways: a **Download CSV** button
  (a `field,value` CSV whose `code` row holds the quest code, named
  `YYYY-MM-DD-hhmmss-<AdventureCode>.csv`) and a read-only code field with a
  copy icon. **Load Quest** reads that CSV back (`Choose CSV File` ->
  `menu.parseQuestCsv` pulls the `code` row) OR takes the code/link pasted into
  its field. (`menu.buildQuestCsv`/`parseQuestCsv` are exported for tests.)
  Both flyouts close when the main menu closes (`menuOpen` clears every
  `.bq-submenu`). The four flyouts (Arcade, Save/Load, CLI, Settings) are MUTUALLY
  EXCLUSIVE: `menu.toggleFlyout(id)` closes every open `.bq-submenu` before
  opening the target, so two never overlap (user 2026-06-11). The `Arcade` flyout
  (user 2026-06-14) holds `Daily Challenge` / `Boss Rush` / `Scoreboard`; its
  leaf rows keep their original `data-act` values so their dispatch handlers (and
  the r101/r105 self-tests that click `#bq-menu [data-act="..."]`) are unchanged.
- **Settings is a flyout submenu** opening to the LEFT of the menu (same
  ENE-light surface), holding Dark Mode, High Visibility, Status Panel (R3:
  On/Off pill, hides the HUD sidebar; not persisted), and Clear All Local
  Data; it closes whenever the main menu closes (user 2026-06-10).
- **The status panel (HUD) is RESIZABLE widthwise** (user 2026-06-13): a
  `#bq-hud-splitter` between the terminal and the HUD (`hud.js initSplitter`,
  pointer-drag) sets `#bq-hud`'s `flexBasis` (clamped 180-640px) - drag LEFT to
  widen, since the HUD is right-docked. The width PERSISTS to
  `localStorage['bashquest.hudWidth']`. The splitter hides with the panel
  (`toggle-hud`) and below the 760px stacked breakpoint.
- **Dark Mode cycles ENE-style** (`Auto → Dark → Light → Auto`) on one menu row
  with a state pill. **The default is Light** (user 2026-10-09, like Inflight):
  `theme.js` `DEFAULT_THEME`, plus the static `data-theme="light"` on index.html
  and selftest.html (so the first paint is never dark) and the menu pill's
  `Light` text. A stored choice of any of the three still wins.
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
  8px radius, deep shadow, draggable by the title bar (`menu.makeDraggable`) AND
  **fully resizable from ANY edge/corner** (user 2026-06-13: was CSS `resize:
  both`, only the bottom-right + fought the flex-centering). `menu.makeResizable`
  adds eight `.bq-resize-*` handles (n/s/e/w + corners) that adjust width/height/
  left/top per the dragged edge, decoupling from flex centering on grab (like
  drag). **`.bq-modal-card` MUST be `position: relative`** so those absolute
  handles anchor to the CARD's edges, not the full-screen `.bq-modal` overlay
  (else they sit at the screen corners and the window edges are not grabbable).
  `min-width/height` clamp, `closeModal` clears the inline width/height/
  position so the next open re-centers at the 640px default; the body is
  `flex:1 1 auto` so it grows/scrolls. Window titles: `New Quest`, `Getting
  Started`, `Character Sheet` - set via `showModal(title,
  html)`; bodies have no h2. (About is not one of these windows; see below.)
- **Character sheet (`game.characterSheetHtml`):** a full character-sheet modal -
  the same data as `status` (name/title/class/level, HP/AC/Attack/Gold vitals, the
  six abilities + mods, saving throws, the 15 equipment slots, backpack) laid out
  as a `.bq-cs-*` card. Opened from a **RED d20 icon** (white lines on a cream
  chip, `.bq-cs-btn`, an inline-SVG hexagon die) in the HUD stats box's HP row,
  `data-act="character-sheet"` (tooltip "Full Character Sheet") routed through the
  menu dispatch. Mirror the button into selftest.html.
- **Quest log (R113/R114, `game.questLog`/`questLogHtml`):** a Quest Log modal
  opened from a **scroll icon** (`.bq-cs-btn.bq-quest-btn`, a parchment inline-SVG
  in the same cream-chip style as the d20). It is **rendered on the LVL stat line**
  (right-aligned via `.bq-stat-lvl .bq-quest-btn { margin-left:auto }`) by
  `hud.renderStats` (the `QUEST_SVG` const), NOT static HTML - so it is NOT in
  index.html/selftest.html (only `#bq-stats` is, which renderStats fills).
  `data-act="quest-log"` routes through the menu dispatch. The list is **DERIVED
  on demand** (no parallel store - it rides
  Save/Load + the death-reset for free): `questLog()` returns entries
  `{cat, size, done, name, note?, objectives?}` from the systems already tracked -
  the Main goal (amulet / Sword of Root in TM / boss-rush gauntlet; `done` when the
  amulet/sword is in `$I`), R103 courier fetch-quests (`session.fetchQuest` + a
  delivered tally `fetchCount`), the R64 assignment, and R73 deeds (`DEED_ORDER`,
  each a Side accomplishment struck through when `session.deeds[k]`). `cat` is one
  of Main/Side/Fetch/Assignment/Deed (coloured chip `.bq-quest-cat-*`), `size` is
  S/M/L. **R114: an assignment IS a custom quest** - its `title` is the quest name
  (tagged `custom`), `assignmentReport().items` are the objectives (struck through
  as each req command/deed is satisfied), and the quest is `done` when all pass.
  `questLogHtml()` renders `.bq-quest-item` rows (a completed quest/objective gets
  `.is-done` -> `text-decoration: line-through`). Because it derives, NOTHING new
  was added to `saveState`/`loadState`/`afterLoad`/`state.reset`.
  - **R115 acquired quests (`session.quests`):** the derive-only rule above was
    RELAXED with a real store layered ON TOP. `session.quests` holds serialisable
    descriptors `{id, cat:'Side', size, name, note, reward:{xp?,gold?}, goal,
    claimed}`. **Kept ENTIRELY game-side** (NO generator change), so every seeded
    dungeon + adventure code stays byte-identical (the whole risk that pushed this
    off `addQuest` generator hooks). The player STARTS with a couple of seeded
    quests (`seedStartQuests`, called from `afterLoad` + `enterTotality`): home
    mazes get "Amass 100 gold" + "Explore 8 rooms"; Totality gets "Find the sudo
    charm" (visit `meta.sudoRoom`); realms/starter/boss-rush get none. They GATHER
    more as they explore: `discoverQuestAt(path, ctx)` (called from `onEnter`,
    before its floorOf early-return so it runs in TM too) offers a **scout** notice
    in ~1/3 of side rooms - deterministic per `(seed, path)` via `questHash` (stable
    across re-entry/Save-Load), capped at 4, only on NON-true-path rooms, aimed at a
    real true-path room two floors deeper (`deeperScoutTarget`, never the amulet
    floor so it doesn't dup Main). **Completion is DERIVED** from the goal vs. live
    state by `questGoalDone(goal)` - goal types `gold` ($GOLD>=n) / `rooms`
    (discovered count>=n) / `visit` (target discovered) / `carry` (target in $I);
    `questDone(q)= claimed || goalDone`. The reward is **granted ONCE** by
    `checkQuests(ctx)` (also from `onEnter`): it marks `claimed`, adds gold to env,
    and awards XP via `NS.builtins.table['bq-xp']`. **`checkQuests` falls back to
    `NS.state.session.env` + a no-op writer** when the ctx is partial (a programmatic
    `onEnter` has no `.env`) - the under-prepared selftest calls `onEnter` with an
    env-less ctx, so this guard is load-bearing. `session.quests` re-seeds per delve
    (cleared in `state.reset`, re-seeded in afterLoad) and rides Save/Load
    (`save.quests`); `buildTruePath()` is re-run after a load so scouts still
    discover/complete. The quest engine is the ONLY change outside game.js/state.js
    (plus the CSS chip + selftest).
  - **R116 XP-worth:** every `questLog()` entry now carries a `reward {xp?, gold?}`,
    rendered as a `.bq-quest-reward` chip (accent, dimmed when `.is-done`) to the
    right of the name in `questLogHtml`, AND listed in the terminal `quest` output
    (`printAcquiredQuests` - a Side-quests checklist with worth). Sources: acquired
    quests carry their own reward; Deeds show the BASE XP from `DEED_REWARD`
    (puzzle/relay 35, forge 30, trial 25; trap/win none - the real grant scales by
    floor via `generator.scaleXp`, so the log shows the representative base); Fetch
    shows the courier gold (`60+fetchCount*25`); Boss Rush its `1500+floors*200`;
    Main-amulet, Assignment, and rewardless deeds show no chip. `questRewardText(r)`
    formats "+N XP  +M gold".
  - **R119 terminal `quest`:** the typed `quest` command prints the FULL `questLog()`
    (every category - Main / Fetch / Assignment / Side / Deed - with `[x]`/`[ ]` done
    state + the R116 reward worth + indented assignment objectives) via
    `game.printQuestLog`, after the prose goal-hint lead, so the terminal view matches
    the Quest Log modal (it used to list only the Side acquired quests). The Totality
    branch reprints its briefing then the same full log.
  - **Selftest harness:** `run()` is now wrapped in `runGuarded` so a mid-run throw
    lands on `window.__selftestError` (with a stack) instead of a silent
    `window.__selftest === null` timeout - probe that field when a run "captures no
    result".
- **About uses the standard ECT About box** (user 2026-10-07: Nightshift's About
  box is the standard for every ECT app). `src/iz-about.js` is a byte-for-byte copy
  of the canonical file in Nightshift (`W:\tools\nightshift\src\iz-about.js`, repo
  OHIO-ECT/nightshift); never edit the copy here, recopy it when the canonical one
  changes. It brings its own overlay, frame, CSS and close handling (icon, Close,
  backdrop, Escape), so it is not a `#bq-modal` window. `menu.js` holds the content
  in `var ABOUT` and opens it with `showAbout()` (which lazy-loads the script if a
  cached page lacks the tag): the ducky logo, the "Plundering the CLI" line, the old
  card's description, its Inspirations line (Bashcrawl and Rogue, named without
  links now), the d20 / OGL / ORC notice, Authors (Dr. Douglas R. Bowie, Professor
  Bruce R. Tong; NOT Brandon Saunders, user 2026-06-10), and `../Ohio-Primary-Logo.png`.
  The license sentence is the default MIT one, matching LICENSE. `dark` follows
  `data-theme` (auto reads the OS), `hiVis` reads `html.hr-hivis`, and `fontSize`
  scales the box with the hi-vis root font.
- **The random dungeon is the default adventure** (boot rolls a fresh Normal
  one); the hand-authored starter lives behind the `Play Bashcrawl Quest` menu
  entry (user 2026-06-10).
- **`New Quest` opens the R20 setup screen** (difficulty ladder + adventure-code
  entry), it does NOT start a dungeon directly; boot stays frictionless (no
  modal, except the R147 Resume / Start fresh offer when an unfinished run was
  autosaved). The current dungeon's code shows in its banner and in `status`.
  **Game Mode, Class, and Death Rules are native `<select>` dropdowns** (user
  2026-06-12), each built by `newGameHtml`'s `selectControl(id, label, options)`
  helper. **Each choice's description rides ON its option text** ("Name -
  description", user 2026-06-12), so it shows in the open list AND on the closed
  select (full-width, the closed value truncates rather than ballooning).
  `beginNewGame` reads them with `$('bq-ng-gamemode'|'bq-ng-cls'|'bq-ng-death')
  .value`. **Game Mode** (Apprentice default - the TOP control) sets how much
  bash depth the challenges demand (rides the code; see generator/share);
  **Class** (R57, Adventurer default; a locked R78 class is a `disabled` option);
  **Death Rules** - Classic (full wipe), **Merciful (the DEFAULT death rule
  everywhere `newRandom` runs, incl. boot - user 2026-06-12)**: keep
  pack/gold/XP/spells with HP restored (R49d), and Hardcore (death rolls a whole
  fresh dungeon, same settings). Difficulty stays a radio ladder; Spell Mastery a
  checkbox. The starter and Totality Mode stay classic. **R89 `Roaming Monsters`
  is a second checkbox** (below Spell Mastery, now defaults ON / CHECKED - user
  2026-06-14) -> `opts.respawn` ->
  `current.respawn`; the R93 **Infiltrator** rides the Class dropdown
  automatically (no `lockedUntil`). **R146 (user 2026-06-15): Spell Mastery, Roaming
  Monsters, `Trick Monsters`, `Black Market`, AND `Monster Abilities` ALL DEFAULT ON**
  - every one of their checkboxes opens CHECKED and the boot `newRandom` passes all
  five `true`; SM + Roaming were already on, R146 (+ the same-day Monster-Abilities
  follow-up) added the `checked` attr to `#bq-ng-tricks`/`#bq-ng-market`/`#bq-ng-monabil`
  + the boot opts. So a brand-new player's first delve is the full-featured experience.
  (`newRandom`'s `!!opts.x` fallbacks stay OFF, so a bare `newRandom({})` is still
  all-off and the byte-identical determinism tests are untouched; only the boot call
  plus the checkbox `checked` attrs flip the UI defaults.) **R145 `Monster Abilities`**
  ->
  `opts.monsterAbilities` -> `cfg`/`current`, read in `menu.beginNewGame` like the
  others (both the code-entry and difficulty paths). **New Quest options PERSIST (user 2026-06-15):** on Begin, `beginNewGame`
  writes the whole setup (theme/gameMode/diff+custom/class/death/abilities-method + the
  five toggles + five mutators) to `localStorage['bashquest.newQuestPrefs']` via
  `saveNewQuestPrefs`; the `new-game` dispatch calls **`restoreNewQuestPrefs()` right
  after `showModal`** to pre-fill the freshly-rendered form (selects only set to a value
  that still exists as an option, so a stale/locked class keeps the default; the
  choice-driven panels - custom difficulty, point-buy grid - are revealed the same way
  the change listener would). The per-delve **adventure CODE is deliberately NOT stored**
  (a one-off). Cleared by Clear All Local Data (`clearNewQuestPrefs`). Note for the
  self-test: a prior `ng-begin` click now SAVES prefs, so a later New-Quest-opens test
  that asserts DEFAULTS must run before any Begin, or clear the key first.
  (`ng-prefs-saved`/`ng-prefs-restored` tests.)
- **Mastery-aware `ll` alias** (user 2026-06-12): `ll` reveals dotfiles (`-a`)
  WHENEVER `-a` is AVAILABLE - not only outside Spell Mastery (user follow-up).
  The single source of truth is **`game.refreshLlAlias()`**: it sets `ls -alh`
  when `!session.gated || session.heightenings['ls:a']`, else the free `ls -lh`.
  Called from `afterLoad` (per delve), `setMastery` (the live Settings/badge
  toggle, so SM-Off shows dotfiles at once), AND `builtins.heightenB` when
  `bq-heighten ls a` is bought (so buying the `-a` switch upgrades `ll` mid-delve).
  Boot is mastery-on so `ll = ls -lh` until `-a` is earned.
  (`ll-mastery-plain`/`ll-after-heighten`/`ll-nonmastery` + `ll-sm-*` tests.)

## Theme architecture

`html[data-theme="auto|light|dark"]` + `html.hr-hivis`. CSS variables defined
three times in styles.css: `:root` (light), `html[data-theme="dark"]`, and
`@media (prefers-color-scheme: dark) html[data-theme="auto"]`. The HUD/chrome
colours derive from those tokens. **Watch out:** the auto-dark block's
properties are indented 4 spaces (nested in `@media`); a 2-space-indented
edit/replace_all will silently miss it - keep all three blocks in sync.
**R147 found two hi-vis gaps and fixed them:** the hi-vis dark override
(`html.hr-hivis[data-theme="dark"]`) had no auto-dark twin, so Auto on a dark OS
with High Visibility rendered every modal black on dark; it now has the third
block. And `.bq-ng-cancel` secondary buttons (Cancel, Start fresh) take
`--bq-line` as their background, which hi-vis pushes toward `--bq-ink`, so under
hi-vis they are now outlined (surface background, ink inset ring) instead.

The terminal pane is deliberately NOT themed - it always uses the Ubuntu 24.04
GNOME-Terminal look (aubergine `#300A24` bg, white fg) regardless of light/dark.
The 16 SGR colours are the Tango palette in `terminal.js` `SGR_PAL` (bold
brightens fg 0-7, like GNOME's default); `ls` uses Ubuntu dircolors (dirs
`01;34`, exec `01;32`, links `01;36`); the prompt is the Ubuntu coloured
`\u@\h:\w$` (user@host bold-green `.bq-pr-uh`, path bold-blue `.bq-pr-wd`),
with `HOSTNAME=catacombs`.

**R70 accessibility (theme.js, persisted; Colorblind defaults OFF, Sound
defaults ON - `applySound(snd !== '0')`, off only if explicitly turned off -
user 2026-06-11):** *Colorblind Mode*
toggles `html.bq-cb`; the terminal's `activePal()` then swaps to `SGR_PAL_CB`
(Okabe-Ito: only red/green remap - red->vermilion, green->bluish-green - so
combat's your-hit green stays distinct from foe-hit red AND exec-green from
dir-blue), and styles.css recolours the HUD HP/XP bars under `html.bq-cb`.
Already-rendered terminal text keeps its baked-in colour; the new palette applies
to the next command's output. *Sound Effects* uses a tiny Web Audio tone engine
(`theme.playSound('hit'|'heal'|'loot'|'level'|'win')`, no asset files) driven by
the shared `game.statsListener` (HP drop -> hit, rise -> heal, gold/item up ->
loot, level up -> level) plus a `win` fanfare in `menu.showWin`. `theme.refreshBadges()`
re-syncs the Settings pills after the menu is built (it is built AFTER theme.init).

## Verification harness

Headless Edge against an in-page self-test. [test/selftest.js](test/selftest.js)
(loaded by [test/selftest.html](test/selftest.html)) waits for boot, drives the
terminal like a player, writes a PASS/FAIL line into `#selftest-result`, AND
parks the structured result on `window.__selftest = {pass, log, note}` (read
that via CDP). The harness lives under `test/` (F2); the page carries a
`<base href="../">` so its repo-root-relative paths (`../iz.css`, `src/*.js`,
`images/`, and main.js's `dungeon/` fetch) all resolve from `bashquest/`
unchanged. So a future move is just the move - no per-path rewrite.

**Gotcha:** [test/selftest.html](test/selftest.html) is a hand-maintained MIRROR
of [index.html](index.html)'s body (the HUD/terminal markup), NOT a copy. When
you change index.html's STRUCTURE (panel layout, new element ids like
`#bq-gold`), mirror it into selftest.html too, or a test that queries the new id
throws and the whole run times out (`no result captured`). Purely-visual CSS
tweaks don't need mirroring; new/renamed element ids do.

**R147 reload tests:** the `r147-reload-*` cases load `index.html` in an
off-screen, same-origin iframe and drive TRUE page reloads
(`contentWindow.location.reload()`, then wait for the iframe's `NS.ready`). The
iframe shares localStorage with the suite, so `selftest.js` purges
`bashquest.resume.*` at parse time (before boot, so a leftover record from real
play cannot pop the locked offer over the suite) and switches the suite page to
Boss Rush (never saved; it was the starter until R148 made the starter
resumable) before the iframe part. The iframe's Clear
All Local Data click clears the WHOLE origin's bashquest keys, which is why it
runs last. The suite now takes about 35s of real time (R148's checks, incl. two
more true reloads, added about 14s). The `r148-*` checks click through a `tap()`
helper so a missing button fails a check instead of throwing (a throw leaves no
result line at all).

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
returned `{"pass":true,"n":343,"fails":[]}` (the suite grew with each feature).

**Canonical runners (just call these):**

```powershell
# self-test (serves w:\tools on 8851, reads window.__selftest over CDP):
w:\tools\bashquest\test\run-cdp.ps1        # -> SELFTEST: {"pass":true,"n":343,"fails":[]}
# screenshot (Page.captureScreenshot over CDP; arg2 is a base64-wrapped setup
# JS expression, so pass it as a PowerShell variable to dodge quoting):
$js = '(async()=>{var g=window.bashquest; g.game.enterTotality(); await g.terminal.submit("cd /"); return true;})()'
w:\tools\bashquest\test\shot-cdp.ps1 "$env:TEMP\bq.png" $js 1400
```

Pitfalls baked into the runners: kill ONLY stale `msedge.exe` whose cmdline has
`remote-debugging-port` (a zombie on a fixed port serves OLD code and silently
returns a wrong count - so they use a fresh random port each run); parse `/json`
with `Invoke-WebRequest` + `ConvertFrom-Json` (`Invoke-RestMethod` flaked); and
`shot-cdp.ps1` base64-encodes the setup expr so quotes survive the PS->CDP hop
(a raw `\"`/`''` arg gets mangled and the expr silently no-ops).

## Working style with this user

- **NEVER USE EM DASHES or EN DASHES. EVER.** (user 2026-06-10, emphatic). Not
  in UI text, docs, comments, or replies - and no HTML entity, numeric
  reference or escape for either dash (they render as the banned characters;
  `scan.py` fails those too since 2026-10-05). Use a hyphen "-" or
  rewrite the sentence.
- **Never commit/push** - the user always does it. (See top of file.)
- **D20 rules reference (user 2026-06-13):** for any D&D 3.5e / Pathfinder 1e
  information (ability scores, saves, monster stat blocks, magic items, item
  slots), use **https://www.d20pfsrd.com** as the canonical source - it is the
  OGL System Reference. Reproduce MECHANICS clean-room (never paste its prose),
  and surface the appropriate OGL/ORC licence in the About box (see backlog
  R106-R110, the d20-ruleset initiative).
- **Auto mode = make the reasonable call and keep going.** Don't ask clarifying
  questions; the user will redirect.
- Bias toward small, focused edits with concrete file-path/line references. The
  user reads diffs.
- After non-trivial UI changes, run the headless-Edge self-test and include a
  screenshot. They scan images faster than text.
- `TodoWrite` for genuinely multi-step work; skip it for tightly-scoped edits.
- Bundle unrequested cleanups into a fix and log them under **Fixes** in TODO.md.
- **Showing the TODO backlog:** when the user asks to "show todos" (or any
  equivalent), use the user's global format in
  `C:\Users\bowie\.claude\CLAUDE.md`, section 8.3: a **Completed** summary of
  one or two sentences at the top (the last few rows that landed, Done and
  Fixes alike, with codes and commits, no table), then a numbered **To do**
  table of the open Remaining rows that are not deferred, in S to XL order,
  columns #, Code, Task, Prereqs, Size, then a numbered **Suggestions** table
  (#, Suggestion, Prereqs, Size, Why). Deferred and declined rows are never
  offered, a one-line count at most, and the whole Done or Fixes table is
  never shown (user's global rules, 2026-12-17). Fixes and Done still live in
  TODO.md.

  **Superseded rule (history, 2026-10-24):** "When showing TODOs, don't show
  Done, or Fixes. Show Deferred before Remaining", with Remaining as one table
  ranked S to L, columns ID, Feature, Tier, PreReq (PreReq rightmost, user
  2026-06-09). Replaced 2026-12-17.

  **Superseded rule (history, 2026-06-09):** Remaining, then Deferred, then
  Fixes, no Done. Reversed 2026-10-24.
