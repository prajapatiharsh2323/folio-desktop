// PDF ReaderEngine implementation (PDF plan §7). Thin glue: document state
// lives in PdfSession, canvas painting in PdfPageView, and everything above
// the seam talks to this class. pdf.js imports stay confined to
// src/pdf/pdfjsAdapter.ts (loaded lazily so engine creation stays sync).
import type {
  DecorationSpec,
  HighlightActivation,
  NoterefActivation,
  ReaderCapabilities,
  ReaderClickInfo,
  ReaderEngine,
  ReaderLocator,
  ReaderOpenTarget,
  SearchHit,
  TextSelectionInfo,
  TocEntry,
} from "./ReaderEngine";
import type { ReadingPrefs } from "../model/types";
import type { PdfReaderPrefs } from "../model/formatPrefs";
import { resolveReaderTheme } from "./readerThemes";
import { hrefForPage, pageFromHref } from "../pdf/pdfLayout";
import { decodeLocation, MAX_DECORATION_ANCHOR_CHARS } from "./locatorCodec";
import { bestQuoteOccurrence, extractContext } from "../pdf/quoteMatch";
import { findPdfSearchHits, type PdfSearchPage } from "../pdf/pdfSearch";
import { noCopyFromPermissions } from "../pdf/permissions";
import type { PDFDocumentProxy, PdfPageLink } from "../pdf/pdfjsAdapter";

const POINTER_EMIT_INTERVAL_MS = 200;
const SELECTION_EMIT_DEBOUNCE_MS = 120;
/** One arrow-key line step in continuous mode (plan §7.3). */
const SCROLL_STEP_PX = 48;
const MAX_HITS_PER_PAGE = 20;
const MAX_SEARCH_HITS = 200;
/** One wheel/trackpad gesture advances at most one spread row in paginated mode. */
const WHEEL_TURN_COOLDOWN_MS = 260;

interface PageDecoration {
  id: string;
  color: string;
  quote: string;
  /** context anchor, used to disambiguate repeated quotes on one page */
  context: { prefix: string; suffix: string };
  /** page-relative rects (CSS px) of the painted highlight, for hit-testing */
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
  private view: import("../pdf/pdfPageView").PdfPageView | null = null;
  private linkResolver: ((page: number, scale: number) => Promise<PdfPageLink[]>) | null = null;

  private container: HTMLElement | null = null;
  private scrollEl: HTMLElement | null = null;
  private contentEl: HTMLElement | null = null;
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
  private lastPointerEmit = 0;
  private lastWheelTurn = 0;
  private panMode = false;
  private panStart: { x: number; y: number; left: number; top: number } | null = null;
  private pointerDownPos: { x: number; y: number } | null = null;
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

  /** Link annotations per page at their fetch scale (§12 hardening): the
   *  adapter resolves pdf.js annotations async, so clicks hit a prefetch. */
  private linkCache = new Map<number, { scale: number; links: PdfPageLink[] }>();
  private linkScale = -1;
  /** Bumped whenever the render scale changes; a request from a previous
   *  epoch cannot commit even if the scale later returns to the same value. */
  private linkEpoch = 0;

  constructor(
    readingBytes: Uint8Array,
    prefs: ReadingPrefs,
    initial: ReaderOpenTarget | null = null,
  ) {
    // pdf.js transfers and detaches the buffer it is handed; the store may
    // still own these bytes for a retry, so always open on a copy.
    this.readingBytes = new Uint8Array(readingBytes);
    this.prefs = prefs;
    this.initial = initial;
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    }
  }

  async open(container: HTMLElement): Promise<void> {
    if (this.destroyed) return;
    this.container = container;

    const [
      { openPdf, classifyPdfError, pageLinkRects },
      { PdfSession },
      { PdfPageView, pdfjsPageRenderer, pdfjsTextFactory },
    ] = await Promise.all([
      import("../pdf/pdfjsAdapter"),
      import("../pdf/pdfSession"),
      import("../pdf/pdfPageView"),
    ]);

    this.emitProgress(0.05);
    let opened: Awaited<ReturnType<typeof openPdf>> | null = null;
    try {
      opened = await openPdf(this.readingBytes, {
        onProgress: (fraction) => {
          if (fraction !== null) this.emitProgress(fraction * 0.5);
        },
      });
    } catch (error) {
      const classified = classifyPdfError(error);
      if (classified) {
        throw new Error(classified.message, { cause: error });
      }
      throw error;
    }
    this.opened = opened;
    this.linkResolver = (page, scale) => pageLinkRects(opened.doc, page, scale);
    this.emitProgress(0.5);

    const session = await PdfSession.open(opened.doc, this.prefs, (fraction) =>
      this.emitProgress(0.5 + fraction * 0.5),
    );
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

    // ---- DOM scaffold: scroll viewport + content plane + page boxes ----
    const scroll = container.ownerDocument.createElement("div");
    scroll.className = "folio-pdf-scroll";
    const content = container.ownerDocument.createElement("div");
    content.className = "folio-pdf-content";
    scroll.appendChild(content);
    container.appendChild(scroll);
    this.scrollEl = scroll;
    this.contentEl = content;

    const view = new PdfPageView(content, pdfjsPageRenderer(opened.doc), {
      textFactory: pdfjsTextFactory(opened.doc),
      onTextReady: (page) => this.repaintPageDecorations(page),
    });
    this.view = view;

    await this.applyPrefs(this.prefs);

    // ---- events ----
    const doc = container.ownerDocument;
    const onScroll = () => this.onScroll();
    const onWheel = (e: WheelEvent) => this.handleWheel(e);
    const onPointerMove = () => this.emitPointerActivity();
    const onPointerDown = (e: PointerEvent) => {
      this.emitPointerActivity();
      this.recordPointerDown(e);
    };
    const onPanDown = (e: PointerEvent) => this.onPanDown(e);
    const onPanMove = (e: PointerEvent) => this.onPanMove(e);
    const onPanUp = () => this.onPanUp();
    const onClick = (e: MouseEvent) => this.handleClick(e);
    const onContextMenu = (e: MouseEvent) => this.handleContextMenu(e);
    const onSelectionChange = () => this.scheduleSelection();
    const onCopy = (e: ClipboardEvent) => this.handleCopyEvent(e);
    scroll.addEventListener("scroll", onScroll, { passive: true });
    scroll.addEventListener("wheel", onWheel, { passive: false });
    scroll.addEventListener("pointermove", onPointerMove, { passive: true });
    scroll.addEventListener("pointerdown", onPointerDown, { passive: true });
    scroll.addEventListener("pointerdown", onPanDown);
    scroll.addEventListener("pointermove", onPanMove);
    scroll.addEventListener("pointerup", onPanUp);
    scroll.addEventListener("pointercancel", onPanUp);
    content.addEventListener("click", onClick);
    content.addEventListener("contextmenu", onContextMenu);
    doc.addEventListener("selectionchange", onSelectionChange);
    doc.addEventListener("copy", onCopy);
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => this.handleResize()) : null;
    if (ro) ro.observe(scroll);
    this.cleanupDom = () => {
      scroll.removeEventListener("scroll", onScroll);
      scroll.removeEventListener("wheel", onWheel);
      scroll.removeEventListener("pointermove", onPointerMove);
      scroll.removeEventListener("pointerdown", onPanDown);
      scroll.removeEventListener("pointermove", onPanMove);
      scroll.removeEventListener("pointerup", onPanUp);
      scroll.removeEventListener("pointercancel", onPanUp);
      scroll.removeEventListener("pointerdown", onPointerDown);
      content.removeEventListener("click", onClick);
      content.removeEventListener("contextmenu", onContextMenu);
      doc.removeEventListener("selectionchange", onSelectionChange);
      doc.removeEventListener("copy", onCopy);
      if (this.selectionTimer) clearTimeout(this.selectionTimer);
      this.selectionTimer = null;
      ro?.disconnect();
    };

    // ---- layout + resume ----
    session.setViewport({
      width: scroll.clientWidth || 800,
      height: scroll.clientHeight || 1000,
    });
    const targetPage = session.pageFromTarget(this.initial) ?? 1;
    session.goToPage(targetPage);
    this.applyLayout();
    scroll.scrollTop = session.offsetForPage(session.page);
    // Ignore the programmatic scroll's own event: the locator is emitted below.
    this.emitLocator();
    this.emitProgress(1);
  }

  // ---- geometry -----------------------------------------------------------

  private applyLayout(): void {
    const session = this.session;
    const content = this.contentEl;
    if (!session || !content) return;
    const layout = session.currentLayout;
    content.style.width = `${layout.totalWidth}px`;
    content.style.height = `${layout.totalHeight}px`;
    this.view?.sync(
      layout,
      session.visibleRange(this.scrollEl?.scrollTop ?? 0, this.scrollEl?.clientHeight ?? 0),
      this.dpr(),
      session.rotation,
    );
    this.prefetchLinks();
  }

  /** Resolve link annotations for the visible pages at the current render
   *  scale (async, failures silent — links are best-effort navigation). */
  private prefetchLinks(): void {
    const session = this.session;
    const resolve = this.linkResolver;
    if (!session || !resolve || this.destroyed) return;
    const scale = session.renderScale();
    if (scale <= 0) return;
    if (this.linkScale !== scale) {
      this.linkScale = scale;
      this.linkEpoch += 1;
      this.linkCache.clear();
    }
    const epoch = this.linkEpoch;
    const [first, last] = session.visibleRange(
      this.scrollEl?.scrollTop ?? 0,
      this.scrollEl?.clientHeight ?? 0,
    );
    for (let page = first; page <= last; page++) {
      if (this.linkCache.has(page)) continue;
      const entry = { scale, links: [] as PdfPageLink[] };
      this.linkCache.set(page, entry); // reserve; refetch only on scale change
      void resolve(page, scale)
        .then((links) => {
          if (this.destroyed || epoch !== this.linkEpoch || entry.scale !== scale) return;
          entry.links = links;
        })
        .catch(() => {
          // A stale failure must not delete an entry reserved by a newer
          // layout — that would strand the page without link hit-testing.
          if (!this.destroyed && epoch === this.linkEpoch && entry.scale === scale) {
            this.linkCache.delete(page);
          }
        });
    }
  }

  /** Re-layout (zoom/spread/resize) keeping the reading page anchored. */
  private relayoutAnchored(): void {
    const session = this.session;
    if (!session || !this.scrollEl) return;
    // Preserve the reading line *within* the page, not just the page number —
    // zooming while half-way down a page used to jump back to its top.
    const fraction = session.fractionAtOffset(this.scrollEl.scrollTop);
    this.applyLayout();
    this.scrollEl.scrollTop = session.offsetForFraction(fraction);
    // The scroll event re-syncs canvases; emit only the page (unchanged) locator.
    this.emitLocator();
  }

  private handleResize(): void {
    const scroll = this.scrollEl;
    if (!scroll || !this.session) return;
    const viewport = {
      width: scroll.clientWidth,
      height: scroll.clientHeight,
    };
    if (viewport.width < 1 || viewport.height < 1) return;
    this.session.setViewport(viewport);
    this.relayoutAnchored();
  }

  private onScroll(): void {
    const session = this.session;
    const scroll = this.scrollEl;
    if (!session || !scroll || this.destroyed) return;
    if (session.syncFromOffset(scroll.scrollTop)) {
      this.emitLocator();
    }
    this.view?.sync(
      session.currentLayout,
      session.visibleRange(scroll.scrollTop, scroll.clientHeight),
      this.dpr(),
      session.rotation,
    );
    this.prefetchLinks();
  }

  private onPanDown(e: PointerEvent): void {
    if (!this.panMode || !this.scrollEl || e.button !== 0) return;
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
    const session = this.session;
    if (!session || session.flow !== "paginated" || e.ctrlKey || e.metaKey) return;
    if (Math.abs(e.deltaY) < 1) return;
    e.preventDefault();
    const now = Date.now();
    if (now - this.lastWheelTurn < WHEEL_TURN_COOLDOWN_MS) return;
    this.lastWheelTurn = now;
    void (e.deltaY > 0 ? this.goForward() : this.goBackward());
  }

  private dpr(): number {
    return typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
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
    // Decoration hits take priority (R5 popover hook, §7.4).
    if (this.decorationCbs.size > 0 && this.emitDecorationHit(e)) {
      e.preventDefault();
      return;
    }
    // Link annotations next (§12 hardening): internal GoTo navigates, URIs
    // flow to the onLink subscribers (useReaderEngine gates them to
    // http/https via openExternal).
    if (this.emitLinkHit(e)) {
      e.preventDefault();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest?.(".folio-pdf-textlayer span")) return;
    if (this.clickCbs.size === 0) return;
    const info = this.clickInfo(e);
    for (const cb of this.clickCbs) {
      if (cb(info)) {
        e.preventDefault();
        return;
      }
    }
  }

  /** Hit-test one click against the prefetched link rects; returns true when
   *  a link consumed the click (navigated internally or emitted onLink). */
  private emitLinkHit(e: MouseEvent): boolean {
    const target = e.target as HTMLElement | null;
    const pagebox = target?.closest?.(".folio-pdf-pagebox") as HTMLElement | null;
    if (!pagebox) return false;
    const page = Number(pagebox.dataset.page);
    const entry = this.linkCache.get(page);
    if (!entry || entry.links.length === 0) return false;
    const boxRect = pagebox.getBoundingClientRect();
    const px = e.clientX - boxRect.left;
    const py = e.clientY - boxRect.top;
    for (const link of entry.links) {
      const r = link.rect;
      if (px < r.left || px > r.right || py < r.top || py > r.bottom) continue;
      if (link.page !== null) {
        this.jumpToPage(link.page);
        // R4: internal moves land in the position history (Back toast).
        for (const cb of this.internalLinkCbs) cb(hrefForPage(link.page));
        return true;
      }
      if (link.url !== null) {
        for (const cb of this.linkCbs) {
          if (cb(link.url)) return true;
        }
        // No subscriber accepted the URL — treat as an inert click.
        return false;
      }
    }
    return false;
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
    if (this.destroyed) return;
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
    const anchor =
      range.startContainer.nodeType === 1
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const pagebox = anchor?.closest?.(".folio-pdf-pagebox") as HTMLElement | null;
    if (!pagebox) {
      this.emitSelection(null);
      return;
    }
    const rawQuote = sel.toString();
    const quote = rawQuote.replace(/\s+/g, " ").trim();
    if (!quote) {
      this.emitSelection(null);
      return;
    }
    const page = Number(pagebox.dataset.page);
    if (!Number.isFinite(page)) {
      this.emitSelection(null);
      return;
    }

    // Toolbar rect: viewport coords of the selection's bounding box, like
    // the Readium engine's selection info.
    const rects = range.getClientRects();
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

    // Prefix/suffix come from the page's joined text (32 chars, plan §4).
    void this.session
      ?.pageText(page)
      .then((text) => {
        if (seq !== this.selectionSeq || this.destroyed) return;
        const context = extractContext(text, quote);
        // Only emit once context is available; a cache miss costs one
        // getTextContent call per selection.
        const info: TextSelectionInfo = {
          quote,
          prefix: context.prefix,
          suffix: context.suffix,
          location: hrefForPage(page),
          chapterId: null,
          rect: { top, left, bottom, right },
        };
        this.emitSelection(info);
      })
      .catch(() => {
        if (seq !== this.selectionSeq || this.destroyed) return;
        this.emitSelection({
          quote,
          prefix: "",
          suffix: "",
          location: hrefForPage(page),
          chapterId: null,
          rect: { top, left, bottom, right },
        });
      });
  }

  private emitSelection(info: TextSelectionInfo | null): void {
    const key = info
      ? `${info.location}:${info.quote}:${info.prefix}:${info.suffix}:${info.rect.top.toFixed(1)}`
      : null;
    if (key === this.lastSelectionKey) return;
    this.lastSelectionKey = key;
    this.selectionCbs.forEach((cb) => cb(info));
  }

  /** D2: block native copy of a no-copy document (Copy button and
   *  Share-as-image are gated separately at the UI level). */
  private handleCopyEvent(e: ClipboardEvent): void {
    if (!this.capabilities?.noCopy) return;
    const sel = (e.target as Document | null)?.getSelection?.();
    if (!sel || sel.isCollapsed) return;
    const anchor =
      sel.anchorNode?.nodeType === 1
        ? (sel.anchorNode as HTMLElement)
        : sel.anchorNode?.parentElement;
    if (anchor?.closest?.(".folio-pdf-content")) {
      e.preventDefault();
      e.clipboardData?.setData("text/plain", "");
    }
  }

  // ---- decorations (§7.4, R5) --------------------------------------------------

  async applyDecorations(specs: DecorationSpec[], group = "highlights"): Promise<void> {
    const byPage = new Map<number, PageDecoration[]>();
    for (const spec of specs) {
      if (spec.style !== "highlight") continue;
      // Locators arrive as "page-N" possibly with the EPUB-style anchor
      // query (decorationsFor() merges quote/prefix/suffix into it).
      const loc = decodeLocation(spec.locator, MAX_DECORATION_ANCHOR_CHARS);
      const page = loc ? pageFromHref(loc.href) : null;
      const quote = loc?.anchor?.quote?.trim();
      if (page === null || !quote) continue;
      const list = byPage.get(page) ?? [];
      list.push({
        id: spec.id,
        color: spec.color,
        quote,
        context: {
          prefix: loc?.anchor?.prefix ?? "",
          suffix: loc?.anchor?.suffix ?? "",
        },
        rects: [],
      });
      byPage.set(page, list);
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
    const pagebox = target?.closest?.(".folio-pdf-pagebox") as HTMLElement | null;
    if (!pagebox) return false;
    const page = Number(pagebox.dataset.page);
    const entries = this.allDecorationsFor(page);
    if (entries.length === 0) return false;
    const boxRect = pagebox.getBoundingClientRect();
    if (boxRect.width <= 0 || boxRect.height <= 0) return false;
    const px = (e.clientX - boxRect.left) / boxRect.width;
    const py = (e.clientY - boxRect.top) / boxRect.height;
    for (const entry of entries) {
      for (const r of entry.rects) {
        if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) {
          const containerRect = this.container?.getBoundingClientRect();
          const at = containerRect
            ? { x: e.clientX - containerRect.left, y: e.clientY - containerRect.top }
            : undefined;
          this.decorationCbs.forEach((cb) => cb(entry.id, at));
          return true;
        }
      }
    }
    return false;
  }

  /** Paint one page's highlights by matching each quote against the page's
   *  text-layer spans and turning the DOM ranges into translucent rects. */
  private repaintPageDecorations(page: number): void {
    const view = this.view;
    const box = view?.pageBox(page);
    const entries = this.allDecorationsFor(page);
    if (!box) return;
    box.decorations.replaceChildren();
    for (const entry of entries) entry.rects = [];
    this.paintedPages.add(page);
    if (!box.textAttached || entries.length === 0) return;

    const doc = box.decorations.ownerDocument;
    const nodes = Array.from(box.text.querySelectorAll("span, br")) as HTMLElement[];
    if (nodes.length === 0) return;
    const spanTexts = nodes.map((el) => (el.tagName === "BR" ? "\n" : (el.textContent ?? "")));
    const decorRect = box.decorations.getBoundingClientRect();
    if (decorRect.width <= 0 || decorRect.height <= 0) return;

    for (const entry of entries) {
      const matches = bestQuoteOccurrence(spanTexts, entry.quote, entry.context, MAX_HITS_PER_PAGE);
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
          const div = doc.createElement("div");
          div.className = "folio-pdf-highlight";
          div.style.left = `${Number((leftPct * 100).toFixed(4))}%`;
          div.style.top = `${Number((topPct * 100).toFixed(4))}%`;
          div.style.width = `${Number((widthPct * 100).toFixed(4))}%`;
          div.style.height = `${Number((heightPct * 100).toFixed(4))}%`;
          div.style.backgroundColor = entry.color;
          box.decorations.appendChild(div);
          entry.rects.push({
            left: leftPct,
            top: topPct,
            right: leftPct + widthPct,
            bottom: topPct + heightPct,
          });
        }
        range.detach?.();
      }
    }
  }

  // ---- in-book search (§7.6) ---------------------------------------------------

  async search(query: string): Promise<SearchHit[]> {
    const session = this.session;
    if (!session || !query.trim()) return [];
    const pages: PdfSearchPage[] = [];
    for (let p = 1; p <= session.pageCount; p++) {
      let text = "";
      try {
        text = await session.pageText(p);
      } catch {
        /* unreadable page text just yields no hits */
      }
      pages.push({
        page: p,
        text,
        title: session.sectionTitleFor(p) ?? session.pageLabel(p),
      });
    }
    return findPdfSearchHits(pages, query, MAX_SEARCH_HITS).map((hit) => ({
      chapterTitle: hit.chapterTitle,
      snippet: hit.snippet,
      locator: hit.locator,
    }));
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
    if (!session || !this.scrollEl) return false;
    session.goToPage(page);
    this.scrollEl.scrollTop = session.offsetForPage(session.page);
    this.emitLocator();
    return true;
  }

  async goForward(): Promise<boolean> {
    const session = this.session;
    if (!session) return false;
    const next = session.stepPage(session.page, 1);
    return next === session.page ? false : this.jumpToPage(next);
  }

  async goBackward(): Promise<boolean> {
    const session = this.session;
    if (!session) return false;
    const previous = session.stepPage(session.page, -1);
    return previous === session.page ? false : this.jumpToPage(previous);
  }

  async scrollStep(direction: 1 | -1): Promise<boolean> {
    const scroll = this.scrollEl;
    if (!scroll) return false;
    const before = scroll.scrollTop;
    scroll.scrollTop = before + direction * SCROLL_STEP_PX;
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
    // Painted-highlight clicks go through onDecorationClick (§12 popover);
    // the R5 activation channel stays unused for PDF.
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

  // ---- zoom ------------------------------------------------------------------

  async setZoom(zoom: "fit-width" | "fit-page" | number): Promise<void> {
    if (!this.session) return;
    this.session.setZoom(zoom);
    this.relayoutAnchored();
  }

  async zoomBy(direction: 1 | -1): Promise<void> {
    if (!this.session) return;
    this.session.zoomBy(direction);
    this.relayoutAnchored();
  }

  getZoom(): "fit-width" | "fit-page" | number | null {
    return this.session?.zoom ?? null;
  }

  // ---- preferences -------------------------------------------------------------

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

    const session = this.session;
    if (!session) return;
    let relayout = false;
    if (session.spreadPref !== prefs.spread) {
      session.setSpreadPref(prefs.spread);
      relayout = true;
    }
    if (session.flow !== prefs.flow) {
      session.setFlow(prefs.flow);
      relayout = true;
    }
    if (relayout) this.relayoutAnchored();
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
      const base = proxy.getViewport({ scale: 1 });
      const viewport = proxy.getViewport({ scale: Math.max(0.05, maxWidth / base.width) });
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
    container.classList.toggle("folio-pdf--focus-workspace", prefs.focusWorkspace);
    if (this.panMode !== prefs.pan) void this.setPanMode(prefs.pan);

    const session = this.session;
    if (!session) return;
    let relayout = false;
    if (session.rotation !== prefs.rotation) {
      session.setRotation(prefs.rotation);
      relayout = true;
    }
    if (session.pageSpacingValue !== prefs.pageSpacing) {
      session.setPageSpacing(prefs.pageSpacing);
      relayout = true;
    }
    session.setDirection(prefs.direction);
    session.setCoverFirst(prefs.coverFirst);
    if (relayout) this.relayoutAnchored();
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cleanupDom?.();
    this.cleanupDom = null;
    this.view?.destroy();
    this.view = null;
    this.scrollEl?.remove();
    this.scrollEl = null;
    this.contentEl = null;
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
    this.linkCache.clear();
    this.linkResolver = null;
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
