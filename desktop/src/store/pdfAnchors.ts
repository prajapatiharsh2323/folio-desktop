// Additive, desktop-only PDF highlight anchors (user/pdf-anchors.json).
// Keyed by annotation ID so backup restores need no docId remapping.
// Unknown keys survive every rewrite.

import type { FileStore } from "../lib/fileStore";
import { libraryLayout as L } from "../lib/libraryPaths";
import type { PdfHighlightAnchor } from "../pdf/highlight/anchor";
import { readJsonAsync, writeJsonAtomic } from "./jsonio";

interface StoredPdfAnchors {
  schema?: 1;
  anchors?: Record<string, PdfHighlightAnchor>;
  [key: string]: unknown;
}

export class PdfAnchorsRepo {
  constructor(
    private fs: FileStore,
    private root: string,
  ) {}

  private path(): string {
    return L.pdfAnchors(this.root);
  }

  private async readRaw(): Promise<StoredPdfAnchors | null> {
    const raw = await readJsonAsync<StoredPdfAnchors>(this.fs, this.path());
    return raw && typeof raw === "object" ? raw : null;
  }

  private async writeRaw(stored: StoredPdfAnchors): Promise<void> {
    await writeJsonAtomic(this.fs, this.path(), { schema: 1, ...stored });
  }

  async all(): Promise<Record<string, PdfHighlightAnchor>> {
    const stored = await this.readRaw();
    return stored?.anchors && typeof stored.anchors === "object" ? { ...stored.anchors } : {};
  }

  async get(annotationId: string): Promise<PdfHighlightAnchor | null> {
    const stored = await this.readRaw();
    return stored?.anchors?.[annotationId] ?? null;
  }

  async set(annotationId: string, anchor: PdfHighlightAnchor): Promise<void> {
    const stored = (await this.readRaw()) ?? {};
    const anchors = { ...(stored.anchors ?? {}), [annotationId]: anchor };
    await this.writeRaw({ ...stored, anchors });
  }

  async remove(annotationId: string): Promise<void> {
    const stored = await this.readRaw();
    if (!stored?.anchors?.[annotationId]) return;
    const anchors = { ...stored.anchors };
    delete anchors[annotationId];
    await this.writeRaw({ ...stored, anchors });
  }

  async removeMany(annotationIds: string[]): Promise<void> {
    if (annotationIds.length === 0) return;
    const stored = await this.readRaw();
    if (!stored?.anchors) return;
    let changed = false;
    const anchors = { ...stored.anchors };
    for (const id of annotationIds) {
      if (id in anchors) {
        delete anchors[id];
        changed = true;
      }
    }
    if (changed) await this.writeRaw({ ...stored, anchors });
  }

  async merge(incoming: Record<string, PdfHighlightAnchor>): Promise<number> {
    const entries = Object.entries(incoming);
    if (entries.length === 0) return 0;
    const stored = (await this.readRaw()) ?? {};
    const anchors = { ...(stored.anchors ?? {}) };
    let changed = 0;
    for (const [id, anchor] of entries) {
      anchors[id] = anchor;
      changed++;
    }
    if (changed > 0) await this.writeRaw({ ...stored, anchors });
    return changed;
  }
}
