#include "pdf_engine.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

int main(int argc, char** argv) {
    if (argc < 2) {
        std::printf("Usage: pdf_cli <cmd> ...\n");
        return 1;
    }
    pdf_engine_init();
    std::string cmd = argv[1];
    int rc = 0;

    if (cmd == "merge" && argc >= 4) {
        rc = pdf_merge_files(argv[2], argv[3]);
    } else if (cmd == "split" && argc >= 6) {
        rc = pdf_split_file(argv[2], std::atoi(argv[3]), std::atoi(argv[4]), argv[5]);
    } else if (cmd == "watermark" && argc >= 5) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        float opacity = static_cast<float>(std::atof(argv[4]));
        float font_size = (argc >= 6) ? static_cast<float>(std::atof(argv[5])) : 36.0f;
        const char* font_name = (argc >= 7) ? argv[6] : "simhei";
        int density = (argc >= 8) ? std::atoi(argv[7]) : 1;
        const char* hex_color = (argc >= 9) ? argv[8] : "#b41e1e";
        rc = pdf_add_watermark(doc, argv[3], hex_color, opacity, font_size, font_name, density);
        if (rc == 0) pdf_save_incremental(doc, argv[2], &err);
        pdf_document_close(doc);
    } else if (cmd == "sign" && argc >= 7) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        rc = pdf_add_signature_stamp(doc, std::atoi(argv[3]) - 1, static_cast<float>(std::atof(argv[4])), static_cast<float>(std::atof(argv[5])), argv[6]);
        if (rc == 0) pdf_save_incremental(doc, argv[2], &err);
        pdf_document_close(doc);
    } else if (cmd == "comment" && argc >= 7) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        rc = pdf_add_comment_annot(doc, std::atoi(argv[3]) - 1, static_cast<float>(std::atof(argv[4])), static_cast<float>(std::atof(argv[5])), argv[6]);
        if (rc == 0) pdf_save_incremental(doc, argv[2], &err);
        pdf_document_close(doc);
    } else if (cmd == "forms" && argc >= 3) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        char* json = pdf_get_form_fields_json(doc);
        if (json) { std::printf("%s\n", json); pdf_free_string(json); }
        pdf_document_close(doc);
    } else if (cmd == "set_form" && argc >= 6) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        rc = pdf_set_form_field_value(doc, std::atoi(argv[3]) - 1, argv[4], argv[5]);
        if (rc == 0) pdf_save_incremental(doc, argv[2], &err);
        pdf_document_close(doc);
    } else if (cmd == "extract_text" && argc >= 4) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        char* json = pdf_extract_text_objects(doc, std::atoi(argv[3]) - 1);
        if (json) { std::printf("%s\n", json); pdf_free_string(json); }
        pdf_document_close(doc);
    } else if (cmd == "redact" && argc >= 8) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        rc = pdf_redact_rect(doc, std::atoi(argv[3]) - 1, static_cast<float>(std::atof(argv[4])), static_cast<float>(std::atof(argv[5])), static_cast<float>(std::atof(argv[6])), static_cast<float>(std::atof(argv[7])));
        if (rc == 0) pdf_save_incremental(doc, argv[2], &err);
        pdf_document_close(doc);
    } else if (cmd == "rotate" && argc >= 5) {
        pdf_error_t err{};
        pdf_document_t* doc = pdf_document_open_path(argv[2], nullptr, &err);
        if (!doc) { std::fprintf(stderr, "open failed: %s\n", err.message); return 2; }
        rc = pdf_rotate_page_native(doc, std::atoi(argv[3]) - 1, std::atoi(argv[4]));
        if (rc == 0) pdf_save_incremental(doc, argv[2], &err);
        pdf_document_close(doc);
    } else if (cmd == "reorder" && argc >= 5) {
        rc = pdf_reorder_pages_native(argv[2], argv[3], argv[4]);
    } else if (cmd == "encrypt" && argc >= 6) {
        rc = pdf_encrypt_save(argv[2], argv[3], argv[4], argv[5]);
    } else {
        std::fprintf(stderr, "Unknown or invalid command: %s\n", cmd.c_str());
        return 1;
    }

    pdf_engine_shutdown();
    return rc;
}
