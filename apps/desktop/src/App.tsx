import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDocumentStore } from './store/documentStore';
import { Toolbar } from './components/Toolbar';
import { TabBar } from './components/TabBar';
import { Sidebar } from './components/Sidebar';
import { AnnotToolbar } from './components/AnnotToolbar';
import { WatermarkModal, type WatermarkConfig } from './components/WatermarkModal';
import { VirtualViewer } from './viewer/VirtualViewer';
import { backend } from './bridge/PdfJsBackend';
import { isTauri, openPdfViaTauri, saveIncrementalViaTauri } from './bridge/tauri';
import { pdfEditor } from './bridge/pdfEditor';
import { getCommandStack } from './store/commandStack';
import { useAnnotationStore } from './store/annotationStore';

export default function App() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [jumpToken, setJumpToken] = useState<{ page: number; seq: number } | null>(null);
  const jumpSeq = useRef(0);
  const [saving, setSaving] = useState(false);
  const [watermarkOpen, setWatermarkOpen] = useState(false);
  const [stackTick, setStackTick] = useState(0);
  /** docId -> 源文件路径（Tauri 原生增量保存需要） */
  const [sourcePaths, setSourcePaths] = useState<Map<string, string>>(new Map());

  const {
    sessions, activeId, loading, error, openFiles, openBuffer,
    setCurrentPage, setScrollTop,
  } = useDocumentStore();

  const session = sessions.find((s) => s.docId === activeId);
  const currentPage = session?.currentPage ?? 1;
  const numPages = session?.numPages ?? 0;
  const zoom = session?.zoom ?? 1;
  const fitMode = session?.fitMode ?? 'width';

  const { tool, color, editDocId, revision, setEditDocId, setFilePath, bumpRevision } = useAnnotationStore();

  // 适宽/适页
  const [containerWidth, setContainerWidth] = useState(900);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const resizeObs = useRef<ResizeObserver | null>(null);
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    if (!node) { resizeObs.current?.disconnect(); return; }
    viewportRef.current = node;
    resizeObs.current?.disconnect();
    const ro = new ResizeObserver(() => setContainerWidth(node.clientWidth));
    ro.observe(node);
    setContainerWidth(node.clientWidth);
    resizeObs.current = ro;
  }, []);

  const [fitScale, setFitScale] = useState<number | null>(null);
  const [fitPageScale, setFitPageScale] = useState<number | null>(null);
  const fitTokenRef = useRef('');
  const fitToken = session ? `${session.docId}|${fitMode}|${Math.round(containerWidth)}` : '';
  if (session && fitMode !== 'custom' && fitToken !== fitTokenRef.current) {
    fitTokenRef.current = fitToken;
    void backend.getPageSize(session.docId, 1).then((s) => {
      setFitScale((containerWidth - 80) / s.width);
      const vh = viewportRef.current?.clientHeight ?? 800;
      setFitPageScale(Math.min((containerWidth - 80) / s.width, (vh - 80) / s.height));
    }).catch(() => {});
  }
  const effectiveZoom = fitMode === 'width' && fitScale != null ? fitScale
    : fitMode === 'page' && fitPageScale != null ? fitPageScale : zoom;

  const jumpTo = useCallback((page: number) => {
    if (!activeId || page < 1 || page > numPages) return;
    setCurrentPage(activeId, page);
    setJumpToken({ page, seq: ++jumpSeq.current });
  }, [activeId, numPages, setCurrentPage]);

  // 打开文档：PDF.js 用于显示，sidecar 同时打开用于编辑
  const openIntoEditor = useCallback(async (name: string, data: ArrayBuffer, path?: string) => {
    try {
      let result: { docId: string; path?: string };
      if (path) {
        result = await pdfEditor.open(path);
      } else {
        result = await pdfEditor.openBytes(data, name);
      }
      setEditDocId(result.docId);
    } catch (e) {
      console.warn('[editor] sidecar 不可用，批注功能禁用', e);
    }
  }, [activeId, setEditDocId]);

  const handleOpen = useCallback(async () => {
    if (isTauri()) {
      try {
        const result = await openPdfViaTauri();
        if (result) {
          await openBuffer(result.name, result.data);
          if (result.path) {
            setFilePath(result.path);
            // activeId 此时已由 openBuffer 更新
            const docId = useDocumentStore.getState().activeId;
            if (docId) setSourcePaths((m) => new Map(m).set(docId, result.path!));
          }
          // activeId 更新是异步的，放到下一帧
          setTimeout(() => void openIntoEditor(result.name, result.data, result.path ?? undefined), 0);
        }
      } catch (err) {
        console.error('[tauri] 打开文件失败', err);
      }
    } else {
      fileRef.current?.click();
    }
  }, [openBuffer, openIntoEditor]);

  const handleFileInput = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const data = await file.arrayBuffer();
    await openFiles([file]);
    setTimeout(() => void openIntoEditor(file.name, data), 0);
  }, [openFiles, openIntoEditor]);

  // 命令栈订阅（Undo/Redo 状态刷新）
  const stack = activeId ? getCommandStack(activeId) : null;
  useEffect(() => {
    if (!stack) return;
    return stack.subscribe(() => setStackTick((t) => t + 1));
  }, [stack]);
  void stackTick;

  useEffect(() => {
    const onContentUpdated = (ev: Event) => {
      const path = (ev as CustomEvent<{ path: string }>).detail?.path;
      if (!path || !isTauri()) return;
      void invoke<number[]>('read_pdf_bytes', { path }).then(async (arr) => {
        const bytes = new Uint8Array(arr).buffer;
        const name = path.split(/[\\/]/).pop() ?? 'document.pdf';
        await openBuffer(name, bytes);
        const newDocId = useDocumentStore.getState().activeId;
        if (newDocId) setSourcePaths((m) => new Map(m).set(newDocId, path));
        setFilePath(path);
      });
    };
    window.addEventListener('pdf-content-updated', onContentUpdated);
    return () => window.removeEventListener('pdf-content-updated', onContentUpdated);
  }, [openBuffer, setFilePath]);

  const doUndo = useCallback(async () => {
    if (!stack) return;
    await stack.undo();
    bumpRevision();
  }, [stack, bumpRevision]);

  const doRedo = useCallback(async () => {
    if (!stack) return;
    await stack.redo();
    bumpRevision();
  }, [stack, bumpRevision]);

  const doRotate = useCallback(async () => {
    if (!editDocId) return;
    await pdfEditor.rotatePage(editDocId, currentPage, 90);
    bumpRevision();
    // 旋转使缓存位图失效：重建 viewer
    setJumpToken({ page: currentPage, seq: ++jumpSeq.current });
  }, [editDocId, currentPage, bumpRevision]);

  const doDeletePage = useCallback(async () => {
    if (!editDocId || numPages <= 1) return;
    await pdfEditor.deletePage(editDocId, currentPage);
    bumpRevision();
    // 刷新文档页数（重新渲染整个 viewer）
    window.location.reload();
  }, [editDocId, currentPage, numPages, bumpRevision]);

  const handleApplyWatermark = useCallback(async (cfg: WatermarkConfig) => {
    const path = activeId ? sourcePaths.get(activeId) : undefined;
    if (!path || !isTauri()) return;
    await invoke('native_add_watermark', {
      path,
      text: cfg.text,
      color: cfg.color,
      opacity: cfg.opacity,
      fontSize: cfg.fontSize,
      fontName: cfg.fontName,
      density: cfg.density,
    });
    window.dispatchEvent(new CustomEvent('pdf-content-updated', { detail: { path } }));
  }, [activeId, sourcePaths]);

  const doMerge = useCallback(async () => {
    if (!isTauri()) return;
    const selected = await invoke<string[]>('pick_multiple_pdfs');
    if (!selected || selected.length < 2) return;
    const out = await invoke<string | null>('pick_save_pdf', { defaultName: 'merged.pdf' });
    if (!out) return;
    await invoke('native_merge_pdfs', { paths: selected, output: out });
    alert(`合并成功: ${out}`);
  }, []);

  const doSplit = useCallback(async () => {
    const path = activeId ? sourcePaths.get(activeId) : undefined;
    if (!path || !isTauri()) return;
    const range = window.prompt(`请输入拆分页码范围 (1-${numPages})，如 1-2：`, `1-${Math.min(2, numPages)}`);
    if (!range) return;
    const [s, e] = range.split('-').map((n) => parseInt(n.trim(), 10));
    if (!s || !e || s > e) return;
    const out = await invoke<string | null>('pick_save_pdf', { defaultName: `split_${s}_${e}.pdf` });
    if (!out) return;
    await invoke('native_split_pdf', { path, startPage: s, endPage: e, output: out });
    alert(`拆分成功: ${out}`);
  }, [activeId, sourcePaths, numPages]);

  const doFillForm = useCallback(async () => {
    const path = activeId ? sourcePaths.get(activeId) : undefined;
    if (!path || !isTauri()) return;
    const jsonStr = await invoke<string>('native_get_form_fields', { path });
    const fields = JSON.parse(jsonStr) as { page: number; name: string; value: string }[];
    if (fields.length === 0) {
      alert('当前 PDF 不包含 AcroForm 交互式表单字段');
      return;
    }
    const summary = fields.map((f, i) => `${i + 1}. [P${f.page}] ${f.name} = "${f.value}"`).join('\n');
    const idxStr = window.prompt(`检测到以下表单字段，输入要修改的序号：\n${summary}`, '1');
    const idx = idxStr ? parseInt(idxStr, 10) - 1 : -1;
    if (idx < 0 || idx >= fields.length) return;
    const target = fields[idx];
    const newVal = window.prompt(`输入字段 "${target.name}" 的新值：`, target.value);
    if (newVal === null) return;
    await invoke('native_set_form_field', { path, page: target.page, name: target.name, value: newVal });
    window.dispatchEvent(new CustomEvent('pdf-content-updated', { detail: { path } }));
  }, [activeId, sourcePaths]);

  const doSave = useCallback(async () => {
    setSaving(true);
    try {
      const sourcePath = activeId ? sourcePaths.get(activeId) : undefined;
      const fallbackPath = `Downloads/${session?.name ?? 'document.pdf'}`;

      // Tauri 环境：优先原生增量保存（保留数字签名，<50ms）
      if (isTauri() && sourcePath && stack) {
        try {
          const result = await saveIncrementalViaTauri(
            sourcePath,
            fallbackPath,
            stack.exportCommands(),
          );
          if (result) {
            console.info(`[save] 原生增量保存成功 engine=${result.engine} -> ${result.path}`);
            return;
          }
        } catch (e) {
          console.warn('[save] 原生增量保存失败，降级到 sidecar', e);
        }
      }

      // 降级：sidecar 全量保存
      if (!editDocId) throw new Error('编辑后端未就绪');
      await pdfEditor.save(editDocId, fallbackPath);
    } catch (e) {
      console.error('[save] 失败', e);
      alert(`保存失败: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }, [editDocId, activeId, sourcePaths, session, stack]);

  // Ctrl+Z / Ctrl+Y 快捷键
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); void doUndo(); }
      else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
        e.preventDefault(); void doRedo();
      } else if (e.key.toLowerCase() === 's') { e.preventDefault(); void doSave(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doUndo, doRedo, doSave]);

  const stackState = stack?.state;

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark">PDF</span>
          <span>PDF Studio</span>
        </div>
        <Toolbar
          onOpen={() => void handleOpen()}
          onJump={jumpTo}
          currentPage={currentPage}
          numPages={numPages}
          zoom={zoom}
        />
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => { void handleFileInput(e.target.files); e.target.value = ''; }}
        />
      </header>

      <TabBar />

      {session && (
        <AnnotToolbar
          onUndo={() => void doUndo()}
          onRedo={() => void doRedo()}
          canUndo={stackState?.canUndo ?? false}
          canRedo={stackState?.canRedo ?? false}
          onSave={() => void doSave()}
          onRotate={() => void doRotate()}
          onDeletePage={() => void doDeletePage()}
          onWatermark={() => setWatermarkOpen(true)}
          onMerge={() => void doMerge()}
          onSplit={() => void doSplit()}
          onFillForm={() => void doFillForm()}
          saving={saving}
        />
      )}

      <div className="app-body">
        {error && <div className="error-banner">{error}</div>}
        {loading && <div className="loading-banner">正在解析文档…</div>}
        {session ? (
          <>
            <Sidebar onJump={jumpTo} />
            <main className="viewer-area" ref={attachViewport}>
              <VirtualViewer
                key={session.docId}
                docId={session.docId}
                numPages={numPages}
                scale={effectiveZoom}
                scrollTop={session.scrollTop}
                onScroll={(top) => setScrollTop(session.docId, top)}
                onCurrentPage={(p) => setCurrentPage(session.docId, p)}
                jumpToPage={jumpToken?.page ?? null}
                annotationTool={tool}
                annotationColor={color}
                annotationRevision={revision}
                onAnnotated={bumpRevision}
              />
            </main>
          </>
        ) : (
          <div className="empty-state">
            <div className="empty-icon">◫</div>
            <h1>打开一份 PDF 开始</h1>
            <p>Phase 2 · 页面管理与批注</p>
            <button className="btn primary large" onClick={() => void handleOpen()}>选择 PDF 文件</button>
            <div className="empty-features">
              <span>✓ 多标签</span>
              <span>✓ 瓦片渲染</span>
              <span>✓ 批注工具</span>
              <span>✓ 撤销重做</span>
            </div>
          </div>
        )}
      </div>
      <WatermarkModal
        open={watermarkOpen}
        onClose={() => setWatermarkOpen(false)}
        onApply={handleApplyWatermark}
      />
    </div>
  );
}
