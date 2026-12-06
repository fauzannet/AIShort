<div align="center">

# AutoCut 9:16 — Zero-Config Local AI Short-Form Video Editor

**Desktop Video Auto-Editor bertenaga AI Lokal 100% untuk TikTok, Instagram Reels, dan YouTube Shorts (`1080×1920`).**

Dibangun dengan **Tauri v2 + Rust + React + TypeScript + FFmpeg + Ollama + Whisper Float16**.

![Studio Workspace](docs/screenshots/studio-workspace.png)

</div>

---

## Ringkasan & Core Updates Terbaru

**AutoCut 9:16 (`v1.2.0`)** dirancang agar kreator bisa mengubah rekaman video mentah dan narasi *voiceover* menjadi video pendek vertikal siap upload secara otomatis di PC sendiri (baik 100% lokal dengan **Ollama & Whisper Float16** maupun lewat **OpenAI-Compatible API / 9router**).

### Fitur & Update Inti

- **Zero-Config Environment Setup & GPU Detection**
  - Deteksi otomatis spesifikasi CPU, RAM, GPU, dan VRAM untuk memilih encoder hardware terbaik (**NVIDIA NVENC**, **AMD AMF**, **Intel QSV**, atau fallback CPU `libx264`) serta rekomendasi model AI paling sesuai.
  - Manajemen lokasi penyimpanan fleksibel (**Mode Portable** di samping `.exe` atau **Custom Folder**) untuk engine FFmpeg, model Ollama, model Whisper, dan cache frame.
- **Parallel Vision AI & AI Director (`Auto-Generate Cut`)**
  - Mengekstrak dan menganalisis scene video mentah secara paralel dengan multimodal Vision model (`visualScore`, `hookPotential`, `energyScore`, `vibeTag`, serta *caching* hasil analisis).
  - Profiling ketukan/energi audio (*onset & beat detection*) lalu menyusun alur **HOOK → BODY → OUTRO** oleh AI Director agar selaras dengan panjang **Master Audio**.
- **Auto Caption Presisi Penuh (`Whisper Float16` via `whisper.cpp`)**
  - Transkripsi audio lokal berakselerasi **Vulkan GPU / CPU** dengan timestamp per kata (*word-level timing*).
  - Mendukung mode tampilan **Karaoke**, **1 Kata**, dan **Kalimat**, serta preset gaya cepat (**TikTok**, **YouTube**, **Cinema**) dengan kalibrasi ukuran font, ketebalan outline solid tajam tanpa blur, padding box, dan posisi tengah (`\an5\pos`) yang **presisi 1:1 antara Preview dan hasil Export `1080×1920`**.
- **Auto Gambar Referensi & Auto SFX (Tanpa API Key)**
  - AI menganalisis transkrip caption untuk memilih **entitas visual bernilai hook** (peta negara/kota, bahan makanan berurutan satu per satu, toko/brand, tokoh sejarah, dan objek nyata) sembari menyaring kata sambung/keterangan waktu yang tidak relevan.
  - Sinkronisasi waktu berbasis timestamp kata (*word-level matching*) sehingga gambar muncul tepat saat kata diucapkan.
  - Pencarian gambar otomatis tanpa API key menggunakan **Wikimedia Commons**, **Wikipedia PageImages (EN & ID)**, **Bing Web Images**, dan **DuckDuckGo Images** lengkap dengan penyaringan domain *watermark stock*, normalisasi resolusi via FFmpeg, serta opsi ganti kandidat atau upload gambar lokal.
  - Dilengkapi generator **SFX Pack Lokal** berbasis FFmpeg (*Soft Pop*, *Soft Ding*, *Soft Whoosh*, *Soft Swing*) yang otomatis ditempatkan pada setiap kemunculan gambar dengan volume default halus (`22%–25%`).
- **CapCut-Style Multi-Track Magnetic Timeline & Focused Workspace**
  - Layout timeline 7 trek (**Subtitle**, **Teks**, **Gambar**, **Video**, **Master Audio**, **Backsound/BGM**, **SFX**) dengan tinggi trek konsisten dan **scroll vertikal** saat panel diperkecil sementara bar **Timecode & Ruler** tetap *pinned* di atas.
  - Tool **Select (`A`)**, **Blade/Split (`B`)**, **Slip (`Y`)**, **Magnetic Snap**, **Beat-Sync**, **Audio Lock**, **Undo/Redo (`Ctrl+Z`/`Ctrl+Y`)**, **Safe-Zone Overlay** (TikTok, IG Reels, YT Shorts), serta **Focused Right Inspector** (klik item untuk edit pengaturan, klik area kosong untuk kembali ke Project Details).
  - **Floating Process Cards** di kanan atas untuk progres proses AI yang tidak menghalangi kanvas video, serta **Lonceng Notifikasi Sesi** di header kanan atas yang hanya mencatat ringkasan penting dan error.

---

## Tangkapan Layar

### 1. Zero-Config Environment & Hardware Setup
![Zero-Config Setup Modal](docs/screenshots/setup-wizard.jpg)

### 2. Multi-Track Timeline (7 Track + Scroll Vertikal ala CapCut)
![Multi-Track Magnetic Timeline](docs/screenshots/timeline-multitrack.png)

### 3. AI Model Manager — Vision & Director (Ollama)
![AI Model Manager Ollama](docs/screenshots/model-manager-ollama.jpg)

### 4. AI Model Manager — Auto Caption (Whisper Float16)
![AI Model Manager Whisper Float16](docs/screenshots/model-manager-whisper.jpg)

---

## Tech Stack

| Layer | Teknologi | Versi / Keterangan |
| :--- | :--- | :--- |
| **Desktop Shell & IPC** | Tauri | `^2.2.0` (Dialog & FS Plugins, Asset Protocol) |
| **Backend Core** | Rust | Edition `2021` (`tokio`, `reqwest`, `serde`, `serde_json`, `sysinfo`, `uuid`) |
| **Frontend Framework** | React + TypeScript | React `^18.3.1`, TypeScript `~5.6.2` |
| **State Management** | Zustand | `^4.5.5` (`useShallow`, 40-step Undo/Redo timeline snapshot) |
| **Styling & Icons** | Tailwind CSS + Lucide | Tailwind `^3.4.17`, `lucide-react ^0.468.0` |
| **Bundler** | Vite | `^6.0.3` |
| **Video & Audio Engine** | FFmpeg & FFprobe | `ffmpeg-sidecar ^2.0` (NVENC / AMF / QSV / libx264, `libass` subtitle burn, `drawtext`, `amix`, `lavfi` SFX synth) |
| **Local LLM & Vision** | Ollama REST API | Daemon lokal `127.0.0.1:11434` (`/api/chat`, `/api/generate`, `/api/pull`) |
| **Speech-to-Text** | whisper.cpp (`whisper-cli`) | Model GGML **Float16** dengan dukungan akselerasi Vulkan GPU / CPU |
| **Image Reference Search** | Keyless Multi-Source HTTP | Wikimedia Commons API, Wikipedia PageImages (EN/ID), Bing Images, DuckDuckGo Images |

---

## Katalog Model AI yang Didukung

### 1. Model Vision & Director (Ollama)

Selain memasukkan nama model Ollama custom apa pun secara manual, aplikasi menyediakan katalog terkurasi siap unduh di **AI Model Manager**:

| Model | Peran | Ukuran | Karakteristik |
| :--- | :--- | :--- | :--- |
| `qwen3-vl:2b` | **Vision** | `1.9 GB` | Ringan untuk GPU 4 GB VRAM, pemahaman objek & teks layar tajam |
| `qwen3-vl:4b` | **Vision** | `3.3 GB` | Presisi tinggi untuk mengenali aksi, komposisi frame, & teks besar |
| `qwen3-vl:8b` | **Vision** | `6.1 GB` | Flagship akurasi tinggi untuk GPU 8+ GB VRAM |
| `minicpm-v` | **Vision** | `5.5 GB` | Unggul membaca teks overlay, detail visual rapat, & pencahayaan |
| `qwen2.5vl:3b` | **Vision** | `3.2 GB` | Multimodal stabil & cepat tanpa fase thinking untuk GPU 4–6 GB VRAM |
| `moondream` | **Vision** | `1.7 GB` | Ultra ringan & cepat untuk PC spesifikasi hemat |
| `qwen3:4b` | **Director** | `2.6 GB` | Penalaran cepat & patuh format JSON untuk alur Hook → Body → Outro |
| `deepseek-r1:1.5b` | **Director** | `1.1 GB` | Model reasoning paling ringan untuk RAM/VRAM terbatas |
| `deepseek-r1:8b` | **Director** | `5.2 GB` | Reasoning mendalam untuk penyusunan narasi dinamis & emosional |
| `qwen3:8b` | **Director** | `5.2 GB` | Kepatuhan aturan editing kompleks & pemilihan klip berpresisi tinggi |
| `glm4:9b` | **Director** | `5.5 GB` | Zhipu GLM-4 dengan konteks panjang untuk skrip ritmis |
| `llama3.2:3b` | **Director** | `2.0 GB` | Model teks ringan berlatensi rendah untuk JSON storyline |

### 2. Model Auto Caption (`Whisper Float16`)

| ID Model | Label | Estimasi Ukuran | Penggunaan |
| :--- | :--- | :--- | :--- |
| `tiny` | Tiny Float16 | `~75 MB` | Uji coba super cepat / audio sangat jernih |
| `base` | Base Float16 | `~142 MB` | Narasi pendek bahasa Indonesia / Inggris |
| `small` | Small Float16 | `~466 MB` | Keseimbangan optimal kecepatan GPU/CPU & akurasi harian *(Default)* |
| `medium` | Medium Float16 | `~1.46 GB` | Akurasi tinggi untuk ucapan cepat & bahasa campuran |
| `large-v3-turbo` | Large v3 Turbo Float16 | `~1.55 GB` | Kualitas tinggi setara Large v3 dengan latensi jauh lebih cepat |
| `large-v3` | Large v3 Float16 | `~2.95 GB` | Akurasi maksimal kelas studio |

---

## Menjalankan & Build dari Source

### Prasyarat
- **Node.js** `>= 18` & `npm`
- **Rust Toolchain** (`rustup`, `cargo`, MSVC Build Tools di Windows)
- **Whisper CLI Runtime**: letakkan biner `whisper-cli.exe`, `whisper.dll`, dan `ggml-*.dll` (dari rilis `whisper.cpp` Windows Vulkan/CPU) ke dalam `src-tauri/whisper-runtime/` sebelum build.
- **FFmpeg & Ollama**: akan dideteksi/diunduh otomatis melalui **Zero-Config Environment Setup** saat aplikasi pertama kali dijalankan.

### Mode Development

```bash
npm install
npm run tauri dev
```

### Build Production & Release Otomatis ke GitHub

Aplikasi terhubung ke GitHub Releases (`Fauzannet/AIShort`) dengan pemeriksaan pembaruan otomatis saat dibuka (**Auto-Update In-App** + tampilan **LOG Release** langsung di dalam aplikasi).

1. **Rilis Otomatis via `git push` (`push-update.bat`)**
   Jalankan `push-update.bat`, masukkan versi baru (misal `1.2.1`) dan catatan pembaruan (LOG). Skrip akan memperbarui versi & `CHANGELOG.md` lalu `git push` ke `main`. **GitHub Actions** (`.github/workflows/release.yml`) otomatis mem-build installer `.exe` / `.msi` dan `Portable.zip`, menerbitkan GitHub Release terbaru beserta LOG, sehingga seluruh laptop pengguna langsung menerima notifikasi update saat membuka aplikasi.
2. **Build Manual Lokal (`build-release.bat`)**
   Untuk mem-build installer dan versi portable secara lokal di PC sendiri ke folder `dist-release/`, jalankan:

```bat
build-release.bat
```
