import { create } from 'zustand';

export type AnnotationTool =
  | 'select'
  | 'hand'
  | 'highlight'
  | 'underline'
  | 'ink'
  | 'text'
  | 'square'
  | 'editText'
  | 'addImage'
  | 'signature'
  | 'redact';

export type RibbonTab = 'home' | 'edit' | 'comment' | 'page' | 'protect';
export type ThemeMode = 'dark' | 'light';

interface AnnotationState {
  tool: AnnotationTool;
  activeRibbonTab: RibbonTab;
  theme: ThemeMode;
  color: string;
  /** 编辑会话：sidecar 的 docId，与查看器的 docId 不同 */
  editDocId: string | null;
  filePath: string | null;
  editFontFamily: string;
  editFontSize: number; // 0 = 自动匹配原文
  editTextColor: string;
  editBold: boolean;
  editItalic: boolean;
  editUnderline: boolean;
  /** 待放置的透明底 PNG 签名（Base64，不含前缀） */
  pendingSignaturePng: string | null;
  /** 批注版本号，递增触发 AnnotationLayer 与 Sidebar 重载 */
  revision: number;
  setTool: (t: AnnotationTool) => void;
  setActiveRibbonTab: (tab: RibbonTab) => void;
  setTheme: (t: ThemeMode) => void;
  toggleTheme: () => void;
  setColor: (c: string) => void;
  setEditDocId: (id: string | null) => void;
  setFilePath: (p: string | null) => void;
  setEditFontFamily: (f: string) => void;
  setEditFontSize: (s: number) => void;
  setEditTextColor: (c: string) => void;
  setEditBold: (b: boolean) => void;
  setEditItalic: (i: boolean) => void;
  setEditUnderline: (u: boolean) => void;
  setPendingSignaturePng: (b64: string | null) => void;
  bumpRevision: () => void;
}

const initialTheme: ThemeMode =
  typeof window !== 'undefined' && window.localStorage.getItem('pdf-studio-theme') === 'light'
    ? 'light'
    : 'dark';

if (typeof document !== 'undefined') {
  document.documentElement.setAttribute('data-theme', initialTheme);
}

export const useAnnotationStore = create<AnnotationState>((set) => ({
  tool: 'select',
  activeRibbonTab: 'home',
  theme: initialTheme,
  color: '#ffd633',
  editDocId: null,
  filePath: null,
  editFontFamily: 'auto',
  editFontSize: 0,
  editTextColor: '#111111',
  editBold: false,
  editItalic: false,
  editUnderline: false,
  pendingSignaturePng: null,
  revision: 0,
  setTool: (tool) => set({ tool }),
  setActiveRibbonTab: (activeRibbonTab) => set({ activeRibbonTab }),
  setTheme: (theme) => {
    if (typeof window !== 'undefined') window.localStorage.setItem('pdf-studio-theme', theme);
    if (typeof document !== 'undefined') document.documentElement.setAttribute('data-theme', theme);
    set({ theme });
  },
  toggleTheme: () =>
    set((s) => {
      const next: ThemeMode = s.theme === 'dark' ? 'light' : 'dark';
      if (typeof window !== 'undefined') window.localStorage.setItem('pdf-studio-theme', next);
      if (typeof document !== 'undefined') document.documentElement.setAttribute('data-theme', next);
      return { theme: next };
    }),
  setColor: (color) => set({ color }),
  setEditDocId: (editDocId) => set({ editDocId }),
  setFilePath: (filePath) => set({ filePath }),
  setEditFontFamily: (editFontFamily) => set({ editFontFamily }),
  setEditFontSize: (editFontSize) => set({ editFontSize }),
  setEditTextColor: (editTextColor) => set({ editTextColor }),
  setEditBold: (editBold) => set({ editBold }),
  setEditItalic: (editItalic) => set({ editItalic }),
  setEditUnderline: (editUnderline) => set({ editUnderline }),
  setPendingSignaturePng: (pendingSignaturePng) => set({ pendingSignaturePng }),
  bumpRevision: () => set((s) => ({ revision: s.revision + 1 })),
}));

/** 十六进制颜色转 PDF RGB [0-1] */
export function hexToPdfColor(hex: string): number[] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}
