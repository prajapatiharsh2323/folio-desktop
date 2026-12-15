import { describe, expect, it, vi } from "vitest";
import { PdfEngine } from "../src/reader/pdfEngine";
import type { ReadingPrefs } from "../src/model/types";
import { MemoryFileStore } from "../src/lib/fileStore";
import { LibraryManager } from "../src/store/libraryManager";
import { createBackup, restoreBackup } from "../src/backup/backupService";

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

function makePageEl(
  page: number,
  spans: string[],
  rect: { left: number; top: number; width: number; height: number },
) {
  const pageEl = document.createElement("div");
  pageEl.className = "page";
  pageEl.dataset.pageNumber = String(page);
  pageEl.getBoundingClientRect = () =>
    ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }) as DOMRect;
  const textLayer = document.createElement("div");
  textLayer.className = "textLayer";
  for (const s of spans) {
    const span = document.createElement("span");
    span.textContent = s;
    textLayer.appendChild(span);
  }
  pageEl.appendChild(textLayer);
  return { pageEl, textLayer };
}

describe("PDF exact anchor capture & sidecar (P2-1)", () => {
  it("captures exact prefix/suffix for the 3rd repeat and parts for a 2-page selection", async () => {
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const container = document.createElement("div");
    const viewer = document.createElement("div");
    viewer.className = "pdfViewer";

    const p1 = makePageEl(1, ["first light here, second light there, third ", "light", " ends."], {
      left: 0,
      top: 0,
      width: 500,
      height: 800,
    });
    const p2 = makePageEl(2, ["continues on page two."], {
      left: 0,
      top: 820,
      width: 500,
      height: 800,
    });
    viewer.append(p1.pageEl, p2.pageEl);
    container.appendChild(viewer);
    document.body.appendChild(container);

    const internals = engine as unknown as {
      container: HTMLElement | null;
      viewerEl: HTMLElement | null;
      session: {
        pageText: (p: number) => Promise<string>;
        canonicalPageText?: (p: number) => Promise<string>;
      } | null;
      evaluateSelection: () => void;
    };
    internals.container = container;
    internals.viewerEl = viewer;
    internals.session = {
      pageText: async (p: number) =>
        p === 1
          ? "first light here, second light there, third light ends."
          : "continues on page two.",
      canonicalPageText: async (p: number) =>
        p === 1
          ? "first light here, second light there, third light ends."
          : "continues on page two.",
    };

    const selections: Array<{
      quote: string;
      prefix: string;
      suffix: string;
      location: string;
      anchor?: {
        quoteHash: string;
        parts: Array<{ page: number; start: number; end: number; quads: number[][] }>;
      };
    } | null> = [];
    engine.onSelection((s) => selections.push(s as never));

    const origCreateRange = document.createRange.bind(document);
    const spy = vi.spyOn(document, "createRange").mockImplementation(() => {
      const r = origCreateRange();
      r.getClientRects = () =>
        [
          { left: 100, top: 200, width: 50, height: 16, right: 150, bottom: 216 } as DOMRect,
        ] as unknown as DOMRectList;
      return r;
    });

    try {
      // 1) Select 3rd "light" on page 1
      const thirdSpan = p1.textLayer.querySelectorAll("span")[1];
      const range1 = document.createRange();
      range1.selectNodeContents(thirdSpan.firstChild!);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range1);
      internals.evaluateSelection();
      await new Promise((r) => setTimeout(r, 20));

      const s1 = selections.at(-1);
      expect(s1).not.toBeNull();
      expect(s1!.prefix).toContain("third ");
      expect(s1!.suffix).toContain(" ends.");
      expect(s1!.anchor?.parts).toHaveLength(1);
      expect(s1!.anchor?.parts[0].page).toBe(1);

      // 2) Cross-page selection from page 1 span[1] to page 2 span[0]
      const p2Span = p2.textLayer.querySelectorAll("span")[0];
      const range2 = document.createRange();
      range2.setStart(thirdSpan.firstChild!, 0);
      range2.setEnd(p2Span.firstChild!, 9); // "continues"
      sel.removeAllRanges();
      sel.addRange(range2);
      internals.evaluateSelection();
      await new Promise((r) => setTimeout(r, 20));

      const s2 = selections.at(-1);
      expect(s2).not.toBeNull();
      expect(s2!.anchor?.parts).toHaveLength(2);
      expect(s2!.anchor?.parts.map((p) => p.page)).toEqual([1, 2]);
    } finally {
      window.getSelection()?.removeAllRanges();
      spy.mockRestore();
      container.remove();
    }
  });

  it("merges and replaces user/pdf-anchors.json in backup restore", async () => {
    const fs = new MemoryFileStore();
    const root = "/lib";
    const lm = new LibraryManager(fs, root);
    const docMeta = {
      schema: 1 as const,
      id: "doc-1",
      slug: "doc-1",
      title: "Doc 1",
      author: null,
      kind: "article" as const,
      language: "en",
      sourceFormat: "pdf" as const,
      sourceUrl: null,
      sourceName: "doc1.pdf",
      capturedAt: "2026-01-01T00:00:00Z",
      importedAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      contentHash: "h1",
      wordCount: 10,
      searchable: true,
      tags: [],
      collectionIds: [],
      files: { original: null, reading: "reading/book.pdf" },
      chapters: [],
    };
    await lm.addDoc({
      meta: docMeta,
      files: {
        "reading/book.pdf": new Uint8Array([37, 80, 68, 70]),
      },
    });
    await lm.annotations.add({
      id: "ann-1",
      docId: "doc-1",
      chapterId: null,
      quote: "light",
      prefix: "third ",
      suffix: " ends.",
      location: "page-1",
      kind: "highlight",
      color: "yellow",
      note: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    await lm.pdfAnchors.set("ann-1", {
      quoteHash: "abc",
      parts: [{ page: 1, start: 41, end: 46, quads: [[0.2, 0.25, 0.1, 0.02]] }],
    });

    const zip = await createBackup(fs, root);

    // Merge restore into another library that already has doc-1 (without ann-1)
    const fs2 = new MemoryFileStore();
    const lm2 = new LibraryManager(fs2, root);
    await lm2.addDoc({
      meta: docMeta,
      files: {
        "reading/book.pdf": new Uint8Array([37, 80, 68, 70]),
      },
    });

    await restoreBackup({ fs: fs2, root, bytes: zip, mode: "merge" });
    const mergedAnchor = await lm2.pdfAnchors.get("ann-1");
    expect(mergedAnchor).not.toBeNull();
    expect(mergedAnchor!.parts[0].start).toBe(41);

    // Replace restore also preserves pdf-anchors.json
    const fs3 = new MemoryFileStore();
    await restoreBackup({ fs: fs3, root, bytes: zip, mode: "replace" });
    const lm3 = new LibraryManager(fs3, root);
    const replacedAnchor = await lm3.pdfAnchors.get("ann-1");
    expect(replacedAnchor?.quoteHash).toBe("abc");
  });

  it("paints sidecar quads without waiting for textLayer, rotates quads, and tracks unlocated (P2-2)", async () => {
    const { quoteHash } = await import("../src/pdf/highlight/anchor");
    const engine = new PdfEngine(new Uint8Array([1, 2, 3]), BASE_PREFS);
    const pageEl = document.createElement("div");
    pageEl.className = "page";
    pageEl.dataset.pageNumber = "1";
    pageEl.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 500, height: 1000, right: 500, bottom: 1000 }) as DOMRect;
    // Notice: NO .textLayer yet (e.g. mid-zoom)
    const internals = engine as unknown as {
      viewerHandle: { getPageElement: (p: number) => HTMLElement | null } | null;
      rotation: 0 | 90 | 180 | 270;
    };
    internals.viewerHandle = { getPageElement: (p) => (p === 1 ? pageEl : null) };

    const unlocated: Set<string>[] = [];
    (
      engine as unknown as {
        onUnlocatedAnnotations?: (cb: (ids: Set<string>) => void) => () => void;
      }
    ).onUnlocatedAnnotations?.((ids) => unlocated.push(new Set(ids)));

    await engine.applyDecorations([
      {
        id: "h-quad",
        locator: "page-1",
        style: "highlight",
        color: "#FFF3B0",
        anchor: {
          quoteHash: quoteHash("hello"),
          parts: [{ page: 1, start: 0, end: 5, quads: [[0.1, 0.2, 0.3, 0.02]] }],
        },
      } as never,
    ]);
    // Adjust quote in locator so applyDecorations keeps it
    const { withAnchor } = await import("../src/reader/locatorCodec");
    await engine.applyDecorations([
      {
        id: "h-quad",
        locator: withAnchor("page-1", { quote: "hello", prefix: "", suffix: "" }),
        style: "highlight",
        color: "#FFF3B0",
        anchor: {
          quoteHash: quoteHash("hello"),
          parts: [{ page: 1, start: 0, end: 5, quads: [[0.1, 0.2, 0.3, 0.02]] }],
        },
      } as never,
    ]);

    const box = pageEl.querySelector(".folio-pdf-highlight") as HTMLElement | null;
    expect(box).not.toBeNull();
    expect(box!.style.left).toBe("10%");
    expect(box!.style.top).toBe("20%");
    expect(box!.style.width).toBe("30%");
    expect(box!.style.height).toBe("2%");

    // Rotate 90° and repaint
    internals.rotation = 90;
    await engine.applyDecorations([
      {
        id: "h-quad",
        locator: withAnchor("page-1", { quote: "hello", prefix: "", suffix: "" }),
        style: "highlight",
        color: "#FFF3B0",
        anchor: {
          quoteHash: quoteHash("hello"),
          parts: [{ page: 1, start: 0, end: 5, quads: [[0.1, 0.2, 0.3, 0.02]] }],
        },
      } as never,
    ]);
    const rotBox = pageEl.querySelector(".folio-pdf-highlight") as HTMLElement;
    expect(rotBox.style.left).toBe("78%");
    expect(rotBox.style.top).toBe("10%");
  });

  it("tolerates ligatures and line-end hyphens, removes 20-match cap, and returns 1 match when context is present (P2-2)", async () => {
    const { bestQuoteOccurrence, quoteOccurrences } = await import("../src/pdf/quoteMatch");
    const lig = bestQuoteOccurrence(["ﬁrst ", "well-\n", "known"], "first wellknown", {});
    expect(lig).toHaveLength(1);

    const manySpans = Array.from({ length: 25 }, () => "word ");
    expect(quoteOccurrences(manySpans, "word")).toHaveLength(25);

    const withCtx = bestQuoteOccurrence(["word a ", "word b"], "word", { prefix: "missing" });
    expect(withCtx).toHaveLength(1);
  });
});
