# Changelog AIShort

Semua catatan pembaruan (*release log*) per versi tersimpan di file ini dan otomatis dilampirkan ke setiap **GitHub Release**.

## [v1.4.92] - 2026-12-26
### Optimasi & Perbaikan Export
- **Percepatan Filter Warna Export 8× Lebih Ngebut (`lutyuv` Native YUV420p)**: Mengganti seluruh filter warna RGB (`colorbalance` & `colorchannelmixer`) di `export_filters.rs` ke **native `lutyuv` 256-entry lookup table** langsung di ruang warna `yuv420p` tanpa konversi bolak-balik `yuv420p ↔ gbrp`, serta menambahkan `-rc-lookahead 0 -spatial-aq 0` pada `h264_nvenc` agar render 1080×1920 60fps di GPU 4 GB (GTX 1650) berjalan penuh tanpa macet.
- **Anti Thread/RAM Thrashing & Pelepasan VRAM Whisper Sebelum Export**: Membatasi decoder `-threads 2` per input video dan `-filter_complex_threads 4` di `video_engine.rs` & `render_cache.rs` untuk mencegah ledakan ratusan thread & RAM swap pada timeline 20+ klip, serta memanggil `shutdown_whisper_daemon` sebelum export GPU dan Smart Pre-render agar ~1,5–2 GB VRAM Whisper segera bebas.
- **Optimasi Visual Overlay Export (Finite Loop + Native `yuva420p`)**: Mengganti `loop=loop=-1:size=1,fps=60,format=rgba` yang memicu konversi warna per frame menjadi `trim=end_frame=1` + `crop`/`scale` + `format=yuva420p` **1× saja**, dilanjutkan finite `loop=loop={n_frames}` + `overlay=...:format=yuv420:shortest=0`.
- **Perbaikan CFR Transisi `xfade` & ETA Export Stabil**: Menambahkan `fps={target_fps},settb=1/{target_fps}` setelah `setpts=PTS-STARTPTS` pada segmen transisi `[head]`/`[tail]` agar `xfade` tidak error `current rate of 1/0 is invalid`, serta memperbaiki kalkulasi ETA di `ExportProgressModal.tsx` memakai EMA kecepatan encode aktual sejak frame pertama keluar.

## [v1.4.91] - 2026-12-26
### Perbaikan & Fitur Baru
- **Perbaikan Total Layar Video Preview Hitam Setelah Auto-Cut**: Mengubah arsitektur preview ke **Direct-Video-First + WebGL2 Transition/Rust-YUV Engine** di `CenterPreviewPlayer.tsx` & `webglPreviewRenderer.ts` — video klip tunggal tampil langsung lewat hardware DirectComposition `<video>` (bebas layar hitam akibat `webglcontextlost` saat VRAM 4 GB penuh oleh `qwen3-vl:2b`, bebas throttling Chromium `opacity-0`, dan bebas error CORS `asset://`), lengkap dengan deteksi `webglcontextlost`/`webglcontextrestored`, retry otomatis tanpa CORS, stall watchdog 750ms ke Rust `HW D3D11VA`/CPU, dan fallback CSS crossfade mulus saat transisi.
- **Fitur Crop Gambar Overlay (Preview + Inspector + Export FFmpeg)**: Menambahkan kontrol **Crop Gambar** (Kiri, Kanan, Atas, Bawah `0–45%`, preset cepat *Potong Samping*, *Potong Atas/Bawah*, *Fokus Tengah*, serta tombol *Reset Crop*) di panel kanan, **handle seret langsung di 4 tepi gambar** pada kanvas preview, dan pemotongan piksel-akurat 1:1 di export FFmpeg (`crop` sebelum `scale`).
- **Perbaikan Thumbnail Kartu Filter & Semua 40 Transisi WebGL2**: Memperbaiki icon rusak (`404`) pada kartu galeri Filter dengan bundle asset ES import + fallback `onError`, serta memperluas shader transisi WebGL2 ke **18 mode shader** agar seluruh 40 ID transisi (wipe/slide 4 arah, fade black/white/grays, zoom, circle open/close, diagonal, pixelize) tampil akurat.
- **Sinkronisasi Audio Seek Timeline, Smart Cache Instan & Proteksi Mixed-Encoder**: Memperbaiki sinkronisasi audio native Rust `cpal` saat klik ruler timeline/shortcut ketika sedang play, menghilangkan delay 220ms stale preview saat mengubah filter/zoom, serta melindungi penggabungan Smart Render Cache agar tidak melakukan raw `-c:v copy` bila ada segmen yang fallback GPU → `libx264`.
- **Optimasi Performa Backend & 60fps UI**: Menyatukan seluruh 23 `reqwest::Client::builder()` ke 4 **Shared HTTP Connection Pool** (`OnceLock<reqwest::Client>`) di `env_manager.rs`, menambahkan `[profile.release]` (`opt-level = 3`, `lto = "thin"`, `codegen-units = 1`, `strip = true`, `panic = "abort"`) & memangkas dependency tak terpakai di `Cargo.toml`, mengubah Playhead/Timecode/Auto-Follow/Scrubber ke **Zero-React-Re-Render** via DOM ref subscription, serta menambahkan `decoding="async"` & `loading="lazy"` pada seluruh thumbnail gambar.

## [v1.4.9] - 2026-12-26
### Pembaruan Utama
- **Galeri 15 Filter Pro & Intensitas Real-Time**: Menambahkan tab baru **Filter** (`src/lib/filters.ts`, `export_filters.rs`) berisi 15 preset warna profesional (*Vibrant, Warm, Crisp, Cool, Vintage, Kodak, VHS, Sepia, Cinematic, Moody, Noir, Golden, Pastel, Cyber, Original*) dengan slider intensitas `0–100%` dan tombol *Terapkan ke Semua Klip* yang dirender real-time di GPU WebGL2 serta 100% konsisten saat export FFmpeg.
- **Tab Baru YouTube Audio Library (Unduh On-Demand)**: Menambahkan tab **YT Audio** (`yt_audio_library.rs`) dengan **29 track terkurasi** YouTube Audio Library bebas hak cipta lintas 6 genre (*Lo-Fi & Chill, Upbeat & Vlog, Sinematik, Hip-Hop & Beat, Akustik & Retro, Emosional*) plus fitur **Cari Online**; tiap lagu diunduh satu per satu sesuai kebutuhan ke folder aplikasi sebelum diputar preview atau dimasukkan langsung ke track BGM.
- **WebGL2 Zero-Copy 60fps & Perbaikan Total Transisi 1-Frame "Jedug"**: Meng-upgrade `WebglPreviewRenderer` agar membaca tekstur video GPU secara *zero-copy* 60fps (`uploadVideoElement` dengan status `"ok" | "pending" | "error"`), menghapus render ganda 2× GPU per frame, memakai `texSubImage2D` (zero VRAM reallocation), menambahkan swap instan `promoteBToA()` agar 0 frame klip lama berkedip di batas transisi, serta fallback otomatis ke **Native Hardware Video Decoder (`D3D11VA`/`CUDA`/`DXVA2`)** (`preview_engine.rs`) dengan *hybrid accurate seek* untuk codec khusus.
- **100% Native Rust Audio Mixer (`cpal`) & Hemat RAM 50%**: Mengganti seluruh playback audio HTML5/Web Audio ke engine audio WASAPI native Rust (`native_audio_engine.rs`) dengan callback *zero-allocation*, cache PCM `i16` (hemat 50% RAM), *smooth real-time auto-ducking* BGM terhadap VO, dan sinkronisasi clock akurat.
- **Smart Render Cache Per-Klip (2-Worker Paralel) & Edge-Split `xfade` Export**: Menambahkan `render_cache.rs` dengan caching per-segmen klip berbasis hash FNV-1a, pre-render paralel 2-worker + hardware decode, tombol batal & toggle **Auto Idle Pre-render**, reuse **stream-copy (`-c:v copy`)** saat export ulang, serta optimasi **Edge-Split `xfade`** di export agar render dengan transisi jauh lebih ngebut.
- **Impor Video Paralel (`rayon`), Modularisasi & Dokumentasi Spesifikasi**: Memparalelkan `import_raw_videos` (4–6× lebih cepat untuk banyak video), memecah file raksasa (`export_filters.rs`, `bgm_catalog.rs`, `PreviewStageOverlays.tsx`, `TimelinePrimitives.tsx`, `previewTimelineMath.ts`), mengisolasi re-render React 60fps saat playback, serta menambahkan tabel **Persyaratan Sistem (Minimum & Rekomendasi)** di `README.md`.

## [v1.4.8] - 2026-12-26
### Pembaruan Utama
- **Arsitektur Hybrid Native Rust Core + WebGL2 Preview Canvas**: Memperkenalkan `preview_engine.rs` (`decode_preview_frame`, ring buffer playback 10 frame, dan LRU seek cache 48 frame via IPC biner `tauri::ipc::Response`) serta `WebglPreviewRenderer` (`webglPreviewRenderer.ts`) berbasis shader GLSL `#version 300 es` untuk dekode YUV420p BT.709 di GPU lengkap dengan preset warna, crop/fit, transform, dan transisi 2-layer bebas bug decoder Edge WebView2 (beserta toggle cepat **WebGL2 / HTML5** di bar preview).
- **Persistent Resident Whisper (`whisper-server`)**: Menambahkan `whisper_engine.rs` untuk menjaga `whisper-server` tetap hidup di memori/VRAM GPU (CUDA/Vulkan) antar proses transkripsi dengan fallback otomatis ke `whisper-cli` serta pembersihan VRAM otomatis saat AI lokal Ollama dimulai atau aplikasi ditutup.
- **Native Rust Image Engine (`image` + `rayon`) & Audio DSP**: Mengganti komposisi grid `2×2` Vision dan normalisasi gambar JPEG/PNG/WebP ke pemrosesan in-memory Rust (`image_engine.rs`) tanpa spawn proses FFmpeg berulang, serta memisahkan modul `audio_dsp.rs` (`extract_audio_waveform_and_beats`, `has_audio_stream`, `detect_speech_segments`).
- **Modularisasi Frontend & Prioritas Antrean Proxy**: Memecah helper AI settings (`aiSettingsStorage.ts`) dan matematika timeline (`timelineMath.ts`) dari `useEditorStore.ts`, serta menambahkan `prioritize_video_proxy` agar video yang sedang dipilih atau di-preview langsung diprioritaskan di antrean transcode latar belakang.

## [v1.4.7] - 2026-12-24
### Pembaruan Utama
- **Pengaturan AI Universal (Kombinasi Hybrid Lokal & API)**: Memisahkan konfigurasi provider **Vision** dan **Director** (`visionProvider` & `directorProvider`) baik di popover header maupun **AI Model Manager** lengkap dengan preset cepat (**Semua Lokal**, **Hybrid / Vision API + Dir Lokal / Vision Lokal + Dir API**, **Semua API**).
- **Optimasi VRAM 1 Model Lokal di Mode Hybrid**: Memperpanjang `keep_alive` menjadi `15m`, meniadakan bongkar-pasang model antar tahap saat hanya 1 model lokal dipakai, serta menjalankan `prewarm_ollama_model` paralel bersamaan dengan Vision API / prefetch pencarian gambar.
- **Perbaikan UI Panel Progres & Telemetri AI**: Merapikan kartu progres agar netral, presisi (`tabular-nums`), bebas duplikasi metrik latensi, dan bebas pill berlebihan.
- **Shortcut ala CapCut & Replay Otomatis**: Menambahkan aksi `togglePlayback` (`Spasi`, `K`, maupun tombol Play) agar otomatis memutar ulang dari `00:00.0` saat di detik akhir (termasuk setelah menyentuh slider scrubber), plus shortcut `Ctrl+B`/`S`, `V`/`A`, `B`, `Y`, `Q`/`[`, `W`/`]`, `J`/`L`, `ArrowLeft`/`ArrowRight`, `Alt+ArrowLeft`/`Alt+ArrowRight`, `Home`/`End`, `Ctrl+=`/`-`, `Shift+S`, dan `M`.
- **Perbaikan Bug Layar Preview Hitam Gelap**: Memperketat deteksi `needs_webview_compat_proxy` (dimensi ganjil, >1080p/1920p, HDR/BT.2020, profil 10-bit/4:2:2, level tinggi), memproduksi proxy H.264 `main@4.0` tanpa B-frame (`-bf 0`) dengan profil warna `bt709` (`v3_bt709`), serta menambahkan deteksi otomatis *silent black-frame* dan `videoWidth === 0` di `CenterPreviewPlayer.tsx` pada `onLoadedMetadata`, `onLoadedData`, dan `onSeeked`.

## [v1.4.6] - 2026-12-22
### Pembaruan Utama
- **Percepatan Pipeline Auto-Cut & Director (`qwen3:4b` + `qwen3-vl:2b`) Hingga < 10 Menit**: Mengaktifkan `"think": false` pada `generate_storyline_json`, meringkas kandidat Director (`18–28` kandidat paling relevan dengan `54` karakter deskripsi & `3` keyword teratas) pada `num_ctx: 2048` & `dir_predict: 550–1050` agar `qwen3:4b` muat penuh di VRAM 4 GB, memperkecil strip Vision 3-panel menjadi `160×160` (`480×160`) dengan `vision_predict: 150`, serta memfokuskan pre-seleksi adegan dinamis (`max_scenes_per_video` adaptif `2–6`, ambang `sc < 0.28`).
- **Auto Image Lebih Pintar & Lebih Cepat**: Menurunkan jumlah unduhan kandidat per kata dari `9` ke `5` (selaras panel grid `2×2` + cadangan) dengan retry fallback hanya jika kandidat `< 2`, menyisipkan judul & sumber masing-masing panel ke prompt `rerank_grid_with_vision` pada `num_ctx: 2048` agar `qwen3-vl:2b` menilai gambar + teks secara akurat, menaikkan fokus seleksi ke `4–9` momen utama (atau `+3` di atas Suggest Word), serta membatasi fallback generik agar tidak merusak pilihan AI.
- **Optimasi Auto Caption Whisper**: Menjalankan `proofread_subtitle_cues_with_ai` hanya ketika user mengisi Suggest Word atau aturan konteks (`should_ai_proofread`) pada `num_ctx: 2048`, serta mempertahankan cache JSON transkrip ringan (`cache/whisper`) lintas restart sementara cache berat lainnya (`scenes`, `vision`, `thumbs`, `proxies`, `subs_*`) tetap dibersihkan otomatis.

## [v1.4.5] - 2026-12-12
### Pembaruan Utama
- **Perbaikan Layar Video Preview Gelap/Hitam di WebView2**: Menghapus promosi layer paksa `willChange: "transform, opacity"` dan `translateZ(0)` pada dua `<video>` bertumpuk di `CenterPreviewPlayer.tsx`, menyembunyikan slot video tidak aktif (`visibility: "hidden"`, `zIndex: 0`, `pointerEvents: "none"`), memberi jeda 1 tick pada pergantian `setActiveSlot` sebelum slot lama ditimpa klip baru, memperbaiki fallback otomatis saat `videoWidth === 0` (`onLoadedData`) atau file proxy hilang (`handleVideoDecodeError`), menyamakan dukungan audio pada slot B (`slotBIsActive`), serta mencegah loop seek saat audio lebih panjang dari klip video.
- **Auto Hapus Cache Saat Startup/Restart & Aplikasi Ditutup**: Menambahkan `clear_runtime_cache_on_lifecycle` dan `clear_temp_subtitle_files` di `env_manager.rs` yang dipanggil pada hook `.setup(...)` dan `tauri::RunEvent::Exit` di `lib.rs` untuk membersihkan seluruh cache sementara (`scenes`, `vision`, `thumbs`, `proxies`, `whisper`, `subs_*`, `autocut_subs_*.ass`) dengan tetap melindungi file `cache/visuals` yang masih dipakai oleh `autosave.autocut.json` serta menangani thumbnail kosong secara bersih di `LeftMediaPanel.tsx` dan `BottomMagneticTimeline.tsx`.

## [v1.4.4] - 2026-12-12
### Pembaruan Utama
- **Perbaikan CPU Tinggi 99% & Kebocoran Proses `llama-server` Saat Idle**: Memperbaiki `shutdown_ollama_daemon` di `env_manager.rs` agar memanggil `kill_pid_tree` (menghentikan induk `ollama.exe` beserta anak proses `llama-server.exe`) serta menambahkan `cleanup_orphan_llama_servers` berbasis `sysinfo::System` saat shutdown maupun sebelum memulai `ollama serve`.
- **Optimasi VRAM 4 GB Untuk Model Lokal (`qwen3:4b`)**: Menambahkan konfigurasi environment `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, dan `OLLAMA_KEEP_ALIVE=2m` pada `ensure_ollama_daemon_running` agar pemakaian VRAM KV cache lebih hemat dan model lebih muat penuh di GPU dibanding tumpah ke CPU.

## [v1.4.3] - 2026-12-12
### Pembaruan Utama
- **Perbaikan Auto Image & Suggest Word Sebagai Patokan Tambahan**: Menghapus bypass `use_fast_suggest_only` di `visual_sfx_engine.rs` agar ekstraksi AI (`extract_keywords_with_ollama`) tetap berjalan berapapun jumlah Suggest Word yang dimasukkan dan tetap menambahkan entitas visual penting lain di transkrip, menambahkan pass fallback kata benda huruf kecil di `fallback_extract_keywords`, memperlonggar pencocokan & clamp timing, menambah retry kata inti, menaikkan timeout pencarian ke `6000ms`, dan menyimpan cadangan kandidat (`append_visual_cue_with_sfx`) agar tidak menghasilkan `0` gambar.
- **Preview Timeline & Transisi Lintas Video Lebih Mulus Tanpa Jedug**: Memperbaiki `syncElementSource` (`data-auto-play`) serta pre-seek & pre-roll slot standby (`nextBoundaryMeta` & `standbyPreparedKeyRef`) di `CenterPreviewPlayer.tsx` agar file video yang sama tidak gagal pre-seek dan transisi tidak memicu backward seek, menambahkan akselerasi layer GPU (`willChange` / `translateZ(0)`), serta melepas langganan `currentTime` 60fps dari `LeftMediaPanel.tsx` (`LivePlayheadBadge`) agar seluruh panel kiri tidak ikut re-render tiap frame.
- **Percepatan Render Ekspor FFmpeg Dengan Transisi `xfade`**: Memperbaiki urutan filter di `video_engine.rs` (`setpts -> fps -> tpad -> trim -> scale/eq`) yang memangkas overhead `xfade` sekitar ~31% tanpa tambahan buffer RAM, mengurangi decode sisa non-transisi (`0.08s`), memakai `flags=bicubic` pada overlay visual PNG, dan menambahkan `audio_probe_cache` agar file sumber yang sama tidak memicu proses `ffprobe` berulang.

## [v1.4.2] - 2026-12-12
### Pembaruan Utama
- **Perbaikan Teks & Subtitle Tidak Muncul di Editor Preview**: Mengubah class tumpukan layer overlay teks (`z-[15]`) dan subtitle (`z-20`) di `CenterPreviewPlayer.tsx` menggantikan `z-15` yang tidak valid di Tailwind v3 agar tidak tertutup layer video.
- **Perbaikan Auto Caption Whisper Lebih Akurat & Tidak Patah**: Menghapus flag `-ml 1` dan `-sow` di `subtitle_engine.rs`, menstabilkan alignment amplop suara agar frasa tidak terjepit menjadi `0.2s`, mendeteksi token offset yang menumpuk, menyambung jeda antar-cue pendek agar teks tetap terbaca sesuai VO, serta memperbarui hash cache Whisper (`v2_seg_align`).
- **Percepatan Render Ekspor Multi-Klip (`h264_nvenc`)**: Menonaktifkan `-hwaccel` per-input untuk ekspor multi-klip (`> 3` klip) agar VRAM 4 GB tidak habis untuk belasan sesi decoder paralel, memindahkan filter `scale` (`flags=bilinear`) sebelum `fps`, menghapus pass `fps` ganda setelah `concat`, mengaktifkan multithread `-threads 0` / `-filter_complex_threads 0`, dan memakai preset NVENC `p2`/`p3`.
- **Preview Transisi Foto Asli & Hover-Only Anti-Lag**: Mengganti ilustrasi kartu transisi dengan kedua gambar referensi (`transition-a.jpg` & `transition-b.jpg`), membungkus `TransitionMiniPreview` dengan `React.memo`, dan mengaktifkan animasi hanya pada kartu yang sedang disorot kursor.

## [v1.4.1] - 2026-12-12
### Pembaruan Utama
- **Perbaikan Auto-Cut Anti-Freeze & Pemanfaatan 100% Video Referensi**: Memperbaiki kasus klip pendek yang dipaksa meregang hingga `12s–18.5s` dan membeku di frame terakhir (`source_duration` + `clip_source_limit` di `video_engine.rs` & `recalculateTimeline` di `useEditorStore.ts`), menskalakan jumlah cut agar bertambah mengikuti banyaknya video referensi (`variety_target`, maks `48` slot), memastikan setiap video referensi pasti terpakai (termasuk promosi fallback di `auto_generate_cut` & sisipan di `refine_picks_with_vibe`), serta membersihkan kebocoran teks `<think>` (seperti `"think Okay let"`) di `ollama_manager.rs` + memperbarui versi cache Vision (`|v4`).
- **40 Transisi Video FFmpeg `xfade` + Preview Animasi Langsung**: Menambahkan tab galeri **Transisi** (`src/lib/transitions.ts` & `TransitionMiniPreview.tsx`) lengkap dengan ilustrasi preview animasi (`Live: ON`), drag-and-drop maupun klik pada batas antarklip timeline, panel **Pengaturan Transisi**, rendering preview dua-slot di `CenterPreviewPlayer.tsx`, ekspor FFmpeg `xfade`, serta tampilan nama klip yang lebih ringkas dan rapi di bagian atas klip timeline.
- **Music Backsound On-Demand dari GitHub & Pemutar Preview**: Memindahkan paket 6 trek `assets/default-bgm/` keluar dari bundel installer agar ukuran rilis lebih ringan (pengguna dapat mengunduh per-trek atau semua trek ke folder data aplikasi lewat tombol unduh), lengkap dengan tombol **Play/Pause** untuk mendengarkan preview musik sebelum dimasukkan ke timeline.
- **Persistensi Pilihan Model AI**: Menyimpan pilihan provider serta model Vision/Director ke `localStorage` sehingga tidak berubah kembali ke default saat aplikasi dibuka ulang.

## [v1.4.0] - 2026-12-11
### Pembaruan Utama
- **Rilis v1.4.0 (Paket Musik Backsound Default, Grid Kandidat 3×3 & Auto Image Cepat)**: Mengonsolidasikan bundel **6 track Music Backsound default** (`Medieval.m4a`, `Arabian Oud.m4a`, `Chill Ambient.m4a`, `Acoustic Story.m4a`, `European Folk.m4a`, `Oriental Guzheng.m4a`) untuk installer maupun versi portabel, pencarian gambar **Grid 3×3 penuh (`9/9`)** yang lebih luwes terhadap variasi konteks serta cadangan URL CDN, percepatan pipeline Auto Image (`FuturesUnordered` + *circuit breaker* AI), serta perbaikan stabilitas ekspor `-fps_mode` FFmpeg dan build TypeScript `useEditorStore.ts`.

## [v1.3.10] - 2026-12-11
### Pembaruan Utama
- **Perbaikan Deteksi `-fps_mode` FFmpeg (`-h long`)**: Memperbaiki `ffmpeg_fps_mode_flag` di `env_manager.rs` agar memeriksa `ffmpeg -hide_banner -h long` (membaca `stdout` & `stderr`), karena opsi `-fps_mode` pada FFmpeg modern (8.x / 2026) tidak muncul di output `-h` dasar dan sebelumnya memicu fallback keliru ke `-vsync` saat ekspor video (`h264_nvenc` maupun `libx264`).
- **Auto Image & Pencarian Gambar Lebih Luas (Ambil Semua Konteks + Grid 3×3 Penuh `9/9`)**: Memperbaiki `infer_category_from_query` agar kueri tempat/negara (mis. `"kelantan malaysia"`) tidak keliru terkunci ke kategori `"map"`, menambahkan toleransi ejaan fuzzy (`token_similarity >= 0.70`), melonggarkan ambang skor, resolusi (`120x90`), ukuran (`800` byte), rasio aspek (`0.25..=3.60`), menambahkan `fallback_url` (`orig_url` Brave / `turl` Bing CDN), menaikkan batas scan Brave ke `28`, serta menambahkan pengisian bertahap hingga `9` kandidat dengan UI **Grid 3×3 (`9` slot)** di `RightDetailsPanel.tsx`.
- **Percepatan Pipeline Auto Image (`FuturesUnordered` + Circuit Breaker AI)**: Melewati spawn `ffmpeg.exe` untuk gambar JPEG/PNG valid `<= 1.2 MB`, memakai streaming `FuturesUnordered` yang berhenti segera begitu `9` kandidat siap, menunda Openverse/DDG ke jalur cadangan, menaikkan konkurensi pencarian paralel, serta mencegah retry berantai saat model lokal timeout.
- **6 Track Music Backsound Default Bawaan (`default-bgm`)**: Membundel 6 lagu latar default (`Medieval.m4a`, `Arabian Oud.m4a`, `Chill Ambient.m4a`, `Acoustic Story.m4a`, `European Folk.m4a`, `Oriental Guzheng.m4a`) ke installer & portable ZIP, memuat metadata/waveform paralel ter-cache via `list_default_bgm_assets`, dan menampilkannya otomatis di daftar **Music Backsound**.

## [v1.3.9] - 2026-12-11
### Pembaruan Utama
- **Pencarian Gambar Web Lebih Akurat (`search_brave_images`) & Kurangi Dominasi Openverse**: Menambahkan integrasi pencarian gambar web via Brave Images (`decode_brave_origin_url` + penyaringan host watermark stok sebelum scoring + `Referer` CDN), menurunkan prioritas Openverse (`score - 25` serta dibatasi maksimal 1 item hanya sebagai cadangan bila hasil utama kurang), dan memberi prioritas lebih tinggi untuk hasil foto bersih dari Web Search, Wikimedia, Wikipedia, Pexels, dan Unsplash.
- **Percepatan Download Update Paralel 4 Koneksi**: Mengoptimalkan `updater_engine.rs` memakai `build_github_download_client` (HTTP/1.1 + `tcp_nodelay`), pengecekan `HEAD` untuk `Accept-Ranges: bytes`, pengunduhan paralel 4 segmen `Range` dengan `BufWriter`, dan pembacaan kecepatan *moving-window* agar update tidak lagi macet di `0.1 MB/s`.
- **Pembersihan Compiler Warning Rust**: Menghapus fungsi/field tidak terpakai (`emit_ai_telemetry_from_ollama_value` di `ollama_manager.rs`, `resolve_drawtext_font` di `video_engine.rs`, dan field `KeywordPlanItem.duration` di `visual_sfx_engine.rs`) sehingga build bersih tanpa warning.

## [v1.3.8] - 2026-12-11
### Pembaruan Utama
- **Perbaikan Error Ekspor FFmpeg (`Unrecognized option 'vsync'`)**: Menambahkan helper `ffmpeg_fps_mode_flag` di `env_manager.rs` untuk mendeteksi dukungan `-fps_mode` pada FFmpeg modern (5.1–8.x) maupun fallback `-vsync` pada FFmpeg lawas, lalu menerapkannya di pipeline ekspor (`video_engine.rs`) dan analisis adegan (`clip_scorer.rs`) agar ekspor video (dengan maupun tanpa voice over, GPU `h264_nvenc` maupun CPU `libx264`) berjalan lancar tanpa error opsi argumen.

## [v1.3.7] - 2026-12-10
### Pembaruan Utama
- **Perbaikan Akurasi Pencarian Gambar (Wikimedia HTTP 429, Openverse & Anti-Decoy Bing)**: Menambahkan `User-Agent` resmi (`AIShort/1.3.7`) pada `download_and_normalize_image`, `search_wikipedia_images`, dan `search_wikimedia_commons` agar pengunduhan foto Wikimedia tidak lagi terkena `HTTP 429`, menambahkan sumber foto baru **Openverse API** (`search_openverse_images`), menambahkan normalisasi kata pengantar Indonesia (`strip_indonesian_query_wrappers` & `hit_meta_matches_token` sehingga `"Suku Aztec"` akurat mencocokkan `"Aztec"`/`"Aztek"`), memblokir host clipart/slide di `is_low_quality_host_or_url`, dan menghapus mode *fallback* `allow_unmatched` Bing/DDG agar kartu meleset tidak ikut masuk ke kandidat.

## [v1.3.6] - 2026-12-10
### Pembaruan Utama
- **Perbaikan Edit Konteks Gambar & Tambah Gambar Manual**: Menyinkronkan langsung input **Konteks / Label** dan **Cari Gambar** ke state store agar teks tidak kembali seperti semula saat di-unselect, menambahkan form **Tambah Gambar Manual (Cari Otomatis)** (`addManualVisualCueWithSearch`) di tab **Gambar** & panel kanan, menyaring slide materi/presentasi (`score_image_hit_with_mode`), menambahkan mode *fallback* pencarian (`search_visual_candidates` + `format=yuvj420p`), serta menampilkan placeholder aman saat gambar overlay belum terpilih.
- **UI Pengaturan Teks & Visual Overlay Lebih Profesional**: Memperbarui panel **Teks Overlay** dengan textarea multi-baris, tombol **Bold / Italic / Kapital (`AA`)**, pemilih **Jenis Font**, preset ukuran **S / M / L / XL**, slider **Jarak Huruf**, swatch warna + **Custom Color Picker**, pengatur warna & opasitas Pill / ketebalan Outline, serta tombol posisi cepat **Atas / Tengah / Bawah** yang tersinkron ke preview dan export FFmpeg `drawtext`; panel **Visual Overlay** juga mendapat pemilih **Animasi Masuk** dan preset posisi cepat.
- **Suggest Word Pencarian Kata Mirip Terdekat**: Menambahkan pencocokan kemiripan kata (`tokenSimilarity` / `token_similarity`) di **Suggest Word** (UI badge `~kataDetik`) dan backend `resolve_precise_word_timing` agar kata yang ejaannya meleset atau tidak disebut persis di transkrip tetap dipetakan ke segmen VO terdekat pada zona `>= 10s`.

## [v1.3.5] - 2026-12-09
### Pembaruan Utama
- **Perbaikan Black Screen Preview Video (Auto-Deteksi Codec & Transcode H.264)**: Menambahkan pemeriksaan `codec_name` dan `pix_fmt` saat impor media (`needs_webview_compat_proxy`), konversi otomatis ke proxy `yuv420p` H.264 (`transcode_webview_proxy_sync`), command `ensure_video_proxy`, fallback thumbnail `yuvj420p`, serta pemulihan otomatis saat `<video>` gagal decode (`handleVideoDecodeError` + `syncElementSource`) agar klip non-H.264/10-bit/MKV tetap tampil normal tanpa layar hitam.
- **Dukungan Fullscreen Preview & Window Aplikasi**: Menambahkan mode layar penuh untuk **Preview Player** (tombol Maximize/Minimize di bar kontrol, shortcut `F` dan `Esc` dengan penskalaan subtitle/overlay otomatis) serta mode layar penuh **Window Aplikasi** lewat command `toggle_window_fullscreen` (tombol di header kanan & shortcut global `F11`).
- **Penambahan Model Whisper Kuantisasi & Ollama Multimodal/Director**: Menambahkan varian Whisper `small-q5_1` (~190 MB) dan `medium-q8_0` (~823 MB), memperbarui klasifikasi Vision `gemma3`, serta menambahkan katalog model `gemma3:4b`, `gemma3:12b`, `qwen2.5vl:7b`, `qwen3:1.7b`, `qwen2.5:3b`, dan `qwen2.5:7b` di **AI Model Manager** dan `README.md`.

## [v1.3.4] - 2026-12-09
### Pembaruan Utama
- **Percepatan Auto Gambar & Mode Cepat Suggest Word**: Mengubah unduhan kandidat gambar menjadi paralel (`join_all`) lengkap dengan cache hash URL (`vis_url_{hash}`) agar proses Regenerate tidak mengunduh & memproses ulang gambar yang sama, memasang timeout ketat tiap scraper (`2.5s–3.8s`), menjalankan preload VRAM Vision bersamaan dengan pengunduhan kandidat, serta memetakan langsung daftar `>= 3` **Suggest Word** ke timestamp VO tanpa melewati antrean LLM evaluasi transkrip yang lambat.
- **Vision AI & Kualitas Gambar Lebih Tajam**: Menurunkan `cand_limit` ke `3`, memangkas `num_predict` & timeout Vision Grid 2×2, hanya menjalankan retry Vision kedua jika gambar pertama tidak relevan dan skor `< 4.0`, menaikkan filter Bing ke `imagesize-large`, serta memperketat penalti diagram/vector (`-220`).
- **Penyaring Kata Benda Konkret & Tempat Anti-Filler**: Menambahkan validator `is_generic_category_or_role_word`, `is_adjective_or_descriptor_word`, dan `is_non_concrete_token` beserta pembaruan prompt & fallback agar Auto Gambar otomatis menolak frasa kategori/sifat abstrak seperti `"series makanan"`, `"hidangan istimewa"`, `"pusat penghasil"`, atau `"kaum elite"` tanpa memblokir kata wajib dari user.

## [v1.3.3] - 2026-12-09
### Pembaruan Utama
- **Presisi Timestamp VO & Normalisasi Aksen Auto Gambar**: Memperketat `resolve_precise_word_timing` agar tidak lagi menempelkan kata kunci ke cue yang keliru (menambah kecocokan `contextSentence` di seluruh transkrip, anchor `[idx@detik]`, serta membuang item jika kata tidak ada di VO), menambahkan pelipatan aksen Latin (`Périgord` ↔ `Perigord`), dan menurunkan batas jarak antar gambar (`0.75s`) supaya entitas berdekatan seperti `pohon ek` → `hazelnut` dan `Yunani` → `Romawi` tampil lengkap sesuai ucapan.
- **Form Suggest Word di Menu Gambar (Terhubung ke Auto Caption & Auto Gambar)**: Menambahkan input & chip **Suggest Word** di tab **Gambar** lengkap dengan deteksi posisi detik terhadap caption saat ini dan saran cepat 1-klik dari VO; daftar kata ini ikut dikirim ke `initial_prompt` Whisper & `AI Proofread` untuk menjaga ejaan Auto Caption sekaligus diprioritaskan muncul tepat waktu saat **Auto Gambar & SFX**.
- **Pencarian & Verifikasi Gambar Lebih Akurat**: Menyamakan `num_ctx = 3072` di **Evaluasi Transkrip** agar model Vision tidak reload ulang, menurunkan ambang kelolosan ekstraksi entitas (`5.8`) dan Vision Grid untuk kata wajib user, serta memperluas pengenalan kata peta/wilayah (`Romawi`, `Périgord`, `carte`, `region`, `empire`).

## [v1.3.2] - 2026-12-08
### Pembaruan Utama
- **Optimasi Thinking AI (Vision Cepat + Director Tetap Cerdas)**: Menambahkan `"think": false` pada analisis frame Vision (`qwen3`/`deepseek-r1`) dan `AI Proofread` agar output JSON tidak terpotong atau memicu retry, sambil tetap mempertahankan mode *thinking* penuh pada **AI Director** (`generate_storyline_json`) dengan alias ID pendek (`"0"`, `"1"`, dst.) serta batas `num_predict` proporsional.
- **Deteksi Adegan FFmpeg 1-Pass Paralel Audio & Video**: Menggabungkan ekstraksi timeline visual `64x64` gray dan deteksi cut `select='gt(scene,0.20)'` ke dalam 1 proses FFmpeg (`split=2` + `-hwaccel auto`) yang berjalan paralel bersama analisis audio timeline lewat `std::thread::scope`.
- **Pre-Filter Segmen & Grid Vision Lebih Ringan**: Menyaring segmen lemah (`pre_score < 0.22`) dengan tetap menjaga sebaran zona Awal/Tengah/Akhir, mengatur batas adegan per video untuk multi-klip (`7`/`4`/`3`), menaikkan konkurensi FFmpeg ke `3`, serta memperkecil tile strip Auto-Cut (`224x224`) dan grid 2×2 Auto Image (`320x320` + fallback `idx < 2`).

## [v1.3.1] - 2026-12-08
### Pembaruan Utama
- **VRAM Hangat Tanpa Reload Berulang & Pemisahan Status Input**: Menyeragamkan `UNIFIED_OLLAMA_NUM_CTX = 3072` dan `keep_alive: "5m"` di seluruh tahap Ollama serta mempertahankan model tetap hangat di VRAM saat model tidak berganti, membedakan status `"Memuat Model"` vs `"Membaca Input"`, dan menyaring heartbeat tunggu dari **Riwayat Sampel Terakhir**.
- **Model Whisper Kuantisasi (`q5_0` / `q8_0`) & Cache Transkripsi**: Menambahkan katalog `small-q8_0`, `medium-q5_0`, `large-v3-turbo-q5_0` (~574 MB, optimal untuk GPU 4 GB VRAM), `large-v3-turbo-q8_0`, dan `large-v3-q5_0` beserta cache hasil transkripsi Whisper berbasis hash audio + model di `cache/whisper`.
- **1-Pass Ekstraksi Frame FFmpeg, Hardware Decode Export & Proxy Preview**: Menggabungkan ekstraksi thumbnail + filmstrip 3×256×256 + pengecekan luma menjadi 1 perintah FFmpeg, mengaktifkan hardware decode (`cuda`/`qsv`/`d3d11va`/`videotoolbox`) dengan retry aman saat export, serta menghasilkan proxy preview 540p ringan secara asinkron untuk video besar.
- **Code-Splitting Modal & Uji Benchmark Cepat**: Memecah modal berat memakai `React.lazy` + `manualChunks` Vite dan menambahkan tombol **Uji Benchmark Cepat** untuk masing-masing model Ollama maupun Whisper di **AI Model Manager**.
- **Auto Image Lebih Selektif & Bebas Gambar di 10 Detik Pertama**: Menolak penempatan gambar referensi di `< 10.0s` (zona intro), memblokir kata generik/imbuhan kata kerja/duplikat akar kata, serta menaikkan ambang relevansi AI (`>= 7.2`) agar hanya konsep penting yang ditampilkan.

## [v1.3.0] - 2026-12-07
### Pembaruan Utama
- **Dukungan NVIDIA CUDA Whisper + Deteksi Hardware & Pilihan Device Tersimpan**: Menambahkan deteksi GPU NVIDIA CUDA (`nvidia-smi`), GPU Vulkan, dan CPU untuk Whisper Auto Caption lengkap dengan kartu rekomendasi hardware, auto-download runtime CUDA (`v1.8.3`), serta dropdown pilihan device (`Auto`, `GPU CUDA`, `GPU Vulkan`, `CPU`) yang tersimpan otomatis.
- **Kecepatan & Token Real-Time di Semua Engine AI**: Streaming `tok/s`, laju real-time (`x speed`), jumlah token/kata, dan *heartbeat* fase memuat/evaluasi prompt kini aktif secara langsung untuk **Whisper** (`stdout`+`stderr`), **Ollama Lokal** (Vision AI, Director AI, AI Proofread, Evaluasi Transkrip, Grid 2x2, Verifikasi Kandidat), maupun **OpenAI API / External Router** (SSE streaming).
- **Manajemen VRAM CUDA Bergantian Otomatis (*Turn-Taking*)**: Mengosongkan model yang tidak dipakai di Ollama secara adaptif saat berpindah antar tahap Vision AI, Director AI, Whisper GPU CUDA, AI Proofread, hingga render GPU NVENC agar GPU 4 GB VRAM tetap lega dan tidak jatuh ke CPU.

## [v1.2.9] - 2026-12-07
### Pembaruan Utama
- **UI Floating Progress Solid & Dropdown Collapse Halus**: Memperbaiki background kartu proses mengambang dan panel diagnostik `!` agar solid tidak transparan, serta menyatukan panel **Diagnostik Kecepatan AI Lokal** ke dalam animasi collapse dropdown ke bawah.
- **Telemetri Kecepatan AI Lokal & Whisper Real-Time**: Kecepatan `tok/s` Ollama (`/api/generate` & `/api/chat`) dan `realtimeFactor` Whisper kini diperbarui secara live selama proses berlangsung, sekaligus mengaktifkan kembali Flash Attention penuh di GPU agar transkripsi lebih cepat.

## [v1.2.8] - 2026-12-07
### Pembaruan Utama
- **Indikator Kecepatan AI Lokal & Tombol Cek (`!`) di Floating Progress**: Menampilkan kecepatan token per detik (`tok/s`), latensi respons, nama model aktif, dan status kelayakan model (*Sangat Cepat / Bagus / Sedang / Lambat*) melalui ikon `!` di sebelah kanan kartu progress mengambang.
- **Presisi Karaoke & Pembagian Caption VO**: Penyelarasan waktu kata menggunakan output token penuh Whisper (`-ojf`) + `-dtw`, analisis envelope suara `speech16k.wav`, pemotongan baris mengikuti tanda baca kalimat/koma & jeda napas VO (`>= 0.20s`), serta sinkronisasi jam audio preview dan export ASS.
- **Auto Gambar Berbasis Evaluasi AI Lokal**: AI lokal kini menilai seluruh hasil transkrip Whisper untuk memilih momen yang layak diberi gambar konteks/referensi, ditambah verifikasi relevansi kandidat agar gambar yang melenceng tidak dipaksakan masuk timeline.
- **Export Video Manual + Caption Tanpa Master Audio & Drag ke Timeline**: Video yang diimpor lalu diseret atau ditambahkan manual ke timeline dengan Auto Caption kini bisa langsung diekspor dengan suara asli tetap aktif tanpa memerlukan Master Audio terpisah.
- **Grid Media Pool Responsif & Halaman Update Rapi**: Panel Media Pool otomatis menambah kolom thumbnail saat dilebarkan (hingga `860px`), dan halaman pembaruan aplikasi diformat lebih bersih serta terstruktur.

## [v1.2.6] - 2026-12-06
### Pembaruan Utama
- **UI & Alur Modular ala CapCut**: Rail navigasi kiri baru (`Media`, `Audio`, `Caption`, `Gambar`, `AI Rules`), tombol `+` / klik-ganda tambah video langsung ke timeline, edit transkrip teks langsung, serta geser subtitle & resize teks/gambar langsung di kanvas preview.
- **Auto Caption Langsung dari Video**: Whisper kini dapat mentranskripsi langsung suara dari klip video di Timeline atau Media Pool tanpa wajib menambahkan Master Audio atau Auto-Cut terlebih dahulu.
- **Auto Remove Silence, Rasio Kanvas & Transisi**: Fitur potong jeda hening otomatis, pilihan rasio kanvas (`9:16`, `4:5`, `1:1`, `16:9`), dan transisi (`Cut`, `Fade`, `Dissolve`, `Slide`, `Fade Black`).
- **Auto-Pilih Model Whisper & Bersihkan Cache Download**: Pilihan model Whisper tersimpan otomatis dan langsung memakai model yang tersedia, pembersihan file partial otomatis saat Cancel/Error, serta tombol **Hapus Cache Download** di AI Model Manager.

## [v1.2.5] - 2026-12-06
### Pembaruan
- **Perbaikan Badge Versi Header**: Label versi di pojok kiri atas kini membaca versi aplikasi terpasang secara dinamis agar selalu sinkron setelah update.

## [v1.2.4] - 2026-12-06
### Pembaruan
- **Cancel & Progress Speed Unduhan**: Menambahkan tombol batal (*Cancel*), progress bar, serta kecepatan unduh (`MB/s` / `KB/s`) untuk download model Ollama, Whisper Float16, dan engine setup.

## [v1.2.3] - 2026-12-06
### Pembaruan Utama
- **Auto-Update Langsung Tanpa Setup/Uninstall**: Pembaruan di dalam aplikasi kini mengunduh paket zip langsung dan mengganti file aplikasi di folder yang sudah terpasang dalam sekejap tanpa memunculkan jendela uninstall/install NSIS Setup.

## [v1.2.2] - 2026-12-06
### Pembaruan Utama
- **Auto-Cut & Framing 9:16 Lebih Cerdas**: Analisis Vision multi-frame (3 panel), auto-framing posisi subjek `9:16`, variasi shot, jeda cut mengikuti jeda kalimat subtitle, pencocokan konteks ID↔EN, dan skema JSON AI lebih stabil.
- **Auto Caption Whisper Lebih Akurat**: Penyaringan audio sebelum transkripsi, konteks topik `--prompt`, serta koreksi ejaan AI otomatis dengan sinkronisasi waktu kata tetap terjaga.
- **Auto Gambar & SFX Lebih Cepat & Relevan**: Pencarian paralel, verifikasi Vision 2×2 grid anti-watermark, dukungan API Stock HD (Pexels & Unsplash), pilihan gaya visual, fallback AI Image Generator, dan SFX transisi otomatis.

## [v1.2.1] - 2026-12-06
### Pembaruan
- -

## [v1.2.0] - 2026-12-06
### Fitur Baru & Peningkatan Utama
- **In-App Auto-Updater (GitHub Releases)**: Pemeriksaan versi otomatis saat aplikasi dibuka (`Fauzannet/AIShort`), menampilkan **LOG Pembaruan** langsung di modal, unduhan installer dengan progress bar, dan peluncuran installer pembaruan otomatis dari dalam aplikasi.
- **GitHub Actions CI/CD Auto-Release**: Build otomatis installer Windows (`.exe` NSIS & `.msi`) serta paket `Portable.zip` lengkap dengan catatan rilis per versi setiap kali rilis baru di-push.
- **Dukungan OpenAI-Compatible API & 9router**: Tab baru **OpenAI API / 9router** di *AI Model Manager* dan header bar dengan preset cepat (`http://localhost:20128/v1`), tombol *Sync / Ambil Daftar Model* dari `/models`, pencarian model, serta dropdown terpisah untuk Vision & Director tanpa mengganggu AI lokal Ollama/Whisper.
- **Alur Auto Edit Penuh Sejalur (`1-Klik`)**: Urutan terpadu **Auto Caption (Whisper) → Auto-Generate Cut → Auto Gambar & SFX** sehingga Auto-Cut dan Auto Gambar sama-sama memakai transkrip lengkap sebagai patokan.
- **Presisi Auto Gambar & Aturan 10 Detik Awal**: Analisis kalimat utuh Whisper, kunci konteks query, reranking kandidat dengan Vision AI, pengecualian overlay gambar pada 10 detik pertama video, dan pencegahan penolakan palsu pada model API Vision pintar.
- **Kualitas Editing & UX Timeline**: Kunci per-track timeline (`lockedTracks`), Live BGM Ducking, Audio Fade In/Out, Bulk Edit klip, Subtitle Preset, Box-Selection marquee + multi-drag, efek animasi overlay gambar ala Remotion, sinkronisasi durasi audio master terpotong, serta penghitung durasi proses di UI & Log Notifikasi.
