import React, { useState } from 'react';
import { RibbonTab, useAnnotationStore } from '../store/annotationStore';
import {
  IconBookOpen,
  IconChevronLeft,
  IconChevronRight,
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
  IconRotateCw,
  IconSave,
  IconScanText,
  IconScissors,
  IconSearch,
  IconShieldAlert,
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

interface MobileNavProps {
  hasDoc: boolean;
  docName: string;
  currentPage: number;
  numPages: number;
  zoom: number;
  canUndo: boolean;
  onOpen: () => void;
  onSave: () => void;
  onUndo: () => void;
  onSearch: () => void;
  onJump: (page: number) => void;
  onZoomChange: (z: number) => void;
  onToggleSidebarTab: (tab: 'thumbnails' | 'outline' | 'annotations') => void;
  onToggleFormPanel: () => void;
  onRotatePage: (deg: number) => void;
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

const ANNOT_COLORS = ['#ffd633', '#34d399', '#60a5fa', '#f87171', '#c084fc'];

export const MobileNav: React.FC<MobileNavProps> = ({
  hasDoc,
  docName,
  currentPage,
  numPages,
  zoom,
  canUndo,
  onOpen,
  onSave,
  onUndo,
  onSearch,
  onJump,
  onZoomChange,
  onToggleSidebarTab,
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
  const { tool, setTool, theme, toggleTheme, color, setColor } = useAnnotationStore();
  const [sheetTab, setSheetTab] = useState<RibbonTab | null>(null);

  const toggleTab = (tab: RibbonTab) => {
    setSheetTab((cur) => (cur === tab ? null : tab));
  };

  return (
    <>
      {/* 手机端顶部精简栏 */}
      <div className="mobile-topbar">
        <button className="mob-icon-btn" onClick={onOpen} title="打开 PDF">
          <IconFolderOpen size={18} />
        </button>

        <div className="mob-title-wrap">
          <span className="mob-doc-name">{hasDoc ? docName : 'PDF Studio'}</span>
          {hasDoc && (
            <span className="mob-page-badge">
              {currentPage}/{numPages}
            </span>
          )}
        </div>

        <div className="mob-top-actions">
          {hasDoc && (
            <>
              <button className="mob-icon-btn" disabled={!canUndo} onClick={onUndo} title="撤销">
                <IconUndo size={17} />
              </button>
              <button className="mob-icon-btn" onClick={onSearch} title="搜索">
                <IconSearch size={17} />
              </button>
              <button className="mob-icon-btn" onClick={onSave} title="保存">
                <IconSave size={17} />
              </button>
            </>
          )}
          <button className="mob-icon-btn" onClick={toggleTheme} title="切换主题">
            {theme === 'dark' ? <IconSun size={17} /> : <IconMoon size={17} />}
          </button>
        </div>
      </div>

      {/* 手机端底部滑出子工具条 */}
      {sheetTab && (
        <div className="mobile-sheet">
          <div className="mobile-sheet-header">
            <span>
              {sheetTab === 'home' && '阅读与导航'}
              {sheetTab === 'edit' && '内容编辑'}
              {sheetTab === 'comment' && '批注与画笔'}
              {sheetTab === 'page' && '页面管理'}
              {sheetTab === 'protect' && '保护、OCR 与转换'}
            </span>
            <button className="mob-sheet-close" onClick={() => setSheetTab(null)}>
              收起
            </button>
          </div>

          <div className="mobile-sheet-scroll">
            {sheetTab === 'home' && (
              <>
                <button className={`mob-chip ${tool === 'hand' ? 'active' : ''}`} onClick={() => setTool('hand')}>
                  <IconHand size={16} /> <span>抓手</span>
                </button>
                <button className={`mob-chip ${tool === 'select' ? 'active' : ''}`} onClick={() => setTool('select')}>
                  <IconMousePointer size={16} /> <span>选择</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc || currentPage <= 1} onClick={() => onJump(currentPage - 1)}>
                  <IconChevronLeft size={16} /> <span>上一页</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc || currentPage >= numPages} onClick={() => onJump(currentPage + 1)}>
                  <IconChevronRight size={16} /> <span>下一页</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => onZoomChange(zoom / 1.15)}>
                  <IconZoomOut size={16} /> <span>缩小</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => onZoomChange(zoom * 1.15)}>
                  <IconZoomIn size={16} /> <span>放大</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onToggleSidebarTab('thumbnails'); setSheetTab(null); }}>
                  <IconLayoutGrid size={16} /> <span>缩略图</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onToggleSidebarTab('outline'); setSheetTab(null); }}>
                  <IconBookOpen size={16} /> <span>大纲</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onExportPng(); setSheetTab(null); }}>
                  <IconDownload size={16} /> <span>存图</span>
                </button>
              </>
            )}

            {sheetTab === 'edit' && (
              <>
                <button className={`mob-chip ${tool === 'editText' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('editText'); setSheetTab(null); }}>
                  <IconType size={16} /> <span>点字改字</span>
                </button>
                <button className={`mob-chip ${tool === 'text' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('text'); setSheetTab(null); }}>
                  <IconMessageSquare size={16} /> <span>添文字</span>
                </button>
                <button className={`mob-chip ${tool === 'addImage' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('addImage'); setSheetTab(null); }}>
                  <IconImage size={16} /> <span>插图片</span>
                </button>
              </>
            )}

            {sheetTab === 'comment' && (
              <>
                <button className={`mob-chip ${tool === 'ink' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('ink'); setSheetTab(null); }}>
                  <IconPenTool size={16} /> <span>画笔</span>
                </button>
                <button className={`mob-chip ${tool === 'highlight' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('highlight'); setSheetTab(null); }}>
                  <IconHighlighter size={16} /> <span>高亮</span>
                </button>
                <button className={`mob-chip ${tool === 'underline' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('underline'); setSheetTab(null); }}>
                  <IconUnderline size={16} /> <span>下划线</span>
                </button>
                <button className={`mob-chip ${tool === 'square' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('square'); setSheetTab(null); }}>
                  <IconSquare size={16} /> <span>矩形框</span>
                </button>
                <button className={`mob-chip ${tool === 'text' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('text'); setSheetTab(null); }}>
                  <IconMessageSquare size={16} /> <span>便签</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onToggleSidebarTab('annotations'); setSheetTab(null); }}>
                  <IconBookOpen size={16} /> <span>批注列表</span>
                </button>
                <div className="swatch-row" style={{ paddingLeft: 6 }}>
                  {ANNOT_COLORS.map((c) => (
                    <button
                      key={c}
                      className={`color-dot ${color === c ? 'active' : ''}`}
                      style={{ background: c, width: 22, height: 22 }}
                      onClick={() => setColor(c)}
                    />
                  ))}
                </div>
              </>
            )}

            {sheetTab === 'page' && (
              <>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onOpenPageOrganizer(); setSheetTab(null); }}>
                  <IconLayoutGrid size={16} /> <span>组织器</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => onRotatePage(90)}>
                  <IconRotateCw size={16} /> <span>右转90°</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={onInsertBlankPage}>
                  <IconFilePlus size={16} /> <span>插空白页</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={onDeletePage}>
                  <IconTrash size={16} /> <span>删当前页</span>
                </button>
                <button className="mob-chip" onClick={() => { onMergePdfs(); setSheetTab(null); }}>
                  <IconLayers size={16} /> <span>合并PDF</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onOpenSplit(); setSheetTab(null); }}>
                  <IconScissors size={16} /> <span>拆分</span>
                </button>
              </>
            )}

            {sheetTab === 'protect' && (
              <>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onOpenSignature(); setSheetTab(null); }}>
                  <IconPenLine size={16} /> <span>手写签名</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onOpenWatermark(); setSheetTab(null); }}>
                  <IconStamp size={16} /> <span>加水印</span>
                </button>
                <button className={`mob-chip ${tool === 'redact' ? 'active' : ''}`} disabled={!hasDoc} onClick={() => { setTool('redact'); setSheetTab(null); }}>
                  <IconShieldAlert size={16} /> <span>密文涂黑</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onOpenEncrypt(); setSheetTab(null); }}>
                  <IconLock size={16} /> <span>加密</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onToggleFormPanel(); setSheetTab(null); }}>
                  <IconClipboardList size={16} /> <span>填表</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onRunPageOcr(); setSheetTab(null); }}>
                  <IconScanText size={16} /> <span>AI OCR</span>
                </button>
                <button className="mob-chip" disabled={!hasDoc} onClick={() => { onOpenConvert(); setSheetTab(null); }}>
                  <IconFileText size={16} /> <span>格式互转</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* 手机端底部 5 键主导航 */}
      <nav className="mobile-bottom-nav" aria-label="移动端主导航">
        <button className={sheetTab === 'home' ? 'active' : ''} onClick={() => toggleTab('home')}>
          <IconHand size={18} />
          <span>阅读</span>
        </button>
        <button className={sheetTab === 'edit' ? 'active' : ''} onClick={() => toggleTab('edit')}>
          <IconType size={18} />
          <span>编辑</span>
        </button>
        <button className={sheetTab === 'comment' ? 'active' : ''} onClick={() => toggleTab('comment')}>
          <IconPenTool size={18} />
          <span>批注</span>
        </button>
        <button className={sheetTab === 'page' ? 'active' : ''} onClick={() => toggleTab('page')}>
          <IconLayoutGrid size={18} />
          <span>页面</span>
        </button>
        <button className={sheetTab === 'protect' ? 'active' : ''} onClick={() => toggleTab('protect')}>
          <IconPenLine size={18} />
          <span>工具</span>
        </button>
      </nav>
    </>
  );
};
