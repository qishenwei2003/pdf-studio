import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../bridge/tauri';
import { IconCheck, IconClipboardList, IconX } from './Icons';

interface FormFieldItem {
  name: string;
  value: string;
  type: number;
  page: number;
}

interface FormPanelProps {
  open: boolean;
  filePath: string | null;
  onClose: () => void;
  onReloadNeeded: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const FormPanel: React.FC<FormPanelProps> = ({
  open,
  filePath,
  onClose,
  onReloadNeeded,
  onToast,
}) => {
  const [fields, setFields] = useState<FormFieldItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingName, setSavingName] = useState<string | null>(null);

  const loadFields = async () => {
    if (!isTauri() || !filePath) {
      setFields([]);
      return;
    }
    setLoading(true);
    try {
      const jsonStr = await invoke<string>('native_get_form_fields', { path: filePath });
      const parsed = JSON.parse(jsonStr) as FormFieldItem[];
      setFields(Array.isArray(parsed) ? parsed : []);
    } catch (e) {
      onToast(`读取 AcroForm 表单失败: ${String(e)}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) loadFields();
  }, [open, filePath]);

  if (!open) return null;

  const handleSaveField = async (f: FormFieldItem) => {
    if (!isTauri() || !filePath) return;
    setSavingName(f.name);
    try {
      await invoke('native_set_form_field', {
        path: filePath,
        page: f.page || 1,
        name: f.name,
        value: f.value,
      });
      await onReloadNeeded();
      onToast(`已填写表单域 "${f.name}"`, 'success');
    } catch (e) {
      onToast(`保存表单失败: ${String(e)}`, 'error');
    } finally {
      setSavingName(null);
    }
  };

  return (
    <aside className="right-drawer">
      <div className="drawer-header">
        <div className="modal-title-row">
          <IconClipboardList size={16} />
          <h4>交互式表单填写 (AcroForm)</h4>
        </div>
        <button className="icon-btn" onClick={onClose} title="收起表单面板">
          <IconX size={15} />
        </button>
      </div>

      <div className="drawer-body">
        {loading ? (
          <div className="sidebar-empty">正在扫描文档 AcroForm 字段...</div>
        ) : fields.length === 0 ? (
          <div className="sidebar-empty">
            当前 PDF 未检测到交互式 AcroForm 表单域。
            <br />
            提示：如需填表，可使用“编辑 → 添加文字”直接点击任意空白填写。
          </div>
        ) : (
          <div className="field-stack">
            {fields.map((f, idx) => (
              <div key={`${f.name}-${idx}`} className="form-field-card">
                <div className="form-field-meta">
                  <strong>{f.name || `字段 ${idx + 1}`}</strong>
                  <span>P{f.page || 1}</span>
                </div>
                <div className="form-row-inline">
                  <input
                    className="text-input"
                    style={{ flex: 1 }}
                    value={f.value}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFields((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, value: val } : item)),
                      );
                    }}
                  />
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={savingName === f.name}
                    onClick={() => handleSaveField(f)}
                  >
                    <IconCheck size={13} /> 应用
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
