import { useEffect, useState } from 'react';
import { useDocumentStore } from '../store/documentStore';

interface ToolbarProps {
  onOpen: () => void;
  onJump: (page: number) => void;
  currentPage: number;
  numPages: number;
  zoom: number;
}

export function Toolbar({ onOpen, onJump, currentPage, numPages, zoom }: ToolbarProps) {
  const { activeId, setZoom, setFitMode, sidebar, setSidebar } = useDocumentStore();
  const [pageInput, setPageInput] = useState(String(currentPage));

  // 同步外部页码变化
  useEffect(() => setPageInput(String(currentPage)), [currentPage]);

  const commitPage = () => {
    const p = parseInt(pageInput, 10);
    if (!isNaN(p) && p >= 1 && p <= numPages) onJump(p);
    else setPageInput(String(currentPage));
  };

  const changeZoom = (delta: number) => {
    if (activeId) setZoom(activeId, Math.round((zoom + delta) * 100) / 100);
  };

  return (
    <div className="toolbar">
      <button className="btn primary" onClick={onOpen}>打开 PDF</button>
      <div className="toolbar-sep" />
      <button
        className={`btn ${sidebar === 'outline' ? 'active' : ''}`}
        onClick={() => setSidebar(sidebar === 'outline' ? null : 'outline')}
      >大纲</button>
      <button
        className={`btn ${sidebar === 'search' ? 'active' : ''}`}
        onClick={() => setSidebar(sidebar === 'search' ? null : 'search')}
      >搜索</button>
      <div className="toolbar-sep" />
      <button className="btn" disabled={!activeId} onClick={() => onJump(currentPage - 1)}>‹ 上一页</button>
      <div className="page-indicator">
        <input
          value={pageInput}
          onChange={(e) => setPageInput(e.target.value)}
          onBlur={commitPage}
          onKeyDown={(e) => { if (e.key === 'Enter') commitPage(); }}
          disabled={!activeId}
        />
        <span>/ {numPages || '—'}</span>
      </div>
      <button className="btn" disabled={!activeId} onClick={() => onJump(currentPage + 1)}>下一页 ›</button>
      <div className="toolbar-sep" />
      <button className="btn" disabled={!activeId} onClick={() => activeId && setFitMode(activeId, 'width')}>适宽</button>
      <button className="btn" disabled={!activeId} onClick={() => activeId && setFitMode(activeId, 'page')}>适页</button>
      <button className="btn icon" disabled={!activeId} onClick={() => changeZoom(-0.25)}>−</button>
      <span className="zoom-label">{Math.round(zoom * 100)}%</span>
      <button className="btn icon" disabled={!activeId} onClick={() => changeZoom(0.25)}>+</button>
      <div className="toolbar-spacer" />
      <span className="phase-badge">Phase 1 · 阅读器</span>
    </div>
  );
}
