# Changelog AIShort

Semua catatan pembaruan (*release log*) per versi tersimpan di file ini dan otomatis dilampirkan ke setiap **GitHub Release**.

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
