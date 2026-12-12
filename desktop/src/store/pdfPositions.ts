// Additive, desktop-only intra-page PDF reading positions (P4-4).
// Stored outside schema-1 progress.json so mobile compatibility stays untouched.
import type { FileStore } from "../lib/fileStore";
import { libraryLayout as L } from "../lib/libraryPaths";
import { PathMutex } from "../lib/mutex";
import { readJsonAsync, writeJsonAtomic } from "./jsonio";

export interface PdfIntraPagePosition {
  page: number;
  /** 0..1 vertical offset within the page box */
  offset: number;
}

interface StoredPdfPositions {
  schema?: 1;
  positions?: Record<string, PdfIntraPagePosition>;
  [key: string]: unknown;
}

export class PdfPositionsRepo {
  private mutex = new PathMutex();

  constructor(
    private fs: FileStore,
    private root: string,
  ) {}

  private path(): string {
    return L.pdfPositions(this.root);
  }

  private async read(): Promise<StoredPdfPositions> {
    const raw = await readJsonAsync<StoredPdfPositions>(this.fs, this.path());
    return raw && typeof raw === "object" ? raw : { schema: 1, positions: {} };
  }

  private async write(stored: StoredPdfPositions): Promise<void> {
    await writeJsonAtomic(this.fs, this.path(), { schema: 1, ...stored });
  }

  async get(docId: string): Promise<PdfIntraPagePosition | null> {
    return this.mutex.run(this.path(), async () => {
      const stored = await this.read();
      const entry = stored.positions?.[docId];
      if (!entry || typeof entry.page !== "number" || typeof entry.offset !== "number") {
        return null;
      }
      return entry;
    });
  }

  async set(docId: string, pos: PdfIntraPagePosition): Promise<void> {
    return this.mutex.run(this.path(), async () => {
      const stored = await this.read();
      const positions = { ...(stored.positions ?? {}) };
      positions[docId] = {
        page: pos.page,
        offset: Math.min(1, Math.max(0, Number(pos.offset.toFixed(4)))),
      };
      await this.write({ ...stored, positions });
    });
  }

  async remove(docId: string): Promise<void> {
    return this.mutex.run(this.path(), async () => {
      const stored = await this.read();
      if (!stored.positions || !(docId in stored.positions)) return;
      const positions = { ...stored.positions };
      delete positions[docId];
      await this.write({ ...stored, positions });
    });
  }
}
