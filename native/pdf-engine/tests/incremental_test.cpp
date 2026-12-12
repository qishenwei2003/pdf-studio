/*
 * 增量保存验证程序：
 * 1. 打开带签名的 PDF
 * 2. 通过 pdf_apply_command_json 加高亮批注
 * 3. pdf_save_incremental 增量保存
 * 4. 验证输出文件保留原文件前缀（增量更新的核心特征）
 */
#include "pdf_engine.h"
#include <cstdio>
#include <cstring>
#include <chrono>
#include <string>

int main(int argc, char** argv) {
    if (argc < 3) {
        std::fprintf(stderr, "用法: %s <input.pdf> <output.pdf>\n", argv[0]);
        return 2;
    }
    const char* in = argv[1];
    const char* out = argv[2];

    pdf_engine_init();

    pdf_error_t err{};
    pdf_document_t* doc = pdf_document_open_path(in, nullptr, &err);
    if (!doc) {
        std::fprintf(stderr, "打开失败: %s\n", err.message ? err.message : "?");
        return 1;
    }
    std::printf("页数: %d\n", pdf_document_page_count(doc));

    // 加高亮批注（PDF User Space 坐标）
    const char* cmd = "{\"commands\":[{\"op\":\"highlight\",\"page\":1,\"rect\":[60,700,300,730],\"color\":[255,214,51],\"contents\":\"engine test\"}]}";
    pdf_status_t st = pdf_apply_command_json(doc, cmd, &err);
    std::printf("应用批注: %s\n", st == PDF_OK ? "OK" : "FAIL");

    // 增量保存 + 计时
    auto t0 = std::chrono::high_resolution_clock::now();
    st = pdf_save_incremental(doc, out, &err);
    auto t1 = std::chrono::high_resolution_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::printf("增量保存: %s (%.2f ms)\n", st == PDF_OK ? "OK" : "FAIL", ms);
    if (st != PDF_OK && err.message) std::fprintf(stderr, "错误: %s\n", err.message);

    pdf_document_close(doc);
    pdf_engine_shutdown();

    // 验证增量特性：输出文件应包含原文件的字节前缀
    FILE* fi = std::fopen(in, "rb");
    FILE* fo = std::fopen(out, "rb");
    if (fi && fo) {
        std::fseek(fi, 0, SEEK_END); long in_size = std::ftell(fi); std::rewind(fi);
        std::fseek(fo, 0, SEEK_END); long out_size = std::ftell(fo); std::rewind(fo);
        long check = in_size < 200 ? in_size : 200;
        std::string a(check, '\0'), b(check, '\0');
        std::fread(&a[0], 1, check, fi);
        std::fread(&b[0], 1, check, fo);
        std::printf("原文件 %ld bytes, 输出 %ld bytes, 前缀一致: %s\n",
                    in_size, out_size, a == b ? "YES" : "NO");
        std::fclose(fi); std::fclose(fo);
    }

    return st == PDF_OK ? 0 : 1;
}
