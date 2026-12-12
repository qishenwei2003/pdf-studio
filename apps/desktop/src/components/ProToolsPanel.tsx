import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ocrClient, OcrBlock } from '../bridge/ocr';
import { pdfEditor } from '../bridge/pdfEditor';
import { isTauri } from '../bridge/tauri';

interface ProToolsPanelProps {
  editDocId: string | null;
  currentFilePath?: string | null;
  onRefresh?: () => void;
}

type ProTab = 'edit' | 'ocr' | 'convert' | 'security';

export const ProToolsPanel: React.FC<ProToolsPanelProps> = ({ editDocId, currentFilePath, onRefresh }) => {
  const [tab, setTab] = useState<ProTab>('edit');
  const [textBlocks, setTextBlocks] = useState<{ index: number; text: string; x: number; y: number }[]>([]);
  const [ocrBlocks, setOcrBlocks] = useState<OcrBlock[]>([]);
  const [ocrStatus, setOcrStatus] = useState<string>('');
  const [fields, setFields] = useState<{ name: string; value: string; type: string }[]>([]);
  const [userPw, setUserPw] = useState('');
  const [encryptOut, setEncryptOut] = useState('');
  const [convInput, setConvInput] = useState(currentFilePath ?? '');
  const [convFormat, setConvFormat] = useState<'docx' | 'xlsx' | 'pptx'>('docx');
  const [convOutput, setConvOutput] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (currentFilePath) {
      setConvInput(currentFilePath);
      setConvOutput(currentFilePath.replace(/\.pdf$/i, `.${convFormat}`));
    }
  }, [currentFilePath, convFormat]);

  const handleLoadTextBlocks = async () => {
    if (isTauri() && currentFilePath) {
      try {
        const jsonStr = await invoke<string>('native_extract_text', { path: currentFilePath, page: 1 });
        const blocks = JSON.parse(jsonStr) as { index: number; text: string; x: number; y: number }[];
        setTextBlocks(blocks);
        setMsg(`已提取第 1 页 ${blocks.length} 个原生文本对象`);
      } catch (e) {
        setMsg(`提取文本失败: ${String(e)}`);
      }
      return;
    }
    if (!editDocId) {
      setMsg('请先打开 PDF');
      return;
    }
    try {
      const res = await pdfEditor.extractTextBlocks(editDocId, 1);
      setTextBlocks(res.blocks);
      setMsg(`已提取第 1 页 ${res.blocks.length} 个可编辑文本块`);
    } catch (e) {
      setMsg(`提取文本失败: ${String(e)}`);
    }
  };

  const handleApplyTextBlock = async (index: number, newText: string) => {
    if (isTauri() && currentFilePath) {
      try {
        await invoke('native_set_text', { path: currentFilePath, page: 1, objIndex: index, text: newText });
        setMsg(`已写入原 PDF 内容流 (#${index})，重新打开即可看到效果`);
        onRefresh?.();
      } catch (e) {
        setMsg(`写入失败: ${String(e)}`);
      }
      return;
    }
    if (!editDocId) return;
    try {
      await pdfEditor.reflowTextBlock(editDocId, 1, index, newText);
      setMsg(`已更新文本块 #${index}（支持自动换行重排）`);
      onRefresh?.();
    } catch (e) {
      setMsg(`更新失败: ${String(e)}`);
    }
  };

  const handleRunOcr = async () => {
    setOcrStatus('正在检测 OCR 服务...');
    if (!(await ocrClient.health())) {
      setOcrStatus('OCR 服务未启动 (127.0.0.1:8766)');
      return;
    }
    const canvas = document.querySelector('canvas');
    if (!canvas) {
      setOcrStatus('未找到已渲染页面');
      return;
    }
    setOcrStatus('正在识别当前页...');
    try {
      const b64 = canvas.toDataURL('image/png').split(',')[1];
      const blocks = await ocrClient.recognizeImage(b64);
      setOcrBlocks(blocks);
      setOcrStatus(`识别完成，共 ${blocks.length} 个文本块`);
    } catch (e) {
      setOcrStatus(`识别失败: ${String(e)}`);
    }
  };

  const handleConvertToOffice = async () => {
    if (!convInput || !convOutput) return;
    try {
      await pdfEditor.convertToOffice(convInput, convFormat, convOutput);
      setMsg(`已转换为 ${convFormat.toUpperCase()}: ${convOutput}`);
    } catch (e) {
      setMsg(`转换失败: ${String(e)}`);
    }
  };

  const handleLoadFields = async () => {
    if (!editDocId) return;
    try {
      const res = await pdfEditor.getFormFields(editDocId);
      setFields(res.fields);
      setMsg(`已加载 ${res.fields.length} 个表单字段`);
    } catch (e) {
      setMsg(`加载表单失败: ${String(e)}`);
    }
  };

  const handleUpdateField = async (name: string, value: string) => {
    if (!editDocId) return;
    await pdfEditor.setFormField(editDocId, name, value);
    setFields((prev) => prev.map((f) => (f.name === name ? { ...f, value } : f)));
    onRefresh?.();
  };

  const handleEncrypt = async () => {
    if (!editDocId || !userPw || !encryptOut) return;
    try {
      await pdfEditor.encryptPdf(editDocId, userPw, userPw, encryptOut);
      setMsg(`已加密保存至: ${encryptOut}`);
    } catch (e) {
      setMsg(`加密失败: ${String(e)}`);
    }
  };

  return (
    <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid #333', paddingBottom: 8 }}>
        {(
          [
            ['edit', '内容编辑'],
            ['ocr', 'OCR 识别'],
            ['convert', '格式互转'],
            ['security', '表单/加密'],
          ] as [ProTab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            style={{
              flex: 1,
              padding: '4px 6px',
              cursor: 'pointer',
              background: tab === k ? '#0e639c' : '#2d2d2d',
              color: '#fff',
              border: '1px solid #444',
              borderRadius: 4,
              fontSize: 12,
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'edit' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <button onClick={handleLoadTextBlocks} style={{ padding: '4px 10px', cursor: 'pointer' }}>
            提取可编辑文本块
          </button>
          <div style={{ maxHeight: 360, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {textBlocks.map((b) => (
              <div key={b.index} style={{ background: '#1e1e1e', padding: 6, borderRadius: 4, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 11, color: '#888' }}>#{b.index} ({Math.round(b.x)}, {Math.round(b.y)})</span>
                <textarea
                  rows={2}
                  value={b.text}
                  onChange={(e) =>
                    setTextBlocks((prev) => prev.map((item) => (item.index === b.index ? { ...item, text: e.target.value } : item)))
                  }
                  style={{ width: '100%', boxSizing: 'border-box', background: '#2d2d2d', color: '#fff', border: '1px solid #444', padding: 4 }}
                />
                <button onClick={() => handleApplyTextBlock(b.index, b.text)} style={{ alignSelf: 'flex-end', padding: '2px 8px', cursor: 'pointer', fontSize: 12 }}>
                  应用修改
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'ocr' && (
        <section>
          <button onClick={handleRunOcr} style={{ padding: '4px 10px', cursor: 'pointer' }}>
            识别当前页
          </button>
          {ocrStatus && <div style={{ marginTop: 6, color: '#aaa' }}>{ocrStatus}</div>}
          {ocrBlocks.length > 0 && (
            <div style={{ marginTop: 8, maxHeight: 200, overflow: 'auto', background: '#1e1e1e', padding: 6, borderRadius: 4 }}>
              {ocrBlocks.map((b, i) => (
                <div key={i} style={{ marginBottom: 4 }}>{b.text}</div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'convert' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <input
            type="text"
            placeholder="源 PDF 路径"
            value={convInput}
            onChange={(e) => setConvInput(e.target.value)}
            style={{ padding: '4px 6px' }}
          />
          <select value={convFormat} onChange={(e) => setConvFormat(e.target.value as 'docx' | 'xlsx' | 'pptx')} style={{ padding: '4px 6px' }}>
            <option value="docx">转为 Word (.docx)</option>
            <option value="xlsx">转为 Excel (.xlsx)</option>
            <option value="pptx">转为 PPT (.pptx)</option>
          </select>
          <input
            type="text"
            placeholder="输出文件路径"
            value={convOutput}
            onChange={(e) => setConvOutput(e.target.value)}
            style={{ padding: '4px 6px' }}
          />
          <button onClick={handleConvertToOffice} disabled={!convInput || !convOutput} style={{ padding: '4px 10px', cursor: 'pointer' }}>
            开始转换
          </button>
        </section>
      )}

      {tab === 'security' && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>AcroForm 表单</div>
            <button onClick={handleLoadFields} disabled={!editDocId} style={{ padding: '4px 10px', cursor: 'pointer' }}>
              读取表单字段
            </button>
            {fields.map((f) => (
              <div key={f.name} style={{ marginTop: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ minWidth: 70 }}>{f.name}</span>
                <input
                  value={f.value}
                  onChange={(e) => handleUpdateField(f.name, e.target.value)}
                  style={{ flex: 1, padding: '2px 6px' }}
                />
              </div>
            ))}
          </div>

          <div>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>AES-256 加密导出</div>
            <input
              type="password"
              placeholder="打开密码"
              value={userPw}
              onChange={(e) => setUserPw(e.target.value)}
              style={{ width: '100%', marginBottom: 6, padding: '4px 6px', boxSizing: 'border-box' }}
            />
            <input
              type="text"
              placeholder="输出路径 (如 C:\out.pdf)"
              value={encryptOut}
              onChange={(e) => setEncryptOut(e.target.value)}
              style={{ width: '100%', marginBottom: 6, padding: '4px 6px', boxSizing: 'border-box' }}
            />
            <button onClick={handleEncrypt} disabled={!editDocId || !userPw || !encryptOut} style={{ padding: '4px 10px', cursor: 'pointer' }}>
              加密保存
            </button>
          </div>
        </section>
      )}

      {msg && <div style={{ color: '#4ec9b0' }}>{msg}</div>}
    </div>
  );
};
