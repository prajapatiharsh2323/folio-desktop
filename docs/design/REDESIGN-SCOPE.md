# Redesign scope — presentation only

**Status:** binding for the Folio Desktop redesign of the whole app UI.
**Read with:** [`PRODUCT.md`](../../PRODUCT.md) (product truth) and
[`DESIGN.md`](../../DESIGN.md) (the incumbent visual system).

This document defines what a redesign change may touch. If a task cannot be finished
inside these limits, stop and ask — do not widen the scope quietly.

## Scope

Whole app UI: shell and sidebar, Library (list, grid, chips, rows, empty/recovery
states), Collections, Notes, Insights, Settings, onboarding, panels, dialogs, menus,
command palette, banners, toasts, and the reader *chrome* (top bar, bottom dock,
selection toolbar, appearance panel).

**Out of scope — the reading surface itself.** Reader type size (14–32 px), line spacing
(1.3–2.4), margins (12–64 px), paragraph/letter spacing, the five reading-theme hexes,
and Readium navigator behaviour are product behaviour pinned by tests
(`desktop/tests/tokens.test.ts`, `desktop/tests/fixtures/tokens.json`). Restyling how the
chrome frames the page is in scope; changing what the page is, is not.

## Allowed

- CSS: any rule in `desktop/src/styles/*.css` that changes only presentation (colour,
  spacing, type, borders, shadows, radii, motion, layout geometry, responsive
  breakpoints).
- Presentation-only JSX: wrapping elements for layout, `className` changes, decorative
  `aria-hidden` elements, static SVG icons, reordering purely visual children,
  `style` objects that set CSS custom properties.
- Token changes in `desktop/src/styles/tokens.css` — **only** together with
  `desktop/tests/fixtures/tokens.json`, in the same change, and never on a `--reader-*`
  value or a schema-pinned range.
- Copy in labels and empty states, when it is interface text and not product doctrine.

## Not allowed

- State, hooks, stores, contexts, reducers, selectors, effects, timers.
- Event handlers, keyboard maps, focus management logic, drag-and-drop behaviour.
- Data model, `desktop/src/model/*`, schema-1 shapes, `LibraryManager` mutators, path
  layout, import/backup pipelines, Rust/Tauri code, CI.
- Feature removal or addition, route changes, new dependencies, network calls.
- Renaming component APIs, props, or files (a restyle keeps the same component tree
  shape unless a wrapper is unavoidable).
- Changing test expectations other than `tests/fixtures/tokens.json` alongside
  `tokens.css`.

## Method

1. **Baseline first.** Capture the current UI with Playwright MCP at 1440×900 light and
   dark before editing, so "before/after" is honest.
2. **Work surface by surface**, not file by file: shell → Library → Collections → Notes
   → Insights → Settings → onboarding → reader chrome → dialogs/panels. One surface at a
   time, verified before moving on.
3. **Verify by looking**, not by reasoning: screenshot at 1440×900 and 900×700 in both
   themes, and at 520 px wide for the narrow toolbar. Check hover, focus ring, and one
   empty state per surface.
4. **Run the gates** after each surface: `pnpm exec tsc -b`, `pnpm exec vitest run`,
   `pnpm exec vite build`, `pnpm exec prettier --check .` from `desktop/`.
5. **Detector pass** at the end of a batch:
   `.opencode/skills/impeccable/scripts/impeccable detect --json --changed`.

## Verification harness

Dev server (browser build — not the Tauri shell):

```sh
cd desktop && npx -y pnpm@11 exec vite --port 5183 --strictPort
```

Playwright MCP is configured globally (`~/.config/opencode/opencode.json`) with the
Playwright-bundled Chromium, headed by default so the window also shows on the
dashboard's Computer tab. Typical loop:

- `browser_navigate` → `http://localhost:5183/`
- `browser_resize` 1440×900, then 900×700, then 520×900
- `browser_take_screenshot` (`scale: "css"`) — screenshots land in
  `.playwright-mcp/`, which ignores itself in git
- `browser_console_messages` level `error` — the only acceptable error is the missing
  `favicon.ico`

**Switch themes through the app, not through `browser_emulate_media`.** Folio keeps its
own theme setting, and emulating `prefers-color-scheme` alone paints a Chromium
auto-darked variant that does not match the tokens (a light sage pill on a dark canvas —
a screenshot that lies). Use either the real path (Settings → Appearance → Light/Dark)
or, for speed, drive storage and reload:

```js
// dark (use "light" for light, "system" to follow the OS)
localStorage.setItem("folio.theme-setting", "dark");
location.reload();
// then assert: document.documentElement.dataset.theme === "dark"
```

`desktop/src/styles/tokens.css` declares `color-scheme` on `:root` and on
`[data-theme="dark"]` precisely so the webview never auto-darkens the palette on top of
Folio's own tokens; keep it that way when touching tokens.

Browser-run caveats, so nobody mistakes them for regressions: the Vite build has no
Tauri backend, so the library is empty and import/backup/dictionary actions cannot
complete; onboarding appears on first load (localStorage); the reader cannot open a book
without a document. Verify reader chrome by driving the app to any state you can reach,
and say plainly when a surface could not be reached in the browser.

## Definition of done for a redesign batch

- Every in-scope surface matches `DESIGN.md`, or `DESIGN.md` was updated deliberately
  in the same change (tokens in frontmatter and `.impeccable/design.json` in step).
- No diff outside `src/styles/**`, presentation-only JSX, and the token fixture pair.
- `tsc`, Vitest, Vite build and Prettier all pass; screenshots for both themes exist.
- Nothing in the reader canvas, the data model, or a store appears in the diff.
