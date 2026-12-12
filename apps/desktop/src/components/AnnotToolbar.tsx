import { useAnnotationStore, type AnnotationTool } from '../store/annotationStore';

interface AnnotToolbarProps {
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onSave: () => void;
  onRotate: () => void;
  onDeletePage: () => void;
  onWatermark?: () => void;
  onMerge?: () => void;
  onSplit?: () => void;
  onFillForm?: () => void;
  saving: boolean;
}

const TOOLS: Array<{ key: AnnotationTool; label: string; icon: string; title: string }> = [
  { key: 'select', label: '选择', icon: '↖', title: '选择 / 浏览' },
  { key: 'highlight', label: '高亮', icon: '▨', title: '高亮文本' },
  { key: 'underline', label: '下划线', icon: '＿', title: '下划线' },
  { key: 'ink', label: '画笔', icon: '✎', title: '自由画笔' },
  { key: 'square', label: '矩形', icon: '▢', title: '矩形框' },
  { key: 'text', label: '注释', icon: '💬', title: '点击页面添加标准 PDF 注释' },
  { key: 'signature', label: '签名', icon: '✍', title: '点击页面添加电子签名印章' },
  { key: 'editText', label: '改文字', icon: 'T', title: '点击页面文字原地直接修改' },
  { key: 'addImage', label: '插图片', icon: '🖼', title: '点击页面插入图片（点击图片右上角可删除）' },
];

const COLORS = ['#ffd633', '#ff6b6b', '#4ade80', '#60a5fa', '#c084fc'];

export function AnnotToolbar({
  onUndo, onRedo, canUndo, canRedo, onSave, onRotate, onDeletePage,
  onWatermark, onMerge, onSplit, onFillForm, saving,
}: AnnotToolbarProps) {
  const {
    tool, setTool, color, setColor,
    editFontFamily, setEditFontFamily,
    editFontSize, setEditFontSize,
    editTextColor, setEditTextColor,
    editBold, setEditBold,
    editItalic, setEditItalic,
    editUnderline, setEditUnderline,
  } = useAnnotationStore();

  return (
    <div className="annot-toolbar">
      <span className="annot-group-label">批注</span>
      {TOOLS.map((t) => (
        <button
          key={t.key}
          className={`annot-tool ${tool === t.key ? 'active' : ''}`}
          title={t.title}
          onClick={() => setTool(t.key)}
        >
          <span className="annot-icon">{t.icon}</span>
          <span>{t.label}</span>
        </button>
      ))}
      <div className="toolbar-sep" />
      <div className="color-swatches">
        {COLORS.map((c) => (
          <button
            key={c}
            className={`color-swatch ${color === c ? 'active' : ''}`}
            style={{ background: c }}
            title={c}
            onClick={() => setColor(c)}
          />
        ))}
      </div>
      <div className="toolbar-sep" />
      <select
        value={editFontFamily}
        onChange={(e) => setEditFontFamily(e.target.value)}
        title="改文字 / 水印字体"
        style={{ background: '#2d2d2d', color: '#eee', border: '1px solid #444', borderRadius: 4, padding: '2px 4px', fontSize: 12 }}
      >
        <option value="auto">字体: 自动</option>
        <option value="simhei">黑体</option>
        <option value="msyh">微软雅黑</option>
        <option value="simsun">宋体</option>
        <option value="kaiti">楷体</option>
        <option value="arial">Arial</option>
        <option value="times">Times</option>
      </select>
      <select
        value={editFontSize}
        onChange={(e) => setEditFontSize(Number(e.target.value))}
        title="改文字字号"
        style={{ background: '#2d2d2d', color: '#eee', border: '1px solid #444', borderRadius: 4, padding: '2px 4px', fontSize: 12 }}
      >
        <option value={0}>字号: 自动</option>
        {[10, 12, 14, 16, 18, 22, 28, 36, 48].map((sz) => (
          <option key={sz} value={sz}>{sz} pt</option>
        ))}
      </select>
      <input
        type="color"
        value={editTextColor}
        onChange={(e) => setEditTextColor(e.target.value)}
        title="改文字字体颜色"
        style={{ width: 24, height: 22, padding: 0, border: '1px solid #444', borderRadius: 4, background: 'transparent', cursor: 'pointer' }}
      />
      <button
        className={`btn ${editBold ? 'active' : ''}`}
        onClick={() => setEditBold(!editBold)}
        title="加粗"
        style={{ fontWeight: 700, minWidth: 24, background: editBold ? '#0e639c' : undefined }}
      >
        B
      </button>
      <button
        className={`btn ${editItalic ? 'active' : ''}`}
        onClick={() => setEditItalic(!editItalic)}
        title="斜体"
        style={{ fontStyle: 'italic', minWidth: 24, background: editItalic ? '#0e639c' : undefined }}
      >
        I
      </button>
      <button
        className={`btn ${editUnderline ? 'active' : ''}`}
        onClick={() => setEditUnderline(!editUnderline)}
        title="下划线"
        style={{ textDecoration: 'underline', minWidth: 24, background: editUnderline ? '#0e639c' : undefined }}
      >
        U
      </button>
      <div className="toolbar-sep" />
      <button className="btn" onClick={onUndo} disabled={!canUndo} title="撤销 Ctrl+Z">↶ 撤销</button>
      <button className="btn" onClick={onRedo} disabled={!canRedo} title="重做 Ctrl+Y">↷ 重做</button>
      <div className="toolbar-sep" />
      <button className="btn" onClick={onRotate} title="顺时针旋转当前页 90°">⟳ 旋转页</button>
      <button className="btn" onClick={onDeletePage} title="删除当前页">× 删除页</button>
      <div className="toolbar-sep" />
      <button className="btn" onClick={onWatermark} title="为所有页面添加斜向文字水印">💧 水印</button>
      <button className="btn" onClick={onMerge} title="合并多个 PDF 文件">⧉ 合并</button>
      <button className="btn" onClick={onSplit} title="按页码范围拆分导出">✂ 拆分</button>
      <button className="btn" onClick={onFillForm} title="读取并填写 PDF 表单字段">☑ 填表单</button>
      <div className="toolbar-spacer" />
      <button className="btn primary" onClick={onSave} disabled={saving}>
        {saving ? '保存中…' : '保存 PDF'}
      </button>
    </div>
  );
}
