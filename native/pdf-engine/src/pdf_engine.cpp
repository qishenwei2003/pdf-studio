/*
 * pdf_engine.cpp - 稳定 C ABI 实现
 *
 * 引擎聚合：
 * - PDFium (FPDF): 渲染 / 批注 / **增量保存 (FPDF_INCREMENTAL)** —— 保留数字签名
 * - QPDF: 结构编辑（旋转/删除/重排/合并，全量重写）
 *
 * 增量保存用 PDFium 而非 QPDFWriter：QPDF 12.x 的 C++ API 与 CLI 均无增量更新能力，
 * 而 PDFium 的 FPDF_SaveAsCopy(FPDF_INCREMENTAL) 原生支持且保留签名。
 */
#include "pdf_engine.h"
#ifndef _WIN32
#include <cstring>
#define _strdup strdup
#endif

#include "fpdfview.h"
#include "fpdf_save.h"
#include "fpdf_edit.h"
#include "fpdf_text.h"
#include "fpdf_ppo.h"
#include "fpdf_annot.h"
#ifdef _WIN32
#include <qpdf/QPDF.hh>
#include <qpdf/QPDFWriter.hh>
#endif
#include "fpdf_annot.h"

#include <cstdlib>
#include <cstring>
#include <cstdio>
#include <unordered_map>
#include <mutex>
#include <atomic>
#include <string>
#include <vector>
#include <fstream>
#include <memory>

namespace {

std::atomic<bool> g_pdfium_ready{false};

void ensure_pdfium() {
    if (!g_pdfium_ready.exchange(true)) {
        FPDF_InitLibrary();
    }
}

struct PdfDocumentImpl {
    std::string path;              // 源文件路径（增量保存基线）
    std::vector<uint8_t> bytes;    // 内存副本（open from memory 时）
    FPDF_DOCUMENT pdfium_doc = nullptr;
    int page_count = 0;
    std::atomic<bool> cancelled{false};
    std::mutex mut;
};

std::mutex g_docs_mutex;
std::unordered_map<pdf_document_t*, PdfDocumentImpl*> g_docs;

void set_error(pdf_error_t* error, pdf_status_t code, const char* message) {
    if (!error) return;
    error->code = code;
    error->message = message ? _strdup(message) : nullptr;
}

PdfDocumentImpl* lookup(pdf_document_t* doc) {
    if (!doc) return nullptr;
    std::lock_guard<std::mutex> lock(g_docs_mutex);
    auto it = g_docs.find(doc);
    return it == g_docs.end() ? nullptr : it->second;
}

/** 自定义 FPDF_FILEWRITE：写入到 std::vector<uint8_t> */
struct MemFileWrite {
    FPDF_FILEWRITE fw;
    std::vector<uint8_t> data;
    MemFileWrite() {
        fw.version = 1;
        fw.WriteBlock = [](FPDF_FILEWRITE* p, const void* src, unsigned long size) -> int {
            auto* self = reinterpret_cast<MemFileWrite*>(p);
            const auto* b = static_cast<const uint8_t*>(src);
            self->data.insert(self->data.end(), b, b + size);
            return 1;
        };
    }
};

/** 加载 PDFium 文档（优先文件路径，否则内存） */
bool load_pdfium(PdfDocumentImpl* impl) {
    if (impl->pdfium_doc) return true;
    ensure_pdfium();
    if (!impl->path.empty()) {
        impl->pdfium_doc = FPDF_LoadDocument(impl->path.c_str(), nullptr);
    } else if (!impl->bytes.empty()) {
        impl->pdfium_doc = FPDF_LoadMemDocument(impl->bytes.data(),
                                                static_cast<unsigned long>(impl->bytes.size()),
                                                nullptr);
    }
    return impl->pdfium_doc != nullptr;
}

} // namespace

extern "C" {

pdf_status_t pdf_engine_init(void) {
    ensure_pdfium();
    return PDF_OK;
}

void pdf_engine_shutdown(void) {
    // 进程退出时调用；PDFium 全局销毁交由 OS 回收，避免多线程悬垂
}

const char* pdf_engine_version(void) {
    return "0.2.0-pdfium-incremental";
}

pdf_document_t* pdf_document_open(const uint8_t* data, size_t length,
                                  const char* password, pdf_error_t* error) {
    (void)password;
    if (!data || length == 0) {
        set_error(error, PDF_ERR_INVALID_PARAM, "data is empty");
        return nullptr;
    }
    ensure_pdfium();
    auto* impl = new PdfDocumentImpl();
    impl->bytes.assign(data, data + length);
    impl->pdfium_doc = FPDF_LoadMemDocument(impl->bytes.data(),
                                            static_cast<unsigned long>(length), nullptr);
    if (!impl->pdfium_doc) {
        set_error(error, PDF_ERR_PARSE, "PDFium 无法解析文档");
        delete impl;
        return nullptr;
    }
    impl->page_count = FPDF_GetPageCount(impl->pdfium_doc);
    auto* handle = reinterpret_cast<pdf_document_t*>(impl);
    std::lock_guard<std::mutex> lock(g_docs_mutex);
    g_docs[handle] = impl;
    return handle;
}

pdf_document_t* pdf_document_open_path(const char* path, const char* password,
                                       pdf_error_t* error) {
    (void)password;
    if (!path) {
        set_error(error, PDF_ERR_INVALID_PARAM, "path is null");
        return nullptr;
    }
    ensure_pdfium();
    auto* impl = new PdfDocumentImpl();
    impl->path = path;
    impl->pdfium_doc = FPDF_LoadDocument(path, nullptr);
    if (!impl->pdfium_doc) {
        set_error(error, PDF_ERR_IO, "PDFium 无法打开文件（或需密码）");
        delete impl;
        return nullptr;
    }
    impl->page_count = FPDF_GetPageCount(impl->pdfium_doc);
    auto* handle = reinterpret_cast<pdf_document_t*>(impl);
    std::lock_guard<std::mutex> lock(g_docs_mutex);
    g_docs[handle] = impl;
    return handle;
}

void pdf_document_close(pdf_document_t* doc) {
    std::lock_guard<std::mutex> lock(g_docs_mutex);
    auto it = g_docs.find(doc);
    if (it == g_docs.end()) return;
    auto* impl = it->second;
    if (impl->pdfium_doc) FPDF_CloseDocument(impl->pdfium_doc);
    delete impl;
    g_docs.erase(it);
}

int pdf_document_page_count(pdf_document_t* doc) {
    auto* impl = lookup(doc);
    return impl ? impl->page_count : 0;
}

pdf_status_t pdf_get_page_size(pdf_document_t* doc, int page, pdf_size_t* out, pdf_error_t* error) {
    auto* impl = lookup(doc);
    if (!impl || !out) { set_error(error, PDF_ERR_INVALID_PARAM, "invalid param"); return PDF_ERR_INVALID_PARAM; }
    if (!load_pdfium(impl)) { set_error(error, PDF_ERR_PARSE, "load failed"); return PDF_ERR_PARSE; }
    FPDF_PAGE p = FPDF_LoadPage(impl->pdfium_doc, page - 1);
    if (!p) { set_error(error, PDF_ERR_INVALID_PARAM, "page out of range"); return PDF_ERR_INVALID_PARAM; }
    out->width = FPDF_GetPageWidthF(p);
    out->height = FPDF_GetPageHeightF(p);
    FPDF_ClosePage(p);
    return PDF_OK;
}

char* pdf_get_page_text(pdf_document_t* doc, int page, pdf_error_t* error) {
    (void)doc; (void)page;
    set_error(error, PDF_ERR_UNSUPPORTED, "由 PDF.js/sidecar 提供");
    return nullptr;
}

pdf_status_t pdf_get_outline(pdf_document_t* doc, pdf_outline_item_t** items,
                             size_t* out_count, pdf_error_t* error) {
    (void)doc; (void)items;
    if (out_count) *out_count = 0;
    set_error(error, PDF_ERR_UNSUPPORTED, "由 PDF.js/sidecar 提供");
    return PDF_ERR_UNSUPPORTED;
}

void pdf_free_outline(pdf_outline_item_t* items, size_t count) {
    if (!items) return;
    for (size_t i = 0; i < count; ++i) pdf_free_string(items[i].title);
    std::free(items);
}

pdf_status_t pdf_search(pdf_document_t* doc, const char* query,
                        pdf_search_hit_t** hits, size_t* out_count, pdf_error_t* error) {
    (void)doc; (void)query; (void)hits;
    if (out_count) *out_count = 0;
    set_error(error, PDF_ERR_UNSUPPORTED, "由 PDF.js/sidecar 提供");
    return PDF_ERR_UNSUPPORTED;
}

void pdf_free_search_hits(pdf_search_hit_t* hits, size_t count) {
    if (!hits) return;
    for (size_t i = 0; i < count; ++i) pdf_free_string(hits[i].snippet);
    std::free(hits);
}

pdf_status_t pdf_render(pdf_document_t* doc, const pdf_render_request_t* request,
                        pdf_bitmap_t* out, pdf_error_t* error) {
    (void)doc; (void)request; (void)out;
    set_error(error, PDF_ERR_UNSUPPORTED, "Phase 3 接入 PDFium 渲染");
    return PDF_ERR_UNSUPPORTED;
}

void pdf_free_bitmap(pdf_bitmap_t* bitmap) {
    if (bitmap && bitmap->data) std::free(bitmap->data);
}

pdf_status_t pdf_render_set_cancelled(pdf_document_t* doc, int cancelled) {
    auto* impl = lookup(doc);
    if (!impl) return PDF_ERR_INVALID_PARAM;
    impl->cancelled.store(cancelled != 0);
    return PDF_OK;
}

/* ------------------------------------------------------------------ */
/* 增量保存 —— PDFium FPDF_SaveAsCopy(FPDF_INCREMENTAL)                */
/* ------------------------------------------------------------------ */

/**
 * JSON 命令格式（目前支持高亮批注）：
 *   {"commands":[
 *     {"op":"highlight","page":1,"rect":[x1,y1,x2,y2],"color":[r,g,b],"contents":"..."}
 *   ]}
 * 坐标使用 PDF User Space（左下原点，pt）。
 *
 * 增量保存要求：文档必须从原始文件加载（保留原字节），PDFium 追加变更对象。
 */
pdf_status_t pdf_apply_command_json(pdf_document_t* doc, const char* json, pdf_error_t* error) {
    auto* impl = lookup(doc);
    if (!impl || !json) { set_error(error, PDF_ERR_INVALID_PARAM, "invalid param"); return PDF_ERR_INVALID_PARAM; }
    if (!load_pdfium(impl)) { set_error(error, PDF_ERR_PARSE, "load failed"); return PDF_ERR_PARSE; }

    // 极简 JSON 解析：只取 commands 数组中每个对象的已知字段。
    // 生产环境应换成 nlohmann/json；此处避免引入依赖，用逐字段 strstr 提取。
    const char* p = json;
    int applied = 0;
    while ((p = std::strstr(p, "\"op\"")) != nullptr) {
        const char* op_start = std::strchr(p, ':');
        if (!op_start) break;
        op_start++;
        while (*op_start == ' ') op_start++;
        std::string op;
        if (*op_start == '"') {
            const char* e = op_start + 1;
            while (*e && *e != '"') e++;
            op = std::string(op_start + 1, e - op_start - 1);
            p = e;
        } else {
            break;
        }

        if (op == "highlight") {
            // 提取 page
            int page = 1;
            const char* pp = std::strstr(p, "\"page\"");
            if (pp) { const char* c = std::strchr(pp, ':'); if (c) page = std::atoi(c + 1); }
            // 提取 rect 四个数
            float rect[4] = {0, 0, 0, 0};
            const char* rp = std::strstr(p, "\"rect\"");
            if (rp) {
                const char* lb = std::strchr(rp, '[');
                if (lb) {
                    for (int i = 0; i < 4 && lb; ++i) {
                        lb = std::strchr(lb + 1, i == 0 ? '[' : ',');
                        if (lb) rect[i] = static_cast<float>(std::atof(lb + 1));
                    }
                }
            }
            FPDF_PAGE page_handle = FPDF_LoadPage(impl->pdfium_doc, page - 1);
            if (page_handle) {
                FPDF_ANNOTATION annot = FPDFPage_CreateAnnot(page_handle, FPDF_ANNOT_HIGHLIGHT);
                if (annot) {
                    FS_RECTF fr{rect[0], rect[1], rect[2], rect[3]};
                    FPDFAnnot_SetRect(annot, &fr);
                    // 高亮必须有 QuadPoints 才会被 PDF 阅读器识别
                    FS_QUADPOINTSF quad{};
                    quad.x1 = rect[0]; quad.y1 = rect[3];  // 左上
                    quad.x2 = rect[2]; quad.y2 = rect[3];  // 右上
                    quad.x3 = rect[0]; quad.y3 = rect[1];  // 左下
                    quad.x4 = rect[2]; quad.y4 = rect[1];  // 右下
                    FPDFAnnot_AppendAttachmentPoints(annot, &quad);
                    // 颜色：R/G/B/A 分别 0-255
                    unsigned int R = 255, G = 214, B = 51, A = 255;
                    const char* cp = std::strstr(p, "\"color\"");
                    if (cp) {
                        const char* cb = std::strchr(cp, '[');
                        if (cb) {
                            R = static_cast<unsigned>(std::atoi(cb + 1));
                            const char* c2 = std::strchr(cb + 1, ',');
                            G = c2 ? static_cast<unsigned>(std::atoi(c2 + 1)) : 214;
                            const char* c3 = c2 ? std::strchr(c2 + 1, ',') : nullptr;
                            B = c3 ? static_cast<unsigned>(std::atoi(c3 + 1)) : 51;
                        }
                    }
                    FPDFAnnot_SetColor(annot, FPDFANNOT_COLORTYPE_Color, R, G, B, A);
                    applied++;
                }
                FPDF_ClosePage(page_handle);
            }
        }
        p += 5;
    }

    return applied > 0 ? PDF_OK : PDF_ERR_UNSUPPORTED;
}

pdf_status_t pdf_save_incremental(pdf_document_t* doc, const char* path, pdf_error_t* error) {
    auto* impl = lookup(doc);
    if (!impl || !path) { set_error(error, PDF_ERR_INVALID_PARAM, "invalid param"); return PDF_ERR_INVALID_PARAM; }
    if (!load_pdfium(impl)) { set_error(error, PDF_ERR_PARSE, "load failed"); return PDF_ERR_PARSE; }

    MemFileWrite mem;
    // 关键：FPDF_INCREMENTAL 保留原文件字节并追加变更，数字签名因此保持有效
    FPDF_BOOL ok = FPDF_SaveAsCopy(impl->pdfium_doc, &mem.fw, FPDF_INCREMENTAL);
    if (!ok) {
        set_error(error, PDF_ERR_IO, "FPDF_SaveAsCopy 失败");
        return PDF_ERR_IO;
    }

    FILE* f = std::fopen(path, "wb");
    if (!f) { set_error(error, PDF_ERR_IO, "无法写入目标文件"); return PDF_ERR_IO; }
    std::fwrite(mem.data.data(), 1, mem.data.size(), f);
    std::fclose(f);

    return PDF_OK;
}

pdf_status_t pdf_save_optimized(pdf_document_t* doc, const char* path, pdf_error_t* error) {
    auto* impl = lookup(doc);
    if (!impl || !path) { set_error(error, PDF_ERR_INVALID_PARAM, "invalid param"); return PDF_ERR_INVALID_PARAM; }
    if (!load_pdfium(impl)) { set_error(error, PDF_ERR_PARSE, "load failed"); return PDF_ERR_PARSE; }
    MemFileWrite mem;
    FPDF_BOOL ok = FPDF_SaveAsCopy(impl->pdfium_doc, &mem.fw, FPDF_NO_INCREMENTAL);
    if (!ok) { set_error(error, PDF_ERR_IO, "保存失败"); return PDF_ERR_IO; }
    FILE* f = std::fopen(path, "wb");
    if (!f) { set_error(error, PDF_ERR_IO, "无法写入"); return PDF_ERR_IO; }
    std::fwrite(mem.data.data(), 1, mem.data.size(), f);
    std::fclose(f);
    return PDF_OK;
}

pdf_status_t pdf_rotate_page(pdf_document_t* doc, int page, int degrees, pdf_error_t* error) {
    (void)doc; (void)page; (void)degrees;
    set_error(error, PDF_ERR_UNSUPPORTED, "使用 sidecar 页面操作");
    return PDF_ERR_UNSUPPORTED;
}

pdf_status_t pdf_delete_page(pdf_document_t* doc, int page, pdf_error_t* error) {
    (void)doc; (void)page;
    set_error(error, PDF_ERR_UNSUPPORTED, "使用 sidecar 页面操作");
    return PDF_ERR_UNSUPPORTED;
}

static std::string utf16_to_utf8(const std::vector<unsigned short>& u16) {
    std::string out;
    for (unsigned short ch : u16) {
        if (ch == 0) break;
        if (ch < 0x80) {
            if (ch == '"' || ch == '\\') out.push_back('\\');
            if (ch >= 0x20) out.push_back(static_cast<char>(ch));
        } else if (ch < 0x800) {
            out.push_back(static_cast<char>(0xC0 | (ch >> 6)));
            out.push_back(static_cast<char>(0x80 | (ch & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xE0 | (ch >> 12)));
            out.push_back(static_cast<char>(0x80 | ((ch >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (ch & 0x3F)));
        }
    }
    return out;
}

static std::vector<unsigned short> utf8_to_utf16(const char* s) {
    std::vector<unsigned short> out;
    const unsigned char* p = reinterpret_cast<const unsigned char*>(s);
    while (*p) {
        uint32_t cp = 0;
        if (*p < 0x80) {
            cp = *p++;
        } else if ((*p & 0xE0) == 0xC0 && p[1]) {
            cp = ((*p & 0x1F) << 6) | (p[1] & 0x3F);
            p += 2;
        } else if ((*p & 0xF0) == 0xE0 && p[1] && p[2]) {
            cp = ((*p & 0x0F) << 12) | ((p[1] & 0x3F) << 6) | (p[2] & 0x3F);
            p += 3;
        } else if ((*p & 0xF8) == 0xF0 && p[1] && p[2] && p[3]) {
            cp = ((*p & 0x07) << 18) | ((p[1] & 0x3F) << 12) | ((p[2] & 0x3F) << 6) | (p[3] & 0x3F);
            p += 4;
        } else {
            ++p;
            continue;
        }
        if (cp <= 0xFFFF) {
            out.push_back(static_cast<unsigned short>(cp));
        } else {
            cp -= 0x10000;
            out.push_back(static_cast<unsigned short>(0xD800 | (cp >> 10)));
            out.push_back(static_cast<unsigned short>(0xDC00 | (cp & 0x3FF)));
        }
    }
    out.push_back(0);
    return out;
}

char* pdf_extract_text_objects(pdf_document_t* doc, int page_index) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc) return nullptr;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return nullptr;
    FPDF_TEXTPAGE text_page = FPDFText_LoadPage(page);
    int count = FPDFPage_CountObjects(page);
    std::string json = "[";
    bool first = true;
    for (int i = 0; i < count; ++i) {
        FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
        if (FPDFPageObj_GetType(obj) != FPDF_PAGEOBJ_TEXT) continue;
        float l = 0, b = 0, r = 0, t = 0;
        FPDFPageObj_GetBounds(obj, &l, &b, &r, &t);
        unsigned long len = FPDFTextObj_GetText(obj, text_page, nullptr, 0);
        std::string utf8_txt;
        if (len > 0) {
            std::vector<unsigned short> buf(len);
            FPDFTextObj_GetText(obj, text_page, buf.data(), len);
            utf8_txt = utf16_to_utf8(buf);
        }
        if (!first) json += ",";
        first = false;
        json += "{\"index\":" + std::to_string(i) +
                ",\"x\":" + std::to_string(l) +
                ",\"y\":" + std::to_string(b) +
                ",\"w\":" + std::to_string(r - l) +
                ",\"h\":" + std::to_string(t - b) +
                ",\"text\":\"" + utf8_txt + "\"}";
    }
    json += "]";
    if (text_page) FPDFText_ClosePage(text_page);
    FPDF_ClosePage(page);
    char* out = static_cast<char*>(std::malloc(json.size() + 1));
    if (out) std::memcpy(out, json.c_str(), json.size() + 1);
    return out;
}

int pdf_set_text_object(pdf_document_t* doc, int page_index, int obj_index, const char* utf8_text) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc || !utf8_text) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;
    FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, obj_index);
    if (!obj || FPDFPageObj_GetType(obj) != FPDF_PAGEOBJ_TEXT) {
        FPDF_ClosePage(page);
        return -3;
    }
    std::vector<unsigned short> utf16 = utf8_to_utf16(utf8_text);
    FPDF_BOOL ok = FPDFText_SetText(obj, utf16.data());
    if (ok) {
        FPDFPage_GenerateContent(page);
    }
    FPDF_ClosePage(page);
    return ok ? 0 : -4;
}

static FPDF_FONT load_cjk_or_fallback_font(FPDF_DOCUMENT doc, const char* font_name);

static void parse_hex_color(const char* hex, unsigned int& r, unsigned int& g, unsigned int& b, unsigned int def_r, unsigned int def_g, unsigned int def_b) {
    r = def_r; g = def_g; b = def_b;
    if (!hex) return;
    if (hex[0] == '#') hex++;
    if (std::strlen(hex) >= 6) {
        unsigned int rv = 0, gv = 0, bv = 0;
        if (std::sscanf(hex, "%02x%02x%02x", &rv, &gv, &bv) == 3) {
            r = rv; g = gv; b = bv;
        }
    }
}

int pdf_replace_text_by_rect(
    pdf_document_t* doc,
    int page_index,
    float x,
    float y,
    float w,
    float h,
    float font_size,
    const char* font_name,
    const char* hex_color,
    int bold,
    int italic,
    int underline,
    const char* utf8_text
) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc || !utf8_text) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;

    float cx = x + w * 0.5f;
    float cy = y + h * 0.5f;
    int count = FPDFPage_CountObjects(page);
    FPDF_PAGEOBJECT best_obj = nullptr;
    float best_dist = 1e9f;

    for (int i = 0; i < count; ++i) {
        FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
        if (FPDFPageObj_GetType(obj) != FPDF_PAGEOBJ_TEXT) continue;
        float l = 0, b = 0, r = 0, t = 0;
        if (!FPDFPageObj_GetBounds(obj, &l, &b, &r, &t)) continue;
        if (cx >= l - 8.0f && cx <= r + 8.0f && cy >= b - 8.0f && cy <= t + 8.0f) {
            float ocx = (l + r) * 0.5f;
            float ocy = (b + t) * 0.5f;
            float dist = (ocx - cx) * (ocx - cx) + (ocy - cy) * (ocy - cy);
            if (dist < best_dist) {
                best_dist = dist;
                best_obj = obj;
            }
        }
    }

    unsigned int cr = 0, cg = 0, cb = 0;
    parse_hex_color(hex_color, cr, cg, cb, 0, 0, 0);
    bool has_custom_style = (bold || italic || underline || (hex_color && *hex_color && std::string(hex_color) != "#000000" && std::string(hex_color) != "#111111") || (font_name && *font_name && std::string(font_name) != "auto"));

    std::vector<unsigned short> utf16 = utf8_to_utf16(utf8_text);
    FPDF_BOOL ok = 0;
    if (best_obj && !has_custom_style) {
        ok = FPDFText_SetText(best_obj, utf16.data());
    }

    if (!ok) {
        if (best_obj) {
            FPDFPage_RemoveObject(page, best_obj);
        } else {
            FPDF_PAGEOBJECT bg = FPDFPageObj_CreateNewRect(x - 1.0f, y - 2.0f, w + 2.0f, h + 4.0f);
            if (bg) {
                FPDFPageObj_SetFillColor(bg, 255, 255, 255, 255);
                FPDFPath_SetDrawMode(bg, FPDF_FILLMODE_WINDING, 0);
                FPDFPage_InsertObject(page, bg);
            }
        }

        FPDF_FONT font = load_cjk_or_fallback_font(impl->pdfium_doc, font_name);
        float sz = font_size > 1.0f ? font_size : 12.0f;
        FPDF_PAGEOBJECT new_txt = font
            ? FPDFPageObj_CreateTextObj(impl->pdfium_doc, font, sz)
            : FPDFPageObj_NewTextObj(impl->pdfium_doc, "Helvetica", sz);

        if (new_txt) {
            ok = FPDFText_SetText(new_txt, utf16.data());
            if (ok) {
                FPDFPageObj_SetFillColor(new_txt, cr, cg, cb, 255);
                if (bold) {
                    FPDFTextObj_SetTextRenderMode(new_txt, FPDF_TEXTRENDERMODE_FILL_STROKE);
                    FPDFPageObj_SetStrokeColor(new_txt, cr, cg, cb, 255);
                    FPDFPageObj_SetStrokeWidth(new_txt, (std::max)(0.4f, sz * 0.035f));
                }
                float shear = italic ? 0.25f : 0.0f;
                FS_MATRIX mat{1.0f, 0.0f, shear, 1.0f, x, y};
                FPDFPageObj_SetMatrix(new_txt, &mat);
                FPDFPage_InsertObject(page, new_txt);

                if (underline) {
                    float tl = 0, tb = 0, tr = 0, tt = 0;
                    float uw = w > 4.0f ? w : static_cast<float>(std::strlen(utf8_text)) * sz * 0.55f;
                    if (FPDFPageObj_GetBounds(new_txt, &tl, &tb, &tr, &tt) && tr > tl) {
                        uw = tr - tl;
                    }
                    FPDF_PAGEOBJECT ul = FPDFPageObj_CreateNewRect(x, y - sz * 0.14f, uw, (std::max)(0.75f, sz * 0.06f));
                    if (ul) {
                        FPDFPageObj_SetFillColor(ul, cr, cg, cb, 255);
                        FPDFPath_SetDrawMode(ul, FPDF_FILLMODE_WINDING, 0);
                        FPDFPage_InsertObject(page, ul);
                    }
                }
            }
        }
    }

    if (ok) {
        FPDFPage_GenerateContent(page);
    }
    FPDF_ClosePage(page);
    return ok ? 0 : -4;
}

void pdf_free_string(char* s) { std::free(s); }
void pdf_free_buffer(void* p) { std::free(p); }

static FPDF_FONT load_cjk_or_fallback_font(FPDF_DOCUMENT doc, const char* font_name = nullptr) {
    std::vector<const char*> candidates;
#ifdef _WIN32
    if (font_name && *font_name) {
        std::string fn(font_name);
        if (fn == "msyh") candidates.push_back("C:\\Windows\\Fonts\\msyh.ttc");
        else if (fn == "simsun") candidates.push_back("C:\\Windows\\Fonts\\simsun.ttc");
        else if (fn == "kaiti") candidates.push_back("C:\\Windows\\Fonts\\simkai.ttf");
        else if (fn == "arial") candidates.push_back("C:\\Windows\\Fonts\\arial.ttf");
        else if (fn == "times") candidates.push_back("C:\\Windows\\Fonts\\times.ttf");
        else if (fn == "simhei") candidates.push_back("C:\\Windows\\Fonts\\simhei.ttf");
    }
    candidates.push_back("C:\\Windows\\Fonts\\simhei.ttf");
    candidates.push_back("C:\\Windows\\Fonts\\msyh.ttc");
    candidates.push_back("C:\\Windows\\Fonts\\arial.ttf");
#else
    (void)font_name;
    candidates.push_back("/system/fonts/NotoSansCJK-Regular.ttc");
    candidates.push_back("/system/fonts/NotoSansSC-Regular.otf");
    candidates.push_back("/system/fonts/DroidSansFallback.ttf");
    candidates.push_back("/system/fonts/Roboto-Regular.ttf");
#endif

    for (const char* path : candidates) {
        FILE* fp = std::fopen(path, "rb");
        if (!fp) continue;
        std::fseek(fp, 0, SEEK_END);
        long fsize = std::ftell(fp);
        std::fseek(fp, 0, SEEK_SET);
        if (fsize > 0) {
            std::vector<uint8_t> fdata(static_cast<size_t>(fsize));
            std::fread(fdata.data(), 1, static_cast<size_t>(fsize), fp);
            FPDF_FONT f = FPDFText_LoadFont(doc, fdata.data(), static_cast<uint32_t>(fsize), FPDF_FONT_TRUETYPE, true);
            std::fclose(fp);
            if (f) return f;
        } else {
            std::fclose(fp);
        }
    }
    return nullptr;
}

static bool save_fpdf_to_path(FPDF_DOCUMENT doc, const char* output_path, FPDF_DWORD flags) {
    MemFileWrite mem;
    if (!FPDF_SaveAsCopy(doc, &mem.fw, flags)) return false;
    FILE* f = std::fopen(output_path, "wb");
    if (!f) return false;
    size_t written = std::fwrite(mem.data.data(), 1, mem.data.size(), f);
    std::fclose(f);
    return written == mem.data.size();
}

int pdf_merge_files(const char* joined_paths, const char* output_path) {
    if (!joined_paths || !output_path) return -1;
    FPDF_DOCUMENT out_doc = FPDF_CreateNewDocument();
    if (!out_doc) return -2;

    std::string all(joined_paths);
    size_t start = 0;
    while (start <= all.size()) {
        size_t pos = all.find('|', start);
        std::string p = (pos == std::string::npos) ? all.substr(start) : all.substr(start, pos - start);
        if (!p.empty()) {
            FPDF_DOCUMENT src = FPDF_LoadDocument(p.c_str(), nullptr);
            if (!src) {
                FPDF_CloseDocument(out_doc);
                return -3;
            }
            int dst_idx = FPDF_GetPageCount(out_doc);
            FPDF_BOOL ok = FPDF_ImportPages(out_doc, src, nullptr, dst_idx);
            FPDF_CloseDocument(src);
            if (!ok) {
                FPDF_CloseDocument(out_doc);
                return -4;
            }
        }
        if (pos == std::string::npos) break;
        start = pos + 1;
    }

    bool saved = save_fpdf_to_path(out_doc, output_path, FPDF_NO_INCREMENTAL);
    FPDF_CloseDocument(out_doc);
    return saved ? 0 : -5;
}

int pdf_split_file(const char* input_path, int start_page, int end_page, const char* output_path) {
    if (!input_path || !output_path || start_page < 1 || end_page < start_page) return -1;
    FPDF_DOCUMENT src = FPDF_LoadDocument(input_path, nullptr);
    if (!src) return -2;
    int total = FPDF_GetPageCount(src);
    if (start_page > total) {
        FPDF_CloseDocument(src);
        return -3;
    }
    int clamped_end = (std::min)(end_page, total);
    std::string range = std::to_string(start_page) + "-" + std::to_string(clamped_end);

    FPDF_DOCUMENT out_doc = FPDF_CreateNewDocument();
    if (!out_doc) {
        FPDF_CloseDocument(src);
        return -4;
    }
    FPDF_BOOL ok = FPDF_ImportPages(out_doc, src, range.c_str(), 0);
    FPDF_CloseDocument(src);
    if (!ok) {
        FPDF_CloseDocument(out_doc);
        return -5;
    }
    bool saved = save_fpdf_to_path(out_doc, output_path, FPDF_NO_INCREMENTAL);
    FPDF_CloseDocument(out_doc);
    return saved ? 0 : -6;
}

int pdf_add_watermark(
    pdf_document_t* doc,
    const char* utf8_text,
    const char* hex_color,
    float opacity,
    float font_size,
    const char* font_name,
    int density
) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc || !utf8_text) return -1;

    unsigned int wr = 180, wg = 30, wb = 30;
    parse_hex_color(hex_color, wr, wg, wb, 180, 30, 30);

    int count = FPDF_GetPageCount(impl->pdfium_doc);
    FPDF_FONT font = load_cjk_or_fallback_font(impl->pdfium_doc, font_name);
    std::vector<unsigned short> utf16 = utf8_to_utf16(utf8_text);
    unsigned int alpha = static_cast<unsigned int>((std::max)(0.05f, (std::min)(1.0f, opacity)) * 255.0f);
    float sz = font_size > 4.0f ? font_size : 36.0f;
    int grid = (std::max)(1, (std::min)(4, density));

    for (int i = 0; i < count; ++i) {
        FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, i);
        if (!page) continue;
        float pw = FPDF_GetPageWidthF(page);
        float ph = FPDF_GetPageHeightF(page);
        for (int row = 0; row < grid; ++row) {
            for (int col = 0; col < grid; ++col) {
                float cx = (grid == 1) ? pw * 0.28f : (pw / (grid + 0.5f)) * (col + 0.35f);
                float cy = (grid == 1) ? ph * 0.35f : (ph / (grid + 0.5f)) * (row + 0.45f);
                FPDF_PAGEOBJECT txt = font
                    ? FPDFPageObj_CreateTextObj(impl->pdfium_doc, font, sz)
                    : FPDFPageObj_NewTextObj(impl->pdfium_doc, "Helvetica", sz);
                if (txt && FPDFText_SetText(txt, utf16.data())) {
                    FPDFPageObj_SetFillColor(txt, wr, wg, wb, alpha);
                    FS_MATRIX mat{0.707f, 0.707f, -0.707f, 0.707f, cx, cy};
                    FPDFPageObj_SetMatrix(txt, &mat);
                    FPDFPage_InsertObject(page, txt);
                }
            }
        }
        FPDFPage_GenerateContent(page);
        FPDF_ClosePage(page);
    }
    return 0;
}

int pdf_add_comment_annot(pdf_document_t* doc, int page_index, float x, float y, const char* utf8_text) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc || !utf8_text) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;

    FPDF_ANNOTATION annot = FPDFPage_CreateAnnot(page, FPDF_ANNOT_TEXT);
    if (!annot) {
        FPDF_ClosePage(page);
        return -3;
    }
    FS_RECTF rect{x, y - 20.0f, x + 20.0f, y};
    FPDFAnnot_SetRect(annot, &rect);
    FPDFAnnot_SetColor(annot, FPDFANNOT_COLORTYPE_Color, 255, 215, 0, 230);
    std::vector<unsigned short> k_contents = utf8_to_utf16("Contents");
    std::vector<unsigned short> v_contents = utf8_to_utf16(utf8_text);
    // FPDFAnnot_SetStringValue expects ASCII key + UTF-16LE value
    FPDFAnnot_SetStringValue(annot, "Contents", v_contents.data());
    FPDFPage_CloseAnnot(annot);
    FPDFPage_GenerateContent(page);
    FPDF_ClosePage(page);
    return 0;
}

int pdf_add_signature_stamp(pdf_document_t* doc, int page_index, float x, float y, const char* utf8_signer) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc || !utf8_signer) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;

    FPDF_PAGEOBJECT box = FPDFPageObj_CreateNewRect(x, y, 160.0f, 44.0f);
    if (box) {
        FPDFPageObj_SetStrokeColor(box, 180, 20, 20, 230);
        FPDFPageObj_SetStrokeWidth(box, 2.0f);
        FPDFPageObj_SetFillColor(box, 255, 248, 248, 220);
        FPDFPath_SetDrawMode(box, FPDF_FILLMODE_WINDING, 1);
        FPDFPage_InsertObject(page, box);
    }

    FPDF_FONT font = load_cjk_or_fallback_font(impl->pdfium_doc);
    std::string label = std::string("SIGNED: ") + utf8_signer;
    std::vector<unsigned short> utf16 = utf8_to_utf16(label.c_str());
    FPDF_PAGEOBJECT txt = font
        ? FPDFPageObj_CreateTextObj(impl->pdfium_doc, font, 14.0f)
        : FPDFPageObj_NewTextObj(impl->pdfium_doc, "Helvetica", 14.0f);
    if (txt && FPDFText_SetText(txt, utf16.data())) {
        FPDFPageObj_SetFillColor(txt, 180, 20, 20, 255);
        FS_MATRIX mat{1.0f, 0.0f, 0.0f, 1.0f, x + 10.0f, y + 16.0f};
        FPDFPageObj_SetMatrix(txt, &mat);
        FPDFPage_InsertObject(page, txt);
    }

    FPDFPage_GenerateContent(page);
    FPDF_ClosePage(page);
    return 0;
}

char* pdf_get_form_fields_json(pdf_document_t* doc) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc) return nullptr;

    int page_count = FPDF_GetPageCount(impl->pdfium_doc);
    std::string json = "[";
    bool first = true;
    for (int p = 0; p < page_count; ++p) {
        FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, p);
        if (!page) continue;
        int acount = FPDFPage_GetAnnotCount(page);
        for (int a = 0; a < acount; ++a) {
            FPDF_ANNOTATION annot = FPDFPage_GetAnnot(page, a);
            if (!annot) continue;
            if (FPDFAnnot_GetSubtype(annot) == FPDF_ANNOT_WIDGET) {
                unsigned long tlen = FPDFAnnot_GetStringValue(annot, "T", nullptr, 0);
                std::string name;
                if (tlen > 0) {
                    std::vector<unsigned short> buf(tlen / 2 + 1);
                    FPDFAnnot_GetStringValue(annot, "T", buf.data(), tlen);
                    name = utf16_to_utf8(buf);
                }
                unsigned long vlen = FPDFAnnot_GetStringValue(annot, "V", nullptr, 0);
                std::string val;
                if (vlen > 0) {
                    std::vector<unsigned short> buf(vlen / 2 + 1);
                    FPDFAnnot_GetStringValue(annot, "V", buf.data(), vlen);
                    val = utf16_to_utf8(buf);
                }
                if (!name.empty()) {
                    if (!first) json += ",";
                    first = false;
                    json += "{\"page\":" + std::to_string(p + 1) +
                            ",\"name\":\"" + name +
                            "\",\"value\":\"" + val + "\"}";
                }
            }
            FPDFPage_CloseAnnot(annot);
        }
        FPDF_ClosePage(page);
    }
    json += "]";
    char* out = static_cast<char*>(std::malloc(json.size() + 1));
    if (out) std::memcpy(out, json.c_str(), json.size() + 1);
    return out;
}

int pdf_set_form_field_value(pdf_document_t* doc, int page_index, const char* field_name, const char* utf8_value) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc || !field_name || !utf8_value) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;

    int acount = FPDFPage_GetAnnotCount(page);
    bool updated = false;
    for (int a = 0; a < acount; ++a) {
        FPDF_ANNOTATION annot = FPDFPage_GetAnnot(page, a);
        if (!annot) continue;
        if (FPDFAnnot_GetSubtype(annot) == FPDF_ANNOT_WIDGET) {
            unsigned long tlen = FPDFAnnot_GetStringValue(annot, "T", nullptr, 0);
            std::string name;
            if (tlen > 0) {
                std::vector<unsigned short> buf(tlen / 2 + 1);
                FPDFAnnot_GetStringValue(annot, "T", buf.data(), tlen);
                name = utf16_to_utf8(buf);
            }
            if (name == field_name) {
                std::vector<unsigned short> v16 = utf8_to_utf16(utf8_value);
                if (FPDFAnnot_SetStringValue(annot, "V", v16.data())) {
                    updated = true;
                }
            }
        }
        FPDFPage_CloseAnnot(annot);
    }
    if (updated) FPDFPage_GenerateContent(page);
    FPDF_ClosePage(page);
    return updated ? 0 : -3;
}

int pdf_insert_image_rgba(
    pdf_document_t* doc,
    int page_index,
    float x,
    float y,
    float w,
    float h,
    const uint8_t* rgba,
    int img_w,
    int img_h
) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc || !rgba || img_w <= 0 || img_h <= 0) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;

    const int stride = img_w * 4;
    std::vector<uint8_t> bgra(static_cast<size_t>(stride) * static_cast<size_t>(img_h));
    for (size_t i = 0; i < bgra.size(); i += 4) {
        bgra[i + 0] = rgba[i + 2]; // B
        bgra[i + 1] = rgba[i + 1]; // G
        bgra[i + 2] = rgba[i + 0]; // R
        bgra[i + 3] = rgba[i + 3]; // A
    }

    FPDF_BITMAP bmp = FPDFBitmap_CreateEx(img_w, img_h, FPDFBitmap_BGRA, bgra.data(), stride);
    if (!bmp) {
        FPDF_ClosePage(page);
        return -3;
    }

    FPDF_PAGEOBJECT img_obj = FPDFPageObj_NewImageObj(impl->pdfium_doc);
    if (!img_obj || !FPDFImageObj_SetBitmap(&page, 1, img_obj, bmp)) {
        if (img_obj) FPDFPageObj_Destroy(img_obj);
        FPDFBitmap_Destroy(bmp);
        FPDF_ClosePage(page);
        return -4;
    }

    FS_MATRIX mat{w, 0.0f, 0.0f, h, x, y};
    FPDFPageObj_SetMatrix(img_obj, &mat);
    FPDFPage_InsertObject(page, img_obj);
    FPDFPage_GenerateContent(page);

    FPDFBitmap_Destroy(bmp);
    FPDF_ClosePage(page);
    return 0;
}

int pdf_redact_rect(pdf_document_t* doc, int page_index, float x, float y, float w, float h) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;

    float rx1 = x, ry1 = y, rx2 = x + w, ry2 = y + h;
    int count = FPDFPage_CountObjects(page);
    for (int i = count - 1; i >= 0; --i) {
        FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
        int tp = FPDFPageObj_GetType(obj);
        if (tp != FPDF_PAGEOBJ_TEXT && tp != FPDF_PAGEOBJ_IMAGE) continue;
        float l = 0, b = 0, r = 0, t = 0;
        if (FPDFPageObj_GetBounds(obj, &l, &b, &r, &t)) {
            if (r >= rx1 && l <= rx2 && t >= ry1 && b <= ry2) {
                FPDFPage_RemoveObject(page, obj);
            }
        }
    }

    FPDF_PAGEOBJECT black = FPDFPageObj_CreateNewRect(x, y, w, h);
    if (black) {
        FPDFPageObj_SetFillColor(black, 12, 12, 14, 255);
        FPDFPath_SetDrawMode(black, FPDF_FILLMODE_WINDING, 0);
        FPDFPage_InsertObject(page, black);
    }
    FPDFPage_GenerateContent(page);
    FPDF_ClosePage(page);
    return 0;
}

int pdf_rotate_page_native(pdf_document_t* doc, int page_index, int delta_deg) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc) return -1;
    FPDF_PAGE page = FPDF_LoadPage(impl->pdfium_doc, page_index);
    if (!page) return -2;
    int cur = FPDFPage_GetRotation(page); // 0=0, 1=90, 2=180, 3=270
    int steps = ((delta_deg / 90) % 4 + 4) % 4;
    FPDFPage_SetRotation(page, (cur + steps) % 4);
    FPDFPage_GenerateContent(page);
    FPDF_ClosePage(page);
    return 0;
}

int pdf_delete_page_native(pdf_document_t* doc, int page_index) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc) return -1;
    if (FPDF_GetPageCount(impl->pdfium_doc) <= 1) return -2;
    FPDFPage_Delete(impl->pdfium_doc, page_index);
    impl->page_count = FPDF_GetPageCount(impl->pdfium_doc);
    return 0;
}

int pdf_insert_blank_page_native(pdf_document_t* doc, int page_index, float width, float height) {
    PdfDocumentImpl* impl = nullptr;
    {
        std::lock_guard<std::mutex> lk(g_docs_mutex);
        auto it = g_docs.find(doc);
        if (it != g_docs.end()) impl = it->second;
    }
    if (!impl || !impl->pdfium_doc) return -1;
    FPDF_PAGE page = FPDFPage_New(impl->pdfium_doc, page_index, width > 10 ? width : 595.0, height > 10 ? height : 842.0);
    if (!page) return -2;
    FPDFPage_GenerateContent(page);
    FPDF_ClosePage(page);
    impl->page_count = FPDF_GetPageCount(impl->pdfium_doc);
    return 0;
}

int pdf_reorder_pages_native(const char* input_path, const char* order_csv, const char* output_path) {
    if (!input_path || !order_csv || !output_path) return -1;
    FPDF_DOCUMENT src = FPDF_LoadDocument(input_path, nullptr);
    if (!src) return -2;
    FPDF_DOCUMENT out = FPDF_CreateNewDocument();
    if (!out) {
        FPDF_CloseDocument(src);
        return -3;
    }
    FPDF_BOOL ok = FPDF_ImportPages(out, src, order_csv, 0);
    FPDF_CloseDocument(src);
    if (!ok) {
        FPDF_CloseDocument(out);
        return -4;
    }
    bool saved = save_fpdf_to_path(out, output_path, FPDF_NO_INCREMENTAL);
    FPDF_CloseDocument(out);
    return saved ? 0 : -5;
}

int pdf_encrypt_save(const char* input_path, const char* output_path, const char* user_pw, const char* owner_pw) {
#ifdef _WIN32
    if (!input_path || !output_path || !user_pw) return -1;
    try {
        QPDF qpdf;
        qpdf.processFile(input_path);
        QPDFWriter w(qpdf, output_path);
        const char* opw = (owner_pw && *owner_pw) ? owner_pw : user_pw;
        w.setR6EncryptionParameters(user_pw, opw, true, true, true, true, true, true, qpdf_r3p_full, true);
        w.write();
        return 0;
    } catch (...) {
        return -2;
    }
#else
    (void)input_path; (void)output_path; (void)user_pw; (void)owner_pw;
    return -99;
#endif
}

} // extern "C"
