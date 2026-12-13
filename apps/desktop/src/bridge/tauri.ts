/**
 * Tauri 宿主桥接。
 * 浏览器里开发时所有函数降级为 no-op，同一套 UI 代码两端都能跑。
 */

export interface TauriOpenResult {
  docId: string;
  name: string;
  size: number;
  data: string; // base64
}

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** base64 -> ArrayBuffer */
function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** 调用原生文件对话框并读取 PDF，返回供 PdfJsBackend.openDocument 使用的数据 */
export async function openPdfViaTauri(): Promise<
  { name: string; data: ArrayBuffer; docId?: string; path?: string } | null
> {
  if (!isTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  const path = await invoke<string | null>('pick_pdf');
  if (!path) return null;
  const result = await invoke<TauriOpenResult>('open_document', { path });
  return {
    name: result.name,
    data: base64ToArrayBuffer(result.data),
    docId: result.docId,
    path,
  };
}

export async function closeDocViaTauri(docId?: string): Promise<void> {
  if (!isTauri() || !docId) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('close_document', { docId });
}

export interface NativeSaveResult {
  path: string;
  engine: string;
}

/** 原生增量保存（保留数字签名）。仅在 Tauri 环境可用。 */
export async function saveIncrementalViaTauri(
  source: string,
  output: string,
  commandsJson: string,
): Promise<NativeSaveResult | null> {
  if (!isTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<NativeSaveResult>('save_incremental', {
    source, output, commandsJson,
  });
}

export async function openPdfByPathViaTauri(path: string): Promise<
  { name: string; data: ArrayBuffer; docId?: string; path?: string } | null
> {
  if (!isTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  const result = await invoke<TauriOpenResult>('open_document', { path });
  return {
    name: result.name,
    data: base64ToArrayBuffer(result.data),
    docId: result.docId,
    path,
  };
}

export async function pickFolderViaTauri(): Promise<string | null> {
  if (!isTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('pick_folder');
}

export async function engineVersionViaTauri(): Promise<string | null> {
  if (!isTauri()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('engine_version');
}
