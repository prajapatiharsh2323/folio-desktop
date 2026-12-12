// PDF thumbnail strip virtualizes all pages, limits concurrent renders to 2,
// follows the current page and rotation, and navigates on click (P4-3).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { PdfThumbnailStrip, THUMBNAIL_ITEM_HEIGHT } from "../src/components/PdfThumbnailStrip";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root | null = null;

describe("PdfThumbnailStrip", () => {
  beforeEach(() => {
    root = null;
    document.body.innerHTML = "";
  });

  it("virtualizes all pages, follows current page, and caps concurrent renders at 2 (P4-3)", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const render = vi.fn(async (page: number) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;
      return `data:image/jpeg;base64,${page}`;
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <PdfThumbnailStrip
          open={true}
          page={20}
          pageCount={200}
          rotation={0}
          onSelect={() => {}}
          renderThumbnail={render}
        />,
      );
      await new Promise((r) => setTimeout(r, 120));
    });

    const nav = document.querySelector(".folio-pdf-thumbnails") as HTMLElement;
    expect(nav).not.toBeNull();
    const spacer = nav.firstElementChild as HTMLElement;
    expect(spacer.style.height).toBe(`${200 * THUMBNAIL_ITEM_HEIGHT}px`);

    const buttons = Array.from(
      document.querySelectorAll(".folio-pdf-thumbnail"),
    ) as HTMLButtonElement[];
    const pages = buttons.map((b) => Number(b.getAttribute("aria-label")!.replace(/\D/g, "")));
    expect(pages).toContain(20);
    expect(pages.length).toBeLessThanOrEqual(20);
    expect(buttons.find((b) => b.getAttribute("aria-current") === "page")).not.toBeNull();
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(maxInFlight).toBeGreaterThanOrEqual(1);

    // Changing rotation clears cache and re-renders thumbnails
    const callsBeforeRotate = render.mock.calls.length;
    await act(async () => {
      root!.render(
        <PdfThumbnailStrip
          open={true}
          page={20}
          pageCount={200}
          rotation={90}
          onSelect={() => {}}
          renderThumbnail={render}
        />,
      );
      await new Promise((r) => setTimeout(r, 80));
    });
    expect(render.mock.calls.length).toBeGreaterThan(callsBeforeRotate);
  });

  it("navigates on click and renders nothing when closed", async () => {
    const onSelect = vi.fn();
    const render = vi.fn(async () => "data:image/jpeg;base64,x");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <PdfThumbnailStrip
          open={true}
          page={2}
          pageCount={5}
          onSelect={onSelect}
          renderThumbnail={render}
        />,
      );
    });
    const button = document.querySelector(".folio-pdf-thumbnail") as HTMLButtonElement;
    await act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onSelect).toHaveBeenCalled();

    await act(async () => {
      root!.render(
        <PdfThumbnailStrip
          open={false}
          page={2}
          pageCount={5}
          onSelect={onSelect}
          renderThumbnail={render}
        />,
      );
    });
    expect(document.querySelector(".folio-pdf-thumbnails")).toBeNull();
  });
});
