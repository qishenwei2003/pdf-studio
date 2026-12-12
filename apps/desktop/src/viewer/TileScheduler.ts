import type { RenderRequest, RenderResult } from '../types/pdf';
import { backend } from '../bridge/PdfJsBackend';

const MAX_CACHE_BYTES = 512 * 1024 * 1024; // 方案 3.1：512MB 上限

type Priority = 0 | 1 | 2; // 0=当前视口 1=相邻预加载 2=缩略图

interface QueuedTask {
  key: string;
  req: RenderRequest;
  priority: Priority;
  resolve: (r: RenderResult) => void;
  reject: (e: unknown) => void;
}

interface CacheEntry {
  bitmap: ImageBitmap;
  bytes: number;
  lastAccess: number;
}

function tileKey(req: RenderRequest): string {
  const tile = req.tileSize > 0 ? `t${req.tileX}_${req.tileY}_${req.tileSize}` : 'full';
  return `${req.docId}|${req.pageNumber}|${tile}|${req.scale.toFixed(3)}|${req.dpr.toFixed(2)}`;
}

/**
 * 瓦片调度器：LRU 缓存 + 优先级队列 + 并发控制 + 取消令牌。
 *
 * 对应方案 3.1：
 * - 固定 512MB 上限的 LRU Cache
 * - 队列优先级：当前视口 > 相邻预加载 > 缩略图
 * - 快速滚动时通过 AbortSignal 丢弃离开视口的排队任务
 */
export class TileScheduler {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<RenderResult>>();
  private queue: QueuedTask[] = [];
  private running = 0;
  private readonly concurrency = 4;
  private usedBytes = 0;
  private clock = 0;

  /** 渲染结果订阅，供视口组件刷新 */
  private listeners = new Set<(key: string, result: RenderResult) => void>();
  onRendered(listener: (key: string, result: RenderResult) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  peek(req: RenderRequest): ImageBitmap | undefined {
    const key = tileKey(req);
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    entry.lastAccess = ++this.clock;
    return entry.bitmap;
  }

  /** 请求瓦片。返回 null 表示命中缓存，结果通过 onRendered 推送。 */
  request(req: RenderRequest, priority: Priority): Promise<RenderResult | null> {
    const key = tileKey(req);

    if (req.signal?.aborted) return Promise.reject(new DOMException('已取消', 'AbortError'));

    const cached = this.cache.get(key);
    if (cached) {
      cached.lastAccess = ++this.clock;
      // 命中直接返回，同步语义由调用方处理
      return Promise.resolve({ bitmap: cached.bitmap, width: cached.bitmap.width, height: cached.bitmap.height, fromCache: true });
    }

    const existing = this.inflight.get(key);
    if (existing) return existing;

    let rejectTask: (e: unknown) => void = () => {};
    const promise = new Promise<RenderResult>((resolve, reject) => {
      rejectTask = reject;
      this.queue.push({ key, req, priority, resolve, reject });
      this.queue.sort((a, b) => a.priority - b.priority);
      this.pump();
    });
    this.inflight.set(key, promise);

    // 任务取消：从队列中移除并拒绝
    if (req.signal) {
      req.signal.addEventListener('abort', () => {
        this.queue = this.queue.filter((t) => t.key !== key);
        this.inflight.delete(key);
        rejectTask(new DOMException('已取消', 'AbortError'));
      }, { once: true });
    }

    return promise;
  }

  /** 取消某文档的所有排队任务（关闭标签页 / 快速跳转时） */
  cancelDoc(docId: string): void {
    this.queue = this.queue.filter((t) => !t.req.docId.startsWith(docId));
  }

  clear(): void {
    for (const entry of this.cache.values()) entry.bitmap.close();
    this.cache.clear();
    this.usedBytes = 0;
  }

  private pump(): void {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.running++;
      this.execute(task).finally(() => {
        this.running--;
        this.inflight.delete(task.key);
        this.pump();
      });
    }
  }

  private async execute(task: QueuedTask): Promise<void> {
    try {
      const result = await (task.req.tileSize > 0
        ? backend.renderTile(task.req)
        : backend.renderPage(task.req));

      if (task.req.signal?.aborted) {
        result.bitmap.close();
        task.reject(new DOMException('已取消', 'AbortError'));
        return;
      }

      const bytes = result.bitmap.width * result.bitmap.height * 4;
      this.cache.set(task.key, {
        bitmap: result.bitmap,
        bytes,
        lastAccess: ++this.clock,
      });
      this.usedBytes += bytes;
      this.evictIfNeeded();

      for (const l of this.listeners) l(task.key, result);
      task.resolve(result);
    } catch (err) {
      task.reject(err);
    }
  }

  /** LRU 淘汰，直至回到 512MB 上限以内 */
  private evictIfNeeded(): void {
    while (this.usedBytes > MAX_CACHE_BYTES && this.cache.size > 0) {
      let oldestKey: string | null = null;
      let oldest = Infinity;
      for (const [key, entry] of this.cache) {
        if (entry.lastAccess < oldest) {
          oldest = entry.lastAccess;
          oldestKey = key;
        }
      }
      if (!oldestKey) break;
      const entry = this.cache.get(oldestKey)!;
      entry.bitmap.close();
      this.cache.delete(oldestKey);
      this.usedBytes -= entry.bytes;
    }
  }
}

export const tileScheduler = new TileScheduler();
