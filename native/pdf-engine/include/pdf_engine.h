/*
 * pdf_engine.h - 稳定 C ABI 接口
 *
 * 核心引擎层 (C++17, PDFium + QPDF) 对宿主层 (Rust) 暴露的唯一接口。
 * 前端通过 PdfBackend 抽象调用；NativeBackend 实现同一语义。
 *
 * ABI 约定：
 * - 所有字符串为 UTF-8, caller 负责释放 (pdf_free_string)
 * - 二进制 buffer 由引擎分配，caller 负责释放 (pdf_free_buffer)
 * - 错误通过 pdf_error_t 输出参数传递，不抛异常跨越 ABI 边界
 * - 线程安全：文档句柄可在渲染线程池中并发调用只读操作
 */
#ifndef PDF_ENGINE_H
#define PDF_ENGINE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct pdf_document_s pdf_document_t;
typedef struct pdf_render_task_s pdf_render_task_t;

typedef enum {
    PDF_OK = 0,
    PDF_ERR_INVALID_PARAM = 1,
    PDF_ERR_IO = 2,
    PDF_ERR_PARSE = 3,
    PDF_ERR_PASSWORD = 4,
    PDF_ERR_OUT_OF_MEMORY = 5,
    PDF_ERR_CANCELLED = 6,
    PDF_ERR_UNSUPPORTED = 7,
} pdf_status_t;

typedef struct {
    pdf_status_t code;
    char *message; /* UTF-8, 可为 NULL; 用 pdf_free_string 释放 */
} pdf_error_t;

typedef struct {
    double width;  /* PDF User Space pt */
    double height;
} pdf_size_t;

typedef struct {
    int page;       /* 1-based */
    int index;      /* 该页内命中序号 */
    char *snippet;  /* UTF-8; 用 pdf_free_string 释放 */
} pdf_search_hit_t;

typedef struct {
    char *title;        /* UTF-8 */
    int page;           /* 1-based, 0 表示无法解析 */
} pdf_outline_item_t;

/** 瓦片渲染请求。scale 为相对 72DPI 的倍率。 */
typedef struct {
    int page;           /* 1-based */
    double scale;
    double dpr;
    int tile_size;      /* CSS px; 0 表示整页渲染 */
    int tile_x;
    int tile_y;
} pdf_render_request_t;

/** 渲染结果：BGRA8888 原始像素。 */
typedef struct {
    uint8_t *data;
    size_t width;
    size_t height;
    size_t stride;      /* 每行字节数 */
} pdf_bitmap_t;

/* ------------------------------------------------------------------ */
/* 生命周期                                                            */
/* ------------------------------------------------------------------ */

/** 引擎全局初始化。进程启动时调用一次。 */
pdf_status_t pdf_engine_init(void);
/** 引擎全局清理。进程退出前调用一次。 */
void pdf_engine_shutdown(void);

/**
 * 从内存打开文档。data 在返回后可由 caller 释放。
 * password 可为 NULL。
 */
pdf_document_t *pdf_document_open(
    const uint8_t *data,
    size_t length,
    const char *password,
    pdf_error_t *error
);

/** 从文件路径打开文档（支持流式按需解析大文件）。 */
pdf_document_t *pdf_document_open_path(
    const char *path,
    const char *password,
    pdf_error_t *error
);

void pdf_document_close(pdf_document_t *doc);
int pdf_document_page_count(pdf_document_t *doc);

/* ------------------------------------------------------------------ */
/* 只读查询                                                            */
/* ------------------------------------------------------------------ */

pdf_status_t pdf_get_page_size(pdf_document_t *doc, int page, pdf_size_t *out, pdf_error_t *error);

/** 提取页面文本，返回 UTF-8 字符串；用 pdf_free_string 释放。 */
char *pdf_get_page_text(pdf_document_t *doc, int page, pdf_error_t *error);

/** 输出大纲数组；items/out_count 由引擎分配，用 pdf_free_outline 释放。 */
pdf_status_t pdf_get_outline(
    pdf_document_t *doc,
    pdf_outline_item_t **items,
    size_t *out_count,
    pdf_error_t *error
);
void pdf_free_outline(pdf_outline_item_t *items, size_t count);

/** 全文搜索；hits/out_count 由引擎分配，用 pdf_free_search_hits 释放。 */
pdf_status_t pdf_search(
    pdf_document_t *doc,
    const char *query,
    pdf_search_hit_t **hits,
    size_t *out_count,
    pdf_error_t *error
);
void pdf_free_search_hits(pdf_search_hit_t *hits, size_t count);

/* ------------------------------------------------------------------ */
/* 渲染                                                                */
/* ------------------------------------------------------------------ */

/**
 * 同步渲染（供 Rust 线程池封装为异步）。
 * 成功返回 PDF_OK 并填充 bitmap；bitmap.data 用 pdf_free_bitmap 释放。
 */
pdf_status_t pdf_render(
    pdf_document_t *doc,
    const pdf_render_request_t *request,
    pdf_bitmap_t *out,
    pdf_error_t *error
);
void pdf_free_bitmap(pdf_bitmap_t *bitmap);

/**
 * 取消令牌：渲染线程池在每批瓦片开始前检查该标志。
 * 与前端 AbortController 语义对应。
 */
pdf_status_t pdf_render_set_cancelled(pdf_document_t *doc, int cancelled);

/* ------------------------------------------------------------------ */
/* 编辑与保存 (Phase 2)                                                */
/* ------------------------------------------------------------------ */

/** 增量更新保存（<50ms，保留数字签名）。 */
pdf_status_t pdf_save_incremental(pdf_document_t *doc, const char *path, pdf_error_t *error);

/** QPDF 全量重写：清理僵尸对象 + 对象流压缩 + 线性化。 */
pdf_status_t pdf_save_optimized(pdf_document_t *doc, const char *path, pdf_error_t *error);

pdf_status_t pdf_rotate_page(pdf_document_t *doc, int page, int degrees, pdf_error_t *error);
pdf_status_t pdf_delete_page(pdf_document_t *doc, int page, pdf_error_t *error);

/** 序列化命令为 JSON，写入 WAL。 */
pdf_status_t pdf_apply_command_json(pdf_document_t *doc, const char *json, pdf_error_t *error);

/* ------------------------------------------------------------------ */
/* 内存释放                                                            */
/* ------------------------------------------------------------------ */

void pdf_free_string(char *s);
void pdf_free_buffer(void *p);
const char *pdf_engine_version(void);

/* ------------------------------------------------------------------ */
/*  原生内容流文本提取与编辑（PDFium FPDFText / FPDFPageObj）        */
/* ------------------------------------------------------------------ */

/**
 * 提取指定页的文本对象包围盒与内容（JSON 数组：[{index, x, y, w, h, text}]）。
 * 返回的指针须由调用方使用 pdf_free_buffer 释放。
 */
char* pdf_extract_text_objects(pdf_document_t* doc, int page_index);

/**
 * 替换指定页中某个文本对象的内容并重新生成页面 Content Stream。
 * @return 0 成功，非 0 失败
 */
int pdf_set_text_object(pdf_document_t* doc, int page_index, int obj_index, const char* utf8_text);

char* pdf_extract_text_objects(pdf_document_t* doc, int page_index);
int pdf_set_text_object(pdf_document_t* doc, int page_index, int obj_index, const char* utf8_text);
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
);

/** 合并多个 PDF 文件（paths 为以 '|' 分隔的 UTF-8 路径列表） */
int pdf_merge_files(const char* joined_paths, const char* output_path);

/** 拆分 PDF（1-based 闭区间 [start_page, end_page]） */
int pdf_split_file(const char* input_path, int start_page, int end_page, const char* output_path);

/** 为所有页面添加斜向半透明文字水印（支持颜色、字号、字体、透明度、密度 1~4） */
int pdf_add_watermark(
    pdf_document_t* doc,
    const char* utf8_text,
    const char* hex_color,
    float opacity,
    float font_size,
    const char* font_name,
    int density
);

/** 添加标准 PDF 注释（/Text 便签） */
int pdf_add_comment_annot(pdf_document_t* doc, int page_index, float x, float y, const char* utf8_text);

/** 在指定位置添加电子签名印章（写入原生文本/边框对象） */
int pdf_add_signature_stamp(pdf_document_t* doc, int page_index, float x, float y, const char* utf8_signer);

/** 提取 AcroForm 表单字段 JSON：[{page, name, value}] */
char* pdf_get_form_fields_json(pdf_document_t* doc);

/** 设置表单字段值（写入 Widget Annotation /V） */
int pdf_set_form_field_value(pdf_document_t* doc, int page_index, const char* field_name, const char* utf8_value);

/** 在指定位置插入 RGBA 图像（用于插图片与手写签名印章） */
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
);

/** 密文涂黑：永久移除矩形区域内的文本/图像对象并覆盖不可逆黑框 */
int pdf_redact_rect(pdf_document_t* doc, int page_index, float x, float y, float w, float h);

/** 原生旋转指定页（delta_deg 为 90 的倍数） */
int pdf_rotate_page_native(pdf_document_t* doc, int page_index, int delta_deg);

/** 原生删除指定页 */
int pdf_delete_page_native(pdf_document_t* doc, int page_index);

/** 原生插入空白页（page_index 为 0-based 插入位置） */
int pdf_insert_blank_page_native(pdf_document_t* doc, int page_index, float width, float height);

/** 原生重排页面顺序（order_csv 为 1-based 页码列表，如 "3,1,2"） */
int pdf_reorder_pages_native(const char* input_path, const char* order_csv, const char* output_path);

/** AES-256 加密保存 PDF（桌面端使用 QPDF R=6） */
int pdf_encrypt_save(const char* input_path, const char* output_path, const char* user_pw, const char* owner_pw);

/** 提取指定页的全部批注（含 InkList 笔迹点与 Text 便签内容），返回 JSON 数组字符串，用 pdf_free_string 释放 */
char* pdf_get_annotations_json(pdf_document_t* doc, int page_index);

/** 更新指定页第 annot_index 个批注的 Contents 文本 */
int pdf_update_comment_annot(pdf_document_t* doc, int page_index, int annot_index, const char* utf8_text);

/** 移除指定页第 annot_index 个批注 */
int pdf_remove_annot_at(pdf_document_t* doc, int page_index, int annot_index);

#ifdef __cplusplus
}
#endif

#endif /* PDF_ENGINE_H */
