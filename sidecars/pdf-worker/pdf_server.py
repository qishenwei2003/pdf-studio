#!/usr/bin/env python3
"""
PDF Studio PDF 写入 HTTP 服务。

包装 pdf_worker.py 的命令逻辑，提供本地 HTTP API。
前端（浏览器与 Tauri 宿主）统一通过 HTTP 调用。

端口: 127.0.0.1:8765
启动: python pdf_server.py [--port 8765]
"""
import sys
import json
import argparse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse

import pdf_worker

CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # 静默；用 PDF_WORKER_DEBUG=1 打开
        import os
        if os.environ.get('PDF_WORKER_DEBUG'):
            sys.stderr.write('%s - %s\n' % (self.address_string(), fmt % args))

    def do_OPTIONS(self):
        self.send_response(204)
        for k, v in CORS_HEADERS.items():
            self.send_header(k, v)
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == '/health':
            self._json({'ok': True, 'service': 'pdf-worker', 'version': '0.1.0'})
        else:
            self._json({'ok': False, 'error': 'not found'}, 404)

    def do_POST(self):
        path = urlparse(self.path).path
        length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(length) if length else b'{}'
        try:
            req = json.loads(body)
        except Exception as e:
            self._json({'ok': False, 'error': f'invalid JSON: {e}'}, 400)
            return

        cmd = path.lstrip('/') or req.get('cmd')
        args = req.get('args', req)
        if cmd not in pdf_worker.COMMANDS:
            self._json({'ok': False, 'error': f'unknown command: {cmd}'}, 404)
            return

        try:
            result = pdf_worker.COMMANDS[cmd](args)
            self._json({'ok': True, 'result': result})
        except Exception as e:
            import os
            self._json({
                'ok': False,
                'error': str(e),
                'trace': __import__('traceback').format_exc() if os.environ.get('PDF_WORKER_DEBUG') else None,
            }, 500)

    def _json(self, obj, status=200):
        data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        for k, v in CORS_HEADERS.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--host', default='127.0.0.1')
    ns = ap.parse_args()
    server = ThreadingHTTPServer((ns.host, ns.port), Handler)
    print(f'PDF worker listening on http://{ns.host}:{ns.port}', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
