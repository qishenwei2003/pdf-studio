import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { backend } from '../bridge/PdfJsBackend';
import { isTauri } from '../bridge/tauri';
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconFilePlus,
  IconLayoutGrid,
  IconRotateCw,
  IconTrash,
  IconX,
} from './Icons';

interface PageOrganizerModalProps {
  open: boolean;
  docId: string | null;
  numPages: number;
  filePath: string | null;
  onClose: () => void;
  onReloadNeeded: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface PageTile {
  origPage: number;
  thumbDataUrl: string | null;
  extraRotate: number;
}

export const PageOrganizerModal: React.FC<PageOrganizerModalProps> = ({
  open,
  docId,
  numPages,
  filePath,
  onClose,
  onReloadNeeded,
  onToast,
}) => {
  const [tiles, setTiles] = useState<PageTile[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !docId || numPages <= 0) return;
    let alive = true;
    const initial: PageTile[] = Array.from({ length: numPages }, (_, i) => ({
      origPage: i + 1,
      thumbDataUrl: null,
      extraRotate: 0,
    }));
    setTiles(initial);

    (async () => {
      const limit = Math.min(numPages, 60);
      for (let p = 1; p <= limit; p++) {
        if (!alive) return;
        try {
          const { pngBase64 } = await backend.renderHiResPngBase64(docId, p, 0.22);
          if (!alive) return;
          setTiles((prev) =>
            prev.map((t) =>
              t.origPage === p ? { ...t, thumbDataUrl: `data:image/png;base64,${pngBase64}` } : t,
            ),
          );
        } catch {
          /* ignore single thumb error */
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, docId, numPages]);

  if (!open) return null;

  const moveTile = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= tiles.length) return;
    setTiles((prev) => {
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const rotateImmediate = async (origPage: number) => {
    if (!isTauri() || !filePath) {
      onToast('请先在桌面端打开本地 PDF 文件以保存页面旋转', 'info');
      return;
    }
    setBusy(true);
    try {
      await invoke('native_rotate_page', { path: filePath, page: origPage, deltaDeg: 90 });
      await onReloadNeeded();
      onToast(`第 ${origPage} 页已顺时针旋转 90°`, 'success');
    } catch (e) {
      onToast(`旋转失败: ${String(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteImmediate = async (origPage: number) => {
    if (tiles.length <= 1) {
      onToast('至少保留 1 页', 'error');
      return;
    }
    if (!isTauri() || !filePath) {
      onToast('请先在桌面端打开本地 PDF 文件以删除页面', 'info');
      return;
    }
    setBusy(true);
    try {
      await invoke('native_delete_page', { path: filePath, page: origPage });
      await onReloadNeeded();
      onToast(`已删除第 ${origPage} 页`, 'success');
    } catch (e) {
      onToast(`删除失败: ${String(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const insertBlankAfter = async (origPage: number) => {
    if (!isTauri() || !filePath) {
      onToast('请先在桌面端打开本地 PDF 文件以插入空白页', 'info');
      return;
    }
    setBusy(true);
    try {
      await invoke('native_insert_blank_page', {
        path: filePath,
        page: origPage + 1,
        width: 595,
        height: 842,
      });
      await onReloadNeeded();
      onToast(`已在第 ${origPage} 页后插入 A4 空白页`, 'success');
    } catch (e) {
      onToast(`插入空白页失败: ${String(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const applyReorder = async () => {
    if (!isTauri() || !filePath) {
      onToast('请先打开本地 PDF 文件', 'info');
      return;
    }
    const orderCsv = tiles.map((t) => t.origPage).join(',');
    setBusy(true);
    try {
      await invoke('native_reorder_pages', { path: filePath, orderCsv, output: null });
      await onReloadNeeded();
      onToast('已应用新的页面排列顺序并保存文档', 'success');
      onClose();
    } catch (e) {
      onToast(`页面重排失败: ${String(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const orderChanged = tiles.some((t, i) => t.origPage !== i + 1);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <IconLayoutGrid size={17} />
            <h3>页面缩略图组织器（共 {numPages} 页）</h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <IconX size={16} />
          </button>
        </div>

        <div className="modal-body organizer-grid-wrap">
          <div className="organizer-grid">
            {tiles.map((t, idx) => (
              <div key={`${t.origPage}-${idx}`} className="organizer-card">
                <div className="organizer-thumb">
                  {t.thumbDataUrl ? (
                    <img src={t.thumbDataUrl} alt={`第 ${t.origPage} 页`} />
                  ) : (
                    <span className="organizer-placeholder">第 {t.origPage} 页</span>
                  )}
                </div>
                <div className="organizer-meta">
                  <span>第 {idx + 1} 位 (原 P{t.origPage})</span>
                </div>
                <div className="organizer-actions">
                  <button
                    className="icon-btn"
                    title="前移"
                    disabled={busy || idx === 0}
                    onClick={() => moveTile(idx, -1)}
                  >
                    <IconArrowUp size={13} />
                  </button>
                  <button
                    className="icon-btn"
                    title="后移"
                    disabled={busy || idx === tiles.length - 1}
                    onClick={() => moveTile(idx, 1)}
                  >
                    <IconArrowDown size={13} />
                  </button>
                  <button
                    className="icon-btn"
                    title="顺时针旋转 90°"
                    disabled={busy}
                    onClick={() => rotateImmediate(t.origPage)}
                  >
                    <IconRotateCw size={13} />
                  </button>
                  <button
                    className="icon-btn"
                    title="在后方插入空白页"
                    disabled={busy}
                    onClick={() => insertBlankAfter(t.origPage)}
                  >
                    <IconFilePlus size={13} />
                  </button>
                  <button
                    className="icon-btn danger"
                    title="删除此页"
                    disabled={busy || tiles.length <= 1}
                    onClick={() => deleteImmediate(t.origPage)}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="modal-footer">
          <span className="hint-text" style={{ marginRight: 'auto' }}>
            {numPages > 60 ? '提示：前 60 页已生成缩略图预览。' : '支持前后移动重排、单页旋转、插入空白页及删除页面。'}
          </span>
          <button className="btn" onClick={onClose}>关闭</button>
          <button
            className="btn btn-primary"
            disabled={busy || !orderChanged}
            onClick={applyReorder}
          >
            <IconCheck size={14} /> {busy ? '处理中...' : '保存页面重排顺序'}
          </button>
        </div>
      </div>
    </div>
  );
};
