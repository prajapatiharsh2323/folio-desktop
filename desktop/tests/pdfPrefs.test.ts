// Additive desktop PDF preferences: first-run migration from legacy ReadingPrefs,
// global/per-document resolution, independent reset, and unknown-key safety.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { MemoryFileStore } from "../src/lib/fileStore";
import { PrefsRepo } from "../src/store/repos";
import { PdfPrefsRepo } from "../src/store/pdfPrefs";
import { libraryLayout as L } from "../src/lib/libraryPaths";
import { DEFAULT_READING_PREFS } from "../src/model/defaults";
import { DEFAULT_PDF_READER_PREFS } from "../src/model/formatPrefs";
import { serializeJson } from "../src/store/jsonio";

describe("PdfPrefsRepo", () => {
  let fs: MemoryFileStore;
  let legacy: PrefsRepo;
  let repo: PdfPrefsRepo;

  beforeEach(() => {
    fs = new MemoryFileStore();
    legacy = new PrefsRepo(fs, "/lib");
    repo = new PdfPrefsRepo(fs, "/lib", legacy);
  });

  it("migrates theme, brightness, flow and spread once on first access", async () => {
    await legacy.writeGlobal({
      ...DEFAULT_READING_PREFS,
      theme: "dark",
      brightness: 70,
      flow: "scrolled",
      spread: "both",
    });
    const first = await repo.global();
    expect(first).toMatchObject({
      theme: "dark",
      brightness: 70,
      flow: "scrolled",
      spread: "both",
      zoom: DEFAULT_PDF_READER_PREFS.zoom,
      presentation: "original",
    });
    // The schema-1 files are never touched by the migration.
    const settings = JSON.parse(await fs.readText(L.settings("/lib")));
    expect(settings.pdfZoom).toBe("");
    expect(settings.maxWidth).toBe(0);
  });

  it("resolves per-document overrides without changing global defaults", async () => {
    await legacy.writeGlobal(DEFAULT_READING_PREFS);
    const global = await repo.global();
    await repo.writeDocOverride("d1", { ...global, rotation: 90, presentation: "night" });

    const resolved = await repo.resolved("d1");
    expect(resolved.rotation).toBe(90);
    expect(resolved.presentation).toBe("night");
    expect((await repo.resolved("d2")).rotation).toBe(0);
    expect((await repo.global()).rotation).toBe(0);

    await repo.removeDocOverride("d1");
    expect((await repo.resolved("d1")).rotation).toBe(0);
  });

  it("tolerates an older partial stored record", async () => {
    await fs.writeTextAtomic(
      L.pdfPrefs("/lib"),
      serializeJson({ schema: 1, global: { theme: "warm" } }),
    );
    expect(await repo.global()).toMatchObject({
      theme: "warm",
      presentation: "original",
      direction: "ltr",
      coverFirst: true,
    });
  });

  it("preserves unknown keys written by a future desktop version", async () => {
    await fs.writeTextAtomic(
      L.pdfPrefs("/lib"),
      serializeJson({
        schema: 1,
        global: { theme: "light", futurePdfSetting: "keep-me" },
        byDoc: {},
        futureContainer: 42,
      }),
    );
    await repo.writeGlobal({ ...DEFAULT_PDF_READER_PREFS, theme: "true-black" });
    const raw = JSON.parse(await fs.readText(L.pdfPrefs("/lib")));
    expect(raw.global.futurePdfSetting).toBe("keep-me");
    expect(raw.futureContainer).toBe(42);
  });

  it("debounces rapid scheduleWriteDocOverride calls and flushes the last value (P3-1)", async () => {
    vi.useFakeTimers();
    try {
      await legacy.writeGlobal(DEFAULT_READING_PREFS);
      const base = await repo.global();
      for (let b = 60; b <= 95; b += 5) {
        (
          repo as unknown as {
            scheduleWriteDocOverride: (id: string, p: typeof base) => void;
          }
        ).scheduleWriteDocOverride("d1", { ...base, brightness: b });
      }
      // Before 400ms, nothing written to d1 yet
      expect(await repo.docOverride("d1")).toBeNull();
      await vi.advanceTimersByTimeAsync(450);
      expect((await repo.docOverride("d1"))?.brightness).toBe(95);

      // Flush writes immediately without waiting for timer
      (
        repo as unknown as {
          scheduleWriteDocOverride: (id: string, p: typeof base) => void;
        }
      ).scheduleWriteDocOverride("d1", { ...base, brightness: 42 });
      await (repo as unknown as { flush: () => Promise<void> }).flush();
      expect((await repo.docOverride("d1"))?.brightness).toBe(42);
    } finally {
      vi.useRealTimers();
    }
  });

  it("persists intra-page PDF reading positions and preserves unknown keys (P4-4)", async () => {
    const mod = await import("../src/store/pdfPositions");
    const posRepo = new mod.PdfPositionsRepo(fs, "/lib");
    await fs.writeTextAtomic(
      "/lib/user/pdf-positions.json",
      serializeJson({ schema: 1, positions: {}, extraField: "keep" }),
    );
    await posRepo.set("d1", { page: 5, offset: 0.42 });
    expect(await posRepo.get("d1")).toEqual({ page: 5, offset: 0.42 });
    const raw = JSON.parse(await fs.readText("/lib/user/pdf-positions.json"));
    expect(raw.extraField).toBe("keep");
    await posRepo.remove("d1");
    expect(await posRepo.get("d1")).toBeNull();
  });
});
