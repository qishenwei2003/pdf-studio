import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDocumentStore, type RecentFileEntry } from './store/documentStore';
import { useAnnotationStore } from './store/annotationStore';
import { getCommandStack } from './store/commandStack';
import { pdfEditor } from './bridge/pdfEditor';
import { backend } from './bridge/PdfJsBackend';
import {
  isTauri,
  openPdfByPathViaTauri,
  openPdfViaTauri,
  saveIncrementalViaTauri,
} from './bridge/tauri';
import { RibbonToolbar } from './components/RibbonToolbar';
import { MobileNav } from './components/MobileNav';
import { TabBar } from './components/TabBar';
import { Sidebar } from './components/Sidebar';
import { StatusBar } from './components/StatusBar';
import { FormPanel } from './components/FormPanel';
import { WatermarkModal, type WatermarkConfig } from './components/WatermarkModal';
import { SignatureModal } from './components/SignatureModal';
import { PageOrganizerModal } from './components/PageOrganizerModal';
import { EncryptModal } from './components/EncryptModal';
import { SplitModal } from './components/SplitModal';
import { ConvertModal } from './components/ConvertModal';
import { IconFolderOpen, IconLayers } from './components/Icons';
import { VirtualViewer } from './viewer/VirtualViewer';

const RECENT_KEY = 'pdf-studio-recent-files';

const TOOL_LABELS: Record<string, string> = {
  select: '选择指针',
  hand: '抓手漫游',
  editText: '点击编辑文字 (AI OCR)',
  text: '添加文本注释',
  addImage: '插入图片',
  highlight: '荧光高亮',
  underline: '下划线',
  ink: '自由画笔',
  square: '矩形框',
  signature: '放置电子签名',
  redact: '永久密文涂黑',
};

interface ToastEntry {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

function loadRecentFiles(): RecentFileEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    return raw ? (JSON.parse(raw) as RecentFileEntry[]) : [];
  } catch {
    return [];
  }
}

export function App() {
  const {
    sessions,
    activeId,
    loading,
    error,
    sidebar,
    openFiles,
    openBuffer,
    setCurrentPage,
    setZoom,
    setFitMode,
    setScrollTop,
    setSidebar,
  } = useDocumentStore();

  const {
    tool,
    color,
    revision,
    filePath,
    setTool,
    setEditDocId,
    setFilePath,
    setPendingSignaturePng,
    bumpRevision,
  } = useAnnotationStore();

  const active = sessions.find((s) => s.docId === activeId) ?? null;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const viewerAreaRef = useRef<HTMLDivElement>(null);
  const [jumpTo, setJumpTo] = useState<number | null>(null);
  const [viewerWidth, setViewerWidth] = useState(900);
  const [viewerHeight, setViewerHeight] = useState(700);
  const [pageSize, setPageSize] = useState({ width: 595, height: 842 });
  const [draggingFile, setDraggingFile] = useState(false);
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(loadRecentFiles);
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  // 模态框与右侧表单抽屉状态
  const [watermarkOpen, setWatermarkOpen] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [encryptOpen, setEncryptOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [formPanelOpen, setFormPanelOpen] = useState(false);

  const pushToast = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const recordRecentFile = useCallback((name: string, path?: string) => {
    if (!path) return;
    setRecentFiles((prev) => {
      const next = [{ name, path, openedAt: Date.now() }, ...prev.filter((x) => x.path !== path)].slice(0, 8);
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<{ message: string; type?: 'success' | 'error' | 'info' }>).detail;
      if (detail?.message) pushToast(detail.message, detail.type ?? 'info');
    };
    const onOpenSig = () => setSignatureOpen(true);
    window.addEventListener('app-toast', onToast);
    window.addEventListener('open-signature-modal', onOpenSig);
    return () => {
      window.removeEventListener('app-toast', onToast);
      window.removeEventListener('open-signature-modal', onOpenSig);
    };
  }, [pushToast]);

  // 监听视口尺寸以计算自适应宽度/整页倍率
  useEffect(() => {
    const el = viewerAreaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setViewerWidth(el.clientWidth);
      setViewerHeight(el.clientHeight);
    });
    ro.observe(el);
    setViewerWidth(el.clientWidth);
    setViewerHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!active) return;
    backend
      .getPageSize(active.docId, active.currentPage)
      .then(setPageSize)
      .catch(() => {});
  }, [active?.docId, active?.currentPage]);

  const effectiveScale = active
    ? active.fitMode === 'width'
      ? Math.max(0.25, Math.min(4, (viewerWidth - 56) / pageSize.width))
      : active.fitMode === 'page'
        ? Math.max(0.25, Math.min(4, Math.min((viewerWidth - 56) / pageSize.width, (viewerHeight - 40) / pageSize.height)))
        : active.zoom
    : 1;

  // 原生编辑/改字/页面变动后从磁盘无感热重载当前页面
  const reloadFromPath = useCallback(
    async (targetPath: string) => {
      if (!isTauri()) return;
      try {
        const rawBytes = await invoke<number[]>('read_pdf_bytes', { path: targetPath });
        const uint8 = new Uint8Array(rawBytes);
        const state = useDocumentStore.getState();
        const curSession = state.sessions.find((s) => s.docId === state.activeId);
        const keepPage = curSession?.currentPage ?? 1;
        const keepZoom = curSession?.zoom ?? 1;
        const keepFit = curSession?.fitMode ?? 'width';
        const keepScroll = curSession?.scrollTop ?? 0;
        const name = curSession?.name ?? targetPath.split(/[\\/]/).pop() ?? 'document.pdf';
        if (curSession) await state.closeDoc(curSession.docId);
        await useDocumentStore.getState().openBuffer(name, uint8.buffer);
        const newId = useDocumentStore.getState().activeId;
        if (newId) {
          useDocumentStore.getState().setFitMode(newId, keepFit);
          if (keepFit === 'custom') useDocumentStore.getState().setZoom(newId, keepZoom);
          useDocumentStore.getState().setCurrentPage(newId, keepPage);
          useDocumentStore.getState().setScrollTop(newId, keepScroll);
          setJumpTo(keepPage);
          setTimeout(() => setJumpTo(null), 150);
        }
        setFilePath(targetPath);
        bumpRevision();
      } catch (err) {
        pushToast(`重载文档失败: ${String(err)}`, 'error');
      }
    },
    [bumpRevision, pushToast, setFilePath],
  );

  useEffect(() => {
    const handler = (ev: Event) => {
      const targetPath = (ev as CustomEvent<{ path: string }>).detail?.path ?? filePath;
      if (targetPath) void reloadFromPath(targetPath);
    };
    window.addEventListener('pdf-content-updated', handler);
    return () => window.removeEventListener('pdf-content-updated', handler);
  }, [filePath, reloadFromPath]);

  const handleOpen = useCallback(async () => {
    if (isTauri()) {
      const res = await openPdfViaTauri();
      if (res) {
        await openBuffer(res.name, res.data);
        setFilePath(res.path ?? null);
        recordRecentFile(res.name, res.path);
        const r = await pdfEditor.openBytes(res.data, res.name).catch(() => null);
        setEditDocId(r?.docId ?? null);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [openBuffer, recordRecentFile, setEditDocId, setFilePath]);

  const handleOpenRecent = async (entry: RecentFileEntry) => {
    if (!isTauri()) return;
    try {
      const res = await openPdfByPathViaTauri(entry.path);
      if (res) {
        await openBuffer(res.name, res.data);
        setFilePath(res.path ?? null);
        recordRecentFile(res.name, res.path);
        const r = await pdfEditor.openBytes(res.data, res.name).catch(() => null);
        setEditDocId(r?.docId ?? null);
      }
    } catch (e) {
      pushToast(`打开最近文件失败: ${String(e)}`, 'error');
    }
  };

  const handleSave = useCallback(async () => {
    if (!active) return;
    const editId = useAnnotationStore.getState().editDocId;
    if (isTauri() && filePath) {
      try {
        const out = await invoke<string | null>('pick_save_pdf');
        if (!out) return;
        const cmds = getCommandStack(active.docId).exportCommands();
        await saveIncrementalViaTauri(filePath, out, cmds);
        pushToast(`已增量保存至 ${out}`, 'success');
      } catch (e) {
        pushToast(`保存失败: ${String(e)}`, 'error');
      }
      return;
    }
    if (editId) {
      const res = await pdfEditor.save(editId, `./${active.name.replace(/\.pdf$/i, '')}-edited.pdf`);
      pushToast(`已保存至 ${res.path}`, 'success');
    }
  }, [active, filePath, pushToast]);

  const handleUndo = useCallback(async () => {
    if (!active) return;
    const stack = getCommandStack(active.docId);
    if (!stack.state.canUndo) return;
    await stack.undo();
    bumpRevision();
    pushToast('已撤销上一步操作', 'info');
  }, [active, bumpRevision, pushToast]);

  const handleRedo = useCallback(async () => {
    if (!active) return;
    const stack = getCommandStack(active.docId);
    if (!stack.state.canRedo) return;
    await stack.redo();
    bumpRevision();
    pushToast('已重做操作', 'info');
  }, [active, bumpRevision, pushToast]);

  const handleJump = (page: number) => {
    if (!active) return;
    setCurrentPage(active.docId, page);
    setJumpTo(page);
    setTimeout(() => setJumpTo(null), 100);
  };

  const handleRotatePage = async (deltaDeg: number) => {
    if (!active || !isTauri() || !filePath) {
      pushToast('请先在桌面端打开本地 PDF 文件', 'info');
      return;
    }
    try {
      await invoke('native_rotate_page', { path: filePath, page: active.currentPage, deltaDeg });
      await reloadFromPath(filePath);
      pushToast(`第 ${active.currentPage} 页已旋转 ${deltaDeg > 0 ? '+' : ''}${deltaDeg}°`, 'success');
    } catch (e) {
      pushToast(`旋转页面失败: ${String(e)}`, 'error');
    }
  };

  const handleInsertBlankPage = async () => {
    if (!active || !isTauri() || !filePath) {
      pushToast('请先在桌面端打开本地 PDF 文件', 'info');
      return;
    }
    try {
      await invoke('native_insert_blank_page', {
        path: filePath,
        page: active.currentPage + 1,
        width: 595,
        height: 842,
      });
      await reloadFromPath(filePath);
      pushToast(`已在第 ${active.currentPage} 页后插入 A4 空白页`, 'success');
    } catch (e) {
      pushToast(`插入空白页失败: ${String(e)}`, 'error');
    }
  };

  const handleDeletePage = async () => {
    if (!active || !isTauri() || !filePath) {
      pushToast('请先在桌面端打开本地 PDF 文件', 'info');
      return;
    }
    if (active.numPages <= 1) {
      pushToast('文档仅剩 1 页，无法删除', 'error');
      return;
    }
    try {
      await invoke('native_delete_page', { path: filePath, page: active.currentPage });
      await reloadFromPath(filePath);
      pushToast(`已删除第 ${active.currentPage} 页`, 'success');
    } catch (e) {
      pushToast(`删除页面失败: ${String(e)}`, 'error');
    }
  };

  const handleMergePdfs = async () => {
    if (!isTauri()) {
      pushToast('合并 PDF 需要在桌面端运行', 'info');
      return;
    }
    try {
      const paths = await invoke<string[] | null>('pick_multiple_pdfs');
      if (!paths || paths.length < 2) {
        if (paths) pushToast('请至少选择 2 个 PDF 文件进行合并', 'info');
        return;
      }
      const out = await invoke<string | null>('pick_save_pdf');
      if (!out) return;
      await invoke('native_merge_pdfs', { paths, output: out });
      pushToast(`已合并 ${paths.length} 个 PDF 至 ${out}`, 'success');
    } catch (e) {
      pushToast(`合并失败: ${String(e)}`, 'error');
    }
  };

  const handleApplyWatermark = async (cfg: WatermarkConfig) => {
    if (!isTauri() || !filePath) {
      pushToast('请先打开本地 PDF 文件', 'info');
      return;
    }
    try {
      await invoke('native_add_watermark', {
        path: filePath,
        text: cfg.text,
        color: cfg.color,
        opacity: cfg.opacity,
        fontSize: cfg.fontSize,
        fontName: cfg.fontName,
        density: cfg.density,
      });
      await reloadFromPath(filePath);
      pushToast(`已向全文档添加水印 "${cfg.text}"`, 'success');
    } catch (e) {
      pushToast(`添加水印失败: ${String(e)}`, 'error');
    }
  };

  const handleExportPng = async () => {
    if (!active) return;
    try {
      const { pngBase64 } = await backend.renderHiResPngBase64(active.docId, active.currentPage, 2.0);
      if (isTauri()) {
        const folder = await invoke<string | null>('pick_folder');
        if (!folder) return;
        const baseName = active.name.replace(/\.pdf$/i, '');
        const sep = folder.includes('\\') ? '\\' : '/';
        const outPath = `${folder}${sep}${baseName}-page-${active.currentPage}.png`;
        await invoke('native_save_png_bytes', { outputPath: outPath, pngBase64 });
        pushToast(`已导出高清 PNG 至 ${outPath}`, 'success');
      } else {
        const a = document.createElement('a');
        a.href = `data:image/png;base64,${pngBase64}`;
        a.download = `${active.name.replace(/\.pdf$/i, '')}-page-${active.currentPage}.png`;
        a.click();
        pushToast('已导出当前页 PNG', 'success');
      }
    } catch (e) {
      pushToast(`导出 PNG 失败: ${String(e)}`, 'error');
    }
  };

  const handleRunPageOcr = async () => {
    if (!active || !isTauri()) {
      pushToast('AI OCR 识别需要在桌面端执行', 'info');
      return;
    }
    pushToast(`正在对第 ${active.currentPage} 页执行离线 AI OCR 识别...`, 'info');
    try {
      const { pngBase64 } = await backend.renderHiResPngBase64(active.docId, active.currentPage, 2.0);
      const boxes = await invoke<{ text: string }[]>('native_ocr_png', { pngBase64 });
      const text = boxes.map((b) => b.text).join('\n');
      if (text.trim()) {
        await navigator.clipboard?.writeText(text).catch(() => {});
        pushToast(`OCR 识别完成：共 ${boxes.length} 行文本（已复制到剪贴板）`, 'success');
      } else {
        pushToast('当前页未检测到可读文字', 'info');
      }
    } catch (e) {
      pushToast(`OCR 识别失败: ${String(e)}`, 'error');
    }
  };

  // 全局快捷键：Ctrl+O / Ctrl+S / Ctrl+F / Ctrl+Z / Ctrl+Y / Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpen();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSidebar('search');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        void handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        void handleRedo();
      } else if (e.key === 'Escape') {
        setTool('select');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleOpen, handleSave, handleUndo, handleRedo, setSidebar, setTool]);

  const stack = active ? getCommandStack(active.docId) : null;

  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault();
        setDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDraggingFile(false);
        const files = Array.from(e.dataTransfer.files).filter((f) =>
          f.name.toLowerCase().endsWith('.pdf'),
        );
        if (files.length > 0) {
          void openFiles(files);
          pushToast(`正在打开 ${files.length} 个 PDF 文件`, 'info');
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf"
        multiple
        hidden
        onChange={async (e) => {
          if (e.target.files) {
            const arr = Array.from(e.target.files);
            await openFiles(arr);
            if (arr[0]) {
              const buf = await arr[0].arrayBuffer();
              const r = await pdfEditor.openBytes(buf, arr[0].name).catch(() => null);
              setEditDocId(r?.docId ?? null);
            }
          }
          e.target.value = '';
        }}
      />

      <header className="app-header">
        <RibbonToolbar
          hasDoc={!!active}
          canUndo={!!stack?.state.canUndo}
          canRedo={!!stack?.state.canRedo}
          zoom={effectiveScale}
          fitMode={active?.fitMode ?? 'width'}
          sidebarOpen={!!sidebar}
          formPanelOpen={formPanelOpen}
          onOpen={() => void handleOpen()}
          onSave={() => void handleSave()}
          onUndo={() => void handleUndo()}
          onRedo={() => void handleRedo()}
          onZoomChange={(z) => active && setZoom(active.docId, z)}
          onFitModeChange={(m) => active && setFitMode(active.docId, m)}
          onToggleSidebar={() => setSidebar(sidebar ? null : 'thumbnails')}
          onOpenSearch={() => setSidebar('search')}
          onToggleFormPanel={() => setFormPanelOpen((v) => !v)}
          onRotatePage={(deg) => void handleRotatePage(deg)}
          onInsertBlankPage={() => void handleInsertBlankPage()}
          onDeletePage={() => void handleDeletePage()}
          onOpenPageOrganizer={() => setOrganizerOpen(true)}
          onMergePdfs={() => void handleMergePdfs()}
          onOpenSplit={() => setSplitOpen(true)}
          onOpenSignature={() => setSignatureOpen(true)}
          onOpenWatermark={() => setWatermarkOpen(true)}
          onOpenEncrypt={() => setEncryptOpen(true)}
          onOpenConvert={() => setConvertOpen(true)}
          onExportPng={() => void handleExportPng()}
          onRunPageOcr={() => void handleRunPageOcr()}
        />
        <MobileNav
          hasDoc={!!active}
          docName={active?.name ?? 'PDF Studio'}
          currentPage={active?.currentPage ?? 0}
          numPages={active?.numPages ?? 0}
          zoom={effectiveScale}
          canUndo={!!stack?.state.canUndo}
          onOpen={() => void handleOpen()}
          onSave={() => void handleSave()}
          onUndo={() => void handleUndo()}
          onSearch={() => setSidebar('search')}
          onJump={handleJump}
          onZoomChange={(z) => active && setZoom(active.docId, z)}
          onToggleSidebarTab={(tab) => setSidebar(sidebar === tab ? null : tab)}
          onToggleFormPanel={() => setFormPanelOpen((v) => !v)}
          onRotatePage={(deg) => void handleRotatePage(deg)}
          onInsertBlankPage={() => void handleInsertBlankPage()}
          onDeletePage={() => void handleDeletePage()}
          onOpenPageOrganizer={() => setOrganizerOpen(true)}
          onMergePdfs={() => void handleMergePdfs()}
          onOpenSplit={() => setSplitOpen(true)}
          onOpenSignature={() => setSignatureOpen(true)}
          onOpenWatermark={() => setWatermarkOpen(true)}
          onOpenEncrypt={() => setEncryptOpen(true)}
          onOpenConvert={() => setConvertOpen(true)}
          onExportPng={() => void handleExportPng()}
          onRunPageOcr={() => void handleRunPageOcr()}
        />
        <TabBar />
      </header>

      <div className="app-body">
        <Sidebar onJump={handleJump} />

        <main className="viewer-area" ref={viewerAreaRef}>
          {error && <div className="error-banner">{error}</div>}
          {active ? (
            <VirtualViewer
              docId={active.docId}
              numPages={active.numPages}
              scale={effectiveScale}
              scrollTop={active.scrollTop}
              onScroll={(top) => setScrollTop(active.docId, top)}
              onCurrentPage={(p) => setCurrentPage(active.docId, p)}
              onScaleChange={(z) => setZoom(active.docId, z)}
              jumpToPage={jumpTo}
              annotationTool={tool}
              annotationColor={color}
              annotationRevision={revision}
              onAnnotated={bumpRevision}
            />
          ) : (
            <div className="empty-state">
              <div className="welcome-card">
                <div className="welcome-hero">
                  <div className="welcome-logo">PDF</div>
                  <div>
                    <h1>PDF Studio Pro</h1>
                    <p>工业级原生跨平台 PDF 阅读、编辑、OCR、签名与安全加密套件</p>
                  </div>
                </div>

                <div className="welcome-actions">
                  <button
                    className="welcome-action-btn primary"
                    onClick={() => void handleOpen()}
                    disabled={loading}
                  >
                    <IconFolderOpen size={20} />
                    <div>
                      <strong>{loading ? '正在加载文档…' : '打开本地 PDF'}</strong>
                      <div style={{ fontSize: 11, opacity: 0.85 }}>支持多标签页与超大文档瓦片渲染</div>
                    </div>
                  </button>

                  <button className="welcome-action-btn" onClick={() => void handleMergePdfs()}>
                    <IconLayers size={20} />
                    <div>
                      <strong>合并多个 PDF</strong>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>无损合并多份文档为一个 PDF</div>
                    </div>
                  </button>
                </div>

                {recentFiles.length > 0 && (
                  <div className="welcome-recent">
                    <h4>最近打开的文档</h4>
                    <div className="recent-list">
                      {recentFiles.map((rf) => (
                        <button
                          key={rf.path}
                          className="recent-item"
                          onClick={() => void handleOpenRecent(rf)}
                        >
                          <span className="recent-name">{rf.name}</span>
                          <span className="recent-path" title={rf.path}>{rf.path}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="drop-hint">提示：也可以直接将本地 `.pdf` 文件拖放到窗口任意位置打开</div>
              </div>
            </div>
          )}
        </main>

        <FormPanel
          open={formPanelOpen}
          filePath={filePath}
          onClose={() => setFormPanelOpen(false)}
          onReloadNeeded={() => (filePath ? reloadFromPath(filePath) : Promise.resolve())}
          onToast={pushToast}
        />
      </div>

      <StatusBar
        hasDoc={!!active}
        filePath={filePath}
        currentPage={active?.currentPage ?? 0}
        numPages={active?.numPages ?? 0}
        zoom={effectiveScale}
        fitMode={active?.fitMode ?? 'width'}
        toolLabel={TOOL_LABELS[tool] ?? tool}
        onJump={handleJump}
        onZoomChange={(z) => active && setZoom(active.docId, z)}
        onFitModeChange={(m) => active && setFitMode(active.docId, m)}
      />

      <WatermarkModal
        open={watermarkOpen}
        onClose={() => setWatermarkOpen(false)}
        onApply={handleApplyWatermark}
      />

      <SignatureModal
        open={signatureOpen}
        onClose={() => setSignatureOpen(false)}
        onConfirmPng={(b64) => {
          setPendingSignaturePng(b64);
          setTool('signature');
          pushToast('签名已准备就绪，请在 PDF 页面任意位置单击放置', 'info');
        }}
      />

      <PageOrganizerModal
        open={organizerOpen}
        docId={active?.docId ?? null}
        numPages={active?.numPages ?? 0}
        filePath={filePath}
        onClose={() => setOrganizerOpen(false)}
        onReloadNeeded={() => (filePath ? reloadFromPath(filePath) : Promise.resolve())}
        onToast={pushToast}
      />

      <EncryptModal
        open={encryptOpen}
        filePath={filePath}
        onClose={() => setEncryptOpen(false)}
        onToast={pushToast}
      />

      <SplitModal
        open={splitOpen}
        filePath={filePath}
        numPages={active?.numPages ?? 0}
        currentPage={active?.currentPage ?? 1}
        onClose={() => setSplitOpen(false)}
        onToast={pushToast}
      />

      <ConvertModal
        open={convertOpen}
        filePath={filePath}
        onClose={() => setConvertOpen(false)}
        onToast={pushToast}
      />

      {draggingFile && (
        <div className="drag-overlay">
          <div className="drag-overlay-card">释放鼠标即可打开 PDF 文档</div>
        </div>
      )}

      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.type}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;
