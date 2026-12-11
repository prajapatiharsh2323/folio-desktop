// Highlight decoration mapping (04 §6): annotations → engine DecorationSpec.
// Highlights carry the text quote as their anchor so the range survives
// repagination and a new edition's CSS. Annotations written by mobile have the
// quote in separate fields rather than in `location`, so merge them here.
import type { Annotation } from "../../model/types";
import type { PdfPresentation } from "../../model/formatPrefs";
import type { DecorationSpec } from "../../reader/ReaderEngine";
import type { PdfHighlightAnchor } from "../../pdf/highlight/anchor";
import { MAX_DECORATION_ANCHOR_CHARS, withAnchor } from "../../reader/locatorCodec";
import { highlightCss, pdfHighlightCss } from "../../reader/highlightPalette";
import type { ResolvedTheme } from "../../reader/readerThemes";

export interface DecorationsOptions {
  /** PDF renders notes on the page alongside highlights; EPUB leaves this off. */
  includeNotes?: boolean;
  /** PDF chooses highlight colours from page presentation rather than reader theme. */
  pdfPresentation?: PdfPresentation;
  /** Desktop-only PDF highlight anchors keyed by annotation ID. */
  anchors?: Record<string, PdfHighlightAnchor>;
}

export function decorationsFor(
  annotations: Annotation[],
  theme: ResolvedTheme | ResolvedTheme["theme"],
  options?: DecorationsOptions,
): DecorationSpec[] {
  const includeNotes = options?.includeNotes ?? false;
  const pdfPresentation = options?.pdfPresentation;
  const anchors = options?.anchors;
  return annotations
    .filter((a) => a.location && (a.kind === "highlight" || (includeNotes && a.kind === "note")))
    .map((a) => ({
      id: a.id,
      locator: withAnchor(
        a.location as string,
        a.quote.trim() ? { quote: a.quote, prefix: a.prefix, suffix: a.suffix } : null,
        MAX_DECORATION_ANCHOR_CHARS,
      ),
      style: "highlight",
      color: pdfPresentation
        ? pdfHighlightCss(a.color, pdfPresentation)
        : highlightCss(a.color, theme),
      ...(anchors?.[a.id] ? { anchor: anchors[a.id] } : {}),
      ...(includeNotes && (a.kind === "note" || Boolean(a.note))
        ? { kind: a.kind === "note" ? ("note" as const) : ("highlight" as const), note: a.note }
        : {}),
    }));
}
