import React, { useEffect, useState } from 'react';
import { IconChevronLeft, IconChevronRight, IconZoomIn, IconZoomOut } from './Icons';

interface StatusBarProps {
  hasDoc: boolean;
  filePath: string | null;
  currentPage: number;
  numPages: number;
  zoom: number;
  fitMode: 'width' | 'page' | 'custom';
  toolLabel: string;
  onJump: (page: number) => void;
  onZoomChange: (zoom: number) => void;
  onFitModeChange: (mode: 'width' | 'page') => void;
}

const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

export const StatusBar: React.FC<StatusBarProps> = ({
  hasDoc,
  filePath,
  currentPage,
  numPages,
  zoom,
  fitMode,
  toolLabel,
  onJump,
  onZoomChange,
  onFitModeChange,
}) => {
  const [pageInput, setPageInput] = useState(String(currentPage));

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const submitPage = (e: React.FormEvent) => {
    e.preventDefault();
    const p = parseInt(pageInput, 10);
    if (!Number.isNaN(p) && numPages > 0) {
      onJump(Math.max(1, Math.min(numPages, p)));
    } else {
      setPageInput(String(currentPage));
    }
  };

  return (
    <footer className="statusbar">
      <div className="statusbar-left">
        <span className="status-pill">{toolLabel}</span>
        {hasDoc && filePath && (
          <span className="status-path" title={filePath}>
            {filePath}
          </span>
        )}
      </div>

      <div className="statusbar-center">
        <button
          className="status-icon-btn"
          disabled={!hasDoc || currentPage <= 1}
          onClick={() => onJump(currentPage - 1)}
          title="上一页"
        >
          <IconChevronLeft size={14} />
        </button>
        <form onSubmit={submitPage} className="status-page-form">
          <input
            className="status-page-input"
            value={hasDoc ? pageInput : '-'}
            disabled={!hasDoc}
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={submitPage}
            aria-label="当前页码"
          />
          <span className="status-page-total">/ {hasDoc ? numPages : 0}</span>
        </form>
        <button
          className="status-icon-btn"
          disabled={!hasDoc || currentPage >= numPages}
          onClick={() => onJump(currentPage + 1)}
          title="下一页"
        >
          <IconChevronRight size={14} />
        </button>
      </div>

      <div className="statusbar-right">
        <button
          className={`status-mode-btn ${fitMode === 'width' ? 'active' : ''}`}
          disabled={!hasDoc}
          onClick={() => onFitModeChange('width')}
        >
          适宽
        </button>
        <button
          className={`status-mode-btn ${fitMode === 'page' ? 'active' : ''}`}
          disabled={!hasDoc}
          onClick={() => onFitModeChange('page')}
        >
          整页
        </button>
        <button
          className="status-icon-btn"
          disabled={!hasDoc}
          onClick={() => onZoomChange(zoom / 1.15)}
          title="缩小"
        >
          <IconZoomOut size={14} />
        </button>
        <input
          type="range"
          min={25}
          max={400}
          step={5}
          disabled={!hasDoc}
          value={Math.round(zoom * 100)}
          onChange={(e) => onZoomChange(Number(e.target.value) / 100)}
          className="status-zoom-slider"
          aria-label="缩放滑块"
        />
        <button
          className="status-icon-btn"
          disabled={!hasDoc}
          onClick={() => onZoomChange(zoom * 1.15)}
          title="放大"
        >
          <IconZoomIn size={14} />
        </button>
        <select
          className="status-zoom-select"
          disabled={!hasDoc}
          value={ZOOM_PRESETS.includes(Number(zoom.toFixed(2))) ? zoom.toFixed(2) : 'custom'}
          onChange={(e) => {
            if (e.target.value !== 'custom') onZoomChange(Number(e.target.value));
          }}
        >
          <option value="custom" hidden>
            {Math.round(zoom * 100)}%
          </option>
          {ZOOM_PRESETS.map((z) => (
            <option key={z} value={z.toFixed(2)}>
              {Math.round(z * 100)}%
            </option>
          ))}
        </select>
      </div>
    </footer>
  );
};
