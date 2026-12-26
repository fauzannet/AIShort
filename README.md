<div align="center">

# AIShort-Form Video Editor

**Desktop Video Auto-Editor bertenaga AI lokal untuk TikTok, Instagram Reels, dan YouTube Shorts.**

Dibangun dengan **Tauri v2 + Rust + React + TypeScript + FFmpeg + Ollama + Whisper**.

![Studio Workspace](docs/screenshots/studio-workspace.png)

</div>

---

## Tentang Proyek Ini

**AIShort** dibuat untuk memangkas waktu editing video vertikal (9:16). Cukup masukkan stok video mentah (*footage*) dan rekaman suara (*voiceover*), aplikasi ini akan menganalisis visual video, memotong adegan terbaik mengikuti ritme narasi, membuatkan *auto-caption* per kata, hingga mencarikan gambar pendukung secara otomatis.

Semuanya berjalan **100% lokal di PC kamu** lewat **Ollama** dan **Whisper** tanpa biaya langganan bulanan (tetap mendukung endpoint *OpenAI-Compatible API / 9router* kalau mau pakai cloud/gateway sendiri).

---

## Fitur Utama

### 1. Setup Otomatis & Deteksi Hardware
* **Deteksi GPU Otomatis:** Saat pertama kali dibuka, aplikasi langsung mengecek spesifikasi CPU, RAM, GPU, dan VRAM kamu untuk menentukan *hardware encoder* tercepat (**NVIDIA NVENC**, **AMD AMF**, **Intel QSV**, atau fallback CPU `libx264`) sekaligus merekomendasikan model AI yang kuat dijalankan PC-mu.
* **Penyimpanan Fleksibel:** Bisa jalan dalam **Mode Portable** (semua file disimpan di folder yang sama dengan `.exe`) atau pilih folder *custom* sendiri untuk menyimpan binary FFmpeg, model Ollama, model Whisper, dan *cache* frame.

### 2. Vision AI & AI Director (`Auto-Generate Cut`)
* **Analisis Scene Paralel:** Model *Vision* memindai video mentah untuk menilai potensi *hook*, tingkat energi, komposisi visual, dan *vibe* tiap adegan (lengkap dengan *caching* agar tidak perlu analisis ulang).
* **Auto-Cut Mengikuti Ritme:** Sistem mendeteksi ketukan/dinamika audio (*onset & beat detection*), lalu **AI Director** menyusun urutan klip dengan pola **HOOK → BODY → OUTRO** yang pas dengan durasi *Master Audio*.

### 3. Auto-Caption Presisi (`Whisper Float16` via `whisper.cpp`)
* Transkripsi lokal dengan akselerasi **Vulkan GPU / CPU** yang menghasilkan *timestamp* akurat per kata (*word-level timing*).
* Mendukung gaya tampilan **Karaoke**, **1 Kata**, dan **Kalimat**, lengkap dengan preset cepat (**TikTok**, **YouTube**, **Cinema**).
* Rendering subtitle menggunakan kalibrasi ukuran font, *outline* solid tajam tanpa blur, dan posisi tengah (`\an5\pos`) sehingga tampilan di layar **Preview 100% sama dengan hasil Export `1080×1920`**.

### 4. Auto Gambar Referensi & SFX (Tanpa API Key)
* **Pencarian Gambar Otomatis:** AI membaca transkrip narasi dan mengambil entitas visual yang relevan (seperti peta kota/negara, bahan makanan, tokoh, atau objek tertentu) sambil menyaring kata sambung yang tidak perlu.
* **Sinkronisasi Tepat Waktu:** Gambar otomatis muncul di layar tepat saat kata kuncinya diucapkan, lengkap dengan efek suara halus bawaan (*Soft Pop*, *Ding*, *Whoosh*, *Swing* yang di-generate langsung lewat FFmpeg).
* **Multi-Sumber Gratis:** Mengambil gambar dari **Wikimedia Commons**, **Wikipedia PageImages (EN & ID)**, **Bing Images**, dan **DuckDuckGo Images**—sudah dilengkapi filter domain *watermark* berbayar, auto-resize, serta opsi ganti gambar kandidat atau upload manual.

### 5. Multi-Track Timeline ala CapCut
* **7 Trek Terpisah:** *Subtitle*, *Teks*, *Gambar*, *Video*, *Master Audio*, *Backsound (BGM)*, dan *SFX* dengan *scroll* vertikal sementara *Timecode & Ruler* tetap menempel di atas.
* **Alat Editing Lengkap:** Mendukung *Select* (`A`), *Blade/Split* (`B`), *Slip* (`Y`), *Magnetic Snap*, *Beat-Sync*, *Audio Lock*, *Undo/Redo* (`Ctrl+Z`/`Ctrl+Y`), serta *Safe-Zone Overlay* agar teks tidak tertutup tombol UI TikTok/Reels/Shorts.
* **UI Bersih & Tidak Mengganggu:** Progres proses AI ditampilkan lewat kartu kecil di pojok kanan atas tanpa menutupi layar preview video.

---

## Tangkapan Layar

### 1. Zero-Config Environment & Hardware Setup
![Zero-Config Setup Modal](docs/screenshots/setup-wizard.jpg)

### 2. Multi-Track Timeline
![Multi-Track Magnetic Timeline](docs/screenshots/timeline-multitrack.png)

### 3. AI Model Manager — Vision & Director (Ollama)
![AI Model Manager Ollama](docs/screenshots/model-manager-ollama.jpg)

### 4. AI Model Manager — Auto Caption
![AI Model Manager Whisper Float16](docs/screenshots/model-manager-whisper.jpg)

---

## Persyaratan Sistem (Minimum & Rekomendasi)

Karena AIShort menjalankan **FFmpeg**, **WebGL2 GPU Preview**, **Whisper**, dan **Ollama** secara lokal, kebutuhan spesifikasi bergantung pada mode AI yang kamu pilih (**Hybrid API** jauh lebih ringan dibanding **100% Lokal**).

| Komponen | Minimum (Mode Hybrid API / CPU) | Standar (AI Lokal Ringan) | Rekomendasi (Lancar 1080p 60fps) | Pro (Produksi Berat) |
| :--- | :--- | :--- | :--- | :--- |
| **Sistem Operasi** | Windows 10 64-bit (v1903+) | Windows 10/11 64-bit | Windows 11 64-bit | Windows 11 64-bit |
| **Prosesor (CPU)** | Intel Core i3 Gen 10 / Ryzen 3 3100 (4 Core) | Intel Core i5 Gen 10 / Ryzen 5 3600 (6 Core) | Intel Core i5 Gen 12+ / Ryzen 5 5600+ (6–8 Core) | Intel Core i7 / Ryzen 7+ (8+ Core) |
| **RAM** | 8 GB | 16 GB | 16–32 GB | 32 GB+ |
| **GPU & VRAM** | Integrated GPU (Intel UHD / Vega) + WebView2 WebGL2 | NVIDIA GTX 1650 / RTX 2050 (**4 GB VRAM**) | NVIDIA RTX 3060 / 4060 (**6–8 GB VRAM**) | NVIDIA RTX 4070+ (**12 GB+ VRAM**) |
| **Akselerasi Video** | CPU `libx264` / Intel QSV | NVIDIA NVENC / AMD AMF / Intel QSV | NVIDIA NVENC (CUDA + Hardware Decode/Encode) | NVIDIA NVENC Dual-Engine |
| **Penyimpanan (SSD)** | 5 GB kosong (aplikasi + cache) | 15 GB kosong (NVMe SSD disarankan) | 25 GB kosong (NVMe SSD) | 50 GB+ kosong (NVMe SSD) |
| **Rekomendasi Model** | Vision & Director via **OpenAI / 9router API**, Whisper `small-q5_1` (CPU) | Vision `qwen3-vl:2b`, Director `qwen3:4b` / `gemma3:4b`, Whisper `large-v3-turbo-q5_0` | Vision `qwen3-vl:4b`, Director `qwen3:4b` / `qwen2.5:7b`, Whisper `large-v3-turbo-q8_0` | Vision `qwen3-vl:8b`, Director `qwen3:8b`, Whisper `large-v3` |

> **Catatan:**
> * **Pengguna PC/Laptop tanpa GPU diskrit (VRAM < 4 GB)** tetap bisa menggunakan AIShort dengan sangat lancar melalui mode **Hybrid API** (pakai OpenAI / 9router / OpenRouter untuk Vision & Director) sementara Auto-Caption berjalan di CPU (`small-q5_1` / `base`).
> * **GPU NVIDIA (CUDA)** memberikan kecepatan paling tinggi untuk kombinasi **Ollama + Whisper CUDA + Export NVENC**. GPU AMD & Intel tetap didukung lewat **Vulkan** (Whisper) dan **AMF / QSV** (FFmpeg).
> * **Runtime Windows:** Memerlukan Microsoft Edge WebView2 Runtime (sudah terpasang otomatis di Windows 11 dan Windows 10 terbaru).

---

## Tech Stack

| Bagian | Teknologi | Keterangan |
| :--- | :--- | :--- |
| **Desktop & IPC** | Tauri `^2.2.0` | Ringan, ukuran *bundle* kecil, akses native OS |
| **Backend Core** | Rust (`2021`) | `tokio`, `reqwest`, `serde`, `image`, `rayon`, `cpal`, `sysinfo`, `uuid` |
| **Frontend** | React `^18.3` + TypeScript | Vite `^6.0.3`, Tailwind CSS `^3.4`, Lucide Icons |
| **Preview Engine** | WebGL2 Zero-Copy GPU + Rust Fallback | Tekstur video GPU 60fps langsung ke shader WebGL2 + fallback Hardware Decoder Rust (`D3D11VA`/`CUDA`/`DXVA2`) + Native `cpal` Audio Mixer |
| **Smart Render Cache** | Content-Hashed Disk Cache | Pre-render timeline & transisi berbasis FNV-1a hash untuk preview instan & stream-copy export |
| **State Management** | Zustand `^4.5.5` | Menggunakan `useShallow` + riwayat 40-step Undo/Redo |
| **Video & Audio** | FFmpeg & FFprobe | `ffmpeg-sidecar ^2.0` (NVENC/AMF/QSV/libx264, Edge-Split `xfade`, `libass`, `amix`, `lavfi`) |
| **Local LLM & Vision** | Ollama & OpenAI-Compatible API | Mendukung mode 100% lokal, full API, maupun Hybrid (Vision/Director terpisah) |
| **Speech-to-Text** | `whisper.cpp` | Resident `whisper-server` / `whisper-cli` dengan akselerasi CUDA / Vulkan / CPU |
| **Media & Audio** | Keyless HTTP + YT Audio Library | Wikimedia, Wikipedia, Bing, DuckDuckGo + katalog YouTube Audio Library (unduh on-demand) |

---

## Pilihan Model AI

Kamu bisa memakai model Ollama kustom apa saja, atau langsung mengunduh daftar model rekomendasi berikut dari menu **AI Model Manager** di dalam aplikasi:

### 1. Model Vision & Director (Ollama)

| Model | Peran | Ukuran | Cocok Untuk |
| :--- | :--- | :--- | :--- |
| `qwen3-vl:2b` | **Vision** | `1.9 GB` | GPU 4 GB VRAM; ringan tapi tajam membaca objek & teks layar |
| `qwen3-vl:4b` | **Vision** | `3.3 GB` | Keseimbangan terbaik untuk mengenali aksi & komposisi frame |
| `qwen3-vl:8b` | **Vision** | `6.1 GB` | Akurasi tinggi untuk GPU dengan VRAM 8 GB ke atas |
| `minicpm-v` | **Vision** | `5.5 GB` | Sangat detail membaca teks kecil & kondisi pencahayaan |
| `qwen2.5vl:3b` | **Vision** | `3.2 GB` | Stabil & cepat (tanpa fase *thinking*) untuk GPU 4–6 GB |
| `qwen2.5vl:7b` | **Vision** | `5.4 GB` | Multimodal 7B akurat tanpa fase *thinking* untuk GPU 6–8 GB |
| `gemma3:12b` | **Vision + Director** | `8.2 GB` | Multimodal Gemma 3 12B berkapasitas besar untuk GPU 8–12 GB |
| `moondream` | **Vision** | `1.7 GB` | Paling ringan untuk laptop/PC spesifikasi terbatas |
| `gemma3:4b` | **Director + Vision** | `3.4 GB` | Google Gemma 3 cepat tanpa *thinking* dengan Bahasa Indonesia natural |
| `qwen3:1.7b` | **Director** | `1.4 GB` | Model Qwen3 ultra ringan & cepat untuk RAM/VRAM hemat |
| `qwen3:4b` | **Director** | `2.6 GB` | Cepat & patuh format JSON untuk menyusun alur klip |
| `qwen2.5:3b` | **Director** | `1.9 GB` | Latensi rendah tanpa *thinking*, respons JSON & ID akurat |
| `qwen2.5:7b` | **Director** | `4.7 GB` | Akurat & konsisten tanpa *thinking* untuk GPU 6–8 GB |
| `deepseek-r1:1.5b` | **Director** | `1.1 GB` | Model *reasoning* paling hemat RAM/VRAM |
| `deepseek-r1:8b` | **Director** | `5.2 GB` | Penalaran mendalam untuk menyusun alur cerita dinamis |
| `qwen3:8b` | **Director** | `5.2 GB` | Akurat mengikuti aturan editing kompleks |
| `glm4:9b` | **Director** | `5.5 GB` | Konteks panjang untuk naskah narasi yang padat |
| `llama3.2:3b` | **Director** | `2.0 GB` | Latensi rendah untuk generasi JSON storyline |

### 2. Model Auto-Caption (`Whisper`)

| ID Model | Ukuran | Rekomendasi Penggunaan |
| :--- | :--- | :--- |
| `tiny` | `~75 MB` | Uji coba cepat atau audio studio yang sangat jernih |
| `base` | `~142 MB` | Narasi pendek bahasa Indonesia / Inggris |
| `small-q5_1` | `~190 MB` | Kuantisasi paling hemat CPU / GPU 2 GB VRAM |
| `small-q8_0` | `~264 MB` | Versi hemat VRAM dari Small dengan kecepatan tinggi |
| `small` | `~466 MB` | **Default** — paling pas antara kecepatan & akurasi harian |
| `medium-q5_0` | `~539 MB` | Medium kuantisasi 5-bit presisi tinggi untuk 4 GB VRAM |
| `medium-q8_0` | `~823 MB` | Medium 8-bit nyaris tanpa loss dengan setengah ukuran Float16 |
| `medium` | `~1.46 GB` | Ucapan cepat atau bahasa campuran (Indo-Inggris) |
| `large-v3-turbo-q5_0` | `~574 MB` | **Optimal 4 GB VRAM** — Turbo kuantisasi 5-bit super cepat |
| `large-v3-turbo-q8_0` | `~874 MB` | Turbo 8-bit dengan detail kata sangat tinggi |
| `large-v3-turbo` | `~1.55 GB` | Kualitas mendekati `large-v3` tapi jauh lebih ngebut |
| `large-v3-q5_0` | `~1.08 GB` | Large v3 kuantisasi 5-bit ringan (~1 GB) untuk audio ramai |
| `large-v3` | `~2.95 GB` | Akurasi maksimal untuk kebutuhan produksi serius |

---