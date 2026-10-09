# Bashquest - TODO

Ranked feature backlog. See [CLAUDE.md](CLAUDE.md) for project notes and
[README.md](README.md) for the end-user blurb.

## Remaining (ranked S -> L; best pick first)

| ID | Feature | Tier | PreReq |
| --- | --- | --- | --- |
| R126 | INVESTIGATED 2026-06-14 - could NOT reproduce the HP desync. Verified every path is correct: `bq-take` / the potion `(t)ake` branch do NOT change HP/MAXHP (only `drink` heals); a foreground `./monster` SHARES `session.env` (`interpreter.runScript` -> `childCtx` with no env override), so combat's `export HP` persists to the same env `status`/HUD read; and `printStatus` + `hud.renderHp` both read `env.HP` / `env.MAXHP` (never MAXHP-for-HP). Locked these invariants with `r126-take-no-heal` + `r126-status-hp` tests. KEPT OPEN pending a precise repro (which potion/room/exact sequence) - the most likely explanation is a heal/rest between the two readings. | S | - |

## Deferred (intentionally not now)

| ID | Feature | Tier | PreReq |
| --- | --- | --- | --- |
| R49 | Early-game survivability tuning (continued). SHIPPED: (b) new PCs start with a dagger + leather equipped (`freshEnv`); (c) a fast-early XP curve (`levelForXp`, L2@100/L3@300/L4@600/L5@1000); (d) SOFTENED death is now the opt-in "Merciful" Death Rule on New Quest (keep pack/gold/XP/spells, HP restored). REMAINING OPTIONS if still too deadly: (a) raise starting HP + per-level HP (`share.js` `LEVELS`); (e) gentler early floors (lower floor-1/2 foe to-hit/dmg or encounter rate in `generator.populate`); (f) more healing (higher potion rate, cheaper flask, rest in CLEARED rooms not just the entrance, heal-on-level); (g) default new players to Casual. | M | - |
| D2 | A full bash here-string / array layer (`IFS`, `arr=(...)`, `${arr[*]}`). The interpreter doesn't parse bare array literals; clean-room content avoids them. Add only if a room needs arrays to teach them. | M | - |
| D3 | WASM / real-bash backend. Against the no-build-step deployment; the JS interpreter is the chosen path. | L | - |
| D4 | Deep system introspection (`strace`, `lsof`, `ss`) and an in-game editor (`nano`): high effort, low teaching value, and `nano` clashes with the `echo >`/here-doc file-write model the game teaches. Not planned. | L | - |

## Fixes (cleanups noticed while building)

- ~~F11: dev mode (`?dev=1`) LOOKED like it reset on a New Quest.~~ DONE
  (user-reported 2026-06-14: "I can only use ?dev=1 ... not persistent across a New
  Quest"). `session.dev` actually DOES persist (`state.reset` keeps it, verified by
  probe: `bq-cheat heal` still ran after a custom New Quest) - but the `[dev mode]`
  confirmation only printed once at boot, so a New Quest looked like it turned the
  console off. Fixed two ways: (1) `main.js` sets `session.dev` BEFORE the boot
  `newRandom` (so it is on for the first delve and handled uniformly), and (2)
  `game.afterLoad` reprints the `[dev mode] cheat console active ...` reminder on
  every FRESH load (`clearScreen && session.dev`), so each New Quest re-confirms the
  console is still on; a death-reset stays quiet. (`cheat-persists-newquest` /
  `cheat-works-after-newquest` tests; 641 pass.)
- ~~F10: every d20 foe ALWAYS hit, ignoring the player's AC.~~ DONE (user-reported
  2026-06-12: "Chmod Warden rolls d20=3 +2 = 5 vs your AC 12 -> HIT for 2!"). The
  foe-attack and flee Attack-of-Opportunity checks compared `$MTOTAL` against the
  literal word `AC` instead of the variable `$AC` (`[ "$MTOTAL" -ge AC ]`), so the
  interpreter read `AC` as 0 and `MTOTAL >= 0` was always true. Fixed all 7 sites:
  `generator.js` `d20Body` (foe attack + flee AoO), the pit-boss and Sudozar
  bodies, and the hand-authored `statue` (2). The PLAYER's attack was never
  affected (it compares against the foe's AC, a literal number baked in). The
  stalker's JS combat already read `$AC` correctly; the archer is a no-AC ranged
  duel. (`combat-foe-respects-ac`: at AC 99 every foe roll falls short, so it
  always misses and we take zero damage.)
- ~~F9: `chmod -x file` silently no-oped.~~ DONE - `chmod` ran its args through
  `parseFlags`, which ate the symbolic `-x` mode as a FLAG, leaving fewer than
  two operands (silent return 0). Exposed by the R53 chmod puzzle (whose checker
  is `[ -x horror ]`) and load-bearing for R59 trap disarms. chmod now treats
  its first arg as the mode, always. (`r53-chmod-solves` covers it.)
- ~~F8: a bought "Healing Flask" healed INSTANTLY and never entered the
  backpack.~~ DONE - the shop healing ware now runs `bq-take healing-flask 8 0
  "..."` instead of `let HP=HP+8`, so it goes INTO `$I` (effect stashed in
  `session.potions`) to `drink healing-flask` later or sell. Added a `potion`
  glyph alias for `flask`/potion names so it shows a flask icon in the backpack.
  (`shop-flask-pocketed` test.)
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

- R150 Light is the default theme (user 2026-10-09). `theme.js` gained `DEFAULT_THEME =
  'light'` (fresh installs, Clear All Local Data and the Firefox reload reset all land on
  Light; a stored Auto, Dark or Light still wins), index.html and selftest.html carry a
  static `data-theme="light"` so the first paint is never dark, and the menu pill starts
  at `Light`. The cycle order is unchanged. New `theme-default-light` check; 764 tests pass.

- R149 standard About box (user 2026-10-07: Nightshift's About box is the standard for every
  ECT app). Menu > About now calls `IzAbout.show()` from `src/iz-about.js`, a byte-for-byte
  copy of the canonical file in Nightshift; the old `#bq-modal` card (`aboutHtml`) and its
  `.bq-about*` CSS are gone (`.bq-about-list` stays, the Trophies window uses it). Same
  content: description, Inspirations (Bashcrawl and Rogue, now named without links), the
  d20 / OGL / ORC notice, Authors Bowie and Tong, MIT per LICENSE. `about-card` now reads
  the standard box and `about-closes` is new; 763 tests pass.
- R148 resume follow-ups: the four R147 owner questions, answered 2026-10-05 (user: "fix the
  BashQuest resume decision questions too", then picked every recommended option). 761 tests
  pass (34 new `r148-*`).
  - **Locked offer kept** (owner: "Keep it locked"): no change, still exactly Start fresh /
    Resume with Escape and the backdrop ignored.
  - **Older saves reachable, both ways** (owner: "Both"). (1) Starting a run whose record
    already exists offers it first: New Quest with an Adventure Code, a pasted assignment
    code, and Play Bashcrawl Quest each call `menu.offerSavedRun()` ->
    `game.checkSavedRun()`, which sets `current.offerPending` (so `resumable()` is false and
    the fresh copy behind the offer can never overwrite the record) until Resume or Start
    fresh. Before this, re-pasting an assignment code silently overwrote the student's
    progress on their first command. (2) Manage Saves gained an **Unfinished Adventures**
    table (`game.listResumes`) with Resume (`game.resumeByCode`, which saves the run being
    left first) and Delete per record; the run being played shows "Playing now".
  - **Fights save every round** (owner: "Save each round"): every fight loop (`d20Body`,
    the pit boss, Sudozar, the starter's statue) writes the foe's HP to its R45 wound file
    and runs the hidden `bq-checkpoint` builtin at the top of each round
    (`game.checkpoint`, scripts only). That moment is clean, so it is saved although the
    command is still running; a reload mid-fight keeps both sides' damage, like fleeing
    without the parting blow.
  - **Starter and Totality resumable** (owner: "Both"). Records are keyed by `runKey()`:
    the adventure code, `STARTER`, or `TM-<seed base36>` (neither parses as a code).
    `vetResume` checks the snapshot is the run its key names (a TM record's seed must
    match). A resumed Totality run REBUILDS its world from the seed (`TM_GEN_OPTS`, shared
    with `enterTotality`), so a death still restarts that world and R141 still relocates
    the charm from its original stash; the record carries the charm's current room
    (`tms`). Load Quest keeps its older rule (the saved tree becomes the restart point).
    A starter Resume waits for the starter files (`starterSettled`).
  - **Fixed on the way:** write tickets are per record (`resumeTicket[code]` plus an epoch
    for Clear), so deleting one record or saving another run no longer drops a different
    run's in-flight write; `applySave` now clears the ssh realm stack, so `exit` after a
    restore cannot drop you back into a realm you left (it affected Load too).
  - **Tests:** `r148-*` in-page cases (all three fight loops plus the statue checkpoint, a
    scripts-only builtin, the record mid-fight and a resume that keeps the foe's wounds,
    New Quest code / assignment / Bashcrawl offers incl. Start fresh and the hold, Totality
    save, resume, rebuilt world and death, vet rejections, Manage Saves list / resume /
    delete, per-record tickets, realm stack) and two true reloads in the iframe (mid-fight,
    and the starter). Breaking `bq-checkpoint` or the New Quest hook fails 10 of them.
- R147 resume where you left off (owner-approved 2026-10-05, from a player's suggestion
  for Hostbound applied here). 728 tests pass (58 new `r147-*`).
  - **Autosave of the live run:** after EVERY finished command (`terminal.onSubmit` ->
    `game.noteCommand`) and shortly after any idle state change (`resumeListener`; never
    mid-script), the run is written to `localStorage['bashquest.resume.<ADVENTURE CODE>']`.
    Built on the R15 snapshot: `saveState`/`loadState` were split into `buildSave()` (the
    object) and `applySave(save, resume)` (the one restorer), and the record is a small
    plain header (labels + timestamp) around a gzipped `{save, history, run stats, fair
    flag, courier contract}`. The timer is stored as ACCUMULATED SECONDS and resumes from
    them. At most 5 records, oldest pruned by timestamp; quota or blocked storage fails
    silently.
  - **Boot offer:** `main.js` -> `game.findResume()` -> `menu.offerResume()`: a locked
    window (no close button, Escape and backdrop ignored) showing the code, difficulty,
    floor, class and Lvl, time played and last played, with exactly `Start fresh`
    (deletes the record) and `Resume`. Never restored silently; a `?save=` link wins.
  - **Exclusions and endings:** Daily Challenge, Boss Rush, ssh realms, Totality, the
    starter and the tutorial never save. A win (`menu.showWin` -> `game.finishRun`) and a
    Hardcore death delete the record; a classic or merciful death overwrites it with the
    post-death state, so a reload cannot undo a death.
  - **One validator:** `game.vetResume` is strictly type-restricted (unknown key, wrong
    type, version mismatch -> discard, and the record is deleted at boot). Its `SAVE_KEYS`
    must track `buildSave` (`r147-vet-fresh` guards it).
  - **Clear All Local Data** also clears the records (`clearResumes(true)`). Manual save
    slots are unchanged; a Load now also becomes the run's resume record.
  - **Hi-vis fixes found on the way:** Auto + dark OS + High Visibility rendered every
    modal black on dark (the hi-vis dark override lacked its auto-dark block), and
    secondary buttons (Cancel, Start fresh) were unreadable under hi-vis; both fixed in
    `styles.css`.
  - **Tests:** in-page `r147-*` cases plus `r147-reload-*`, which drive the real app in
    an iframe across true page reloads (Resume restores cwd, pack, HP/XP/gold, VFS
    changes, map and history byte-identically and the timer continues; Start fresh
    leaves a clean run; Daily/Boss Rush save nothing; corrupt and old-version records are
    ignored and deleted; Clear All Local Data via the real menu row).
  - **Open for the owner:** Totality and the Bashcrawl starter have no adventure code, so
    they are not resumable yet; a reload mid-fight resumes from just before that command
    (the foe's in-script HP is not saved); shell functions, afflictions, and an awake
    stalker are not captured (same as Save/Load). **Answered by R148** (all but the last,
    which stays as with Save/Load).
- R146 + New Quest prefs + grimoire 3-col (user 2026-06-15). 670 tests pass.
  - **R146 default-ON quest options:** Spell Mastery, Roaming Monsters, Trick Monsters,
    Black Market, AND Monster Abilities (the last added in the same-day follow-up) all
    DEFAULT ON now - in BOTH the New Quest window (each checkbox opens CHECKED:
    `#bq-ng-tricks`/`#bq-ng-market`/`#bq-ng-monabil` gained the `checked` attr) and a new
    player's boot delve (`main.js` boot `newRandom({... tricks:true, blackMarket:true,
    monsterAbilities:true})`). SM + Roaming were already on. Followed the session-flag
    pattern: `newRandom`'s internal `!!opts.x` fallbacks STAY OFF (a bare `newRandom({})`
    is still all-off), so only the boot call + the checkbox attrs flip the UI defaults
    and the byte-identical determinism tests are untouched. (`r146-defaults-on` test.)
  - **New Quest options persist (localStorage):** `beginNewGame` writes the whole setup
    (theme/gameMode/difficulty+custom/class/death/abilities-method + the five toggles +
    five mutators) to `localStorage['bashquest.newQuestPrefs']`; the `new-game` dispatch
    calls `restoreNewQuestPrefs()` after `showModal` to pre-fill the form (selects only
    set to a still-valid option; custom-difficulty + point-buy panels revealed like the
    change listener). The per-delve adventure CODE is NOT stored. Cleared by Clear All
    Local Data. (`ng-prefs-saved`/`ng-prefs-restored` tests.)
  - **Grimoire in three columns + "Heightenings" -> "Heightened Spells":** `grimoireB`
    lists every spell in 3 fixed-visible-width columns (green `*` learned / dim unlearned);
    `printMasteryPowers` renamed + realigned the label. (`r130-grimoire-powers` retuned,
    `grimoire-all` now strips ANSI.)
- R145 + R143 + R140 + R117 (user 2026-06-14, "do r145, r143, r140, r117"). 667 tests pass.
  - **R145 Monster Abilities (opt-in, determinism-safe):** a New Quest "Monster
    Abilities" checkbox (`opts.monsterAbilities` -> `cfg.monsterAbilities`; a SESSION
    flag, NOT in the adventure code, like tricks/respawn). When ON, a foe's STR/DEX
    DRIVE combat: `generator.monsterCombat(st, type)` folds a BOUNDED (0..3) governing-
    ability damage modifier into the foe's hits (STR for melee, DEX for ranged - capped
    so a flavor-inflated score like a dragon's STR 34 can't explode balance), and a set
    of RANGED types (`RANGED_TYPES`: snake/rattlesnake/nymph/medusa/phantom/wraith/
    aquator) open with a DEX-flavoured VOLLEY before melee (reusing the archer feel as a
    generated foe). It draws NO rng (`monsterCombat`/`monsterAbilities` are pure), so the
    MAZE + loot are BYTE-IDENTICAL to OFF for the same seed - only the monster SCRIPTS
    change (verified: `generate(seed)` on/off produce identical paths). `d20Body` takes
    an optional `combat` arg (null OFF -> every expression byte-identical); the damage
    expr + opening volley are the only additions. Rides Save/Load + hardcore `optsUsed`;
    roaming respawns (`respawnFoe`) honour it too. Surfaced in `status` (a `Monsters:
    ability-driven` line). The DEFERRED full rebase (replacing the seed-reproducible
    roster numbers with a codec bump) was NOT taken - the opt-in flag is the
    determinism-safe path the codebase already uses. (`r145-*` tests.)
  - **R143 self-kill is fatal:** the player's interactive shell is PID 1337 (`-bash`,
    `coreutils.SHELL_PID`), and `$$` now expands to it (was a `424` stub). `kill $$` /
    `kill 1337` / `kill -9 1337` trigger a game-over (`NS.game.reset()` + a `throw
    {__ctl:'reset'}`, the same flow as the `$SHELL` death) with a "You signalled your
    own shell..." line, instead of a silent splice. PID 1 still refuses; any other PID
    is the normal no-op kill. Totality obeys the same rule (shared procs table).
    (`r143-pid-dollar`/`-kill-self-fatal`/`-kill-other-ok`.)
  - **R140 bq-cheat lists/completes its legal args (dev-only):** a constrained
    subcommand run with NO/bad arg now LISTS the valid values, bright-yellow, sourced
    from the same tables it acts on (`builtins.cheatChoices(sub, arg1)`: give/equip/
    learn/win/mastery/tp). Dev-only TAB completion in `terminal.complete` completes the
    subcommand AND its argument from the shared `builtins.cheatSubs`/`cheatChoices`. The
    `man bq-cheat` page notes both. (`r140-choices-export`/`-win-lists`/`-give-lists`/
    `-equip-lists-slots`/`-bad-win`.)
  - **R117 tutorial is gated to its steps:** `game.tutorialGate(line)` (called from
    `terminal.submit` BEFORE the line runs) allows ONLY the current step's expected
    command (and `skip`), blocking everything else with a nudge - so a student can't
    wander off ls -> cat scroll.txt -> cd chamber -> cat scroll.txt. Each `TUT_STEPS`
    entry carries a `match` regex that BOTH gates and advances (so they never drift);
    the cd step must be `cd chamber` (not `cd ..`). `skip` ends the tutorial without
    running "skip" as a command. (`r117-blocks-offpath`/`-blocks-other`/`-allows-onpath`/
    `-cd-must-be-chamber`/`-cd-chamber-ok`/`-skip-still-works`.)
- R141 (user 2026-06-14, "do r141"): the Totality Mode `sudo` charm now MOVES on a
  death-respawn, so a memorised location is worthless. A TM death is classic
  (`vfs.reseed` restores the pristine tree, charm back at its original stash); right
  after the reseed - and only when `current.totality` - `game.reset` calls the new
  `generator.relocateTmSudo(current.tmSudoHome, randomSeed)`, which tears down the
  just-restored `sudo`+`scroll.txt` (rmdir the empty stash), plants them in a FRESH
  stash room (the module-scope `TM_STASH_PARENTS`/`TM_STASH_NAMES` pool, guaranteed
  `!= home`), and rewrites `/etc/motd` to name the new room. `current.meta.sudoRoom`/
  `sudoExe` are updated so `tmInfo` + the seedStartQuests "find the charm" target
  follow it; `current.tmSudoHome` (set in `enterTotality`) is the stable reseed anchor
  the relocation always tears down from. A fresh random seed per death varies the
  destination, so it hides anew each respawn. Surgical (not a TM re-roll) - the shop/
  armory/throne/Sword-of-Root stay put. Verified by probe (charm moved
  `/srv/forge -> /usr/local/lab -> /srv/toolshed` across two deaths). (`r141-charm-before`/
  `-moved`/`-motd-repointed`/`-meta-tracks`/`-charm-moves-again`; 646 pass.)
- R133 + R142 + R144 (user 2026-06-14, "do r133, r142, r144"). 639 tests pass.
  - **R133 (PC side - visible DMG + weapon-typed attack ability):** the player's
    to-hit AND damage now flow from the EQUIPPED weapon's governing ability -
    **STR for melee, DEX for ranged** - not STR unconditionally. New
    `builtins.recomputeAttack(env)` swaps the to-hit ability portion via a delta
    against a tracked `$WABL` (so the level / class / item-atk parts of `$ATK` are
    untouched) and RE-SUMS `$DMGBON` = governing-ability mod + worn-item `dmg`.
    `builtins.weaponRanged(name)` reads a new `r:1` flag on the `WEAPONS`/`TM_WEAPONS`
    rows (shuriken + short-bow tagged); `bq-equip weapon` sets `$WRANGED` + recomputes,
    so swapping a bow for a sword flips ATK/DMG from DEX to STR. `applyAbilities` and
    `slotB` (R110 magic items) + `doSell` (unequip) route through `recomputeAttack`
    instead of folding STR by hand - so R110 STR/DEX/dmg items telescope exactly and
    a delve with all-10s + the melee dagger is combat BYTE-IDENTICAL (WABL=0, DMGBON=0).
    A pre-R133 save with no `$WABL` is migrated in `loadState` (WABL = STR mod, WRANGED
    from the weapon - a no-op delta). The **DMG stat is now surfaced** in `status`
    (`Damage: NdM+B per hit (STR|DEX)`), the **HUD stat box** (a `DMG` row between ATK
    and AC, with a source-breakdown tooltip), and the **Character Sheet** (a Damage
    vital). `freshEnv` seeds `WRANGED=''`/`WABL='0'` (the starting dagger is melee);
    both ride a merciful revive. Parts (3)/(4) - making MONSTER abilities drive combat
    and adding ranged foes - were SPLIT OUT to **R145** (determinism-sensitive: the
    roster `ac/th/dmg/hp` are seed-reproducible). (`r133-*` tests.)
  - **R142 (TM /bin executables give feedback):** `generator.binStub(n)` no longer
    silently no-ops. A name with NO implementation prints a clear "not installed in
    the catacombs" line; an implemented command run BARE (no args, on a tty via a new
    `[ -t 0 ]` test) prints a usage pointer at `man <name>`; with args it still
    delegates (`/usr/bin/grep foo file` works), and the `$SHELL` death-sentinel still
    intercepts `/bin/bash` first. Added the `-t` unary to `evalCond` (TTY when
    `ctx.stdin` is empty). (`r142-*` tests incl. `[ -t 0 ]` tty vs piped.)
  - **R144 (warden/archer file names match their fun names):** the hand-authored gate
    foe is renamed `warden` -> `chmod-warden` and the high-hall foe `archer` ->
    `socket-archer`, so `ls` shows the same fun name the generated foes do. Updated the
    generator gate script + `wardenScript` victory/corpse (`.hp-chmod-warden`, "Here
    lies the Chmod Warden"), the dungeon manifest + `hall/scroll.txt` (`./socket-archer`),
    the `git mv`'d archer file, and every self-test reference. (632 -> the renamed refs.)
- R118 SUPERSEDED BY R124 (user 2026-06-14): R118 proposed making the heroic Standard
  Array the BASELINE for a default delve (so a stock PC has real ability mods). R124
  took the OPPOSITE, simpler call the user chose: keep all-10 as an explicit **Default**
  abilities method AND make it the default New Quest pick, with Standard Array / Point
  Buy / Random Roll opt-in. So a player who wants bonuses picks a method; the stock
  hero stays all-10 (combat byte-identical, codes reproducible - no codec change needed).
  Closed as superseded, not implemented.
- CTRL+C INTERRUPTS AUTO-ATTACK (user 2026-06-14): committing to `auto` in combat is
  no longer a one-way door - pressing **Ctrl+C** drops back to round-by-round. The auto
  pause is now the **`bq-autowait`** builtin (replaces the bare `sleep 0.4`): it waits
  ~0.4s then returns 1 if Ctrl+C was pressed, so the combat bash does `bq-autowait || {
  AUTO=0; ... }`. `terminal.onKeyDown` catches Ctrl+C ONLY while a script is `running`
  (so copy still works at the prompt), sets an `interruptReq` flag that
  `terminal.takeInterrupt` consumes (cleared on a fresh command). Each combat body is
  now two `if [ "$AUTO"="1" ]` blocks so the interrupted round PROMPTS instead of
  auto-swinging. Wired into `d20Body` + `bossScript` + `sudozarScript` + the starter
  `statue`/`archer`. (`ctrlc-autowait-0`/`-sets-interrupt`/`-not-at-prompt`/
  `-combat-wired`; 628 pass.)
- ROAMING MONSTERS DEFAULT-ON + VISIBLE (user 2026-06-14, R128/R89 follow-up): the
  carcass hint was hidden behind a setting the player could not see, so (1) **Roaming
  Monsters is now ON by default** - `main.js` boots `newRandom({...respawn:true})` and
  the New Quest "Roaming Monsters" checkbox opens CHECKED (still a SESSION flag, not in
  the adventure code, so the maze is byte-identical; the programmatic `newRandom`
  default stays off - tests pass explicit opts); (2) **`status` shows a `Roaming:` line**
  (`on - cleared rooms breed fresh foes (raze a carcass to stop it)` / `off`) via
  `respawnInfo().on`; (3) **`cat carcass` ALWAYS notes** - the scavenger warning + `rm`
  tip when Roaming is on, an honest neutral line ("Cold and harmless now; nothing here
  will trouble you again") when off. (`r89-status-on`/`-off`, `r128-carcass-hint`/
  `-neutral`.) 624 pass.
- S-TIER BATCH R123/R124/R125/R128/R129/R130/R131/R136/R139 (user 2026-06-14, "do all
  s tier todos from r130 on"). 622 tests pass.
  - **R125 Gear pane -> modal:** the collapsible `#bq-equip` sidebar pane is gone; the
    15-slot grid now opens as a **Gear modal** from a **top-half-of-armor icon** on the
    ATK stat line (`hud.renderStats` GEAR_SVG, `data-act="gear-window"` -> menu dispatch
    -> `showModal('Gear', NS.hud.equipHtml())`). `hud.equipHtml()` builds the grid;
    removed the pane + `#bq-equip-h` toggle from index.html AND selftest.html. (`r125-*`.)
  - **R131 ATK/AC tooltips:** `renderStats` adds a `title=` on the ATK + AC rows breaking
    the total down by source (built from the same env, so it never drifts). (`r131-*`.)
  - **R130 spells/grimoire powers:** both readouts now print a Metamagic-feats + a
    Heightenings section (owned `session.feats`/`heightenings`; `grep:i` -> `grep -i`),
    or note "Spell Mastery is off: ... free" outside mastery. (`r130-*`.)
  - **R129 stowed enchant persists:** R112 gear drops record their kill-time `+N` in
    `session.enchants` (new `bq-enchant` builtin), and `equipItemB` folds it back in - so
    a STOWED drop keeps its magic when equipped later. Rides Save/Load + a merciful
    revive; the stow message updated. (`r129-*`.)
  - **R124 Default abilities method:** New Quest Abilities adds a **Default** method
    (all-10s) and makes it the DEFAULT pick (`chosenAbilities` returns null -> no
    `opts.abilities`, combat byte-identical). The `ng-begin-*` tests now expect no CON
    bump. (Settles the R124-vs-R118 tension toward all-10s; R118 can be closed.)
  - **R136 TM shop full stock:** `shopScript` gained a 4th `full` flag; the Totality
    shop is `shopScript(rng, false, true, true)` -> `bq-gear fixed 0 1 1` (whole magic
    catalog + premium gear). (`r136-*`.)
  - **R128 cat carcass hint:** a runtime hook in coreutils `cat` warns that a `carcass`/
    `rubble` may draw wandering scavengers back AND points at `rm` - ONLY when Roaming
    Monsters (`respawnInfo().on`) is active; neutral otherwise. (`r128-*`.)
  - **R123 New Quest typography:** the Theme/Game Mode/Class/Death Rules/Method labels
    (`.bq-ng-sel`) now match the Difficulty `.bq-ng-h` heading (accent colour, weight,
    size). CSS only.
  - **R139 dev-mode notice:** points at `bq-cheat help` AND `man bq-cheat`.
- STARTING GEAR IN THE BACKPACK + SELL-SYNC (user 2026-06-14): the starting
  dagger/leather were equipped-only (not in `$I`), so the backpack looked empty
  while the stat lines showed a dagger/leather - confusing, and it masked a real
  tracking gap. `freshEnv` now seeds `I='dagger,leather'` so they show as glowing
  equipped chips and the pack matches the stat lines; a death-reset re-grants them
  (loot still lost - the `start-gear`/`reset-cleared-I`/`save-disrupted`/
  `death-classic-wipes` tests updated to expect `'dagger,leather'`). Also fixed the
  underlying bug: `builtins.doSell` now UNEQUIPS a held weapon/armor/shield when its
  LAST copy leaves `$I` (a spare copy keeps it equipped), so selling/swapping never
  leaves the stat box or combat using gear you no longer carry
  (`sell-unequips-last` / `sell-spare-stays-equipped`). 617 pass. (Reverses the old
  "equipped-only, disposable starter" decision.)
- R137 + R138 (user 2026-06-14, Totality Mode bug pair):
  - **R137 boss status line shows the FOE's AC + Atk:** the hand-authored Sudozar
    (`generator.sudozarScript`) and pit-boss (`bossScript`) bodies only printed the
    foe's `HP M/Max  Rage +N` - no AC/Atk - unlike `d20Body`. Both now print
    `<Foe> HP M/Max  AC <ac>  Atk +<th>  Rage +N` (and the player line gained `Atk
    +$BON`), so you can see the dragon's AC while choosing to fight. (`r137-*` tests.)
  - **R138 Totality has NO effect on Spell Mastery either way (user clarified):** the
    real bug was a Sudozar death-respawn AUTO-ENABLING SM the player never turned on.
    TM now PRESERVES the live setting: `enterTotality` captures `keepMastery =
    session.gated`, sets `current.mastery = keepMastery`, and does NOT clear
    `gated`/`feats`/`heightenings` - so SM rides across entry unchanged AND a TM
    death-reset (`afterLoad` -> `gated = current.mastery`) keeps it the SAME (SM off
    stays off, SM on stays on). NOT a force-off (an earlier same-day attempt forced
    SM off, which violated "no effect either way"). Tests cover both directions +
    the death-respawn. (`r138-*`.) 615 pass.
- R134 tilde (`~`) expansion in command arguments (user 2026-06-14): a LEADING
  unquoted `~` (alone or `~/...`) now expands to `$HOME` at the top of
  `expand.js` `expandFields`, so `cat ~/scroll.txt`, `ls ~/entrance`, AND `cd ~`
  resolve everywhere - not just `cd`. Quoted/escaped tildes (`'~'`/`"~"`/`\~`)
  and mid-word `a~b` stay literal; `~user` is left literal in v1. `$HOME` is
  `/entrance` in the base game (so `cd ~` lands at the entrance, allowed by the
  cd-seal) and `/home/adventurer` in Totality (where `~/scroll.txt` is the home
  scroll the TM banner already pointed at - the briefing text was correct; only
  the expansion was missing). Separate from `util.tildeDisplay` (cosmetic). 608
  pass. (`r134-*` tests: echo/path/quoted-literal/mid-word + TM cd/cat.)
- R127 + R132 (user 2026-06-14, bug batch; R126 investigated-not-reproduced, kept open):
  - **R127 spellstone now teaches + NAMES a real spell:** the root cause was `learnB`
    silently returning when the picked spell was already known (a Scribe/Rogue class, or
    a prior learn). The spellstone now hands `bq-learn` the WHOLE pool (the rng-picked
    primary first - one draw, byte-identical - then the rest in fixed order), and
    multi-arg `bq-learn` learns the FIRST unknown spell and announces it bright-yellow
    ("You learn the X spell!"), with a graceful "already mastered" line if all are
    known. (`generator.spellstoneScript` + `builtins.learnB`; `r127-*` tests.)
  - **R132 duplicate pack items get unique names:** stacked copies are now `mace`,
    `mace.1`, `mace.2`... via `state.dedupeInventory()` (idempotent; hooked into
    `terminal.submit` after every command) so each chip is distinct and only the
    EQUIPPED instance glows (the equipped field holds the base name -> only the bare
    chip matches). `util.baseItem(name)` strips the `.N` suffix; `equipItemB` /
    `sellValue` / `doSell` / `drinkB` look gear/gem/potion stats up by the base name
    while removing the LITERAL copy from `$I`. (`r132-*` tests; the `dup-pickup-stacks`
    test updated for the new naming.) 601 pass.
  - **R126 (potion HP desync) - investigated, NOT reproduced:** every path verified
    correct (take never heals; foreground combat shares `session.env` so HP persists;
    `status`/HUD read live `env.HP`). Invariants locked with `r126-*` tests; left in the
    backlog pending a precise repro.
- R119 + R120 + R121 + R122 (user 2026-06-14, ability + quest batch):
  - **R119 terminal `quest` lists the full quest log:** `game.printQuest` now prints
    `printQuestLog()` (every category - Main / Fetch / Assignment / Side / Deed - with
    `[x]`/`[ ]` done state + R116 reward worth + indented assignment objectives) after
    the prose goal lead, so the typed `quest` matches the Quest Log modal (was Side-only).
    Totality reprints the briefing then the full log. (`r119-quest-full`.)
  - **R120 point-buy starts at 8:** 5e-style `game.POINTBUY_COST`
    `{8:0,9:1,10:2,11:3,12:4,13:5,14:7,15:9}`, new `POINTBUY_MIN=8`/`POINTBUY_MAX=15`,
    `POINTBUY_BUDGET=27`. The New Quest grid starts every score at 8 (`-1` mod) and
    `adjustAbil` clamps to [8,15]; the method label + budget readout updated. So 8/9
    are real penalties a player can pick. (`r106-pointbuy` retuned + `r120-floor8`.)
  - **R121 DEX penalty -> AC / R122 CON penalty -> MAXHP (verified, no fix needed):**
    a sub-10 score (now reachable via R120) yields a NEGATIVE `util.abilityMod`, and
    both AC (`applyAbilities` `AC += dexM`; `recomputeAC` full recompute) and MAXHP
    (`applyAbilities` `MAXHP = max(1, MAXHP + conM*2)`) already apply it with no clamp
    at +0 (MAXHP floors at 1). Added `r121-dex-penalty`/`-recompute` (DEX 8 -> AC 11 in
    leather), `r122-con-penalty` (CON 8 -> MAXHP 8), `r122-con-bonus`. 591 pass.
- R115 ACQUIRED QUESTS + R116 XP-WORTH (user 2026-06-14): the R113 quest log gained
  a REAL acquired-quest store (`session.quests`) layered on the derived list. The
  player starts with a couple of seeded quests (Amass 100 gold / Explore 8 rooms;
  in Totality, Find the sudo charm) and GATHERS scout quests as they explore -
  `game.discoverQuestAt` (called from `onEnter`) offers a notice in ~1/3 of side
  rooms, deterministic per (seed, room), aimed at a real true-path room deeper down.
  Completion is DERIVED from the goal vs. live state (goal types gold/rooms/visit/
  carry via `questGoalDone`), so it rides Save/Load + the death-reset for free; the
  reward (XP/gold) is granted ONCE on completion by `game.checkQuests` (also from
  `onEnter`). Kept ENTIRELY game-side (no generator change), so every seeded dungeon
  and adventure code stays byte-identical. **R116:** every quest log entry now carries
  a `reward {xp?, gold?}` shown as a chip (`.bq-quest-reward`): acquired quests show
  their own worth, Deeds the base XP (`DEED_REWARD`: puzzle/relay 35, forge 30, trial
  25), Fetch the courier gold, Boss Rush its payout; Main-amulet / Assignment show
  none. Surfaced in `questLogHtml` AND the terminal `quest` (a Side-quests checklist).
  Re-seeded per delve (`seedStartQuests` in afterLoad + enterTotality), rides
  Save/Load (`save.quests`). (`r115-*`/`r116-*` selftests; 585 pass.) Also: the
  selftest harness now records a mid-run throw to `window.__selftestError`
  (`runGuarded`), so a future break reports its stack instead of a silent timeout.
- R113 QUEST LOG + R114 ASSIGNMENTS-AS-CUSTOM-QUESTS (user 2026-06-14): a Quest
  Log modal opened from a **scroll icon** (`.bq-cs-btn.bq-quest-btn`, parchment
  inline-SVG) rendered on the **LVL stat line** (right-aligned, by `hud.renderStats`
  via the `QUEST_SVG` const - directly under the red d20; `data-act="quest-log"`).
  The list is **DERIVED on demand** by `game.questLog()` from the systems already
  tracked - so it rides Save/Load + the death-reset for free, with NO new
  `saveState`/`loadState`/`afterLoad`/`state.reset` wiring: the Main goal (amulet /
  Sword of Root / boss-rush, `done` when the relic is carried), R103 courier
  fetch-quests, the R64 assignment, and R73 deeds (each a struck-through-when-done
  Side accomplishment). Each entry carries a **category** chip (Main/Side/Fetch/
  Assignment/Deed, coloured `.bq-quest-cat-*`) and a **size** (S/M/L); a completed
  quest or objective is struck through (`.is-done` -> line-through).
  **R114:** the assignment IS a custom quest - its title is the quest name (tagged
  `custom`), its `assignmentReport().items` are the objectives that strike through
  as each required command/deed is satisfied, done when all pass. `game.questLog`/
  `questLogHtml` exported; dispatch in menu.js mirrors the character-sheet pattern.
  (`r113-*`/`r114-*` selftests; 575 pass.)
- ARCADE menu flyout (user 2026-06-14): grouped the three top-level rows
  `Daily Challenge` / `Boss Rush` / `Scoreboard` under a single `Arcade` flyout
  submenu (just below `Play Bashcrawl Quest`), reusing the existing
  `.bq-menu-sub`/`.bq-submenu` pattern + `toggleFlyout('bq-arcade-menu')` (a new
  `arcade-toggle` dispatch case). The leaf rows keep their original `data-act`
  values, so their handlers and the r101/r105 self-tests (which click
  `#bq-menu [data-act="..."]` descendant selectors) are unchanged. No CSS / test /
  selftest.html edits. (`menu.js`, CLAUDE.md updated.)
- Backlog-clearing batch (user 2026-06-13: "do r98 r100, r104, r105, r101"):
  - **R98 THEME v2 VOICE:** a `generator.THEME_VOICE` map (per-theme loot adjectives
    plus set-piece flavor lines), applied via `lootFlavor(g)` (themed gem adjective,
    indexed by the gem) and `themeVoice(floor)` (a flavor line on dead-end + trial +
    gate scrolls, indexed by floor). NO new rng draws and catacombs is absent from
    the map -> theme 0 + every existing code's STRUCTURE stays byte-identical; only
    the non-catacombs flavour TEXT changes.
  - **R100 ASCENSION MUTATORS:** five opt-in New Quest toggles on
    `current.mutators` (ride Save/Load, not the 54-bit code, like tricks/respawn).
    **Double Foes** is the one gen-side mutator (`cfg.doubleFoes` ~2x the spawn
    chance; OFF byte-identical). **Fog of War** (map shows only your path),
    **No Shops** (afterLoad rm's every shop/black-market), **Glass Cannon** (half
    MAXHP, +2 ATK/DMG), **Permadeath** (forces a full-wipe over merciful) apply at
    runtime in `applyMutators`. Shown in `status`.
  - **R104 BOSS RUSH:** a `Boss Rush` menu entry -> `game.startBossRush` ->
    `generator.bossRush(seed)`: a nested chain of arenas (one per theme) each with
    that realm's apex foe, escalating; beating one heals +45 and points onward, the
    last fires the new `bossrush` win. The delver gets a champion's loadout
    (`applyBossRushLoadout`, survives a death-reset). No maze, pure combat.
  - **R105 FACULTY SCOREBOARD:** every win logs `{name, class, ending, score,
    coverage, time, ...}` to `localStorage['bashquest.scoreboard']`
    (`game.recordScore` from `showWin`). A `Scoreboard` menu modal shows the
    per-class leaderboard (ranked by `scoreFor` = level + coverage + foes + floors -
    deaths) with **Download CSV** (`scoreboardCsv`) for faculty to collect. Cleared
    by Clear All Local Data.
  - **R101 DAILY CHALLENGE LEADERBOARD:** the highest-scoring Daily run per seed is
    kept in `localStorage['bashquest.dailyBest']` (`recordDailyBest`, only when
    `current.daily`). The `Daily Challenge` menu entry now opens a modal showing the
    date/seed + **your best today** (score/floor/time) + a Play button. Cleared by
    Clear All Local Data.
- R111 BLACK-MARKET SHOP (user 2026-06-13, d20 chain; completes it): an OPT-IN New
  Quest toggle (`opts.blackMarket`, gated in the dead-end chain so OFF is BYTE-
  IDENTICAL, like Roaming/Trick Monsters). When on, a `black-market` fence is planted
  in floor-2+ dead ends; it REUSES the R41 shop machinery - `bq-gear fixed 0 1 1`
  (premium + a new FULL flag) - so `builtins.fixedWares(mastery, premium, full)` with
  `full` stocks the WHOLE R110 magic-item catalog + premium (Totality-table)
  weapons/armor/shields + spell tomes (grep/sed/find/tree). It is ALWAYS THE SAME
  SHOP: a curio bought in one market room is marked in the shared
  `session.blackMarketBought` and vanishes from every market room (re-seeded per
  delve, rides Save/Load). A gold-sink for the richer loot economy. The regular shop
  is unchanged (still ~3 magic items). New Quest gained a "Black Market" checkbox.
- R107 SAVING THROWS, 5e-style (user 2026-06-13, d20 chain): a save is a **d20 +
  the ability modifier vs a DC** - ONE save per ability, no 3e FORT/REF/WILL split.
  `game.savingThrow(ability, dc)` (nat 20 always saves, nat 1 always fails) +
  `game.saveBonus(ability)` = ability mod + worn-item save bonus (R110) + a slow
  level progression (`floor(LVL/2)`). Wired into **traps** (a DEX save halves each
  tick, DC `12 + floor`) and **harmful potions/poison** (a CON save halves each
  tick, DC 13); the save outcome shows inline. `status` gained a Saves line (the six
  bonuses). The R110 Cloak of Resistance / Ring of Evasion now matter. Monster-effect
  saves can reuse the same API (monsters carry R108 ability scores).
- R108 MONSTER STAT BLOCKS (user 2026-06-13, d20 chain; the R106-deferred monster
  abilities): every foe now has a clean-room Pathfinder-style ability-score block
  (STR/DEX/CON/INT/WIS/CHA), DERIVED from its combat stats + creature type by a pure
  function (`generator.monsterAbilities` / `monsterAbilitiesByType`) - no rng, no
  roster reindex, so the maze stays byte-identical (changing the MONSTERS table
  would break adventure-code reproducibility). Physical scores scale with the foe's
  might (STR from damage+to-hit, CON from HP, DEX from AC); mental scores come from a
  per-archetype profile (a bat is dim INT 2, a dragon brilliant INT 16; monsters may
  exceed the 10-18 PC band). The block is DESCRIPTIVE (the roster's ac/th/dmg stay
  the authoritative combat numbers, so abilities are NOT re-applied to combat - that
  would double-count), surfaced in the **Bestiary** (the `bestiary` command + the
  Bestiary window's new Abilities column) and ready for R107 monster saves. Roster
  EXPANSION (more table rows) was not done - it would reindex the seed-reproducible
  MONSTERS table; the stat blocks are the determinism-safe enrichment.
- R110 MAGIC ITEMS for the body slots (user 2026-06-13, d20 chain): a catalog of
  44 clean-room magic items (`generator.MAGIC_ITEMS`, >=4 per worn slot across the
  martial/finesse/arcane/divine/social/defensive archetypes), each carrying any of
  {ac, str/dex/con/int/wis/cha, save, atk, dmg, gp}. Equipping (via `bq-slot` or the
  player-facing `equip <name>`, which routes a ring to a free ring slot) applies the
  bonuses: **ability bonuses move the effective score and fold their MODIFIER delta
  into to-hit/damage (STR) and MAXHP (CON)** - deltas telescope exactly across
  stacking items; **DEX + worn-item AC are re-summed in `recomputeAC`**; save
  bonuses are summed on demand (for R107). Unequipping reverses exactly; selling a
  worn item takes it off first. Items are sold at the regular shop (a few per delve;
  the full set comes via R111's black market) and sell at half gp. Worn items glow in
  the backpack HUD. Rides Save/Load + a merciful revive (`session.slots`). A delve
  with no magic items is combat byte-identical (AC/STR/DMGBON unchanged).
- R109 TWELVE BODY SLOTS (user 2026-06-13, d20 chain): the equipment framework -
  two HELD items (weapon, shield) + the twelve Pathfinder body-slot TYPES (armor,
  belt, body, chest, eyes, feet, hands, head, headband, neck, ring x2, shoulders).
  `armor` is the existing body-armor env; the eleven other worn slots live in
  `session.slots` (empty until R110 magic items fill them, so R109 changes no
  combat numbers). `game.BODY_SLOTS`/`wornSlotKeys`/`slotOccupant` are the model;
  a hidden `bq-slot <key> <item>` / `bq-slot clear <key>` builtin places/clears a
  worn item (R110 uses it). The HUD gained a **collapsible "Gear" pane** (`#bq-equip`,
  a two-column grid - filled slots bright, empty dimmed; DEFAULTS CLOSED, header
  toggles it - user 2026-06-13) and `status` lists the filled slots + open ones
  (the `Gear:` line). `session.slots` rides Save/Load and re-seeds per delve.
  Existing gear re-slots: weapon -> weapon, armor -> armor, shield stays; potions/
  gems keep NO slot (backpack). R110 fills the slots + wires their bonuses into AC.
- R106 D20 ABILITY SCORES (user 2026-06-13, first of the d20 chain r106/r109/r110/
  r108/r107/r111):
  - Six abilities STR/DEX/CON/INT/WIS/CHA in the heroic 10-18 band, stored in env.
    DEFAULT all-10 (every modifier +0) so a plain boot / code-entry / programmatic
    delve stays combat byte-identical; a New Quest character-creation choice raises
    them. `util.abilityMod(score)` = floor((score-10)/2) is the one source of truth.
  - New Quest "Abilities" control: **Standard Array** (15/14/13/12/11/10, the
    default), **Point Buy** (PF1e cost table, a 20-point budget, interactive +/-
    steppers with a live mod + budget readout), or **Random Roll** (4d6-drop-low,
    rejected back into 10-18 at Begin). Humans only (no races yet).
  - Modifiers fold into the EXISTING flat combat stats (no engine rewrite):
    STR -> to-hit (`$ATK`) + melee damage (`$DMGBON`, added in the d20 roll),
    DEX -> AC (`recomputeAC`), CON -> a one-time +2/point `$MAXHP` bump. INT/WIS/CHA
    are carried for R107 saving throws. `game.applyAbilities` runs in `afterLoad`
    after `applyClass`, so the build re-applies on a death-reset and rides Save/Load
    plus the hardcore re-roll (`current.abilities`, NOT in the adventure code - a
    player choice like class).
  - `status` prints the six scores + modifiers. About box gained an OGL / ORC +
    d20pfsrd.com licence notice (clean-room mechanics).
  - Monster ability scores / stat blocks were DEFERRED to R108 (its stated job) -
    R106 is PC-side; R108 will reuse `util.abilityMod` for foes.
- R99 v2 + R112 (user 2026-06-13):
  - R99 v2 THREE MORE TRICK FOES (still under the OPT-IN `tricks` toggle, gated so
    OFF is byte-identical): `trickForkBomb` (a `fork-bomb` spawns `clone-1..8`;
    `rm fork-bomb clone-*` then `./contain` checks the glob is gone), `trickZombie`
    (`./reanimated` calls `bq-zombie wake` to inject PID 6666 `[zombie] <defunct>`
    into the `ps` table, then `ps aux | grep`/`kill -9 6666` to reap it - the
    builtin removes the proc), and `trickSerpent` (`serpent` is a SYMLINK to `.coil`
    that `cd`-loops you; `[ -L serpent ]` + `rm serpent` then `./serpent-bane`).
    `coreutils.procs` is exported so `bq-zombie` can mutate the process table.
  - R112 MAGIC-SCALED GEAR DROPS: `gearForTier(tier)` picks a deterministic
    weapon/armor/shield (no new rng draw - keyed on the already-rolled tier);
    `addMonster` sets `gear` only when `reward && tier%3===0` (reuses the existing
    reward roll, so OFF-path dungeons are unshifted). `magicGearSpoils` computes the
    magic `+N` at KILL time from `GAP=foeHp*100/MAXHP` (>=200 -> +3, >=120 -> +2,
    >=70 -> +1, else +0) and offers equip-or-stow - a kill well above your weight
    class yields a more magical item.
- Big content + economy batch (user 2026-06-13):
  - R94/R95/R96/R97 SIX NEW THEMES (Stacks, Derelict starship, The Cloud,
    Frostfell, Necropolis, Clockwork City) - each a full `generator.THEMES` entry
    (rooms/atmos/sense/host + 27-name `mon` roster + amulet/boss/secret `endings`).
    The theme codec field was WIDENED 3->4 bits (16 slots; still a 13-char themed
    code - 58 bits fits the 12 data chars). New Quest Theme dropdown auto-lists them.
  - R98 v1 THEMED TRAPS: `THEME_TRAPS` per theme (catacombs keeps the exact 3, so
    its `rng.pick` is byte-identical). v2 (themed loot/puzzle prose) still open.
  - R102 PER-THEME AMBIENT SOUND: a short entry cue per theme (`theme.playThemeCue`
    via the R70 Web-Audio engine), played on a fresh load.
  - R103 SSH FETCH-QUESTS: a `courier` at the home entrance (`bq-courier` +
    `game.fetchQuestAct`) assigns a relic to fetch from a realm; the relic is laid
    at the realm entrance, rides home in your pack (R82), and `./courier` pays gold
    on delivery. The courier names the wayfarers' pass + `man ssh`.
  - R99 v1 TRICK MONSTERS: an OPT-IN New Quest toggle (`tricks`, gated so OFF is
    byte-identical) planting one of: mimic (a `chest` that fights - stat/file),
    encrypted-horror (`base64 -d` the weakness), swarm (a glob/`xargs` clear).
    fork-bomb / zombie(`kill -9`) / symlink-serpent are the planned R99 v2.
  - Pickup overhaul: weapons/armor/shields ALWAYS prompt equip-or-stow (no silent
    auto-equip); DUPLICATE pickups STACK in the pack to sell (no refuse-and-delete);
    `equip`/`wield`/`wear`/`drink`/`sell` tab-complete from the pack ($I).
  - Amulet of Bash now wards **+2 AC** while carried (`recomputeAC` + immediate on
    pickup), and does NOT re-trigger a win once you are in Totality Mode.
  - Totality polish: `/bin` etc. executables DELEGATE to the real command (so
    `/bin/grep` works; unknown ones report "command not found") instead of being
    silent no-ops. The Red Dragon's HOARD (apex relics + 3000 gold) is WARDED
    (`.dragon-ward`) until Sudozar is slain, then lies open (`./hoard`).
  - Loot economy: monster gold (`12 + rng.range(0,16+tier*2)`) and treasure gold
    (`rng.range(25,60+i*8)`) drops raised; gem sell-values up ~1.5x - so shop gear
    is actually reachable.
- Theme content + trap fairness (user 2026-06-13):
  - TRAP fairness: the first trap tick is now a GRACE warning (no damage) and the
    per-tick bite is CAPPED at ~ceil(MAXHP*0.25) (min 2), tick interval 5s->6s, so
    a low-HP delver is never one-shot before they can read + react.
  - THEME-SPECIFIC MONSTERS: each non-catacombs theme has a full 27-name roster
    (`THEMES[t].mon`, difficulty-ordered) used by `monName`; the Bestiary still
    groups by the unchanged canonical `type` (e.g. "Brimstone-Hob (hobgoblin)").
  - THEME-SPECIFIC ENDINGS: each theme carries an `endings` map
    (amulet/boss/secret -> title/grats/text); `menu.winHtml` reskins the win prose
    per theme (catacombs/Totality use the generic ENDINGS).
- R84 SYSTEM-INFO SIMULATION (coreutils.js, STANDALONE faked /proc + process
  table): a lazily-seeded `session.procs` (with a CPU/mem hog at PID 666) drives
  `ps` (`aux` = all / bare = yours), `top` (sorted snapshot), `kill` (`-9`; PID 1
  refuses); `free`/`df` (faked gauges), `du` (walks the REAL vfs subtree summing
  bytes), and static `uptime`/`uname`/`lscpu`/`lsblk`/`dmesg`/`env`. MAN_PAGES +
  COVERAGE_CMDS. (Full R84 system-model integration with TM stays future; this is
  the standalone command layer.)
- R81 THEME PACKS (generator.THEMES + share.js codec + New Quest dropdown): a
  theme swaps the generator VOCABULARY only (rooms/atmosphere/sense/hostname/
  entrance-blurb + monster name prefixes); the maze, mechanics, and monster
  stats/canonical type are untouched. 5 themes (catacombs/greenwood/fey/ravenmoor/
  perdition). Theme 0 is byte-identical (reuses ROOM_NAMES/ATMOS/SENSE), so old
  codes reproduce. Theme rides the adventure code via LENGTH (theme 0 = legacy
  12-char, theme>0 = 13-char with a 3-bit top field; decode branches on length) +
  Save/Load. `meta.host` -> `env.HOSTNAME` (prompt/who/uname). v1 themes the
  high-frequency surfaces; per-theme floor/gate/trial/puzzle prose is v2. Starter
  stays catacombs; TM stays Ubuntu.
- R82 SSH PORTALS (game.enterRealm/exitRealm + builtins ssh/logout + vfs.snapshot/
  restore): `ssh <user>@<realm>` travels to a deterministic themed realm and
  `exit`/`logout` returns - a SESSION STACK (`session.realmStack`). The whole
  world (tree + pristine + cwd + discovered + the `current` record + prompt user/
  host) is pushed; the realm is generated from hash(home seed, host) with the
  realm's theme; PACK/GOLD/STATS RIDE ACROSS (env not reset). Death in a realm
  reseeds the realm (its own pristine). The liturgy: first-connect host-key
  fingerprint (yes/no -> session.knownHosts), then the shared wayfarers' pass
  (`man ssh` reveals `wayfarer`) OR `ssh -i <key>`. A typed top-level `exit` in a
  realm pops (guarded on ctx.interactive, so scripts are safe). Realm hosts are in
  the R88 HOSTS map. (v1: Save inside a realm saves it standalone - the stack is
  not serialized; beacon-room known_hosts placement is a future nicety.)
- D5 COMBAT HARDENING (from the 2026-06-12 audit): (1) a 300-round cap on every
  recursive d20 `fight()` (`d20Body` + the `statue`) so a god-mode stalemate can
  never hang the recursion; (2) MAXHP is only SEEDED if unset, never bumped up
  from HP (all 4 bash bodies + archer); (3) the pit-boss relic debuff
  (`bossprepB`) is capped at 30 (was unbounded items x3); (4) the archer's
  `[Enter]` now FIRES the last aim (a real shot) instead of a guaranteed miss,
  matching melee Enter = attack. (`d5-*` tests.)
- Gear + XP polish (user 2026-06-12, from a string of questions):
  - `equip`/`wield`/`wear <name>` builtin (`builtins.equipItemB`): swap to a
    weapon/armor/shield you ALREADY carry (the pickup prompt was the only chance
    before). Looks stats up by name from the gear tables + a `SPECIAL_GEAR` map
    (starforged-blade); old piece stays in `$I`, HUD glow moves. Pickup "stow"
    messages now point at it.
  - Gear "already carry" check is FIELD-bounded (`grep ",name," <<< ",$I,"`) so
    carrying `half-plate` no longer blocks `./plate` (and `shield`/`large-shield`,
    `plate`/`mithril-plate`). Same fix on the warden strongbox's check.
  - Non-combat XP SCALES with floor (`generator.scaleXp(base, floor)` =
    `base * (1 + (floor-1)*0.5)`): puzzles/relay (35), crafting (30), spellstone
    (20), magic scroll (15), warden strongbox (25, su/perms flow), respawn
    strongbox (20, Infiltrator steal). Pure arithmetic, no rng shift. Loot
    pickups (gold/gems) still grant NO XP. Combat already scaled by foe tier.
  - The mirror-lock pass-word pool widened 6 -> 36 words.
- R83 CHEAP MISSING COMMANDS (coreutils.js): `stat` (long inscription via
  `vfs.modeOf`/`ownerOf`/`groupOf`/`lsMode`), `who` (the session user on tty1),
  `which` (resolves a name against the builtin+coreutil tables, prints
  `/usr/bin/<name>`, `bq-*` invisible), `rmdir` (refuses a non-empty dir),
  `umask` (stores `session.umask`, default 022, applied conceptually to new
  things), `tee` (writes stdin to files AND passes it on, `-a` appends). All 6
  got in-world `MAN_PAGES` + joined `COVERAGE_CMDS`. (Skipped `nano` per the
  row.)
- R87 BINARY-INSPECTION TOOLS (coreutils.js): `xxd`/`hexdump` (16-byte hex+ASCII
  dump; `xxd -r` reverses the dump back to text) and `strings` (printable runs
  >= 4, `-n` to raise the floor). The VFS is text so "binary" is simulated.
  `MAN_PAGES` + `COVERAGE_CMDS`.
- R86 ARCHIVE & COMPRESS (coreutils.js): VFS-level `tar` (`-c`/`-x`/`-t`/`-v`/
  `-f`, stored as a `TAR:`+JSON node) and `gzip`/`gunzip` (async, a `GZ:`+
  `util.gzipB64` marker node; `gzip -d` == `gunzip`, `-k` keeps the original).
  `MAN_PAGES` + `COVERAGE_CMDS`.
- R85 SERVICES & LOGS (coreutils.js, STANDALONE faked model): a lazily-seeded
  `session.services` (ssh/cron/nginx[failed]/catacombs) + `session.journal`,
  surfaced by `systemctl` (bare list / `status` / `start` / `stop` / `restart` /
  `--failed`), `journalctl` (`-u` filter, `-g` grep, `-n` last-N), and
  `shutdown` (root-only flavour refusal). PreReq R84 not in batch, so it is a
  minimal self-contained model; full R84 system integration is future.
  `MAN_PAGES` + `COVERAGE_CMDS`.
- R88 NETWORK DIAGNOSTICS (coreutils.js, STANDALONE faked network): a static
  `HOSTS` map (localhost/catacombs/gateway + a few `.realm`s), surfaced by
  `ip a`, `ping` (`-c`, faked replies + stats, "Name or service not known" on a
  miss), `traceroute` (hops), `dig` (A answer / NXDOMAIN), `arp` (neighbours).
  PreReq R82 not in batch, so the realm graph is faked; full R82 integration is
  future. `MAN_PAGES` + `COVERAGE_CMDS`.
- R90 BIGGER GOLD DROPS (generator.js): a `goldScale = lootScale *
  clamp(0.8..1.6, 7/depth)` factor (easier/shorter delves pay more per kill),
  applied to the monster `goldAmt` (also raised to `5 + rng.range(0, 8+tier)`)
  and the `addTreasure` gold drop (`rng.range(10, 30+i*4)`). Totality and the
  flat puzzle reward stay unscaled (the latter to keep `r53-chmod-solves` valid).
- R91 STARTING-GOLD STIPEND (share.js + game.js): a per-preset `startGold` in
  `share.LEVELS` (Casual 60 -> Extreme 0; Custom 20), surfaced by `decode`,
  carried on `current.startGold`, and folded into `applyUnlocks` (so it rides
  the same `current.fair`/totality skip - races stay even). A hardcore re-roll
  is a fresh dungeon so it grants the new preset's stipend.
- R92 DIFFICULTY-SCALED SHOP ECONOMY (game.js `ECON` + builtins.js): `game.econ()`
  returns `{buy, sell}` per `current.preset` (Casual buy 0.6 / sell 1.5 ->
  Extreme sell 0.75; Normal 1x; Totality/starter 1x). `currentGear` + `fixedWares`
  pre-discount their prices (display + charge agree; the Crown of Sudo gold-sink
  is exempt) and `sellValue` multiplies by `sell`. Rides the preset, so an
  entered code's shop is identical for everyone.
- R89 RANDOM / RESPAWNING MONSTERS (game.js tick engine + generator.respawnFoe):
  opt-in New Quest toggle (`Roaming Monsters`, `current.respawn`, rides Save/Load
  + hardcore). A slow `setInterval` (and `game.respawnTick(force)` for tests)
  scans `meta.floorOf` for DISCOVERED rooms holding a `carcass`; after a couple
  ticks + an `encScale`-scaled roll it consumes the body and plants a fresh
  `generator.respawnFoe` (tier centred on the room's floor, the same monsterScript
  every foe uses, so it re-haunts). `rm carcass` stops that room. FOR AN
  INFILTRATOR ONLY, 1-in-4 also drops an owner-SEALED (`crypt` 0700) strongbox
  they can `steal` (gated in `spawnInRoom`; never drops for other classes, where
  it would be unopenable, unsellable dead content).
- R93 INFILTRATOR CLASS (game.js CLASSES/applyClass + builtins `steal`): a New
  Quest class - `session.infiltrator`, +15 gold, +2 hints, knows find/grep
  (and grep:i in mastery). Signature move `steal <thing>`: on a sealed FILE you
  can see but not open, a level-sharpened roll (0.55..0.85) bypasses the perm
  gate and runs the loot script; a botched pick wounds (can kill via the normal
  death flow). Never works on a directory. The clean answer to R89's locked
  strongbox + the trial-vault gems.
- Fix (user 2026-06-12 follow-up): `ll` now uses `-a` (reveal dotfiles) WHENEVER
  `-a` is available, not only outside Spell Mastery. `game.refreshLlAlias()`
  picks `ls -alh` when `!gated || heightenings['ls:a']`, else `ls -lh`; called on
  load, on a live SM toggle, and when `bq-heighten ls a` is bought.
- Game Mode (Apprentice / IT Admin / Guru Neckbeard) (user 2026-06-12): a New
  Quest radio group ABOVE the difficulty ladder that gates how much bash DEPTH
  the generated challenges demand - orthogonal to difficulty (deadliness). The
  generator reads `opts.gameMode` -> `modeRank` and wraps its dead-end dispatch
  (`modeRank >= N && ...`) and `addPuzzle` pool (ranked filter) so Apprentice
  plants only basic puzzles (grep/rev/crafting), IT Admin adds perms + find +
  text tools (warden/trial/hydra/chmod/cut/diff/comm/tac), Guru adds the relay/
  stalker/awk/sed. Default GURU when unset, so old codes + direct `generate()`
  reproduce byte-for-byte; UI + boot default to Apprentice. **The adventure code
  was EXPANDED** to carry the mode: `share.js` is now a BigInt codec (54 bits;
  gameMode is the top 2-bit field, guru=index 0 so PRE-mode codes decode as the
  full gamut they were built under). Rides `current`/`optsUsed`/Save-Load and
  shows in `status`; the Daily fixes itadmin; the Assignment builder has a mode
  select. (`gamemode-*` + `share-roundtrip`/`gamemode-guru-stable` tests; 351
  pass.) (M)
- Mastery-aware `ll` (user 2026-06-12, the follow-on to the `ll`-free change):
  `afterLoad` sets the `ll` alias to `ls -alh` outside Spell Mastery (reveals
  dotfiles, classic) and `ls -lh` in mastery (free, `-a` stays earned), so both
  modes behave naturally. (`ll-registered`/`ll-survives-reset`/`ll-free-in-mastery`.) (S)
- `ll` / `ls -lh` free in Spell Mastery (user 2026-06-12): `ls -l` and `ls -h`
  are no longer R42 heightenings (dropped from `coreutils.HEIGHTEN.ls`), so the
  basic long listing works free even in mastery; the `ll` alias is now `ls -lh`
  (was `ls -alh`) so it no longer trips the gate. `-a`/`-A` (reveal hidden) and
  `-R` (recurse) STAY earned, so the `.shrine` secret ending + hidden rooms
  remain a bought power. Removed the now-free `ls -l` ware from the shop
  (`builtins.fixedWares`) and the assignment builder (`menu.ASG_HEIGHTEN`);
  `Heighten ls -a` stays. NOTE: the alias change is global, so non-mastery `ll`
  also stops showing dotfiles (use `ls -a` / `ls -al`). (`ll-free-in-mastery`
  test; `ll-registered`/`ll-survives-reset` updated.) (S)
- R75 less / more pager: long scrolls page a screenful at a time (Space / f /
  PageDown forward, Enter / j / Down a line, G to the end, q to quit). New
  `terminal.io.readKey` suspends for ONE key with no echo (like `read` but
  single-key) + `terminal.sendKey` (drives it, and the self-test); `onKeyDown`
  consumes the key, no echo. `coreutils.lessC` (registered as `less` AND `more`)
  dumps like `cat` in scripts / when it fits one screen (PAGE = `$LINES` or 20),
  otherwise pages (append-only "more" model, with a reverse-video status line).
  MAN_PAGES for both; `less` joins the R65 coverage list. (`r75-*` tests.) (S)
- R78 Sysadmin class (Totality reward): a fifth class locked behind a Totality
  win (`CLASSES.sysadmin.lockedUntil='totality'`, gated by `game.classUnlocked`
  on `trophies().wins.totality`). Grants sudoer + chmod/chown/groups spells + 1
  hint; falls back to Adventurer if a stale code/save selects it while locked.
  The New Quest class popdown shows it disabled with a "(win Totality Mode to
  unlock)" note; the Trophies modal advertises it locked/unlocked.
  (`r78-*` tests.) (S)
- R73 assignment deeds: assignments can require accomplishments, not just
  command usage - `deed:puzzle|forge|trap|relay|trial|win`. `session.deeds`
  (survives death like the assignment, rides Save/Load, cleared on a new
  dungeon); a hidden `bq-deed` builtin records them (puzzle/forge/relay from the
  generated scripts, trap from the disarm tick, win from `bq-victory`, trial
  from `bq-unlock`). `assignmentReport` grades `deed:*` tokens with friendly
  labels in `status` and the Download History [PASS] report; the Assignment
  builder gained a "Required deeds" checkbox grid. (`r73-*` tests.) (M)
- R71 more command puzzles: five new read-and-answer puzzles in
  `generator.addPuzzle` (a shared `answerPuzzle` helper) - `puzzleCut` (a sigil
  from a `|`-ledger), `puzzleAwk` (a `/regex/` column from a census), `puzzleDiff`
  (the forged word between two seals), `puzzleTac` (the last logbook entry),
  `puzzleComm` (the name two sorted rosters share). All use existing coreutils
  and need no pipe/redirect, so they are Spell-Mastery safe and join the base
  pool (sed stays mastery-excluded); each pays `puzzleReward` (records the
  `puzzle` deed). (`r71-*` tests.) (M)
- R80 mastery curriculum presets: the Assignment builder gained a "Start owning
  (turns on Spell Mastery)" section of feat + heightening checkboxes; they ride
  the BQA1 code as `m`/`f`/`h`. `startAssignment` turns Spell Mastery ON and
  `game.applyAssignmentGrants` grants them (re-applied in `afterLoad`, so they
  survive a death-reset and ride Save/Load). A plain assignment with no
  curriculum stays mastery-off (unchanged R64). (`r80-*` tests.) (M)
- R53 command-puzzle encounters: a procedurally-placed family of five
  room-puzzles beaten by USING the right command (generator `addPuzzle`,
  guaranteed once on a floor-2+ dead end + chance extras): grep a beast's
  weakness from `lore`; count a hydra's head-KINDS (`sort heads | uniq | wc -l`
  - `uniq` added to coreutils for it); `chmod -x` a sealed horror then
  `./banish`; `rev` a mirrored keystone for a lock; `sed -i` a corrupted litany
  (excluded in Spell-Mastery where -i is shop-gated). Each: teaching scroll +
  checker script + 35 XP / 30 gold; wrong answers sting. (`r53-*` tests.) (L)
- R57 classes: a New Quest pick (Adventurer/Warrior/Rogue/Scribe) applied in
  afterLoad so a death-reset re-applies it - Warrior +5 HP/+1 ATK/mace, Rogue
  +1 AC/+25 gold/+3 hints/knows find, Scribe knows grep+sed+tree+wc (and in
  mastery the pipe feat + grep:i). Shown in `status`; rides Save/Load.
  (`r57-*` tests.) (M)
- R58 status effects + scrolls: a JS affliction tick engine (poison counts down
  anywhere; survived harmful potions add it via `bq-afflict`; a healing draught
  cures it) and scattered one-shot magic scrolls - `scroll-of-mapping` (reveal
  this floor), `scroll-of-passage` (teleport to a random reachable room),
  `scroll-of-seeing` (identify pocketed potions) via the hidden `bq-scroll` ->
  `game.castScroll`. Afflictions show in `status`. (`r58-*` tests.) (M)
- R59 traps: `populate` stamps `meta.trapOf[room]` (floor 2+, chance) + plants
  the mechanism file (`tripwire`/`glyph`/`rune-snare`, exec; prodding it bites).
  Entering the room arms a room-bound affliction (5s ticks, dmg scales with
  floor + dmgScale) that checks the VFS every tick - `rm <file>` or `chmod -x
  <file>` disarms it (`session.disarmedTraps`), fleeing silences it (re-arms on
  re-entry), death goes through the normal reset. (`r59-*` tests.) (M)
- R60 crafting station: generator `addCrafting` (floor-2+ dead end, guaranteed
  once) - a `crucible` dir + `iron-shard` + `dragon-ember` + `./smelt`; `mv`
  both reagents in and smelt forges the `starforged-blade` (3d6+2, +1 hit,
  bq-equip + pack). The `crucible` dir joins the structural-test exclusions.
  (`r60-*` tests.) (M)
- R64 faculty assignment mode: an assignment code (`BQA1.` + gzip+base64url of
  {title, adventure code, required commands}) built in the new `Assignment`
  menu modal (faculty: title + difficulty + a checkbox grid incl. pipe/redirect
  concepts; students: paste + Start). Starting one launches that exact dungeon
  (fair, mastery off) and records `session.assignment` (+ a history watermark
  so grading counts only commands typed AFTER the start; survives death, rides
  Save/Load, cleared by any other new dungeon). Progress in `status`; the
  Download History artifact appends the graded [PASS] report - the hand-in.
  (`r64-*` tests.) (L)
- R69 multiple save slots: named slots in localStorage (`game.saveSlot/
  loadSlot/deleteSlot/listSlots`), each a full R15 quest code + timestamp +
  adventure code; managed from Save/Load Quest > Manage Saves (save current
  run / load / delete per row). Cleared by Clear All Local Data.
  (`r69-*` tests.) (S)
- Death Rules on New Quest (user 2026-06-11/12): a collapsed popdown with three
  options - Classic (today's full-wipe rules), Merciful (R49d, NOW THE DEFAULT:
  wake at the entrance with HP restored KEEPING pack/gold/XP/spells/feats -
  restored from a rolling last-healthy snapshot so the gameover `unset I` can't
  erase it), Hardcore (death discards the dungeon and rolls a fresh one, same
  settings). `current.deathMode`, branch in `game.reset`; rides Save/Load; the
  starter + Totality Mode stay classic. Class is a matching popdown.
  (`death-default-merciful`/`death-merciful`/`death-classic-wipes`/
  `death-hardcore` tests.) (M)
- R56 more coreutils to teach: `tr` (swap/strip/squeeze chars, ranges + classes),
  `rev`, `tac`, `nl`, `fold`, `paste`, `comm`, a bounded `awk` (`-F`, `pattern
  { action }`/`/regex/`/`NR<op>n`/`BEGIN`/`END`, `print` of `$0`/`$N`/`NR`/`NF`/
  strings), `xargs` (builds + runs a command from stdin words), and `diff` (an
  LCS over the lines; GNU "normal" format, or `-u` unified @@ hunks). Each has a
  `MAN_PAGES` entry and joins the R65 coverage checklist. (`r56-*` tests.) (M)
- R62 score / run summary + achievements: per-run stats live at module scope
  (survive the death-reset). `winSummary` gained time/foes-defeated/deaths/floors-
  reached; the win window shows them plus badge pills (First Blood, Slayer,
  Pacifist, Untouched, Deathless/Phoenix, Save-scummer via `game.badges`), and a
  death drops a red one-line `deathReport` on the reset banner. Foe count hooks
  `bq-xp`; damage is flagged by a shared state listener. (`r62-*` tests.) (M)
- R63 unlockables: wins persist to `localStorage` (`game.trophies`/`recordVictory`),
  shown in a `Trophies` menu modal (endings won, badges, perks). `applyUnlocks`
  grants GOLD + a cosmetic title at delve start (never HP, so codes stay exact)
  and is SKIPPED on reproducible starts (entered code / Daily Challenge) so those
  races stay fair. Cleared by Clear All Local Data. (`r63-*` tests.) (M)
- R67 guided tutorial: a tiny scripted dungeon with CHECKS - `game.startTutorial`
  seeds `/entrance` + `chamber` and a step machine; `terminal.submit` calls
  `game.tutorialStep` after each command, advancing ls -> cat -> cd -> cat (the
  command still runs for real). `skip` leaves it; a one-time boot pointer + a
  `Tutorial` menu entry surface it. (`r67-*` tests.) (M)
- R70 accessibility: a Colorblind Mode toggle (terminal swaps to an Okabe-Ito
  `SGR_PAL_CB` - red/green remapped to vermilion/bluish-green - and styles.css
  recolours the HUD bars) and optional Sound Effects (a Web Audio tone engine,
  no asset files, for hit/heal/loot/level/win); colorblind defaults OFF, sound
  defaults ON, both persisted. Settings rows + `theme.refreshBadges` sync.
  (`r70-*` tests.) (M)
- R55 under-prepared warning: descending into a room too dangerous for your
  stats prints a NON-blocking caution (yellow, or red when severe), once per
  deepening band. The generator stamps a recommended Lvl/AC/Atk/HP per floor
  (`generator.recommend` -> `meta.floorRec`, with `meta.floorOf` mapping each
  room to its floor); `game.onEnter` (called from `builtins.cd` on typed cd only,
  `ctx.interactive`) compares it to `$LVL`/`$AC`/`$ATK`/`$MAXHP` and warns if you
  fall short by enough, then sets `session.dangerFloor` so it nags at most once
  per band. Sub-rooms + Totality Mode have no band (no warning). Reset per delve,
  saved/restored. (`floor-bands`/`underprepared-warn`/`underprepared-once`
  tests.) (M)
- R65 command-coverage report: `game.commandCoverage()` checks a curated list of
  teachable CLI commands (`COVERAGE_CMDS`, intersected with the live
  builtin/coreutil tables) against what the student actually typed (parsed from
  `terminal.getHistory()`). Shown in `status` ("Commands: X / Y taught commands
  tried (...)") and folded into the Download History artifact
  (`menu.buildHistoryText`). Builds on R23. (`coverage-status`/`coverage-counts`/
  `coverage-artifact` tests.) (S)
- R66 hint budget: a new `hint` builtin reads this room's `hint` breadcrumb (else
  a generic nudge) and spends from a per-delve budget (`session.hints`, budget
  `max(3, floors)`); `cat hint` spends one too (deduped per breadcrumb). Usage
  shows in `status` and the grading artifact. Over budget still helps, just flags
  it. `man hint` documents it. (`hint-cmd-counts`/`hint-status` tests.) (S)
- R61 daily challenge: a `Daily Challenge` menu row (`menu.startDaily`) rolls the
  dungeon from `menu.dailySeed()` - a 32-bit hash of the UTC date - so everyone
  on the same day races the IDENTICAL dungeon (preset Normal). Leans entirely on
  the existing deterministic generator + adventure codes.
  (`daily-deterministic`/`daily-starts` tests.) (S)
- R68 "did you mean...": on a command-not-found, `interpreter.nearestCommand`
  Levenshtein-matches the typo against the builtin+coreutil names (`bq-*`
  excluded) plus session aliases/functions and suggests the closest within 1-2
  edits. Only a hint; exit code stays 127. (`did-you-mean`/`did-you-mean-none`
  tests.) (S)
- R54 dev / cheat console: a hidden `bq-cheat` builtin (enabled by `?dev=1` in the
  URL or `bq-cheat on`; `state.session.dev`). Subcommands: `god` (invuln -
  `state.emit` clamps HP up to MAXHP each tick), `heal`, `noclip` (vfs.canAccess
  returns true), `sudoer`, `mastery on|off`; set `hp/maxhp/atk/ac/gold/xp/lvl`;
  `give <item>`, `equip ...`, `learn`/`learnall`; `tp <path>` (warp past the
  cd-seal), `reveal` (chart all rooms), `fullmap` (the GUI map renders the WHOLE
  folder tree live, unvisited rooms GRAY via `.bq-map-unseen` - `hud.renderMap`),
  `win <ending>`. Cheat flags are STICKY across reset. A dev-only `man bq-cheat`
  page (organized sections; only resolves while `session.dev`). (`cheat-*` tests.)
- R52 chasing "stalker" - an OPT-IN relentless hunter. A generated `den` (dead
  end, floor 2+) holds a sleeping `prowler`; running it WARNS + confirms (y/N),
  then wakes it (`session.stalker`) and launches a background `&` pursuit loop
  (D1): `while bq-stalk active; do sleep 4; bq-stalk hunt; done &`. Each tick the
  `bq-stalk` builtin moves the prowler file into the player's room (the chase) or,
  if they held still, strikes on its own; running `./prowler` where it has caught
  you is a JS d20 fight (`bq-stalk fight`) - flee and the hunt resumes, slay it
  for a carcass + XP. All HP changes go through `NS.state.session.env` directly
  (the bg loop's subshell env is isolated). Cleared on death/reset.
  (`stalker-generated`/`-warns`/`-wakes`/`-bites`/`-chases`/`-slain` tests.)
- R51 apprentice `tree` + `find`. In Spell-Mastery, an UNLEARNED `tree`/`find` no
  longer refuses - it runs an apprentice form that reveals only rooms you have
  ALREADY visited (`game.discoveredList()`): undiscovered dirs are pruned (find
  stops at them; tree marks them `[unexplored]`), and a dim note points to the
  Tome/spellstone for the full whole-map version. Scripts + non-mastery always
  get the full version (`coreutils.spellApprentice`/`discoveredSet`).
  (`gate-find-apprentice` / `gate-tree-apprentice` tests.)
- D1 backgrounded jobs (`cmd &`): `interpreter.execList` honours the `&`
  separator - the item runs in a subshell-isolated child ctx (env does NOT leak,
  bash-faithful) and is NOT awaited, so the prompt/script continues at once; a
  `[N]+ Done` notice prints on completion. New `jobs` (list running) + `wait`
  (block until done) builtins, backed by `interpreter.listJobs`/`waitJobs`.
  Single-tab caveat documented (a background `read` would fight the foreground;
  game mechanics that alter the player use a `bq-*` builtin, not subshell env).
  (`bg-nonblocking` / `bg-jobs` / `bg-wait-done` / `bg-subshell-isolated` tests.)
- Spell Mastery overhaul: now **defaults ON** (boot is `newRandom({mastery:true})`).
  A read-only header **"SM" badge** (red on / white off, tooltip) shows the state;
  the live **toggle** moved to **Settings > Spell Mastery** (`game.toggleMastery`).
  Turning it OFF asks a **confirmation** (warns it flags the prompt + history);
  when OFF a red `(SM-Off)` flag leads the prompt, and every flip is logged in the
  command history (`terminal.noteHistory`). `find` + `tree` are now gated as
  map-reveal SPELLS in mastery (`coreutils.gateSpell`), learnable via spellstone
  or the shop Tomes. (`mastery-*` / `gate-find-*` / `gate-tree-*` tests.)
- Shop two-column layout: `bq-gear menu` renders the ROTATING stock (left, grouped
  under bold-cyan Weapons / Armor / Shield / Spells sub-headers, gp-sorted, prices
  pulled in via a tight `ROT_NAME_W`) beside the NON-rotating stock (right,
  gp-sorted low->high), under a live `Rotating Stock: M:SS` | `Non-Rotating Stock`
  header. Non-rotating wares moved into JS (`builtins.fixedWares`; find/tree Tomes
  now 999 each); `bq-gear buy <slot>` handles any slot (rotating or fixed via
  `runScriptContent`). The bottom row is `Gold: <X>` then a `Select Choice:`
  prompt. (`shop-two-column` test.)
- Menu: a **CLI** flyout submenu now holds `Show Status` (status), `Show Quest`
  (quest), `Download History` (history), each showing its command as a monospace
  hint (`.bq-menu-cli`/`.bq-menu-cmd`). They moved out of the top-level list.
  (`cli-flyout` tests.)
- Totality Mode polish: (1) `quest` reprints the WHOLE entry briefing (goal +
  3-step path + death/save warning) via the shared `game.tmBriefing`, so it can
  be re-read any time; (2) the standard dirs are filled with believable command
  binaries + config files (`/bin /usr/bin /sbin /lib /etc/* /proc/* /dev/* ...`)
  so the system reads like a real Ubuntu box, not empty folders. (`tm-quest-
  briefing` / `tm-system-files*` tests.)
- Totality Mode enrichment (replayability + populating the empty world). The TM
  filesystem now carries believable system files (`/etc/*`, `/var/log/*`, `~`
  dotfiles) AND seed-randomized content scattered through `/opt /usr/local
  /usr/share /usr/games /var/lib /var/cache /srv /mnt` (`generator.pickStash`):
  end-game monsters (`tmMonster`), hoards (`tmLoot`), a shop, and an armory with
  TM-only gear (`TM_WEAPON`/`TM_ARMOR`/`TM_SHIELD`). The sudo-charm room and the
  throne-room name are now RANDOM per seed (was fixed `/opt/toolshed` +
  `/root/throne`), with a `/etc/motd` breadcrumb naming the charm room;
  `meta.sudoRoom`/`sudoExe`/`throneRoom` + `game.tmInfo()` expose the locations.
  Entering TM keeps the player at `~/entrance` and auto-prints the goal + the
  3-step path to root in the banner. (`tm-loc-*`/`tm-populated`/`tm-motd-*`/
  `tm-banner-goal` tests.)
- R13-style relay puzzle in the PROCEDURAL dungeon (`generator.addRelay`,
  guaranteed once on a floor-2+ dead end like the R31 trial). The room becomes a
  spire: a `button` flips a `.direction` dotfile and re-points the `elevator`
  symlink between the ground `foyer` (down) and the hidden `.deck` (up); the deck
  has three base64 `fragment-*` files that decode+concat into a payload whose
  sha256 `./assemble` verifies, granting a gem. The target hash is baked at
  generation time with the now-exported sync `coreutils.sha256js` over a
  deterministic `relayPhrase(rng)` (fragments via `btoa`), so it stays
  deterministic per seed. `foyer`/`.deck` are excluded from the self-test's
  structural counts. (`relay-*` tests.)
- R44 Totality Mode (new-game-plus): every win window now offers an **Enter
  Totality Mode** button (`.bq-tm-btn`, hidden once already in TM). It bursts the
  dungeon open into a small Ubuntu 24.04 filesystem that still CONTAINS the delve
  as `~/entrance` (`generator.totality` re-roots a full `generate()` under
  `/home/adventurer/entrance`, then seeds `/bin /etc /usr /var /opt /root ...`).
  `session.totality` lifts the new **cd-seal** (outside TM, `cd` above `/entrance`
  is refused - `builtins.cd`). GOAL: the **Sword of Root** in `/root` (owner root,
  0700), guarded by the Red Dragon **Sudozar** (`sudozarScript`, escalating RAGE).
  The root-gated finale ties the R24 perms together: `./sudo` (toolshed) grants
  sudoer, `sudo cat /etc/shadow` reveals root's password, `su root` lets you enter
  `/root`, and slaying Sudozar fires `bq-victory totality` (the "The Sword of Root"
  ending). `game.enterTotality` keeps the player's gear (NG+); a TM death-reset
  restarts at `~/entrance` via `afterLoad`. Prompt + map are HOME-aware in TM
  (`util.tildeDisplay`, `hud.renderMap`): `/` shows as `/`, `~` = `/home/adventurer`.
  (`tm-*` tests, 14 assertions.)
- R13 spire -> elevator -> satellite assembly (hand-authored starter branch off
  `/entrance/spire`): a `button` toggles a `.direction` dotfile and RE-POINTS the
  `elevator` **symlink** (`rm` + `ln -s`) between the ground `foyer` (down) and the
  hidden `.deck` satellite room (up); physical `cd elevator` rides it. The deck
  holds three base64 `fragment-*` files - decode + concatenate in order
  (`base64 -d fragment-1 > payload`, then `>>`) and `./assemble` verifies the
  payload's **sha256** fingerprint to grant the `star-chart`. (`spire-*` /
  `deck-*` tests.)
- R15 Save / Load via a compressed share code: **Save Progress** / **Load
  Progress** menu entries + a `?save=` URL that round-trips on boot
  (`main.js`). `game.saveState()` serializes the whole run (mutated VFS tree +
  env + session + discovered map) to JSON, then gzips it with the native
  `CompressionStream` and base64url-encodes it (`util.gzipB64`/`gunzipB64`,
  `'u'` fallback when unavailable). `game.loadState(code)` rebuilds the FRESH
  dungeon baseline (so a later death still restarts clean) then overlays the
  saved tree (`vfs.setRoot`) + restores env/session/cwd/discovered.
  (`save-*` / `load-*` tests.)
- R12 + R14 + R21 endgame: THREE ways to win, each with its own end screen.
  - **R14 win window:** `menu.showWin(ending)` is now per-ending (title/banner/
    flavour from an `ENDINGS` map) and adds a final STATUS SUMMARY
    (`game.winSummary` -> level/XP/gold/foes/pack/floors, `.bq-win-summary`) plus
    a `New Quest` button. `bq-victory <ending>` takes the ending arg (amulet
    still guarded on `$I`; boss/secret are script-invoked).
  - **R12 pit boss:** the generator plants `rift -> arena -> pitboss` inside the
    deepest amulet room (`addPitBoss`). `bossScript` is a d20 fight whose RAGE
    (bonus damage) climbs every round (`let`), but whose HP pool is sapped 3 HP
    per relic you carry (`bq-bossprep`, "buffed/weakened by items"). Slaying it
    runs `bq-victory boss` - a win with no amulet needed. Keeps flee/auto/
    `.hp-*` persistence + a non-runnable corpse like other foes; records in the
    Bestiary as "Kernel Panic (pit boss)".
  - **R21 secret ending:** a hidden `.shrine` (found via `ls -a`) in the amulet
    room holds a `commune` script -> `bq-victory secret` ("The Hidden Path", a
    pacifist/explorer ending). The amulet-room scroll now points at all three
    exits (amulet+stairs / `cd rift` / `ls -a`).
  (`boss-generated`, `boss-win`, `secret-win`, `win-summary` tests; structural
  fork/branch test filters exclude the new `rift|arena|.shrine` sub-rooms.) (L)
- R32 Bestiary: foes catalogue themselves as each fight opens via a hidden
  `bq-seen "<type>" "<funName>" <maxDmg>` hook (in `d20Body` for all generated
  foes + the warden + trial foes, and in the hand-authored statue/archer),
  recorded in `session.bestiary` keyed by `(type)` (fresh each delve). A
  `Bestiary` hamburger entry opens a window (`menu.bestiaryHtml`) listing each
  creature - fun name, `(type)`, damage `1-N`, times fought - and a `bestiary`
  builtin prints the same to the terminal (`game.printBestiary`/`bestiaryList`;
  a basic spell with a man page). Reads R33's `(type)` split directly. Once a
  foe is met, a clickable skull-iconed `Bestiary` chip leads the backpack
  (`data-act="bestiary"`). Equipped weapon/armor/shield chips also glow green
  (`.bq-chip-equipped`). (`monster-records-seen`, `bestiary-recorded`/
  `bestiary-cmd`/`bestiary-window`/`bestiary-backpack-chip`/`bestiary-chip-opens`,
  `equipped-glow` tests.) (M)
- R48 colorize typeable commands (comprehensive sweep): a player can now tell
  what to TYPE from what to READ. Convention = bright yellow. Three mechanisms,
  one look: (1) JS surfaces use `\x1b[1;33m` (game.`cmd()`, generator `hi()`,
  builtins `hi()`) - banners, `help`, `quest`, generated floor/dead-end/trial
  scrolls, combat victory/loot/amulet messages, `bq-learn`/`bq-take`/`bq-unlock`
  hints; (2) **scroll.txt files mark commands with backticks** (`` `cat hint` ``)
  and `util.colorizeCmds` converts them to ANSI at fetch (`main.js`, non-exec
  files only - exec scripts keep real command-sub backticks); all 11 starter
  scrolls done; (3) dungeon EXEC scripts use `echo -e "\e[1;33m...\e[0m"`
  (griffon/gate; combat attack-prompt keys already coloured). The Getting
  Started modal's `<code>` is gold (`.bq-modal-card code`, theme-aware).
  (`scroll-colorized` test.) A few low-traffic echoes (vault door/forge,
  fountain, weapon/armor swap y/n prompts) can be touched up later. (M)
- R50 shop sell-UX: a blank-line GAP closes the ware list, then one action row
  `(S)ell an item from your pack / (Q)uit Shop` (the S/Q keys highlighted, Leave
  renamed Quit Shop). Selling is now a SUBMENU - `s` runs `bq-sellmenu`, which
  lists the pack's `$I` items NUMBERED with a GUESSED price range (`~lo-hi gp`,
  the exact `sellValue` fuzzed +/-30%), reads a pick, and the actual sale lands
  somewhere IN that range (`doSell` shared with the precise `bq-sell <item>`).
  (`shop-sell-submenu` test.) (S)
- R49 early-game survivability (b + c of the option menu): new PCs no longer
  open rock-bottom. (b) `freshEnv` starts them with a **dagger** (1d6+1) and
  **leather** (+2 AC, so base AC is 12) EQUIPPED - not in `$I`, so the
  death-reset still clears the backpack cleanly. (c) the XP-to-level curve is now
  `levelForXp` = `T(L)=50*(L-1)*L` (L2 at 100 XP, L3 300, L4 600, L5 1000, L10
  4500, L20 19000) instead of a flat 1000/level, so `MAXHP` climbs while you are
  fragile and steepens later. The remaining options (raise HP, soften death,
  gentler floors, more healing, default Casual) stay in R49. (`start-gear`,
  updated `xp-levelup`/`xp-multilevel` tests; 147/147.) (S)
- R33 monster renames: every foe wears a bash/Linux-flavoured name with the
  original Rogue creature as its `(type)` (`Fork-bomb Bat (bat)` ... `Sudo Dragon
  (dragon)`). The `MONSTERS` roster is now `[fun, ac, hp, th, dmg, xp, type]`;
  `addMonster` files foes by a lower-cased slug, `d20Body` announces the
  `(type)` once, and the carcass/corpse names it. Covers the hand-authored
  statue ("Stone Sentinel (golem)"), warden ("Chmod Warden (warden)"), archer
  ("Socket Archer (archer)") and griffon ("Daemon Griffon (griffin)"). Sets up
  R32's Bestiary. (`monster-fun-name` test.) (S)
- R41 shop: a guaranteed first-floor `shop` (generator `shopScript`),
  a numbered buy/sell menu wired to `$GOLD` (R34). Stocks armor/weapon/healing
  (from the `WEAPONS`/`ARMORS` gp tables), a spell scroll (`bq-learn`), and the
  two shop-only wares `find` 9999 gp + `sudo` 99999 gp; sell any pack item for
  10 gp. New Quest gained a Spell-Mastery checkbox. A minimal `sudo` builtin
  (run one command as root) is gated on buying it (`bq-sudoer`), else the
  classic "not in the sudoers file" refusal. (`mastery-on`, `script-not-gated`,
  `sudo-refused`/`sudo-granted` tests.) (L)
- Shop economy + combat-prompt + colorize polish (follow-up to R41):
  - **Rotating stock + table UI:** the shop's top section is 6 rotating slots
    (2 weapons, 2 armor, 1 shield, 1 spell scroll) rolled by the hidden `bq-gear`
    builtin from the exported `WEAPONS`/`ARMORS`/`SHIELDS` tables, deterministic
    per (dungeon seed, 2-minute bucket) so re-opening shows the same stock until
    it rotates. A green `Rotating Stock: M:SS` countdown heads it (top, under the
    greeting) and TICKS LIVE via `terminal.liveCountdown` (a managed span updated
    every 500ms while the prompt waits, frozen on input); a green `Non-rotating
    Stock:` header separates the fixed wares (healing/`find`/`sudo` + mastery,
    from slot 7). Rows use a shared `builtins.shopRow` formatter - aligned
    columns, Title-Cased names, coloured (yellow slot key / bold name / green
    price). Empty Enter at the prompt is a no-op (redraws, does not leave).
  - **Varied sell values:** selling goes through `bq-sell` (a `GEM_VALUE` table
    so gems differ - ruby 50, diamond 60, agate 6...; gear sells at half its gp;
    potions 8; the Amulet is unsellable).
  - **Pocketable potions:** a floor potion now offers `(d)rink` / `(t)ake` /
    `(l)eave`. Take stashes the (hidden) effect via `bq-take` and adds the
    potion to `$I`; `drink <colour>-potion` quaffs it later (effect revealed,
    poison can still kill), or sell it at the shop. `drink` is a new basic spell.
  - **Combat prompt:** `Attack <Foe>  [Enter] = <weapon>, auto = autoattack,
    run = flee:` with the typeable keys coloured - `[Enter]` green, `auto`
    cyan, `run` red (d20Body + statue + archer).
  - **Colorize first pass (R48 down-payment):** typeable commands are now
    bright-yellow in the banners, `help`, `quest`, and the random entrance
    scroll (JS `game.cmd()` / generator `hi()` - scrolls embed real ESC since
    `cat` does not interpret `\e`). The full content sweep is backlog R48.
  (`shop-rotating-gear`, `potion-pocketed`/`potion-drink-later`, `sell-gem-value`/
  `sell-gem-varies` tests; 145/145.) (M)
- R42/R43 Spell-Mastery gating: an opt-in per-delve mode (`session.gated`,
  default OFF so the booted dungeon and all prior content are unaffected). R43
  gates shell OPERATORS (pipe, `&&`/`||`, redirs, `$()`, globbing) via an
  AST-walk in `interpreter.gateInteractive`, run ONLY from `runLine` (typed
  input) - scripts (`runScript`, `interactive:false`) are never touched. R42
  gates command power-FLAGS (grep `-i/-n/-v/-o/-c/-r/-E`, ls `-l/-a/-A/-R/-h`,
  find `-type/-maxdepth/-exec`, sed `-i`) in coreutils via `ctx.interactive` +
  `state.hasHeighten`. Feats/heightenings are bought at the shop (`bq-feat`,
  `bq-heighten`). The free tier (bare commands, `;`, forgiving forms) always
  works. (`gate-pipe-blocked/bought`, `gate-flag-blocked/bought` tests.) (M each)
- R31 group perms + multi-challenge trials: the VFS gained a `group` layer
  (`canAccess` now does owner/group/other rwx; `groupOf`, `chgrp`,
  `session.groups`). New commands `groups` + `chgrp` (and `chown user:group`).
  The generator plants a guaranteed Trial Hall: two sealed sub-vaults (one
  `chown`-locked 0700, one group-locked 0070) each holding a gem, opened by two
  guardians whose victory runs a hidden `bq-unlock chown` / `bq-join` - so no
  gem is reachable until its trial falls, and all the loot needs all the trials.
  (`seal-chown-*`, `seal-guild-*`, `groups-cmd`, `trial-generated` tests.) (L)
- R17 user docs: `docs/` (index.html landing tiles, student.html "how to play",
  faculty.html guide + command reference, docs.css mirroring `w:\ene\docs`
  ECT-brand styling), linked from a `Docs` hamburger entry (opens in a new
  tab). (`docs-menu` test.) (M)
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
- Default `ll` alias (= `ls -lh`, was `ls -alh`), seeded in the session and after
  reset; players can still add their own with `alias`. (S)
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
- Verification: headless-Edge self-test, 145/145 assertions. Edge 149 dropped
  `--dump-dom`/`--screenshot`, so the runner is now CDP-based
  ([test/run-cdp.ps1](test/run-cdp.ps1): launches headless Edge with
  `--remote-debugging-port`, reads `window.__selftest` over a WebSocket). New
  coverage this batch: R33 monster-fun-name, R41/R42/R43 mastery-on +
  gate-pipe/flag blocked-then-bought + script-not-gated + sudo refused/granted,
  R31 seal-chown/guild lock-then-open + groups-cmd + trial-generated, R17
  docs-menu. Earlier coverage continues below:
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
