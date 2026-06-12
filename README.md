# Bashquest

**Plundering the CLI** - a fantasy questing game that teaches the Linux/POSIX
command line by letting you explore a dungeon with a real shell.

Directories are rooms, `scroll.txt` files are lore, and the glowing items are
little programs you run. You learn `ls`, `cd`, `cat`, `ls -F`, aliases,
`./script`, `pwd`, `export` / `$VARS`, `grep`, `find`, `cp`, `mv`, `rm`,
`chmod` and more - by *doing*, not by reading a manual. Every command you type
is a real command you can use on a real system.

It runs entirely in your browser on a small bash interpreter written in
JavaScript, over an in-memory virtual filesystem. Nothing you type can touch
your real machine.

> Live at <https://www.its.ohio.edu/tools/bashquest>

## Play

Open the page and type:

```sh
cat scroll.txt
```

Then look around with `ls`, walk into rooms with `cd`, and follow the scrolls.
Type `help` for the spell list, `quest` for your current aim, and `status` to
check your HP and backpack. The right-hand panels track your HP, what you
carry, and a map of where you have been.

Beyond the basics: procedurally generated dungeons with shareable Adventure
Codes and a Daily Challenge, d20 combat with classes and gear, command-puzzle
rooms and traps disarmed with real commands, a shop economy, an opt-in Spell
Mastery mode where pipes and switches are earned, save slots, trophies, a
guided tutorial, and a faculty Assignment mode that grades a student's command
history against a checklist. Win, and Totality Mode drops your delve inside a
whole small Ubuntu filesystem with `root` itself as the final boss. The `docs/`
folder has a student guide and a faculty guide.

## Run locally

It is a static site - no build step. Serve the **parent** folder (so the shared
`../iz.css` resolves the same way it does in production) and open the app:

```powershell
# from w:\tools
python -m http.server 8849
# then browse to http://localhost:8849/bashquest/index.html
```

## How it is built

Plain `<script>` tags, each an IIFE on `window.bashquest`; no bundler, no ES
modules. The pieces live in [src/](src/): a virtual filesystem (`vfs.js`), the
shell (`lexer.js` → `parser.js` → `expand.js` → `interpreter.js`, plus
`builtins.js` / `coreutils.js`), the `terminal.js` REPL, the `hud.js` sidebar,
and `game.js` glue. The dungeon itself ships as plain files under
[dungeon/](dungeon/) with a [manifest](dungeon/manifest.json), fetched and
seeded into the VFS at load. See [TODO.md](TODO.md) for the backlog.

A headless regression test lives in [test/selftest.js](test/selftest.js)
(loaded by [test/selftest.html](test/selftest.html)); serve from `w:\tools` and
open `/bashquest/test/selftest.html` in headless Edge. It posts its result to
`window.__selftest` (read it over CDP; see CLAUDE.md for the harness details).

## License & credits

MIT (see [LICENSE](LICENSE)). Bashquest is original content from the
J. Warren McClure School of Emerging Communication Technologies (ECT) at Ohio
University. It is inspired by the genre of filesystem dungeon-crawlers that
teach the shell; all rooms, scrolls, creatures, and code here are written from
scratch for ECT.
