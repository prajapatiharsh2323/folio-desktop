// Engine lifecycle (04 §8): one Readium engine, one navigation coordinator,
// one progress writer per open book. Splash/locator/TOC/seek/pace state lives
// here so the screen keeps only chrome, dialogs and event wiring. The effect
// deps stay `[docId, retryNonce, request]` — a location change must navigate,
// never rebuild the engine.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import type { ReaderDoc } from "../../store/readerStore";
import type { ReaderOpenRequest } from "../../store/routeStore";
import type { ReadingPrefs, Annotation } from "../../model/types";
import { pdfToReadingPrefs, type PdfReaderPrefs, type PdfZoomPref } from "../../model/formatPrefs";
import type { EpubPrefs } from "../../store/epubPrefs";
import type {
  HighlightActivation,
  NoterefActivation,
  ReaderCapabilities,
  ReaderEngine,
  ReaderLocator,
  TextSelectionInfo,
  TocEntry,
} from "../../reader/ReaderEngine";
import type { ChromeStateMachine } from "../../reader/chrome";
import { intentForReaderClick } from "../../reader/chrome";
import type { NavigationOutcome } from "../../reader/navigation";
import {
  createNavigationCoordinator,
  type ReaderNavigationCoordinator,
} from "../../reader/navigation";
import { ProgressWriter } from "../../reader/progress";
import { ReadingPaceStats, type PaceState } from "../../reader/pace";
import { resumePlan } from "../../reader/resume";
import { positionsCacheFor } from "../../store/positionsCache";
import { createEngine } from "../../reader/engineFactory";
import type { KeepAwakeController } from "../../reader/keepAwake";
import { handleError } from "../../lib/errorLog";
import { openExternal } from "./launchExternal";
import { planTarget } from "./resumeTargets";
import type { SplashPhase } from "../../components/ReaderSplash";
import type { EngineOpenProgress } from "../../reader/ReaderEngine";

const SPLASH_FADE_MS = 300;
const SPLASH_FAILSAFE_MS = 8000;

interface UseReaderEngineOptions {
  doc: ReaderDoc | null;
  request: ReaderOpenRequest | null;
  retryNonce: number;
  canvasRef: RefObject<HTMLDivElement | null>;
  /** Created in the screen: shared with the annotations hook and chrome. */
  engineRef: MutableRefObject<ReaderEngine | null>;
  navRef: MutableRefObject<ReaderNavigationCoordinator | null>;
  prefsRef: MutableRefObject<ReadingPrefs>;
  /** Additive PDF prefs, read at open time so a freshly-opened engine starts
   *  with the user's format-specific layout rather than built-in defaults. */
  pdfPrefsRef: MutableRefObject<PdfReaderPrefs | null>;
  epubPrefsRef: MutableRefObject<EpubPrefs | null>;
  chromeRef: RefObject<ChromeStateMachine | null>;
  keepAwakeRef: RefObject<KeepAwakeController | null>;
  /** A live selection owns the pointer — edge clicks must not turn the page. */
  selectionRef: MutableRefObject<TextSelectionInfo | null>;
  contextMenuRef: MutableRefObject<(x: number, y: number) => void>;
  /** A painted highlight/annotation box was clicked (optional legacy hook). */
  decorationClickRef?: MutableRefObject<(id: string, at?: { x: number; y: number }) => void>;
  /** Focus mode is read through this ref inside engine callbacks (E2 fix). */
  isFocusModeRef: MutableRefObject<boolean>;
  previousPercentRef: MutableRefObject<number | null>;
  setChromeVisible: Dispatch<SetStateAction<boolean>>;
  /** New text selection (or cleared with null); the screen owns the UI. */
  onSelection: (sel: TextSelectionInfo | null) => void;
  reportNavigation: (pending: Promise<NavigationOutcome>, message: string) => void;
  /**
   * Called after an in-content internal link lands (coordinator-routed, R4)
   * so the screen can offer the "Back" action while the position is recent.
   */
  onInternalLinkMoved: () => void;
  /**
   * Noteref activation (R4 2.2b): show the footnote popover at the point, or
   * a notice when null (extraction failed). The reader position is unchanged.
   */
  onNoterefActivation: (activation: NoterefActivation | null) => void;
  /**
   * Highlight decoration activation (R5). The screen opens the annotation
   * popover; return true when the activation was consumed (an annotation
   * matched the decoration id).
   */
  onHighlightActivation: (activation: HighlightActivation) => boolean;
  onNotice?: (message: string) => void;
  onZoomChange?: (zoom: PdfZoomPref) => void;
  /** False while a PDF is still loading its saved pdfPrefs; delays engine creation. */
  pdfPrefsReady?: boolean;
  /** Desktop-only intra-page vertical offset (0..1) for exact PDF resume. */
  initialPageOffsetRef?: MutableRefObject<number | null>;
  refreshAnnotations: (docId: string) => Promise<Annotation[]>;
  persistProgress: (snapshot: {
    location: string;
    percent: number;
    pace?: PaceState | null;
  }) => Promise<void>;
}

export function useReaderEngine({
  doc,
  request,
  retryNonce,
  canvasRef,
  engineRef,
  navRef,
  prefsRef,
  pdfPrefsRef,
  epubPrefsRef,
  chromeRef,
  keepAwakeRef,
  selectionRef,
  contextMenuRef,
  decorationClickRef,
  isFocusModeRef,
  previousPercentRef,
  setChromeVisible,
  onSelection,
  reportNavigation,
  onInternalLinkMoved,
  onNoterefActivation,
  onHighlightActivation,
  onNotice,
  onZoomChange,
  pdfPrefsReady = true,
  initialPageOffsetRef,
  refreshAnnotations,
  persistProgress,
}: UseReaderEngineOptions) {
  const writerRef = useRef<ProgressWriter | null>(null);
  const paceRef = useRef<ReadingPaceStats | null>(null);
  const seekingRef = useRef(false);
  const disposedRef = useRef(false);
  const lastPacePublishRef = useRef(0);
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  // The doc object is replaced on every progress write; the engine must not
  // rebuild then. The effect reads the freshest doc through this ref while its
  // deps key on the identity that actually matters: the docId.
  const docRef = useRef(doc);
  docRef.current = doc;
  const docId = doc?.docId;

  const [splash, setSplash] = useState<SplashPhase>("loading");
  /** R12: open progress for the splash bar ("Unpacking…" / "Preparing pages…"). */
  const [splashProgress, setSplashProgress] = useState<EngineOpenProgress | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [locator, setLocator] = useState<ReaderLocator | null>(null);
  const [toc, setToc] = useState<TocEntry[]>([]);
  /** Engine capability report (PDF plan §8.4); null ⇒ reflowable EPUB. */
  const [capabilities, setCapabilities] = useState<ReaderCapabilities | null>(null);
  const [seeking, setSeeking] = useState(false);
  /** Bumped at most once a second so pace-derived labels stay live without
   *  re-rendering on every scroll locator. */
  const [paceVersion, setPaceVersion] = useState(0);

  // Cross-fade after the first locator (300 ms, 03 §6).
  useEffect(() => {
    if (splash !== "fading") return;
    const timer = setTimeout(() => setSplash("done"), SPLASH_FADE_MS);
    return () => clearTimeout(timer);
  }, [splash]);

  // ---- engine lifecycle ----------------------------------------------------
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || !pdfPrefsReady) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    disposedRef.current = false;
    const plan = resumePlan(
      doc.progress ? { location: doc.progress.location, percent: doc.progress.percent } : null,
      request
        ? { location: request.location, percent: request.percent, anchor: request.anchor }
        : null,
    );
    const target = planTarget(plan);
    const restorePending = plan.kind !== "first";

    const engine = createEngine({
      format: doc.format,
      readingBytes: doc.readingBytes,
      prefs: prefsRef.current,
      pdfPrefs: doc.format === "pdf" ? pdfPrefsRef.current : undefined,
      initialPageOffset: doc.format === "pdf" ? (initialPageOffsetRef?.current ?? null) : undefined,
      initial: target,
      positionsCache: positionsCacheFor({
        slug: doc.slug,
        contentHash: doc.meta?.contentHash ?? "",
      }),
    });
    engineRef.current = engine;

    // Create pacing before the coordinator: its onBeforeMove callback closes
    // over this binding, and the coordinator may invoke it during setup.
    const pace = new ReadingPaceStats(doc.progress?.pace ?? null);
    paceRef.current = pace;

    // Every navigation goes through one coordinator: page clicks, keyboard,
    // scrubbing, TOC, search. It gates seek state, sequences overlapping requests
    // and returns success/failure outcomes.
    const nav = createNavigationCoordinator(engine, {
      onBeforeMove: () => pace.breakSession(Date.now()),
      onSeekingChanged: (seekingNow) => {
        seekingRef.current = seekingNow;
        setSeeking(seekingNow);
      },
      // Where an absolute move is leaving: recorded for back navigation.
      getCurrentLocation: () => engine.currentLocator()?.location ?? null,
    });
    navRef.current = nav;

    const writer = new ProgressWriter(async (snapshot) => {
      await persistProgress({
        location: snapshot.location,
        percent: snapshot.percent,
        pace: snapshot.pace ?? pace.state(),
      });
      if (doc.format === "pdf") {
        const pos = engine.getIntraPagePosition?.();
        if (pos) {
          const { getLibraryManager } = await import("../../store/libraryUi");
          void getLibraryManager().pdfPositions?.set?.(doc.docId, pos);
        }
      }
    });
    writerRef.current = writer;

    let firstLocatorSeen = false;
    let cancelled = false;

    let failsafe: ReturnType<typeof setTimeout> | undefined;
    const resetFailsafe = () => {
      if (failsafe !== undefined) clearTimeout(failsafe);
      if (cancelled || firstLocatorSeen) return;
      failsafe = setTimeout(() => {
        if (cancelled || firstLocatorSeen) return;
        setSplashProgress(null);
        setEngineError("This book is taking longer than expected to open.");
        setSplash("error");
      }, SPLASH_FAILSAFE_MS);
    };
    resetFailsafe();

    const offProgress = engine.onProgress?.(() => {
      resetFailsafe();
    });

    const offLocator = engine.onLocator((next) => {
      firstLocatorSeen = true;
      if (failsafe) clearTimeout(failsafe);
      keepAwakeRef.current?.markActivity();
      setLocator(next);
      setSplash((phase) => (phase === "loading" ? "fading" : phase));

      const percent = (next.progression ?? 0) * 100;
      const now = Date.now();
      if (seekingRef.current) {
        pace.breakSession(now);
      } else if (
        previousPercentRef.current !== null &&
        Math.abs(percent - previousPercentRef.current) > 0.01
      ) {
        pace.onForwardMove(percent, now);
      }
      previousPercentRef.current = percent;

      if (now - lastPacePublishRef.current >= 1000) {
        lastPacePublishRef.current = now;
        setPaceVersion((v) => v + 1);
      }

      const snapshot = {
        location: next.location,
        percent,
        pace: pace.state(),
      };
      if (restorePending && !writer.hasWritten) {
        void writer.writeRestored(snapshot);
      } else if (seekingRef.current) {
        void writer.onScrub(snapshot);
      } else {
        void writer.onLocator(snapshot);
      }
    });

    const offClick = engine.onClick((info) => {
      const chrome = chromeRef.current!;
      const intent = intentForReaderClick({
        x: info.x,
        width: info.width || canvas.clientWidth || 1,
        interactive: info.interactive,
        defaultPrevented: info.defaultPrevented,
      });
      if (intent === "passthrough") return false;
      if (selectionRef.current) return false;
      // Focus mode is read through the ref: this handler lives as long as the
      // engine, so a state read would go stale after the first toggle (E2).
      if (chrome.visible && !isFocusModeRef.current) chrome.onActivity();
      if (intent === "next") {
        reportNavigation(nav.next("page-edge"), "Couldn't turn the page forward.");
      } else {
        reportNavigation(nav.previous("page-edge"), "Couldn't turn the page back.");
      }
      return true;
    });

    const offSelection = engine.onSelection((sel) => {
      onSelection(sel);
      if (sel) paceRef.current?.breakSession(Date.now());
    });

    const offLink = engine.onLink((href) => openExternal(href));
    // In-content internal links route through the coordinator (R4): they are
    // serialized with every other move and land in the position history.
    const offInternalLink = engine.onInternalLink((loc) => {
      const pending = nav.goToHref(loc, "link");
      reportNavigation(pending, "Couldn't open that link.");
      void pending.then((outcome) => {
        if (outcome.ok && !outcome.superseded && nav.canGoBack()) {
          onInternalLinkMoved();
        }
      });
      return true;
    });
    // Noteref activations (R4 2.2b): open the footnote popover, never navigate.
    const offNoteref = engine.onNoteref((activation) => onNoterefActivation(activation));
    // Highlight activations (R5): open the annotation popover at the point.
    const offHighlight = engine.onHighlightActivated((activation) =>
      onHighlightActivation(activation),
    );
    const offPointer = engine.onPointerActivity(() => {
      const chrome = chromeRef.current;
      if (!chrome || isFocusModeRef.current) return;
      chrome.onActivity();
      setChromeVisible(chrome.visible);
    });
    const offCtxMenu = engine.onContextMenu((info) => {
      contextMenuRef.current(info.x, info.y);
      return true;
    });
    // Optional engine API (Readium has no painted decorations): wired when the
    // engine implements it (PDF).
    const offDecorClick = engine.onDecorationClick?.((id, at) => {
      decorationClickRef?.current(id, at);
    });
    const offNotice = engine.onNotice?.((msg) => onNoticeRef.current?.(msg));
    const offZoom = engine.onZoomChange?.((z) => onZoomChangeRef.current?.(z));
    const offToc = engine.onTocChange?.((entries) => {
      if (!cancelled) setToc(entries);
    });

    void (async () => {
      try {
        await engine.open(canvas, (progress) => {
          if (!cancelled) {
            resetFailsafe();
            setSplashProgress(progress);
          }
        });
        if (cancelled) return;
        if (doc.format !== "pdf" && pdfPrefsRef.current && engine.applyPdfPrefs) {
          await engine.applyPdfPrefs(pdfPrefsRef.current);
          await engine.applyPrefs(pdfToReadingPrefs(pdfPrefsRef.current));
        }
        if (epubPrefsRef.current && engine.applyEpubPrefs) {
          await engine.applyEpubPrefs(epubPrefsRef.current);
        }
        if (cancelled) return;
        setSplashProgress(null);
        setToc(engine.toc());
        // Capability report is only known after the document parses (PDF §8.4).
        setCapabilities(engine.capabilities ?? null);
        try {
          await refreshAnnotations(doc.docId);
        } catch (error) {
          // A failed annotation load must not break reading, but losing every
          // highlight silently is not acceptable — log it with context.
          handleError(error, { context: "reader.annotations.load" });
        }
      } catch (error) {
        if (cancelled) return;
        clearTimeout(failsafe);
        setSplashProgress(null);
        setEngineError(error instanceof Error ? error.message : "This book can't be opened");
        setSplash("error");
      }
    })();

    return () => {
      cancelled = true;
      if (failsafe) clearTimeout(failsafe);
      offLocator();
      offProgress?.();
      offClick();
      offSelection();
      offLink();
      offInternalLink();
      offNoteref();
      offHighlight();
      offPointer();
      offCtxMenu();
      offDecorClick?.();
      offNotice?.();
      offZoom?.();
      offToc?.();
      setCapabilities(null);
      if (doc.format === "pdf") {
        const pos = engine.getIntraPagePosition?.();
        if (pos) {
          void import("../../store/libraryUi").then(({ getLibraryManager }) =>
            getLibraryManager().pdfPositions?.set?.(doc.docId, pos),
          );
        }
      }
      void writer.flush();
      void engine.destroy();
      if (engineRef.current === engine) engineRef.current = null;
      if (navRef.current === nav) navRef.current = null;
      writerRef.current = null;
      paceRef.current = null;
    };
    // Deps key on docId (via docRef for the doc body): progress and prefs
    // writes replace the doc object and must never rebuild the engine — a
    // location change navigates instead (04 §8).
  }, [
    docId,
    docRef,
    pdfPrefsReady,
    retryNonce,
    request,
    canvasRef,
    engineRef,
    navRef,
    prefsRef,
    pdfPrefsRef,
    initialPageOffsetRef,
    epubPrefsRef,
    chromeRef,
    keepAwakeRef,
    selectionRef,
    contextMenuRef,
    decorationClickRef,
    isFocusModeRef,
    previousPercentRef,
    setChromeVisible,
    onSelection,
    reportNavigation,
    onInternalLinkMoved,
    onNoterefActivation,
    onHighlightActivation,
    refreshAnnotations,
    persistProgress,
  ]);

  /** Retry clears the transient engine state and re-runs the effect. */
  const resetForRetry = useCallback(() => {
    setEngineError(null);
    setLocator(null);
    setSplashProgress(null);
    setCapabilities(null);
    setSplash("loading");
  }, []);

  /** Doc (re)load clears the TOC until the new engine reports its own. */
  const resetToc = useCallback(() => setToc([]), []);

  return {
    engineRef,
    navRef,
    writerRef,
    paceRef,
    disposedRef,
    splash,
    setSplash,
    splashProgress,
    engineError,
    setEngineError,
    locator,
    setLocator,
    toc,
    capabilities,
    seeking,
    paceVersion,
    resetForRetry,
    resetToc,
  };
}
