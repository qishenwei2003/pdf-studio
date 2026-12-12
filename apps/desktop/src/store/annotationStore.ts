import { create } from 'zustand';

export type AnnotationTool = 'select' | 'highlight' | 'underline' | 'ink' | 'text' | 'square' | 'editText' | 'addImage' | 'signature';

interface AnnotationState {
  tool: AnnotationTool;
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
  /** 批注版本号，递增触发 AnnotationLayer 重载 */
  revision: number;
  setTool: (t: AnnotationTool) => void;
  setColor: (c: string) => void;
  setEditDocId: (id: string | null) => void;
  setFilePath: (p: string | null) => void;
  setEditFontFamily: (f: string) => void;
  setEditFontSize: (s: number) => void;
  setEditTextColor: (c: string) => void;
  setEditBold: (b: boolean) => void;
  setEditItalic: (i: boolean) => void;
  setEditUnderline: (u: boolean) => void;
  bumpRevision: () => void;
}

export const useAnnotationStore = create<AnnotationState>((set) => ({
  tool: 'select',
  color: '#ffd633',
  editDocId: null,
  filePath: null,
  editFontFamily: 'auto',
  editFontSize: 0,
  editTextColor: '#111111',
  editBold: false,
  editItalic: false,
  editUnderline: false,
  revision: 0,
  setTool: (tool) => set({ tool }),
  setColor: (color) => set({ color }),
  setEditDocId: (editDocId) => set({ editDocId }),
  setFilePath: (filePath) => set({ filePath }),
  setEditFontFamily: (editFontFamily) => set({ editFontFamily }),
  setEditFontSize: (editFontSize) => set({ editFontSize }),
  setEditTextColor: (editTextColor) => set({ editTextColor }),
  setEditBold: (editBold) => set({ editBold }),
  setEditItalic: (editItalic) => set({ editItalic }),
  setEditUnderline: (editUnderline) => set({ editUnderline }),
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
