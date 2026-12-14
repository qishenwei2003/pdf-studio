import { useEffect, useState } from 'react';
import type { OutlineNode } from '../types/pdf';
import { SidebarTab, useDocumentStore } from '../store/documentStore';
import { useAnnotationStore } from '../store/annotationStore';
import { backend } from '../bridge/PdfJsBackend';
import { pdfEditor, type Annotation } from '../bridge/pdfEditor';
import { IconBookOpen, IconLayoutGrid, IconMessageSquare, IconSearch } from './Icons';

interface SidebarProps {
  onJump: (page: number) => void;
}

function OutlineTree({ nodes, onJump, depth = 0 }: { nodes: OutlineNode[]; onJump: (p: number) => void; depth?: number }) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  return (
    <ul className="outline-list">
      {nodes.map((n, i) => {
        const hasChildren = n.children.length > 0;
        const isCollapsed = collapsed.has(i);
        return (
          <li key={i}>
            <div className="outline-item" style={{ paddingLeft: 8 + depth * 14 }}>
              {hasChildren ? (
                <button
                  className="outline-toggle"
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (isCollapsed) next.delete(i);
                    else next.add(i);
                    setCollapsed(next);
                  }}
                >
                  {isCollapsed ? '▸' : '▾'}
                </button>
              ) : (
                <span className="outline-spacer" />
              )}
              <button
                className="outline-title"
                disabled={n.pageNumber == null}
                onClick={() => n.pageNumber && onJump(n.pageNumber)}
                title={n.title}
              >
                {n.title}
              </button>
              {n.pageNumber != null && <span className="outline-page">{n.pageNumber}</span>}
            </div>
            {hasChildren && !isCollapsed && <OutlineTree nodes={n.children} onJump={onJump} depth={depth + 1} />}
          </li>
        );
      })}
    </ul>
  );
}

const SUBTYPE_LABEL: Record<string, string> = {
  Highlight: '高亮',
  Underline: '下划线',
  Ink: '画笔',
  Text: '文本注释',
  Square: '矩形框',
};

export function Sidebar({ onJump }: SidebarProps) {
  const {
    sessions,
    activeId,
    sidebar,
    setSidebar,
    ensureOutline,
    query,
    setQuery,
    hits,
    searching,
    runSearch,
  } = useDocumentStore();
  const { editDocId, filePath, revision } = useAnnotationStore();

  const active = sessions.find((s) => s.docId === activeId) ?? null;
  const [thumbs, setThumbs] = useState<Map<number, string>>(new Map());
  const [annotsByPage, setAnnotsByPage] = useState<{ page: number; items: Annotation[] }[]>([]);

  useEffect(() => {
    if (sidebar === 'outline' && active && !active.outlineLoaded) {
      ensureOutline(active.docId);
    }
  }, [sidebar, active, ensureOutline]);

  // 缩略图按需异步渲染（前 40 页 + 当前页附近）
  useEffect(() => {
    if (sidebar !== 'thumbnails' || !active) {
      return;
    }
    let alive = true;
    const targetPages: number[] = [];
    const cur = active.currentPage;
    for (let p = Math.max(1, cur - 6); p <= Math.min(active.numPages, cur + 12); p++) {
      targetPages.push(p);
    }
    for (let p = 1; p <= Math.min(active.numPages, 30); p++) {
      if (!targetPages.includes(p)) targetPages.push(p);
    }

    (async () => {
      for (const p of targetPages) {
        if (!alive) return;
        if (thumbs.has(p)) continue;
        try {
          const { pngBase64 } = await backend.renderHiResPngBase64(active.docId, p, 0.22);
          if (!alive) return;
          setThumbs((prev) => new Map(prev).set(p, `data:image/png;base64,${pngBase64}`));
        } catch {
          /* ignore */
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [sidebar, active?.docId, active?.numPages, active?.currentPage]);

  useEffect(() => {
    setThumbs(new Map());
  }, [active?.docId]);

  useEffect(() => {
    if (sidebar !== 'annotations' || !active || (!editDocId && !filePath)) {
      if (sidebar === 'annotations') setAnnotsByPage([]);
      return;
    }
    let alive = true;
    (async () => {
      const grouped: { page: number; items: Annotation[] }[] = [];
      for (let p = 1; p <= Math.min(active.numPages, 100); p++) {
        try {
          const res = await pdfEditor.getAnnotations(editDocId ?? 'native', p, filePath);
          if (res.annotations.length > 0) {
            grouped.push({ page: p, items: res.annotations });
          }
        } catch {
          /* ignore */
        }
      }
      if (alive) setAnnotsByPage(grouped);
    })();
    return () => {
      alive = false;
    };
  }, [sidebar, active?.docId, active?.numPages, editDocId, filePath, revision]);

  if (!sidebar || !active) return null;

  const tabs: { id: SidebarTab; title: string; icon: React.ReactNode }[] = [
    { id: 'thumbnails', title: '页面缩略图', icon: <IconLayoutGrid size={15} /> },
    { id: 'outline', title: '文档大纲', icon: <IconBookOpen size={15} /> },
    { id: 'annotations', title: '批注汇总', icon: <IconMessageSquare size={15} /> },
    { id: 'search', title: '全文搜索', icon: <IconSearch size={15} /> },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-rail">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={`sidebar-rail-btn ${sidebar === t.id ? 'active' : ''}`}
            onClick={() => setSidebar(t.id)}
            title={t.title}
          >
            {t.icon}
          </button>
        ))}
      </div>

      <div className="sidebar-pane">
        <div className="sidebar-pane-header">
          <span>{tabs.find((t) => t.id === sidebar)?.title}</span>
          <button className="sidebar-close" onClick={() => setSidebar(null)} title="折叠侧边栏">
            ×
          </button>
        </div>

        <div className="sidebar-content">
          {sidebar === 'thumbnails' && (
            <div className="thumb-list">
              {Array.from({ length: active.numPages }, (_, i) => i + 1).map((p) => {
                const src = thumbs.get(p);
                return (
                  <button
                    key={p}
                    className={`thumb-card ${active.currentPage === p ? 'active' : ''}`}
                    onClick={() => onJump(p)}
                  >
                    <div className="thumb-img-wrap">
                      {src ? <img src={src} alt={`P${p}`} /> : <span className="thumb-num-ph">P{p}</span>}
                    </div>
                    <span className="thumb-caption">第 {p} 页</span>
                  </button>
                );
              })}
            </div>
          )}

          {sidebar === 'outline' &&
            (active.outline.length > 0 ? (
              <OutlineTree nodes={active.outline} onJump={onJump} />
            ) : (
              <div className="sidebar-empty">此文档暂无目录书签</div>
            ))}

          {sidebar === 'annotations' && (
            annotsByPage.length === 0 ? (
              <div className="sidebar-empty">暂无批注记录。可在上方“批注”标签页使用高亮、画笔或便签工具添加。</div>
            ) : (
              <div className="annot-summary-list">
                {annotsByPage.map((g) => (
                  <div key={g.page} className="annot-page-group">
                    <div className="annot-page-title">第 {g.page} 页 ({g.items.length})</div>
                    {g.items.map((item) => (
                      <button
                        key={item.id}
                        className="annot-summary-item"
                        onClick={() => onJump(g.page)}
                      >
                        <span className="annot-badge">{SUBTYPE_LABEL[item.subtype] ?? item.subtype}</span>
                        <span className="annot-text">{item.contents || '图形标注'}</span>
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )
          )}

          {sidebar === 'search' && (
            <div className="search-pane">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  runSearch();
                }}
                className="search-form"
              >
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="输入关键词回车搜索…"
                />
                <button type="submit" disabled={searching}>
                  {searching ? '…' : '查找'}
                </button>
              </form>
              <div className="search-status">
                {hits.length > 0 ? `共 ${hits.length} 处匹配` : query && !searching ? '未找到匹配内容' : ''}
              </div>
              <ul className="search-results">
                {hits.map((h, i) => (
                  <li key={i}>
                    <button onClick={() => onJump(h.pageNumber)}>
                      <span className="hit-page">第 {h.pageNumber} 页</span>
                      <span className="hit-snippet">{h.snippet}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
