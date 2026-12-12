export interface OcrBlock {
  bbox: number[][];
  text: string;
  confidence: number;
}

const OCR_BASE = 'http://127.0.0.1:8766';

export const ocrClient = {
  health: async (): Promise<boolean> => {
    try {
      const res = await fetch(`${OCR_BASE}/health`);
      return res.ok;
    } catch {
      return false;
    }
  },

  recognizeImage: async (imageBase64: string): Promise<OcrBlock[]> => {
    const res = await fetch(`${OCR_BASE}/ocr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: imageBase64 }),
    });
    if (!res.ok) {
      throw new Error(`OCR failed: ${res.status}`);
    }
    const data = (await res.json()) as { blocks: OcrBlock[] };
    return data.blocks;
  },
};
