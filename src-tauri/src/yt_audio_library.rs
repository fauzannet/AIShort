use crate::audio_dsp::extract_audio_waveform_and_beats;
use crate::env_manager::{create_std_command, get_ffmpeg_and_ffprobe, get_storage_root, AppState};
use crate::video_engine::MasterAudioAsset;
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtAudioTrackItem {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub genre: String,
    pub mood: String,
    pub duration_sec: f64,
    pub size_label: String,
    pub download_url: String,
    pub downloaded: bool,
    pub local_path: Option<String>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredTrackMeta {
    id: String,
    title: String,
    artist: String,
    genre: String,
    mood: String,
    duration_sec: f64,
    size_label: String,
    download_url: String,
    source: String,
}

struct YtAudioSpec {
    id: &'static str,
    title: &'static str,
    artist: &'static str,
    genre: &'static str,
    mood: &'static str,
    duration_sec: f64,
    size_label: &'static str,
    archive_id: &'static str,
    file_name: &'static str,
}

const YT_AUDIO_CATALOG: &[YtAudioSpec] = &[
    YtAudioSpec {
        id: "yt-kurt-cheel",
        title: "Kurt",
        artist: "Cheel",
        genre: "Lo-Fi & Chill",
        mood: "Santai",
        duration_sec: 198.1,
        size_label: "7.6 MB",
        archive_id: "youtube-audio-library",
        file_name: "Kurt - Cheel.mp3",
    },
    YtAudioSpec {
        id: "yt-violet-vape-cheel",
        title: "Violet Vape",
        artist: "Cheel",
        genre: "Lo-Fi & Chill",
        mood: "Smooth",
        duration_sec: 177.8,
        size_label: "6.8 MB",
        archive_id: "youtube-audio-library",
        file_name: "Violet Vape - Cheel.mp3",
    },
    YtAudioSpec {
        id: "yt-forest-lullabye",
        title: "Forest Lullabye",
        artist: "Asher Fulero",
        genre: "Lo-Fi & Chill",
        mood: "Tenang",
        duration_sec: 169.0,
        size_label: "6.5 MB",
        archive_id: "youtube-audio-library",
        file_name: "Forest Lullabye - Asher Fulero.mp3",
    },
    YtAudioSpec {
        id: "yt-days-like-these",
        title: "Days Like These (Chill Lo-Fi)",
        artist: "Audio Library",
        genre: "Lo-Fi & Chill",
        mood: "Fokus",
        duration_sec: 277.6,
        size_label: "4.2 MB",
        archive_id: "soundcloud-557089965",
        file_name: "No_Copyright_Music_Chill_Lofi_Hip_Hop_Instrumental_Copyright_Free_Music_-_Days_Like_These-557089965.mp3",
    },
    YtAudioSpec {
        id: "yt-spring-in-my-step",
        title: "Spring In My Step",
        artist: "Silent Partner",
        genre: "Upbeat & Vlog",
        mood: "Ceria",
        duration_sec: 118.9,
        size_label: "1.8 MB",
        archive_id: "soundcloud-324601562",
        file_name: "Silent_Partner_-_Spring_In_My_Step_YouTube_Audio_Library_FREE_DOWNLOAD-324601562.mp3",
    },
    YtAudioSpec {
        id: "yt-blue-skies",
        title: "Blue Skies",
        artist: "Silent Partner",
        genre: "Upbeat & Vlog",
        mood: "Positif",
        duration_sec: 163.5,
        size_label: "2.5 MB",
        archive_id: "soundcloud-333635997",
        file_name: "Blue_Skies_-_Silent_Partner_7C_YouTube_Audio_Library-333635997.mp3",
    },
    YtAudioSpec {
        id: "yt-sunny-travel",
        title: "Sunny Travel",
        artist: "Nico Staf",
        genre: "Upbeat & Vlog",
        mood: "Travel",
        duration_sec: 147.6,
        size_label: "5.6 MB",
        archive_id: "sunny-travel-nico-staf",
        file_name: "Sunny Travel - Nico Staf.mp3",
    },
    YtAudioSpec {
        id: "yt-young-and-free",
        title: "Young & Free",
        artist: "Scandinavianz",
        genre: "Upbeat & Vlog",
        mood: "Segar",
        duration_sec: 214.3,
        size_label: "3.3 MB",
        archive_id: "soundcloud-714930043",
        file_name: "Young_Free_-_Scandinavianz_Audio_Library_Release-714930043.mp3",
    },
    YtAudioSpec {
        id: "yt-follow-me-vendredi",
        title: "Follow Me",
        artist: "Vendredi",
        genre: "Upbeat & Vlog",
        mood: "Enerjik",
        duration_sec: 165.0,
        size_label: "2.5 MB",
        archive_id: "soundcloud-830739460",
        file_name: "830739460.mp3",
    },
    YtAudioSpec {
        id: "yt-bike-rides",
        title: "Bike Rides",
        artist: "The Green Orbs",
        genre: "Upbeat & Vlog",
        mood: "Fun",
        duration_sec: 112.0,
        size_label: "4.3 MB",
        archive_id: "free-copyright-music-vol-1-audio-library",
        file_name: "Bike Rides - The Green Orbs.mp3",
    },
    YtAudioSpec {
        id: "yt-air-scott-buckley",
        title: "Air",
        artist: "Scott Buckley",
        genre: "Sinematik",
        mood: "Inspiratif",
        duration_sec: 145.1,
        size_label: "2.2 MB",
        archive_id: "scott-buckley",
        file_name: "Air (CC-BY) [41199233].mp3",
    },
    YtAudioSpec {
        id: "yt-eclipse-scott-buckley",
        title: "Eclipse",
        artist: "Scott Buckley",
        genre: "Sinematik",
        mood: "Epik",
        duration_sec: 253.4,
        size_label: "3.9 MB",
        archive_id: "scott-buckley",
        file_name: "Eclipse (CC-BY) [108262202].mp3",
    },
    YtAudioSpec {
        id: "yt-homeward-scott-buckley",
        title: "Homeward",
        artist: "Scott Buckley",
        genre: "Sinematik",
        mood: "Hangat",
        duration_sec: 158.9,
        size_label: "2.4 MB",
        archive_id: "scott-buckley",
        file_name: "Homeward (CC-BY) [286896503].mp3",
    },
    YtAudioSpec {
        id: "yt-patagonia-scott-buckley",
        title: "Patagonia",
        artist: "Scott Buckley",
        genre: "Sinematik",
        mood: "Petualangan",
        duration_sec: 151.3,
        size_label: "2.3 MB",
        archive_id: "scott-buckley",
        file_name: "Patagonia (CC-BY) [241511249].mp3",
    },
    YtAudioSpec {
        id: "yt-sanctum-scott-buckley",
        title: "Sanctum",
        artist: "Scott Buckley",
        genre: "Sinematik",
        mood: "Dramatis",
        duration_sec: 254.2,
        size_label: "3.9 MB",
        archive_id: "scott-buckley",
        file_name: "Sanctum (CC-BY) [40541851].mp3",
    },
    YtAudioSpec {
        id: "yt-inspirational-piano-strings",
        title: "Inspirational Piano & Strings",
        artist: "Audio Library",
        genre: "Sinematik",
        mood: "Haru",
        duration_sec: 104.8,
        size_label: "4.0 MB",
        archive_id: "soundcloud-174363329",
        file_name: "Inspirational_Cinematic_Piano_and_Strings_-_Free_Background_Music_No_Copyright_Music_Free_Download-174363329.mp3",
    },
    YtAudioSpec {
        id: "yt-the-itch-neffex",
        title: "The Itch (Instrumental)",
        artist: "NEFFEX",
        genre: "Hip-Hop & Beat",
        mood: "Berani",
        duration_sec: 166.1,
        size_label: "6.3 MB",
        archive_id: "youtube-audio-library",
        file_name: "The Itch (Instrumental) - NEFFEX.mp3",
    },
    YtAudioSpec {
        id: "yt-scarlet-fire",
        title: "Scarlet Fire",
        artist: "Otis McDonald",
        genre: "Hip-Hop & Beat",
        mood: "Groovy",
        duration_sec: 142.9,
        size_label: "2.2 MB",
        archive_id: "scarlet-fire_202010",
        file_name: "Scarlet Fire - Otis McDonald.mp3",
    },
    YtAudioSpec {
        id: "yt-drum-and-bass",
        title: "Drum & Bass",
        artist: "YouTube Audio Library",
        genre: "Hip-Hop & Beat",
        mood: "Cepat",
        duration_sec: 210.9,
        size_label: "3.2 MB",
        archive_id: "DrumBassYt",
        file_name: "Drum_Bass.mp3",
    },
    YtAudioSpec {
        id: "yt-queen-dark-trap",
        title: "Queen Dark Trap Beat",
        artist: "No Copyright Beats",
        genre: "Hip-Hop & Beat",
        mood: "Dark",
        duration_sec: 185.2,
        size_label: "4.2 MB",
        archive_id: "nocopyrightmusichiphopfreebeatswithfreedownload",
        file_name: "Queen Dark Trap Beat Hip Hop Instrumental 2019.mp3",
    },
    YtAudioSpec {
        id: "yt-little-fish",
        title: "Little Fish",
        artist: "Quincas Moreira",
        genre: "Akustik & Retro",
        mood: "Playful",
        duration_sec: 122.8,
        size_label: "4.7 MB",
        archive_id: "youtube-audio-library",
        file_name: "Little Fish - Quincas Moreira.mp3",
    },
    YtAudioSpec {
        id: "yt-elevators-need-rock",
        title: "Elevators Need Rock Too",
        artist: "Spence",
        genre: "Akustik & Retro",
        mood: "Retro",
        duration_sec: 121.6,
        size_label: "4.6 MB",
        archive_id: "youtube-audio-library",
        file_name: "Elevators Need Rock Too - Spence.mp3",
    },
    YtAudioSpec {
        id: "yt-about-that-oldie",
        title: "About That Oldie",
        artist: "Vibe Tracks",
        genre: "Akustik & Retro",
        mood: "Klasik",
        duration_sec: 114.1,
        size_label: "4.4 MB",
        archive_id: "free-copyright-music-vol-1-audio-library",
        file_name: "About That Oldie - Vibe Tracks.mp3",
    },
    YtAudioSpec {
        id: "yt-beach-disco",
        title: "Beach Disco",
        artist: "Dougie Wood",
        genre: "Akustik & Retro",
        mood: "Funky",
        duration_sec: 183.7,
        size_label: "7.0 MB",
        archive_id: "free-copyright-music-vol-1-audio-library",
        file_name: "Beach Disco - Dougie Wood.mp3",
    },
    YtAudioSpec {
        id: "yt-back-and-forth",
        title: "Back and Forth",
        artist: "Silent Partner",
        genre: "Akustik & Retro",
        mood: "Ritmis",
        duration_sec: 213.8,
        size_label: "8.2 MB",
        archive_id: "free-copyright-music-vol-1-audio-library",
        file_name: "Back and Forth - Silent Partner.mp3",
    },
    YtAudioSpec {
        id: "yt-nostalgic-piano",
        title: "Nostalgic Piano",
        artist: "AShamaluevMusic",
        genre: "Emosional",
        mood: "Nostalgia",
        duration_sec: 48.1,
        size_label: "1.8 MB",
        archive_id: "soundcloud-202394524",
        file_name: "Nostalgic_Piano_-_FREE_Background_Music_No_Copyright_Music_Free_Download_-_by_AShamaluevMusic-202394524.mp3",
    },
    YtAudioSpec {
        id: "yt-emotional-piano-2",
        title: "Emotional Piano 2",
        artist: "AShamaluevMusic",
        genre: "Emosional",
        mood: "Sedih",
        duration_sec: 51.3,
        size_label: "2.0 MB",
        archive_id: "soundcloud-203065194",
        file_name: "Emotional_Piano_2_-_FREE_Background_Music_No_Copyright_Music_Free_Download_-_by_AShamaluevMusic-203065194.mp3",
    },
    YtAudioSpec {
        id: "yt-alone-sad-vlog",
        title: "Alone (Sad Vlog)",
        artist: "Audio Library",
        genre: "Emosional",
        mood: "Melankolis",
        duration_sec: 160.9,
        size_label: "3.5 MB",
        archive_id: "distance-no-copyright-music-sad-background-music-for-vlog-free-instrumental-music-mp-3-160-k",
        file_name: "Alone - No Copyright Music Sad Emotional Background Music for Vlog Free Instrumental Music(MP3_160K).mp3",
    },
    YtAudioSpec {
        id: "yt-distance-sad-vlog",
        title: "Distance (Sad Vlog)",
        artist: "Audio Library",
        genre: "Emosional",
        mood: "Reflektif",
        duration_sec: 190.8,
        size_label: "3.9 MB",
        archive_id: "distance-no-copyright-music-sad-background-music-for-vlog-free-instrumental-music-mp-3-160-k",
        file_name: "Distance - No Copyright Music Sad Background Music for vlog Free Instrumental Music(MP3_160K).mp3",
    },
];

fn percent_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 16);
    for b in raw.as_bytes() {
        let keep = matches!(
            *b,
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~'
        );
        if keep {
            out.push(*b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn sanitize_track_id(id: &str) -> String {
    let mut out = String::with_capacity(id.len().min(64));
    for ch in id.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('-') {
            out.push('-');
        }
        if out.len() >= 64 {
            break;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "track".to_string()
    } else {
        trimmed
    }
}

fn format_size_label(bytes: u64) -> String {
    if bytes >= 1_048_576 {
        format!("{:.1} MB", bytes as f64 / 1_048_576.0)
    } else {
        format!("{} KB", (bytes / 1024).max(1))
    }
}

fn yt_audio_dir(storage_root: &Path) -> PathBuf {
    storage_root.join("yt-audio-library")
}

fn track_file_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{}.mp3", sanitize_track_id(id)))
}

fn load_stored_meta(dir: &Path) -> HashMap<String, StoredTrackMeta> {
    let meta_path = dir.join("_meta.json");
    fs::read_to_string(&meta_path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_stored_meta(dir: &Path, map: &HashMap<String, StoredTrackMeta>) {
    let meta_path = dir.join("_meta.json");
    if let Ok(text) = serde_json::to_string_pretty(map) {
        let _ = fs::write(&meta_path, text);
    }
}

fn probe_audio_duration(ffprobe_bin: &Path, path: &Path) -> f64 {
    let output = create_std_command(ffprobe_bin)
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
        ])
        .arg(path)
        .output();
    match output {
        Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout)
            .trim()
            .parse::<f64>()
            .unwrap_or(0.0)
            .max(0.0),
        _ => 0.0,
    }
}

fn build_archive_download_url(archive_id: &str, file_name: &str) -> String {
    format!(
        "https://archive.org/download/{}/{}",
        percent_encode_component(archive_id),
        percent_encode_component(file_name)
    )
}

fn clean_online_track_title(file_name: &str, doc_title: &str) -> (String, String) {
    let stem = file_name
        .strip_suffix(".mp3")
        .or_else(|| file_name.strip_suffix(".MP3"))
        .unwrap_or(file_name)
        .replace('_', " ");
    let cleaned = stem
        .replace("YouTube Audio Library", "")
        .replace("Audio Library Release", "")
        .replace("FREE DOWNLOAD", "")
        .replace("Free Download", "")
        .replace("No Copyright Music", "")
        .replace("(MP3 160K)", "")
        .replace("(MP3_160K)", "");
    let normalized = cleaned
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_matches(|c: char| c == '-' || c == '|' || c == '[' || c == ']' || c.is_whitespace())
        .to_string();

    let source_str = if normalized.len() >= 3 && !normalized.chars().all(|c| c.is_ascii_digit()) {
        normalized
    } else {
        doc_title.trim().to_string()
    };

    if let Some((left, right)) = source_str.split_once(" - ") {
        let a = left.trim().to_string();
        let b = right.trim().to_string();
        if !a.is_empty() && !b.is_empty() {
            return (a, b);
        }
    }
    (source_str, "YouTube Audio Library".to_string())
}

#[derive(Debug, Deserialize)]
struct ArchiveSearchResponse {
    response: Option<ArchiveSearchBody>,
}

#[derive(Debug, Deserialize)]
struct ArchiveSearchBody {
    docs: Option<Vec<ArchiveSearchDoc>>,
}

#[derive(Debug, Deserialize)]
struct ArchiveSearchDoc {
    identifier: Option<String>,
    title: Option<String>,
    creator: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct ArchiveFilesResponse {
    result: Option<Vec<ArchiveFileEntry>>,
}

#[derive(Debug, Deserialize)]
struct ArchiveFileEntry {
    name: Option<String>,
    source: Option<String>,
    size: Option<String>,
    length: Option<String>,
}

fn parse_archive_duration(raw: Option<&str>) -> f64 {
    let Some(s) = raw else {
        return 0.0;
    };
    let trimmed = s.trim();
    if let Ok(v) = trimmed.parse::<f64>() {
        return v.max(0.0);
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.len() == 2 {
        let m = parts[0].parse::<f64>().unwrap_or(0.0);
        let sec = parts[1].parse::<f64>().unwrap_or(0.0);
        return (m * 60.0 + sec).max(0.0);
    }
    if parts.len() == 3 {
        let h = parts[0].parse::<f64>().unwrap_or(0.0);
        let m = parts[1].parse::<f64>().unwrap_or(0.0);
        let sec = parts[2].parse::<f64>().unwrap_or(0.0);
        return (h * 3600.0 + m * 60.0 + sec).max(0.0);
    }
    0.0
}

#[tauri::command]
pub async fn list_yt_audio_library(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<YtAudioTrackItem>, String> {
    let storage_root = get_storage_root(&app, &state)?;
    let dir = yt_audio_dir(&storage_root);
    let stored_meta = load_stored_meta(&dir);

    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut items: Vec<YtAudioTrackItem> = Vec::with_capacity(YT_AUDIO_CATALOG.len() + stored_meta.len());

    for spec in YT_AUDIO_CATALOG {
        let p = track_file_path(&dir, spec.id);
        let exists = p.is_file() && fs::metadata(&p).map(|m| m.len() > 10_000).unwrap_or(false);
        seen_ids.insert(sanitize_track_id(spec.id));
        items.push(YtAudioTrackItem {
            id: spec.id.to_string(),
            title: spec.title.to_string(),
            artist: spec.artist.to_string(),
            genre: spec.genre.to_string(),
            mood: spec.mood.to_string(),
            duration_sec: spec.duration_sec,
            size_label: spec.size_label.to_string(),
            download_url: build_archive_download_url(spec.archive_id, spec.file_name),
            downloaded: exists,
            local_path: if exists {
                Some(p.to_string_lossy().to_string())
            } else {
                None
            },
            source: "YouTube Audio Library".to_string(),
        });
    }

    for (key, meta) in stored_meta {
        if seen_ids.contains(&key) {
            continue;
        }
        let p = track_file_path(&dir, &meta.id);
        let exists = p.is_file() && fs::metadata(&p).map(|m| m.len() > 10_000).unwrap_or(false);
        if !exists {
            continue;
        }
        items.push(YtAudioTrackItem {
            id: meta.id,
            title: meta.title,
            artist: meta.artist,
            genre: meta.genre,
            mood: meta.mood,
            duration_sec: meta.duration_sec,
            size_label: meta.size_label,
            download_url: meta.download_url,
            downloaded: true,
            local_path: Some(p.to_string_lossy().to_string()),
            source: meta.source,
        });
    }

    Ok(items)
}

#[tauri::command]
pub async fn search_yt_audio_library_online(
    app: AppHandle,
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<YtAudioTrackItem>, String> {
    let cleaned = query.trim();
    if cleaned.is_empty() {
        return list_yt_audio_library(app, state).await;
    }

    let storage_root = get_storage_root(&app, &state)?;
    let dir = yt_audio_dir(&storage_root);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .tcp_nodelay(true)
        .user_agent("AIShort-AudioLibrary/1.4")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    let search_expr = format!(
        "({}) AND (\"YouTube Audio Library\" OR \"Audio Library\" OR \"No Copyright Music\" OR \"Royalty Free\") AND mediatype:audio",
        cleaned.replace('"', "")
    );
    let url = format!(
        "https://archive.org/advancedsearch.php?q={}&fl[]=identifier,title,creator&rows=12&sort[]=downloads+desc&output=json",
        percent_encode_component(&search_expr)
    );

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Gagal mencari Audio Library online: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Server Audio Library merespons HTTP {}", resp.status()));
    }

    let parsed: ArchiveSearchResponse = resp
        .json()
        .await
        .map_err(|e| format!("Gagal membaca hasil pencarian: {e}"))?;

    let docs = parsed
        .response
        .and_then(|r| r.docs)
        .unwrap_or_default();

    let tasks = docs.into_iter().take(10).map(|doc| {
        let client_ref = client.clone();
        let dir_ref = dir.clone();
        async move {
            let id = doc.identifier?;
            let doc_title = doc.title.unwrap_or_else(|| id.clone());
            let doc_creator = match doc.creator {
                Some(serde_json::Value::String(s)) => s,
                Some(serde_json::Value::Array(arr)) => arr
                    .first()
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                _ => String::new(),
            };

            let meta_url = format!(
                "https://archive.org/metadata/{}/files",
                percent_encode_component(&id)
            );
            let meta_resp = client_ref.get(&meta_url).send().await.ok()?;
            if !meta_resp.status().is_success() {
                return None;
            }
            let files_res: ArchiveFilesResponse = meta_resp.json().await.ok()?;
            let entries = files_res.result.unwrap_or_default();

            let mut out: Vec<YtAudioTrackItem> = Vec::new();
            for entry in entries {
                let Some(name) = entry.name else { continue };
                if !name.to_ascii_lowercase().ends_with(".mp3") {
                    continue;
                }
                if entry.source.as_deref().unwrap_or("") != "original" {
                    continue;
                }
                let size_bytes = entry
                    .size
                    .as_deref()
                    .and_then(|s| s.parse::<u64>().ok())
                    .unwrap_or(0);
                if !(250_000..=18_000_000).contains(&size_bytes) {
                    continue;
                }
                let dur = parse_archive_duration(entry.length.as_deref());
                if dur > 600.0 {
                    continue;
                }

                let (title, parsed_artist) = clean_online_track_title(&name, &doc_title);
                let artist = if !doc_creator.trim().is_empty() && parsed_artist == "YouTube Audio Library" {
                    doc_creator.trim().to_string()
                } else {
                    parsed_artist
                };
                let track_id = sanitize_track_id(&format!("yt-web-{}-{}", id, name));
                let local = track_file_path(&dir_ref, &track_id);
                let exists = local.is_file() && fs::metadata(&local).map(|m| m.len() > 10_000).unwrap_or(false);

                out.push(YtAudioTrackItem {
                    id: track_id,
                    title,
                    artist,
                    genre: "Online Search".to_string(),
                    mood: "Royalty-Free".to_string(),
                    duration_sec: if dur > 1.0 { (dur * 10.0).round() / 10.0 } else { 120.0 },
                    size_label: format_size_label(size_bytes),
                    download_url: build_archive_download_url(&id, &name),
                    downloaded: exists,
                    local_path: if exists {
                        Some(local.to_string_lossy().to_string())
                    } else {
                        None
                    },
                    source: "YouTube Audio Library (Online)".to_string(),
                });
                if out.len() >= 3 {
                    break;
                }
            }
            Some(out)
        }
    });

    let grouped = join_all(tasks).await;
    let mut results: Vec<YtAudioTrackItem> = Vec::new();
    let mut seen_urls: HashSet<String> = HashSet::new();
    for chunk in grouped.into_iter().flatten() {
        for item in chunk {
            if seen_urls.insert(item.download_url.clone()) {
                results.push(item);
            }
            if results.len() >= 20 {
                break;
            }
        }
        if results.len() >= 20 {
            break;
        }
    }

    Ok(results)
}

#[tauri::command]
pub async fn download_yt_audio_track(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    title: String,
    artist: String,
    genre: String,
    mood: String,
    duration_sec: f64,
    size_label: String,
    download_url: String,
) -> Result<MasterAudioAsset, String> {
    if !download_url.starts_with("https://") {
        return Err("URL unduhan audio tidak valid.".to_string());
    }
    let storage_root = get_storage_root(&app, &state)?;
    let dir = yt_audio_dir(&storage_root);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Gagal membuat folder yt-audio-library: {e}"))?;

    let safe_id = sanitize_track_id(&id);
    let dest = track_file_path(&dir, &safe_id);

    if !dest.is_file() || fs::metadata(&dest).map(|m| m.len() <= 10_000).unwrap_or(true) {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(90))
            .tcp_nodelay(true)
            .user_agent("AIShort-AudioLibrary/1.4")
            .build()
            .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

        let resp = client
            .get(&download_url)
            .send()
            .await
            .map_err(|e| format!("Gagal mengunduh \"{}\": {e}", title))?;

        if !resp.status().is_success() {
            return Err(format!(
                "Gagal mengunduh \"{}\" (HTTP {}).",
                title,
                resp.status()
            ));
        }

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Gagal membaca data audio \"{}\": {e}", title))?;

        if bytes.len() <= 10_000 {
            return Err(format!("File audio \"{}\" terlalu kecil atau tidak valid.", title));
        }
        if bytes.starts_with(b"<!DOCTYPE") || bytes.starts_with(b"<html") || bytes.starts_with(b"<HTML") {
            return Err(format!("Server mengembalikan halaman HTML bukan file MP3 untuk \"{}\".", title));
        }

        let tmp = dir.join(format!("{}.part", safe_id));
        fs::write(&tmp, &bytes).map_err(|e| format!("Gagal menulis file sementara: {e}"))?;
        if dest.exists() {
            let _ = fs::remove_file(&dest);
        }
        fs::rename(&tmp, &dest).map_err(|e| format!("Gagal menyimpan file audio: {e}"))?;
    }

    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let dest_for_probe = dest.clone();
    let display_name = if artist.trim().is_empty() || artist == "YouTube Audio Library" {
        format!("{}.mp3", title.trim())
    } else {
        format!("{} - {}.mp3", title.trim(), artist.trim())
    };
    let fallback_dur = duration_sec;

    let (real_dur, peaks, beats) = tokio::task::spawn_blocking(move || {
        let probed = probe_audio_duration(&ffprobe_bin, &dest_for_probe);
        let dur = if probed > 0.2 { probed } else { fallback_dur.max(1.0) };
        let (peaks, beats) = extract_audio_waveform_and_beats(&ffmpeg_bin, &dest_for_probe, 720);
        ((dur * 1000.0).round() / 1000.0, peaks, beats)
    })
    .await
    .map_err(|e| format!("Gagal menganalisis audio: {e}"))?;

    let mut meta_map = load_stored_meta(&dir);
    let actual_size = fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
    meta_map.insert(
        safe_id.clone(),
        StoredTrackMeta {
            id: safe_id,
            title: title.clone(),
            artist,
            genre,
            mood,
            duration_sec: real_dur,
            size_label: if actual_size > 0 {
                format_size_label(actual_size)
            } else {
                size_label
            },
            download_url,
            source: "YouTube Audio Library".to_string(),
        },
    );
    save_stored_meta(&dir, &meta_map);

    Ok(MasterAudioAsset {
        name: display_name,
        path: dest.to_string_lossy().to_string(),
        duration: real_dur,
        waveform_peaks: peaks,
        beat_times: beats,
    })
}

#[tauri::command]
pub async fn load_downloaded_yt_audio_asset(
    app: AppHandle,
    state: State<'_, AppState>,
    local_path: String,
    display_name: String,
) -> Result<MasterAudioAsset, String> {
    let path = PathBuf::from(&local_path);
    if !path.is_file() {
        return Err("File audio belum diunduh atau sudah dihapus.".to_string());
    }
    let (ffmpeg_bin, ffprobe_bin) = get_ffmpeg_and_ffprobe(&app, &state)?;
    let path_clone = path.clone();
    let (dur, peaks, beats) = tokio::task::spawn_blocking(move || {
        let probed = probe_audio_duration(&ffprobe_bin, &path_clone);
        let dur = if probed > 0.2 { probed } else { 1.0 };
        let (peaks, beats) = extract_audio_waveform_and_beats(&ffmpeg_bin, &path_clone, 720);
        ((dur * 1000.0).round() / 1000.0, peaks, beats)
    })
    .await
    .map_err(|e| format!("Gagal memuat audio: {e}"))?;

    Ok(MasterAudioAsset {
        name: display_name,
        path: local_path,
        duration: dur,
        waveform_peaks: peaks,
        beat_times: beats,
    })
}

#[tauri::command]
pub async fn delete_yt_audio_track(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let storage_root = get_storage_root(&app, &state)?;
    let dir = yt_audio_dir(&storage_root);
    let safe_id = sanitize_track_id(&id);
    let p = track_file_path(&dir, &safe_id);
    if p.is_file() {
        let _ = fs::remove_file(&p);
    }
    let mut meta_map = load_stored_meta(&dir);
    if meta_map.remove(&safe_id).is_some() {
        save_stored_meta(&dir, &meta_map);
    }
    Ok(())
}
