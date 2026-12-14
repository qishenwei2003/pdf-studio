import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PageSize } from '../types/pdf';
import { PageView } from './PageView';
import { pagePixelSize } from './coords';
import { backend } from '../bridge/PdfJsBackend';
import type { AnnotationTool } from '../store/annotationStore';

interface VirtualViewerProps {
  docId: string;
  numPages: number;
  scale: number;
  scrollTop: number;
  onScroll: (top: number) => void;
  onCurrentPage: (page: number) => void;
  onScaleChange?: (newScale: number) => void;
  jumpToPage?: number | null;
  annotationTool?: AnnotationTool;
  annotationColor?: string;
  annotationRevision?: number;
  onAnnotated?: () => void;
}

const ESTIMATED_PAGE_H = 1100;
const OVERSCAN = 2;

/**
 * 虚拟滚动视口。
 * 只为可见页 ± OVERSCAN 挂载 PageView，避免 500 页文档创建 500 个 canvas。
 */
export function VirtualViewer({
  docId, numPages, scale, scrollTop, onScroll, onCurrentPage, onScaleChange, jumpToPage,
  annotationTool, annotationColor, annotationRevision, onAnnotated,
}: VirtualViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewportH, setViewportH] = useState(800);
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1);
  const [sizes, setSizes] = useState<Map<number, PageSize>>(new Map());
  const scrollRaf = useRef(0);
  const pinchRef = useRef<{ dist: number; startScale: number } | null>(null);
  const panRef = useRef<{ active: boolean; startX: number; startY: number; scrollLeft: number; scrollTop: number }>({
    active: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0,
  });
  const [panning, setPanning] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewportH(el.clientHeight));
    ro.observe(el);
    setViewportH(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onDpr = () => setDpr(window.devicePixelRatio || 1);
    window.addEventListener('resize', onDpr);
    return () => window.removeEventListener('resize', onDpr);
  }, []);

  // 预取所有页尺寸（PDF.js getPage 很轻量），用于精确虚拟定位
  useEffect(() => {
    let alive = true;
    setSizes(new Map());
    (async () => {
      for (let p = 1; p <= numPages; p++) {
        if (!alive) return;
        try {
          const s = await backend.getPageSize(docId, p);
          if (!alive) return;
          setSizes((prev) => new Map(prev).set(p, s));
        } catch { /* 单页失败不阻断整体 */ }
      }
    })();
    return () => { alive = false; };
  }, [docId, numPages]);

  const offsets = useMemo(() => {
    const arr: number[] = new Array(numPages + 1).fill(0);
    for (let p = 1; p <= numPages; p++) {
      const s = sizes.get(p);
      const h = s ? pagePixelSize(s, scale).height + 24 : ESTIMATED_PAGE_H * scale + 24;
      arr[p] = arr[p - 1] + h;
    }
    return arr;
  }, [sizes, numPages, scale]);

  const totalHeight = offsets[numPages] ?? ESTIMATED_PAGE_H * numPages;

  // 二分查找 scrollTop 对应页码
  const startPage = useMemo(() => {
    let lo = 1, hi = numPages, ans = 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] <= scrollTop) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return Math.max(1, ans - OVERSCAN);
  }, [offsets, scrollTop, numPages]);

  const endPage = useMemo(() => {
    const bottom = scrollTop + viewportH;
    let p = startPage;
    while (p < numPages && offsets[p] < bottom + viewportH * OVERSCAN) p++;
    return Math.min(numPages, p + OVERSCAN);
  }, [offsets, scrollTop, viewportH, startPage, numPages]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop;
    if (scrollRaf.current) return;
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = 0;
      onScroll(top);
      let lo = 1, hi = numPages, ans = 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (offsets[mid] <= top) { ans = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      onCurrentPage(ans);
    });
  }, [numPages, offsets, onScroll, onCurrentPage]);

  // 外部跳页（大纲/搜索命中）
  useEffect(() => {
    if (jumpToPage == null || !containerRef.current) return;
    const target = offsets[Math.max(1, Math.min(numPages, jumpToPage - 1))] ?? 0;
    containerRef.current.scrollTo({ top: target, behavior: 'smooth' });
  }, [jumpToPage, offsets, numPages]);

  const handleSize = useCallback((p: number, s: PageSize) => {
    setSizes((prev) => (prev.get(p) === s ? prev : new Map(prev).set(p, s)));
  }, []);
  const handleVisible = useCallback((p: number) => onCurrentPage(p), [onCurrentPage]);

  const visiblePages: number[] = [];
  for (let p = startPage; p <= endPage; p++) visiblePages.push(p);

  return (
    <div
      className="viewer-scroll"
      ref={containerRef}
      onScroll={handleScroll}
      style={{ cursor: annotationTool === 'hand' ? (panning ? 'grabbing' : 'grab') : undefined }}
      onMouseDown={(e) => {
        if (annotationTool !== 'hand' || !containerRef.current) return;
        panRef.current = {
          active: true,
          startX: e.clientX,
          startY: e.clientY,
          scrollLeft: containerRef.current.scrollLeft,
          scrollTop: containerRef.current.scrollTop,
        };
        setPanning(true);
      }}
      onMouseMove={(e) => {
        if (!panRef.current.active || !containerRef.current) return;
        containerRef.current.scrollLeft = panRef.current.scrollLeft - (e.clientX - panRef.current.startX);
        containerRef.current.scrollTop = panRef.current.scrollTop - (e.clientY - panRef.current.startY);
      }}
      onMouseUp={() => {
        panRef.current.active = false;
        setPanning(false);
      }}
      onMouseLeave={() => {
        panRef.current.active = false;
        setPanning(false);
      }}
      onTouchStart={(e) => {
        if (e.touches.length === 2) {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          pinchRef.current = { dist: Math.hypot(dx, dy), startScale: scale };
        }
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 2 && pinchRef.current && onScaleChange) {
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          if (pinchRef.current.dist > 10) {
            const next = Math.max(0.25, Math.min(4, pinchRef.current.startScale * (dist / pinchRef.current.dist)));
            onScaleChange(next);
          }
        }
      }}
      onTouchEnd={(e) => {
        if (e.touches.length < 2) pinchRef.current = null;
      }}
    >
      <div className="viewer-spacer" style={{ height: totalHeight, position: 'relative' }}>
        {visiblePages.map((p) => (
          <div
            key={`${docId}-${p}`}
            className="viewer-page-slot"
            style={{ position: 'absolute', top: offsets[p - 1], left: 0, right: 0, paddingBottom: 24 }}
          >
            <div className="viewer-page-center">
              <PageView
                docId={docId}
                pageNumber={p}
                scale={scale}
                dpr={dpr}
                onSize={handleSize}
                onVisible={handleVisible}
                annotationTool={annotationTool}
                annotationColor={annotationColor}
                annotationRevision={annotationRevision}
                onAnnotated={onAnnotated}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
