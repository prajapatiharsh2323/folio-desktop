// The PDF appearance panel must contain only fixed-layout controls; EPUB
// typography and reading-width settings belong to the reflowable panel.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import axe from "axe-core";
import { PdfAppearancePanel } from "../src/components/PdfAppearancePanel";
import { ReaderDock } from "../src/components/ReaderDock";
import { KeyboardShortcutsDialog } from "../src/components/KeyboardShortcutsDialog";
import { useReaderKeyboard } from "../src/screens/reader/useReaderKeyboard";
import { DEFAULT_PDF_READER_PREFS } from "../src/model/formatPrefs";
import type { PdfReaderPrefs } from "../src/model/formatPrefs";
import { useRef } from "react";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

function render(ui: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(ui);
  });
}

function buttonWithText(text: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll("button")).find((b) =>
    b.textContent?.trim().includes(text),
  ) as HTMLButtonElement | undefined;
  if (!found) throw new Error(`button with text ${text} not found`);
  return found;
}

function props(overrides: Partial<React.ComponentProps<typeof PdfAppearancePanel>> = {}) {
  return {
    open: true,
    prefs: { ...DEFAULT_PDF_READER_PREFS },
    zoom: "fit-width" as const,
    onClose: () => {},
    onChange: (_next: PdfReaderPrefs) => {},
    onReset: () => {},
    onZoomBy: (_dir: 1 | -1) => {},
    onZoomMode: (_mode: "fit-width" | "fit-page" | "fit-text") => {},
    onZoomActual: () => {},
    ...overrides,
  };
}

describe("PdfAppearancePanel (P3-4 redesign)", () => {
  beforeEach(() => {
    root = null;
    document.body.innerHTML = "";
  });

  it("shows fixed-layout controls in View, Layout, Colors, Tools groups and no EPUB typography", async () => {
    render(
      <PdfAppearancePanel
        {...props({
          prefs: { ...DEFAULT_PDF_READER_PREFS, spread: "none", flow: "paginated" },
          zoom: 1.2,
        })}
      />,
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("View");
    expect(text).toContain("Layout");
    expect(text).toContain("Colors");
    expect(text).toContain("Tools");
    expect(text).toContain("Page color");
    expect(text).toContain("Brightness");
    expect(text).toContain("Reset PDF settings");
    expect(text).not.toContain("Typeface");
    expect(text).not.toContain("Line spacing");
    expect(text).not.toContain("Reading width");
    expect(text).not.toContain("Paragraph spacing");

    // Collapsible groups + closed Advanced
    const summaries = Array.from(document.querySelectorAll("details > summary")).map((el) =>
      el.textContent?.trim(),
    );
    expect(summaries).toEqual(
      expect.arrayContaining(["View", "Layout", "Colors", "Tools", "Advanced"]),
    );
    const advDetails = Array.from(document.querySelectorAll("details")).find(
      (d) => d.querySelector("summary")?.textContent?.trim() === "Advanced",
    );
    expect(advDetails?.open).toBe(false);

    // Theme swatches reuse folio-theme-swatch
    expect(document.querySelectorAll(".folio-theme-swatch").length).toBeGreaterThanOrEqual(4);

    // Custom zoom (1.2 = 120%) selects no fit mode
    const presetSelect = document.querySelector(
      'select[aria-label="Zoom preset"]',
    ) as HTMLSelectElement | null;
    expect(presetSelect).not.toBeNull();
    expect(presetSelect!.value).toBe("custom");

    // Unavailable controls disabled with reasons
    const coverSwitch = document.querySelector(
      'button[role="switch"][aria-label="Cover on its own"]',
    ) as HTMLButtonElement | null;
    expect(coverSwitch?.disabled).toBe(true);
    const spacingSlider = document.querySelector(
      'input[type="range"][aria-label="Page spacing"]',
    ) as HTMLInputElement | null;
    expect(spacingSlider?.disabled).toBe(true);

    // Panel width 320..360 px
    const panel = document.querySelector(".folio-panel") as HTMLElement | null;
    expect(panel?.style.width).toBe("360px");

    // Axe accessibility check
    const results = await axe.run(container);
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical",
    );
    expect(serious).toEqual([]);
  });

  it("patches Two pages, page color, and rotate left/right buttons", () => {
    const changes: PdfReaderPrefs[] = [];
    render(<PdfAppearancePanel {...props({ onChange: (p) => changes.push(p) })} />);
    act(() => {
      buttonWithText("Two").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(changes[0].spread).toBe("both");

    act(() => {
      buttonWithText("Night").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(changes[1].presentation).toBe("night");

    act(() => {
      (document.querySelector('button[aria-label="Rotate right"]') as HTMLButtonElement).click();
    });
    expect(changes[2].rotation).toBe(90);

    act(() => {
      (document.querySelector('button[aria-label="Rotate left"]') as HTMLButtonElement).click();
    });
    expect(changes[3].rotation).toBe(270);
  });

  it("wires zoom preset menu (actual size, fit page) and reset", () => {
    const onZoomActual = vi.fn();
    const onZoomMode = vi.fn();
    const onReset = vi.fn();
    render(<PdfAppearancePanel {...props({ onZoomActual, onZoomMode, onReset })} />);

    const presetSelect = document.querySelector(
      'select[aria-label="Zoom preset"]',
    ) as HTMLSelectElement;
    act(() => {
      presetSelect.value = "actual";
      presetSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onZoomActual).toHaveBeenCalledTimes(1);

    act(() => {
      presetSelect.value = "fit-page";
      presetSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onZoomMode).toHaveBeenCalledWith("fit-page");

    act(() => {
      buttonWithText("Reset PDF settings").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("commits dock page entry on Enter or blur without jumping on each keystroke", () => {
    const onGoPage = vi.fn();
    render(
      <ReaderDock
        chapterTitle="Chapter 1"
        chapterMarks={[]}
        percent={10}
        timeLeft={null}
        chapterTimeLeft={null}
        finished={false}
        scrubValue={null}
        seeking={false}
        pageInfo={{ page: 1, pageCount: 120 }}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onScrubStart={vi.fn()}
        onScrubChange={vi.fn()}
        onScrubEnd={vi.fn()}
        onGoPage={onGoPage}
      />,
    );

    const input = document.querySelector(
      'input[aria-label="Go to page"]',
    ) as HTMLInputElement | null;
    expect(input).not.toBeNull();

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "1");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      setter.call(input, "12");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onGoPage).not.toHaveBeenCalled();

    act(() => {
      input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onGoPage).toHaveBeenCalledWith(12);

    onGoPage.mockClear();
    act(() => {
      input!.focus();
      setter.call(input, "45");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input!.blur();
    });
    expect(onGoPage).toHaveBeenCalledWith(45);
  });

  it("renders zoom, fit, and rotate controls in the PDF dock and lists R/H shortcuts (P3-5)", () => {
    const onZoomBy = vi.fn();
    const onZoomMode = vi.fn();
    const onRotate = vi.fn();
    const onTogglePan = vi.fn();

    function KeyHarness() {
      const engineRef = useRef({} as never);
      const navRef = useRef(null);
      const chromeRef = useRef(null);
      const bookmarkToggleRef = useRef(async () => "added" as const);
      const menuOpenRef = useRef(false);
      useReaderKeyboard({
        doc: { docId: "d1" } as never,
        engineRef,
        navRef,
        chromeRef,
        bookmarkToggleRef,
        isFocusMode: false,
        toggleFocusMode: vi.fn(),
        exitFocusMode: vi.fn(),
        lineFocusOpen: false,
        toggleLineFocus: vi.fn(),
        panel: null,
        closePanel: vi.fn(),
        togglePanel: vi.fn(),
        menuOpenRef,
        setMenu: vi.fn(),
        toggleSearch: vi.fn(),
        searchNext: vi.fn(),
        searchPrev: vi.fn(),
        goBack: vi.fn(),
        goForward: vi.fn(),
        onTextSize: vi.fn(),
        stepChapter: vi.fn(),
        onRotate,
        onTogglePan,
        clearSelection: vi.fn(),
        ctxMenu: null,
        clearCtxMenu: vi.fn(),
        setShortcutsGuideOpen: vi.fn(),
        reportNavigation: vi.fn(),
        showNavNotice: vi.fn(),
        announceBookmark: vi.fn(),
        setChromeVisible: vi.fn(),
      });
      return null;
    }

    render(
      <>
        <KeyHarness />
        <ReaderDock
          chapterTitle="Chapter 1"
          chapterMarks={[]}
          percent={10}
          timeLeft={null}
          chapterTimeLeft={null}
          finished={false}
          scrubValue={null}
          seeking={false}
          pageInfo={{ page: 1, pageCount: 10 }}
          onPrevious={vi.fn()}
          onNext={vi.fn()}
          onScrubStart={vi.fn()}
          onScrubChange={vi.fn()}
          onScrubEnd={vi.fn()}
          onGoPage={vi.fn()}
          pdfZoom="fit-width"
          onZoomBy={onZoomBy}
          onZoomMode={onZoomMode}
          onRotate={onRotate}
        />
        <KeyboardShortcutsDialog open={true} onClose={vi.fn()} />
      </>,
    );

    const zoomOut = document.querySelector(
      'button[aria-label="Zoom out"]',
    ) as HTMLButtonElement | null;
    const zoomIn = document.querySelector(
      'button[aria-label="Zoom in"]',
    ) as HTMLButtonElement | null;
    const fitBtn = document.querySelector(
      'button[aria-label="Fit page"]',
    ) as HTMLButtonElement | null;
    const rotBtn = document.querySelector(
      'button[aria-label="Rotate page"]',
    ) as HTMLButtonElement | null;
    expect(zoomOut).not.toBeNull();
    expect(zoomIn).not.toBeNull();
    expect(fitBtn).not.toBeNull();
    expect(rotBtn).not.toBeNull();

    act(() => {
      zoomOut!.click();
      zoomIn!.click();
      fitBtn!.click();
      rotBtn!.click();
    });
    expect(onZoomBy).toHaveBeenCalledWith(-1);
    expect(onZoomBy).toHaveBeenCalledWith(1);
    expect(onZoomMode).toHaveBeenCalledWith("fit-page");
    expect(onRotate).toHaveBeenCalledTimes(1);

    // R and H keyboard shortcuts
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true }));
    expect(onRotate).toHaveBeenCalledTimes(2);
    expect(onTogglePan).toHaveBeenCalledTimes(1);

    // Shortcuts dialog lists R and H
    const dialogText = document.body.textContent ?? "";
    expect(dialogText).toContain("Rotate");
    expect(dialogText).toContain("Hand");
  });

  it("maps numeric zoom 1 to actual without creating a duplicate custom option", () => {
    render(
      <PdfAppearancePanel
        open={true}
        prefs={{ ...DEFAULT_PDF_READER_PREFS }}
        zoom={1}
        onClose={vi.fn()}
        onChange={vi.fn()}
        onReset={vi.fn()}
        onZoomBy={vi.fn()}
        onZoomMode={vi.fn()}
        onZoomActual={vi.fn()}
      />,
    );

    const select = document.getElementById("folio-pdf-zoom-preset") as HTMLSelectElement | null;
    expect(select).not.toBeNull();
    expect(select!.value).toBe("actual");
    expect(select!.querySelector('option[value="custom"]')).toBeNull();
  });
});
