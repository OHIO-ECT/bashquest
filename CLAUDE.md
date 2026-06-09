# Hotrack - Project Notes for Claude

A client-side linux cli simulator for university students.
Teaches **opportunity cost** through limited HP / space / gp / water
budgets. Sibling app to `w:\ene` and
`w:\tools\hotrack`; inherits the ECT branding rules from
[w:\tools\CLAUDE.md](w:/tools/CLAUDE.md).

See [TODO.md](TODO.md) for the ranked feature backlog (Remaining / Deferred
/ Done). See [README.md](README.md) for end-user blurb. This file captures
**non-obvious things a future Claude needs to know** before touching the code.

## Deployment constraints (these are load-bearing)

- **HTTP-only.** The single deployment is
  <https://www.its.ohio.edu/tools/bashquest>. `fetch()` is always available - the app fetches
- **Keep the IIFE-on-`window.bashquest` pattern and no build step** - these
  are NOT forced by anything anymore (modules/bundlers are possible over
  HTTP), but they match hostbound/hotrack and keep "the source files ARE
  the deployed app." Don't introduce ES modules or a bundler without a
  reason; it's churn for no user-visible gain. The source files ship as-is.
- **No image data in HTML/JS.** User explicitly asked. All image assets
  live in `images/`. Procedural SVG generated in JS is OK because it scales with cell size and isn't an asset.

## Invariants (do not break)

1. **Drag/drop uses Pointer Events**, not HTML5 dragstart. Ghosts get
   `pointer-events: none`. Hit-test via `document.elementFromPoint`.
   Reason: Firefox HTML5-drag quirks bit us in hostbound.

2. **`ui.cellPx` is a computed value, not a constant.** Every renderer
   reads from `ui.cellPx`. `computeCellPx()` recomputes on resize, zoom,
   and pane-divider drag. If you grep for a hard-coded `36`, you've
   probably reintroduced a bug.

## UX decisions the user has explicitly made

Don't reverse these without asking:

- **Header is "ECT Bashquest" only.** Removed the Scripps College + McClure
  School text. Logo is the project ducky at 36 px (not the Ohio U primary
  logo). Subtitle is "Plundering the CLI" (no hyphen, no
  "opportunity cost" tagline).
- **Dark Mode cycles ENE-style** (`Auto → Dark → Light → Auto`) on a
  single menu row with a state pill. Don't restore the inline submenu.
- **Menu surface is ENE-light-theme** (white/dark-surface with green
  border + sycamore hover), not iz.css's solid dark-green dropdown.
- **Never use `…` (ellipsis) in menu entries.** Not on labels, not on
  buttons inside flyouts, not anywhere in the hamburger nav. Examples:
  `Scenario Builder`, not `Scenario Builder…`; `Load Code`, not
  `Load Code…`. Modal headings + body prose may use ellipsis if there's
  a real continuation; menu rows must not.
- **Title-case every word in a menu entry.** All words capitalized,
  including small ones: `New Build` (not `New build`), `Scenario Library`
  (not `Scenario library`), `Edit Room`, `Add Custom Device`,
  `Getting Started`, `Clear All Local Data`. Applies to the top-level
  hamburger rows, every flyout child, and labels inside Settings / More
  flyouts.
- **Clear All Local Data renders in red** (`.hr-menu-danger`).
- **Wheel = zoom** (no Ctrl modifier) on the overhead room pane.

## Theme architecture

- `html[data-theme="auto|light|dark"]` + `html.hr-hivis`.
- CSS variables defined three times: `:root` (light), `html[data-theme="dark"]`
  (dark), and `@media (prefers-color-scheme: dark) html[data-theme="auto"]`
  (auto-when-OS-dark).

## Verification harness (this session)

PowerShell + headless Edge via Chrome DevTools Protocol. The helper script
lives at `$env:TEMP\bashquest\cdp.ps1` (regenerate if missing - it's
not in the repo, it's a session-only artifact).

```powershell
# serve the repo root (any static server works)
Start-Process python -ArgumentList '-m','http.server','8848' -WorkingDirectory 'W:\tools\bashquest'
& msedge --headless=new --remote-debugging-port=9229 `
  --user-data-dir=$env:TEMP\hotrack-edge-cdp `
  http://localhost:8848/index.html
. $env:TEMP\bashquest\cdp.ps1
$sock = Connect-Cdp 9229 'bashquest'    # filters tabs by URL substring
Invoke-CdpEval $sock "JSON.stringify({...})"
Save-CdpScreenshot $sock "$env:TEMP\bashquest\shot.png"
```

## Working style with this user

- **Auto mode = make the reasonable call and keep going.** Don't ask
  clarifying questions; the user will redirect.
- Bias toward small, focused edits with concrete file-path/line
  references in the response. The user reads diffs.
- After non-trivial UI changes, run the headless-Edge smoke test and
  include a screenshot. They scan images faster than text.
- `TodoWrite` reminders fire often. Use it for genuinely multi-step
  work; skip it for tightly-scoped single-feature edits.
- Bundle unrequested cleanups into a fix. Add them to TODO.md in a separate category of Fixes

- **Showing the TODO backlog** - when the user asks to "show todos" (or
  any equivalent), show **ALL sections** of `TODO.md` (user request
  2026-06-03: "when asking for todo show all todos"), not just Remaining:
  **Remaining**, then **Deferred**, then **Fixes**, then **Done**. Render
  **Remaining** as **one unified table ranked S → L** (not split into
  per-tier tables), columns ID, Feature, PreReq, Tier (PreReq sits between
  Feature and Tier and lists the still-queued task IDs that must ship
  first; `-` when none), best-pick-first across tiers (S rows first, then
  M, then L). Done is long (100+ shipped items) - render it compactly
  (ID + feature + tier, drop the long Notes) so it stays scannable.