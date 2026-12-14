import React from 'react';
import { RibbonTab, useAnnotationStore } from '../store/annotationStore';
import {
  IconCheck,
  IconClipboardList,
  IconDownload,
  IconFilePlus,
  IconFileText,
  IconFolderOpen,
  IconHand,
  IconHighlighter,
  IconImage,
  IconLayers,
  IconLayoutGrid,
  IconLock,
  IconMessageSquare,
  IconMoon,
  IconMousePointer,
  IconPenLine,
  IconPenTool,
  IconRedo,
  IconRotateCcw,
  IconRotateCw,
  IconSave,
  IconScanText,
  IconScissors,
  IconSearch,
  IconShieldAlert,
  IconSidebar,
  IconSquare,
  IconStamp,
  IconSun,
  IconTrash,
  IconType,
  IconUnderline,
  IconUndo,
  IconZoomIn,
  IconZoomOut,
} from './Icons';

interface RibbonToolbarProps {
  hasDoc: boolean;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  fitMode: 'width' | 'page' | 'custom';
  sidebarOpen: boolean;
  formPanelOpen: boolean;
  onOpen: () => void;
  onSave: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomChange: (z: number) => void;
  onFitModeChange: (m: 'width' | 'page') => void;
  onToggleSidebar: () => void;
  onOpenSearch: () => void;
  onToggleFormPanel: () => void;
  onRotatePage: (deltaDeg: number) => void;
  onInsertBlankPage: () => void;
  onDeletePage: () => void;
  onOpenPageOrganizer: () => void;
  onMergePdfs: () => void;
  onOpenSplit: () => void;
  onOpenSignature: () => void;
  onOpenWatermark: () => void;
  onOpenEncrypt: () => void;
  onOpenConvert: () => void;
  onExportPng: () => void;
  onRunPageOcr: () => void;
}

const TABS: { id: RibbonTab; label: string }[] = [
  { id: 'home', label: '主页' },
  { id: 'edit', label: '编辑' },
  { id: 'comment', label: '批注' },
  { id: 'page', label: '页面' },
  { id: 'protect', label: '保护与工具' },
];

const ANNOT_COLORS = ['#ffd633', '#34d399', '#60a5fa', '#f87171', '#c084fc'];
const EDIT_TEXT_COLORS = ['#111111', '#1d4ed8', '#b91c1c', '#15803d', '#4b5563'];

export const RibbonToolbar: React.FC<RibbonToolbarProps> = ({
  hasDoc,
  canUndo,
  canRedo,
  zoom,
  fitMode,
  sidebarOpen,
  formPanelOpen,
  onOpen,
  onSave,
  onUndo,
  onRedo,
  onZoomChange,
  onFitModeChange,
  onToggleSidebar,
  onOpenSearch,
  onToggleFormPanel,
  onRotatePage,
  onInsertBlankPage,
  onDeletePage,
  onOpenPageOrganizer,
  onMergePdfs,
  onOpenSplit,
  onOpenSignature,
  onOpenWatermark,
  onOpenEncrypt,
  onOpenConvert,
  onExportPng,
  onRunPageOcr,
}) => {
  const {
    tool,
    setTool,
    activeRibbonTab,
    setActiveRibbonTab,
    theme,
    toggleTheme,
    color,
    setColor,
    editFontFamily,
    setEditFontFamily,
    editFontSize,
    setEditFontSize,
    editTextColor,
    setEditTextColor,
    editBold,
    setEditBold,
    editItalic,
    setEditItalic,
    editUnderline,
    setEditUnderline,
    pendingSignaturePng,
  } = useAnnotationStore();

  return (
    <div className="ribbon-wrapper">
      {/* 顶层主菜单栏 + 快速访问工具栏 */}
      <div className="ribbon-menubar">
        <div className="ribbon-brand">
          <span className="brand-badge">PDF</span>
          <span className="brand-name">PDF Studio</span>
        </div>

        <div className="quick-actions">
          <button className="ribbon-qbtn" onClick={onOpen} title="打开 PDF (Ctrl+O)">
            <IconFolderOpen size={15} />
            <span>打开</span>
          </button>
          <button className="ribbon-qbtn" disabled={!hasDoc} onClick={onSave} title="增量另存为 (Ctrl+S)">
            <IconSave size={15} />
            <span>保存</span>
          </button>
          <span className="ribbon-sep" />
          <button className="ribbon-qbtn icon-only" disabled={!canUndo} onClick={onUndo} title="撤销 (Ctrl+Z)">
            <IconUndo size={15} />
          </button>
          <button className="ribbon-qbtn icon-only" disabled={!canRedo} onClick={onRedo} title="重做 (Ctrl+Y)">
            <IconRedo size={15} />
          </button>
        </div>

        <nav className="ribbon-tabs" aria-label="功能区标签">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`ribbon-tab ${activeRibbonTab === t.id ? 'active' : ''}`}
              onClick={() => setActiveRibbonTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="ribbon-right-actions">
          <button
            className={`ribbon-qbtn ${formPanelOpen ? 'active' : ''}`}
            disabled={!hasDoc}
            onClick={onToggleFormPanel}
            title="AcroForm 交互式表单填写面板"
          >
            <IconClipboardList size={15} />
            <span>表单</span>
          </button>
          <button
            className="ribbon-qbtn icon-only"
            onClick={toggleTheme}
            title={theme === 'dark' ? '切换浅色商业外观' : '切换深色专业外观'}
          >
            {theme === 'dark' ? <IconSun size={15} /> : <IconMoon size={15} />}
          </button>
          <button
            className={`ribbon-qbtn icon-only ${sidebarOpen ? 'active' : ''}`}
            onClick={onToggleSidebar}
            title="显示/隐藏导航侧边栏"
          >
            <IconSidebar size={15} />
          </button>
        </div>
      </div>

      {/* 次级功能区工具带 */}
      <div className="ribbon-subbar">
        {activeRibbonTab === 'home' && (
          <>
            <div className="ribbon-group">
              <button
                className={`tool-pill ${tool === 'select' ? 'active' : ''}`}
                onClick={() => setTool('select')}
                title="选择工具（划词复制 / 选中对象）"
              >
                <IconMousePointer size={15} />
                <span>选择</span>
              </button>
              <button
                className={`tool-pill ${tool === 'hand' ? 'active' : ''}`}
                onClick={() => setTool('hand')}
                title="抓手漫游（按住拖拽页面）"
              >
                <IconHand size={15} />
                <span>抓手</span>
              </button>
            </div>

            <div className="ribbon-group">
              <button
                className={`tool-pill ${fitMode === 'width' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => onFitModeChange('width')}
              >
                <span>适宽</span>
              </button>
              <button
                className={`tool-pill ${fitMode === 'page' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => onFitModeChange('page')}
              >
                <span>整页</span>
              </button>
              <button
                className="tool-pill icon-only"
                disabled={!hasDoc}
                onClick={() => onZoomChange(zoom / 1.15)}
                title="缩小"
              >
                <IconZoomOut size={15} />
              </button>
              <button
                className="tool-pill icon-only"
                disabled={!hasDoc}
                onClick={() => onZoomChange(zoom * 1.15)}
                title="放大"
              >
                <IconZoomIn size={15} />
              </button>
            </div>

            <div className="ribbon-group">
              <button
                className="tool-pill"
                disabled={!hasDoc}
                onClick={() => onRotatePage(-90)}
                title="当前页逆时针旋转 90°"
              >
                <IconRotateCcw size={15} />
                <span>左转90°</span>
              </button>
              <button
                className="tool-pill"
                disabled={!hasDoc}
                onClick={() => onRotatePage(90)}
                title="当前页顺时针旋转 90°"
              >
                <IconRotateCw size={15} />
                <span>右转90°</span>
              </button>
            </div>

            <div className="ribbon-group">
              <button className="tool-pill" disabled={!hasDoc} onClick={onOpenSearch} title="全文搜索 (Ctrl+F)">
                <IconSearch size={15} />
                <span>搜索</span>
              </button>
              <button className="tool-pill" disabled={!hasDoc} onClick={onExportPng} title="导出当前页高清 PNG 图片">
                <IconDownload size={15} />
                <span>导出 PNG</span>
              </button>
            </div>
          </>
        )}

        {activeRibbonTab === 'edit' && (
          <>
            <div className="ribbon-group">
              <button
                className={`tool-pill ${tool === 'editText' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'editText' ? 'select' : 'editText')}
                title="点击任意文字块直接编辑（扫描件自动触发 AI OCR）"
              >
                <IconType size={15} />
                <span>编辑文字 (OCR)</span>
              </button>
              <button
                className={`tool-pill ${tool === 'text' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'text' ? 'select' : 'text')}
                title="在页面空白处添加新文本框"
              >
                <IconMessageSquare size={15} />
                <span>添加文字</span>
              </button>
              <button
                className={`tool-pill ${tool === 'addImage' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'addImage' ? 'select' : 'addImage')}
                title="点击页面选择本地图片并永久嵌入 PDF"
              >
                <IconImage size={15} />
                <span>插入图片</span>
              </button>
            </div>

            <div className="ribbon-group">
              <select
                className="ribbon-select"
                value={editFontFamily}
                onChange={(e) => setEditFontFamily(e.target.value)}
                title="字体"
              >
                <option value="auto">匹配原文</option>
                <option value="simsun">宋体</option>
                <option value="simhei">黑体</option>
                <option value="msyh">微软雅黑</option>
                <option value="kaiti">楷体</option>
                <option value="arial">Arial</option>
                <option value="times">Times New Roman</option>
              </select>

              <select
                className="ribbon-select compact"
                value={editFontSize}
                onChange={(e) => setEditFontSize(Number(e.target.value))}
                title="字号"
              >
                <option value={0}>自动</option>
                <option value={9}>9 pt</option>
                <option value={10}>10 pt</option>
                <option value={12}>12 pt</option>
                <option value={14}>14 pt</option>
                <option value={16}>16 pt</option>
                <option value={20}>20 pt</option>
                <option value={24}>24 pt</option>
                <option value={32}>32 pt</option>
              </select>

              <div className="swatch-row">
                {EDIT_TEXT_COLORS.map((c) => (
                  <button
                    key={c}
                    className={`color-dot ${editTextColor === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setEditTextColor(c)}
                    title={`文字颜色 ${c}`}
                  />
                ))}
                <input
                  type="color"
                  className="color-picker-mini"
                  value={editTextColor}
                  onChange={(e) => setEditTextColor(e.target.value)}
                  title="自定义文字颜色"
                />
              </div>

              <button
                className={`tool-pill fmt-btn ${editBold ? 'active' : ''}`}
                onClick={() => setEditBold(!editBold)}
                title="加粗"
              >
                <b>B</b>
              </button>
              <button
                className={`tool-pill fmt-btn ${editItalic ? 'active' : ''}`}
                onClick={() => setEditItalic(!editItalic)}
                title="斜体"
              >
                <i>I</i>
              </button>
              <button
                className={`tool-pill fmt-btn ${editUnderline ? 'active' : ''}`}
                onClick={() => setEditUnderline(!editUnderline)}
                title="下划线"
              >
                <u>U</u>
              </button>
            </div>
          </>
        )}

        {activeRibbonTab === 'comment' && (
          <>
            <div className="ribbon-group">
              <button
                className={`tool-pill ${tool === 'highlight' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'highlight' ? 'select' : 'highlight')}
              >
                <IconHighlighter size={15} />
                <span>高亮</span>
              </button>
              <button
                className={`tool-pill ${tool === 'underline' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'underline' ? 'select' : 'underline')}
              >
                <IconUnderline size={15} />
                <span>下划线</span>
              </button>
              <button
                className={`tool-pill ${tool === 'ink' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'ink' ? 'select' : 'ink')}
              >
                <IconPenTool size={15} />
                <span>自由画笔</span>
              </button>
              <button
                className={`tool-pill ${tool === 'square' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'square' ? 'select' : 'square')}
              >
                <IconSquare size={15} />
                <span>矩形框</span>
              </button>
              <button
                className={`tool-pill ${tool === 'text' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'text' ? 'select' : 'text')}
              >
                <IconMessageSquare size={15} />
                <span>文本注释</span>
              </button>
            </div>

            <div className="ribbon-group">
              <span className="ribbon-label">批注色</span>
              <div className="swatch-row">
                {ANNOT_COLORS.map((c) => (
                  <button
                    key={c}
                    className={`color-dot ${color === c ? 'active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setColor(c)}
                  />
                ))}
                <input
                  type="color"
                  className="color-picker-mini"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </div>
            </div>
          </>
        )}

        {activeRibbonTab === 'page' && (
          <>
            <div className="ribbon-group">
              <button className="tool-pill primary-soft" disabled={!hasDoc} onClick={onOpenPageOrganizer}>
                <IconLayoutGrid size={15} />
                <span>页面缩略图组织器</span>
              </button>
              <button className="tool-pill" disabled={!hasDoc} onClick={() => onRotatePage(-90)}>
                <IconRotateCcw size={15} />
                <span>逆时针旋转 90°</span>
              </button>
              <button className="tool-pill" disabled={!hasDoc} onClick={() => onRotatePage(90)}>
                <IconRotateCw size={15} />
                <span>顺时针旋转 90°</span>
              </button>
            </div>

            <div className="ribbon-group">
              <button className="tool-pill" disabled={!hasDoc} onClick={onInsertBlankPage}>
                <IconFilePlus size={15} />
                <span>插入 A4 空白页</span>
              </button>
              <button className="tool-pill danger-text" disabled={!hasDoc} onClick={onDeletePage}>
                <IconTrash size={15} />
                <span>删除当前页</span>
              </button>
            </div>

            <div className="ribbon-group">
              <button className="tool-pill" onClick={onMergePdfs}>
                <IconLayers size={15} />
                <span>合并多个 PDF</span>
              </button>
              <button className="tool-pill" disabled={!hasDoc} onClick={onOpenSplit}>
                <IconScissors size={15} />
                <span>拆分提取页面</span>
              </button>
            </div>
          </>
        )}

        {activeRibbonTab === 'protect' && (
          <>
            <div className="ribbon-group">
              <button
                className={`tool-pill ${tool === 'signature' ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={onOpenSignature}
              >
                <IconPenLine size={15} />
                <span>{pendingSignaturePng ? '点击页面放置签名' : '电子手写签名'}</span>
                {pendingSignaturePng && <IconCheck size={13} />}
              </button>
              <button className="tool-pill" disabled={!hasDoc} onClick={onOpenWatermark}>
                <IconStamp size={15} />
                <span>添加水印</span>
              </button>
              <button
                className={`tool-pill ${tool === 'redact' ? 'active danger-active' : ''}`}
                disabled={!hasDoc}
                onClick={() => setTool(tool === 'redact' ? 'select' : 'redact')}
                title="拖拽框选敏感信息区域，永久涂黑并移除底层内容"
              >
                <IconShieldAlert size={15} />
                <span>永久密文涂黑</span>
              </button>
              <button className="tool-pill" disabled={!hasDoc} onClick={onOpenEncrypt}>
                <IconLock size={15} />
                <span>AES-256 加密</span>
              </button>
            </div>

            <div className="ribbon-group">
              <button
                className={`tool-pill ${formPanelOpen ? 'active' : ''}`}
                disabled={!hasDoc}
                onClick={onToggleFormPanel}
              >
                <IconClipboardList size={15} />
                <span>填写表单域</span>
              </button>
              <button className="tool-pill" disabled={!hasDoc} onClick={onRunPageOcr}>
                <IconScanText size={15} />
                <span>AI OCR 识别本页</span>
              </button>
              <button className="tool-pill" onClick={onOpenConvert}>
                <IconFileText size={15} />
                <span>格式互转</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
