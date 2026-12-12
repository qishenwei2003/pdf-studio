import { useState } from 'react';
import { useDocumentStore } from '../store/documentStore';
import type { OutlineNode } from '../types/pdf';

interface SidebarProps {
  onJump: (page: number) => void;
}

function OutlineTree({ nodes, onJump, depth = 0 }: { nodes: OutlineNode[]; onJump: (p: number) => void; depth?: number }) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  return (
    <ul className="outline-tree" style={{ paddingLeft: depth === 0 ? 0 : 14 }}>
      {nodes.map((node, i) => {
        const key = depth * 1000 + i;
        const hasChildren = node.children.length > 0;
        return (
          <li key={key}>
            <div className="outline-row" style={{ paddingLeft: depth * 6 }}>
              {hasChildren ? (
                <button
                  className="outline-toggle"
                  onClick={() => setCollapsed((s) => {
                    const n = new Set(s);
                    if (n.has(key)) n.delete(key); else n.add(key);
                    return n;
                  })}
                >{collapsed.has(key) ? '▸' : '▾'}</button>
              ) : <span className="outline-spacer" />}
              <button
                className="outline-title"
                title={node.title}
                onClick={() => node.pageNumber && onJump(node.pageNumber)}
              >{node.title}</button>
              {node.pageNumber && <span className="outline-page">{node.pageNumber}</span>}
            </div>
            {hasChildren && !collapsed.has(key) && (
              <OutlineTree nodes={node.children} onJump={onJump} depth={depth + 1} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Sidebar({ onJump }: SidebarProps) {
  const {
    sidebar, setSidebar, sessions, activeId, query, setQuery, runSearch,
    hits, searching, ensureOutline,
  } = useDocumentStore();
  const session = sessions.find((s) => s.docId === activeId);

  if (!session) return null;

  if (sidebar === 'outline' && !session.outlineLoaded) {
    void ensureOutline(session.docId);
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-tabs">
        <button
          className={sidebar === 'outline' ? 'active' : ''}
          onClick={() => setSidebar('outline')}
        >大纲</button>
        <button
          className={sidebar === 'search' ? 'active' : ''}
          onClick={() => setSidebar('search')}
        >搜索</button>
        <button className="sidebar-close" onClick={() => setSidebar(null)} title="收起">×</button>
      </div>

      {sidebar === 'outline' && (
        <div className="sidebar-body">
          {session.outlineLoaded && session.outline.length === 0 ? (
            <div className="sidebar-empty">该文档无目录大纲</div>
          ) : (
            <OutlineTree nodes={session.outline} onJump={onJump} />
          )}
        </div>
      )}

      {sidebar === 'search' && (
        <div className="sidebar-body">
          <div className="search-box">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(); }}
              placeholder="全文搜索…"
              autoFocus
            />
            <button onClick={() => void runSearch()} disabled={searching}>
              {searching ? '…' : '搜索'}
            </button>
          </div>
          <div className="search-meta">
            {hits.length > 0 ? `找到 ${hits.length} 处${hits.length >= 500 ? '（已截断）' : ''}` : ''}
          </div>
          <div className="search-results">
            {hits.map((h, i) => (
              <button key={i} className="search-hit" onClick={() => onJump(h.pageNumber)}>
                <span className="hit-page">第 {h.pageNumber} 页</span>
                <span className="hit-snippet">{h.snippet}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
