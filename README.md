# Manual WS Pro

Aplikasi blast yang **berdiri sendiri** dan terpisah penuh dari WS Pro web (Baileys).
Pesan dikirim dari **WhatsApp asli di HP blaster**. Yang otomatis hanya tindakannya: membuka chat,
menekan Kirim, dan membaca centang.

Isinya dua bagian:

| Bagian | Folder | Untuk siapa |
|---|---|---|
| Server + halaman admin (web) | `server/` | Admin: kampanye, nomor, pengguna, penarikan, pengaturan |
| Aplikasi Android (APK) | `android/` | Blaster (worker) |

Tampilan admin dan APK memakai tema bawaan WS Pro web: palet **Kaset Teal**, font **Louis George Cafe**,
dan logo WS Pro.

## Alur kerja

1. Blaster menyiapkan akun WhatsApp di HP-nya.
2. Blaster login di aplikasi Manual WS Pro.
3. Blaster menekan **START**.
4. Aplikasi mengambil satu nomor target beserta pesannya dari kampanye yang sedang **berjalan**.
5. Aplikasi membuka chat WhatsApp dengan pesan yang sudah terisi.
6. Aplikasi menekan tombol **Kirim**.
7. Aplikasi memantau centang (jam / centang 1 / centang 2 / biru) dan melaporkannya ke server.
8. Server memberi reward sekali per pesan sebesar **harga per pesan** (satu nilai untuk semua kampanye,
   Pengaturan > Reward & Penarikan) saat status mencapai pengaturan (bawaan: centang 1).
9. Aplikasi menunggu **jeda acak** (bawaan 15–30 detik, minimal 15), lalu kembali ke langkah 4.

### Kenapa harus APK, tidak bisa lewat browser?

Halaman web tidak boleh mengendalikan aplikasi lain. Menekan tombol Kirim di WhatsApp hanya bisa
dilakukan aplikasi Android dengan izin **Aksesibilitas** (`BlastAccessibilityService`).

### Jarak kirim

- Admin mengatur jarak minimal dan maksimal di **Pengaturan**. Nilai di bawah 15 detik otomatis dinaikkan ke 15.
- Aplikasi menunggu waktu acak di antara keduanya setelah setiap pesan. Selama menunggu, aplikasi terus
  membaca centang sehingga centang 2 dan biru juga tercatat.
- **Server juga menegakkan jarak minimal per akun**: nomor baru tidak diberikan sebelum jeda lewat.
  Aplikasi yang dimodifikasi pun tidak bisa mengirim lebih cepat.

### Status nomor target

| Status | Arti | Reward |
|---|---|---|
| `pending` | menunggu diambil | – |
| `claimed` | sedang dikerjakan seorang blaster (kembali ke antrean bila tidak dilaporkan dalam batas klaim, bawaan 5 menit) | – |
| `sent` / `delivered` / `read` | centang 1 / centang 2 / biru | ya, sesuai pengaturan |
| `unconfirmed` | Kirim sudah ditekan tapi centang tidak muncul (masih ikon jam). **Tidak** dikirim ulang agar penerima tidak dobel. | tidak |
| `failed` | gagal membuka chat / tombol Kirim tidak ada; dicoba ulang sampai batas percobaan (bawaan 3) | tidak |
| `invalid` | nomor tidak terdaftar di WhatsApp | tidak |

Aplikasi berhenti sendiri setelah N pesan beruntun tanpa centang (bawaan 5). Biasanya ini tanda internet
mati atau akun WhatsApp dibatasi.

**Kampanye bergambar (opsional):** admin mengunggah JPG/PNG/WebP (dikecilkan otomatis maks 1600 px, disimpan
di database). Aplikasi mengunduhnya sekali ke cache, lalu membuka WhatsApp langsung ke chat tujuan dengan
gambar + caption (teks kampanye) lewat FileProvider dan extra `jid`. Bila versi WhatsApp tidak mendukung
`jid`, layar pilih kontak terbuka tanpa tombol Kirim sehingga tugas berakhir gagal, tidak pernah terkirim ke
orang lain. Tombol interaktif (quick reply/CTA) tidak bisa: itu hanya ada di WhatsApp Business API resmi.

Pesan mendukung variabel `{nama}` (kolom dari daftar nomor) dan spintax `{Halo|Hai|Pagi}`, yang dipilih
acak untuk setiap pesan.

## Peran & laporan

| | Super Admin (maks 2) | Admin |
|---|---|---|
| Kampanye, penarikan, laporan | ✅ | ✅ |
| Membuat akun blaster | ✅ | ✅ |
| Ubah peran (blaster ↔ admin ↔ super admin) | ✅ | ❌ |
| Blacklist / buka blacklist, reset kata sandi (bukan super admin lain) | ✅ | ❌ |
| Menu Pengaturan | ✅ | ❌ |

- Batas 2 super admin ditegakkan di database (trigger `users_superadmin_limit`, migrasi 002). Super admin
  tidak bisa mengubah peran atau mem-blacklist akunnya sendiri, dan sesama super admin saling terlindungi
  (tidak bisa diturunkan, di-blacklist, atau direset sandinya oleh super admin lain). Admin pertama otomatis menjadi super admin.
- `npm run create-admin` membuat atau memulihkan akun **super admin**.
- Blacklist: akun tidak bisa login (pesan berisi alasan), dan nomor yang sedang ia kerjakan kembali ke antrean.
- **Laporan** (Excel, tanggal WIB): rekap per blaster, detail pengiriman, penarikan, daftar pengguna
  (menu Pengguna), dan laporan per kampanye (menu Kampanye).

## Menjalankan server

### Dengan Docker (paling mudah)

```bash
cp server/.env.example .env      # isi JWT_SECRET dan DB_PASSWORD
docker compose up -d
docker compose exec server node scripts/create-admin.js admin sandiAdminAnda
```

Halaman admin terbuka di `http://server-anda:3000/admin`. Untuk produksi, pasang HTTPS di depannya
(Nginx/Caddy/Cloudflare).

### Tanpa Docker

Butuh Node.js 20+ dan PostgreSQL 14+.

```bash
cd server
cp .env.example .env             # isi DATABASE_URL dan JWT_SECRET
npm install
npm run migrate                  # menjalankan db/migrations/*.sql yang belum pernah dijalankan
npm run create-admin -- admin sandiAdminAnda   # super admin
npm start
```

Perubahan database berikutnya ditulis sebagai file baru di `server/db/migrations/` (aditif dan aman
dijalankan ulang), lalu dijalankan dengan `npm run migrate`.

Tes: `TEST_DATABASE_URL=postgres://.../db_tes_kosong npm test`. Isi database tes dihapus.

## Membangun APK

- **GitHub Actions** (tanpa install apa pun): setiap push ke `android/` membangun APK release bertanda
  tangan; unduh dari *Artifacts* lalu unggah di Pengaturan admin. Bisa juga **Actions → Build APK → Run workflow**. Alamat server bawaan juga bisa diatur lewat variabel
  repo `SERVER_URL`. Blaster tetap bisa mengganti alamat server di layar login.
- **Android Studio**: buka folder `android/` lalu Run. Atau dari terminal:
  `cd android && ./gradlew assembleDebug -PSERVER_URL=https://server-anda.com`

Font dan ikon disimpan sebagai base64 di `android/app/b64/` (dan `server/src/assets.js`), lalu
dikembalikan ke file aslinya saat build. Dengan begitu file biner tidak rusak saat sinkronisasi Git ke hosting.

## Rilis & update APK

- **Unggah APK baru:** admin (super admin) > Pengaturan > *Aplikasi (APK) blaster*. Server membaca versi dari
  file APK (harus lebih baru dari versi aktif), menyimpannya di database, dan menyajikannya di link tetap
  **`https://<server>/apk`** (dipakai juga untuk blaster baru).
- **Notifikasi update di aplikasi:** dicek tiap 30 menit di latar belakang (WorkManager), saat aplikasi dibuka,
  dan selama blast. Tombol *Update sekarang* membuka unduhan `/apk` di browser; APK dipasang menimpa versi lama.
  Opsi *Update wajib* mengunci START sampai blaster update.
- **Tanpa uninstall:** APK release ditandatangani kunci tetap dari GitHub Secrets (`MNW_KEYSTORE_B64`,
  `MNW_KEYSTORE_PASSWORD`, `MNW_KEY_ALIAS`, `MNW_KEY_PASSWORD`). Nomor build otomatis = 100 + nomor run
  GitHub Actions, jadi setiap build selalu lebih baru. **Simpan cadangan file keystore**: bila hilang, update
  tidak bisa dipasang dan semua blaster harus install ulang.
- Aplikasi sengaja tidak memakai izin pemasang (`REQUEST_INSTALL_PACKAGES`) karena memicu peringatan Play Protect.

## Panduan untuk blaster

1. Pasang APK. Bila muncul peringatan Play Protect, pilih *Tetap instal*.
2. Pastikan WhatsApp (atau WA Business) sudah login di HP.
3. Login atau daftar di aplikasi, lalu pilih WhatsApp yang dipakai.
4. Tekan **Aktifkan Aksesibilitas** → pilih *Manual WS Pro* → nyalakan.
   Di Android 13+, bila tombol tidak bisa ditekan: *Info aplikasi → ⋮ → Izinkan setelan terbatas*, lalu ulangi.
5. Tekan **START**. Biarkan layar menyala dan HP tidak terkunci. Jangan sentuh layar selama blast.
6. Hentikan kapan saja dengan tombol **STOP** di aplikasi atau di notifikasi.

## Catatan penting

- **Pembacaan layar WhatsApp** memakai ID elemen (`com.whatsapp:id/send`, `…/status`) dan teks
  cadangan beberapa bahasa (Indonesia, Inggris, dll). WhatsApp bisa mengubahnya di versi baru.
  Bila centang berhenti terbaca, sesuaikan `WaScreen.kt`. Tes di beberapa HP dan versi WhatsApp sebelum dipakai luas.
- WhatsApp melarang pengiriman otomatis/massal. Akun yang mengirim ke banyak nomor yang tidak menyimpan
  kontaknya bisa dibatasi atau diblokir. Jeda acak dan spintax mengurangi risiko, tetapi tidak menghilangkannya.
- Aplikasi tidak bisa mengetahui nomor WhatsApp yang dipakai blaster. Aturan "satu nomor = satu akun"
  seperti di WS Pro web belum ada di sini.
