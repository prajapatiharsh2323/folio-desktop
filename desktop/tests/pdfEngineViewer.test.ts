import { describe, expect, it, vi } from "vitest";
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

const { mockDestroyViewer, mockDestroyDoc, triggerEvents } = vi.hoisted(() => ({
  mockDestroyViewer: vi.fn(),
  mockDestroyDoc: vi.fn(async () => {}),
  triggerEvents: {
    onPagesInit: null as (() => void) | null,
    onPageChanging: null as ((page: number) => void) | null,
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
  createPdfViewer: vi.fn(async (opts: {
    onPagesInit?: () => void;
    onPageChanging?: (p: number) => void;
  }) => {
    triggerEvents.onPagesInit = opts.onPagesInit ?? null;
    triggerEvents.onPageChanging = opts.onPageChanging ?? null;
    let currentPage = 1;
    let scale = 1;
    let scaleVal = "page-width";
    let rot = 0;
    let scroll = 0;
    let spread = 0;
    // Simulate async pagesinit
    setTimeout(() => opts.onPagesInit?.(), 10);
    return {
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
      updateScale: vi.fn(),
      nextPage: vi.fn(() => true),
      previousPage: vi.fn(() => true),
      scrollPageIntoView: vi.fn(),
      getPageElement: vi.fn(() => null),
      clearSelection: vi.fn(),
      update: vi.fn(),
      destroy: mockDestroyViewer,
    };
  }),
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
});
