use crate::video_engine::TimelineClip;
use std::path::Path;

pub(crate) fn encoder_args_for(encoder: &str, target_fps: u32) -> Vec<&'static str> {
    let is_60 = target_fps >= 60;
    match encoder {
        "h264_nvenc" => {
            if is_60 {
                vec![
                    "-c:v", "h264_nvenc", "-preset", "p2", "-rc", "vbr", "-cq", "20", "-b:v",
                    "12M", "-maxrate", "16M", "-pix_fmt", "yuv420p",
                ]
            } else {
                vec![
                    "-c:v", "h264_nvenc", "-preset", "p3", "-rc", "vbr", "-cq", "21", "-b:v",
                    "8M", "-maxrate", "12M", "-pix_fmt", "yuv420p",
                ]
            }
        }
        "h264_amf" => vec![
            "-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "21", "-qp_p", "21",
            "-pix_fmt", "yuv420p",
        ],
        "h264_qsv" => vec!["-c:v", "h264_qsv", "-global_quality", "21", "-pix_fmt", "nv12"],
        "h264_videotoolbox" => vec![
            "-c:v",
            "h264_videotoolbox",
            "-b:v",
            if is_60 { "12M" } else { "8M" },
            "-allow_sw",
            "1",
            "-pix_fmt",
            "yuv420p",
        ],
        _ => vec![
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-threads", "0", "-pix_fmt",
            "yuv420p",
        ],
    }
}

pub(crate) fn resolve_drawtext_font_for_style(
    family: Option<&str>,
    bold: bool,
    italic: bool,
) -> Option<String> {
    let fam = family.unwrap_or("Arial").trim().to_lowercase();
    let mut candidates: Vec<&str> = Vec::new();
    if fam.contains("impact") {
        candidates.push("C:\\Windows\\Fonts\\impact.ttf");
    } else if fam.contains("georgia") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\georgiaz.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\georgiab.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\georgiai.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\georgia.ttf"),
        }
    } else if fam.contains("trebuchet") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\trebucbi.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\trebucbd.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\trebucit.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\trebuc.ttf"),
        }
    } else if fam.contains("courier") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\courbi.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\courbd.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\couri.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\cour.ttf"),
        }
    } else if fam.contains("segoe") {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\segoeuiz.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\segoeuib.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\segoeuii.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\segoeui.ttf"),
        }
    } else {
        match (bold, italic) {
            (true, true) => candidates.push("C:\\Windows\\Fonts\\arialbi.ttf"),
            (true, false) => candidates.push("C:\\Windows\\Fonts\\arialbd.ttf"),
            (false, true) => candidates.push("C:\\Windows\\Fonts\\ariali.ttf"),
            _ => candidates.push("C:\\Windows\\Fonts\\arial.ttf"),
        }
    }
    candidates.extend_from_slice(&[
        "C:\\Windows\\Fonts\\arialbd.ttf",
        "C:\\Windows\\Fonts\\segoeuib.ttf",
        "C:\\Windows\\Fonts\\arial.ttf",
        "C:\\Windows\\Fonts\\segoeui.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ]);
    for c in candidates {
        if Path::new(c).exists() {
            return Some(c.replace('\\', "/").replace(':', "\\:"));
        }
    }
    None
}

pub(crate) fn escape_drawtext_text(raw: &str) -> String {
    raw.replace('\\', "\\\\")
        .replace(':', "\\:")
        .replace('\'', "\\'")
        .replace('%', "\\%")
}

pub(crate) fn resolve_export_dimensions(aspect_ratio: Option<&str>) -> (u32, u32) {
    match aspect_ratio.unwrap_or("9:16").trim() {
        "16:9" => (1920, 1080),
        "1:1" => (1080, 1080),
        "4:5" => (1080, 1350),
        _ => (1080, 1920),
    }
}

fn resolve_xfade_name(transition_mode: Option<&str>) -> Option<&'static str> {
    match transition_mode.unwrap_or("cut").trim().to_lowercase().as_str() {
        "fade" => Some("fade"),
        "fadefast" => Some("fadefast"),
        "fadeslow" => Some("fadeslow"),
        "fadeblack" => Some("fadeblack"),
        "fadewhite" => Some("fadewhite"),
        "fadegrays" => Some("fadegrays"),
        "dissolve" => Some("dissolve"),
        "slide" | "slideleft" => Some("slideleft"),
        "slideright" => Some("slideright"),
        "slideup" => Some("slideup"),
        "slidedown" => Some("slidedown"),
        "smoothleft" => Some("smoothleft"),
        "smoothright" => Some("smoothright"),
        "smoothup" => Some("smoothup"),
        "smoothdown" => Some("smoothdown"),
        "coverleft" => Some("coverleft"),
        "coverright" => Some("coverright"),
        "coverup" => Some("coverup"),
        "coverdown" => Some("coverdown"),
        "revealleft" => Some("revealleft"),
        "revealright" => Some("revealright"),
        "revealup" => Some("revealup"),
        "revealdown" => Some("revealdown"),
        "wipeleft" => Some("wipeleft"),
        "wiperight" => Some("wiperight"),
        "wipeup" => Some("wipeup"),
        "wipedown" => Some("wipedown"),
        "wipetl" => Some("wipetl"),
        "wipetr" => Some("wipetr"),
        "wipebl" => Some("wipebl"),
        "wipebr" => Some("wipebr"),
        "diagtl" => Some("diagtl"),
        "diagtr" => Some("diagtr"),
        "diagbl" => Some("diagbl"),
        "diagbr" => Some("diagbr"),
        "hlslice" => Some("hlslice"),
        "hrslice" => Some("hrslice"),
        "vuslice" => Some("vuslice"),
        "vdslice" => Some("vdslice"),
        "zoom" | "zoomin" => Some("zoomin"),
        "circleopen" => Some("circleopen"),
        "circleclose" => Some("circleclose"),
        "circlecrop" => Some("circlecrop"),
        "rectcrop" => Some("rectcrop"),
        "distance" => Some("distance"),
        "radial" => Some("radial"),
        "horzopen" => Some("horzopen"),
        "horzclose" => Some("horzclose"),
        "vertopen" => Some("vertopen"),
        "vertclose" => Some("vertclose"),
        "hblur" => Some("hblur"),
        "pixelize" => Some("pixelize"),
        "squeezeh" => Some("squeezeh"),
        "squeezev" => Some("squeezev"),
        "hlwind" => Some("hlwind"),
        "hrwind" => Some("hrwind"),
        "vuwind" => Some("vuwind"),
        "vdwind" => Some("vdwind"),
        _ => None,
    }
}

pub(crate) fn build_ffmpeg_color_filter(preset: &str, intensity: f64) -> Option<String> {
    let t = intensity.clamp(0.0, 1.0);
    if preset == "none" || t <= 0.01 {
        return None;
    }
    match preset {
        "vibrant" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3}",
            1.0 + 0.32 * t,
            1.0 + 0.07 * t,
            0.02 * t
        )),
        "warm" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}",
            1.0 + 0.18 * t,
            1.0 + 0.05 * t,
            0.07 * t,
            0.02 * t,
            -0.06 * t
        )),
        "crisp" => Some(format!(
            "eq=contrast={:.3}:brightness={:.3}:saturation={:.3}",
            1.0 + 0.16 * t,
            0.015 * t,
            1.0 + 0.12 * t
        )),
        "cool" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3},colorbalance=rs={:.3}:bs={:.3}",
            1.0 - 0.06 * t,
            1.0 + 0.06 * t,
            -0.06 * t,
            0.08 * t
        )),
        "vintage" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3}:gamma={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}:rh={:.3}:bh={:.3}",
            1.0 - 0.24 * t,
            1.0 - 0.08 * t,
            0.035 * t,
            1.0 + 0.06 * t,
            0.11 * t,
            0.04 * t,
            -0.12 * t,
            0.08 * t,
            -0.09 * t
        )),
        "kodak" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:gamma={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}:rm={:.3}:bm={:.3}:rh={:.3}:gh={:.3}:bh={:.3}",
            1.0 + 0.12 * t,
            1.0 + 0.10 * t,
            1.0 - 0.03 * t,
            0.06 * t,
            0.02 * t,
            -0.05 * t,
            0.05 * t,
            -0.06 * t,
            0.07 * t,
            0.03 * t,
            -0.04 * t
        )),
        "vhs" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}:rh={:.3}:bh={:.3}",
            1.0 - 0.18 * t,
            1.0 - 0.10 * t,
            0.04 * t,
            0.07 * t,
            -0.05 * t,
            0.09 * t,
            0.05 * t,
            -0.04 * t
        )),
        "sepia" => Some(format!(
            "eq=contrast={:.3},colorchannelmixer=rr={:.3}:rg={:.3}:rb={:.3}:gr={:.3}:gg={:.3}:gb={:.3}:br={:.3}:bg={:.3}:bb={:.3}",
            1.0 + 0.05 * t,
            1.0 - 0.607 * t,
            0.769 * t,
            0.189 * t,
            0.349 * t,
            1.0 - 0.314 * t,
            0.168 * t,
            0.272 * t,
            0.534 * t,
            1.0 - 0.869 * t
        )),
        "cinematic" => Some(format!(
            "eq=contrast={:.3}:saturation={:.3}:brightness={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}:rm={:.3}:bm={:.3}:rh={:.3}:gh={:.3}:bh={:.3}",
            1.0 + 0.14 * t,
            1.0 + 0.08 * t,
            -0.01 * t,
            -0.10 * t,
            0.02 * t,
            0.11 * t,
            0.06 * t,
            -0.04 * t,
            0.09 * t,
            0.02 * t,
            -0.08 * t
        )),
        "moody" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3}:gamma={:.3},colorbalance=rs={:.3}:bs={:.3}",
            1.0 - 0.32 * t,
            1.0 + 0.18 * t,
            -0.05 * t,
            1.0 - 0.07 * t,
            -0.04 * t,
            0.05 * t
        )),
        "noir" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3}",
            (1.0 - t).max(0.0),
            1.0 + 0.26 * t,
            -0.02 * t
        )),
        "golden" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}:rh={:.3}:gh={:.3}:bh={:.3}",
            1.0 + 0.22 * t,
            1.0 + 0.04 * t,
            0.025 * t,
            0.12 * t,
            0.05 * t,
            -0.10 * t,
            0.10 * t,
            0.04 * t,
            -0.06 * t
        )),
        "pastel" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3}:gamma={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}",
            1.0 - 0.12 * t,
            1.0 - 0.12 * t,
            0.055 * t,
            1.0 + 0.08 * t,
            0.04 * t,
            0.02 * t,
            0.05 * t
        )),
        "cyber" => Some(format!(
            "eq=saturation={:.3}:contrast={:.3}:brightness={:.3},colorbalance=rs={:.3}:gs={:.3}:bs={:.3}:rh={:.3}:bh={:.3}",
            1.0 + 0.26 * t,
            1.0 + 0.16 * t,
            -0.01 * t,
            0.06 * t,
            -0.06 * t,
            0.14 * t,
            0.07 * t,
            0.10 * t
        )),
        _ => None,
    }
}

pub(crate) fn resolve_boundary_transitions(
    clips: &[TimelineClip],
    global_mode: Option<&str>,
) -> Vec<Option<(&'static str, f64)>> {
    let mut out = Vec::with_capacity(clips.len());
    for (i, clip) in clips.iter().enumerate() {
        if i == 0 {
            out.push(None);
            continue;
        }
        let prev = &clips[i - 1];
        let mode_ref = clip.transition_in.as_deref().or(global_mode);
        let max_safe = (prev.duration.min(clip.duration) * 0.45).max(0.0);
        if max_safe < 0.12 {
            out.push(None);
            continue;
        }
        if let Some(xf) = resolve_xfade_name(mode_ref) {
            let dur = clip.transition_duration.unwrap_or(0.35).clamp(0.12, max_safe);
            out.push(Some((xf, dur)));
        } else {
            out.push(None);
        }
    }
    out
}

pub(crate) fn build_timeline_base_video_filters(
    clips: &[TimelineClip],
    boundary_transitions: &[Option<(&'static str, f64)>],
    scale_mode: &str,
    out_w: u32,
    out_h: u32,
    target_fps: u32,
    audio_duration: f64,
    v_base_label: &str,
) -> Vec<String> {
    let mut filter_parts = Vec::with_capacity(clips.len() * 3 + 4);
    for (i, clip) in clips.iter().enumerate() {
        let speed = clip.speed.unwrap_or(1.0).clamp(0.5, 2.0);
        let zoom = clip.zoom.unwrap_or(1.0).clamp(1.0, 2.0);
        let pan_x = clip.pan_x.unwrap_or(0.0).clamp(-1.0, 1.0);
        let pan_y = clip.pan_y.unwrap_or(0.0).clamp(-1.0, 1.0);

        let mut xforms: Vec<String> = Vec::new();
        if clip.flip_h.unwrap_or(false) {
            xforms.push("hflip".to_string());
        }
        match clip.rotation.unwrap_or(0) {
            90 => xforms.push("transpose=1".to_string()),
            180 => xforms.push("hflip,vflip".to_string()),
            270 => xforms.push("transpose=2".to_string()),
            _ => {}
        }

        let target_w = ((((out_w as f64) * zoom) / 2.0).round() as i32 * 2).max(out_w as i32);
        let target_h = ((((out_h as f64) * zoom) / 2.0).round() as i32 * 2).max(out_h as i32);
        let scale_filter = if scale_mode == "fit" && zoom <= 1.01 {
            format!("scale={out_w}:{out_h}:force_original_aspect_ratio=decrease:flags=bilinear,pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:color=black")
        } else if scale_mode == "fit" {
            format!(
                "scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=bilinear,pad=max(iw\\,{out_w}):max(ih\\,{out_h}):(ow-iw)/2:(oh-ih)/2:color=black,crop={out_w}:{out_h}:'max(0,min(iw-{out_w},(iw-{out_w})/2+({pan_x:.3})*(iw-{out_w})/2))':'max(0,min(ih-{out_h},(ih-{out_h})/2+({pan_y:.3})*(ih-{out_h})/2))'"
            )
        } else {
            format!(
                "scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=bilinear,crop={out_w}:{out_h}:'max(0,min(iw-{out_w},(iw-{out_w})/2+({pan_x:.3})*(iw-{out_w})/2))':'max(0,min(ih-{out_h},(ih-{out_h})/2+({pan_y:.3})*(ih-{out_h})/2))'"
            )
        };
        xforms.push(scale_filter);

        if let Some(color_f) = build_ffmpeg_color_filter(
            clip.color_preset.as_deref().unwrap_or("none"),
            clip.filter_intensity.unwrap_or(1.0),
        ) {
            xforms.push(color_f);
        }

        let next_fade = if i + 1 < clips.len() {
            boundary_transitions[i + 1].map(|(_, d)| d).unwrap_or(0.0)
        } else {
            0.0
        };
        let extra_pad = if next_fade > 0.0 { 0.05 } else { 0.0 };
        let clip_trim = clip.duration + next_fade + extra_pad;
        let xform_chain = xforms.join(",");
        let pad_tail = if next_fade > 0.0 {
            format!(",tpad=stop_mode=clone:stop_duration={:.3}", next_fade + 0.10)
        } else {
            String::new()
        };
        let pts_prefix = if (speed - 1.0).abs() <= 0.005 {
            "setpts=PTS-STARTPTS".to_string()
        } else {
            format!("setpts=(PTS-STARTPTS)/{speed:.4}")
        };
        if target_fps > 30 {
            filter_parts.push(format!(
                "[{i}:v]{pts_prefix},trim=duration={clip_trim:.4},setpts=PTS-STARTPTS,{xform_chain},fps={target_fps}{pad_tail},trim=duration={clip_trim:.4},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[v{i}]"
            ));
        } else {
            filter_parts.push(format!(
                "[{i}:v]{pts_prefix},fps={target_fps}{pad_tail},trim=duration={clip_trim:.4},setpts=PTS-STARTPTS,{xform_chain},setsar=1,format=yuv420p[v{i}]"
            ));
        }
    }

    let has_any_xfade = boundary_transitions.iter().any(|t| t.is_some());
    if has_any_xfade && clips.len() >= 2 {
        let n_clips = clips.len();
        let mut concat_parts: Vec<String> = Vec::with_capacity(n_clips * 2);

        for i in 0..n_clips {
            let dur = clips[i].duration;
            let d_in = if i > 0 {
                boundary_transitions[i].map(|(_, d)| d).unwrap_or(0.0)
            } else {
                0.0
            };
            let d_out = if i + 1 < n_clips {
                boundary_transitions[i + 1].map(|(_, d)| d).unwrap_or(0.0)
            } else {
                0.0
            };
            let need_head = d_in > 0.0;
            let need_tail = d_out > 0.0;

            if need_head && need_tail {
                filter_parts.push(format!("[v{i}]split=3[vh{i}][vb{i}][vt{i}]"));
                filter_parts.push(format!(
                    "[vh{i}]trim=start=0:duration={:.4},setpts=PTS-STARTPTS[head{i}]",
                    d_in + 0.04
                ));
                filter_parts.push(format!(
                    "[vb{i}]trim=start={d_in:.4}:end={dur:.4},setpts=PTS-STARTPTS[body{i}]"
                ));
                filter_parts.push(format!(
                    "[vt{i}]trim=start={dur:.4}:duration={:.4},setpts=PTS-STARTPTS[tail{i}]",
                    d_out + 0.04
                ));
            } else if need_head {
                filter_parts.push(format!("[v{i}]split=2[vh{i}][vb{i}]"));
                filter_parts.push(format!(
                    "[vh{i}]trim=start=0:duration={:.4},setpts=PTS-STARTPTS[head{i}]",
                    d_in + 0.04
                ));
                filter_parts.push(format!(
                    "[vb{i}]trim=start={d_in:.4}:end={dur:.4},setpts=PTS-STARTPTS[body{i}]"
                ));
            } else if need_tail {
                filter_parts.push(format!("[v{i}]split=2[vb{i}][vt{i}]"));
                filter_parts.push(format!(
                    "[vb{i}]trim=start=0:end={dur:.4},setpts=PTS-STARTPTS[body{i}]"
                ));
                filter_parts.push(format!(
                    "[vt{i}]trim=start={dur:.4}:duration={:.4},setpts=PTS-STARTPTS[tail{i}]",
                    d_out + 0.04
                ));
            }
        }

        for i in 0..n_clips {
            if i > 0 {
                if let Some((xf_name, d)) = boundary_transitions[i] {
                    let prev_i = i - 1;
                    filter_parts.push(format!(
                        "[tail{prev_i}][head{i}]xfade=transition={xf_name}:duration={d:.4}:offset=0,trim=duration={d:.4},setpts=PTS-STARTPTS[tr{i}]"
                    ));
                    concat_parts.push(format!("[tr{i}]"));
                }
            }
            let has_edge = (i > 0 && boundary_transitions[i].is_some())
                || (i + 1 < n_clips && boundary_transitions[i + 1].is_some());
            if has_edge {
                concat_parts.push(format!("[body{i}]"));
            } else {
                concat_parts.push(format!("[v{i}]"));
            }
        }

        let joined_parts = concat_parts.concat();
        filter_parts.push(format!(
            "{joined_parts}concat=n={}:v=1:a=0,trim=duration={:.6},setpts=PTS-STARTPTS{v_base_label}",
            concat_parts.len(),
            audio_duration
        ));
    } else {
        let mut concat_inputs = String::new();
        for i in 0..clips.len() {
            concat_inputs.push_str(&format!("[v{i}]"));
        }
        filter_parts.push(format!(
            "{concat_inputs}concat=n={}:v=1:a=0,trim=duration={:.6},setpts=PTS-STARTPTS{v_base_label}",
            clips.len(),
            audio_duration
        ));
    }
    filter_parts
}

pub(crate) fn resolve_hwaccel_for_encoder(encoder: &str) -> &'static str {
    match encoder {
        "h264_nvenc" => "cuda",
        "h264_qsv" => "qsv",
        "h264_videotoolbox" => "videotoolbox",
        "h264_amf" => "d3d11va",
        _ => "auto",
    }
}
