// PDF ReaderEngine implementation (PDF plan §7). Thin glue: document state
// lives in PdfSession, canvas painting in PdfPageView, and everything above
// the seam talks to this class. pdf.js imports stay confined to
// src/pdf/pdfjsAdapter.ts (loaded lazily so engine creation stays sync).
import type {
  DecorationSpec,
  EngineOpenProgress,
  HighlightActivation,
  NoterefActivation,
  ReaderCapabilities,
  ReaderClickInfo,
  ReaderEngine,
  ReaderLocator,
  ReaderOpenTarget,
  SearchHit,
  SearchOptions,
  TextSelectionInfo,
  TocEntry,
} from "./ReaderEngine";
import type { ReadingPrefs } from "../model/types";
import { pdfToReadingPrefs, type PdfReaderPrefs, type PdfZoomPref } from "../model/formatPrefs";
import { resolveReaderTheme } from "./readerThemes";
import { hrefForPage, pageFromHref } from "../pdf/pdfLayout";
import { decodeLocation, MAX_DECORATION_ANCHOR_CHARS } from "./locatorCodec";
import { bestQuoteOccurrence, normalizeCopiedPdfText } from "../pdf/quoteMatch";
import {
  capturePageAnchorPart,
  quoteHash,
  rotateQuad,
  type PdfAnchorPart,
  type PdfHighlightAnchor,
} from "../pdf/highlight/anchor";
import { findPdfSearchHits } from "../pdf/pdfSearch";
import { noCopyFromPermissions } from "../pdf/permissions";
import type { PDFDocumentProxy, PdfViewerHandle } from "../pdf/pdfjsAdapter";

const POINTER_EMIT_INTERVAL_MS = 200;
const SELECTION_EMIT_DEBOUNCE_MS = 120;
/** One arrow-key line step in continuous mode (plan §7.3). */
const SCROLL_STEP_PX = 48;
const MAX_SEARCH_HITS = 200;
/** One wheel/trackpad gesture advances at most one spread row in paginated mode. */
const WHEEL_TURN_COOLDOWN_MS = 260;
/** Night-mode palette passed to pdf.js `pageColors` so vector text/fills
 *  recolor cleanly while embedded raster images stay natural (P4-5). */
const NIGHT_PAGE_COLORS = { background: "#14161a", foreground: "#e4e7ec" } as const;

interface PageDecoration {
  id: string;
  group: string;
  color: string;
  quote: string;
  /** context anchor, used to disambiguate repeated quotes on one page */
  context: { prefix: string; suffix: string };
  /** optional desktop-only sidecar anchor */
  anchor?: PdfHighlightAnchor;
  kind?: "highlight" | "note";
  note?: string | null;
  /** page-relative rects (0..1) of the painted highlight, for hit-testing */
  rects: { left: number; top: number; right: number; bottom: number }[];
}

export class PdfEngine implements ReaderEngine {
  capabilities?: ReaderCapabilities;

  private readingBytes: Uint8Array;
  private prefs: ReadingPrefs;
  private initial: ReaderOpenTarget | null;
  private systemDark = false;

  // pdf.js module handles (resolved lazily inside open())
  private opened: { doc: unknown; destroy(): Promise<void> } | null = null;
  private session: import("../pdf/pdfSession").PdfSession | null = null;
  private viewerHandle: PdfViewerHandle | null = null;

  private container: HTMLElement | null = null;
  private scrollEl: HTMLDivElement | null = null;
  private viewerEl: HTMLDivElement | null = null;
  private cleanupDom: (() => void) | null = null;
  private destroyed = false;

  private locatorCbs = new Set<(loc: ReaderLocator) => void>();
  private selectionCbs = new Set<(sel: TextSelectionInfo | null) => void>();
  private clickCbs = new Set<(info: ReaderClickInfo) => boolean>();
  private contextMenuCbs = new Set<(info: ReaderClickInfo) => boolean>();
  private pointerCbs = new Set<() => void>();
  private progressCbs = new Set<(fraction: number) => void>();
  private decorationCbs = new Set<(id: string, at?: { x: number; y: number }) => void>();
  private linkCbs = new Set<(href: string) => boolean>();
  private internalLinkCbs = new Set<(locator: string) => boolean>();
  private noterefCbs = new Set<(activation: NoterefActivation | null) => void>();
  private highlightCbs = new Set<(activation: HighlightActivation) => boolean>();
  private unlocatedCbs = new Set<(ids: Set<string>) => void>();
  private unlocatedIds = new Set<string>();
  private noticeCbs = new Set<(message: string) => void>();
  private zoomCbs = new Set<(zoom: PdfZoomPref) => void>();
  private tocCbs = new Set<(entries: TocEntry[]) => void>();
  private searchAbort: AbortController | null = null;
  private emptyTextPages = new Set<number>();
  private spacePanHeld = false;
  private lastPointerEmit = 0;
  private lastWheelTurn = 0;
  private panMode = false;
  private panStart: { x: number; y: number; left: number; top: number } | null = null;
  private pointerDownPos: { x: number; y: number } | null = null;
  private pointerSelecting = false;
  private zoomMode: PdfZoomPref = "fit-width";
  private coverFirst = false;
  private rotation: 0 | 90 | 180 | 270 = 0;
  private presentation: PdfReaderPrefs["presentation"] = "original";
  private pageSpacing = 16;
  private initialPdfPrefs: PdfReaderPrefs | null = null;
  private pendingInitialOffset: { page: number; offset: number } | null = null;
  private suppressPageChanging = false;
  private pendingAnchorScroll: {
    page: number;
    quote: string;
    prefix: string;
    suffix: string;
  } | null = null;
  private lastLocator: ReaderLocator | null = null;
  private selectionTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSelectionKey: string | null = null;
  /** Monotonic identity of the latest selection evaluation; an older async
   *  context lookup must not emit over a newer selection. */
  private selectionSeq = 0;

  /** Decorations painted on the text layer, keyed by group then page (§7.4).
   *  Search-active and annotation highlights must never clear each other. */
  private decorationsByGroup = new Map<string, Map<number, PageDecoration[]>>();
  /** Every page that has ever been painted, so removing a highlight can also
   *  clear stale rects on pages that are no longer in any decoration map. */
  private paintedPages = new Set<number>();

  constructor(
    readingBytes: Uint8Array,
    prefs: ReadingPrefs,
    initial: ReaderOpenTarget | null = null,
    initialPdfPrefs: PdfReaderPrefs | null = null,
    initialPageOffset: number | null = null,
  ) {
    // pdf.js transfers and detaches the buffer it is handed; the store may
    // still own these bytes for a retry, so always open on a copy.
    this.readingBytes = new Uint8Array(readingBytes);
    this.initialPdfPrefs = initialPdfPrefs;
    this.prefs = initialPdfPrefs ? pdfToReadingPrefs(initialPdfPrefs) : prefs;
    if (initialPdfPrefs) {
      this.zoomMode = initialPdfPrefs.zoom;
      this.rotation = initialPdfPrefs.rotation;
      this.presentation = initialPdfPrefs.presentation;
      this.coverFirst = initialPdfPrefs.coverFirst;
      this.pageSpacing = initialPdfPrefs.pageSpacing;
    }
    this.initial = initial;
    if (initialPageOffset !== null && Number.isFinite(initialPageOffset) && initialPageOffset > 0) {
      const targetPage = pageFromHref(initial?.location ?? "") ?? 1;
      this.pendingInitialOffset = {
        page: targetPage,
        offset: Math.min(1, Math.max(0, initialPageOffset)),
      };
    }
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    }
  }

  async open(
    container: HTMLElement,
    onProgress?: (progress: EngineOpenProgress) => void,
  ): Promise<void> {
    if (this.destroyed) return;
    this.container = container;

    const [{ openPdf, classifyPdfError, createPdfViewer }, { PdfSession }] = await Promise.all([
      import("../pdf/pdfjsAdapter"),
      import("../pdf/pdfSession"),
    ]);

    this.emitProgress(0.05);
    onProgress?.({ stage: "unpack", fraction: 0.05 });
    let opened: Awaited<ReturnType<typeof openPdf>>;
    try {
      opened = await openPdf(this.readingBytes, {
        onProgress: (fraction) => {
          if (fraction !== null) {
            this.emitProgress(fraction * 0.5);
            onProgress?.({ stage: "unpack", fraction: fraction * 0.5 });
          } else {
            onProgress?.({ stage: "unpack", fraction: null });
          }
        },
      });
    } catch (error) {
      const classified = classifyPdfError(error);
      if (classified) {
        throw new Error(classified.message, { cause: error });
      }
      throw error;
    }
    if (this.destroyed) {
      await opened.destroy();
      return;
    }
    this.opened = opened;
    this.emitProgress(0.5);
    onProgress?.({ stage: "prepare", fraction: 0.5 });

    const session = await PdfSession.open(
      opened.doc,
      this.prefs,
      (fraction) => {
        const total = 0.5 + fraction * 0.5;
        this.emitProgress(total);
        onProgress?.({ stage: "prepare", fraction: total });
      },
      { lazy: true },
    );
    if (this.destroyed) {
      await opened.destroy();
      return;
    }
    this.session = session;
    // D2: honour the document's own no-copy permission (reading never blocked).
    let noCopy = false;
    try {
      const perms = (await opened.doc.getPermissions()) as Set<number> | null;
      noCopy = noCopyFromPermissions(perms);
    } catch {
      /* unreadable permissions ⇒ treat as copyable */
    }
    this.capabilities = {
      format: "fixed",
      typography: false,
      zoom: true,
      flow: true,
      spread: true,
      pageCount: session.pageCount,
      noCopy,
    };

    // ---- DOM scaffold: scroll viewport + official PDFViewer ----
    const doc = container.ownerDocument;
    const scroll = doc.createElement("div");
    scroll.className = "folio-pdf-scroll";
    const viewerEl = doc.createElement("div");
    viewerEl.className = "pdfViewer";
    scroll.appendChild(viewerEl);
    container.appendChild(scroll);
    this.scrollEl = scroll;
    this.viewerEl = viewerEl;

    let resolvePagesInit!: () => void;
    const pagesInitPromise = new Promise<void>((resolve) => {
      resolvePagesInit = resolve;
    });

    const targetPage = session.pageFromTarget(this.initial) ?? 1;
    session.goToPage(targetPage);

    const decodedInitial = this.initial?.location
      ? decodeLocation(this.initial.location, MAX_DECORATION_ANCHOR_CHARS)
      : null;
    const initialAnchor = decodedInitial?.anchor ?? null;
    if (initialAnchor?.quote?.trim()) {
      this.pendingAnchorScroll = {
        page: targetPage,
        quote: initialAnchor.quote,
        prefix: initialAnchor.prefix ?? "",
        suffix: initialAnchor.suffix ?? "",
      };
      this.pendingInitialOffset = null;
    }

    this.suppressPageChanging = true;
    const viewerHandle = await createPdfViewer({
      container: scroll,
      viewer: viewerEl,
      doc: opened.doc,
      pageColors: this.presentation === "night" ? { ...NIGHT_PAGE_COLORS } : null,
      onPagesInit: () => {
        resolvePagesInit();
      },
      onPageChanging: (pageNumber) => {
        if (this.destroyed || !this.session || this.suppressPageChanging) return;
        this.session.goToPage(pageNumber);
        this.emitLocator();
      },
      onPageRendered: (pageNumber) => {
        if (this.destroyed) return;
        this.repaintPageDecorations(pageNumber);
        if (
          !this.pendingAnchorScroll &&
          this.pendingInitialOffset &&
          this.pendingInitialOffset.page === pageNumber
        ) {
          const pending = this.pendingInitialOffset;
          this.pendingInitialOffset = null;
          const pageEl = this.viewerHandle?.getPageElement(pageNumber);
          if (pageEl && this.scrollEl && pageEl.offsetHeight > 0) {
            this.scrollEl.scrollTop = pageEl.offsetTop + pending.offset * pageEl.offsetHeight;
          }
        }
      },
      onTextLayerRendered: (pageNumber) => {
        if (this.destroyed) return;
        const pageEl = this.viewerHandle?.getPageElement(pageNumber);
        if (pageEl) {
          const tl = pageEl.querySelector(".textLayer, .folio-pdf-textlayer");
          if ((tl?.textContent ?? "").trim().length === 0) {
            this.emptyTextPages.add(pageNumber);
          } else {
            this.emptyTextPages.delete(pageNumber);
          }
        }
        this.repaintPageDecorations(pageNumber);
        if (this.pendingAnchorScroll && this.pendingAnchorScroll.page === pageNumber) {
          const pending = this.pendingAnchorScroll;
          this.pendingAnchorScroll = null;
          this.scrollToAnchoredMatch(pending.page, pending.quote, pending.prefix, pending.suffix);
        }
      },
      onExternalLink: (url) => {
        for (const cb of this.linkCbs) {
          if (cb(url)) return;
        }
      },
      onInternalLink: (pageNumber) => {
        for (const cb of this.internalLinkCbs) cb(hrefForPage(pageNumber));
      },
    });
    if (this.destroyed) {
      viewerHandle.destroy();
      scroll.remove();
      await opened.destroy();
      return;
    }
    this.viewerHandle = viewerHandle;

    await pagesInitPromise;
    if (this.destroyed) return;

    if (this.initialPdfPrefs) {
      await this.applyPdfPrefs(this.initialPdfPrefs);
      await this.applyPrefs(pdfToReadingPrefs(this.initialPdfPrefs));
      this.applyScaleValue(this.initialPdfPrefs.zoom);
    } else {
      await this.applyPrefs(this.prefs);
    }
    this.suppressPageChanging = false;
    session.goToPage(targetPage);
    if (targetPage > 1) {
      viewerHandle.currentPageNumber = targetPage;
      viewerHandle.scrollPageIntoView(targetPage);
    }
    if (this.pendingAnchorScroll && this.pendingAnchorScroll.page === targetPage) {
      const pending = this.pendingAnchorScroll;
      if (this.scrollToAnchoredMatch(pending.page, pending.quote, pending.prefix, pending.suffix)) {
        this.pendingAnchorScroll = null;
      }
    }

    // ---- events ----
    const onWheel = (e: WheelEvent) => this.handleWheel(e);
    const onPointerMove = () => this.emitPointerActivity();
    const onPointerDown = (e: PointerEvent) => {
      this.emitPointerActivity();
      this.recordPointerDown(e);
      if (e.button === 0 && !this.panMode && !this.spacePanHeld) {
        this.pointerSelecting = true;
        this.emitSelection(null);
      }
    };
    const onPointerRelease = (e: PointerEvent) => {
      if (!this.pointerSelecting) return;
      this.pointerSelecting = false;
      const down = this.pointerDownPos;
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) {
        const sel = doc.getSelection?.();
        if (!sel || sel.isCollapsed || !sel.toString().trim()) {
          const pageEl = (e.target as HTMLElement | null)?.closest?.(
            ".page[data-page-number]",
          ) as HTMLElement | null;
          const pageNum = pageEl ? Number(pageEl.dataset.pageNumber) : NaN;
          if (Number.isFinite(pageNum) && this.emptyTextPages.has(pageNum)) {
            this.noticeCbs.forEach((cb) => cb("This page has no selectable text."));
          }
        }
      }
      this.scheduleSelection();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.code === "Space" || e.key === " ") && !e.repeat) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }
        this.spacePanHeld = true;
        this.scrollEl?.classList.add("folio-pdf--pan");
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.key === " ") {
        this.spacePanHeld = false;
        if (!this.panMode) this.scrollEl?.classList.remove("folio-pdf--pan");
      }
      if (!this.pointerSelecting) this.scheduleSelection();
    };
    const onWindowBlur = () => {
      this.spacePanHeld = false;
      if (!this.panMode) this.scrollEl?.classList.remove("folio-pdf--pan");
    };
    const onScrollSelection = () => {
      if (this.lastSelectionKey !== null && !this.pointerSelecting) {
        this.evaluateSelection();
      }
    };
    const onPanDown = (e: PointerEvent) => this.onPanDown(e);
    const onPanMove = (e: PointerEvent) => this.onPanMove(e);
    const onPanUp = () => this.onPanUp();
    const onClick = (e: MouseEvent) => this.handleClick(e);
    const onContextMenu = (e: MouseEvent) => this.handleContextMenu(e);
    const onSelectionChange = () => this.scheduleSelection();
    const onCopy = (e: ClipboardEvent) => this.handleCopyEvent(e);
    scroll.addEventListener("wheel", onWheel, { passive: false });
    scroll.addEventListener("scroll", onScrollSelection, { passive: true });
    scroll.addEventListener("pointermove", onPointerMove, { passive: true });
    scroll.addEventListener("pointerdown", onPointerDown, { passive: true });
    scroll.addEventListener("pointerdown", onPanDown);
    scroll.addEventListener("pointermove", onPanMove);
    scroll.addEventListener("pointerup", onPanUp);
    scroll.addEventListener("pointercancel", onPanUp);
    doc.addEventListener("pointerup", onPointerRelease);
    doc.addEventListener("pointercancel", onPointerRelease);
    doc.addEventListener("keydown", onKeyDown);
    doc.addEventListener("keyup", onKeyUp);
    doc.defaultView?.addEventListener("blur", onWindowBlur);
    viewerEl.addEventListener("click", onClick);
    viewerEl.addEventListener("contextmenu", onContextMenu);
    doc.addEventListener("selectionchange", onSelectionChange);
    doc.addEventListener("copy", onCopy);
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => this.handleResize()) : null;
    if (ro) ro.observe(scroll);
    this.cleanupDom = () => {
      scroll.removeEventListener("wheel", onWheel);
      scroll.removeEventListener("scroll", onScrollSelection);
      scroll.removeEventListener("pointermove", onPointerMove);
      scroll.removeEventListener("pointerdown", onPanDown);
      scroll.removeEventListener("pointermove", onPanMove);
      scroll.removeEventListener("pointerup", onPanUp);
      scroll.removeEventListener("pointercancel", onPanUp);
      scroll.removeEventListener("pointerdown", onPointerDown);
      doc.removeEventListener("pointerup", onPointerRelease);
      doc.removeEventListener("pointercancel", onPointerRelease);
      doc.removeEventListener("keydown", onKeyDown);
      doc.removeEventListener("keyup", onKeyUp);
      doc.defaultView?.removeEventListener("blur", onWindowBlur);
      viewerEl.removeEventListener("click", onClick);
      viewerEl.removeEventListener("contextmenu", onContextMenu);
      doc.removeEventListener("selectionchange", onSelectionChange);
      doc.removeEventListener("copy", onCopy);
      if (this.selectionTimer) clearTimeout(this.selectionTimer);
      this.selectionTimer = null;
      ro?.disconnect();
    };

    this.emitLocator();
    this.emitProgress(1);
    onProgress?.({ stage: "prepare", fraction: 1 });

    // Build outline & page labels after first paint so large PDFs open fast.
    void session
      .loadOutlineAndLabels()
      .then((entries) => {
        if (this.destroyed) return;
        this.tocCbs.forEach((cb) => cb(entries));
        this.emitLocator();
      })
      .catch(() => {});
  }

  // ---- geometry -----------------------------------------------------------

  private handleResize(): void {
    if (this.destroyed) return;
    this.viewerHandle?.update();
    this.applyViewerModes();
    if (this.zoomMode === "fit-text") {
      void this.applyFitTextZoom();
    }
  }

  private onPanDown(e: PointerEvent): void {
    const middleButton = e.button === 1;
    const primaryPan = e.button === 0 && (this.panMode || this.spacePanHeld);
    if (!this.scrollEl || (!middleButton && !primaryPan)) return;
    e.preventDefault();
    this.panStart = {
      x: e.clientX,
      y: e.clientY,
      left: this.scrollEl.scrollLeft,
      top: this.scrollEl.scrollTop,
    };
    try {
      this.scrollEl.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
    this.scrollEl.classList.add("is-panning");
  }

  private onPanMove(e: PointerEvent): void {
    if (!this.panStart || !this.scrollEl) return;
    this.scrollEl.scrollLeft = this.panStart.left - (e.clientX - this.panStart.x);
    this.scrollEl.scrollTop = this.panStart.top - (e.clientY - this.panStart.y);
  }

  private onPanUp(): void {
    this.panStart = null;
    this.scrollEl?.classList.remove("is-panning");
  }

  /** Paginated mode is a real page-turning surface: a wheel/trackpad gesture
   *  moves one spread row instead of free-scrolling. Ctrl/Meta (browser zoom)
   *  and horizontal gestures are left alone. Continuous mode keeps native
   *  scrolling in `onScroll`. */
  private handleWheel(e: WheelEvent): void {
    const scroll = this.scrollEl;
    if (!scroll) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (!this.viewerHandle || Math.abs(e.deltaY) < 0.5) return;
      const current = this.viewerHandle.currentScale || 1;
      const step = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const clamped = Math.min(4, Math.max(0.25, current * step));
      const factor = clamped / current;
      if (Math.abs(factor - 1) > 0.001) {
        this.viewerHandle.updateScale({
          scaleFactor: factor,
          origin: [e.clientX, e.clientY],
        });
        this.zoomMode = Math.round(clamped * 1000) / 1000;
        this.emitLocator();
      }
      return;
    }
    if (this.prefs.flow !== "paginated") return;
    if (Math.abs(e.deltaY) < 1) return;
    const atTop = scroll.scrollTop <= 2;
    const atBottom = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2;
    if (e.deltaY > 0 && !atBottom) return;
    if (e.deltaY < 0 && !atTop) return;
    e.preventDefault();
    const now = Date.now();
    if (now - this.lastWheelTurn < WHEEL_TURN_COOLDOWN_MS) return;
    this.lastWheelTurn = now;
    void (e.deltaY > 0 ? this.goForward() : this.goBackward());
  }

  // ---- locator emission ----------------------------------------------------

  private emitLocator(): void {
    const session = this.session;
    if (!session) return;
    const loc = session.locator(hrefForPage(session.page));
    this.lastLocator = loc;
    this.locatorCbs.forEach((cb) => cb(loc));
  }

  private emitProgress(fraction: number): void {
    this.progressCbs.forEach((cb) => cb(fraction));
  }

  private emitPointerActivity(): void {
    const now = Date.now();
    if (now - this.lastPointerEmit < POINTER_EMIT_INTERVAL_MS) return;
    this.lastPointerEmit = now;
    this.pointerCbs.forEach((cb) => cb());
  }

  private clickInfo(e: MouseEvent): ReaderClickInfo {
    const container = this.container!;
    const rect = container.getBoundingClientRect();
    const target = e.target as HTMLElement | null;
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      interactive: !!target?.closest("a, button, [role='button']"),
      defaultPrevented: e.defaultPrevented,
    };
  }

  private recordPointerDown(e: PointerEvent): void {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  }

  private handleClick(e: MouseEvent): void {
    const sel = this.container?.ownerDocument.getSelection();
    const down = this.pointerDownPos;
    this.pointerDownPos = null;
    if ((sel && !sel.isCollapsed) || e.detail > 1) return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
    // Decoration / highlight hits take priority (R5 popover hook, §7.4).
    if ((this.highlightCbs.size > 0 || this.decorationCbs.size > 0) && this.emitDecorationHit(e)) {
      e.preventDefault();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest?.(".textLayer span, .folio-pdf-textlayer span")) return;
    if (this.clickCbs.size === 0) return;
    const info = this.clickInfo(e);
    for (const cb of this.clickCbs) {
      if (cb(info)) {
        e.preventDefault();
        return;
      }
    }
  }

  private handleContextMenu(e: MouseEvent): void {
    if (this.contextMenuCbs.size === 0) return;
    const info = this.clickInfo(e);
    for (const cb of this.contextMenuCbs) {
      if (cb(info)) {
        e.preventDefault();
        return;
      }
    }
  }

  // ---- selection (§7.4) ------------------------------------------------------

  private scheduleSelection(): void {
    if (this.destroyed || this.pointerSelecting) return;
    if (this.selectionTimer) clearTimeout(this.selectionTimer);
    this.selectionTimer = setTimeout(() => {
      this.selectionTimer = null;
      this.evaluateSelection();
    }, SELECTION_EMIT_DEBOUNCE_MS);
  }

  /** Build a TextSelectionInfo from the live DOM selection when it sits on a
   *  PDF text layer; collapse → null (deselect). Quote + context are the
   *  authoritative anchor (like EPUB); location is the "page-N" hint. */
  private evaluateSelection(): void {
    if (this.destroyed || !this.container || this.selectionCbs.size === 0) return;
    const seq = ++this.selectionSeq;
    const doc = this.container.ownerDocument;
    const sel = doc.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      this.emitSelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const startNodeEl =
      range.startContainer.nodeType === 1
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const endNodeEl =
      range.endContainer.nodeType === 1
        ? (range.endContainer as HTMLElement)
        : range.endContainer.parentElement;
    const startPageEl = startNodeEl?.closest?.(
      ".page[data-page-number], .folio-pdf-pagebox",
    ) as HTMLElement | null;
    const endPageEl = endNodeEl?.closest?.(
      ".page[data-page-number], .folio-pdf-pagebox",
    ) as HTMLElement | null;
    if (!startPageEl) {
      this.emitSelection(null);
      return;
    }
    const rawQuote = sel.toString();
    const quote = normalizeCopiedPdfText(rawQuote).replace(/\s+/g, " ").trim();
    if (!quote) {
      this.emitSelection(null);
      return;
    }
    const startPage = Number(startPageEl.dataset.pageNumber ?? startPageEl.dataset.page);
    const endPage = endPageEl
      ? Number(endPageEl.dataset.pageNumber ?? endPageEl.dataset.page)
      : startPage;
    if (!Number.isFinite(startPage) || !Number.isFinite(endPage)) {
      this.emitSelection(null);
      return;
    }
    const firstPage = Math.min(startPage, endPage);
    const lastPage = Math.max(startPage, endPage);

    // Toolbar rect: viewport coords of the selection's bounding box, like
    // the Readium engine's selection info.
    const rects = range.getClientRects?.() ?? [];
    let top = Infinity;
    let left = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const r of rects) {
      top = Math.min(top, r.top);
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    if (!Number.isFinite(top)) {
      const box = range.getBoundingClientRect();
      top = box.top;
      left = box.left;
      right = box.right;
      bottom = box.bottom;
    }
    if (this.scrollEl) {
      const sr = this.scrollEl.getBoundingClientRect();
      if (sr.height > 0 && (bottom < sr.top || top > sr.bottom)) {
        this.emitSelection(null);
        return;
      }
    }

    const clonedRange = range.cloneRange();
    const rootEl = this.viewerEl ?? this.container;
    const pageEls = new Map<number, HTMLElement>();
    for (let p = firstPage; p <= lastPage; p++) {
      const el =
        this.viewerHandle?.getPageElement(p) ??
        (rootEl.querySelector(
          `.page[data-page-number="${p}"], .folio-pdf-pagebox[data-page="${p}"]`,
        ) as HTMLElement | null);
      if (el) pageEls.set(p, el);
    }

    void (async () => {
      try {
        const parts: PdfAnchorPart[] = [];
        let firstPrefix = "";
        let lastSuffix = "";
        for (let p = firstPage; p <= lastPage; p++) {
          const el = pageEls.get(p);
          if (!el) continue;
          const canonical =
            (await this.session?.canonicalPageText?.(p)) ?? (await this.session?.pageText(p)) ?? "";
          if (seq !== this.selectionSeq || this.destroyed) return;
          const captured = capturePageAnchorPart(p, el, clonedRange, canonical, this.rotation);
          if (!captured) continue;
          if (parts.length === 0) firstPrefix = captured.prefix;
          lastSuffix = captured.suffix;
          parts.push(captured.part);
        }
        clonedRange.detach?.();
        if (seq !== this.selectionSeq || this.destroyed) return;
        const info: TextSelectionInfo = {
          quote,
          prefix: firstPrefix,
          suffix: lastSuffix,
          location: hrefForPage(firstPage),
          chapterId: null,
          rect: { top, left, bottom, right },
          ...(parts.length > 0 ? { anchor: { quoteHash: quoteHash(quote), parts } } : {}),
        };
        this.emitSelection(info);
      } catch {
        clonedRange.detach?.();
        if (seq !== this.selectionSeq || this.destroyed) return;
        this.emitSelection({
          quote,
          prefix: "",
          suffix: "",
          location: hrefForPage(firstPage),
          chapterId: null,
          rect: { top, left, bottom, right },
        });
      }
    })();
  }

  private emitSelection(info: TextSelectionInfo | null): void {
    const key = info
      ? `${info.location}:${info.quote}:${info.prefix}:${info.suffix}:${info.rect.top.toFixed(1)}:${info.rect.left.toFixed(1)}`
      : null;
    if (key === this.lastSelectionKey) return;
    this.lastSelectionKey = key;
    this.selectionCbs.forEach((cb) => cb(info));
  }

  /** D2: block native copy of a no-copy document (Copy button and
   *  Share-as-image are gated separately at the UI level); otherwise normalize
   *  wrapped lines and line-end hyphens while preserving paragraphs. */
  private handleCopyEvent(e: ClipboardEvent): void {
    const sel = this.container?.ownerDocument.getSelection?.();
    if (!sel || sel.isCollapsed) return;
    const anchor =
      sel.anchorNode?.nodeType === 1
        ? (sel.anchorNode as HTMLElement)
        : sel.anchorNode?.parentElement;
    if (!anchor?.closest?.(".pdfViewer, .folio-pdf-content")) return;
    if (this.capabilities?.noCopy) {
      e.preventDefault();
      e.clipboardData?.setData("text/plain", "");
      return;
    }
    if (e.clipboardData) {
      e.preventDefault();
      e.clipboardData.setData("text/plain", normalizeCopiedPdfText(sel.toString()));
    }
  }

  // ---- decorations (§7.4, R5) --------------------------------------------------

  async applyDecorations(specs: DecorationSpec[], group = "highlights"): Promise<void> {
    const byPage = new Map<number, PageDecoration[]>();
    const activeHighlightIds = new Set<string>();
    for (const spec of specs) {
      if (spec.style !== "highlight") continue;
      // Locators arrive as "page-N" possibly with the EPUB-style anchor
      // query (decorationsFor() merges quote/prefix/suffix into it).
      const loc = decodeLocation(spec.locator, MAX_DECORATION_ANCHOR_CHARS);
      const fallbackPage = loc ? pageFromHref(loc.href) : null;
      const quote = loc?.anchor?.quote?.trim();
      if (fallbackPage === null || !quote) continue;
      if (group === "highlights") activeHighlightIds.add(spec.id);
      const anchorPages =
        spec.anchor && spec.anchor.parts.length > 0
          ? Array.from(new Set(spec.anchor.parts.map((part) => part.page)))
          : [fallbackPage];
      for (const page of anchorPages) {
        const list = byPage.get(page) ?? [];
        list.push({
          id: spec.id,
          group,
          color: spec.color,
          quote,
          context: {
            prefix: loc?.anchor?.prefix ?? "",
            suffix: loc?.anchor?.suffix ?? "",
          },
          ...(spec.anchor ? { anchor: spec.anchor } : {}),
          ...(spec.kind ? { kind: spec.kind } : {}),
          ...(spec.note !== undefined ? { note: spec.note } : {}),
          rects: [],
        });
        byPage.set(page, list);
      }
    }
    if (group === "highlights") {
      let pruned = false;
      for (const id of Array.from(this.unlocatedIds)) {
        if (!activeHighlightIds.has(id)) {
          this.unlocatedIds.delete(id);
          pruned = true;
        }
      }
      if (pruned) this.emitUnlocated();
    }
    // Replace only this group's decorations (annotations vs search-active).
    this.decorationsByGroup.set(group, byPage);
    // Repaint every page that had paint before, including pages whose last
    // highlight was just removed — otherwise their rects linger on screen.
    const pages = new Set<number>(this.paintedPages);
    for (const map of this.decorationsByGroup.values()) {
      for (const page of map.keys()) pages.add(page);
    }
    for (const page of pages) this.repaintPageDecorations(page);
  }

  onUnlocatedAnnotations(cb: (ids: Set<string>) => void): () => void {
    this.unlocatedCbs.add(cb);
    cb(new Set(this.unlocatedIds));
    return () => this.unlocatedCbs.delete(cb);
  }

  onNotice(cb: (message: string) => void): () => void {
    this.noticeCbs.add(cb);
    return () => this.noticeCbs.delete(cb);
  }

  private emitUnlocated(): void {
    const snapshot = new Set(this.unlocatedIds);
    this.unlocatedCbs.forEach((cb) => cb(snapshot));
  }

  private allDecorationsFor(page: number): PageDecoration[] {
    const out: PageDecoration[] = [];
    for (const map of this.decorationsByGroup.values()) {
      const entries = map.get(page);
      if (entries) out.push(...entries);
    }
    return out;
  }

  onDecorationClick(cb: (id: string, at?: { x: number; y: number }) => void): () => void {
    this.decorationCbs.add(cb);
    return () => this.decorationCbs.delete(cb);
  }

  /** Hit-test one click against the painted highlight rects (R5). The callback
   *  receives the click position in engine-container coordinates (the space
   *  ReaderScreen's fixed-position popovers are anchored in). */
  private emitDecorationHit(e: MouseEvent): boolean {
    const target = e.target as HTMLElement | null;
    const pageEl = target?.closest?.(
      ".page[data-page-number], .folio-pdf-pagebox",
    ) as HTMLElement | null;
    if (!pageEl) return false;
    const page = Number(pageEl.dataset.pageNumber ?? pageEl.dataset.page);
    const entries = this.allDecorationsFor(page);
    if (entries.length === 0) return false;
    const boxRect = pageEl.getBoundingClientRect();
    if (boxRect.width <= 0 || boxRect.height <= 0) return false;
    const px = (e.clientX - boxRect.left) / boxRect.width;
    const py = (e.clientY - boxRect.top) / boxRect.height;
    for (const entry of entries) {
      for (const r of entry.rects) {
        if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) {
          const containerRect = this.container?.getBoundingClientRect();
          const x = containerRect ? e.clientX - containerRect.left : e.clientX;
          const y = containerRect ? e.clientY - containerRect.top : e.clientY;
          let handled = false;
          for (const cb of this.highlightCbs) {
            if (cb({ id: entry.id, group: entry.group, x, y })) handled = true;
          }
          if (!handled) {
            const at = containerRect ? { x, y } : undefined;
            this.decorationCbs.forEach((cb) => cb(entry.id, at));
          }
          return true;
        }
      }
    }
    return false;
  }

  /** Paint one page's highlights from sidecar quads when valid, or by matching
   *  each quote against the page's text-layer spans. */
  private repaintPageDecorations(page: number): void {
    const pageEl = this.viewerHandle?.getPageElement(page);
    const entries = this.allDecorationsFor(page);
    if (!pageEl) return;
    const doc = pageEl.ownerDocument;
    const textLayer = pageEl.querySelector(
      ".textLayer, .folio-pdf-textlayer",
    ) as HTMLElement | null;
    let decorEl = pageEl.querySelector(".folio-pdf-decorations") as HTMLElement | null;
    if (!decorEl) {
      decorEl = doc.createElement("div");
      decorEl.className = "folio-pdf-decorations";
      if (textLayer && textLayer.parentElement === pageEl) {
        pageEl.insertBefore(decorEl, textLayer);
      } else {
        pageEl.appendChild(decorEl);
      }
    }
    decorEl.replaceChildren();
    for (const entry of entries) entry.rects = [];
    this.paintedPages.add(page);
    if (entries.length === 0) return;

    const nodes = textLayer
      ? (Array.from(textLayer.querySelectorAll("span, br")) as HTMLElement[])
      : [];
    const spanTexts = nodes.map((el) => (el.tagName === "BR" ? "\n" : (el.textContent ?? "")));
    const decorRect = textLayer && nodes.length > 0 ? decorEl.getBoundingClientRect() : null;
    let unlocatedChanged = false;

    const appendBox = (
      entry: PageDecoration,
      leftPct: number,
      topPct: number,
      widthPct: number,
      heightPct: number,
    ) => {
      const div = doc.createElement("div");
      div.className = "folio-pdf-highlight";
      div.style.left = `${Number((leftPct * 100).toFixed(4))}%`;
      div.style.top = `${Number((topPct * 100).toFixed(4))}%`;
      div.style.width = `${Number((widthPct * 100).toFixed(4))}%`;
      div.style.height = `${Number((heightPct * 100).toFixed(4))}%`;
      div.style.backgroundColor = entry.color;
      decorEl.appendChild(div);
      entry.rects.push({
        left: leftPct,
        top: topPct,
        right: leftPct + widthPct,
        bottom: topPct + heightPct,
      });
    };

    for (const entry of entries) {
      let painted = false;

      // 1. Prefer sidecar quads when quoteHash matches (no textLayer required).
      if (entry.anchor && entry.anchor.quoteHash === quoteHash(entry.quote)) {
        const part = entry.anchor.parts.find((p) => p.page === page);
        if (part && part.quads.length > 0) {
          for (const q of part.quads) {
            const rq = rotateQuad(q, this.rotation);
            appendBox(entry, rq[0], rq[1], rq[2], rq[3]);
          }
          painted = true;
        }
      }

      // 2. Fallback: quote search in rendered text layer (without the 20-match cap).
      if (
        !painted &&
        nodes.length > 0 &&
        decorRect &&
        decorRect.width > 0 &&
        decorRect.height > 0
      ) {
        const matches = bestQuoteOccurrence(spanTexts, entry.quote, entry.context);
        for (const match of matches) {
          const startNode = textNodeFor(nodes[match.startSpan]);
          const endNode = textNodeFor(nodes[match.endSpan]);
          if (!startNode || !endNode) continue;
          const range = doc.createRange();
          try {
            range.setStart(startNode, match.startOffset);
            range.setEnd(endNode, match.endOffset + 1);
          } catch {
            continue; // offsets drifted (text re-attached mid-paint)
          }
          const merged = mergeLineRects(Array.from(range.getClientRects()));
          for (const r of merged) {
            const leftPct = (r.left - decorRect.left) / decorRect.width;
            const topPct = (r.top - decorRect.top) / decorRect.height;
            const widthPct = r.width / decorRect.width;
            const heightPct = r.height / decorRect.height;
            appendBox(entry, leftPct, topPct, widthPct, heightPct);
          }
          range.detach?.();
          if (merged.length > 0) painted = true;
        }
      }

      if (entry.rects.length > 0 && (entry.kind === "note" || Boolean(entry.note))) {
        const first = entry.rects[0];
        const marker = doc.createElement("button");
        marker.type = "button";
        marker.className = "folio-pdf-note-marker";
        marker.style.top = `${Number((first.top * 100).toFixed(4))}%`;
        marker.style.left = `${Number((Math.max(0.025, first.left) * 100).toFixed(4))}%`;
        marker.style.setProperty("--folio-note-color", entry.color);
        const preview = (entry.note ?? "").trim();
        marker.title = preview || "Note";
        marker.setAttribute("aria-label", preview ? `Note: ${preview}` : "View note");
        if (preview) {
          marker.dataset.preview = preview.length > 140 ? `${preview.slice(0, 137)}...` : preview;
        }
        marker.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const btnRect = marker.getBoundingClientRect();
          const containerRect = this.container?.getBoundingClientRect();
          const x = containerRect
            ? btnRect.left + btnRect.width / 2 - containerRect.left
            : btnRect.left + btnRect.width / 2;
          const y = containerRect ? btnRect.bottom - containerRect.top : btnRect.bottom;
          this.highlightCbs.forEach((cb) => cb({ id: entry.id, group: entry.group, x, y }));
        });
        decorEl.appendChild(marker);
      }

      if (entry.group === "highlights") {
        if (painted) {
          if (this.unlocatedIds.delete(entry.id)) unlocatedChanged = true;
        } else if (nodes.length > 0) {
          if (!this.unlocatedIds.has(entry.id)) {
            this.unlocatedIds.add(entry.id);
            unlocatedChanged = true;
          }
        }
      }
    }

    if (unlocatedChanged) this.emitUnlocated();
  }

  // ---- in-book search (§7.6) ---------------------------------------------------

  async search(query: string, options?: SearchOptions): Promise<SearchHit[]> {
    const session = this.session;
    if (!session || !query.trim()) return [];
    this.searchAbort?.abort();
    const ac = new AbortController();
    this.searchAbort = ac;
    if (options?.signal) {
      if (options.signal.aborted) ac.abort();
      else options.signal.addEventListener("abort", () => ac.abort(), { once: true });
    }
    const out: SearchHit[] = [];
    for (let p = 1; p <= session.pageCount; p++) {
      if (ac.signal.aborted || this.destroyed || out.length >= MAX_SEARCH_HITS) break;
      let text = "";
      try {
        text = await session.pageText(p);
      } catch {
        /* unreadable page text just yields no hits */
      }
      if (ac.signal.aborted || this.destroyed) break;
      const remaining = MAX_SEARCH_HITS - out.length;
      const pageHits = findPdfSearchHits(
        [
          {
            page: p,
            text,
            title: session.sectionTitleFor(p) ?? session.pageLabel(p),
          },
        ],
        query,
        remaining,
      );
      if (pageHits.length > 0) {
        for (const hit of pageHits) {
          out.push({
            chapterTitle: hit.chapterTitle,
            snippet: hit.snippet,
            locator: hit.locator,
            anchor: hit.anchor,
          });
        }
        options?.onProgress?.([...out], p, session.pageCount);
      } else if (p % 15 === 0 || p === session.pageCount) {
        options?.onProgress?.([...out], p, session.pageCount);
      }
    }
    if (this.searchAbort === ac) this.searchAbort = null;
    return out;
  }

  async goAnchored(quote: string, prefix: string, suffix: string): Promise<boolean> {
    if (!this.viewerHandle || !this.scrollEl || !quote.trim()) return false;
    const page = this.session?.page ?? this.viewerHandle.currentPageNumber ?? 1;
    if (this.scrollToAnchoredMatch(page, quote, prefix, suffix)) {
      this.pendingAnchorScroll = null;
      return true;
    }
    this.pendingAnchorScroll = { page, quote, prefix, suffix };
    return true;
  }

  private scrollToAnchoredMatch(
    page: number,
    quote: string,
    prefix: string,
    suffix: string,
  ): boolean {
    const scroll = this.scrollEl;
    const pageEl = this.viewerHandle?.getPageElement(page);
    if (!scroll || !pageEl) return false;
    const textLayer = pageEl.querySelector(
      ".textLayer, .folio-pdf-textlayer",
    ) as HTMLElement | null;
    if (!textLayer) return false;
    const nodes = Array.from(textLayer.querySelectorAll("span, br")) as HTMLElement[];
    if (nodes.length === 0) return false;
    const spanTexts = nodes.map((el) => (el.tagName === "BR" ? "\n" : (el.textContent ?? "")));
    const matches = bestQuoteOccurrence(spanTexts, quote, { prefix, suffix });
    if (matches.length === 0) return false;
    const match = matches[0];
    const startNode = textNodeFor(nodes[match.startSpan]);
    const endNode = textNodeFor(nodes[match.endSpan]);
    if (!startNode || !endNode) return false;
    const doc = pageEl.ownerDocument;
    const range = doc.createRange();
    try {
      range.setStart(startNode, match.startOffset);
      range.setEnd(endNode, match.endOffset + 1);
    } catch {
      return false;
    }
    const rect = range.getBoundingClientRect();
    range.detach?.();
    if (rect.width <= 0 && rect.height <= 0) return false;
    const scrollRect = scroll.getBoundingClientRect();
    scroll.scrollTop += rect.top - scrollRect.top - scrollRect.height / 2 + rect.height / 2;
    return true;
  }

  // ---- ReaderEngine seam ----------------------------------------------------

  async go(locator: string | { percent: number }): Promise<boolean> {
    const session = this.session;
    if (!session || !this.scrollEl) return false;
    if (typeof locator === "string") {
      const page = pageFromHref(locator);
      if (page === null) return false;
      return this.jumpToPage(page);
    }
    session.goToProgression(locator.percent / 100);
    return this.jumpToPage(session.page);
  }

  private jumpToPage(page: number): boolean {
    const session = this.session;
    if (!session || !this.viewerHandle) return false;
    session.goToPage(page);
    this.viewerHandle.currentPageNumber = session.page;
    this.emitLocator();
    return true;
  }

  async goForward(): Promise<boolean> {
    if (!this.viewerHandle) return false;
    return this.viewerHandle.nextPage();
  }

  async goBackward(): Promise<boolean> {
    if (!this.viewerHandle) return false;
    return this.viewerHandle.previousPage();
  }

  async scrollStep(direction: 1 | -1, viewFraction?: number): Promise<boolean> {
    const scroll = this.scrollEl;
    if (!scroll) return false;
    const step =
      typeof viewFraction === "number" && viewFraction > 0
        ? Math.round((scroll.clientHeight || 600) * viewFraction)
        : SCROLL_STEP_PX;
    const before = scroll.scrollTop;
    scroll.scrollTop = before + direction * step;
    return scroll.scrollTop !== before;
  }

  currentLocator(): ReaderLocator | null {
    return this.lastLocator;
  }

  totalProgression(): number | null {
    return this.session ? this.session.progression() : null;
  }

  pageInfo(): { page: number; pageCount: number; label?: string } | null {
    const session = this.session;
    if (!session) return null;
    return {
      page: session.page,
      pageCount: session.pageCount,
      label: session.pageLabel(session.page),
    };
  }

  toc(): TocEntry[] {
    return this.session ? this.session.toc : [];
  }

  /** Chapter ticks (R11) from the outline: percent = page position. Entries
   *  whose href is not a page locator are skipped (the screen matches them
   *  against doc.meta.chapters anyway). */
  chapterMarks(): { href: string; percent: number }[] {
    const session = this.session;
    if (!session || session.pageCount === 0) return [];
    const out: { href: string; percent: number }[] = [];
    for (const entry of session.toc) {
      const page = pageFromHref(entry.href);
      if (page === null) continue;
      out.push({ href: entry.href, percent: ((page - 1) / session.pageCount) * 100 });
    }
    return out;
  }

  /** OS dark-mode flip (R9). PDF highlight/search colours are supplied per
   *  decoration spec by the host, so recording the flag (used at open) is
   *  sufficient; a re-open repaints with the resolved colours. */
  async setSystemDark(dark: boolean): Promise<void> {
    this.systemDark = dark;
  }

  onInternalLink(cb: (locator: string) => boolean): () => void {
    this.internalLinkCbs.add(cb);
    return () => this.internalLinkCbs.delete(cb);
  }

  onNoteref(cb: (activation: NoterefActivation | null) => void): () => void {
    // PDFs have no noterefs; the hook's callback is simply never fired.
    this.noterefCbs.add(cb);
    return () => this.noterefCbs.delete(cb);
  }

  onHighlightActivated(cb: (activation: HighlightActivation) => boolean): () => void {
    this.highlightCbs.add(cb);
    return () => this.highlightCbs.delete(cb);
  }

  onSelection(cb: (sel: TextSelectionInfo | null) => void): () => void {
    this.selectionCbs.add(cb);
    return () => this.selectionCbs.delete(cb);
  }

  clearSelection(): void {
    if (typeof window !== "undefined") window.getSelection()?.removeAllRanges();
  }

  onLink(cb: (href: string) => boolean): () => void {
    // External URI links flow here (§12 hardening); internal GoTo links
    // navigate directly and never emit.
    this.linkCbs.add(cb);
    return () => this.linkCbs.delete(cb);
  }

  onClick(cb: (info: ReaderClickInfo) => boolean): () => void {
    this.clickCbs.add(cb);
    return () => this.clickCbs.delete(cb);
  }

  onContextMenu(cb: (info: ReaderClickInfo) => boolean): () => void {
    this.contextMenuCbs.add(cb);
    return () => this.contextMenuCbs.delete(cb);
  }

  onPointerActivity(cb: () => void): () => void {
    this.pointerCbs.add(cb);
    return () => this.pointerCbs.delete(cb);
  }

  onLocator(cb: (loc: ReaderLocator) => void): () => void {
    this.locatorCbs.add(cb);
    return () => this.locatorCbs.delete(cb);
  }

  onProgress(cb: (fraction: number) => void): () => void {
    this.progressCbs.add(cb);
    return () => this.progressCbs.delete(cb);
  }

  onZoomChange(cb: (zoom: PdfZoomPref) => void): () => void {
    this.zoomCbs.add(cb);
    return () => this.zoomCbs.delete(cb);
  }

  onTocChange(cb: (entries: TocEntry[]) => void): () => void {
    this.tocCbs.add(cb);
    return () => this.tocCbs.delete(cb);
  }

  // ---- zoom ------------------------------------------------------------------

  getIntraPagePosition(): { page: number; offset: number } | null {
    const page = this.viewerHandle?.currentPageNumber ?? this.session?.page;
    if (!page || !this.scrollEl) return null;
    const pageEl = this.viewerHandle?.getPageElement(page);
    if (!pageEl || pageEl.offsetHeight <= 0) return { page, offset: 0 };
    const raw = (this.scrollEl.scrollTop - pageEl.offsetTop) / pageEl.offsetHeight;
    return { page, offset: Math.min(1, Math.max(0, Number(raw.toFixed(4)))) };
  }

  private async applyFitTextZoom(): Promise<void> {
    const doc = this.opened?.doc as PDFDocumentProxy | undefined;
    const handle = this.viewerHandle;
    const scroll = this.scrollEl;
    if (!doc || !handle || !scroll) return;
    const pageNum = handle.currentPageNumber || this.session?.page || 1;
    try {
      const page = await doc.getPage(pageNum);
      const totalRot = ((page.rotate ?? 0) + this.rotation) % 360;
      const vp = page.getViewport({ scale: 1, rotation: totalRot });
      const content = await page.getTextContent();
      let minX = Infinity;
      let maxX = -Infinity;
      for (const item of content.items) {
        const it = item as { str?: string; transform?: number[]; width?: number };
        if (!it.str?.trim() || !it.transform) continue;
        const [vx] = vp.convertToViewportPoint
          ? vp.convertToViewportPoint(it.transform[4], it.transform[5])
          : [it.transform[4], it.transform[5]];
        const w = typeof it.width === "number" ? it.width : 0;
        minX = Math.min(minX, vx);
        maxX = Math.max(maxX, vx + w);
      }
      const avail = Math.max(120, (scroll.clientWidth || 800) - 24);
      const textWidth = Number.isFinite(minX) && maxX > minX ? maxX - minX : vp.width * 0.82;
      const scale = Math.min(4, Math.max(0.25, avail / Math.max(40, textWidth)));
      const rounded = Math.round(scale * 1000) / 1000;
      handle.currentScaleValue = String(rounded);
    } catch {
      handle.currentScaleValue = "page-width";
    }
  }

  private applyScaleValue(zoom: PdfZoomPref): PdfZoomPref {
    if (!this.viewerHandle) return zoom;
    if (zoom === "fit-width") {
      this.viewerHandle.currentScaleValue = "page-width";
      return "fit-width";
    }
    if (zoom === "fit-page") {
      this.viewerHandle.currentScaleValue = "page-fit";
      return "fit-page";
    }
    if (zoom === "fit-text") {
      void this.applyFitTextZoom();
      return "fit-text";
    }
    if (zoom === "actual" || zoom === 1) {
      this.viewerHandle.currentScaleValue = "page-actual";
      return zoom === "actual" ? "actual" : 1;
    }
    const clamped = Math.min(4, Math.max(0.25, zoom));
    this.viewerHandle.currentScaleValue = String(Math.round(clamped * 1000) / 1000);
    return clamped;
  }

  async setZoom(zoom: PdfZoomPref): Promise<void> {
    if (zoom === "fit-text") {
      this.zoomMode = "fit-text";
      await this.applyFitTextZoom();
    } else {
      this.zoomMode = this.applyScaleValue(zoom);
    }
    this.zoomCbs.forEach((cb) => cb(this.zoomMode));
    this.emitLocator();
  }

  async zoomBy(direction: 1 | -1): Promise<void> {
    if (!this.viewerHandle) return;
    const current = this.viewerHandle.currentScale || 1;
    const next = Math.min(4, Math.max(0.25, direction > 0 ? current * 1.2 : current / 1.2));
    const rounded = Math.round(next * 1000) / 1000;
    this.zoomMode = rounded;
    this.viewerHandle.currentScaleValue = String(rounded);
    this.zoomCbs.forEach((cb) => cb(this.zoomMode));
    this.emitLocator();
  }

  getZoom(): PdfZoomPref | null {
    return this.viewerHandle ? this.zoomMode : (this.session?.zoom ?? null);
  }

  // ---- preferences -------------------------------------------------------------

  private applyViewerModes(): void {
    const handle = this.viewerHandle;
    if (!handle) return;
    const keepPage = this.session?.page ?? handle.currentPageNumber;
    // ScrollMode: VERTICAL = 0, PAGE = 3
    const wantScroll = this.prefs.flow === "paginated" ? 3 : 0;
    if (handle.scrollMode !== wantScroll) handle.scrollMode = wantScroll;

    // SpreadMode: NONE = 0, ODD = 1, EVEN = 2
    // Auto shows two pages only when each stays readable (>= 85% of actual size).
    const currentPage = keepPage || 1;
    const size = this.session?.pageSize(currentPage);
    const swapped = this.rotation === 90 || this.rotation === 270;
    const rawPt = (swapped ? size?.height : size?.width) ?? 612;
    const actualCssWidth = rawPt * (96 / 72);
    const neededWidth = 2 * actualCssWidth * 0.85 + this.pageSpacing + 32;
    const wideEnough = (this.scrollEl?.clientWidth ?? 0) >= neededWidth;
    const twoPage = this.prefs.spread === "both" || (this.prefs.spread === "auto" && wideEnough);
    const wantSpread = twoPage ? (this.coverFirst ? 2 : 1) : 0;
    if (handle.spreadMode !== wantSpread) handle.spreadMode = wantSpread;

    if (handle.pagesRotation !== this.rotation) {
      handle.pagesRotation = this.rotation;
    }
    if (keepPage > 1 && handle.currentPageNumber !== keepPage) {
      handle.currentPageNumber = keepPage;
    }
  }

  async applyPrefs(prefs: ReadingPrefs): Promise<void> {
    this.prefs = prefs;
    const container = this.container;
    if (!container) return;
    const theme = resolveReaderTheme(prefs.theme, this.systemDark);
    // The canvas layer carries the page colour; pages stay white on it
    // (plan §7.4 — the paper is the PDF's, the surround is the theme's).
    container.classList.toggle("folio-pdf", true);
    container.classList.toggle("folio-pdf--paginated", prefs.flow === "paginated");
    container.style.setProperty("--pdf-page-bg", theme.pageBg);
    container.style.setProperty("--pdf-page-text", theme.pageText);

    this.applyViewerModes();
    const session = this.session;
    if (!session) return;
    session.setSpreadPref(prefs.spread);
    session.setFlow(prefs.flow);
  }

  async setPanMode(enabled: boolean): Promise<void> {
    this.panMode = enabled;
    if (!enabled) this.onPanUp();
    this.container?.classList.toggle("folio-pdf--pan", enabled);
  }

  /** Small JPEG preview of a physical page. Rendered at a fixed small scale,
   *  never from the cached full-size canvases, so a long document keeps a
   *  bounded thumbnail cost. */
  async renderThumbnail(page: number, maxWidth = 96): Promise<string | null> {
    const doc = this.opened?.doc as PDFDocumentProxy | undefined;
    if (!doc || page < 1 || page > (this.session?.pageCount ?? 0)) return null;
    try {
      const proxy = await doc.getPage(page);
      const totalRot = ((proxy.rotate ?? 0) + this.rotation) % 360;
      const base = proxy.getViewport({ scale: 1, rotation: totalRot });
      const viewport = proxy.getViewport({
        scale: Math.max(0.05, maxWidth / base.width),
        rotation: totalRot,
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      await proxy.render({ canvas, viewport, background: "#ffffff" } as never).promise;
      return canvas.toDataURL("image/jpeg", 0.7);
    } catch {
      return null;
    }
  }

  /** Desktop-only fixed-layout settings. Everything here is additive: the
   *  schema-1 ReadingPrefs passed to applyPrefs stays untouched. */
  async applyPdfPrefs(prefs: PdfReaderPrefs): Promise<void> {
    const container = this.container;
    if (!container) return;
    container.dataset.pdfPresentation = prefs.presentation;
    container.dataset.pdfDirection = prefs.direction;
    container.dataset.pdfBackground = prefs.background;
    container.style.setProperty("--pdf-page-spacing", `${prefs.pageSpacing}px`);
    if (this.panMode !== prefs.pan) void this.setPanMode(prefs.pan);

    this.rotation = prefs.rotation;
    this.coverFirst = prefs.coverFirst;
    this.pageSpacing = prefs.pageSpacing;
    if (prefs.presentation !== this.presentation) {
      this.presentation = prefs.presentation;
      this.viewerHandle?.setPageColors?.(
        prefs.presentation === "night" ? { ...NIGHT_PAGE_COLORS } : null,
      );
    }
    if (prefs.zoom !== this.zoomMode) {
      this.zoomMode = this.applyScaleValue(prefs.zoom);
    }
    this.applyViewerModes();

    const session = this.session;
    if (!session) return;
    session.setRotation(prefs.rotation);
    session.setPageSpacing(prefs.pageSpacing);
    session.setDirection(prefs.direction);
    session.setCoverFirst(prefs.coverFirst);
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.searchAbort?.abort();
    this.searchAbort = null;
    this.cleanupDom?.();
    this.cleanupDom = null;
    this.viewerHandle?.destroy();
    this.viewerHandle = null;
    this.viewerEl?.remove();
    this.viewerEl = null;
    this.scrollEl?.remove();
    this.scrollEl = null;
    this.container = null;
    this.session = null;
    this.decorationsByGroup.clear();
    this.paintedPages.clear();
    this.locatorCbs.clear();
    this.selectionCbs.clear();
    this.clickCbs.clear();
    this.contextMenuCbs.clear();
    this.pointerCbs.clear();
    this.progressCbs.clear();
    this.decorationCbs.clear();
    this.linkCbs.clear();
    this.internalLinkCbs.clear();
    this.noterefCbs.clear();
    this.highlightCbs.clear();
    this.zoomCbs.clear();
    this.tocCbs.clear();
    this.noticeCbs.clear();
    const opened = this.opened;
    this.opened = null;
    await opened?.destroy();
  }
}

/** The text node inside a text-layer span (Range offsets are char offsets on
 *  text nodes; pdf.js spans own exactly one text node). */
function textNodeFor(span: HTMLElement): Text | null {
  const first = span.firstChild;
  return first && first.nodeType === 3 ? (first as Text) : null;
}

interface BoxRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** Merge overlapping or adjacent client rects on the same line so multi-span
 *  highlights do not stack and darken. */
function mergeLineRects(raw: DOMRect[]): BoxRect[] {
  const valid = raw
    .filter((r) => r.width >= 0.5 && r.height >= 0.5)
    .map((r) => ({
      left: r.left,
      top: r.top,
      right: r.left + r.width,
      bottom: r.top + r.height,
      width: r.width,
      height: r.height,
    }));
  if (valid.length <= 1) return valid;

  // Group into lines by vertical overlap, then sort each line left-to-right.
  const lines: BoxRect[][] = [];
  for (const r of valid) {
    const line = lines.find((group) => {
      const ref = group[0];
      const overlap = Math.min(ref.bottom, r.bottom) - Math.max(ref.top, r.top);
      return overlap > 0.5 * Math.min(ref.height, r.height);
    });
    if (line) {
      line.push(r);
    } else {
      lines.push([r]);
    }
  }

  const out: BoxRect[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.left - b.left);
    let cur = { ...line[0] };
    for (let i = 1; i < line.length; i++) {
      const next = line[i];
      const maxGap = Math.max(12, Math.min(cur.height, next.height) * 2);
      if (next.left <= cur.right + maxGap) {
        cur.left = Math.min(cur.left, next.left);
        cur.top = Math.min(cur.top, next.top);
        cur.right = Math.max(cur.right, next.right);
        cur.bottom = Math.max(cur.bottom, next.bottom);
        cur.width = cur.right - cur.left;
        cur.height = cur.bottom - cur.top;
      } else {
        out.push(cur);
        cur = { ...next };
      }
    }
    out.push(cur);
  }
  return out;
}
