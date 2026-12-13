import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../bridge/tauri';
import { IconCheck, IconScissors, IconX } from './Icons';

interface SplitModalProps {
  open: boolean;
  filePath: string | null;
  numPages: number;
  currentPage: number;
  onClose: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const SplitModal: React.FC<SplitModalProps> = ({
  open,
  filePath,
  numPages,
  currentPage,
  onClose,
  onToast,
}) => {
  const [startPage, setStartPage] = useState(1);
  const [endPage, setEndPage] = useState(1);
  const [outputPath, setOutputPath] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setStartPage(currentPage || 1);
      setEndPage(Math.min(numPages || 1, currentPage || 1));
      if (filePath) {
        setOutputPath(filePath.replace(/\.pdf$/i, `-split.pdf`));
      }
    }
  }, [open, filePath, numPages, currentPage]);

  if (!open) return null;

  const chooseOutput = async () => {
    if (!isTauri()) return;
    const out = await invoke<string | null>('pick_save_pdf');
    if (out) setOutputPath(out);
  };

  const handleSplit = async () => {
    if (!filePath || !outputPath.trim()) {
      onToast('请先选择保存路径', 'error');
      return;
    }
    const s = Math.max(1, Math.min(numPages, startPage));
    const e = Math.max(s, Math.min(numPages, endPage));
    if (!isTauri()) {
      onToast('拆分导出需要在桌面端执行', 'info');
      return;
    }
    setBusy(true);
    try {
      await invoke('native_split_pdf', {
        path: filePath,
        startPage: s,
        endPage: e,
        output: outputPath.trim(),
      });
      onToast(`已拆分提取第 ${s}-${e} 页至 ${outputPath}`, 'success');
      onClose();
    } catch (err) {
      onToast(`拆分失败: ${String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <IconScissors size={17} />
            <h3>拆分与提取页面（共 {numPages} 页）</h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <IconX size={16} />
          </button>
        </div>

        <div className="modal-body field-stack">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label className="field-stack-tight">
              <span className="field-label">起始页码</span>
              <input
                type="number"
                className="text-input"
                min={1}
                max={numPages}
                value={startPage}
                onChange={(e) => setStartPage(Number(e.target.value))}
              />
            </label>
            <label className="field-stack-tight">
              <span className="field-label">结束页码</span>
              <input
                type="number"
                className="text-input"
                min={1}
                max={numPages}
                value={endPage}
                onChange={(e) => setEndPage(Number(e.target.value))}
              />
            </label>
          </div>

          <label className="field-stack-tight">
            <span className="field-label">导出路径</span>
            <div className="form-row-inline">
              <input
                className="text-input"
                style={{ flex: 1 }}
                value={outputPath}
                onChange={(e) => setOutputPath(e.target.value)}
              />
              <button className="btn" onClick={chooseOutput}>浏览...</button>
            </div>
          </label>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy || !filePath} onClick={handleSplit}>
            <IconCheck size={14} /> {busy ? '导出中...' : '提取为新 PDF'}
          </button>
        </div>
      </div>
    </div>
  );
};
