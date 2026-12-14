/**
 * PDF 编辑后端客户端。
 * 桌面端与 Android 端直连 Rust/C++ 原生引擎，浏览器预览模式降级为内存会话。
 */

import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './tauri';

const _nativeAnnots = new Map<string, Map<number, Annotation[]>>();
let _nativeSeq = 1;

export interface Annotation {
  id: string;
  annotIndex?: number;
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
  if (cmd === 'open' || cmd === 'open_bytes') {
    const docId = `native-${_nativeSeq++}`;
    _nativeAnnots.set(docId, new Map());
    return { docId, numPages: 0 } as T;
  }
  if (cmd === 'get_annotations') {
    const docId = String(args.docId ?? '');
    const page = Number(args.page);
    const memList = _nativeAnnots.get(docId)?.get(page) ?? [];
    if (isTauri() && typeof args.filePath === 'string' && args.filePath.length > 0) {
      try {
        const jsonStr = await invoke<string>('native_get_annotations', {
          path: args.filePath,
          page,
        });
        const nativeList = JSON.parse(jsonStr) as Annotation[];
        return { annotations: [...nativeList, ...memList] } as T;
      } catch {
        return { annotations: memList } as T;
      }
    }
    return { annotations: memList } as T;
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
  if (cmd === 'convert_to_office' && isTauri()) {
    const out = await invoke<string>('native_convert_pdf', {
      path: String(args.inputPath),
      format: String(args.format),
      output: String(args.outputPath),
    });
    return { output: out, format: String(args.format) } as T;
  }
  if (cmd === 'office_to_pdf' && isTauri()) {
    const out = await invoke<string>('native_office_to_pdf', {
      inputPath: String(args.inputPath),
      outputPath: String(args.outputDir),
    });
    return { outputDir: out, ok: true } as T;
  }
  if (cmd === 'close') {
    _nativeAnnots.delete(String(args.docId));
    return { closed: true } as T;
  }
  return {} as T;
}

export const pdfEditor = {
  available: async (): Promise<boolean> => isTauri(),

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

  getAnnotations: (docId: string, page: number, filePath?: string | null) =>
    call<{ annotations: Annotation[] }>('get_annotations', { docId, page, filePath: filePath ?? '' }),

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
