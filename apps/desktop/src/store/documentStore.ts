import { create } from 'zustand';
import type { DocumentHandle, OutlineNode, SearchHit } from '../types/pdf';
import { backend } from '../bridge/PdfJsBackend';

export type SidebarTab = 'thumbnails' | 'outline' | 'annotations' | 'search';

export interface RecentFileEntry {
  name: string;
  path: string;
  openedAt: number;
}

export interface DocSession {
  docId: string;
  name: string;
  numPages: number;
  /** 1-based */
  currentPage: number;
  /** 相对 100% 的倍率，1 = 100% */
  zoom: number;
  /** 适配宽度 / 适配页面 / 自定义 */
  fitMode: 'width' | 'page' | 'custom';
  scrollTop: number;
  outline: OutlineNode[];
  outlineLoaded: boolean;
}

interface DocumentState {
  sessions: DocSession[];
  activeId: string | null;
  handles: Map<string, DocumentHandle>;
  loading: boolean;
  error: string | null;
  query: string;
  hits: SearchHit[];
  searching: boolean;
  sidebar: SidebarTab | null;

  openFiles: (files: File[]) => Promise<void>;
  /** Tauri 宿主读取的字节流（来自原生文件对话框） */
  openBuffer: (name: string, data: ArrayBuffer) => Promise<void>;
  closeDoc: (docId: string) => Promise<void>;
  setActive: (docId: string) => void;
  setCurrentPage: (docId: string, page: number) => void;
  setZoom: (docId: string, zoom: number) => void;
  setFitMode: (docId: string, mode: DocSession['fitMode']) => void;
  setScrollTop: (docId: string, top: number) => void;
  ensureOutline: (docId: string) => Promise<void>;
  setQuery: (q: string) => void;
  runSearch: () => Promise<void>;
  setSidebar: (s: SidebarTab | null) => void;
}

export const useDocumentStore = create<DocumentState>((set, get) => ({
  sessions: [],
  activeId: null,
  handles: new Map(),
  loading: false,
  error: null,
  query: '',
  hits: [],
  searching: false,
  sidebar: 'thumbnails',

  openFiles: async (files) => {
    if (files.length === 0) return;
    set({ loading: true, error: null });
    try {
      const newSessions: DocSession[] = [];
      const newHandles = new Map(get().handles);
      for (const file of files) {
        if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) continue;
        const data = await file.arrayBuffer();
        const handle = await backend.openDocument(data, { name: file.name });
        newHandles.set(handle.docId, handle);
        newSessions.push({
          docId: handle.docId,
          name: handle.name,
          numPages: handle.numPages,
          currentPage: 1,
          zoom: 1,
          fitMode: 'width',
          scrollTop: 0,
          outline: [],
          outlineLoaded: false,
        });
      }
      set((s) => ({
        sessions: [...s.sessions, ...newSessions],
        handles: newHandles,
        activeId: newSessions.length ? newSessions[newSessions.length - 1].docId : s.activeId,
        loading: false,
      }));
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  openBuffer: async (name, data) => {
    set({ loading: true, error: null });
    try {
      const handle = await backend.openDocument(data, { name });
      const session: DocSession = {
        docId: handle.docId,
        name: handle.name,
        numPages: handle.numPages,
        currentPage: 1,
        zoom: 1,
        fitMode: 'width',
        scrollTop: 0,
        outline: [],
        outlineLoaded: false,
      };
      set((s) => ({
        sessions: [...s.sessions, session],
        handles: new Map(s.handles).set(handle.docId, handle),
        activeId: handle.docId,
        loading: false,
      }));
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },

  closeDoc: async (docId) => {
    const state = get();
    // 通知 Rust 宿主释放持有的字节流（浏览器环境为 no-op）
    try {
      const { closeDocViaTauri } = await import('../bridge/tauri');
      await closeDocViaTauri(docId);
    } catch { /* 忽略清理失败 */ }
    await backend.closeDocument(docId);
    const handles = new Map(state.handles);
    handles.delete(docId);
    const sessions = state.sessions.filter((s) => s.docId !== docId);
    set({
      handles,
      sessions,
      activeId: state.activeId === docId ? (sessions[0]?.docId ?? null) : state.activeId,
      hits: state.activeId === docId ? [] : state.hits,
    });
  },

  setActive: (docId) => set({ activeId: docId, hits: [], query: '' }),
  setCurrentPage: (docId, page) =>
    set((s) => ({
      sessions: s.sessions.map((d) =>
        d.docId === docId ? { ...d, currentPage: Math.max(1, Math.min(d.numPages, page)) } : d,
      ),
    })),
  setZoom: (docId, zoom) =>
    set((s) => ({
      sessions: s.sessions.map((d) =>
        d.docId === docId ? { ...d, zoom: Math.max(0.25, Math.min(8, zoom)), fitMode: 'custom' } : d,
      ),
    })),
  setFitMode: (docId, mode) =>
    set((s) => ({
      sessions: s.sessions.map((d) => (d.docId === docId ? { ...d, fitMode: mode } : d)),
    })),
  setScrollTop: (docId, top) => {
    // 高频调用，仅在值变化明显时写入，避免过度渲染
    const cur = get().sessions.find((d) => d.docId === docId)?.scrollTop ?? 0;
    if (Math.abs(cur - top) < 4) return;
    set((s) => ({
      sessions: s.sessions.map((d) => (d.docId === docId ? { ...d, scrollTop: top } : d)),
    }));
  },

  ensureOutline: async (docId) => {
    const state = get();
    const session = state.sessions.find((d) => d.docId === docId);
    if (!session || session.outlineLoaded) return;
    try {
      const outline = await backend.getOutline(docId);
      set((s) => ({
        sessions: s.sessions.map((d) =>
          d.docId === docId ? { ...d, outline, outlineLoaded: true } : d,
        ),
      }));
    } catch (err) {
      console.error('[store] 大纲解析失败', err);
    }
  },

  setQuery: (q) => set({ query: q }),
  runSearch: async () => {
    const { activeId, query } = get();
    if (!activeId || !query.trim()) {
      set({ hits: [] });
      return;
    }
    set({ searching: true });
    try {
      const hits = await backend.search(activeId, query);
      set({ hits, searching: false });
    } catch (err) {
      set({ searching: false, error: err instanceof Error ? err.message : String(err) });
    }
  },
  setSidebar: (sidebar) => set({ sidebar }),
}));
