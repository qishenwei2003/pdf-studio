import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../bridge/tauri';
import { IconCheck, IconFileText, IconX } from './Icons';

interface ConvertModalProps {
  open: boolean;
  filePath: string | null;
  onClose: () => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type ConvertMode = 'pdf_to_other' | 'other_to_pdf';
type TargetFmt = 'docx' | 'xlsx' | 'md' | 'txt';

export const ConvertModal: React.FC<ConvertModalProps> = ({ open, filePath, onClose, onToast }) => {
  const [mode, setMode] = useState<ConvertMode>('pdf_to_other');
  const [format, setFormat] = useState<TargetFmt>('docx');
  const [outputPath, setOutputPath] = useState('');
  const [srcOfficePath, setSrcOfficePath] = useState('');
  const [outPdfPath, setOutPdfPath] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && filePath) {
      setOutputPath(filePath.replace(/\.pdf$/i, `.${format}`));
    }
  }, [open, filePath, format]);

  if (!open) return null;

  const pickSourceDoc = async () => {
    if (!isTauri()) return;
    const p = await invoke<string | null>('pick_any_file');
    if (p) {
      setSrcOfficePath(p);
      setOutPdfPath(p.replace(/\.(docx|md|txt)$/i, '.pdf'));
    }
  };

  const handleConvert = async () => {
    if (!isTauri()) {
      onToast('原生格式转换需要在桌面端或 Android 端执行', 'info');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'pdf_to_other') {
        if (!filePath || !outputPath.trim()) {
          onToast('请先打开 PDF 并确认输出路径', 'error');
          return;
        }
        const res = await invoke<string>('native_convert_pdf', {
          path: filePath,
          format,
          output: outputPath.trim(),
        });
        onToast(`已原生导出 ${format.toUpperCase()} 至 ${res}`, 'success');
        onClose();
      } else {
        if (!srcOfficePath.trim() || !outPdfPath.trim()) {
          onToast('请先选择源文件与输出 PDF 路径', 'error');
          return;
        }
        const res = await invoke<string>('native_office_to_pdf', {
          inputPath: srcOfficePath.trim(),
          outputPath: outPdfPath.trim(),
        });
        onToast(`已原生生成 PDF：${res}`, 'success');
        onClose();
      }
    } catch (e) {
      onToast(`格式转换失败: ${String(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-md" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <IconFileText size={17} />
            <h3>原生文档格式互转（零外部依赖）</h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <IconX size={16} />
          </button>
        </div>

        <div className="segmented-tabs">
          <button className={mode === 'pdf_to_other' ? 'active' : ''} onClick={() => setMode('pdf_to_other')}>
            PDF 转 Word / Excel / MD
          </button>
          <button className={mode === 'other_to_pdf' ? 'active' : ''} onClick={() => setMode('other_to_pdf')}>
            Word / MD / TXT 转 PDF
          </button>
        </div>

        <div className="modal-body field-stack">
          {mode === 'pdf_to_other' ? (
            <>
              <label className="field-stack-tight">
                <span className="field-label">目标格式</span>
                <select
                  className="select-input"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as TargetFmt)}
                >
                  <option value="docx">Word 文档 (.docx)</option>
                  <option value="xlsx">Excel 表格 (.xlsx)</option>
                  <option value="md">Markdown (.md)</option>
                  <option value="txt">纯文本 (.txt)</option>
                </select>
              </label>
              <label className="field-stack-tight">
                <span className="field-label">输出文件路径</span>
                <input
                  className="text-input"
                  value={outputPath}
                  onChange={(e) => setOutputPath(e.target.value)}
                  placeholder="输出文件路径"
                />
              </label>
            </>
          ) : (
            <>
              <label className="field-stack-tight">
                <span className="field-label">源文件（.docx / .md / .txt）</span>
                <div className="form-row-inline">
                  <input
                    className="text-input"
                    style={{ flex: 1 }}
                    value={srcOfficePath}
                    onChange={(e) => setSrcOfficePath(e.target.value)}
                    placeholder="选择本地文档"
                  />
                  <button className="btn" onClick={() => void pickSourceDoc()}>浏览...</button>
                </div>
              </label>
              <label className="field-stack-tight">
                <span className="field-label">输出 PDF 路径</span>
                <input
                  className="text-input"
                  value={outPdfPath}
                  onChange={(e) => setOutPdfPath(e.target.value)}
                  placeholder="输出 PDF 文件路径"
                />
              </label>
            </>
          )}
          <p className="hint-text">采用内置 Rust OOXML 与 PDFium 原生引擎直接转换，无需安装 Python 或 LibreOffice，桌面端与 Android 均可离线运行。</p>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void handleConvert()}>
            <IconCheck size={14} /> {busy ? '转换中...' : '开始原生转换'}
          </button>
        </div>
      </div>
    </div>
  );
};
