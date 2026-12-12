"""
PaddleOCR Sidecar HTTP Server (127.0.0.1:8766)
Provides OCR text recognition for scanned PDF pages.
"""

import base64
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import numpy as np
from PIL import Image

_ocr_instance = None


def get_ocr():
    global _ocr_instance
    if _ocr_instance is None:
        from paddleocr import PaddleOCR
        _ocr_instance = PaddleOCR(use_angle_cls=True, lang="ch", show_log=False)
    return _ocr_instance


class OcrHandler(BaseHTTPRequestHandler):
    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"status": "ok", "service": "ocr-worker"})
        else:
            self._send_json(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/ocr":
            self._send_json(404, {"error": "not found"})
            return

        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length)
        try:
            req = json.loads(raw.decode("utf-8"))
            img_b64 = req.get("image_base64", "")
            if not img_b64:
                self._send_json(400, {"error": "image_base64 is required"})
                return

            img_bytes = base64.b64decode(img_b64)
            img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
            img_np = np.array(img)

            ocr = get_ocr()
            result = ocr.ocr(img_np, cls=True)
            blocks = []
            if result and result[0]:
                for line in result[0]:
                    box, (text, conf) = line[0], line[1]
                    blocks.append({
                        "bbox": box,
                        "text": text,
                        "confidence": float(conf),
                    })
            self._send_json(200, {"blocks": blocks})
        except Exception as e:
            self._send_json(500, {"error": str(e)})


def main():
    server = HTTPServer(("127.0.0.1", 8766), OcrHandler)
    print("[ocr-worker] listening on http://127.0.0.1:8766", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
