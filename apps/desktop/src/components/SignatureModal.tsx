import React, { useEffect, useRef, useState } from 'react';
import { IconCheck, IconPenLine, IconTrash, IconType, IconUpload, IconX } from './Icons';

interface SignatureModalProps {
  open: boolean;
  onClose: () => void;
  onConfirmPng: (pngBase64: string, label?: string) => void;
}

type SigMode = 'draw' | 'type' | 'upload';

export const SignatureModal: React.FC<SignatureModalProps> = ({ open, onClose, onConfirmPng }) => {
  const [mode, setMode] = useState<SigMode>('draw');
  const [penColor, setPenColor] = useState('#111827');
  const [penWidth, setPenWidth] = useState(3);
  const [typedName, setTypedName] = useState('');
  const [typedFont, setTypedFont] = useState<'cursive' | 'serif' | 'sans-serif'>('cursive');
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const hasInkRef = useRef(false);

  useEffect(() => {
    if (!open || mode !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasInkRef.current = false;
  }, [open, mode]);

  if (!open) return null;

  const clearDraw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      hasInkRef.current = false;
    }
  };

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = getPos(e);
    drawingRef.current = true;
    hasInkRef.current = true;
    ctx.strokeStyle = penColor;
    ctx.lineWidth = penWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const p = getPos(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const onPointerUp = () => {
    drawingRef.current = false;
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setUploadPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleConfirm = () => {
    if (mode === 'draw') {
      const canvas = canvasRef.current;
      if (!canvas || !hasInkRef.current) return;
      const b64 = canvas.toDataURL('image/png').split(',')[1];
      onConfirmPng(b64, '手写签名');
      onClose();
      return;
    }
    if (mode === 'type') {
      const txt = typedName.trim();
      if (!txt) return;
      const off = document.createElement('canvas');
      off.width = 480;
      off.height = 160;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, off.width, off.height);
      ctx.fillStyle = penColor;
      const fontSpec =
        typedFont === 'cursive'
          ? 'italic 54px "KaiTi", "Segoe Script", Georgia, serif'
          : typedFont === 'serif'
            ? 'bold 48px "SimSun", Georgia, serif'
            : 'bold 44px "Microsoft YaHei", Arial, sans-serif';
      ctx.font = fontSpec;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(txt, off.width / 2, off.height / 2);
      const b64 = off.toDataURL('image/png').split(',')[1];
      onConfirmPng(b64, txt);
      onClose();
      return;
    }
    if (mode === 'upload' && uploadPreview) {
      const img = new Image();
      img.onload = () => {
        const off = document.createElement('canvas');
        off.width = Math.min(600, Math.max(120, img.naturalWidth));
        off.height = Math.round((off.width / img.naturalWidth) * img.naturalHeight);
        const ctx = off.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, off.width, off.height);
        const b64 = off.toDataURL('image/png').split(',')[1];
        onConfirmPng(b64, '签名印章图片');
        onClose();
      };
      img.src = uploadPreview;
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-md" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <IconPenLine size={17} />
            <h3>创建电子签名</h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <IconX size={16} />
          </button>
        </div>

        <div className="segmented-tabs">
          <button className={mode === 'draw' ? 'active' : ''} onClick={() => setMode('draw')}>
            <IconPenLine size={14} /> 手写板绘制
          </button>
          <button className={mode === 'type' ? 'active' : ''} onClick={() => setMode('type')}>
            <IconType size={14} /> 输入文字生成
          </button>
          <button className={mode === 'upload' ? 'active' : ''} onClick={() => setMode('upload')}>
            <IconUpload size={14} /> 上传透明图片
          </button>
        </div>

        <div className="modal-body">
          {mode !== 'upload' && (
            <div className="form-row-inline">
              <span className="field-label">墨水颜色</span>
              <div className="swatch-row">
                {['#111827', '#1d4ed8', '#b91c1c'].map((c) => (
                  <button
                    key={c}
                    className={`color-dot ${penColor === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setPenColor(c)}
                  />
                ))}
                <input
                  type="color"
                  value={penColor}
                  onChange={(e) => setPenColor(e.target.value)}
                  className="color-picker-mini"
                />
              </div>
              {mode === 'draw' && (
                <>
                  <span className="field-label" style={{ marginLeft: 12 }}>笔触粗细</span>
                  <input
                    type="range"
                    min={1.5}
                    max={7}
                    step={0.5}
                    value={penWidth}
                    onChange={(e) => setPenWidth(Number(e.target.value))}
                    style={{ width: 90 }}
                  />
                </>
              )}
            </div>
          )}

          {mode === 'draw' && (
            <div className="signature-pad-wrap">
              <canvas
                ref={canvasRef}
                width={460}
                height={170}
                className="signature-canvas"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
              />
              <button className="btn btn-sm signature-clear-btn" onClick={clearDraw}>
                <IconTrash size={13} /> 清空重写
              </button>
            </div>
          )}

          {mode === 'type' && (
            <div className="field-stack">
              <input
                className="text-input"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder="输入签名人姓名，例如：张伟 / Alex Chen"
                autoFocus
              />
              <div className="form-row-inline">
                <span className="field-label">字体风格</span>
                <select
                  className="select-input"
                  value={typedFont}
                  onChange={(e) => setTypedFont(e.target.value as 'cursive' | 'serif' | 'sans-serif')}
                >
                  <option value="cursive">手写楷体 / Script</option>
                  <option value="serif">正式宋体 / Serif</option>
                  <option value="sans-serif">现代无衬线 / Sans</option>
                </select>
              </div>
              <div
                className="signature-type-preview"
                style={{
                  color: penColor,
                  fontFamily:
                    typedFont === 'cursive'
                      ? '"KaiTi", "Segoe Script", Georgia, serif'
                      : typedFont === 'serif'
                        ? '"SimSun", Georgia, serif'
                        : '"Microsoft YaHei", sans-serif',
                  fontStyle: typedFont === 'cursive' ? 'italic' : 'normal',
                }}
              >
                {typedName.trim() || '签名预览区域'}
              </div>
            </div>
          )}

          {mode === 'upload' && (
            <div className="field-stack">
              <label className="upload-dropzone">
                <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={handleUploadFile} />
                <IconUpload size={20} />
                <span>选择本地签名或红色印章图片（PNG/JPG）</span>
              </label>
              {uploadPreview && (
                <div className="signature-type-preview">
                  <img src={uploadPreview} alt="签名预览" style={{ maxHeight: 110, maxWidth: '100%' }} />
                </div>
              )}
            </div>
          )}

          <p className="hint-text">点击“确认并放置”后，在 PDF 页面任意位置单击即可永久盖章嵌入透明签名图片。</p>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={handleConfirm}>
            <IconCheck size={14} /> 确认并放置到页面
          </button>
        </div>
      </div>
    </div>
  );
};
