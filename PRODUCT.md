# Product

<!-- impeccable:product-schema 1 -->

## Platform

web — a Windows-first desktop app whose entire UI is HTML/CSS/React inside a Tauri 2
webview. There is no mobile web build and no browser deployment target: the same
frontend is served by Vite in development and bundled into the NSIS installer.

## Users

One person, on their own Windows machine, reading long-form prose for extended
sessions: imported e-books, saved articles, and PDFs. The job is "read what I
already own, without an account, a feed, or a subscription asking for attention."
A noticeable second audience is an existing Folio Android user who wants the same
library on a PC and expects the same reading feel, the same annotations, and the
same files — moving between devices by carrying a backup ZIP, not by signing in.

## Product Purpose

Folio is a private, local-first reading library. The user imports EPUB / PDF / HTML /
TXT files (or clips the web), reads them in a calm, distraction-free reader, marks
highlights, notes and bookmarks, organises books into collections and tags, searches
across the library and inside a book, and can export or restore the whole library as
a ZIP. Everything lives in a plain folder of JSON and files on the user's disk;
there is no server, no account, no sync, and no network request.

Success looks like: open a book and resume exactly where you stopped, with the page
looking the way you left it; finish an evening's reading without the interface ever
interrupting the text; restore last month's backup and find the library identical.

## Positioning

Folio keeps the reading surface sacred and the frame almost silent, and it proves
that with engineering rather than adjectives: a fixed, published token system
(`desktop/src/styles/tokens.css`) that the tests pin, five reading themes with exact
hexes, typography ranges that are product behaviour rather than decoration, and a
schema-1 data model that is byte-compatible with the Android app. A neighbouring
reader can copy the calm look; it cannot copy "your library is a folder you own,
portable to another device through a ZIP you control."

## Operating Context

- Windows 11, installed via NSIS; the window is the app frame (no custom title bar).
- Reading happens in long, often keyboard-driven sessions: arrows / PgUp / PgDn /
  Space turn pages, `Esc` closes panels, `m` toggles reader chrome, `/` searches.
  Mouse and trackpad are the primary pointer; edge click zones also turn pages.
- Files arrive by the native dialog, by drag-and-drop onto the window, and by Windows
  file association (open-with on `.epub` / `.html` / `.txt`).
- A library is a real directory tree the user can back up, copy, or carry between
  machines; a single button exports a ZIP and another restores it (merge or replace).
- The optional English→Hindi dictionary pack (FreeDict, GPL-2.0) ships offline and must
  stay credited in About.
- No telemetry, no analytics, no crash reporting, no update-check network call beyond
  the user-initiated app updater.

## Capabilities and Constraints

**Capabilities in the shipped build** — Library (list and grid, sort, filter chips by
tag/collection, multi-select, duplicate resolution, damaged-doc and interrupted-import
recovery), Collections (gallery with cover fans → detail), Notes (highlights, notes,
bookmarks with quote anchoring), Insights, Settings (appearance, reading defaults,
backup, storage, about), onboarding (two steps), in-library search (MiniSearch/BM25
port) and in-book search, reader with paginated/scrolled flow, per-book appearance
overrides, reading pace and time-left, selection toolbar with four highlight colours,
note editor, bookmark, quote-card PNG export, and PDF reading.

**Hard constraints**

- **Schema-1 compatibility is frozen.** Field names and enum strings in
  `desktop/src/model/types.ts` are not renamed; unknown keys survive a read/rewrite;
  `manifest.json` is written last as the commit point.
- **Path ownership**: TypeScript owns library layout under the virtual root
  `/folio-library`; Rust maps that prefix and must not hardcode Folio paths.
- **No network.** The Tauri CSP stays restricted; the app makes no requests. External
  links open in the system browser.
- Reader typography is bounded on purpose: size 14–32 px, line spacing 1.3–2.4,
  margins 12–64 px, paragraph 0–0.8, letter spacing 0–0.1, brightness ≥ 30.
- Windows-first: CI builds and gates on `windows-latest`; a Linux host can only verify
  `tsc`, Vitest, the Vite frontend build, and `cargo test -p foliocore`.

**Terminology** the product uses and the UI must keep: *document* (not "book" in
code), *collection*, *tag*, *highlight*, *note*, *bookmark*, *reading theme*
(Light / Paper / Dark / True black / System), *insights*.

**Explicitly not planned**: TTS, OPDS, DRM EPUB, markdown export, multi-user accounts,
cloud sync (removed 2026-10-31), telemetry.

**Undecided**: whether the inert `ReadingPrefs.pdfZoom` / `maxWidth` schema fields ever
become live behaviour; whether a tray icon returns.

## Brand Commitments

- The name **Folio** and the mark in `folio-logo.png`.
- Voice: quiet, editorial, literal. No exclamation marks, no marketing cadence, no
  hedging copy. Empty states name the action ("Import a file"), never exclaim.
- The established self-description is *quiet editorial*: books are the content, the UI
  is the frame; hairline dividers, generous whitespace, serif display type, restrained
  colour with evergreen (`#355847`) as the only saturated event.
- Reading themes are part of the brand surface, not a theming detail: Light, Paper,
  Dark (never pure black), True black, System, each with pinned hexes.

## Evidence on Hand

- Product and design source of truth: `.docs/01`–`.docs/09` (specs, token tables, key
  maps, data model). Note `.docs/README.md` references `mobile/` and
  `.docs/design-system.md`, which are **not present** in this repository.
- Executable evidence: `desktop/src/styles/tokens.css` (normative token values, pinned
  by `desktop/tests/tokens.test.ts` against `desktop/tests/fixtures/tokens.json`),
  `desktop/src/styles/components.css`, `desktop/src/styles/reader.css`.
- Knowledge base with stable IDs: `docs/development/` (decisions, audits, sessions).
- Fixture data for real library states: `desktop/tests/fixtures/*.json`.
- Absent, and not to be fabricated: marketing copy, testimonials, pricing, user
  research, analytics, screenshots of the Android app.

## Product Principles

1. **Books are the content; the frame is quiet.** Reader chrome auto-hides; library
   chrome never competes with covers and titles.
2. **The library is the user's, on their disk.** A plain folder plus a ZIP is the whole
   durability story; nothing depends on a service being up.
3. **Continuity without a service.** Byte-compatible data and manual backup round-trips
   are the cross-device promise — not sync.
4. **Reading ergonomics are product, not taste.** Type size, measure, contrast and
   theme hexes are fixed, tested values; a redesign may restyle the chrome but does not
   renegotiate the reading surface.
5. **Silence by default.** No sound, no badges begging for attention, no network, no
   telemetry, no motion that performs.
