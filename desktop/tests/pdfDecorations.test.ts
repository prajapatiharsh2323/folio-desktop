import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PdfEngine } from "../src/reader/pdfEngine";
import { MAX_DECORATION_ANCHOR_CHARS, withAnchor } from "../src/reader/locatorCodec";
import type { ReadingPrefs } from "../src/model/types";

const BASE_PREFS: ReadingPrefs = {
  theme: "light",
  fontFamily: "serif",
  fontSize: 16,
  lineHeight: 1.5,
  maxWidth: 680,
  margin: 24,
  paragraphSpacing: 8,
  letterSpacing: 0,
  justify: false,
  hyphenate: false,
  flow: "paginated",
  spread: "none",
  pdfZoom: "fit-width",
  brightness: 1,
};

function makeEngineWithPageBox(
  spansAndBrs: Array<{ tag: "span"; text: string } | { tag: "br" }>,
  decorRect: { left: number; top: number; width: number; height: number },
  clientRectsForRange: (range: Range) => DOMRect[],
) {
  const wrapper = document.createElement("div");
  wrapper.className = "folio-pdf-pagebox";
  wrapper.dataset.page = "1";
  wrapper.getBoundingClientRect = () =>
    ({
      ...decorRect,
      right: decorRect.left + decorRect.width,
      bottom: decorRect.top + decorRect.height,
      x: decorRect.left,
      y: decorRect.top,
      toJSON: () => ({}),
    }) as DOMRect;

  const text = document.createElement("div");
  text.className = "folio-pdf-texthost";
  const slot = document.createElement("div");
  slot.className = "folio-pdf-textlayer";
  for (const item of spansAndBrs) {
    if (item.tag === "br") {
      slot.appendChild(document.createElement("br"));
    } else {
      const span = document.createElement("span");
      span.textContent = item.text;
      slot.appendChild(span);
    }
  }
  text.appendChild(slot);

  const decorations = document.createElement("div");
  decorations.className = "folio-pdf-decorations";
  decorations.getBoundingClientRect = wrapper.getBoundingClientRect;

  wrapper.append(text, decorations);

  const origCreateRange = document.createRange.bind(document);
  const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
    const range = origCreateRange();
    range.getClientRects = () => clientRectsForRange(range) as unknown as DOMRectList;
    return range;
  });

  const engine = new PdfEngine(new Uint8Array(), BASE_PREFS);
  const internals = engine as unknown as {
    container: HTMLElement | null;
    view: { pageBox: (page: number) => unknown } | null;
    handleClick: (e: MouseEvent) => void;
  };
  internals.container = wrapper;
  internals.view = {
    pageBox: (page: number) =>
      page === 1
        ? {
            wrapper,
            canvas: document.createElement("canvas"),
            text,
            decorations,
            textAttached: true,
          }
        : null,
  };

  return {
    engine,
    wrapper,
    decorations,
    internals,
    cleanup: () => spy.mockRestore(),
  };
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe("PdfEngine decorations (P0-4)", () => {
  it("paints multi-line highlights separated by <br> elements (HL-1)", async () => {
    const { engine, decorations, cleanup } = makeEngineWithPageBox(
      [
        { tag: "span", text: "first line" },
        { tag: "br" },
        { tag: "span", text: "second line" },
      ],
      { left: 0, top: 0, width: 400, height: 800 },
      () => [rect(20, 40, 100, 16), rect(20, 60, 120, 16)],
    );
    try {
      await engine.applyDecorations([
        {
          id: "h1",
          locator: withAnchor("page-1", { quote: "first line second line" }),
          color: "rgba(255, 240, 100, 0.5)",
          style: "highlight",
        },
      ]);
      expect(decorations.querySelectorAll(".folio-pdf-highlight")).toHaveLength(2);
    } finally {
      cleanup();
    }
  });

  it("paints highlights longer than 200 characters up to MAX_DECORATION_ANCHOR_CHARS (HL-3)", async () => {
    const partA = "word ".repeat(50); // 250 chars
    const partB = "tail ".repeat(130).trim(); // ~649 chars -> total ~900 chars
    const fullQuote = `${partA}${partB}`;
    let matchedText = "";
    const { engine, decorations, cleanup } = makeEngineWithPageBox(
      [
        { tag: "span", text: partA },
        { tag: "span", text: partB },
      ],
      { left: 0, top: 0, width: 400, height: 800 },
      (range) => {
        matchedText = range.toString();
        return [rect(20, 40, 300, 16)];
      },
    );
    try {
      await engine.applyDecorations([
        {
          id: "h-long",
          locator: withAnchor("page-1", { quote: fullQuote }, MAX_DECORATION_ANCHOR_CHARS),
          color: "rgba(255, 240, 100, 0.5)",
          style: "highlight",
        },
      ]);
      expect(decorations.querySelectorAll(".folio-pdf-highlight")).toHaveLength(1);
      expect(matchedText.length).toBe(fullQuote.length);
    } finally {
      cleanup();
    }
  });

  it("merges overlapping/adjacent rectangles on the same line (HL-5)", async () => {
    const { engine, decorations, cleanup } = makeEngineWithPageBox(
      [{ tag: "span", text: "alpha beta gamma" }],
      { left: 0, top: 0, width: 400, height: 800 },
      () => [
        // Line 1: 3 overlapping/adjacent pieces
        rect(20, 40, 50, 16),
        rect(65, 40.5, 40, 15.5),
        rect(108, 40, 60, 16),
        // Line 2: 2 pieces
        rect(20, 64, 45, 16),
        rect(62, 64, 55, 16),
      ],
    );
    try {
      await engine.applyDecorations([
        {
          id: "h-merge",
          locator: withAnchor("page-1", { quote: "alpha beta gamma" }),
          color: "rgba(255, 240, 100, 0.5)",
          style: "highlight",
        },
      ]);
      const boxes = decorations.querySelectorAll(".folio-pdf-highlight");
      expect(boxes).toHaveLength(2);
    } finally {
      cleanup();
    }
  });

  it("stores percentage coordinates and hit-tests in fraction space at 125% UI zoom (HL-4)", async () => {
    const { engine, wrapper, decorations, internals, cleanup } = makeEngineWithPageBox(
      [{ tag: "span", text: "zoomed text" }],
      // Simulated 125% UI zoom bounding rect
      { left: 100, top: 200, width: 500, height: 1000 },
      () => [rect(200, 300, 125, 25)],
    );
    try {
      await engine.applyDecorations([
        {
          id: "h-zoom",
          locator: withAnchor("page-1", { quote: "zoomed text" }),
          color: "rgba(255, 240, 100, 0.5)",
          style: "highlight",
        },
      ]);
      const box = decorations.querySelector(".folio-pdf-highlight") as HTMLElement;
      expect(box.style.left).toBe("20%");
      expect(box.style.top).toBe("10%");
      expect(box.style.width).toBe("25%");
      expect(box.style.height).toBe("2.5%");

      const hits: string[] = [];
      engine.onDecorationClick((id) => hits.push(id));
      const click = new MouseEvent("click", { clientX: 250, clientY: 310, bubbles: true });
      Object.defineProperty(click, "target", { value: wrapper });
      internals.handleClick(click);
      expect(hits).toEqual(["h-zoom"]);
    } finally {
      cleanup();
    }
  });

  it("uses mix-blend-mode: screen for Night presentation highlights in pdf.css (P0-6)", () => {
    const css = readFileSync(resolve(__dirname, "../src/styles/pdf.css"), "utf8");
    expect(css).toMatch(/\.folio-pdf\[data-pdf-presentation="night"\]\s+\.folio-pdf-highlight\s*\{[^}]*mix-blend-mode:\s*screen/);
  });
});
