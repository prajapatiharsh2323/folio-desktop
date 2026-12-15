import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pdfToReadingPrefs } from "../src/model/formatPrefs";
import { scrimAlpha } from "../src/reader/readerThemes";
import type { ReadingPrefs } from "../src/model/types";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { mockPdfPrefs, sharedPrefs, mockEngine, toasts } = vi.hoisted(() => {
  const baseReadingPrefs = {
    theme: "light" as const,
    fontFamily: "serif" as const,
    fontSize: 16,
    lineHeight: 1.5,
    maxWidth: 680,
    margin: 24,
    paragraphSpacing: 8,
    letterSpacing: 0,
    justify: false,
    hyphenate: false,
    flow: "paginated" as const,
    spread: "none" as const,
    pdfZoom: "fit-width" as const,
    brightness: 1,
  };
  return {
    mockPdfPrefs: {
      theme: "dark" as const,
      brightness: 0.5,
      flow: "scrolled" as const,
      spread: "both" as const,
      zoom: "fit-width" as const,
      rotation: 0 as const,
      coverFirst: false,
      direction: "ltr" as const,
      pageSpacing: 16,
      presentation: "original" as const,
      background: "theme" as const,
      thumbnails: false,
      pageNumber: true,
      focusWorkspace: false,
      pan: false,
    },
    sharedPrefs: baseReadingPrefs,
    toasts: [] as Array<{ text: string }>,
    mockEngine: {
      capabilities: {
        supportsHighlights: true,
        supportsTypography: false,
        supportsSearch: true,
        noCopy: false,
      },
      open: vi.fn(async () => {}),
      destroy: vi.fn(async () => {}),
      go: vi.fn(async () => {}),
      goPage: vi.fn(async () => {}),
      goNext: vi.fn(async () => {}),
      goPrev: vi.fn(async () => {}),
      toc: vi.fn(() => []),
      locator: vi.fn(() => ({
        location: "page-1",
        href: "page-1",
        progression: 0,
        page: 1,
        pageCount: 3,
      })),
      onLocator: vi.fn(() => () => {}),
      onSelection: vi.fn(() => () => {}),
      onLink: vi.fn(() => () => {}),
      onClick: vi.fn(() => () => {}),
      onContextMenu: vi.fn(() => () => {}),
      onPointerActivity: vi.fn(() => () => {}),
      onProgress: vi.fn(() => () => {}),
      onInternalLink: vi.fn(() => () => {}),
      onNoteref: vi.fn(() => () => {}),
      onHighlightActivated: vi.fn(() => () => {}),
      setSystemDark: vi.fn(),
      goAnchored: vi.fn(async () => {}),
      applyPrefs: vi.fn(async (_p: ReadingPrefs) => {}),
      applyPdfPrefs: vi.fn(async () => {}),
      applyDecorations: vi.fn(async () => {}),
      search: vi.fn(async () => []),
      zoomBy: vi.fn(async () => {}),
      setZoom: vi.fn(async () => {}),
      getZoom: vi.fn(() => "fit-width" as const),
      clearSelection: vi.fn(),
      chapterMarks: vi.fn(() => []),
    },
  };
});

vi.mock("../src/reader/engineFactory", () => ({
  createEngine: vi.fn(() => mockEngine),
}));

vi.mock("../src/shell/toasts", () => ({
  pushToast: (t: { text: string }) => toasts.push(t),
}));

vi.mock("../src/store/libraryUi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/store/libraryUi")>();
  return {
    ...actual,
    getLibraryManager: () => ({
      pdfPrefs: {
        resolved: async () => mockPdfPrefs,
        writeDocOverride: async () => {},
        removeDocOverride: async () => {},
        global: async () => mockPdfPrefs,
      },
      annotations: {
        listForDoc: async () => [],
      },
      settings: {
        read: async () => sharedPrefs,
        write: async () => {},
      },
      docs: {
        list: async () => [],
      },
    }),
  };
});

vi.mock("../src/store/routeStore", () => {
  const state = {
    readerRequest: { docId: "pdf-1", origin: { route: "library" } },
    backToOrigin: vi.fn(),
    setRoute: vi.fn(),
  };
  return {
    useRouteStore: (sel?: (s: typeof state) => unknown) => (sel ? sel(state) : state),
  };
});

vi.mock("../src/store/readerStore", () => {
  const state = {
    doc: {
      docId: "pdf-1",
      slug: "pdf-1",
      title: "Sample PDF",
      author: "Author",
      format: "pdf",
      contentHash: "hash123",
      meta: {
        title: "Sample PDF",
        author: "Author",
        chapters: [],
        contentHash: "hash123",
      },
      readingBytes: new Uint8Array([1, 2, 3]),
      progress: null,
      prefs: sharedPrefs,
    },
    loading: false,
    error: null,
    prefs: sharedPrefs,
    prefsLoaded: true,
    load: vi.fn(async () => {}),
    unload: vi.fn(),
    savePrefs: vi.fn(async () => {}),
    persistProgress: vi.fn(async () => {}),
    clear: vi.fn(),
  };
  return {
    useReaderStore: (sel?: (s: typeof state) => unknown) => (sel ? sel(state) : state),
  };
});

import { ReaderScreen } from "../src/screens/ReaderScreen";

describe("PDF dead and misrouted controls (P0-8)", () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    toasts.length = 0;
    mockEngine.applyPrefs.mockClear();
    mockEngine.applyPdfPrefs.mockClear();
    mockEngine.zoomBy.mockClear();
    mockEngine.setZoom.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.clearAllMocks();
  });

  it("drives scrim from pdfPrefs.brightness, applies pdfToReadingPrefs without shared-prefs overwrite, and maps Ctrl+/-/0 to zoom", async () => {
    act(() => {
      root!.render(<ReaderScreen />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    // UI-1: brightness scrim uses pdfPrefs.brightness (0.5), not sharedPrefs.brightness (1)
    const scrim = container.querySelector(".folio-reader__scrim") as HTMLElement;
    expect(scrim).not.toBeNull();
    expect(Number(scrim.style.opacity)).toBeCloseTo(scrimAlpha(mockPdfPrefs.brightness), 3);

    // UI-2: applyPrefs was called with pdfToReadingPrefs(mockPdfPrefs), never with sharedPrefs
    const expectedPdfReadingPrefs = pdfToReadingPrefs(mockPdfPrefs);
    const applyCalls = mockEngine.applyPrefs.mock.calls.map((c) => c[0]);
    expect(
      applyCalls.some(
        (p) =>
          p.theme === expectedPdfReadingPrefs.theme &&
          p.flow === expectedPdfReadingPrefs.flow &&
          p.spread === expectedPdfReadingPrefs.spread,
      ),
    ).toBe(true);
    expect(
      applyCalls.some((p) => p.theme === sharedPrefs.theme && p.flow === sharedPrefs.flow),
    ).toBe(false);

    // UI-12: Ctrl+=, Ctrl+-, Ctrl+0 call zoomBy/setZoom and emit no "Text size" toast
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "=", ctrlKey: true, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "-", ctrlKey: true, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "0", ctrlKey: true, bubbles: true }),
      );
    });
    expect(mockEngine.zoomBy).toHaveBeenCalledWith(1);
    expect(mockEngine.zoomBy).toHaveBeenCalledWith(-1);
    expect(mockEngine.setZoom).toHaveBeenCalledWith("fit-width");
    expect(toasts.some((t) => /Text size/i.test(t.text))).toBe(false);
  });

  it("keeps focus mode exited when other PDF settings change and uses lib/fullscreen (P3-2)", async () => {
    mockPdfPrefs.focusWorkspace = true;
    const reqFs = vi.fn(async () => {});
    const exitFs = vi.fn(async () => {});
    document.documentElement.requestFullscreen = reqFs;
    document.exitFullscreen = exitFs;

    try {
      act(() => {
        root!.render(<ReaderScreen />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(document.documentElement.classList.contains("folio-fullscreen")).toBe(true);

      // Exit focus mode via keyboard 'f'
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", bubbles: true }));
      });
      expect(document.documentElement.classList.contains("folio-fullscreen")).toBe(false);

      // Open Appearance panel and change another PDF setting (e.g. Warm presentation)
      const appBtn = container.querySelector(
        'button[aria-label="Appearance"]',
      ) as HTMLButtonElement | null;
      expect(appBtn).not.toBeNull();
      await act(async () => {
        appBtn!.click();
      });
      const warmBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Warm",
      );
      expect(warmBtn).toBeDefined();
      await act(async () => {
        warmBtn!.click();
      });

      // Focus mode must stay exited!
      expect(document.documentElement.classList.contains("folio-fullscreen")).toBe(false);
      expect(container.querySelector(".folio-reader")?.classList.contains("is-focus")).toBe(false);
    } finally {
      mockPdfPrefs.focusWorkspace = false;
      document.documentElement.classList.remove("folio-fullscreen");
    }
  });

  it("hides dock page indicator when pageNumber is false and keeps docked thumbnails visible while panel is open (P3-3)", async () => {
    mockPdfPrefs.pageNumber = false;
    mockPdfPrefs.thumbnails = true;
    const origOnLocator = mockEngine.onLocator;
    mockEngine.onLocator.mockImplementation(((cb: (loc: unknown) => void) => {
      cb({ location: "page-1", href: "page-1", progression: 0, page: 1, pageCount: 3 });
      return () => {};
    }) as never);
    try {
      act(() => {
        root!.render(<ReaderScreen />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      // Dock page indicator should be hidden when pageNumber is false
      expect(container.querySelector(".folio-reader-dock__page")).toBeNull();

      // Open Appearance panel: thumbnails must stay visible and docked
      const appBtn = container.querySelector(
        'button[aria-label="Appearance"]',
      ) as HTMLButtonElement | null;
      await act(async () => {
        appBtn!.click();
      });
      expect(container.querySelector(".folio-pdf-thumbnails")).not.toBeNull();
      expect(container.querySelector(".folio-reader")?.classList.contains("has-thumbnails")).toBe(
        true,
      );
    } finally {
      mockEngine.onLocator = origOnLocator;
      mockEngine.onLocator.mockImplementation(() => () => {});
      mockPdfPrefs.pageNumber = true;
      mockPdfPrefs.thumbnails = false;
    }
  });
});
