# PuraLens — AI-Assisted Camera & Auto AI Scene Editor (PWA untuk iPhone)

Aplikasi web kamera **100% On-Device** (tanpa Mac, tanpa Xcode, tanpa API key) yang dirancang khusus untuk **iPhone Safari** dan dapat dipasang ke layar utama (*Add to Home Screen*).

## Fitur Utama
- **Scene Picker di Awal:** Pilih konsep foto sebelum memotret:
  - **Auto & Portrait:** Panduan *Rule of Thirds* & garis mata, warna kulit natural.
  - **Food & Kuliner:** Deteksi hidangan/piring/gelas, panduan jarak agar makanan penuh, tone hangat & tajam.
  - **Cinematic Silhouette:** Deteksi cahaya belakang (*backlight*) & siluet tegas dengan AI Subject Mask.
  - **Dramatic Light Rays:** Deteksi sumber cahaya paling terang + efek *volumetric light rays* & *chiaroscuro contrast*.
- **AI-Assisted Composition Real-Time:** Grid *Rule of Thirds*, target reticle, panah arah geser, indikator hijau **"Komposisi Pas!"**, dan saran zoom 1-tap.
- **Auto AI Post-Capture Edit:** Foto langsung diedit otomatis setelah jepret sesuai scene yang dipilih, dilengkapi **Before/After slider**, **slider intensitas (0–100%)**, ganti preset cepat, dan **Simpan / Share langsung ke Galeri iPhone**.

## Menjalankan di PC Windows
```bash
npm install
npm run dev
```

## Deploy Gratis ke Vercel (Agar Bisa Dipakai di iPhone via HTTPS)
1. Push folder `ai-camera-web` ini ke repository GitHub kamu.
2. Buka [vercel.com](https://vercel.com), login dengan GitHub, lalu klik **Add New Project → Import** repo tersebut.
3. Klik **Deploy** (otomatis terdeteksi sebagai Vite).
4. Buka URL `https://nama-project.vercel.app` di **iPhone Safari** → izinkan kamera → ketuk **Share → Add to Home Screen**.
