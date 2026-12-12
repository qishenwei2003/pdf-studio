/**
 * 后端无关的核心类型定义。
 * 这些类型是 UI 层与渲染后端之间的契约，原生 C ABI 引擎接入时保持不变。
 */

/** PDF User Space 尺寸，单位为 point (1/72 inch) */
export interface PageSize {
  width: number;
  height: number;
}

/** 大纲树节点 */
export interface OutlineNode {
  title: string;
  /** 1-based 页码，无法解析时为 null */
  pageNumber: number | null;
  children: OutlineNode[];
}

/** 单条文本内容项（用于划词复制与搜索索引） */
export interface TextItem {
  str: string;
  /** PDF.js 风格 6 元矩阵 [a, b, c, d, e, f] */
  transform: number[];
  width: number;
  height: number;
  dir: string;
  hasEOL: boolean;
}

export interface TextContent {
  items: TextItem[];
}

/** 搜索命中项 */
export interface SearchHit {
  pageNumber: number;
  /** 该页内的命中序号 */
  index: number;
  /** 命中前后文摘要 */
  snippet: string;
}

/** 渲染请求：整页或瓦片 */
export interface RenderRequest {
  docId: string;
  pageNumber: number;
  /** 相对 72 DPI 的缩放倍率 */
  scale: number;
  /** CPU 像素比 (devicePixelRatio) */
  dpr: number;
  /** 瓦片列号；整页渲染时为 0 */
  tileX: number;
  /** 瓦片行号；整页渲染时为 0 */
  tileY: number;
  /** 瓦片边长（CSS px）；整页渲染时为 0 */
  tileSize: number;
  /** 取消令牌，用于丢弃离开视口的排队任务 */
  signal?: AbortSignal;
}

export interface RenderResult {
  bitmap: ImageBitmap;
  /** 实际像素宽高 */
  width: number;
  height: number;
  /** 来源：cache 命中或引擎新渲染 */
  fromCache: boolean;
}

/** 文档句柄。raw 为后端私有对象，UI 层不得直接访问。 */
export interface DocumentHandle<TDoc = unknown> {
  docId: string;
  name: string;
  numPages: number;
  raw: TDoc;
}

export interface OpenOptions {
  name: string;
  password?: string;
}

/**
 * 渲染后端抽象。
 * PdfJsBackend 为 Phase 1 临时实现；
 * 未来 NativeBackend (Rust FFI -> C++ pdf-engine) 实现同一接口，UI 层零改动。
 */
export interface PdfBackend<TDoc = unknown> {
  readonly name: string;

  openDocument(data: ArrayBuffer, options: OpenOptions): Promise<DocumentHandle<TDoc>>;
  closeDocument(docId: string): Promise<void>;
  getPageSize(docId: string, pageNumber: number): Promise<PageSize>;
  renderPage(req: RenderRequest): Promise<RenderResult>;
  renderTile(req: RenderRequest): Promise<RenderResult>;
  getTextContent(docId: string, pageNumber: number): Promise<TextContent>;
  getOutline(docId: string): Promise<OutlineNode[]>;
  /** 全文搜索。Phase 1 走逐页文本索引，未来可由原生引擎直接提供。 */
  search(docId: string, query: string, signal?: AbortSignal): Promise<SearchHit[]>;
}
