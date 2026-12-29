# SuuronenDev

Personal site for [suuronen.dev](https://suuronen.dev), rebuilt as a React + TypeScript app with Vite

## Local development

```bash
npm install
npm run dev
```

## Production build

```bash
npm run build
npm run preview
```

## Terminal

The terminal keeps the desktop's original appearance and runs a local, Ubuntu-inspired shell. Run `help` for commands or `man intro` for the full guide.

- Stateful paths and virtual files: `cd`, `ls -lah`, `find`, `tree`, `mkdir`, `touch`, `cp`, `mv`, `rm`, `nano`.
- Text pipelines: `cat`, `printf`, `grep`, `head`, `tail`, `wc`, `sort`, `uniq`, `cut`, `tr`, `base64` and more. Quoting, variables, aliases, globs, redirects, `&&`, `||`, and history expansion work together.
- Keyboard controls: Tab completion, Up/Down history, Ctrl+R search, Ctrl+C interrupt, Ctrl+L clear, and readline editing shortcuts. Multiline pastes are prepared for review and run only after Enter.
- Desktop integration: `apps`, `open calculator`, `open browser`, `open antgame`, `notes`, and read-only files under `~/Notes`. Open a note to edit it in the desktop Notes app.
- Discoveries: `fortune | cowsay`, `coffee`, `sl`, `apt moo`, `adventure`, and clues in hidden files.

Home files and up to 500 history entries persist in this browser under `suuronen.desktop.terminal.v1`. `/tmp`, aliases, and environment variables are session-local. `history -c` clears history; commands starting with a space are not recorded. Settings' existing data reset also clears terminal storage.

This is a browser sandbox, not a remote shell or native Ubuntu installation. It never executes host commands. System files are read-only; writes have file-count and byte limits. `man intro` documents supported syntax and limits, including the absence of native binaries, package installation, job control, and shell scripts.

## Boot and text mode

Every URL plays the CRT boot animation (any key or click skips it), then shows text mode: a single-page portfolio (about, projects, contact) with a Windows 98-style title and menu bar (Contact, and Settings with a CRT effect toggle, "Tilt with phone" on touch screens, and Reset, which clears everything saved in the browser) and the terminal embedded at the bottom of the page. The page is shown inside a 3D CRT monitor with working brightness and contrast wheels and a power switch (`src/components/CrtMonitor.tsx`, `src/components/crtScene.ts`); without WebGL it fills the window instead. The monitor is modelled and lit in Blender: `scripts/build-crt-monitor.sh` rebuilds `public/crt/`. The desktop (`src/App.tsx`) is currently not mounted; `src/SessionRoot.tsx` is where it would be routed again.

GitHub Pages has no SPA fallback, so the build still copies `index.html` into `desktop/`, `text/` and `projects/` (and `404.html`) via a small plugin in `vite.config.ts`, which keeps `/projects` and old links working. `reboot` in the terminal replays the boot. `/projects` is a card view of every project, with school projects at the bottom. Project data lives in `src/data/projects.ts`.

## Desktop shortcuts

- **Command palette:** Ctrl/⌘+K, Space when nothing has focus, or Search in the top bar. Finds apps, folders, notes, actions, themes, desktop effects, languages and terminal commands (which run in the terminal), and hands anything else to the Source Code app's file search. In the terminal, Ctrl+K keeps its readline meaning when there is text after the cursor.
- **Snapping:** drag a window to the left or right edge for half the screen, into a corner for a quarter, or to the top to maximize. Dragging a tiled window away restores its earlier size, and tiles follow the browser size.
- **Window switcher:** hold Alt and press \` (Alt+Tab where the browser receives it; most operating systems keep it), Shift to go back, release Alt to switch, Esc to cancel. The highlighted window comes forward and the others dim while you cycle.

## Source Code app

The Source Code app (`src/apps/code/`) is a viewer for this site's own source, bundled at build time with `import.meta.glob`, so it always shows exactly what is deployed. It loads lazily: CodeMirror and the source text download only when the app is opened.

- **Browse:** file tree, tabs, Ctrl+P fuzzy file search, and clickable import paths (relative and `@/`).
- **Inspect:** click Inspect, then anything on the desktop, to open the JSX line that renders it. It matches the element's CSS classes against `className` usages in the `.tsx` files and walks up to parent elements until one matches, so new components need no tagging.
- **Live edit:** `src/data/themes.ts` and `src/data/browserSections.ts` are editable. Edits are parsed as plain data (no code is evaluated), validated, and applied to the running desktop. Invalid edits show the error line and the desktop keeps the last valid version. Edits last until reload.
- **Architecture map:** a force-directed graph of every import, including lazy `import()`. Hover a file for its imports and importers; click to open it.
- **Elsewhere in the OS:** `code [FILE]` in the terminal, View source when right-clicking a window title bar, View page source on the desktop, and System > View source.

## Verification

Requires Node.js 22.15+ (or Node.js 24).

```bash
npm test
npm run build
```

Tests cover the shell, persistence, the Source Code app's import resolution, inspect matching, live-data parser and architecture graph, completion, keyboard editing, desktop callbacks, and React interactions in a DOM environment, including editor/pager controls at desktop and mobile dimensions. They run before deployment. They do not replace a real-browser layout check.
