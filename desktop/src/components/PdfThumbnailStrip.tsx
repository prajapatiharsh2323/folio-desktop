// Page thumbnail strip for fixed-layout documents. Virtualizes all pages,
// caps concurrent renders at 2 so scrolling never stalls the active page, and
// follows both the current page and rotation.
import { useEffect, useRef, useState } from "react";

export const THUMBNAIL_ITEM_HEIGHT = 128;
const MAX_CONCURRENT = 2;
const OVERSCAN = 4;
const MAX_CACHE_ENTRIES = 80;

interface PdfThumbnailStripProps {
  open: boolean;
  page: number;
  pageCount: number;
  rotation?: number;
  onSelect: (page: number) => void;
  renderThumbnail: (page: number) => Promise<string | null>;
}

export function PdfThumbnailStrip({
  open,
  page,
  pageCount,
  rotation = 0,
  onSelect,
  renderThumbnail,
}: PdfThumbnailStripProps) {
  const navRef = useRef<HTMLElement | null>(null);
  const cache = useRef(new Map<number, string | null>());
  const inFlightPages = useRef(new Set<number>());
  const queueRef = useRef<number[]>([]);
  const activeWorkersRef = useRef(0);
  const mountedRef = useRef(true);
  const lastRotationRef = useRef(rotation);
  const genRef = useRef(0);
  const [images, setImages] = useState<Map<number, string | null>>(() => new Map());
  const [scrollTop, setScrollTop] = useState(0);
  const [viewHeight, setViewHeight] = useState(600);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Invalidate cached thumbnails when page rotation changes.
  if (lastRotationRef.current !== rotation) {
    lastRotationRef.current = rotation;
    genRef.current++;
    cache.current.clear();
    inFlightPages.current.clear();
    queueRef.current = [];
  }

  // Follow the active page when it moves outside the visible viewport.
  useEffect(() => {
    if (!open || pageCount <= 0) return;
    const nav = navRef.current;
    const h = nav && nav.clientHeight > 0 ? nav.clientHeight : 600;
    setViewHeight(h);
    const itemTop = (page - 1) * THUMBNAIL_ITEM_HEIGHT;
    const itemBottom = itemTop + THUMBNAIL_ITEM_HEIGHT;
    const currentTop = nav ? nav.scrollTop : scrollTop;
    if (itemTop < currentTop || itemBottom > currentTop + h) {
      const nextTop = Math.max(0, itemTop - h / 2 + THUMBNAIL_ITEM_HEIGHT / 2);
      if (nav) nav.scrollTop = nextTop;
      setScrollTop(nextTop);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, page, pageCount]);

  const startPage = Math.max(1, Math.floor(scrollTop / THUMBNAIL_ITEM_HEIGHT) + 1 - OVERSCAN);
  const endPage = Math.min(
    pageCount,
    Math.ceil((scrollTop + viewHeight) / THUMBNAIL_ITEM_HEIGHT) + OVERSCAN,
  );

  // Render missing thumbnails in the visible window with at most 2 concurrent tasks.
  useEffect(() => {
    if (!open || pageCount <= 0) return;
    const missing: number[] = [];
    for (let p = startPage; p <= endPage; p++) {
      if (!cache.current.has(p) && !inFlightPages.current.has(p)) {
        missing.push(p);
      }
    }
    if (missing.length === 0) {
      setImages(new Map(cache.current));
      return;
    }
    // Prioritize pages closest to the current reading page.
    missing.sort((a, b) => Math.abs(a - page) - Math.abs(b - page));
    queueRef.current = missing;

    const runWorker = async () => {
      activeWorkersRef.current++;
      try {
        while (mountedRef.current && queueRef.current.length > 0) {
          const p = queueRef.current.shift();
          if (p === undefined) break;
          if (cache.current.has(p) || inFlightPages.current.has(p)) continue;
          const gen = genRef.current;
          inFlightPages.current.add(p);
          try {
            const data = await renderThumbnail(p).catch(() => null);
            if (!mountedRef.current || gen !== genRef.current) continue;
            cache.current.set(p, data);
            if (cache.current.size > MAX_CACHE_ENTRIES) {
              const oldest = cache.current.keys().next().value;
              if (oldest !== undefined) cache.current.delete(oldest);
            }
            setImages(new Map(cache.current));
          } finally {
            inFlightPages.current.delete(p);
          }
        }
      } finally {
        activeWorkersRef.current--;
      }
    };

    while (activeWorkersRef.current < MAX_CONCURRENT && queueRef.current.length > 0) {
      void runWorker();
    }
  }, [open, startPage, endPage, page, pageCount, rotation, renderThumbnail]);

  if (!open) return null;

  const visiblePages: number[] = [];
  for (let p = startPage; p <= endPage; p++) {
    visiblePages.push(p);
  }

  return (
    <nav
      ref={navRef}
      className="folio-pdf-thumbnails"
      aria-label="Page thumbnails"
      onScroll={(e) => {
        const el = e.currentTarget;
        setScrollTop(el.scrollTop);
        if (el.clientHeight > 0) setViewHeight(el.clientHeight);
      }}
    >
      <div
        className="folio-pdf-thumbnails__spacer"
        style={{
          height: `${pageCount * THUMBNAIL_ITEM_HEIGHT}px`,
          paddingTop: `${(startPage - 1) * THUMBNAIL_ITEM_HEIGHT}px`,
          boxSizing: "border-box",
        }}
      >
        {visiblePages.map((p) => (
          <button
            key={p}
            type="button"
            className={`folio-pdf-thumbnail${p === page ? " is-active" : ""}`}
            aria-label={`Go to page ${p}`}
            aria-current={p === page ? "page" : undefined}
            onClick={() => onSelect(p)}
          >
            {images.get(p) ? (
              <img src={images.get(p)!} alt="" />
            ) : (
              <span className="folio-pdf-thumbnail__fallback">{p}</span>
            )}
            <span className="folio-pdf-thumbnail__label">{p}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
