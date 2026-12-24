# Kelas KA — Aplikasi Android

Aplikasi Android **native** (Kotlin + Jetpack Compose, Material 3) untuk Kelas
Kecerdasan Artifisial — [kelaska.riau.ai](https://kelaska.riau.ai).

## Fitur v1.5.0

| Layar | Isi |
|-------|-----|
| **Beranda** | Hero bermerek (logo Kemendikdasmen & DPRD), statistik kursus milik Anda, sorotan fitur |
| **Kursus Saya** | Daftar kursus dari `GET /api/stages`: cari, buat, ubah nama, hapus |
| **Detail Kursus** | **Putar Kelas** (pemutar web yang sama dengan ekspor offline: slide, narasi, spotlight, video, kuis, diskusi), bacaan materi (HTML → teks), kuis interaktif dengan penilaian otomatis + pembahasan, konten interaktif/PBL dibuka di situs web |
| **Offline** | Perpustakaan `.maic.zip` di perangkat: impor, putar, hapus — bekerja tanpa internet dan tanpa masuk |
| **Akun** | Profil (nama/e-mail/peran), buka situs, **cek pembaruan**, tentang aplikasi, keluar |
| **Admin** (role `admin`) | Daftar akun, setujui akun baru, ubah peran (siswa/pengajar/admin), nonaktifkan akun |

## Memutar kelas daring (Kursus Saya)

Kursus yang tersimpan di akun tidak perlu diekspor dulu. Di layar **Detail
Kursus**, tombol **Putar Kelas** menyiapkan kelas lalu membukanya di pemutar
yang sama dengan paket `.maic.zip`.

- **Sumber**: `GET /api/stages/{id}` (dokumen stage + scenes). Referensi media
  yang dikenali: id aset `ast_…` (`/api/persistence/assets/{id}/content`), path
  lama `/api/classroom-media/…`, path statis di situs (mis.
  `/guide-course/en/audio/s1_1.mp3`), serta URL `http(s)`/`//host`. Narasi
  kursus lama yang hanya punya `audioUrl` disalin menjadi `audioRef`.
- **Unduhan**: byte media diambil dengan cookie sesi `kelaska_session`, empat
  unduhan paralel, satu aset maksimal 64 MB dan total 128 MB (pemutar menanam
  media sebagai base64 di satu dokumen, jadi aset raksasa dilewati). Pengalihan
  HTTP diikuti secara manual supaya cookie tidak ikut ke byte store/CDN;
  respons HTML/JSON (mis. halaman login) tidak pernah disimpan sebagai media.
- **Cache**: `cacheDir/online-classes/<stageId>`, dipakai ulang selama sidik
  dokumen (SHA-256 isi dokumen + versi aplikasi + versi builder) tidak berubah.
  Dokumen berubah, aplikasi diperbarui, atau cache dibersihkan Android → kelas
  disiapkan ulang. Empat kursus terbaru disimpan, sisanya dibuang otomatis.
- **Media hilang tidak menggagalkan kelas**: aset yang 404/dilewati tetap
  kosong; narasi tanpa berkas dibacakan TTS perangkat dan slide tetap tampil.
- **Batasannya sama dengan ekspor offline**: scene interaktif berjalan dari
  `content.html` yang sudah ada di dokumen, tetapi aset CDN (Tailwind/KaTeX)
  tidak disertakan dan diblokir CSP; scene PBL tampil sebagai kartu penjelasan;
  tombol diskusi/PBL membuka **kelas daring** di peramban
  (`<BASE_URL>/classroom/<stageId>`).
- **Pemutaran ulang cepat**: setelah siap, membuka kelas lagi tidak mengunduh
  apa pun sampai dokumen kursus berubah.

## Mode offline (`.maic.zip`)

Ekspor kursus dari situs (**Ekspor → `.maic.zip`**), lalu buka **Offline** di
aplikasi (tombol "Buka Perpustakaan Offline" juga tersedia di layar masuk) dan
impor berkasnya. Seluruh isi paket disalin ke penyimpanan aplikasi, jadi kursus
tetap bisa diputar tanpa jaringan sama sekali — juga sebelum masuk akun.

Yang dirender:

- **Pemutar default = pemutar web.** Sejak v1.3.0 paket `.maic.zip` diputar
  oleh bundle `lib/standalone-player` yang sama dengan ekspor HTML
  kelaska.riau.ai (`StandalonePlayerHtml`), jadi slide, spotlight/laser,
  narasi + subtitle, video, kuis, dan diskusi tampil identik dengan situs.
  Tombol **Daftar materi** tetap membuka tampilan bacaan ringkas lama.
- Slide: teks (HTML → teks), gambar, audio elemen, dan video dari berkas paket.
- Narasi: klip `speech` diputar lewat elemen audio pemutar; klip dikirim
  sebagai `data:` URI (bukan `blob:` URL — audio blob tidak berbunyi di WebView
  Android). Bila klip tidak punya berkas audio, teksnya dibacakan **mesin TTS
  perangkat** lewat jembatan `window.KelasKaHost.speak` — kalimat per kalimat,
  sama seperti jalur browser-native TTS versi web; hanya bila mesin TTS tidak
  tersedia pemutar memakai timer baca. Jalur bacaan ringkas memakai
  `MediaPlayer` berurutan dengan fallback TTS yang sama.
- Kuis: pilihan tunggal/ganda dinilai otomatis beserta pembahasan; soal esai
  ditandai tidak dinilai otomatis.
- Scene interaktif: `content.html` yang sudah di-inline eksportir dijalankan di
  WebView terisolasi. Navigasi keluar dan seluruh pemuatan jaringan diblokir,
  jadi halaman tidak bisa diam-diam membuka internet.
- Scene PBL: ditampilkan sebagai kartu penjelasan (butuh sandbox/server, bukan
  konten yang bisa dijalankan offline).

Keamanan impor: ZIP diekstrak ke direktori staging lalu di-rename setelah
validasi selesai; entri dengan path tidak aman (zip-slip) ditolak; batas 10.000
entri, `manifest.json` 64 MiB, total 2 GiB; hanya `manifest.json`, `audio/`, dan
`media/` yang disalin. Format `formatVersion` 1–2 diterima, termasuk paket PBL
(kapabilitas `pbl-v3-*`).

## Pembaruan aplikasi (in-app update)

APK dipasang langsung dari **GitHub Releases** repo publik, tanpa Google Play.

- **Sumber**: `GET https://api.github.com/repos/<GITHUB_REPO>/releases/latest`
  dengan header `Accept: application/vnd.github+json`. Tidak ada token GitHub
  di dalam APK — batas anonim GitHub 60 permintaan/jam per alamat IP ditangani
  sebagai pesan "coba lagi nanti" (HTTP 403/429).
- **Pembanding**: tag rilis (`v` dibuang; prefiks seperti `android-v1.0.0`
  juga diterima) vs `versionName` aplikasi, secara semantik
  `major.minor.patch` (jadi `v1.10.0` > `v1.9.9`; sufiks `-rc.1` diabaikan).
  Tag yang tidak bisa dibaca tidak pernah ditawarkan.
- **Frekuensi**: cek otomatis saat aplikasi dibuka, maksimal sekali per 24 jam
  (timestamp di `SharedPreferences` `kelas_ka_update`). Tombol **Cek pembaruan**
  di layar Akun selalu boleh dan menampilkan "sudah terbaru" bila tidak ada rilis
  baru; kegagalan cek otomatis dibiarkan senyap agar aplikasi tetap bisa dipakai
  offline.
- **Unduhan**: `DownloadManager` ke
  `getExternalFilesDir(DIRECTORY_DOWNLOADS)/update.apk`, progres persen di dialog,
  tombol Batal, dan pesan untuk ruang penyimpanan habis / unduhan terputus.
- **Verifikasi**: aplikasi mengambil aset `<nama-apk>.sha256` dari rilis yang
  sama dan membandingkan SHA-256 berkas. Hash tidak cocok → berkas dihapus dan
  pembaruan dibatalkan. Aset checksum tidak ada (rilis lama) → tombol Update
  menolak mengunduh; pemeriksaan versi tetap berjalan.
- **Pemasangan**: `FileProvider` (`${applicationId}.fileprovider`,
  `res/xml/file_paths.xml`) + `ACTION_VIEW` MIME
  `application/vnd.android.package-archive`. Bila
  `canRequestPackageInstalls()` masih `false`, aplikasi membuka
  `Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES` untuk paket ini dan melanjutkan
  pemasangan setelah pengguna kembali (hasil Activity diperiksa ulang).

Kelas terkait: `data/update/UpdateRepository.kt` (API + parsing),
`UpdateDownloader.kt` (DownloadManager + SHA-256), `UpdateInstaller.kt`
(FileProvider + intent), `ui/UpdateViewModel.kt` (state `Idle`, `Checking`,
`Available`, `Downloading(progress)`, `ReadyToInstall`, `UpToDate`, `Error`),
dan `ui/components/UpdateHost.kt` (dialog di atas seluruh layar).

## Tampilan responsif (portrait & landscape)

Shell aplikasi beradaptasi otomatis terhadap lebar layar:

| Layar | Navigasi |
|-------|----------|
| Ponsel landscape, tinggi < 480 dp | Sidebar ringkas yang selalu terlihat dan bisa digulir |
| < 840 dp (ponsel portrait) | `ModalNavigationDrawer` — sidebar geser dari kiri (tombol hamburger di top bar) |
| ≥ 840 dp (tablet/landscape) | `NavigationRail` di sisi kiri (ikon + label) |
| ≥ 1200 dp (tablet besar/lipat) | `PermanentNavigationDrawer` — sidebar permanen |

Perilaku orientasi:

- `MainActivity` menangani `orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden`
  sendiri, jadi memutar perangkat **tidak** membuat ulang Activity dan tidak
  memuat ulang WebView pemutar — posisi adegan, narasi, dan daftar tetap.
- Di pemutar, bilah atas aplikasi dipadatkan saat landscape (ikon daftar saja);
  CSS host mengecilkan header/footer pemutar di layar pendek dan menyembunyikan
  label tombol Sebelumnya/Berikutnya di layar sempit supaya footer tidak meluber.
- Halaman daftar/detail dibatasi `CONTENT_MAX_WIDTH` (840 dp) dan ditengahkan
  (`CenteredContent`), jadi di tablet/landscape baris teks tidak melar penuh.
- **Layar penuh**: tombol "Layar penuh" pemutar memakai jembatan
  `window.KelasKaHost.setFullscreen` (lihat `ui/player/PlayerHostBridge.kt`),
  sehingga mode layar penuh dipegang Compose dan **bertahan saat perangkat
  diputar** dari portrait ke landscape. `PlayerChromeClient` tetap menjadi
  cadangan untuk fullscreen HTML lain (mis. konten interaktif); tombol kembali
  keluar dari layar penuh lebih dulu.
- **Mode presentasi.** Di layar penuh, seluruh chrome aplikasi — sidebar
  ringkas/rail/drawer dan bilah atas — ikut dilepas, bukan hanya header/footer
  pemutar: yang tersisa hanya slide dan narasi. Slide juga memakai area kamera
  depan (display cutout, mode `always`/`shortEdges` selama presentasi) dan
  inset sistem tidak lagi memotong tepi layar. Narasi tampil
  sebagai gelembung mengambang yang bisa dilipat menjadi pil "Subtitle"
  (ketuk pil untuk membuka lagi). Bilah kontrol mengambang (sebelumnya,
  putar/jeda, berikutnya, penghitung, subtitle, daftar adegan, keluar layar
  penuh) memudar otomatis setelah 3,5 detik saat sedang diputar dan muncul lagi
  pada sentuhan/gerakan apa pun; saat dijeda bilah tetap terlihat.

## Arsitektur singkat

- `app/src/main/java/ai/kelaska/app/data/` — model JSON (kotlinx.serialization),
  klien HTTP (OkHttp) dengan sesi `kelaska_session` dikirim sebagai header
  `Cookie:` eksplisit, `EncryptedSharedPreferences` untuk sesi.
- `data/SupabasePkce.kt` — PKCE handshake ke Supabase Auth sepenuhnya di dalam
  aplikasi (Custom Tab + deep link `kelaskaapp://auth/callback`). **Bukan
  WebView** (Google memblokir WebView untuk OAuth).
- Server menukar token akses Supabase → sesi Kelas KA lewat
  `POST /api/auth/native/session` (endpoint baru, lihat
  `app/api/auth/native/session/route.ts` dan `lib/server/auth/native-session.ts`).
  Mekanisme yang sama persis dengan callback browser — akun baru tetap menjadi
  **pending** sampai admin menyetujui.
- `ui/` — layar-layar Compose; `ui/AppShell.kt` adalah shell responsif di atas.
- `data/offline/` — pembaca paket `.maic.zip` murni JVM (bisa diuji tanpa
  emulator): `OfflinePackageStore` mengekstrak/memvalidasi/menyimpan paket,
  `OfflineModels` adalah bentuk manifest. Pemutarnya ada di
  `ui/screens/OfflineLibraryScreen.kt` dan `ui/screens/OfflineCourseScreen.kt`
  (komponen slide/kuis dibagi dengan jalur daring di `ui/components/`).
- `data/update/` — pemeriksa rilis GitHub, pengunduh DownloadManager, verifikasi
  SHA-256, dan pemasang FileProvider. Parsing JSON serta perbandingan versi
  murni JVM sehingga diuji di `app/src/test/…/data/update/`.

## Prasyarat

- JDK 17 (`openjdk-17-jdk-headless`), Android SDK dengan Platform 35 dan
  Build-Tools 35.0.0, `ANDROID_HOME` menunjuk ke SDK.
- Gradle 8.11.1 (wrapper sudah disertakan: `./gradlew`).

## Build

```bash
export ANDROID_HOME=/root/android-sdk  # atau SDK Anda

# Unit test (HtmlText, QuizGrading, SceneContent, OfflinePackageStore,
# AppVersion, GithubReleaseParser, UpdatePreferences) + uji UI Compose
# (LoginScreenTest, QuizSceneCardTest) lewat Robolectric — tanpa emulator.
./gradlew :app:testDebugUnitTest

# APK debug
./gradlew :app:assembleDebug

# APK release (ditandatangani bila keystore tersedia, lihat bawah)
./gradlew :app:assembleRelease
```

Hasil:

- `app/build/outputs/apk/debug/app-debug.apk` (otomatis debug-signed)
- `app/build/outputs/apk/release/app-release.apk` (ditandatangani keystore release bila ada)

Untuk Play Store, buat juga `./gradlew :app:bundleRelease` (AAB).

## Menandatangani release (keystore)

Keystore **tidak** ada di repo. Default yang dipakai build:

- file properti: `~/.config/kelaska/android-release.properties`
  ```
  storeFile=/abs/path/kelas-ka-release.keystore
  storePassword=...
  keyAlias=kelas-ka
  keyPassword=...
  ```
- atau environment: `KELAS_KA_STORE_FILE`, `KELAS_KA_STORE_PASSWORD`,
  `KELAS_KA_KEY_ALIAS`, `KELAS_KA_KEY_PASSWORD`
  (opsional `KELAS_KA_RELEASE_PROPERTIES` untuk path properti lain).

Membuat keystore baru:

```bash
keytool -genkeypair -v -keystore kelas-ka-release.keystore -alias kelas-ka \
  -keyalg RSA -keysize 4096 -validity 10000 -storetype JKS \
  -dname "CN=Kelas KA, OU=Kelas KA, O=Kemendikdasmen, L=Pekanbaru, ST=Riau, C=ID"
```

Android membandingkan signature antar-versi; **keystore yang hilang = tidak bisa
update aplikasi yang sudah terpasang**. Simpan backup-nya di lokasi aman.

## Merilis versi baru (GitHub Releases)

Rilis berupa APK bertanda tangan + checksum yang diunggah sebagai aset GitHub
Release stabil (aplikasi hanya membaca `/releases/latest`, jadi draf/prarilis
tidak pernah ditawarkan).

1. Naikkan **`versionCode`** (wajib selalu bertambah — Android menolak memasang
   APK dengan `versionCode` lebih kecil) dan **`versionName`** di
   `app/build.gradle.kts`.
2. Bangun APK release (bagian sebelumnya) dan verifikasi signature-nya:
   `apksigner verify --print-certs app/build/outputs/apk/release/app-release.apk`.
3. Terbitkan rilis dari APK itu:

   ```bash
   cp app/build/outputs/apk/release/app-release.apk /tmp/KelasKA-vX.Y.Z.apk
   (cd /tmp && sha256sum KelasKA-vX.Y.Z.apk > KelasKA-vX.Y.Z.apk.sha256)
   gh release create vX.Y.Z /tmp/KelasKA-vX.Y.Z.apk /tmp/KelasKA-vX.Y.Z.apk.sha256 \
     --title "Kelas KA Android vX.Y.Z"
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```

Otomatisasi rilis ada di template `android/release-workflow.yml`; berkas itu
**belum dipasang** di `.github/workflows/` karena menambahkan workflow
memerlukan token GitHub dengan scope `workflow`. Bila token seperti itu
tersedia, salin template ke `.github/workflows/release.yml` dan isi secret:

   | Secret | Isi |
   |--------|-----|
   | `ANDROID_KEYSTORE_BASE64` | keystore release, `base64 -w0 kelas-ka-release.keystore` |
   | `ANDROID_KEYSTORE_PASSWORD` | `storePassword` |
   | `ANDROID_KEY_ALIAS` | `kelas-ka` |
   | `ANDROID_KEY_PASSWORD` | `keyPassword` |

Workflow tersebut menjalankan unit test, membangun `assembleRelease`, menolak
tag yang tidak sama dengan `versionName`/`versionCode` yang tidak naik, lalu
mengunggah `KelasKA-vX.Y.Z.apk` beserta `.sha256`.

**Keystore harus sama di setiap rilis.** Signature berbeda = Android menolak
update di tempat; pengguna harus menghapus aplikasi lebih dulu.

## Langkah operator (wajib, satu kali)

Aplikasi melakukan consent Google melalui Supabase PKCE dan kembali lewat deep
link `kelaskaapp://auth/callback`. Supabase menolak `redirect_to` yang tidak
didaftarkan, jadi URL ini **harus** ditambahkan di Supabase Dashboard:

**Authentication → URL Configuration → Redirect URLs** → tambahkan
`kelaskaapp://auth/callback`
(dan opsional `ai.kelaska.app://auth/callback` jika skema diubah).

Tanpa ini, tombol "Masuk dengan Google" akan ditolak oleh Supabase sebelum
mencapai kelaska.riau.ai. Tidak ada bagian lain yang perlu diubah di server:
endpoint `/api/auth/native/session` dipakai oleh aplikasi untuk menukar token
menjadi sesi `kelaska_session` (perlakuan sama dengan callback browser, termasuk
logika *pending account*).

## Perbaikan v1.4.3

- **Layar penuh melepas seluruh chrome aplikasi.** v1.4.2 menyembunyikan
  header/footer pemutar dan bilah atas aplikasi, tetapi sidebar ringkas/rail/
  drawer milik `AppShell` masih tampil — di ponsel landscape slide hanya
  memakai kolom di sebelah kanan sidebar 92 dp. Status presentasi kini
  dibagikan lewat `ui/PresentationState.kt`, sehingga `AppShell` melepas
  sidebar/rail/drawer, bilah atas, dan inset sistem selama presentasi.
- **Slide memakai area kamera depan.** Jendela diizinkan masuk ke *display
  cutout* (`layoutInDisplayCutoutMode` `ALWAYS` di Android 11+, `SHORT_EDGES`
  di Android 9–10) selama layar penuh dan dikembalikan ke `DEFAULT` saat
  keluar, jadi tidak ada lagi pita hitam di sekitar punch-hole.
- **Pemutaran tidak terputus.** Slot konten shell tidak berpindah posisi
  komposisi saat chrome dilepas, jadi WebView pemutar tidak dibuat ulang ketika
  masuk/keluar layar penuh.

## Perbaikan v1.4.2

- **Layar penuh = presentasi.** Header/footer pemutar web dan bilah atas
  aplikasi tidak lagi terlihat di layar penuh, sehingga slide memakai seluruh
  layar. Kontrol pindah ke bilah mengambang di bawah yang menyusut otomatis
  selama pemutaran, dan `Escape` (serta tombol kembali) keluar dari mode
  presentasi.
- **Narasi bisa dilipat.** Gelembung narasi di mode presentasi punya tombol
  lipat; versi terlipat berupa pil "Subtitle" kecil di atas bilah kontrol.
  Subtitle tetap berjalan walaupun gelembung dilipat.

## Perbaikan v1.4.1

- **Layar penuh bertahan saat rotasi.** Tombol layar penuh pemutar tidak lagi
  memakai fullscreen HTML WebView (custom view yang dilepas saat perangkat
  diputar). Halaman memanggil `window.KelasKaHost.setFullscreen`, Compose
  memegang statusnya, dan bilah sistem disembunyikan ulang setiap konfigurasi
  berubah. Tombol kembali keluar dari layar penuh sebelum meninggalkan halaman.
- **Narasi tanpa berkas audio dibacakan TTS perangkat.** Pemutar web memanggil
  `window.KelasKaHost.speak`; aplikasi menyintesis kalimat ke berkas WAV lalu
  memutarnya lewat `MediaPlayer` supaya jeda/lanjutkan pemutaran ikut bekerja.
  Perilakunya mengikuti browser-native TTS versi web: kalimat dipotong per
  kalimat, kalimat yang gagal dilewati, dan timer baca hanya dipakai bila tidak
  ada yang bisa dibacakan. Daftar materi offline memakai mesin yang sama.
- **Landscape memakai sidebar.** Ponsel landscape (tinggi < 480 dp) kini
  menampilkan sidebar ringkas yang selalu terlihat dan bisa digulir, bukan
  tombol menu; bilah pemutar dipadatkan agar adegan tetap tinggi.
- **Build bersih.** Peringatan Kotlin (ikon deprecated, `RequestBody.create`,
  API WebView deprecated) dan seluruh temuan Android Lint dihapus; resource
  string yang tidak terpakai dibuang, aturan ekstraksi data Android 12+
  ditambahkan, dan `GradleDependency` tidak lagi diperiksa karena versi
  dependensi dipin ke toolchain AGP 8.7.3/compileSdk 35.

## Perbaikan v1.4.0

- **Narasi berbunyi.** Klip `speech` kini masuk media table pemutar sebagai
  `src` berisi `data:` URI, bukan blok base64 yang diubah menjadi `blob:` URL.
  WebView Android tidak memutar audio dari `blob:` URL saat `blockNetworkLoads`
  aktif, sehingga narasi sebelumnya senyap; elemen audio slide juga ikut
  di-inline. Video tetap memakai blok base64 + blob seperti ekspor web.
- **Layar penuh berfungsi.** `requestFullscreen()` dari pemutar sebelumnya
  ditolak WebView karena tidak ada `WebChromeClient`. `PlayerChromeClient`
  sekarang menyediakan `onShowCustomView`/`onHideCustomView`, menaruh tampilan
  di atas `decorView`, menyembunyikan bilah sistem, dan keluar lewat tombol
  kembali.
- **Responsif di landscape & portrait.** Rotasi tidak lagi memuat ulang WebView
  (`configChanges`), bilah pemutar dipadatkan di layar pendek/sempit, dan
  konten daftar/detail dibatasi 840 dp serta ditengahkan.

## Batasan yang disengaja (v1.4.3)

- Memutar kelas dari paket `.maic.zip` sekarang memakai **bundle pemutar web
  yang persis sama** (`lib/standalone-player`, dibangun oleh
  `scripts/build-standalone-player.mjs` dan disalin ke
  `app/src/main/assets/player/`). `StandalonePlayerHtml` merakit dokumen yang
  sama dengan `lib/export/standalone-html/assemble.ts`: slide, efek spotlight/
  laser, narasi, subtitle, video, kuis, dan diskusi tampil persis seperti di
  kelaska.riau.ai. Jalur "Daftar materi" yang lama tetap tersedia sebagai
  bacaan ringkas.
- Bundle pemutar perlu dibangun ulang (`bun run build:standalone-player`) dan
  disalin ke `app/src/main/assets/player/` setiap kali `@openmaic/renderer`
  atau `lib/standalone-player` berubah di web.
- Di jalur **daring** (Detail Kursus), gambar slide hanya dimuat bila `src`
  berupa URL langsung; referensi asset-pool (`ast_…`) belum diselesaikan klien
  native. Jalur **offline** menyelesaikannya lewat `manifest.mediaIndex`.
- PBL tetap berupa kartu penjelasan + tautan ke kelas online (butuh sandbox
  server); interaksi agen langsung tidak dijalankan di dalam aplikasi.
- Pembuatan kursus interaktif AI tetap dilakukan di situs; kursus baru dari
  aplikasi hanya membuat dokumen kosong.
- Impor memakai pemilih berkas sistem (SAF). Berkas `.maic.zip` besar butuh
  ruang kosong sekitar dua kali ukuran paket saat impor.
- In-app update hanya jalan untuk APK yang ditandatangani dengan keystore
  rilis yang sama. Build `debug` tidak bisa menimpa instalasi rilis (signature
  berbeda); memasang pertama kali dari GitHub tetap memerlukan izin "pasang
  aplikasi tak dikenal" dari pengguna.
- Cek pembaruan memakai API GitHub anonim (60 permintaan/jam per IP). Jaringan
  sekolah dengan banyak perangkat di balik satu IP bisa mencapai batas itu;
  aplikasi menampilkan pesan untuk mencoba lagi nanti dan tidak memblokir
  pemakaian.

## Konfigurasi build

`app/build.gradle.kts` menaruh nilai publik berikut (semua memang dirancang
publik — dikirim ke setiap browser sebagai `NEXT_PUBLIC_*`):

- `BASE_URL` (`https://kelaska.riau.ai`, bisa ditimpa `-PkelasKaBaseUrl=…`)
- `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`
- `AUTH_DEEP_LINK` (`kelaskaapp://auth/callback`)
- `GITHUB_REPO` (`ade-karya/KelasKA`, bisa ditimpa
  `-PkelasKaGithubRepo=owner/repo` untuk fork)

Tidak ada rahasia di dalam APK; sesi tersimpan di `EncryptedSharedPreferences`.
