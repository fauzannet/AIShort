use image::codecs::jpeg::JpegEncoder;
use image::imageops::{overlay, FilterType};
use image::{DynamicImage, GenericImageView, ImageFormat, Rgb, RgbImage};
use rayon::prelude::*;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub fn compose_vision_comparison_grid_native(
    visual_cache_dir: &Path,
    candidate_paths: &[String],
) -> Option<PathBuf> {
    if candidate_paths.len() < 2 {
        return None;
    }
    let count = candidate_paths.len().min(4);
    let paths: Vec<String> = candidate_paths.iter().take(count).cloned().collect();

    let panels: Vec<Option<RgbImage>> = paths
        .into_par_iter()
        .map(|p| {
            let img = image::open(Path::new(&p)).ok()?;
            let (w, h) = img.dimensions();
            if w == 0 || h == 0 {
                return None;
            }
            let resized = img.resize(320, 320, FilterType::Triangle);
            Some(resized.to_rgb8())
        })
        .collect();

    if panels.iter().filter(|p| p.is_some()).count() < 2 {
        return None;
    }

    let mut canvas = RgbImage::from_pixel(640, 640, Rgb([16, 16, 20]));
    for (idx, panel_opt) in panels.into_iter().enumerate() {
        let Some(panel) = panel_opt else {
            continue;
        };
        let cell_x = ((idx % 2) as i64) * 320;
        let cell_y = ((idx / 2) as i64) * 320;
        let pw = panel.width() as i64;
        let ph = panel.height() as i64;
        let offset_x = cell_x + ((320 - pw).max(0) / 2);
        let offset_y = cell_y + ((320 - ph).max(0) / 2);
        overlay(&mut canvas, &panel, offset_x, offset_y);
    }

    let grid_path = visual_cache_dir.join(format!("grid_{}.jpg", Uuid::new_v4()));
    let tmp_path = visual_cache_dir.join(format!("tmp_grid_{}.jpg", Uuid::new_v4()));
    let write_ok = (|| -> Option<()> {
        let mut out_file = fs::File::create(&tmp_path).ok()?;
        let encoder = JpegEncoder::new_with_quality(&mut out_file, 85);
        DynamicImage::ImageRgb8(canvas)
            .write_with_encoder(encoder)
            .ok()?;
        Some(())
    })()
    .is_some();

    if write_ok && fs::rename(&tmp_path, &grid_path).is_ok() {
        Some(grid_path)
    } else {
        let _ = fs::remove_file(&tmp_path);
        let _ = fs::remove_file(&grid_path);
        None
    }
}

pub fn normalize_image_bytes_native(
    bytes: &[u8],
    out_path: &Path,
    as_png: bool,
    max_dim: u32,
) -> Option<(u32, u32)> {
    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return None;
    }
    let scaled = if w > max_dim || h > max_dim {
        img.resize(max_dim, max_dim, FilterType::Triangle)
    } else {
        img
    };
    let (rw, rh) = scaled.dimensions();
    let even_w = (rw & !1).max(2);
    let even_h = (rh & !1).max(2);
    let final_img = if even_w != rw || even_h != rh {
        scaled.crop_imm(0, 0, even_w, even_h)
    } else {
        scaled
    };

    let tmp_out = out_path.with_file_name(format!(
        "tmp_{}_{}",
        Uuid::new_v4(),
        out_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("norm.jpg")
    ));

    let save_ok = if as_png {
        final_img.save_with_format(&tmp_out, ImageFormat::Png).is_ok()
    } else {
        (|| -> Option<()> {
            let mut f = fs::File::create(&tmp_out).ok()?;
            let enc = JpegEncoder::new_with_quality(&mut f, 88);
            DynamicImage::ImageRgb8(final_img.to_rgb8())
                .write_with_encoder(enc)
                .ok()?;
            Some(())
        })()
        .is_some()
    };

    if save_ok && (fs::rename(&tmp_out, out_path).is_ok() || out_path.exists()) {
        Some((even_w, even_h))
    } else {
        let _ = fs::remove_file(&tmp_out);
        None
    }
}
