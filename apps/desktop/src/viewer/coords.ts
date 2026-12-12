/**
 * 坐标系映射（方案 3.3）。
 *
 * 屏幕坐标系：左上角原点，CSS px
 * PDF User Space：左下角原点，72 DPI
 *
 * 缩放约定与 PdfJsBackend 一致：scale = 1 时 1pt → 1 CSS px。
 * 设备像素比 dpr 只作用于引擎渲染倍率，不参与 CSS 布局。
 */
export interface PageSize {
  width: number;
  height: number;
}

/** PDF point -> CSS px */
export function ptToCss(pt: number, scale: number): number {
  return pt * scale;
}

export function cssToPt(px: number, scale: number): number {
  return px / scale;
}

/** 屏幕坐标（相对页面左上角）转 PDF User Space（左下角原点） */
export function screenToPdf(
  screenX: number,
  screenY: number,
  pageSize: PageSize,
  scale: number,
): { x: number; y: number } {
  return {
    x: cssToPt(screenX, scale),
    y: pageSize.height - cssToPt(screenY, scale),
  };
}

/** PDF User Space 转屏幕坐标（相对页面左上角） */
export function pdfToScreen(
  pdfX: number,
  pdfY: number,
  pageSize: PageSize,
  scale: number,
): { x: number; y: number } {
  return {
    x: ptToCss(pdfX, scale),
    y: ptToCss(pageSize.height - pdfY, scale),
  };
}

/** 页面在给定缩放下的 CSS 像素尺寸 */
export function pagePixelSize(pageSize: PageSize, scale: number): { width: number; height: number } {
  return { width: pageSize.width * scale, height: pageSize.height * scale };
}

/** 方案 3.1：缩放 > 150% 时启用瓦片切分 */
export const TILE_THRESHOLD = 1.5;
export const TILE_SIZE_CSS = 512;
