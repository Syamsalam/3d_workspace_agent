# Lantai Studio

Kantor 3D isometrik untuk delapan peran developer yang bekerja melalui akun GitHub Copilot pemilik. Mulai riset dari web, periksa bukti PM, pilih proyek dan repo, lalu tinjau perubahan serta hasil QA sebelum membuka pull request. Tidak ada job, kandidat, atau aktivitas buatan di aplikasi.

## Paviliun Sabit Joglo

Edisi 02 dirancang dari tapak kosong oleh **Hermes Agent** melalui `copilot-acp`. Pada sesi pertama, Hermes menentukan tapak sabit, empat zona, posisi dan arah delapan meja, furnitur, material, pencahayaan dan kamera. Sesi kedua menerima masterplan tersebut dan menghasilkan 24 rakitan, termasuk pergola kedua sayap, layar bambu, penghuni, peralatan kerja, serta lima tingkat bingkai joglo terbalik di atas **Dais Joglo**. Model terpasang berisi 1.083 bagian hasil fabrikasi, di luar pelat lantai dan bidang zona.

[Pratinjau PNG Paviliun Sabit Joglo](docs/paviliun-sabit-joglo.png)

Three.js membangun maket dari [data kantor](web/src/office-art.json). Pilih zona untuk mendekat, putar maket, atau beralih ke tampak atas. Klik meja untuk membuka profil agen; pilih Dais Joglo untuk membuka meja keputusan. Tampilan daftar menyediakan tujuan yang sama tanpa WebGL. Membuka kantor dan menggerakkan kamera tidak menjalankan model AI.

### Membuat ulang desain

Untuk memeriksa data yang telah disimpan tanpa memasang Hermes atau memakai kuota, jalankan `node tools/hermes-office.mjs --check`. Untuk mendesain edisi baru, gunakan [brief arsitektur](tools/hermes-office-brief.md) dan [brief fabrikasi](tools/hermes-fabrication-brief.md). Jalankan dari **workspace source**:

```powershell
node tools/hermes-office.mjs
.\studio.ps1 build
```

Perintah default menjalankan **dua sesi generasi** dan memakai kuota Copilot. Untuk mengerjakannya bertahap, gunakan `--concept` untuk membuat konsep saja, lalu `--fabricate` untuk membuat geometri dari konsep yang tersimpan. `--concept --last` membaca ringkasan konsep dan `--last` menerapkan kembali kedua respons lokal untuk brief yang sama, tanpa permintaan model baru. Generator memeriksa zona, delapan peran, referensi rakitan, batas pengulangan, dan ukuran model sebelum mengganti aset secara atomik.

Generator mencari Hermes lokal studio di `%LOCALAPPDATA%\OfficeAgent\HermesVisual`, atau menerima `HERMES_HOME` dan `HERMES_BIN` untuk instalasi lain. Generasi memerlukan [Hermes CLI](https://hermes-agent.nousresearch.com/docs/getting-started/installation), plugin katalog `github-copilot` aktif (`hermes plugins install github-copilot`) dan Copilot CLI yang sudah login. Hermes menerima brief di direktori kerja terpisah, bukan source kantor lama. Alur agen developer dan persetujuan GitHub tetap terpisah dari pembuatan visual.

## Menjalankan di Windows

Prasyarat: Node.js 24 LTS, Git, dan akses GitHub Copilot. Jika Node tidak ada di PATH, peluncur juga mendukung Node 24 portabel di `%LOCALAPPDATA%\OfficeAgent\node24`. Selesaikan login sendiri di Copilot CLI (`copilot`, kemudian `/login`). Tidak perlu API key model. Akses Copilot dan izin untuk menulis ke GitHub terpisah.

```powershell
.\studio.ps1 install
.\studio.ps1 dev
```

Buka URL yang dicetak terminal (default `http://127.0.0.1:4173`, port berikutnya jika sedang dipakai). Server hanya mendengarkan loopback. `Terhubung` berarti browser terhubung ke **runtime studio**, bukan bukti akses ke akun GitHub. Login Copilot dan permintaan model memakai kuota akun Anda. Hentikan server dengan Ctrl+C.

Pada Google Drive, jalankan perintah melalui peluncur di atas, bukan instalasi npm langsung di folder sinkron. Source tetap di workspace. Peluncur menyalin source ke `%LOCALAPPDATA%\OfficeAgent\runtime-*`; dependensi, cache dan hasil build berada di sana. Setelah mengedit, jalankan `.\studio.ps1 sync` untuk mengirim perubahan ke Vite; restart `dev` untuk perubahan server. SQLite dan repo kerja berada di `%LOCALAPPDATA%\OfficeAgent\data`, bukan di Google Drive. Instalasi pada disk biasa juga mendukung `npm ci` dan `npm run dev`.

### Pencarian publik Ari dengan Agent-Reach

Tempatkan checkout `Agent-Reach` di sebelah folder `office_agent`. Dengan Python 3.10+ tersedia, jalankan `.\studio.ps1 reach` sekali, atau ulangi setelah memperbarui checkout. Peluncur memasang paket dari checkout itu ke `%LOCALAPPDATA%\OfficeAgent\agent-reach`, bukan memakai `.venv` yang tersinkron di Google Drive. Tidak ada perubahan PATH global, login media sosial, atau pemasangan kanal browser.

Untuk setiap masalah, Ari merencanakan frasa teknis dan frasa gejala pengguna yang mempertahankan satu istilah spesifik. Contoh: `playwright flaky retries` dan `playwright intermittent failures`. Urutannya:

1. Cari frasa teknis lewat GitHub Issues, komunitas Stack Exchange yang sesuai dan Ask HN. Jika sudah ada dua laporan independen dalam jalur itu, hentikan perluasan.
2. Jika belum cukup, cari frasa gejala di komunitas dan Ask HN. Kata-kata dalam isi laporan tetap harus relevan ke masalah awal. Rencana lama tanpa frasa gejala dapat memakai dua kata awal.
3. Jika pasangan masih kurang, Agent-Reach mencari tautan publik melalui Exa, dengan satu pencarian terpisah per forum (Reddit, lalu V2EX bila masih perlu; maksimal tiga tautan per forum). Dengan begitu satu situs tidak menghabiskan seluruh slot hasil. Hanya frasa publik dan pembatas situs yang dikirim, bukan isi repo atau brief. Studio memeriksa maksimal dua postingan per jalur melalui API publik **situs asal**, mengutamakan platform berbeda, dan berhenti setelah memperoleh pasangan. Cuplikan mesin pencari, komentar lepas, kiriman ulang, atau halaman tanpa isi asli tidak menjadi bukti. Jika akses ditolak atau dibatasi, Ari mencatat kendalanya tanpa mencoba akun, browser atau jalur lain untuk situs itu.

Register bukti memperlihatkan platform asal, kueri yang dipakai, dan kendala sumber. Agent-Reach bukan platform bukti tambahan. Pasangan dirangking dari kesamaan konteks di luar kata kunci, lalu dipilih bergiliran antar-kombinasi platform (maksimal 12 opsi per jalur). Dua hasil dari jalur masalah berbeda tidak digabungkan. Identitas postingan, rujukan silang, dan kutipan panjang yang identik membantu menyaring salinan; Ari tetap harus menilai apakah kedua laporan membahas hambatan yang sama. Sumber lama tetap bisa dipakai saat Agent-Reach tidak tersedia.

## Mengaktifkan delivery

- **GitHub:** pakai GitHub CLI yang sudah ada, atau jalankan `.\studio.ps1 github` untuk menyiapkan `gh.exe` resmi pada direktori lokal studio, tanpa admin. Arsip diperiksa memakai SHA-256 rilis resmi. Jalankan `gh auth login --web --hostname github.com` sendiri; untuk instalasi lokal gunakan `& "$env:LOCALAPPDATA\OfficeAgent\bin\gh.exe" auth login --web --hostname github.com`. Jangan masukkan token ke aplikasi atau chat.
- **QA:** gunakan Node.js 24 LTS standar di Windows 10/11. Studio menjalankan Node di Windows AppContainer, tanpa Docker Desktop, WSL, VM, layanan tambahan, atau hak administrator. Pada pemakaian pertama, launcher dikompilasi dengan `csc.exe` dari .NET Framework bawaan Windows. Executable Node dan npm yang sudah terpasang disalin sekali ke cache `%LOCALAPPDATA%\OfficeAgent\qa-tools` dengan akses baca/eksekusi untuk AppContainer; tidak ada unduhan runtime. `.\studio.ps1 doctor` membuktikan Node dapat diluncurkan dalam sandbox kosong, tanpa mengirim prompt model.
- **Repository:** akun perlu izin membuat repo privat atau menulis branch ke repo pilihan. Untuk repo existing, sediakan minimal satu commit dasar. Studio tidak membuat fork, melakukan merge, force-push, atau deploy.

## Alur pemilik

1. **Mulai riset.** Tugaskan Ari untuk merencanakan pencarian dari masalah pengguna, tanpa harus memberi topik. Sumber utama adalah [GitHub Issues](https://docs.github.com/en/rest/search/search#search-issues-and-pull-requests), [Stack Exchange](https://api.stackexchange.com/docs/advanced-search) dan [Ask HN](https://hn.algolia.com/api), dengan perluasan Agent-Reach seperti di atas. Changelog yang diizinkan robots.txt hanya konteks, bukan suara pengguna kedua. Cache hasil berlaku 10 menit; batas permintaan dan backoff dihormati. Nol kandidat tetap sah. Sinyal publik bukan bukti kemauan membayar.
2. **Meja keputusan.** Baca masalah, pengguna, alternatif, risiko, fitur pertama dan tautan bukti. Tolak, minta riset ulang, atau pilih satu kandidat beserta `owner/repo`. Untuk repo baru, persetujuan ini juga mengizinkan pembuatannya sebagai repo privat. Hentikan putaran jika ingin beralih ke proyek lain; penghentian tidak menghapus efek eksternal yang sudah disetujui.
3. **Tim bekerja.** Delivery Lead (Scrum + BA), Product Designer (UXR + UI/UX), R&D, Full-stack, Mobile, QA dan DevOps menerima tugas secara berurutan. Klik meja atau profil untuk melihat hasil. SDK tidak diberi izin menggunakan tool; penulisan file, eksekusi pengujian dan publikasi ditangani adapter aplikasi. Riset publik dan isi repo diperlakukan sebagai data, bukan instruksi.
4. **Tinjau dan publikasikan.** Periksa diff lengkap, repo tujuan dan log pengujian pada SHA yang sama. Publikasi perlu konfirmasi pemilik. Jika base berubah, persetujuan lama tidak dapat dipakai. Percobaan ulang mencari PR yang sudah dibuat untuk branch dan revisi tersebut. Merge dilakukan di GitHub.

Pada putaran tanpa kandidat, tombol **Perdalam pencarian** menugaskan Ari menyusun jalur baru pada ID putaran yang sama; bukti lama tetap bisa dibaca. Beberapa repo GitHub tetap dihitung sebagai satu platform. Model memilih pasangan lintas platform yang disediakan sistem, bukan menganggap kedekatan kata kunci sebagai bukti masalah yang sama. Setiap pendalaman yang memerlukan penilaian model menggunakan kuota Copilot dan tidak memulai delivery.

## Cakupan runner awal

QA membaca blob dari SHA Git yang akan ditinjau. Revisi diuji dalam salinan sementara dengan Node 24 **di Windows**, bukan Linux. Sedikitnya satu tes `node:test` (`*.test.js`, `*.test.mjs`, atau `test-*.js`) harus benar-benar lulus. Tes dijalankan serial, lalu skrip npm `test` dan `build` yang tersedia dijalankan. Log dan status terikat pada SHA; tes gagal atau revisi berubah tidak dapat diterbitkan. Putaran yang terblokir setelah agen menyiapkan tes bisa dilanjutkan lewat **Meja keputusan → Ulangi tahap**, tanpa membuat ulang tes tersebut.

Setiap eksekusi memperoleh profil AppContainer sementara; token proses diperiksa sebelum kode dijalankan. Job Object Windows membatasi total memori per perintah ke 384 MiB, maksimal 16 proses, dan durasi setiap tahap. Environment tidak mewarisi token atau profil akun. Proyek tanpa dependensi tidak membutuhkan internet untuk QA. Untuk dependensi, hanya npm lockfile v2/v3 dengan integritas dari registry npm publik yang diterima; `npm ci --ignore-scripts` memakai manifest terpisah sebelum source proyek disalin. Tes dan build tidak diberi kapabilitas jaringan. Profil dan snapshot dibersihkan sesudahnya. Aplikasi mobile native, proyek khusus Linux, workspaces npm, symlink/submodule, atau build yang melampaui batas ini memerlukan runner lain; studio **tidak** mengeksekusinya tanpa isolasi sebagai pengganti.

Untuk panggilan CLI Node sinkron (`spawnSync`, `execFileSync`, `execSync`), runner offline menggunakan berkas sementara di profil QA untuk kanal yang diminta sebagai pipe. Ini menghindari kebuntuan pipe AppContainer tanpa mengubah source proyek atau mengganti hasil CLI; handle yang secara eksplisit diwariskan tetap dipakai. Hasil tangkapan dibatasi hingga 1,6 MB per panggilan dan `maxBuffer` yang lebih kecil tetap berlaku. Timeout sungguhan tetap menghentikan pohon proses dan menyebut perintah serta batas waktunya; untuk laporan TAP, nama tes terakhir dicantumkan bila tersedia.

Hanya satu putaran aktif per kantor. Restart tidak otomatis meneruskan operasi eksternal: pemilik menekan **Ulangi tahap**. Untuk akses dari ponsel fisik gunakan tunnel privat berautentikasi yang mempertahankan origin loopback; jangan mengekspos server ke LAN/internet. Mode daftar dapat dipakai ketika WebGL tidak tersedia.

## Verifikasi

```powershell
.\studio.ps1 test
.\studio.ps1 qa
.\studio.ps1 build
.\studio.ps1 browser
.\studio.ps1 test:ui
```

Tes biasa memakai fixture hanya di test runner. `qa` menjalankan Git dan Node di AppContainer nyata untuk repo sementara, termasuk uji lulus/gagal dan batas akses host; tidak menghubungi akun GitHub. Playwright memakai database terpisah, menguji desktop/ponsel dan fallback WebGL, dan menyimpan tangkapan layar di `test-results` dalam runtime lokal. Untuk memakai hasil build produksi, jalankan `.\studio.ps1 start`.