import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../bridge/tauri';
import { IconCheck, IconLock, IconX } from './Icons';

interface EncryptModalProps {
  open: boolean;
  filePath: string | null;
  onClose: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const EncryptModal: React.FC<EncryptModalProps> = ({ open, filePath, onClose, onToast }) => {
  const [userPw, setUserPw] = useState('');
  const [ownerPw, setOwnerPw] = useState('');
  const [outputPath, setOutputPath] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && filePath) {
      setOutputPath(filePath.replace(/\.pdf$/i, '-encrypted.pdf'));
      setUserPw('');
      setOwnerPw('');
    }
  }, [open, filePath]);

  if (!open) return null;

  const chooseOutput = async () => {
    if (!isTauri()) return;
    const out = await invoke<string | null>('pick_save_pdf');
    if (out) setOutputPath(out);
  };

  const handleApply = async () => {
    if (!filePath || !userPw.trim() || !outputPath.trim()) {
      onToast('请输入打开密码与导出路径', 'error');
      return;
    }
    if (!isTauri()) {
      onToast('AES-256 文档加密需要在桌面端执行', 'info');
      return;
    }
    setBusy(true);
    try {
      await invoke('native_encrypt_pdf', {
        path: filePath,
        output: outputPath.trim(),
        userPw: userPw.trim(),
        ownerPw: (ownerPw.trim() || userPw.trim()),
      });
      onToast(`已生成 AES-256 加密文档：${outputPath}`, 'success');
      onClose();
    } catch (e) {
      onToast(`加密失败: ${String(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-sm" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <IconLock size={17} />
            <h3>AES-256 文档密码保护</h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <IconX size={16} />
          </button>
        </div>

        <div className="modal-body field-stack">
          <label className="field-stack-tight">
            <span className="field-label">打开文档密码（必填）</span>
            <input
              type="password"
              className="text-input"
              value={userPw}
              onChange={(e) => setUserPw(e.target.value)}
              placeholder="设置打开 PDF 所需的密码"
              autoFocus
            />
          </label>
          <label className="field-stack-tight">
            <span className="field-label">权限管理密码（可选，留空则同打开密码）</span>
            <input
              type="password"
              className="text-input"
              value={ownerPw}
              onChange={(e) => setOwnerPw(e.target.value)}
              placeholder="留空默认一致"
            />
          </label>
          <label className="field-stack-tight">
            <span className="field-label">加密文件另存路径</span>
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
          <p className="hint-text">采用标准 PDF 2.0 / R6 256-bit AES 强加密算法（QPDF 原生写入），不会覆盖当前源文件。</p>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy || !filePath} onClick={handleApply}>
            <IconCheck size={14} /> {busy ? '加密中...' : '确认加密保存'}
          </button>
        </div>
      </div>
    </div>
  );
};
