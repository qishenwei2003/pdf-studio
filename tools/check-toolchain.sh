#!/usr/bin/env bash
# 工具链自检脚本 - 逐项验证 PDF Studio 各阶段所需工具
# 运行: bash tools/check-toolchain.sh
set -u

PASS=0; FAIL=0
ok()   { echo "  [OK]   $1"; PASS=$((PASS+1)); }
fail() { echo "  [FAIL] $1"; FAIL=$((FAIL+1)); }
check() {
  local label="$1"; shift
  if "$@" >/dev/null 2>&1; then ok "$label"; else fail "$label"; fi
}

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
echo "=== PDF Studio 工具链自检 ==="
echo "项目根目录: $ROOT"
echo

echo "--- Phase 1: UI / 宿主 ---"
check "Node.js"            node --version
check "npm"                npm --version
check "Rust (cargo)"       "$HOME/.cargo/bin/cargo" --version
check "Rust toolchain=MSVC" bash -c '"$HOME/.cargo/bin/rustup" target list --installed | grep -q windows-msvc'
check "Tauri CLI"          tauri --version
check "CMake"              "$HOME/AppData/Roaming/Python/Python313/Scripts/cmake" --version
check "WebView2 Runtime"   bash -c 'test -n "$(powershell -NoProfile -Command "(Get-ItemProperty \"HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}\" -ErrorAction SilentlyContinue).pv" 2>/dev/null)"'

echo
echo "--- 核心引擎 (C ABI + PDFium + QPDF) ---"
check "libclang (bindgen)" bash -c 'python -c "import clang.cindex"'
check "PDFium 头文件"       test -f "$ROOT/third_party/pdfium/include/fpdfview.h"
check "PDFium 导入库"       test -f "$ROOT/third_party/pdfium/lib/pdfium.dll.lib"
check "QPDF CLI"           test -x "$ROOT/third_party/qpdf/qpdf-12.4.3-msvc64/bin/qpdf.exe"
check "QPDF 静态库"         test -f "$ROOT/third_party/qpdf/qpdf-12.4.3-msvc64/lib/qpdf_static.lib"
check "vcpkg"              bash -c 'test -x "$HOME/vcpkg/vcpkg.exe"'

echo
echo "--- Phase 3: OCR / 签名 ---"
check "Python"             python --version
check "ONNX Runtime"       bash -c 'python -c "import onnxruntime"'
check "PaddleOCR"          bash -c 'python -c "from paddleocr import PaddleOCR"'
check "OpenCV"             bash -c 'python -c "import cv2"'
check "pikepdf (QPDF 绑定)" bash -c 'python -c "import pikepdf"'
check "OpenSSL (cryptography)" bash -c 'python -c "from cryptography import x509"'

echo
echo "--- Phase 4: 校验 ---"
check "qpdf --check 验证测试 PDF" bash -c 'cd "$0" && ./third_party/qpdf/qpdf-12.4.3-msvc64/bin/qpdf.exe --check apps/desktop/public/sample.pdf' "$ROOT"
check "Java (veraPDF 前置)" java -version
check "veraPDF CLI"        bash -c 'java -jar "$HOME/verapdf/bin/cli-1.30.4.jar" --version'

echo
echo "=== 结果: $PASS 通过, $FAIL 失败 ==="
exit $FAIL
