import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  DocumentHandle,
  OpenOptions,
  OutlineNode,
  PageSize,
  PdfBackend,
  RenderRequest,
  RenderResult,
  SearchHit,
  TextContent,
  TextItem,
} from '../types/pdf';

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

type Doc = PDFDocumentProxy;

/** PDF.js 的 TextItem 结构子集，用于类型收窄 */
interface RawTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
  dir?: string;
  hasEOL?: boolean;
}

/**
 * Phase 1 临时渲染后端：PDF.js。
 *
 * 这是唯一与具体引擎耦合的文件。未来接入 C++ pdf-engine 时，
 * 只需新增 NativeBackend 实现同一 PdfBackend 接口，UI 层无需改动。
 */
export class PdfJsBackend implements PdfBackend<Doc> {
  readonly name = 'PDF.js (Phase 1 temporary backend)';

  private readonly docs = new Map<string, DocumentHandle<Doc>>();
  private readonly pages = new Map<string, PDFPageProxy>();
  /** 每页纯文本索引，供全文搜索复用 */
  private readonly textIndex = new Map<string, string[]>();
  private seq = 0;

  private pageKey(docId: string, pageNumber: number): string {
    return `${docId}#${pageNumber}`;
  }

  private async getDoc(docId: string): Promise<Doc> {
    const handle = this.docs.get(docId);
    if (!handle) throw new Error(`[PdfJsBackend] 文档未打开: ${docId}`);
    return handle.raw;
  }

  private async getPage(docId: string, pageNumber: number): Promise<PDFPageProxy> {
    const key = this.pageKey(docId, pageNumber);
    let page = this.pages.get(key);
    if (!page) {
      const doc = await this.getDoc(docId);
      page = await doc.getPage(pageNumber);
      this.pages.set(key, page);
    }
    return page;
  }

  async openDocument(data: ArrayBuffer, options: OpenOptions): Promise<DocumentHandle<Doc>> {
    const task = pdfjs.getDocument({
      data: new Uint8Array(data),
      password: options.password,
      // 安全沙箱：Phase 1 不执行 PDF 内嵌 JavaScript（对应方案 4. 安全沙箱）
      disableFontFace: false,
      isEvalSupported: false,
      useSystemFonts: true,
    });
    const doc = await task.promise;
    const docId = `doc-${++this.seq}`;
    const handle: DocumentHandle<Doc> = {
      docId,
      name: options.name,
      numPages: doc.numPages,
      raw: doc,
    };
    this.docs.set(docId, handle);
    return handle;
  }

  async closeDocument(docId: string): Promise<void> {
    const handle = this.docs.get(docId);
    if (handle) {
      await handle.raw.destroy();
      this.docs.delete(docId);
    }
    for (const key of [...this.pages.keys()]) {
      if (key.startsWith(`${docId}#`)) this.pages.delete(key);
    }
    this.textIndex.delete(docId);
  }

  async getPageSize(docId: string, pageNumber: number): Promise<PageSize> {
    const page = await this.getPage(docId, pageNumber);
    const vp = page.getViewport({ scale: 1 });
    return { width: vp.width, height: vp.height };
  }

  private async render(req: RenderRequest, tiled: boolean): Promise<RenderResult> {
    if (req.signal?.aborted) throw new DOMException('渲染已取消', 'AbortError');

    const page = await this.getPage(req.docId, req.pageNumber);
    // 视觉缩放 × 设备像素比 = 实际渲染倍率
    const effectiveScale = req.scale * req.dpr;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('[PdfJsBackend] 无法获取 2D 上下文');

    let width: number;
    let height: number;
    let viewport: ReturnType<PDFPageProxy['getViewport']>;

    if (tiled) {
      const px = Math.round(req.tileSize * req.dpr);
      width = px;
      height = px;
      canvas.width = px;
      canvas.height = px;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, px, px);
      // offset 为设备像素，把瓦片左上角平移到画布原点
      viewport = page.getViewport({
        scale: effectiveScale,
        offsetX: -req.tileX * px,
        offsetY: -req.tileY * px,
      });
    } else {
      viewport = page.getViewport({ scale: effectiveScale });
      width = Math.ceil(viewport.width);
      height = Math.ceil(viewport.height);
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
    }

    const task = page.render({
      canvasContext: ctx,
      viewport,
      background: '#ffffff',
    });

    // 取消令牌：离开视口的排队任务立即丢弃，避免浪费渲染线程
    if (req.signal) {
      if (req.signal.aborted) {
        task.cancel();
        throw new DOMException('渲染已取消', 'AbortError');
      }
      req.signal.addEventListener('abort', () => task.cancel(), { once: true });
    }

    await task.promise;

    const bitmap = await createImageBitmap(canvas);
    if (req.signal?.aborted) {
      bitmap.close();
      throw new DOMException('渲染已取消', 'AbortError');
    }
    return { bitmap, width, height, fromCache: false };
  }

  renderPage(req: RenderRequest): Promise<RenderResult> {
    return this.render(req, false);
  }

  renderTile(req: RenderRequest): Promise<RenderResult> {
    return this.render(req, true);
  }

  async getTextContent(docId: string, pageNumber: number): Promise<TextContent> {
    const page = await this.getPage(docId, pageNumber);
    const raw = await page.getTextContent();
    const items: TextItem[] = [];
    for (const item of raw.items as RawTextItem[]) {
      if (typeof item.str !== 'string' || item.str.length === 0) continue;
      items.push({
        str: item.str,
        transform: item.transform ?? [1, 0, 0, 1, 0, 0],
        width: item.width ?? 0,
        height: item.height ?? 0,
        dir: item.dir ?? 'ltr',
        hasEOL: item.hasEOL ?? false,
      });
    }
    return { items };
  }

  async renderHiResPngBase64(docId: string, pageNumber: number, targetScale = 3.0): Promise<{
    pngBase64: string;
    imgWidth: number;
    imgHeight: number;
    pageWidth: number;
    pageHeight: number;
  }> {
    const page = await this.getPage(docId, pageNumber);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: targetScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('无法创建离屏 OCR 画布');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return {
      pngBase64: canvas.toDataURL('image/png').split(',')[1],
      imgWidth: canvas.width,
      imgHeight: canvas.height,
      pageWidth: vp1.width,
      pageHeight: vp1.height,
    };
  }

  async getViewportTextRuns(docId: string, pageNumber: number): Promise<{
    str: string;
    pdfX: number;
    pdfY: number;
    pdfW: number;
    pdfH: number;
    fontSize: number;
    cssX: number;
    cssY: number;
    cssW: number;
    cssH: number;
  }[]> {
    const page = await this.getPage(docId, pageNumber);
    const vp = page.getViewport({ scale: 1 });
    const raw = await page.getTextContent();
    const fragments: {
      str: string;
      pdfX: number;
      pdfY: number;
      pdfW: number;
      pdfH: number;
      fontSize: number;
      cssX: number;
      cssY: number;
      cssW: number;
      cssH: number;
    }[] = [];

    for (const item of raw.items as RawTextItem[]) {
      if (typeof item.str !== 'string' || item.str.trim().length === 0) continue;
      const tr = item.transform ?? [1, 0, 0, 1, 0, 0];
      const tx = pdfjs.Util.transform(vp.transform, tr);
      const fontSize = Math.max(8, Math.hypot(tr[2], tr[3]) || item.height || 12);
      const cssH = Math.max(10, Math.hypot(tx[2], tx[3]) || item.height || fontSize);
      const cssW = Math.max(6, item.width || item.str.length * fontSize * 0.55);
      fragments.push({
        str: item.str,
        pdfX: tr[4],
        pdfY: tr[5],
        pdfW: cssW,
        pdfH: fontSize,
        fontSize,
        cssX: tx[4],
        cssY: tx[5] - cssH,
        cssW,
        cssH: cssH + 3,
      });
    }

    // Merge fragments on the same visual line into logical sentences/lines
    fragments.sort((a, b) => (Math.abs(a.cssY - b.cssY) < 4 ? a.cssX - b.cssX : a.cssY - b.cssY));
    const lines: typeof fragments = [];
    for (const f of fragments) {
      const prev = lines[lines.length - 1];
      if (
        prev &&
        Math.abs(prev.cssY - f.cssY) <= Math.max(prev.fontSize, f.fontSize) * 0.5 &&
        f.cssX - (prev.cssX + prev.cssW) <= Math.max(prev.fontSize, f.fontSize) * 1.8 &&
        f.cssX >= prev.cssX - 4
      ) {
        const gap = f.cssX - (prev.cssX + prev.cssW);
        if (gap > prev.fontSize * 0.25 && !prev.str.endsWith(' ') && !f.str.startsWith(' ')) {
          prev.str += ' ';
        }
        prev.str += f.str;
        const right = Math.max(prev.cssX + prev.cssW, f.cssX + f.cssW);
        prev.cssW = right - prev.cssX;
        prev.pdfW = prev.cssW;
        prev.cssH = Math.max(prev.cssH, f.cssH);
        prev.pdfH = Math.max(prev.pdfH, f.pdfH);
      } else {
        lines.push({ ...f });
      }
    }
    return lines;
  }

  async getOutline(docId: string): Promise<OutlineNode[]> {
    const doc = await this.getDoc(docId);
    const raw = await doc.getOutline();
    if (!raw || raw.length === 0) return [];

    const convert = async (nodes: NonNullable<Awaited<ReturnType<Doc['getOutline']>>>): Promise<OutlineNode[]> => {
      const result: OutlineNode[] = [];
      for (const node of nodes) {
        let pageNumber: number | null = null;
        try {
          if (Array.isArray(node.dest)) {
            pageNumber = (await doc.getPageIndex(node.dest[0])) + 1;
          } else if (typeof node.dest === 'string' && node.dest.length > 0) {
            const resolved = await doc.getDestination(node.dest);
            if (resolved && resolved[0]) pageNumber = (await doc.getPageIndex(resolved[0])) + 1;
          }
        } catch {
          pageNumber = null;
        }
        result.push({
          title: node.title || '(无标题)',
          pageNumber,
          children: node.items?.length ? await convert(node.items) : [],
        });
      }
      return result;
    };
    return convert(raw);
  }

  async search(docId: string, query: string, signal?: AbortSignal): Promise<SearchHit[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];

    let pages = this.textIndex.get(docId);
    if (!pages) {
      const doc = await this.getDoc(docId);
      pages = [];
      for (let p = 1; p <= doc.numPages; p++) {
        if (signal?.aborted) break;
        const tc = await this.getTextContent(docId, p);
        pages.push(tc.items.map((i) => i.str).join(' '));
      }
      this.textIndex.set(docId, pages);
    }

    const hits: SearchHit[] = [];
    for (let i = 0; i < pages.length; i++) {
      if (signal?.aborted) break;
      const text = pages[i].toLowerCase();
      let from = 0;
      let index = 0;
      while (hits.length < 500) {
        const pos = text.indexOf(q, from);
        if (pos === -1) break;
        const start = Math.max(0, pos - 30);
        const end = Math.min(pages[i].length, pos + q.length + 40);
        hits.push({
          pageNumber: i + 1,
          index: index++,
          snippet: `${start > 0 ? '…' : ''}${pages[i].slice(start, end).replace(/\s+/g, ' ')}${end < pages[i].length ? '…' : ''}`,
        });
        from = pos + q.length;
      }
      if (hits.length >= 500) break;
    }
    return hits;
  }
}

export const backend: PdfBackend<Doc> = new PdfJsBackend();
