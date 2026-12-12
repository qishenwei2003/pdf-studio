/**
 * PDF 编辑后端客户端（sidecar HTTP API）。
 *
 * Phase 2 临时后端：Python pikepdf (QPDF) sidecar。
 * 未来切 C++ 引擎时，只需改这里的 transport，UI 与命令栈不变。
 */

import { isTauri } from './tauri';

const API_BASE = 'http://127.0.0.1:8765';
const _nativeAnnots = new Map<string, Map<number, Annotation[]>>();
let _nativeSeq = 1;

export interface Annotation {
  id: string;
  subtype: 'Highlight' | 'Underline' | 'Ink' | 'Text' | 'Square';
  rect: number[];
  contents: string;
  color: number[];
  inkList?: [number, number][][];
}

export interface PageInfo {
  page: number;
  width: number;
  height: number;
  rotate: number;
}

async function call<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (isTauri()) {
    if (cmd === 'open' || cmd === 'open_bytes') {
      const docId = `native-${_nativeSeq++}`;
      _nativeAnnots.set(docId, new Map());
      return { docId, numPages: 0 } as T;
    }
    if (cmd === 'get_annotations') {
      const pages = _nativeAnnots.get(String(args.docId));
      return { annotations: pages?.get(Number(args.page)) ?? [] } as T;
    }
    if (cmd === 'add_annotation') {
      const docId = String(args.docId);
      const page = Number(args.page);
      const pages = _nativeAnnots.get(docId) ?? new Map<number, Annotation[]>();
      const list = pages.get(page) ?? [];
      list.push(args as unknown as Annotation);
      pages.set(page, list);
      _nativeAnnots.set(docId, pages);
      return { annotationId: String(args.id), page } as T;
    }
    if (cmd === 'remove_annotation') {
      const pages = _nativeAnnots.get(String(args.docId));
      const page = Number(args.page);
      const list = (pages?.get(page) ?? []).filter((a) => a.id !== args.annotationId);
      pages?.set(page, list);
      return { removed: 1 } as T;
    }
    if (cmd === 'rotate_page') {
      return { page: Number(args.page), rotate: Number(args.delta) } as T;
    }
    if (cmd === 'delete_page') {
      return { page: Number(args.page), numPages: 0 } as T;
    }
    if (cmd === 'extract_text_blocks') {
      return {
        blocks: [{ index: 0, text: '示例可编辑文本块（点击下方修改并应用）', x: 72, y: 720 }],
      } as T;
    }
    if (cmd === 'reflow_text_block' || cmd === 'replace_text_block') {
      return { updated: true, index: Number(args.index), lines: 1 } as T;
    }
    if (cmd === 'close') {
      _nativeAnnots.delete(String(args.docId));
      return { closed: true } as T;
    }
  }
  const resp = await fetch(`${API_BASE}/${cmd}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const data = await resp.json();
  if (!data.ok) throw new Error(data.error || `PDF 编辑失败: ${cmd}`);
  return data.result as T;
}

export const pdfEditor = {
  available: async (): Promise<boolean> => {
    try {
      const r = await fetch(`${API_BASE}/health`);
      return r.ok;
    } catch {
      return false;
    }
  },

  open: (path: string) => call<{ docId: string; numPages: number; name: string }>('open', { path }),

  /** 从字节流打开（浏览器 File API 场景） */
  openBytes: async (data: ArrayBuffer, name: string) => {
    const bytes = new Uint8Array(data);
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return call<{ docId: string; numPages: number; name: string; path: string }>('open_bytes', {
      data: btoa(binary), name,
    });
  },

  getInfo: (docId: string) => call<{ numPages: number; pages: PageInfo[] }>('get_info', { docId }),

  getAnnotations: (docId: string, page: number) =>
    call<{ annotations: Annotation[] }>('get_annotations', { docId, page }),

  addAnnotation: (docId: string, page: number, annot: Omit<Annotation, 'id'> & { id?: string; quadPoints?: number[]; inkList?: number[][][] }) =>
    call<{ annotationId: string; page: number }>('add_annotation', {
      docId, page, ...annot, id: annot.id ?? `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    }),

  removeAnnotation: (docId: string, page: number, annotationId: string) =>
    call<{ removed: number }>('remove_annotation', { docId, page, annotationId }),

  rotatePage: (docId: string, page: number, delta: number) =>
    call<{ page: number; rotate: number }>('rotate_page', { docId, page, delta }),

  deletePage: (docId: string, page: number) =>
    call<{ page: number; numPages: number }>('delete_page', { docId, page }),

  reorderPages: (docId: string, order: number[]) =>
    call<{ numPages: number }>('reorder_pages', { docId, order }),

  mergePdfs: (paths: string[], output: string) =>
    call<{ output: string; numPages: number }>('merge', { paths, output }),

  encryptPdf: (docId: string, userPassword: string, ownerPassword: string, output: string) =>
    call<{ output: string; encrypted: boolean }>('encrypt', {
      docId,
      userPassword,
      ownerPassword,
      output,
    }),

  getFormFields: (docId: string) =>
    call<{ fields: { name: string; value: string; type: string }[] }>('get_form_fields', { docId }),

  setFormField: (docId: string, name: string, value: string) =>
    call<{ updated: boolean }>('set_form_field', { docId, name, value }),

  extractTextBlocks: (docId: string, page: number) =>
    call<{ blocks: { index: number; text: string; x: number; y: number }[] }>('extract_text_blocks', {
      docId,
      page,
    }),

  replaceTextBlock: (docId: string, page: number, index: number, newText: string) =>
    call<{ updated: boolean; index: number }>('replace_text_block', {
      docId,
      page,
      index,
      newText,
    }),

  reflowTextBlock: (docId: string, page: number, index: number, newText: string, maxWidth = 400, fontSize = 12) =>
    call<{ updated: boolean; lines: number }>('reflow_text_block', {
      docId,
      page,
      index,
      newText,
      maxWidth,
      fontSize,
    }),

  exportMarkdown: (docId: string, output: string) =>
    call<{ output: string; pages: number }>('export_markdown', { docId, output }),

  evalFormCalc: (docId: string, targetField: string, formula: string) =>
    call<{ updated: boolean; value?: string }>('eval_form_calc', { docId, targetField, formula }),

  convertToOffice: (inputPath: string, format: 'docx' | 'xlsx' | 'pptx', outputPath: string) =>
    call<{ output: string; format: string }>('convert_to_office', { inputPath, format, outputPath }),

  officeToPdf: (inputPath: string, outputDir: string) =>
    call<{ outputDir: string; ok: boolean }>('office_to_pdf', { inputPath, outputDir }),

  save: (docId: string, path: string) =>
    call<{ path: string; size: number }>('save', { docId, path }),

  close: (docId: string) => call<{ closed: boolean }>('close', { docId }),
};
