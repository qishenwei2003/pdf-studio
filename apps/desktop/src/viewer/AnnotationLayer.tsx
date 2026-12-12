import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { PageSize } from '../types/pdf';
import { backend, PdfJsBackend } from '../bridge/PdfJsBackend';
import { pdfEditor, type Annotation } from '../bridge/pdfEditor';
import { isTauri } from '../bridge/tauri';
import { getCommandStack } from '../store/commandStack';
import { hexToPdfColor, useAnnotationStore, type AnnotationTool } from '../store/annotationStore';

interface AnnotationLayerProps {
  docId: string;
  pageNumber: number;
  pageSize: PageSize;
  scale: number;
  tool: AnnotationTool;
  color: string;
  revision: number;
  onMutated: () => void;
}

interface Point { x: number; y: number }

/**
 * 批注交互层（方案 3.3 双层渲染）：
 * - 交互中仅在 SVG 层实时绘制草稿
 * - 鼠标抬起后提交 Command，由 sidecar 写入标准 PDF Annotation
 * - 批注重载后用 PDF 中的坐标渲染
 */
export function AnnotationLayer({
  docId, pageNumber, pageSize, scale, tool, color, revision, onMutated,
}: AnnotationLayerProps) {
  const editDocId = useAnnotationStore((s) => s.editDocId);
  const filePath = useAnnotationStore((s) => s.filePath);
  const editFontFamily = useAnnotationStore((s) => s.editFontFamily);
  const editFontSize = useAnnotationStore((s) => s.editFontSize);
  const editTextColor = useAnnotationStore((s) => s.editTextColor);
  const editBold = useAnnotationStore((s) => s.editBold);
  const editItalic = useAnnotationStore((s) => s.editItalic);
  const editUnderline = useAnnotationStore((s) => s.editUnderline);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [draft, setDraft] = useState<{ kind: string; rect?: number[]; points?: Point[] } | null>(null);
  const drawing = useRef(false);
  const start = useRef<Point>({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement>(null);

  const w = pageSize.width * scale;
  const h = pageSize.height * scale;

  const loadAnnotations = useCallback(async () => {
    if (!editDocId) return;
    try {
      const r = await pdfEditor.getAnnotations(editDocId, pageNumber);
      setAnnotations(r.annotations);
    } catch (e) {
      console.error('[AnnotationLayer] 加载批注失败', e);
    }
  }, [editDocId, pageNumber]);

  useEffect(() => { void loadAnnotations(); }, [loadAnnotations, revision]);

  const [inlineTexts, setInlineTexts] = useState<{ id: string; x: number; y: number; text: string }[]>([]);
  const [inlineImages, setInlineImages] = useState<{ id: string; x: number; y: number; w: number; h: number; src: string }[]>([]);
  const [editableRuns, setEditableRuns] = useState<{
    id: string;
    str: string;
    pdfX: number;
    pdfY: number;
    pdfW: number;
    pdfH: number;
    fontSize: number;
    cssX: number;
    cssY: number;
    cssW: number;
    cssH: number;
  }[]>([]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<{
    id?: string;
    run?: { pdfX: number; pdfY: number; pdfW: number; pdfH: number; fontSize: number };
    x: number;
    y: number;
    w?: number;
    h?: number;
    fontSize?: number;
    originalValue?: string;
    value: string;
  } | null>(null);

  useEffect(() => {
    if (tool !== 'editText') {
      setEditableRuns([]);
      return;
    }
    let cancelled = false;
    void (backend as PdfJsBackend).getViewportTextRuns(docId, pageNumber).then(async (items) => {
      if (cancelled) return;
      const mapped = items.map((it, idx) => ({ id: `${pageNumber}-${idx}`, ...it }));
      if (mapped.length >= 3) {
        setEditableRuns(mapped);
        return;
      }
      // 扫描件或文本极少页面：自动运行内置跨平台 PP-OCR 识别
      if (isTauri()) {
        const hi = await (backend as PdfJsBackend).renderHiResPngBase64(docId, pageNumber, 3.0);
        if (cancelled) return;
        const boxes = await invoke<{ x: number; y: number; w: number; h: number; text: string }[]>('native_ocr_png', {
          pngBase64: hi.pngBase64,
        });
        if (cancelled) return;
        const sx = hi.pageWidth / hi.imgWidth;
        const sy = hi.pageHeight / hi.imgHeight;
        const ocrRuns = boxes.map((b, idx) => {
          const cssX = b.x * sx;
          const cssY = b.y * sy;
          const cssW = b.w * sx;
          const cssH = b.h * sy;
          return {
            id: `ocr-${pageNumber}-${idx}`,
            str: b.text,
            pdfX: cssX,
            pdfY: pageSize.height - (cssY + cssH),
            pdfW: cssW,
            pdfH: cssH,
            fontSize: Math.max(8, cssH * 0.85),
            cssX,
            cssY,
            cssW,
            cssH,
          };
        });
        setEditableRuns(ocrRuns.length > 0 ? ocrRuns : mapped);
      } else {
        setEditableRuns(mapped);
      }
    }).catch((err) => {
      console.error('[editText] 识别失败:', err);
    });
    return () => { cancelled = true; };
  }, [tool, docId, pageNumber, pageSize.width, pageSize.height, revision]);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImgPos = useRef<{ x: number; y: number } | null>(null);

  const toSvg = (e: React.MouseEvent): Point => {
    const rect = svgRef.current!.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / scale,
      y: (e.clientY - rect.top) / scale,
    };
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (tool === 'select') return;
    e.stopPropagation();
    const p = toSvg(e);
    if (tool === 'editText') {
      return;
    }
    if (tool === 'signature') {
      e.preventDefault();
      const signer = window.prompt('请输入电子签名人姓名：', 'Qiwei');
      if (!signer || !signer.trim()) return;
      if (isTauri() && filePath) {
        const pdfY = Math.max(20, pageSize.height - p.y - 22);
        void invoke('native_add_signature', {
          path: filePath,
          page: pageNumber,
          x: p.x,
          y: pdfY,
          signer: signer.trim(),
        }).then(() => {
          window.dispatchEvent(new CustomEvent('pdf-content-updated', { detail: { path: filePath } }));
          onMutated();
        });
      }
      return;
    }
    if (tool === 'text') {
      e.preventDefault();
      const noteText = window.prompt('请输入注释内容：', '批注');
      if (!noteText || !noteText.trim()) return;
      if (isTauri() && filePath) {
        const pdfY = Math.max(20, pageSize.height - p.y);
        void invoke('native_add_comment', {
          path: filePath,
          page: pageNumber,
          x: p.x,
          y: pdfY,
          text: noteText.trim(),
        }).then(() => {
          window.dispatchEvent(new CustomEvent('pdf-content-updated', { detail: { path: filePath } }));
          onMutated();
        });
        return;
      }
    }
    if (tool === 'addImage') {
      pendingImgPos.current = { x: p.x, y: p.y };
      imgInputRef.current?.click();
      return;
    }
    if (!editDocId) return;
    start.current = p;
    drawing.current = true;
    if (tool === 'ink') setDraft({ kind: 'ink', points: [p] });
    else setDraft({ kind: tool, rect: [p.x, p.y, p.x, p.y] });
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!drawing.current) return;
    const p = toSvg(e);
    if (tool === 'ink') {
      setDraft((d) => d && d.points ? { ...d, points: [...d.points, p] } : d);
    } else {
      setDraft({ kind: tool, rect: [start.current.x, start.current.y, p.x, p.y] });
    }
  };

  const onMouseUp = async () => {
    if (!drawing.current || !editDocId) return;
    drawing.current = false;
    const d = draft;
    setDraft(null);
    if (!d) return;

    // CSS 坐标（左上原点）转 PDF User Space（左下原点）
    const toPdfRect = (r: number[]) => [
      Math.min(r[0], r[2]),
      pageSize.height - Math.max(r[1], r[3]),
      Math.max(r[0], r[2]),
      pageSize.height - Math.min(r[1], r[3]),
    ];

    let annot: Record<string, unknown>;
    let rect: number[];

    if (tool === 'ink' && d.points) {
      rect = toPdfRect([
        Math.min(...d.points.map((p) => p.x)), Math.min(...d.points.map((p) => p.y)),
        Math.max(...d.points.map((p) => p.x)), Math.max(...d.points.map((p) => p.y)),
      ]);
      annot = {
        subtype: 'Ink', rect,
        inkList: [d.points.map((p) => [p.x, pageSize.height - p.y])],
        color: hexToPdfColor(color), width: 2,
      };
    } else if (d.rect) {
      rect = toPdfRect(d.rect);
      if (tool === 'square') {
        annot = { subtype: 'Square', rect, color: hexToPdfColor(color), opacity: 0.15 };
      } else if (tool === 'text') {
        // 便签：小图标放在点击处，弹出输入内容
        const noteText = window.prompt('请输入便签内容：', '便签');
        if (noteText === null || !noteText.trim()) return;
        const r = toPdfRect([start.current.x, start.current.y, start.current.x + 20, start.current.y + 20]);
        annot = { subtype: 'Text', rect: r, contents: noteText.trim(), color: hexToPdfColor(color), icon: 'Comment' };
        rect = r;
      } else {
        annot = {
          subtype: tool === 'underline' ? 'Underline' : 'Highlight',
          rect, color: hexToPdfColor(color),
          opacity: tool === 'highlight' ? 0.45 : 1,
          quadPoints: [
            rect[0], rect[3], rect[2], rect[3],
            rect[0], rect[1], rect[2], rect[1],
          ],
        };
      }
    } else return;

    const annotationId = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const payload = { ...annot, id: annotationId, page: pageNumber };
    const stack = getCommandStack(docId);

    await stack.execute({
      type: 'add_annotation',
      payload,
      timestamp: Date.now(),
      do: async () => { await pdfEditor.addAnnotation(editDocId, pageNumber, { ...annot, id: annotationId } as Parameters<typeof pdfEditor.addAnnotation>[2]); },
      undo: async () => { await pdfEditor.removeAnnotation(editDocId, pageNumber, annotationId); },
    });

    onMutated();
  };

  const renderStored = (a: Annotation) => {
    const [x1, y1, x2, y2] = a.rect;
    const sx = x1 * scale;
    const sy = (pageSize.height - y2) * scale;
    const sw = (x2 - x1) * scale;
    const sh = (y2 - y1) * scale;
    const fill = `rgba(${a.color.map((c) => Math.round(c * 255)).join(',')},${a.subtype === 'Highlight' ? 0.4 : 0.15})`;
    const stroke = `rgb(${a.color.map((c) => Math.round(c * 255)).join(',')})`;
    if (a.subtype === 'Ink') {
      if (!a.inkList || a.inkList.length === 0) return null;
      return (
        <g key={a.id} pointerEvents="none">
          {a.inkList.map((pts, idx) => {
            if (pts.length < 2) return null;
            const d = pts
              .map(([px, py], i) => `${i === 0 ? 'M' : 'L'}${(px * scale).toFixed(1)},${((pageSize.height - py) * scale).toFixed(1)}`)
              .join(' ');
            return <path key={idx} d={d} stroke={stroke} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
          })}
        </g>
      );
    }
    if (a.subtype === 'Highlight' || a.subtype === 'Square') {
      return <rect key={a.id} x={sx} y={sy} width={sw} height={sh} fill={fill} stroke={stroke} strokeWidth={1} pointerEvents="none" />;
    }
    if (a.subtype === 'Underline') {
      return <line key={a.id} x1={sx} y1={sy + sh} x2={sx + sw} y2={sy + sh} stroke={stroke} strokeWidth={2} pointerEvents="none" />;
    }
    if (a.subtype === 'Text') {
      return (
        <g key={a.id}>
          <rect x={sx} y={sy} width={Math.max(sw, 16)} height={Math.max(sh, 16)} fill="rgba(255,210,0,0.7)" stroke="#b8860b" strokeWidth={1} />
          {a.contents && <title>{a.contents}</title>}
        </g>
      );
    }
    return null;
  };

  const commitInlineText = () => {
    if (!editingText) return;
    const val = editingText.value;
    if (editingText.run && editingText.originalValue === val) {
      setEditingText(null);
      return;
    }
    if (editingText.run && isTauri() && filePath) {
      const targetPath = filePath;
      const r = editingText.run;
      const appliedSize = editFontSize > 0 ? editFontSize : r.fontSize;
      void invoke('native_replace_text_rect', {
        path: targetPath,
        page: pageNumber,
        x: r.pdfX,
        y: r.pdfY,
        w: r.pdfW,
        h: r.pdfH,
        fontSize: appliedSize,
        fontName: editFontFamily,
        color: editTextColor,
        bold: editBold,
        italic: editItalic,
        underline: editUnderline,
        text: val,
      })
        .then(() => {
          window.dispatchEvent(new CustomEvent('pdf-content-updated', { detail: { path: targetPath } }));
          onMutated();
        })
        .catch((err) => {
          alert(`修改 PDF 原文字失败: ${String(err)}`);
        });
      setEditingText(null);
      return;
    }
    const trimmed = val.trim();
    if (trimmed) {
      if (editingText.id) {
        setInlineTexts((prev) => prev.map((t) => (t.id === editingText.id ? { ...t, text: trimmed } : t)));
      } else {
        setInlineTexts((prev) => [...prev, { id: `txt-${Date.now()}`, x: editingText.x, y: editingText.y, text: trimmed }]);
      }
    }
    setEditingText(null);
  };

  const handleImagePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const pos = pendingImgPos.current;
    if (!file || !pos) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setInlineImages((prev) => [
          ...prev,
          { id: `img-${Date.now()}`, x: pos.x, y: pos.y, w: 140, h: 100, src: reader.result as string },
        ]);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div style={{ position: 'absolute', top: 0, left: 0, width: w, height: h, pointerEvents: 'none', zIndex: 30 }}>
      <input ref={imgInputRef} type="file" accept="image/*" hidden onChange={handleImagePicked} />
      <svg
        ref={svgRef}
        className="annotation-layer"
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        style={{
          position: 'absolute', top: 0, left: 0,
          cursor: tool === 'select' ? 'default' : tool === 'editText' ? 'text' : 'crosshair',
          pointerEvents: tool === 'select' ? 'none' : 'all',
        }}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        onMouseUp={() => void onMouseUp()}
        onClick={(e) => {
          if (tool !== 'editText') return;
          e.stopPropagation();
          const p = toSvg(e);
          const hit = editableRuns.find(
            (r) => p.x >= r.cssX - 4 && p.x <= r.cssX + r.cssW + 4 && p.y >= r.cssY - 4 && p.y <= r.cssY + r.cssH + 4
          );
          if (hit) {
            setEditingText({
              run: { pdfX: hit.pdfX, pdfY: hit.pdfY, pdfW: hit.pdfW, pdfH: hit.pdfH, fontSize: hit.fontSize },
              x: hit.cssX,
              y: hit.cssY,
              w: hit.cssW,
              h: hit.cssH,
              fontSize: hit.fontSize,
              originalValue: hit.str,
              value: hit.str,
            });
          } else {
            setEditingText({ x: p.x, y: p.y - 10, fontSize: 12, value: '' });
          }
        }}
      >
        {annotations.map(renderStored)}
        {tool === 'editText' && editableRuns.map((r) => (
          <rect
            key={r.id}
            x={r.cssX * scale}
            y={r.cssY * scale}
            width={r.cssW * scale}
            height={r.cssH * scale}
            fill={hoveredId === r.id ? 'rgba(14, 99, 156, 0.10)' : 'transparent'}
            stroke={hoveredId === r.id ? '#0e639c' : 'rgba(14, 99, 156, 0.22)'}
            strokeDasharray="2 2"
            strokeWidth={1}
            style={{ cursor: 'text', pointerEvents: 'all' }}
            onMouseEnter={() => setHoveredId(r.id)}
            onMouseLeave={() => setHoveredId((cur) => (cur === r.id ? null : cur))}
            onMouseDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => {
              ev.stopPropagation();
              setEditingText({
                run: { pdfX: r.pdfX, pdfY: r.pdfY, pdfW: r.pdfW, pdfH: r.pdfH, fontSize: r.fontSize },
                x: r.cssX,
                y: r.cssY,
                w: r.cssW,
                h: r.cssH,
                fontSize: r.fontSize,
                originalValue: r.str,
                value: r.str,
              });
            }}
          />
        ))}
        {inlineTexts.map((t) => (
          <g key={t.id} style={{ pointerEvents: 'all', cursor: 'pointer' }} onClick={(ev) => { ev.stopPropagation(); setEditingText({ id: t.id, x: t.x, y: t.y, value: t.text }); }}>
            <rect x={t.x * scale - 2} y={t.y * scale - 14} width={Math.max(40, t.text.length * 13)} height={20} fill="rgba(255,255,255,0.92)" stroke="#0e639c" strokeDasharray="2 2" />
            <text x={t.x * scale} y={t.y * scale} fontSize={14 * scale} fill="#111">{t.text}</text>
          </g>
        ))}
        {inlineImages.map((img) => (
          <g key={img.id} style={{ pointerEvents: 'all' }}>
            <image href={img.src} x={img.x * scale} y={img.y * scale} width={img.w * scale} height={img.h * scale} preserveAspectRatio="none" />
            <g style={{ cursor: 'pointer' }} onClick={(ev) => { ev.stopPropagation(); setInlineImages((prev) => prev.filter((x) => x.id !== img.id)); }}>
              <circle cx={(img.x + img.w) * scale} cy={img.y * scale} r={9} fill="#e53935" />
              <text x={(img.x + img.w) * scale - 3.5} y={img.y * scale + 3.5} fontSize={11} fill="#fff">×</text>
            </g>
          </g>
        ))}
      {draft && draft.rect && (
        <rect
          x={Math.min(draft.rect[0], draft.rect[2]) * scale}
          y={Math.min(draft.rect[1], draft.rect[3]) * scale}
          width={Math.abs(draft.rect[2] - draft.rect[0]) * scale}
          height={Math.abs(draft.rect[3] - draft.rect[1]) * scale}
          fill="rgba(255,214,51,0.35)"
          stroke="#d97706"
          strokeWidth={1.5}
          strokeDasharray="4 2"
          pointerEvents="none"
        />
      )}
      {draft && draft.points && draft.points.length > 1 && (
        <polyline
          points={draft.points.map((p) => `${p.x * scale},${p.y * scale}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={2}
          pointerEvents="none"
        />
      )}
    </svg>
    {editingText && (
      <input
        autoFocus
        value={editingText.value}
        onChange={(e) => setEditingText({ ...editingText, value: e.target.value })}
        onBlur={commitInlineText}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commitInlineText();
          if (e.key === 'Escape') setEditingText(null);
        }}
        style={{
          position: 'absolute',
          left: editingText.x * scale,
          top: Math.max(0, editingText.y * scale - 2),
          width: Math.max((editingText.w ?? 140) * scale + 24, editingText.value.length * (editingText.fontSize ?? 12) * scale * 0.9),
          height: Math.max(18, (editingText.h ?? 18) * scale + 2),
          fontSize: (editFontSize > 0 ? editFontSize : (editingText.fontSize ?? 12)) * scale,
          lineHeight: 1.1,
          fontFamily:
            editFontFamily === 'simsun' ? '"SimSun", serif'
            : editFontFamily === 'kaiti' ? '"KaiTi", serif'
            : editFontFamily === 'times' ? '"Times New Roman", serif'
            : editFontFamily === 'arial' ? 'Arial, sans-serif'
            : '"Microsoft YaHei", "SimHei", Arial, sans-serif',
          padding: '0 3px',
          border: '1px solid #0e639c',
          background: '#ffffff',
          color: editTextColor,
          fontWeight: editBold ? 700 : 400,
          fontStyle: editItalic ? 'italic' : 'normal',
          textDecoration: editUnderline ? 'underline' : 'none',
          outline: 'none',
          pointerEvents: 'all',
          zIndex: 40,
          boxShadow: '0 2px 8px rgba(14, 99, 156, 0.25)',
        }}
      />
    )}
    </div>
  );
}
