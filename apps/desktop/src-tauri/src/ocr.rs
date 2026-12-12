use base64::Engine;
use image::{imageops::FilterType, GenericImageView, ImageFormat};
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};

static DET_MODEL: &[u8] = include_bytes!("../models/ch_PP-OCRv3_det_infer.onnx");
static REC_MODEL: &[u8] = include_bytes!("../models/ch_PP-OCRv3_rec_infer.onnx");
static KEYS_TXT: &str = include_str!("../models/ppocr_keys_v1.txt");

#[derive(Debug, Serialize)]
pub struct OcrLineBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub text: String,
}

struct OcrEngineState {
    det: Mutex<Session>,
    rec: Mutex<Session>,
    keys: Vec<String>,
}

static OCR_STATE: OnceLock<Result<OcrEngineState, String>> = OnceLock::new();

fn get_engine() -> Result<&'static OcrEngineState, String> {
    let res = OCR_STATE.get_or_init(|| {
        let env = ort::init().with_name("pdf-studio-ocr").build().map_err(|e| e.to_string())?;
        let det = Session::builder(&env)
            .map_err(|e| e.to_string())?
            .commit_from_memory(DET_MODEL)
            .map_err(|e| format!("加载 det 模型失败: {}", e))?;
        let rec = Session::builder(&env)
            .map_err(|e| e.to_string())?
            .commit_from_memory(REC_MODEL)
            .map_err(|e| format!("加载 rec 模型失败: {}", e))?;

        let mut keys: Vec<String> = vec!["blank".to_string()];
        for line in KEYS_TXT.lines() {
            keys.push(line.to_string());
        }
        keys.push(" ".to_string());

        Ok(OcrEngineState {
            det: Mutex::new(det),
            rec: Mutex::new(rec),
            keys,
        })
    });
    res.as_ref().map_err(|e| e.clone())
}

pub fn recognize_png_base64(png_b64: &str) -> Result<Vec<OcrLineBox>, String> {
    let engine = get_engine()?;
    let png_bytes = base64::engine::general_purpose::STANDARD
        .decode(png_b64)
        .map_err(|e| format!("Base64 解码失败: {}", e))?;
    let img = image::load_from_memory_with_format(&png_bytes, ImageFormat::Png)
        .map_err(|e| format!("PNG 解码失败: {}", e))?;

    let (orig_w, orig_h) = img.dimensions();
    if orig_w == 0 || orig_h == 0 {
        return Ok(Vec::new());
    }

    // Resize to max side 1600 and multiple of 32 for DBNet detection (preserve small PDF text)
    let max_side = 1600.0f32;
    let ratio = (max_side / (orig_w.max(orig_h) as f32)).min(1.0);
    let det_w = (((orig_w as f32 * ratio) / 32.0).round().max(1.0) * 32.0) as u32;
    let det_h = (((orig_h as f32 * ratio) / 32.0).round().max(1.0) * 32.0) as u32;

    let resized = img.resize_exact(det_w, det_h, FilterType::Triangle).to_rgb8();
    // PaddleOCR models expect BGR order
    let mean = [0.485f32, 0.456, 0.406];
    let std = [0.229f32, 0.224, 0.225];
    let hw = (det_h * det_w) as usize;
    let mut det_vec = vec![0.0f32; 3 * hw];
    for (x, y, px) in resized.enumerate_pixels() {
        let pos = (y * det_w + x) as usize;
        for c in 0..3 {
            det_vec[c * hw + pos] = (px[2 - c] as f32 / 255.0 - mean[c]) / std[c];
        }
    }

    let det_tensor = Tensor::from_array(([1usize, 3, det_h as usize, det_w as usize], det_vec)).map_err(|e| e.to_string())?;
    let boxes = {
        let mut det_sess = engine.det.lock().map_err(|e| e.to_string())?;
        let outputs = det_sess.run(ort::inputs![det_tensor]).map_err(|e| e.to_string())?;
        let (shape, data) = outputs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let map_h = shape[2] as usize;
        let map_w = shape[3] as usize;
        extract_boxes(data, map_w, map_h, orig_w as f32 / det_w as f32, orig_h as f32 / det_h as f32)
    };

    let mut results = Vec::new();
    let mut rec_sess = engine.rec.lock().map_err(|e| e.to_string())?;

    for (bx, by, bw, bh) in boxes {
        let x0 = (bx.floor() as u32).min(orig_w.saturating_sub(1));
        let y0 = (by.floor() as u32).min(orig_h.saturating_sub(1));
        let cw = (bw.ceil() as u32).max(2).min(orig_w - x0);
        let ch = (bh.ceil() as u32).max(2).min(orig_h - y0);

        let crop = img.crop_imm(x0, y0, cw, ch);
        let rec_h = 48u32;
        let rec_w = (((cw as f32 / ch as f32) * rec_h as f32).ceil() as u32).max(32).min(1280);
        let rec_img = crop.resize_exact(rec_w, rec_h, FilterType::Triangle).to_rgb8();

        let rhw = (rec_h * rec_w) as usize;
        let mut rec_vec = vec![0.0f32; 3 * rhw];
        for (x, y, px) in rec_img.enumerate_pixels() {
            let pos = (y * rec_w + x) as usize;
            for c in 0..3 {
                rec_vec[c * rhw + pos] = (px[2 - c] as f32 / 255.0 - 0.5) / 0.5;
            }
        }

        let rec_tensor = Tensor::from_array(([1usize, 3, rec_h as usize, rec_w as usize], rec_vec)).map_err(|e| e.to_string())?;
        let outputs = rec_sess.run(ort::inputs![rec_tensor]).map_err(|e| e.to_string())?;
        let (rshape, rdata) = outputs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let steps = rshape[1] as usize;
        let classes = rshape[2] as usize;

        let text = ctc_decode(rdata, steps, classes, &engine.keys);
        if !text.trim().is_empty() {
            results.push(OcrLineBox {
                x: bx,
                y: by,
                w: bw,
                h: bh,
                text,
            });
        }
    }

    Ok(results)
}

fn extract_boxes(
    prob: &[f32],
    w: usize,
    h: usize,
    scale_x: f32,
    scale_y: f32,
) -> Vec<(f32, f32, f32, f32)> {
    let mut visited = vec![false; w * h];
    let mut boxes = Vec::new();
    let mut queue = VecDeque::new();

    for sy in 0..h {
        for sx in 0..w {
            let idx = sy * w + sx;
            if visited[idx] || prob[idx] < 0.3 {
                continue;
            }
            visited[idx] = true;
            queue.push_back((sx, sy));
            let (mut min_x, mut min_y, mut max_x, mut max_y) = (sx, sy, sx, sy);
            let mut count = 0usize;

            while let Some((cx, cy)) = queue.pop_front() {
                count += 1;
                min_x = min_x.min(cx);
                min_y = min_y.min(cy);
                max_x = max_x.max(cx);
                max_y = max_y.max(cy);

                for (dx, dy) in [(-1isize, 0isize), (1, 0), (0, -1), (0, 1)] {
                    let nx = cx as isize + dx;
                    let ny = cy as isize + dy;
                    if nx >= 0 && ny >= 0 && (nx as usize) < w && (ny as usize) < h {
                        let nidx = (ny as usize) * w + (nx as usize);
                        if !visited[nidx] && prob[nidx] >= 0.3 {
                            visited[nidx] = true;
                            queue.push_back((nx as usize, ny as usize));
                        }
                    }
                }
            }

            if count >= 4 {
                let raw_w = (max_x - min_x + 1) as f32;
                let raw_h = (max_y - min_y + 1) as f32;
                let pad_y = (raw_h * 0.65).max(4.0);
                let pad_x = (raw_h * 0.6).max(4.0);
                let x = ((min_x as f32 - pad_x).max(0.0)) * scale_x;
                let y = ((min_y as f32 - pad_y).max(0.0)) * scale_y;
                let bw = (raw_w + pad_x * 2.0) * scale_x;
                let bh = (raw_h + pad_y * 2.0) * scale_y;
                boxes.push((x, y, bw, bh));
            }
        }
    }

    boxes.sort_by(|a, b| {
        if (a.1 - b.1).abs() < 12.0 {
            a.0.total_cmp(&b.0)
        } else {
            a.1.total_cmp(&b.1)
        }
    });
    boxes
}

fn ctc_decode(logits: &[f32], steps: usize, classes: usize, keys: &[String]) -> String {
    let mut out = String::new();
    let mut prev_idx = 0usize;
    for t in 0..steps {
        let row = &logits[t * classes..(t + 1) * classes];
        let mut best_idx = 0usize;
        let mut best_val = f32::NEG_INFINITY;
        for (c, &v) in row.iter().enumerate() {
            if v > best_val {
                best_val = v;
                best_idx = c;
            }
        }
        if best_idx != 0 && best_idx != prev_idx {
            if let Some(ch) = keys.get(best_idx) {
                out.push_str(ch);
            }
        }
        prev_idx = best_idx;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ocr_smoke() {
        let p = std::env::temp_dir().join("ocr_test.png");
        let bytes = std::fs::read(&p).expect("missing ocr_test.png");
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        let res = recognize_png_base64(&b64);
        println!("REAL OCR RESULT: {:?}", res);
        assert!(res.is_ok(), "OCR failed: {:?}", res.err());
    }
}
