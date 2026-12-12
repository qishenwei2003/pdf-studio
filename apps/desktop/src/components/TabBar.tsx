import { useDocumentStore } from '../store/documentStore';

export function TabBar() {
  const { sessions, activeId, setActive, closeDoc } = useDocumentStore();
  if (sessions.length === 0) return null;
  return (
    <div className="tabbar">
      {sessions.map((s) => (
        <div
          key={s.docId}
          className={`tab ${s.docId === activeId ? 'active' : ''}`}
          onClick={() => setActive(s.docId)}
        >
          <span className="tab-name" title={s.name}>{s.name}</span>
          <button
            className="tab-close"
            onClick={(e) => { e.stopPropagation(); void closeDoc(s.docId); }}
            title="关闭"
          >×</button>
        </div>
      ))}
    </div>
  );
}
