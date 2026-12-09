import { describe, expect, it } from "vitest";
import { PdfEngine } from "../src/reader/pdfEngine";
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

function setupClickHarness() {
  const wrapper = document.createElement("div");
  wrapper.className = "folio-pdf-pagebox";
  wrapper.dataset.page = "1";
  wrapper.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: 400,
      height: 800,
      right: 400,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  const text = document.createElement("div");
  text.className = "folio-pdf-texthost";
  const slot = document.createElement("div");
  slot.className = "folio-pdf-textlayer";
  const span = document.createElement("span");
  span.textContent = "edge word";
  slot.appendChild(span);
  text.appendChild(slot);
  wrapper.appendChild(text);
  document.body.appendChild(wrapper);

  const engine = new PdfEngine(new Uint8Array(), BASE_PREFS);
  const internals = engine as unknown as {
    container: HTMLElement | null;
    handleClick: (e: MouseEvent) => void;
    recordPointerDown?: (e: PointerEvent) => void;
  };
  internals.container = wrapper;

  const clicks: number[] = [];
  engine.onClick(() => {
    clicks.push(1);
    return true;
  });

  return {
    engine,
    wrapper,
    span,
    clicks,
    internals,
    cleanup: () => {
      window.getSelection()?.removeAllRanges();
      wrapper.remove();
    },
  };
}

describe("PdfEngine click/selection guards (P0-5)", () => {
  it("skips page turns when selection is not collapsed (TS-5)", () => {
    const { wrapper, span, clicks, internals, cleanup } = setupClickHarness();
    try {
      const range = document.createRange();
      range.selectNodeContents(span);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      const click = new MouseEvent("click", { clientX: 10, clientY: 10, bubbles: true });
      Object.defineProperty(click, "target", { value: wrapper });
      internals.handleClick(click);
      expect(clicks).toHaveLength(0);
    } finally {
      cleanup();
    }
  });

  it("skips page turns on double-click (event.detail > 1) (TS-5)", () => {
    const { wrapper, clicks, internals, cleanup } = setupClickHarness();
    try {
      const click = new MouseEvent("click", {
        clientX: 10,
        clientY: 10,
        detail: 2,
        bubbles: true,
      });
      Object.defineProperty(click, "target", { value: wrapper });
      internals.handleClick(click);
      expect(clicks).toHaveLength(0);
    } finally {
      cleanup();
    }
  });

  it("skips page turns when pointer moved more than 4 px (TS-5)", () => {
    const { wrapper, clicks, internals, cleanup } = setupClickHarness();
    try {
      internals.recordPointerDown?.({ clientX: 10, clientY: 10 } as PointerEvent);
      const click = new MouseEvent("click", { clientX: 25, clientY: 10, bubbles: true });
      Object.defineProperty(click, "target", { value: wrapper });
      internals.handleClick(click);
      expect(clicks).toHaveLength(0);
    } finally {
      cleanup();
    }
  });

  it("skips page turns when clicking directly on a text span, but allows margin clicks", () => {
    const { wrapper, span, clicks, internals, cleanup } = setupClickHarness();
    try {
      const spanClick = new MouseEvent("click", { clientX: 10, clientY: 10, bubbles: true });
      Object.defineProperty(spanClick, "target", { value: span });
      internals.handleClick(spanClick);
      expect(clicks).toHaveLength(0);

      const marginClick = new MouseEvent("click", { clientX: 10, clientY: 10, bubbles: true });
      Object.defineProperty(marginClick, "target", { value: wrapper });
      internals.handleClick(marginClick);
      expect(clicks).toHaveLength(1);
    } finally {
      cleanup();
    }
  });
});
