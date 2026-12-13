---
name: Folio Desktop
description: A quiet editorial reading library — ink on paper, hairlines, one evergreen accent.
colors:
  canvas: "#F7F6F1"
  surface: "#FFFEFB"
  surface-subtle: "#F1F0E9"
  surface-raised: "#FFFFFF"
  ink: "#22251F"
  ink-secondary: "#676A61"
  ink-muted: "#87897F"
  hairline: "#E1E0D6"
  hairline-strong: "#8A897C"
  evergreen: "#355847"
  evergreen-pressed: "#294638"
  accent-container: "#E2EAE1"
  on-evergreen: "#FFFDF7"
  success: "#356B4D"
  warning: "#94692E"
  danger: "#A44C43"
  danger-container: "#F6E4E1"
  on-danger-container: "#5C241E"
  scrim: "rgba(20,23,19,0.6)"
  canvas-dark: "#141713"
  surface-dark: "#1C211C"
  surface-subtle-dark: "#242B24"
  surface-raised-dark: "#293029"
  ink-dark: "#ECEFE7"
  ink-secondary-dark: "#B2B7AB"
  ink-muted-dark: "#8D968A"
  hairline-dark: "#343D35"
  evergreen-dark: "#A7C4A6"
  evergreen-pressed-dark: "#BED4BB"
  accent-container-dark: "#2B3C2F"
  on-evergreen-dark: "#14201A"
  swatch-yellow: "#FFF3B0"
  swatch-green: "#CDE8C2"
  swatch-blue: "#BFDFF7"
  swatch-pink: "#F8CFE0"
  reader-light-bg: "#FAFAF7"
  reader-light-ink: "#1C1B19"
  reader-paper-bg: "#F4ECD8"
  reader-paper-ink: "#3B3226"
  reader-dark-bg: "#121214"
  reader-dark-ink: "#E6E3DC"
  reader-true-black-bg: "#000000"
  reader-true-black-ink: "#C8C4BC"
typography:
  display:
    fontFamily: "Georgia, 'Iowan Old Style', serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: "34px"
  title-large:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'SF Pro Text', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: "28px"
  title:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'SF Pro Text', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: "24px"
  body:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'SF Pro Text', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: "22px"
  body-strong:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'SF Pro Text', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 500
    lineHeight: "22px"
  label:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'SF Pro Text', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: "18px"
  micro:
    fontFamily: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'SF Pro Text', Roboto, 'Helvetica Neue', Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: "16px"
rounded:
  cover: "4px"
  control: "8px"
  field: "12px"
  card: "14px"
  panel: "16px"
  dialog: "24px"
  pill: "9999px"
spacing:
  x1: "4px"
  x2: "8px"
  x3: "12px"
  x4: "16px"
  x5: "20px"
  x6: "24px"
  x7: "32px"
  x8: "40px"
  x9: "48px"
  touch-target: "48px"
  screen-inset: "32px"
  sidebar-width: "232px"
  panel-width: "360px"
  panel-width-wide: "400px"
components:
  button-primary:
    backgroundColor: "{colors.evergreen}"
    textColor: "{colors.on-evergreen}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 20px"
    height: "50px"
  button-primary-active:
    backgroundColor: "{colors.evergreen-pressed}"
    textColor: "{colors.on-evergreen}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 20px"
    height: "50px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.control}"
    padding: "0 20px"
    height: "50px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "32px"
  chip-active:
    backgroundColor: "{colors.accent-container}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "32px"
  sidebar-item:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "48px"
  sidebar-item-active:
    backgroundColor: "{colors.accent-container}"
    textColor: "{colors.ink}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "48px"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "24px"
    width: "360px"
  dialog:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.dialog}"
    padding: "24px"
    width: "min(560px, calc(100vw - 64px))"
  cover-thumb:
    backgroundColor: "{colors.surface-subtle}"
    rounded: "{rounded.cover}"
    width: "56px"
    height: "78px"
  search-field:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    padding: "0 16px"
    height: "50px"
---

# Design System: Folio Desktop

## Overview

**Creative North Star: "The Quiet Reading Room"**

Folio is a room built around a page. Covers, headings and controls are furniture placed
with care, and then asked to be quiet: the canvas is warm paper (`#F7F6F1`), the ink is
deep olive-black (`#22251F`), and structure comes from 1 px hairlines rather than boxes
inside boxes. Nothing in the frame is allowed to be louder than the text the reader
opened the app to read.

The craft is editorial rather than app-like. Titles sit in a real serif (Georgia, 28/34,
600); everything else is a restrained Segoe UI scale that is small on purpose — 15 px
body, 13 px labels, 12 px micro metadata. Colour appears only as an event: evergreen
`#355847` for the primary action and focus ring, `#E2EAE1` for "you are here", and four
highlight swatches borrowed from a paperback's margin. Dark mode is a green-grey
charcoal (`#141713`), never black — only the *reader's* true-black theme may go to
`#000000`.

Two colour systems live side by side and are never swapped: **app chrome** (this
document's tokens) and **reader canvas** (the five reading themes). A panel opened over
a book is chrome and takes the app theme; the page inside it takes the reading theme.
The redesign brief keeps this incumbent identity — refinement preserves, and the room
stays a reading room.

**Key Characteristics:**
- Warm paper canvas, near-white surface, 1 px hairline structure.
- Evergreen as the single saturated accent; sage `#E2EAE1` for selection.
- Serif display voice over a compact neutral sans scale.
- Flat by construction, with shadows reserved for things that genuinely float.
- Motion that reports state in 140 ms and never performs (no bounce, no spring).
- Deliberate contrast: true black belongs to reading, never to the app frame.

## Colors

One evergreen accent on a warm neutral ramp, with four pastel highlight swatches as the
only other chroma.

### Primary
- **Evergreen** (#355847, pressed #294638): primary buttons, focus ring (`--folio-focus`),
  active nav text emphasis, links; on-accent text is **Warm white** (#FFFDF7). In dark
  mode it inverts to a sage (#A7C4A6) with ink-on-sage text (#14201A) — the accent gets
  lighter, the token name stays.
- **Sage wash** (#E2EAE1 / dark #2B3C2F): selection and containment only — active sidebar
  pill, selected chips, "current" states. It is a state token, not a decoration.

### Neutral
- **Paper canvas** (#F7F6F1 / dark #141713): the app background. Everything else is a
  step up from it, never a step sideways.
- **Page surface** (#FFFEFB / #1C211C): sidebar, panels, cards.
- **Quiet surface** (#F1F0E9 / #242B24): inputs, search fields, hover on rows.
- **Raised surface** (#FFFFFF / #293029): dialogs only — the one place we go brighter
  than the page.
- **Deep ink** (#22251F / #ECEFE7): body and titles. **Soft ink** (#676A61 / #B2B7AB):
  secondary copy, list authors, helper text. **Faint ink** (#87897F / #8D968A):
  non-essential metadata only — never a functional label (contrast is 3.4:1).
- **Hairline** (#E1E0D6 / #343D35): every divider, every outline. **Strong hairline**
  (#8A897C / #748074): control borders that must read as interactive.
- **Signed warning / danger / success** (#94692E, #A44C43, #356B4D): recovery banners and
  destructive actions; danger containers are a wash (#F6E4E1) with (#5C241E) text.

### Highlight swatches
- **Marginalia yellow / green / blue / pink** (#FFF3B0, #CDE8C2, #BFDFF7, #F8CFE0): the
  four annotation colours, used identically in the reader canvas and as the 3 px rail on
  Notes rows. They are the only place pastel saturation is welcome.

### Reader canvas (separate system — never use these for chrome)
- **Light** page #FAFAF7 on ink #1C1B19 · **Paper** #F4ECD8 on #3B3226 · **Dark**
  #121214 on #E6E3DC · **True black** #000000 on #C8C4BC · **System** resolves to
  Light/Dark at runtime. Chrome over a page is a translucent wash of that theme
  (`rgba(255,254,251,.92)`, `rgba(244,236,216,.94)`, `rgba(18,18,20,.92)`,
  `rgba(0,0,0,.92)`) with a 14 px backdrop blur.

### Named Rules
**The One Event Rule.** Exactly one saturated colour may appear on a screen: the
evergreen action. If two saturated things compete, one of them is a mistake.

**The Two Palettes Rule.** App chrome uses chrome tokens; the reading column uses reading
theme tokens. A panel is always chrome. Never tint the frame with a reading theme, and
never tint the page with the evergreen.

## Typography

**Display / Body / Label Fonts:** Georgia ("Iowan Old Style", serif) for display;
Segoe UI (then SF/Roboto fallbacks) for everything operational. Devanagari and Arabic
get `:lang()` stacks (Noto Sans/Serif Devanagari, Noto Naskh Arabic) so the editorial
voice survives translation.

The serif is a signal, not a texture: it appears only where the app speaks in its own
voice — empty-state titles, book and collection display names, the onboarding question.
Operational text is a compact sans scale where weight (400 / 500 / 600) carries more
meaning than size; sizes cluster tightly between 12 and 18 px, and only the display role
breaks past 22 px.

### Hierarchy
- **Display** (600, 28/34, serif): empty-state titles, onboarding questions, the "Folio"
  wordmark. One per screen.
- **Title large** (600, 22/28, sans): section titles inside panels.
- **Title** (600, 18/24, sans): screen titles in the toolbar (`Library`, `Notes`).
- **Body** (400, 15/22): prose, descriptions, empty-state explanation.
- **Body strong** (500, 15/22): row primary text, buttons, nav items — the workhorse.
- **Label** (500, 13/18): chips, row metadata, author lines, helper copy.
- **Micro** (500, 12/16): overline metadata ("UPDATED YESTERDAY"), counts, captions.
- Reader prose is *not* this scale: it is the user's `ReadingPrefs` (14–32 px, line
  1.3–2.4, measure 12–64 px margins) and must never be styled by chrome tokens.

### Named Rules
**The Serif Quotation Rule.** Serif type quotes the product ("Nothing here yet"); sans
type operates the product ("Import a file"). Never set a button or control in the serif.

## Layout

A fixed window frame: a 232 px sidebar (`surface`, hairline right edge, 24/12 padding,
4 px gaps) beside a content column that starts at a 32 px inset. Below 900 px the
sidebar collapses to a 56 px icon rail — icons centered, labels visually hidden, no
hover tooltips replacing them. Panels enter from the right at 360 px (400 px for Book
details) and are fully height-anchored; dialogs are centered, `min(560px, 100vw-64px)`,
max-height `calc(100vh - 128px)`.

Spacing is a 4 px ladder (x1 4 · x2 8 · x3 12 · x4 16 · x5 20 · x6 24 · x7 32 · x8 40 ·
x9 48). Screens use x7/x6 for outer rhythm, x4/x2 inside rows. Rows are 56 px minimum,
interactive targets never under 48 px, chips 32 px tall, controls and search fields
50 px. Density is generous but never airy: a library row is cover (56×78) + title +
author + kind + percent, and breathing room comes from the hairline, not from padding.

Grid: the library offers list (default) and grid view; collections render a card grid
with 3-cover fan previews. Content columns stay fluid — there is no max-width container
in the shell, because the window *is* the container.

## Elevation & Depth

The incumbent build is flat: structure is tonal (canvas → surface → quiet surface →
raised) and outlined with hairlines. Depth appears only when something genuinely floats
over the frame — menus, the command palette, dialogs, the selection toolbar, the reader's
bottom dock, toasts.

**Shadow Vocabulary**
- `0 4px 14px rgba(0,0,0,0.08)` — menus and popovers, light chrome.
- `0 8px 24px rgba(0,0,0,0.18)` — panels, palette, floating toolbars.
- `0 16px 48px rgba(20,23,19,0.18)` — dialogs, the highest layer.
- `0 8px 24px rgba(20,23,19,0.25)` — reader chrome and dock over a dark page.

**Direction (chosen for the redesign):** cards and book rows may gain a soft ambient
shadow (`0 4px 14px rgba(0,0,0,0.06)`) to lift content off the canvas — a gentle step
away from pure flatness, applied at rest only where a card is a real container, never
on list rows separated by hairlines. Shadows never appear on both a card and its parent,
and no shadow may be stronger than the dialog layer.

**The Overlay-Only Rule.** If an element can be reached by scrolling rather than
floating, it gets a hairline, not a shadow.

## Shapes

Radii are assigned by role, not by size: covers `4px` (a book is a rectangle), controls
`8px`, fields `12px`, cards `14px`, panels `16px`, dialogs `24px`, and pills `9999px`
for anything that reads as a chip or nav item. Borders are always 1 px; there are no 2 px
frames anywhere except the focus ring (`2px solid accent`, offset 2 px) and the reader's
3 px progress track/hairline.

Clipping: covers clip at 4 px with the seeded placeholder tint behind them; fan previews
in collection cards overlap three covers with a slight rotation and let the stack clip.
The reader page is never clipped or rounded — it is the full canvas.

**The Rectangle Rule.** Books and pages stay rectangular and square-cornered in
character: no inner rounded "card in card" nesting, no rounded images, no decorative
blobs. Roundness is for controls and containers, flatness is for content.

## Components

**Buttons** — a 50 px control with 20 px side padding, 8 px radius, body-strong label.
Primary is evergreen on warm white; secondary is hairline-outlined on transparent; ghost
is text-only in soft ink; danger is outlined in danger ink and fills only on confirm.
Hover shifts background and colour in 140 ms; active deepens the green to #294638;
disabled drops to 45 % opacity without changing geometry; focus is the global 2 px
evergreen ring with 2 px offset. No uppercase labels, no icons-only buttons without an
`aria-label`.

**Chips** — 32 px pill, 1 px hairline, transparent ground, 13 px label in soft ink.
A selected chip takes the sage wash and deep ink; the pressed state scales to 0.97 in
140 ms. The chip row is a radio group: `All`, then one chip per tag, then collections.
Chips never wrap into multiple lines inside the toolbar — the row scrolls.

**Book rows** — full-width, hairline bottom border, 56 px minimum, cover 56×78 at 4 px
radius, title in body-strong, author and kind in label/soft ink, trailing percent (or
"New") with a 3 px progress line beneath the metadata. Hover raises the quiet surface
and reveals a "…" menu button; grid mode replaces the row with a cover card of the same
anatomy. Selected rows show a checkbox and the sage wash — never a coloured border.

**Sidebar navigation** — 232 px rail of pill items: 48 px tall, 16 px padding, icon +
body-strong label, soft ink at rest, ink on hover with the quiet surface behind, and the
sage wash + ink for the active item. The rail itself is `surface` with a hairline edge;
it disappears entirely inside the reader.

**Panels** — right-anchored, `surface`, 16 px radius on the left corners only, 24 px
padding, hairline left border, entering with `220ms cubic-bezier(.2,.7,.2,1)`. Header
(title-large + close), scrollable body, and a pinned footer of actions. Focus is trapped;
`Esc` closes; the backdrop is the scrim `rgba(20,23,19,.6)`.

**Dialogs** — the only `surface-raised` surface, 24 px radius, 24 px padding, centered,
`0 16px 48px` shadow. Destructive confirmations state the consequence in body copy and
name the action in the button ("Remove", not "OK"). Backdrop click and `Esc` cancel.

**Inputs, search and command palette** — 50 px fields on the quiet surface, 12 px radius,
hairline that strengthens to the strong hairline on hover and to evergreen on focus.
Placeholders are soft ink, never faint ink. The command palette is a floating panel with
a hairline-separated option list, 8 px radius per option, and the active option in sage.

**Reader chrome** — a translucent wash of the active reading theme with a 14 px blur,
ink from the theme, contents/search/bookmark/appearance controls at 48 px targets, and a
docked bottom card (`chapter · percent · time left` either side of prev/next, 3 px
scrubber beneath). It hides after 3 s idle and leaves only a 3 px progress hairline at the
bottom edge; while hidden it is `inert`.

**Signature component: the cover fan** — collections are represented by three covers
overlapped with a slight rotation over a seeded tint; a collection with no members shows
a dashed "New collection" tint card instead. This is the one place the app allows an
illustrative composition rather than a rectangle.

## Do's and Don'ts

### Do:
- **Do** keep the evergreen accent to one event per screen, and use the sage wash
  `#E2EAE1` for "selected/current" instead of inventing a new colour.
- **Do** build structure with 1 px hairlines (`--folio-border`) and tonal steps
  (canvas → surface → quiet) before reaching for a shadow.
- **Do** set display names and empty-state titles in Georgia at 28/34 600, and everything
  operational in Segoe UI at 15 px or below.
- **Do** keep interactive targets at 48 px and hit the 2 px evergreen focus ring on
  every focusable element, including inside panels and the reader chrome.
- **Do** animate state in 140 ms (hover), 220 ms (panels, `cubic-bezier(.2,.7,.2,1)`)
  and let the navigator own page turns at 300 ms.
- **Do** keep the reader canvas on reading-theme tokens with the chrome on chrome tokens,
  and honour a per-document appearance override over the app default.

### Don't:
- **Don't** use pure black or near-black for the app frame — dark chrome is `#141713`;
  `#000000` exists only in the reader's True black theme.
- **Don't** spend `--folio-text-muted` (#87897F, 3.4:1) on anything a user must read or
  click; it is for non-essential metadata only.
- **Don't** introduce a second saturated colour, gradients, glassmorphism, or emoji as
  UI; the palette is evergreen + warm neutrals + four pastel swatches.
- **Don't** round content: covers are 4 px, the reader page is square, and a card never
  nests inside a rounded card.
- **Don't** add bounce, spring, parallax, or idle animation; add no sound at all.
- **Don't** restyle, resize or re-colour the reading surface itself (14–32 px type,
  1.3–2.4 line spacing, 12–64 px margins, five theme hexes) — that is product behaviour
  pinned by tests, not decoration.
