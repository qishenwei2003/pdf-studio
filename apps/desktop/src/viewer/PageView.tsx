import { useEffect, useRef, useState } from 'react';
import type { PageSize } from '../types/pdf';
import { backend } from '../bridge/PdfJsBackend';
import { tileScheduler } from './TileScheduler';
import { pagePixelSize, TILE_SIZE_CSS, TILE_THRESHOLD } from './coords';
import { AnnotationLayer } from './AnnotationLayer';
import type { AnnotationTool } from '../store/annotationStore';

interface PageViewProps {
  docId: string;
  pageNumber: number;
  scale: number;
  dpr: number;
  onSize?: (pageNumber: number, size: PageSize) => void;
  onVisible?: (pageNumber: number) => void;
  annotationTool?: AnnotationTool;
  annotationColor?: string;
  annotationRevision?: number;
  onAnnotated?: () => void;
}

/** 把 ImageBitmap 绘制到指定 canvas */
function BitmapCanvas({ bitmap, width, height }: { bitmap: ImageBitmap; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0);
  }, [bitmap, width, height]);
  return <canvas ref={ref} style={{ width: '100%', height: '100%', display: 'block' }} />;
}

/**
 * 单页视图。
 * ≤150%：整页渲染；>150%：按 512px 切瓦片，仅请求视口内瓦片。
 */
export function PageView({ docId, pageNumber, scale, dpr, onSize, onVisible, annotationTool, annotationColor, annotationRevision, onAnnotated }: PageViewProps) {
  const [size, setSize] = useState<PageSize | null>(null);
  const [fullBitmap, setFullBitmap] = useState<ImageBitmap | null>(null);
  const [fullDims, setFullDims] = useState({ width: 0, height: 0 });
  const [tiles, setTiles] = useState<Map<string, { bitmap: ImageBitmap; width: number; height: number }>>(new Map());
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    backend.getPageSize(docId, pageNumber).then((s) => {
      if (!alive) return;
      setSize(s);
      onSize?.(pageNumber, s);
    }).catch((e) => console.error('[PageView] 获取页面尺寸失败', e));
    return () => { alive = false; };
  }, [docId, pageNumber, onSize]);

  // IntersectionObserver 驱动当前页码 + 视口瓦片优先级
  const [visibleRange, setVisibleRange] = useState<{ top: number; bottom: number } | null>(null);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          setVisibleRange(null);
          return;
        }
        const rect = entry.boundingClientRect;
        const root = entry.rootBounds;
        // 页面在滚动容器中的可见 CSS 像素区间
        const top = root ? Math.max(0, root.top - rect.top) : 0;
        const bottom = root ? Math.min(rect.height, root.bottom - rect.top) : rect.height;
        setVisibleRange({ top, bottom });
        onVisible?.(pageNumber);
      },
      // 上下各预加载一屏（方案 3.1）
      { rootMargin: '100% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [pageNumber, onVisible]);

  useEffect(() => {
    if (!size || !visibleRange) return;
    const ac = new AbortController();
    const px = pagePixelSize(size, scale);
    const priority = 0; // 当前视口

    if (scale <= TILE_THRESHOLD) {
      tileScheduler.request({
        docId, pageNumber, scale, dpr, tileX: 0, tileY: 0, tileSize: 0, signal: ac.signal,
      }, priority).then((r) => {
        if (!r || ac.signal.aborted) return;
        setFullBitmap(r.bitmap);
        setFullDims({ width: r.width, height: r.height });
      }).catch((e) => {
        if (e?.name !== 'AbortError') console.error('[PageView] 整页渲染失败', e);
      });
      return () => ac.abort();
    }

    // 高倍缩放：仅请求与可见区间相交的瓦片行，额外预加载 1 圈
    const cols = Math.ceil(px.width / TILE_SIZE_CSS);
    const rowStart = Math.max(0, Math.floor(visibleRange.top / TILE_SIZE_CSS) - 1);
    const rowEnd = Math.min(
      Math.ceil(px.height / TILE_SIZE_CSS) - 1,
      Math.floor(visibleRange.bottom / TILE_SIZE_CSS) + 1,
    );
    const requests: { x: number; y: number }[] = [];
    for (let y = rowStart; y <= rowEnd; y++) {
      for (let x = 0; x < cols; x++) requests.push({ x, y });
    }

    requests.forEach(({ x, y }) => {
      tileScheduler.request({
        docId, pageNumber, scale, dpr,
        tileX: x, tileY: y, tileSize: TILE_SIZE_CSS, signal: ac.signal,
      }, priority).then((r) => {
        if (!r || ac.signal.aborted) return;
        setTiles((prev) => {
          const next = new Map(prev);
          next.set(`${x}_${y}`, { bitmap: r.bitmap, width: r.width, height: r.height });
          return next;
        });
      }).catch((e) => {
        if (e?.name !== 'AbortError') console.error('[PageView] 瓦片渲染失败', e);
      });
    });

    return () => ac.abort();
  }, [docId, pageNumber, scale, dpr, size, visibleRange]);

  // 切换模式时清理另一种模式的位图引用（缓存中的 ImageBitmap 由调度器负责关闭）
  useEffect(() => {
    if (scale > TILE_THRESHOLD) setFullBitmap(null);
    else setTiles(new Map());
  }, [scale]);

  const px = size ? pagePixelSize(size, scale) : { width: 0, height: 0 };

  return (
    <div
      ref={containerRef}
      className="page-view"
      style={{ width: px.width || 600, height: px.height || 800, position: 'relative' }}
      data-page={pageNumber}
    >
      {!size && <div className="page-placeholder">页面 {pageNumber} 加载中…</div>}
      {size && scale <= TILE_THRESHOLD && fullBitmap && (
        <BitmapCanvas bitmap={fullBitmap} width={fullDims.width} height={fullDims.height} />
      )}
      {size && scale > TILE_THRESHOLD && (
        <>
          {[...tiles.entries()].map(([key, t]) => {
            const [x, y] = key.split('_').map(Number);
            return (
              <div
                key={key}
                style={{
                  position: 'absolute',
                  left: x * TILE_SIZE_CSS,
                  top: y * TILE_SIZE_CSS,
                  width: TILE_SIZE_CSS,
                  height: TILE_SIZE_CSS,
                  overflow: 'hidden',
                }}
              >
                <BitmapCanvas bitmap={t.bitmap} width={t.width} height={t.height} />
              </div>
            );
          })}
        </>
      )}
      {size && annotationTool && annotationTool !== 'select' && (
        <AnnotationLayer
          docId={docId}
          pageNumber={pageNumber}
          pageSize={size}
          scale={scale}
          tool={annotationTool}
          color={annotationColor ?? '#ffd633'}
          revision={annotationRevision ?? 0}
          onMutated={() => onAnnotated?.()}
        />
      )}
      <span className="page-label">{pageNumber}</span>
    </div>
  );
}
