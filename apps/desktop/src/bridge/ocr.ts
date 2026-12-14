import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './tauri';

export interface OcrBlock {
  bbox: number[][];
  text: string;
  confidence: number;
}

/**
 * 原生离线 OCR 客户端（直接调用 Rust 内嵌 ONNX PP-OCRv3，无需外部 Python 服务）。
 */
export const ocrClient = {
  health: async (): Promise<boolean> => isTauri(),

  recognizeImage: async (imageBase64: string): Promise<OcrBlock[]> => {
    if (!isTauri()) {
      throw new Error('离线 OCR 需要在桌面端或 Android 原生端运行');
    }
    const boxes = await invoke<{ x: number; y: number; w: number; h: number; text: string }[]>(
      'native_ocr_png',
      { pngBase64: imageBase64 },
    );
    return boxes.map((b) => ({
      bbox: [
        [b.x, b.y],
        [b.x + b.w, b.y],
        [b.x + b.w, b.y + b.h],
        [b.x, b.y + b.h],
      ],
      text: b.text,
      confidence: 0.98,
    }));
  },
};
