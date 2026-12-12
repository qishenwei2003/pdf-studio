import React, { useState } from 'react';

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
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
    }}>
      <div style={{
        width: 440, background: '#252526', color: '#eee', border: '1px solid #444',
        borderRadius: 8, padding: 20, display: 'flex', flexDirection: 'column', gap: 14,
        boxShadow: '0 12px 32px rgba(0,0,0,0.5)', fontSize: 13,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 15 }}>添加水印设置</strong>
          <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#aaa', fontSize: 18, cursor: 'pointer' }}>×</button>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>水印文字</span>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            style={{ padding: '6px 8px', background: '#1e1e1e', color: '#fff', border: '1px solid #555', borderRadius: 4 }}
          />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span>字体</span>
            <select
              value={fontName}
              onChange={(e) => setFontName(e.target.value)}
              style={{ padding: '6px 8px', background: '#1e1e1e', color: '#fff', border: '1px solid #555', borderRadius: 4 }}
            >
              <option value="simhei">黑体</option>
              <option value="msyh">微软雅黑</option>
              <option value="simsun">宋体</option>
              <option value="kaiti">楷体</option>
              <option value="arial">Arial</option>
              <option value="times">Times New Roman</option>
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span>字号: {fontSize} pt</span>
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
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span>颜色</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} style={{ width: 28, height: 24, border: 'none', background: 'none', cursor: 'pointer' }} />
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  onClick={() => setColor(c)}
                  style={{
                    width: 18, height: 18, borderRadius: '50%', background: c,
                    border: color === c ? '2px solid #fff' : '1px solid #666', cursor: 'pointer',
                  }}
                />
              ))}
            </div>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span>透明度: {Math.round(opacity * 100)}%</span>
            <input
              type="range"
              min={5}
              max={100}
              value={Math.round(opacity * 100)}
              onChange={(e) => setOpacity(Number(e.target.value) / 100)}
            />
          </label>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span>平铺密度</span>
          <select
            value={density}
            onChange={(e) => setDensity(Number(e.target.value))}
            style={{ padding: '6px 8px', background: '#1e1e1e', color: '#fff', border: '1px solid #555', borderRadius: 4 }}
          >
            <option value={1}>单条居中 (1×1)</option>
            <option value={2}>适中平铺 (2×2)</option>
            <option value={3}>密集平铺 (3×3)</option>
            <option value={4}>超密平铺 (4×4)</option>
          </select>
        </label>

        <div style={{
          height: 90, background: '#fff', borderRadius: 4, overflow: 'hidden',
          display: 'grid',
          gridTemplateColumns: `repeat(${density}, 1fr)`,
          gridTemplateRows: `repeat(${density}, 1fr)`,
          placeItems: 'center',
        }}>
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

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button onClick={onClose} style={{ padding: '6px 14px', background: '#3c3c3c', color: '#fff', border: '1px solid #555', borderRadius: 4, cursor: 'pointer' }}>
            取消
          </button>
          <button
            onClick={() => void handleSubmit()}
            disabled={applying || !text.trim()}
            style={{ padding: '6px 16px', background: '#0e639c', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' }}
          >
            {applying ? '应用中…' : '应用水印'}
          </button>
        </div>
      </div>
    </div>
  );
};
