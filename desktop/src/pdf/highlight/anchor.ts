// Pure PDF highlight anchor capture, rotation math, and quad merging (P2-1 / P2-2).
// Quads are stored as [x, y, width, height] fractions (0..1) of the page at
// user rotation 0 (with the page's own /Rotate already applied by pdf.js).

export type PdfQuad = [number, number, number, number];

export interface PdfAnchorPart {
  page: number;
  start: number;
  end: number;
  quads: PdfQuad[];
}

export interface PdfHighlightAnchor {
  quoteHash: string;
  parts: PdfAnchorPart[];
}

/** Canonical page string: each text item's `str` in order, plus a newline
 *  where `hasEOL` is set. Built directly from pdf.js text content. */
export function canonicalPageText(content: {
  items: Array<{ str?: string; hasEOL?: boolean }>;
}): string {
  let out = "";
  for (const item of content.items) {
    if (typeof item.str === "string") out += item.str;
    if (item.hasEOL) out += "\n";
  }
  return out;
}

/** Deterministic 64-bit FNV-1a hex digest of normalized quote text. */
export function quoteHash(quote: string): string {
  const norm = quote.replace(/\s+/g, " ").trim().toLowerCase();
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < norm.length; i++) {
    const code = norm.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

/** Normalize a screen/DOM rect relative to `pageRect` and unrotate from
 *  `userRotation` back to user rotation 0. */
export function unrotateRect(
  rect: { left: number; top: number; width: number; height: number },
  pageRect: { left: number; top: number; width: number; height: number },
  userRotation: 0 | 90 | 180 | 270 = 0,
): PdfQuad {
  const rx = (rect.left - pageRect.left) / pageRect.width;
  const ry = (rect.top - pageRect.top) / pageRect.height;
  const rw = rect.width / pageRect.width;
  const rh = rect.height / pageRect.height;
  let quad: PdfQuad;
  switch (userRotation) {
    case 90:
      quad = [ry, 1 - rx - rw, rh, rw];
      break;
    case 180:
      quad = [1 - rx - rw, 1 - ry - rh, rw, rh];
      break;
    case 270:
      quad = [1 - ry - rh, rx, rh, rw];
      break;
    default:
      quad = [rx, ry, rw, rh];
  }
  return quad.map((n) => Math.round(n * 100000) / 100000) as PdfQuad;
}

/** Rotate a user-rotation-0 quad into the current `userRotation` for painting. */
export function rotateQuad(quad: PdfQuad, userRotation: 0 | 90 | 180 | 270 = 0): PdfQuad {
  const [x, y, w, h] = quad;
  switch (userRotation) {
    case 90:
      return [1 - y - h, x, h, w];
    case 180:
      return [1 - x - w, 1 - y - h, w, h];
    case 270:
      return [y, 1 - x - w, h, w];
    default:
      return quad;
  }
}

/** Merge overlapping or adjacent normalized quads on the same horizontal line. */
export function mergeQuadsOnLine(quads: PdfQuad[]): PdfQuad[] {
  if (quads.length <= 1) return quads;
  const lines: PdfQuad[][] = [];
  for (const q of quads) {
    const [, y, , h] = q;
    const line = lines.find((group) => {
      const [, ry, , rh] = group[0];
      const overlap = Math.min(ry + rh, y + h) - Math.max(ry, y);
      return overlap > 0.5 * Math.min(rh, h);
    });
    if (line) line.push(q);
    else lines.push([q]);
  }
  const out: PdfQuad[] = [];
  for (const line of lines) {
    line.sort((a, b) => a[0] - b[0]);
    let [cx, cy, cw, ch] = line[0];
    for (let i = 1; i < line.length; i++) {
      const [nx, ny, nw, nh] = line[i];
      const maxGap = Math.max(0.02, Math.min(ch, nh) * 2);
      if (nx <= cx + cw + maxGap) {
        const right = Math.max(cx + cw, nx + nw);
        const bottom = Math.max(cy + ch, ny + nh);
        cx = Math.min(cx, nx);
        cy = Math.min(cy, ny);
        cw = right - cx;
        ch = bottom - cy;
      } else {
        out.push([cx, cy, cw, ch]);
        [cx, cy, cw, ch] = [nx, ny, nw, nh];
      }
    }
    out.push([cx, cy, cw, ch]);
  }
  return out;
}

/** Build a whitespace-collapsed string and index map back to raw offsets. */
function buildNormalizedMap(raw: string): { norm: string; map: number[] } {
  const chars: string[] = [];
  const map: number[] = [];
  let pendingSpace = false;
  let started = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      pendingSpace = started;
      continue;
    }
    if (pendingSpace) {
      chars.push(" ");
      map.push(i);
      pendingSpace = false;
    }
    started = true;
    chars.push(ch.toLowerCase());
    map.push(i);
  }
  return { norm: chars.join(""), map };
}

function textNodesInLayer(textLayer: HTMLElement): Text[] {
  const out: Text[] = [];
  const doc = textLayer.ownerDocument;
  const walker = doc.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const parent = node.parentElement;
    if (!parent?.closest(".endOfContent")) {
      out.push(node as Text);
    }
    node = walker.nextNode();
  }
  return out;
}

/** Restrict `fullRange` to `textLayer`, then locate `[start, end]` in `canonical`
 *  disambiguated by the DOM preceding context. */
export function locateRangeInCanonical(
  textLayer: HTMLElement,
  fullRange: Range,
  canonical: string,
): { start: number; end: number; prefix: string; suffix: string; subRange: Range } | null {
  const nodes = textNodesInLayer(textLayer);
  if (nodes.length === 0) return null;

  const doc = textLayer.ownerDocument;
  const layerRange = doc.createRange();
  layerRange.setStart(nodes[0], 0);
  const lastNode = nodes[nodes.length - 1];
  layerRange.setEnd(lastNode, lastNode.data.length);

  // Intersect fullRange with layerRange
  const subRange = doc.createRange();
  const startCmp = fullRange.compareBoundaryPoints(Range.START_TO_START, layerRange);
  if (startCmp <= 0) {
    subRange.setStart(layerRange.startContainer, layerRange.startOffset);
  } else {
    subRange.setStart(fullRange.startContainer, fullRange.startOffset);
  }
  const endCmp = fullRange.compareBoundaryPoints(Range.END_TO_END, layerRange);
  if (endCmp >= 0) {
    subRange.setEnd(layerRange.endContainer, layerRange.endOffset);
  } else {
    subRange.setEnd(fullRange.endContainer, fullRange.endOffset);
  }

  const selectedRaw = subRange.toString();
  const selectedNorm = selectedRaw.replace(/\s+/g, " ").trim().toLowerCase();
  if (!selectedNorm) return null;

  // Build preceding DOM text up to subRange.start
  const beforeRange = doc.createRange();
  beforeRange.setStart(layerRange.startContainer, layerRange.startOffset);
  beforeRange.setEnd(subRange.startContainer, subRange.startOffset);
  const domPrefix = beforeRange
    .toString()
    .replace(/\s+/g, " ")
    .replace(/^\s+/, "")
    .toLowerCase();
  beforeRange.detach?.();
  layerRange.detach?.();

  const { norm: canonNorm, map } = buildNormalizedMap(canonical);
  const candidates: number[] = [];
  let from = 0;
  while (from <= canonNorm.length - selectedNorm.length) {
    const idx = canonNorm.indexOf(selectedNorm, from);
    if (idx < 0) break;
    candidates.push(idx);
    from = idx + 1;
  }
  if (candidates.length === 0) {
    return { start: 0, end: 0, prefix: "", suffix: "", subRange };
  }

  let bestIdx = candidates[0];
  if (candidates.length > 1 && domPrefix) {
    let bestScore = -1;
    const tail = domPrefix.slice(-64);
    for (const idx of candidates) {
      const cPre = canonNorm.slice(Math.max(0, idx - 64), idx);
      let matchLen = 0;
      const maxCheck = Math.min(tail.length, cPre.length);
      for (let k = 1; k <= maxCheck; k++) {
        if (tail[tail.length - k] === cPre[cPre.length - k]) matchLen++;
        else break;
      }
      if (matchLen > bestScore) {
        bestScore = matchLen;
        bestIdx = idx;
      }
    }
  }

  const start = map[bestIdx] ?? 0;
  const lastNormIdx = bestIdx + selectedNorm.length - 1;
  const end = (map[lastNormIdx] ?? start) + 1;
  const prefix = canonical.slice(Math.max(0, start - 32), start).replace(/^\s+/, "");
  const suffix = canonical.slice(end, Math.min(canonical.length, end + 32)).replace(/\s+$/, "");

  return { start, end, prefix, suffix, subRange };
}

/** Capture one page's anchor part (canonical offsets + unrotated merged quads). */
export function capturePageAnchorPart(
  page: number,
  pageEl: HTMLElement,
  fullRange: Range,
  canonical: string,
  userRotation: 0 | 90 | 180 | 270 = 0,
): { part: PdfAnchorPart; prefix: string; suffix: string } | null {
  const textLayer = pageEl.querySelector(".textLayer, .folio-pdf-textlayer") as HTMLElement | null;
  if (!textLayer) return null;
  const located = locateRangeInCanonical(textLayer, fullRange, canonical);
  if (!located) return null;

  const pageRect = pageEl.getBoundingClientRect();
  const quads: PdfQuad[] = [];
  if (pageRect.width > 0 && pageRect.height > 0) {
    for (const r of Array.from(located.subRange.getClientRects())) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      quads.push(unrotateRect(r, pageRect, userRotation));
    }
  }
  located.subRange.detach?.();

  return {
    part: {
      page,
      start: located.start,
      end: located.end,
      quads: mergeQuadsOnLine(quads),
    },
    prefix: located.prefix,
    suffix: located.suffix,
  };
}
