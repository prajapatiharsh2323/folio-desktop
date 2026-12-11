import { describe, it, expect, vi, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act, useRef } from "react";
import { SelectionToolbar } from "../src/components/SelectionToolbar";
import { useReaderKeyboard } from "../src/screens/reader/useReaderKeyboard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SelectionToolbar positioning (P2-5)", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
    vi.restoreAllMocks();
  });

  it("flips below the selection when there is no room above and clamps inside the window", () => {
    Object.defineProperty(window, "innerWidth", { value: 500, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 400, configurable: true });

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          left: 0,
          top: 0,
          width: 280,
          height: 40,
          right: 280,
          bottom: 40,
        }) as DOMRect,
    );

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    act(() => {
      root!.render(
        <SelectionToolbar
          rect={{ top: 12, left: 420, bottom: 32, right: 490 }}
          onHighlight={vi.fn()}
          onNote={vi.fn()}
          onCopy={vi.fn()}
          onShare={vi.fn()}
          onCopyCitation={vi.fn()}
        />,
      );
    });

    const toolbar = host.querySelector('[role="toolbar"]') as HTMLElement;
    // Near top edge (top=12 < 40+8): should flip below rect.bottom (32 + 8 = 40)
    expect(parseFloat(toolbar.style.top)).toBe(40);
    // Near right edge: left clamped to window.innerWidth (500) - width (280) - 8 = 212
    expect(parseFloat(toolbar.style.left)).toBe(212);

    // Near left edge and plenty of room above
    act(() => {
      root!.render(
        <SelectionToolbar
          rect={{ top: 120, left: 2, bottom: 140, right: 30 }}
          onHighlight={vi.fn()}
          onNote={vi.fn()}
          onCopy={vi.fn()}
          onShare={vi.fn()}
          onCopyCitation={vi.fn()}
        />,
      );
    });
    expect(parseFloat(toolbar.style.top)).toBe(120 - 40 - 8);
    expect(parseFloat(toolbar.style.left)).toBe(8);
  });

  it("highlights the active selection on keys 1 to 4", () => {
    const onHighlightSelection = vi.fn((_color: string) => true);
    function Harness() {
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
        onHighlightSelection,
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

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root!.render(<Harness />);
    });

    for (const key of ["1", "2", "3", "4"]) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
    expect(onHighlightSelection.mock.calls.map((c) => c[0])).toEqual([
      "yellow",
      "green",
      "blue",
      "pink",
    ]);
  });
});
