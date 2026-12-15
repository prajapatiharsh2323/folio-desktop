import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_PDF_READER_PREFS } from "../src/model/formatPrefs";
import type { EngineOpenProgress, ReaderLocator } from "../src/reader/ReaderEngine";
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

const {
  mockDestroyViewer,
  mockDestroyDoc,
  mockNextPage,
  mockPrevPage,
  mockUpdateScale,
  triggerEvents,
} = vi.hoisted(() => ({
  mockDestroyViewer: vi.fn(),
  mockDestroyDoc: vi.fn(async () => {}),
  mockNextPage: vi.fn(() => true),
  mockPrevPage: vi.fn(() => true),
  mockUpdateScale: vi.fn(),
  triggerEvents: {
    onPagesInit: null as (() => void) | null,
    onPageChanging: null as ((page: number) => void) | null,
    onPageRendered: null as ((page: number) => void) | null,
    onTextLayerRendered: null as ((page: number) => void) | null,
    handle: null as Record<string, unknown> | null,
  },
}));

vi.mock("../src/pdf/pdfjsAdapter", () => ({
  openPdf: vi.fn(async (_bytes: Uint8Array, opts?: { onProgress?: (f: number | null) => void }) => {
    opts?.onProgress?.(0.5);
    opts?.onProgress?.(1);
    return {
      doc: {
        numPages: 5,
        getPermissions: async () => null,
        getOutline: async () => null,
        getPageLabels: async () => null,
        getPage: async () => ({
          getViewport: () => ({ width: 612, height: 792 }),
          getTextContent: async () => ({ items: [] }),
        }),
      },
      destroy: mockDestroyDoc,
    };
  }),
  classifyPdfError: vi.fn(() => null),
  createPdfViewer: vi.fn(
    async (opts: {
      onPagesInit?: () => void;
      onPageChanging?: (p: number) => void;
      onPageRendered?: (p: number) => void;
      onTextLayerRendered?: (p: number) => void;
    }) => {
      triggerEvents.onPagesInit = opts.onPagesInit ?? null;
      triggerEvents.onPageChanging = opts.onPageChanging ?? null;
      triggerEvents.onPageRendered = opts.onPageRendered ?? null;
      triggerEvents.onTextLayerRendered = opts.onTextLayerRendered ?? null;
      let currentPage = 1;
      let scale = 1;
      let scaleVal = "page-width";
      let rot = 0;
      let scroll = 0;
      let spread = 0;
      // Simulate async pagesinit
      setTimeout(() => opts.onPagesInit?.(), 10);
      const handle = {
        get pagesCount() {
          return 5;
        },
        get currentPageNumber() {
          return currentPage;
        },
        set currentPageNumber(v: number) {
          currentPage = v;
        },
        get currentScale() {
          return scale;
        },
        set currentScale(v: number) {
          scale = v;
        },
        get currentScaleValue() {
          return scaleVal;
        },
        set currentScaleValue(v: string) {
          scaleVal = v;
          const parsed = Number(v);
          if (Number.isFinite(parsed) && parsed > 0) scale = parsed;
          else if (v === "page-actual") scale = 1;
        },
        get pagesRotation() {
          return rot;
        },
        set pagesRotation(v: number) {
          rot = v;
        },
        get scrollMode() {
          return scroll;
        },
        set scrollMode(v: number) {
          scroll = v;
        },
        get spreadMode() {
          return spread;
        },
        set spreadMode(v: number) {
          spread = v;
        },
        updateScale: mockUpdateScale,
        nextPage: mockNextPage,
        previousPage: mockPrevPage,
        scrollPageIntoView: vi.fn(),
        getPageElement: vi.fn(() => null),
        clearSelection: vi.fn(),
        update: vi.fn(),
        destroy: mockDestroyViewer,
      };
      triggerEvents.handle = handle;
      return handle;
    },
  ),
}));

import { PdfEngine } from "../src/reader/pdfEngine";

describe("PdfEngine on PDFViewer (P1-2)", () => {
  it("reports open progress, emits locator on pagesinit, tracks pagechanging, and cleans up on destroy", async () => {
    mockDestroyViewer.mockClear();
    mockDestroyDoc.mockClear();
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const openProgress: EngineOpenProgress[] = [];
    const engineProgress: number[] = [];
    const locators: ReaderLocator[] = [];
    engine.onProgress((f) => engineProgress.push(f));
    engine.onLocator((l) => locators.push(l));

    const container = document.createElement("div");
    await engine.open(container, (p) => openProgress.push(p));

    expect(openProgress.length).toBeGreaterThan(0);
    expect(engineProgress.length).toBeGreaterThan(0);
    expect(locators.length).toBeGreaterThanOrEqual(1);
    expect(locators[0].page).toBe(1);

    triggerEvents.onPageChanging?.(3);
    expect(locators[locators.length - 1].page).toBe(3);

    await engine.destroy();
    expect(mockDestroyViewer).toHaveBeenCalledTimes(1);
    expect(mockDestroyDoc).toHaveBeenCalledTimes(1);
  });

  it("maps zoom presets, steps by 1.2 without snapping, and clamps 25%..400% (P1-3)", async () => {
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    await engine.open(container);
    const h = triggerEvents.handle as { currentScaleValue: string; currentScale: number };

    await engine.setZoom("fit-width");
    expect(h.currentScaleValue).toBe("page-width");

    await engine.setZoom("fit-page");
    expect(h.currentScaleValue).toBe("page-fit");

    await engine.setZoom(1);
    expect(h.currentScaleValue).toBe("page-actual");
    expect(engine.getZoom()).toBe(1);

    await engine.zoomBy(-1);
    expect(h.currentScale).toBeCloseTo(1 / 1.2, 2);
    expect(h.currentScaleValue).not.toBe("page-width");

    for (let i = 0; i < 15; i++) await engine.zoomBy(-1);
    expect(h.currentScale).toBeGreaterThanOrEqual(0.25);

    for (let i = 0; i < 30; i++) await engine.zoomBy(1);
    expect(h.currentScale).toBeLessThanOrEqual(4);

    await engine.destroy();
  });

  it("maps flow, spread, coverFirst, and rotation to PDFViewer (P1-3)", async () => {
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), {
      ...BASE_PREFS,
      flow: "paginated",
      spread: "both",
    });
    const container = document.createElement("div");
    await engine.open(container);
    const h = triggerEvents.handle as {
      scrollMode: number;
      spreadMode: number;
      pagesRotation: number;
    };

    expect(h.scrollMode).toBe(3); // ScrollMode.PAGE
    expect(h.spreadMode).toBe(1); // SpreadMode.ODD

    await engine.applyPdfPrefs({
      ...DEFAULT_PDF_READER_PREFS,
      coverFirst: true,
      rotation: 90,
      direction: "rtl",
    });
    expect(h.spreadMode).toBe(2); // SpreadMode.EVEN
    expect(h.pagesRotation).toBe(90);

    await engine.applyPrefs({ ...BASE_PREFS, flow: "scrolled", spread: "none" });
    expect(h.scrollMode).toBe(0); // ScrollMode.VERTICAL
    expect(h.spreadMode).toBe(0); // SpreadMode.NONE

    const css = readFileSync(resolve(__dirname, "../src/styles/pdf.css"), "utf8");
    expect(css).toMatch(/\.folio-pdf\[data-pdf-direction="rtl"\]\s+\.pdfViewer\s+\.spread/);

    await engine.destroy();
  });

  it("scrolls within a tall page in Paged mode and turns only at top/bottom (P1-3)", async () => {
    mockNextPage.mockClear();
    mockPrevPage.mockClear();
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), {
      ...BASE_PREFS,
      flow: "paginated",
    });
    const container = document.createElement("div");
    await engine.open(container);
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;
    Object.defineProperty(scrollEl, "clientHeight", { value: 720, configurable: true });
    Object.defineProperty(scrollEl, "scrollHeight", { value: 1400, configurable: true });
    scrollEl.scrollTop = 0;

    // Not at bottom yet: wheel down should NOT turn page
    const ev1 = new WheelEvent("wheel", { deltaY: 100, cancelable: true });
    scrollEl.dispatchEvent(ev1);
    expect(mockNextPage).not.toHaveBeenCalled();
    expect(ev1.defaultPrevented).toBe(false);

    // At bottom: wheel down turns page
    scrollEl.scrollTop = 680;
    const ev2 = new WheelEvent("wheel", { deltaY: 100, cancelable: true });
    scrollEl.dispatchEvent(ev2);
    expect(mockNextPage).toHaveBeenCalledTimes(1);
    expect(ev2.defaultPrevented).toBe(true);

    // At top: wheel up turns back (after cooldown)
    await new Promise((r) => setTimeout(r, 270));
    scrollEl.scrollTop = 0;
    const ev3 = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    scrollEl.dispatchEvent(ev3);
    expect(mockPrevPage).toHaveBeenCalledTimes(1);
    expect(ev3.defaultPrevented).toBe(true);

    await engine.destroy();
  });

  it("zooms around pointer on Ctrl+wheel and supports 90% scrollStep (P1-4)", async () => {
    mockUpdateScale.mockClear();
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    await engine.open(container);
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;
    Object.defineProperty(scrollEl, "clientHeight", { value: 800, configurable: true });
    Object.defineProperty(scrollEl, "scrollHeight", { value: 2400, configurable: true });
    scrollEl.scrollTop = 100;

    const wheel = new WheelEvent("wheel", {
      deltaY: -120,
      ctrlKey: true,
      clientX: 320,
      clientY: 240,
      cancelable: true,
    });
    scrollEl.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(mockUpdateScale).toHaveBeenCalledTimes(1);
    expect(mockUpdateScale.mock.calls[0][0]).toMatchObject({
      origin: [320, 240],
    });

    await engine.scrollStep(1);
    expect(scrollEl.scrollTop).toBe(148);
    await engine.scrollStep(1, 0.9);
    expect(scrollEl.scrollTop).toBe(148 + 720);

    await engine.destroy();
  });

  it("reports chapterHref as the first page of the current outline section (P1-4)", async () => {
    const { PdfSession } = await import("../src/pdf/pdfSession");
    const fakeDoc = {
      numPages: 6,
      getOutline: async () => [{ title: "Chapter 1", dest: [{ num: 2 }], items: [] }],
      getPageIndex: async (ref: { num: number }) => ref.num - 1,
      getPageLabels: async () => null,
      getPage: async () => ({ getViewport: () => ({ width: 612, height: 792 }) }),
    } as never;
    const session = await PdfSession.open(fakeDoc, BASE_PREFS);
    session.goToPage(4);
    expect(session.locator("page-4").chapterHref).toBe("page-2");
  });

  it("includes quote/prefix/suffix anchor in PDF search hits and scrolls to exact match in goAnchored (P1-5)", async () => {
    const { findPdfSearchHits } = await import("../src/pdf/pdfSearch");
    const hits = findPdfSearchHits(
      [{ page: 1, text: "alpha light beta and gamma light delta" }],
      "light",
    );
    expect(hits).toHaveLength(2);
    expect(
      (hits[1] as unknown as { anchor?: { quote: string; prefix: string; suffix: string } }).anchor,
    ).toEqual({
      quote: "light",
      prefix: "alpha light beta and gamma ",
      suffix: " delta",
    });

    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    await engine.open(container);
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;
    Object.defineProperty(scrollEl, "clientHeight", { value: 400, configurable: true });
    scrollEl.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }) as DOMRect;
    scrollEl.scrollTop = 0;

    // Build a mock page 1 with two occurrences of "light" at y=100 and y=900
    const pageEl = document.createElement("div");
    pageEl.className = "page";
    pageEl.dataset.pageNumber = "1";
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const s1 = document.createElement("span");
    s1.textContent = "alpha light beta and ";
    const s2 = document.createElement("span");
    s2.textContent = "gamma light delta";
    textLayer.append(s1, s2);
    pageEl.appendChild(textLayer);
    (triggerEvents.handle as { getPageElement: (p: number) => HTMLElement | null }).getPageElement =
      (p) => (p === 1 ? pageEl : null);

    const origCreateRange = document.createRange.bind(document);
    const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
      const r = origCreateRange();
      r.getBoundingClientRect = () => {
        const isSecond = r.startContainer === s2.firstChild;
        return {
          left: 50,
          top: isSecond ? 900 : 100,
          width: 40,
          height: 20,
          right: 90,
          bottom: isSecond ? 920 : 120,
        } as DOMRect;
      };
      return r;
    });

    try {
      const ok = await engine.goAnchored("light", "alpha light beta and gamma ", " delta");
      expect(ok).toBe(true);
      // Centered: 900 - 400/2 + 20/2 = 710
      expect(scrollEl.scrollTop).toBe(710);
    } finally {
      spy.mockRestore();
      await engine.destroy();
    }
  });

  it("fires onHighlightActivated with host-relative coords when a painted highlight is clicked (P2-3)", async () => {
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    container.getBoundingClientRect = () =>
      ({ left: 20, top: 10, width: 800, height: 600, right: 820, bottom: 610 }) as DOMRect;
    document.body.appendChild(container);
    await engine.open(container);

    const pageEl = document.createElement("div");
    pageEl.className = "page";
    pageEl.dataset.pageNumber = "1";
    pageEl.getBoundingClientRect = () =>
      ({ left: 120, top: 110, width: 400, height: 500, right: 520, bottom: 610 }) as DOMRect;
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "hello world";
    textLayer.appendChild(span);
    pageEl.appendChild(textLayer);
    const viewerEl = container.querySelector(".pdfViewer") ?? container;
    viewerEl.appendChild(pageEl);
    (triggerEvents.handle as { getPageElement: (p: number) => HTMLElement | null }).getPageElement =
      (p) => (p === 1 ? pageEl : null);

    const activated: { id: string; x: number; y: number }[] = [];
    engine.onHighlightActivated((act) => {
      activated.push(act);
      return true;
    });

    const origCreateRange = document.createRange.bind(document);
    const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
      const r = origCreateRange();
      r.getClientRects = () =>
        [
          { left: 160, top: 210, width: 80, height: 20, right: 240, bottom: 230 },
        ] as unknown as DOMRectList;
      return r;
    });

    try {
      await engine.applyDecorations([
        {
          id: "hl-p2-3",
          locator: "page-1?q=hello",
          style: "highlight",
          color: "#ffee7a",
        },
      ]);
      const decorEl = pageEl.querySelector(".folio-pdf-decorations") as HTMLElement;
      decorEl.getBoundingClientRect = () =>
        ({ left: 120, top: 110, width: 400, height: 500, right: 520, bottom: 610 }) as DOMRect;
      // Re-run after decorEl has non-zero bounding rect
      await engine.applyDecorations([
        {
          id: "hl-p2-3",
          locator: "page-1?q=hello",
          style: "highlight",
          color: "#ffee7a",
        },
      ]);

      // Click inside (160..240, 210..230) -> e.g. clientX=180, clientY=215
      // Host-relative: (180 - 20, 215 - 10) = (160, 205)
      pageEl.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 180, clientY: 215 }));
      expect(activated).toEqual([{ id: "hl-p2-3", group: "highlights", x: 160, y: 205 }]);
    } finally {
      spy.mockRestore();
      await engine.destroy();
      container.remove();
    }
  });

  it("renders a focusable note marker beside the first line with preview and popover on click (P2-4)", async () => {
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    container.getBoundingClientRect = () =>
      ({ left: 20, top: 10, width: 800, height: 600, right: 820, bottom: 610 }) as DOMRect;
    document.body.appendChild(container);
    await engine.open(container);

    const pageEl = document.createElement("div");
    pageEl.className = "page";
    pageEl.dataset.pageNumber = "1";
    pageEl.getBoundingClientRect = () =>
      ({ left: 120, top: 110, width: 400, height: 500, right: 520, bottom: 610 }) as DOMRect;
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "important theorem";
    textLayer.appendChild(span);
    pageEl.appendChild(textLayer);
    const viewerEl = container.querySelector(".pdfViewer") ?? container;
    viewerEl.appendChild(pageEl);
    (triggerEvents.handle as { getPageElement: (p: number) => HTMLElement | null }).getPageElement =
      (p) => (p === 1 ? pageEl : null);

    const activated: { id: string; group: string; x: number; y: number }[] = [];
    engine.onHighlightActivated((act) => {
      activated.push(act);
      return true;
    });

    const origCreateRange = document.createRange.bind(document);
    const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
      const r = origCreateRange();
      r.getClientRects = () =>
        [
          { left: 180, top: 210, width: 120, height: 20, right: 300, bottom: 230 },
        ] as unknown as DOMRectList;
      return r;
    });

    try {
      await engine.applyDecorations([
        {
          id: "note-p2-4",
          locator: "page-1?q=important%20theorem",
          style: "highlight",
          color: "#ffee7a",
          kind: "note",
          note: "Check this proof",
        },
      ]);
      const decorEl = pageEl.querySelector(".folio-pdf-decorations") as HTMLElement;
      decorEl.getBoundingClientRect = () =>
        ({ left: 120, top: 110, width: 400, height: 500, right: 520, bottom: 610 }) as DOMRect;
      await engine.applyDecorations([
        {
          id: "note-p2-4",
          locator: "page-1?q=important%20theorem",
          style: "highlight",
          color: "#ffee7a",
          kind: "note",
          note: "Check this proof",
        },
      ]);

      const marker = pageEl.querySelector(
        "button.folio-pdf-note-marker",
      ) as HTMLButtonElement | null;
      expect(marker).not.toBeNull();
      expect(marker!.tabIndex).toBe(0);
      expect(marker!.title).toContain("Check this proof");
      marker!.getBoundingClientRect = () =>
        ({ left: 162, top: 210, width: 16, height: 16, right: 178, bottom: 226 }) as DOMRect;
      marker!.click();
      expect(activated).toEqual([{ id: "note-p2-4", group: "highlights", x: 150, y: 216 }]);
    } finally {
      spy.mockRestore();
      await engine.destroy();
      container.remove();
    }
  });

  it("defers selection emission until pointerup and updates on scroll (P2-5)", async () => {
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    document.body.appendChild(container);
    await engine.open(container);
    vi.useFakeTimers();
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;
    scrollEl.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }) as DOMRect;

    const pageEl = document.createElement("div");
    pageEl.className = "page";
    pageEl.dataset.pageNumber = "1";
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "selected words";
    const textNode = span.firstChild!;
    textLayer.appendChild(span);
    pageEl.appendChild(textLayer);
    (container.querySelector(".pdfViewer") ?? container).appendChild(pageEl);

    const emitted: (string | null)[] = [];
    engine.onSelection((sel) => emitted.push(sel ? sel.quote : null));

    const fakeRange = {
      startContainer: textNode,
      endContainer: textNode,
      startOffset: 0,
      endOffset: 8,
      getBoundingClientRect: () =>
        ({ left: 50, top: 100, width: 100, height: 20, right: 150, bottom: 120 }) as DOMRect,
      cloneRange: () => fakeRange,
      detach: () => {},
    };
    const fakeSel = {
      isCollapsed: false,
      rangeCount: 1,
      toString: () => "selected",
      getRangeAt: () => fakeRange,
    };
    const selSpy = vi
      .spyOn(document, "getSelection")
      .mockReturnValue(fakeSel as unknown as Selection);

    try {
      // Mid-drag: pointerdown then selectionchange should NOT emit the selection yet
      scrollEl.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      document.dispatchEvent(new Event("selectionchange"));
      await vi.advanceTimersByTimeAsync(200);
      expect(emitted.filter((q) => q === "selected")).toHaveLength(0);

      // On pointerup, selection is evaluated and emitted
      document.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
      await vi.advanceTimersByTimeAsync(200);
      expect(emitted.filter((q) => q === "selected").length).toBeGreaterThanOrEqual(1);
    } finally {
      selSpy.mockRestore();
      vi.useRealTimers();
      await engine.destroy();
      container.remove();
    }
  });

  it("normalizes copied text, supports Space/middle-button pan, and warns on image-only pages (P2-6)", async () => {
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    document.body.appendChild(container);
    await engine.open(container);
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;

    const pageEl = document.createElement("div");
    pageEl.className = "page";
    pageEl.dataset.pageNumber = "1";
    const textLayer = document.createElement("div");
    textLayer.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "hy-\nphen";
    textLayer.appendChild(span);
    pageEl.appendChild(textLayer);
    (container.querySelector(".pdfViewer") ?? container).appendChild(pageEl);
    (triggerEvents.handle as { getPageElement: (p: number) => HTMLElement | null }).getPageElement =
      (p) => (p === 1 ? pageEl : null);

    // 1. Copy normalization
    const setData = vi.fn();
    const selSpy = vi.spyOn(document, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: span.firstChild,
      toString: () => "hy-\nphen\nwrap\n\nnext para",
    } as unknown as Selection);
    const copyEv = new Event("copy", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(copyEv, "clipboardData", { value: { setData } });
    document.dispatchEvent(copyEv);
    expect(setData).toHaveBeenCalledWith("text/plain", "hyphen wrap\n\nnext para");
    selSpy.mockRestore();

    // 2. Middle-button pan without panMode
    scrollEl.scrollLeft = 100;
    scrollEl.scrollTop = 100;
    scrollEl.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 1, clientX: 200, clientY: 200 }),
    );
    scrollEl.dispatchEvent(
      new MouseEvent("pointermove", { bubbles: true, clientX: 160, clientY: 170 }),
    );
    scrollEl.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 1 }));
    expect(scrollEl.scrollLeft).toBe(140);
    expect(scrollEl.scrollTop).toBe(130);

    // 3. Space + left-drag pan without panMode
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }),
    );
    scrollEl.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 200, clientY: 200 }),
    );
    scrollEl.dispatchEvent(
      new MouseEvent("pointermove", { bubbles: true, clientX: 180, clientY: 190 }),
    );
    scrollEl.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true }));
    expect(scrollEl.scrollLeft).toBe(160);
    expect(scrollEl.scrollTop).toBe(140);

    // 4. Page with no text notifies user when dragging to select
    textLayer.textContent = "";
    triggerEvents.onTextLayerRendered?.(1);
    const notices: string[] = [];
    (engine as unknown as { onNotice?: (cb: (m: string) => void) => () => void }).onNotice?.((m) =>
      notices.push(m),
    );
    pageEl.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 100 }),
    );
    pageEl.dispatchEvent(
      new MouseEvent("pointerup", { bubbles: true, button: 0, clientX: 140, clientY: 100 }),
    );
    expect(notices).toEqual(["This page has no selectable text."]);

    await engine.destroy();
    container.remove();
  });

  it("applies initialPdfPrefs zoom, emits onZoomChange, and gates Auto spread at 85% actual size (P3-1)", async () => {
    const prefs = {
      ...DEFAULT_PDF_READER_PREFS,
      zoom: 1.35 as const,
      spread: "auto" as const,
      coverFirst: true,
    };
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS, null, prefs);
    const container = document.createElement("div");
    document.body.appendChild(container);

    const zooms: unknown[] = [];
    (
      engine as unknown as { onZoomChange?: (cb: (z: unknown) => void) => () => void }
    ).onZoomChange?.((z) => zooms.push(z));

    await engine.open(container);
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;

    // Initial zoom from pdfPrefs should be applied
    expect(engine.getZoom()).toBe(1.35);

    // At 1100px (< 2 * 816 * 0.85 + 16 + 32 = 1435.2), Auto spread stays single-page (0)
    Object.defineProperty(scrollEl, "clientWidth", { value: 1100, configurable: true });
    await engine.applyPdfPrefs(prefs);
    expect((triggerEvents.handle as { spreadMode: number }).spreadMode).toBe(0);

    // At 1500px (>= 1435.2), Auto spread switches to two-page (2 with coverFirst)
    Object.defineProperty(scrollEl, "clientWidth", { value: 1500, configurable: true });
    await engine.applyPdfPrefs(prefs);
    expect((triggerEvents.handle as { spreadMode: number }).spreadMode).toBe(2);

    // Zoom changes emit onZoomChange
    await engine.zoomBy(1);
    expect(zooms.length).toBeGreaterThanOrEqual(1);

    await engine.destroy();
    container.remove();
  });

  it("loads page sizes lazily and builds outline after first paint on large PDFs (P4-1)", async () => {
    const adapter = await import("../src/pdf/pdfjsAdapter");
    const getPage = vi.fn(async () => ({
      getViewport: () => ({ width: 612, height: 792 }),
      getTextContent: async () => ({ items: [] }),
    }));
    const getOutline = vi.fn(async () => [{ title: "Chapter 1", dest: null, items: [] }]);
    const getPageLabels = vi.fn(async () => ["i"]);
    vi.mocked(adapter.openPdf).mockResolvedValueOnce({
      doc: {
        numPages: 500,
        getPermissions: async () => null,
        getOutline,
        getPageLabels,
        getPage,
      } as never,
      destroy: mockDestroyDoc,
    });

    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const tocUpdates: unknown[] = [];
    (
      engine as unknown as { onTocChange?: (cb: (t: unknown[]) => void) => () => void }
    ).onTocChange?.((t) => tocUpdates.push(t));

    await engine.open(container);
    // Must not survey all 500 pages before first paint
    expect(getPage.mock.calls.length).toBeLessThanOrEqual(2);
    // Allow deferred outline task to flush
    await new Promise((r) => setTimeout(r, 20));
    expect(getOutline).toHaveBeenCalledTimes(1);
    expect(tocUpdates.length).toBeGreaterThanOrEqual(1);

    await engine.destroy();
    container.remove();
  });

  it("supports cancellable incremental search with progress callbacks (P4-2)", async () => {
    const adapter = await import("../src/pdf/pdfjsAdapter");
    let releasePage2!: () => void;
    const page2Gate = new Promise<void>((r) => {
      releasePage2 = r;
    });
    const getTextContent = vi.fn(async (pageNum: number) => {
      if (pageNum === 1) return { items: [{ str: "alpha target one", hasEOL: false }] };
      if (pageNum === 2) {
        await page2Gate;
        return { items: [{ str: "beta target two", hasEOL: false }] };
      }
      return { items: [{ str: "gamma second query", hasEOL: false }] };
    });
    vi.mocked(adapter.openPdf).mockResolvedValueOnce({
      doc: {
        numPages: 3,
        getPermissions: async () => null,
        getOutline: async () => null,
        getPageLabels: async () => null,
        getPage: async (n: number) => ({
          getViewport: () => ({ width: 612, height: 792 }),
          getTextContent: () => getTextContent(n),
        }),
      } as never,
      destroy: mockDestroyDoc,
    });

    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    document.body.appendChild(container);
    await engine.open(container);

    const progressSnapshots: number[] = [];
    const search1 = (
      engine as unknown as {
        search: (
          q: string,
          opts?: { onProgress?: (hits: unknown[], scanned: number, total: number) => void },
        ) => Promise<unknown[]>;
      }
    ).search("target", {
      onProgress: (hits) => {
        progressSnapshots.push(hits.length);
      },
    });

    // Wait a tick for page 1 to be scanned while page 2 is still blocked
    await new Promise((r) => setTimeout(r, 20));
    expect(progressSnapshots.some((len) => len >= 1)).toBe(true);

    // Starting a new query cancels the first one
    const search2 = engine.search("second");
    releasePage2();
    const [res1, res2] = await Promise.all([search1, search2]);
    // search1 was aborted before scanning page 3
    expect(res1).toHaveLength(1);
    expect(res2).toHaveLength(1);

    await engine.destroy();
    container.remove();
  });

  it("restores intra-page offset on open and supports fit-text zoom trimming margins (P4-4)", async () => {
    const adapter = await import("../src/pdf/pdfjsAdapter");
    vi.mocked(adapter.openPdf).mockResolvedValueOnce({
      doc: {
        numPages: 3,
        getPermissions: async () => null,
        getOutline: async () => null,
        getPageLabels: async () => null,
        getPage: async () => ({
          getViewport: ({ scale = 1 }: { scale?: number }) => ({
            width: 600 * scale,
            height: 800 * scale,
            convertToViewportPoint: (x: number, y: number) => [x * scale, (800 - y) * scale],
          }),
          getTextContent: async () => ({
            // Text sits between x=150 and x=450 (width=300 out of 600 => 50% of page!)
            items: [
              { str: "Narrow column", transform: [1, 0, 0, 1, 150, 700], width: 300, height: 12 },
            ],
          }),
        }),
      } as never,
      destroy: mockDestroyDoc,
    });

    const engine = new PdfEngine(
      new Uint8Array([1, 2, 3]),
      BASE_PREFS,
      { location: "page-2" },
      null,
      0.5,
    );
    const container = document.createElement("div");
    document.body.appendChild(container);
    await engine.open(container);
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;
    Object.defineProperty(scrollEl, "clientWidth", { value: 624, configurable: true });

    const page2El = document.createElement("div");
    page2El.className = "page";
    page2El.dataset.pageNumber = "2";
    Object.defineProperty(page2El, "offsetTop", { value: 1000, configurable: true });
    Object.defineProperty(page2El, "offsetHeight", { value: 800, configurable: true });
    (triggerEvents.handle as { getPageElement: (p: number) => HTMLElement | null }).getPageElement =
      (p) => (p === 2 ? page2El : null);
    (triggerEvents.handle as { currentPageNumber: number }).currentPageNumber = 2;

    // Trigger page 2 rendered -> restores 0.5 offset => 1000 + 0.5 * 800 = 1400
    (triggerEvents as unknown as { onPageRendered?: (p: number) => void }).onPageRendered?.(2);
    expect(scrollEl.scrollTop).toBe(1400);
    expect(
      (
        engine as unknown as {
          getIntraPagePosition?: () => { page: number; offset: number } | null;
        }
      ).getIntraPagePosition?.(),
    ).toEqual({ page: 2, offset: 0.5 });

    // fit-text zoom: container width 624 - 24 = 600, text width = 300 => scale = 2.0
    await (engine as unknown as { setZoom: (z: unknown) => Promise<void> }).setZoom("fit-text");
    expect(engine.getZoom()).toBe("fit-text");
    expect(
      Number((triggerEvents.handle as { currentScaleValue: string }).currentScaleValue),
    ).toBeCloseTo(2, 1);

    await engine.destroy();
    container.remove();
  });

  it("uses pdf.js pageColors for night presentation to keep images natural (P4-5)", async () => {
    const adapter = await import("../src/pdf/pdfjsAdapter");
    const setPageColors = vi.fn();
    const prefs = { ...DEFAULT_PDF_READER_PREFS, presentation: "night" as const };
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS, null, prefs);
    const container = document.createElement("div");
    document.body.appendChild(container);
    await engine.open(container);

    const lastCall = vi.mocked(adapter.createPdfViewer).mock.calls.at(-1)?.[0] as {
      pageColors?: { background: string; foreground: string } | null;
    };
    expect(lastCall?.pageColors).toEqual({ background: "#14161a", foreground: "#e4e7ec" });

    (triggerEvents.handle as { setPageColors?: (c: unknown) => void }).setPageColors =
      setPageColors;
    await engine.applyPdfPrefs({ ...prefs, presentation: "original" });
    expect(setPageColors).toHaveBeenCalledWith(null);
    await engine.applyPdfPrefs({ ...prefs, presentation: "night" });
    expect(setPageColors).toHaveBeenCalledWith({ background: "#14161a", foreground: "#e4e7ec" });

    await engine.destroy();
    container.remove();
  });

  it("opens at the highlighted page and scrolls to the highlight when opened from Notes (page-N?q=...)", async () => {
    const { pageFromHref } = await import("../src/pdf/pdfLayout");
    expect(pageFromHref("page-4?q=target%20phrase&b=before%20&a=%20after")).toBe(4);

    // Simulate PDFViewer firing pagechanging(1) when scrollMode/scale are set during open()
    const adapter = await import("../src/pdf/pdfjsAdapter");
    const origCreate = vi.mocked(adapter.createPdfViewer).getMockImplementation()!;
    vi.mocked(adapter.createPdfViewer).mockImplementationOnce(async (opts) => {
      const handle = await origCreate(opts);
      const origDesc = Object.getOwnPropertyDescriptor(handle, "scrollMode")!;
      Object.defineProperty(handle, "scrollMode", {
        get: origDesc.get,
        set(v: number) {
          origDesc.set!.call(this, v);
          opts.onPageChanging?.(1);
        },
        configurable: true,
      });
      return handle;
    });

    const engine = new PdfEngine(
      new Uint8Array([1, 2, 3]),
      BASE_PREFS,
      {
        location: "page-4?q=target%20phrase&b=before%20&a=%20after",
      },
      DEFAULT_PDF_READER_PREFS,
    );
    const container = document.createElement("div");
    document.body.appendChild(container);
    await engine.open(container);
    const scrollEl = container.querySelector(".folio-pdf-scroll") as HTMLDivElement;
    Object.defineProperty(scrollEl, "clientHeight", { value: 400, configurable: true });
    scrollEl.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }) as DOMRect;
    scrollEl.scrollTop = 0;

    expect(engine.currentLocator()?.page).toBe(4);
    expect((triggerEvents.handle as { currentPageNumber: number }).currentPageNumber).toBe(4);

    // When page 4's text layer renders, it should scroll to the highlighted phrase
    const page4El = document.createElement("div");
    page4El.className = "page";
    page4El.dataset.pageNumber = "4";
    const tl = document.createElement("div");
    tl.className = "textLayer";
    const span = document.createElement("span");
    span.textContent = "before target phrase after";
    tl.appendChild(span);
    page4El.appendChild(tl);
    (triggerEvents.handle as { getPageElement: (p: number) => HTMLElement | null }).getPageElement =
      (p) => (p === 4 ? page4El : null);

    const origCreateRange = document.createRange.bind(document);
    const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
      const r = origCreateRange();
      r.getBoundingClientRect = () =>
        ({ left: 40, top: 700, width: 100, height: 20, right: 140, bottom: 720 }) as DOMRect;
      return r;
    });

    try {
      triggerEvents.onTextLayerRendered?.(4);
      // Centered: 700 - 400/2 + 20/2 = 510
      expect(scrollEl.scrollTop).toBe(510);
    } finally {
      spy.mockRestore();
      await engine.destroy();
      container.remove();
    }
  });

  it("resumes at the last-left page and offset even when viewer emits pagechanging(1) during open", async () => {
    const adapter = await import("../src/pdf/pdfjsAdapter");
    const origCreate = vi.mocked(adapter.createPdfViewer).getMockImplementation()!;
    vi.mocked(adapter.createPdfViewer).mockImplementationOnce(async (opts) => {
      const handle = await origCreate(opts);
      const origDesc = Object.getOwnPropertyDescriptor(handle, "scrollMode")!;
      Object.defineProperty(handle, "scrollMode", {
        get: origDesc.get,
        set(v: number) {
          origDesc.set!.call(this, v);
          opts.onPageChanging?.(1);
        },
        configurable: true,
      });
      return handle;
    });

    const engine = new PdfEngine(
      new Uint8Array([1, 2, 3]),
      BASE_PREFS,
      { location: "page-3", percent: 0.5 },
      DEFAULT_PDF_READER_PREFS,
      0.4,
    );
    const container = document.createElement("div");
    document.body.appendChild(container);
    await engine.open(container);

    expect(engine.currentLocator()?.page).toBe(3);
    expect((triggerEvents.handle as { currentPageNumber: number }).currentPageNumber).toBe(3);

    await engine.destroy();
    container.remove();
  });
});
