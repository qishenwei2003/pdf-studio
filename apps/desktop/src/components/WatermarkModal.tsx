import React, { useState } from 'react';
import { IconCheck, IconStamp, IconX } from './Icons';

export interface WatermarkConfig {
  text: string;
  fontName: string;
  fontSize: number;
  color: string;
  opacity: number;
  density: number;
}

interface WatermarkModalProps {
  open: boolean;
  onClose: () => void;
  onApply: (cfg: WatermarkConfig) => Promise<void>;
}

const PRESET_COLORS = ['#b41e1e', '#1e40af', '#15803d', '#333333', '#7c3aed'];

export const WatermarkModal: React.FC<WatermarkModalProps> = ({ open, onClose, onApply }) => {
  const [text, setText] = useState('CONFIDENTIAL 内部资料');
  const [fontName, setFontName] = useState('simhei');
  const [fontSize, setFontSize] = useState(36);
  const [color, setColor] = useState('#b41e1e');
  const [opacity, setOpacity] = useState(0.25);
  const [density, setDensity] = useState(2);
  const [applying, setApplying] = useState(false);

  if (!open) return null;

  const handleSubmit = async () => {
    if (!text.trim()) return;
    setApplying(true);
    try {
      await onApply({ text: text.trim(), fontName, fontSize, color, opacity, density });
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-md" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <IconStamp size={17} />
            <h3>添加水印设置</h3>
          </div>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <IconX size={16} />
          </button>
        </div>

        <div className="modal-body field-stack">
          <label className="field-stack-tight">
            <span className="field-label">水印文字</span>
            <input
              className="text-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label className="field-stack-tight">
              <span className="field-label">字体</span>
              <select
                className="select-input"
                value={fontName}
                onChange={(e) => setFontName(e.target.value)}
              >
                <option value="simhei">黑体</option>
                <option value="msyh">微软雅黑</option>
                <option value="simsun">宋体</option>
                <option value="kaiti">楷体</option>
                <option value="arial">Arial</option>
                <option value="times">Times New Roman</option>
              </select>
            </label>

            <label className="field-stack-tight">
              <span className="field-label">字号: {fontSize} pt</span>
              <input
                type="range"
                min={12}
                max={84}
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field-stack-tight">
              <span className="field-label">颜色</span>
              <div className="swatch-row">
                <input
                  type="color"
                  className="color-picker-mini"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
                {PRESET_COLORS.map((c) => (
                  <button
                    key={c}
                    className={`color-dot ${color === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setColor(c)}
                  />
                ))}
              </div>
            </div>

            <label className="field-stack-tight">
              <span className="field-label">透明度: {Math.round(opacity * 100)}%</span>
              <input
                type="range"
                min={5}
                max={100}
                value={Math.round(opacity * 100)}
                onChange={(e) => setOpacity(Number(e.target.value) / 100)}
              />
            </label>
          </div>

          <label className="field-stack-tight">
            <span className="field-label">平铺密度</span>
            <select
              className="select-input"
              value={density}
              onChange={(e) => setDensity(Number(e.target.value))}
            >
              <option value={1}>单条居中 (1×1)</option>
              <option value={2}>适中平铺 (2×2)</option>
              <option value={3}>密集平铺 (3×3)</option>
              <option value={4}>超密平铺 (4×4)</option>
            </select>
          </label>

          <div
            className="watermark-preview-box"
            style={{
              gridTemplateColumns: `repeat(${density}, 1fr)`,
              gridTemplateRows: `repeat(${density}, 1fr)`,
            }}
          >
            {Array.from({ length: density * density }).map((_, idx) => (
              <span
                key={idx}
                style={{
                  color,
                  opacity,
                  fontSize: Math.max(8, Math.min(20, fontSize * 0.35)),
                  transform: 'rotate(-35deg)',
                  whiteSpace: 'nowrap',
                  fontWeight: 600,
                }}
              >
                {text || '水印预览'}
              </span>
            ))}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button
            className="btn btn-primary"
            onClick={() => void handleSubmit()}
            disabled={applying || !text.trim()}
          >
            <IconCheck size={14} /> {applying ? '应用中…' : '应用水印'}
          </button>
        </div>
      </div>
    </div>
  );
};
