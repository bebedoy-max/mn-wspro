// PDF "Panduan Remove Restriction" (Izinkan setelan terbatas) per merek HP, untuk blaster awam.
// Jalankan dari folder repo: node docs/tutorial-gambar/build-restriction-pdf.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const { ASSETS } = await import(pathToFileURL(path.join(root, 'server/src/assets.js')).href);
const img = (n) => `data:image/jpeg;base64,${fs.readFileSync(path.join(here, `langkah-${String(n).padStart(2, '0')}.jpg`)).toString('base64')}`;
const LOGO = `data:image/png;base64,${ASSETS['logo-wide.png'].data}`;
const OUT = path.join(root, 'docs/Panduan-Remove-Restriction-APRO-BC.pdf');

const TOTAL = 9;
let pageNo = 0;
const foot = () => `<div class="foot"><span>APRO BC · Panduan Remove Restriction</span><span>Halaman ${++pageNo} / ${TOTAL}</span></div>`;
const head = (tag, title, desc = '') => `<div class="sec"><span>${tag}</span><h2>${title}</h2>${desc ? `<p>${desc}</p>` : ''}</div>`;
const path_ = (...parts) => `<span class="path">${parts.map((p) => `<b>${p}</b>`).join('<i>›</i>')}</span>`;

// Ilustrasi layar HP (bukan tangkapan layar asli): varian menu titik tiga.
const phoneMenu = (menuLabel, confirmLabel) => `<div class="phone">
  <div class="ph-top"><span>‹</span><b>Info aplikasi</b><span class="dots hl">⋮</span></div>
  <div class="ph-menu"><div class="hl-box">${menuLabel}</div><div>Copot pemasangan untuk semua pengguna</div></div>
  <div class="ph-app"><span class="ph-ic">A</span><div><b>APRO BC</b><small>Versi 1.9.0</small></div></div>
  <div class="ph-row">Notifikasi</div><div class="ph-row">Izin</div><div class="ph-row">Penyimpanan</div>
  <div class="ph-dialog"><b>${confirmLabel}</b><small>Konfirmasi dengan PIN / pola / sidik jari bila diminta</small></div>
</div>`;
const phoneBanner = () => `<div class="phone">
  <div class="ph-top"><span>‹</span><b>Info aplikasi</b><span class="dots">⋮</span></div>
  <div class="ph-banner hl-box">ⓘ Aplikasi ini telah dibatasi <em>Hapus pembatasan ›</em></div>
  <div class="ph-app"><span class="ph-ic">A</span><div><b>APRO BC</b><small>Versi 1.9.0</small></div></div>
  <div class="ph-btns"><span>Copot</span><span>Paksa berhenti</span></div>
  <div class="ph-row">Notifikasi</div><div class="ph-row">Izin</div>
  <div class="ph-dialog"><b>Hapus pembatasan?</b><small>Tekan <u>Hapus</u> / <u>Izinkan</u></small></div>
</div>`;

const BRANDS = [
  {
    name: 'Samsung', os: 'One UI 5 / 6 / 7 / 8 (Android 13 ke atas)', color: '#5aa3ff',
    info: path_('Pengaturan', 'Aplikasi', 'APRO BC'),
    where: 'Tekan <b>⋮</b> (titik tiga) di pojok kanan atas, pilih <b>Izinkan pengaturan terbatas</b>, lalu masukkan PIN / pola / sidik jari.',
    a11y: path_('Pengaturan', 'Aksesibilitas', 'Aplikasi terinstal', 'APRO BC (otomatis kirim)'),
    note: 'Kalau tombol di Aksesibilitas tetap abu-abu tanpa pesan "pengaturan terbatas", cek apakah <b>Perlindungan Lanjutan Google</b> (Advanced Protection) menyala, lalu matikan.',
  },
  {
    name: 'Xiaomi · Redmi · POCO', os: 'MIUI 14 / HyperOS 1, 2, 3', color: '#ff8a3d',
    info: path_('Setelan', 'Aplikasi', 'Kelola aplikasi', 'APRO BC'),
    where: 'Ada 2 kemungkinan: <b>banner di paling atas</b> "Aplikasi dibatasi · Hapus pembatasan?" (tekan, lalu <b>Hapus</b>), atau <b>⋮</b> kanan atas &gt; <b>Izinkan setelan terbatas</b>. Di sebagian versi tombolnya ada di <b>bagian bawah</b> halaman (gulir ke bawah).',
    a11y: path_('Setelan', 'Setelan tambahan', 'Aksesibilitas', 'Aplikasi terunduh', 'APRO BC'),
    note: 'Saat menyalakan Aksesibilitas muncul peringatan risiko dengan <b>hitung mundur 5–10 detik</b>. Tunggu sampai tombol <b>Izinkan / OK</b> bisa ditekan. Atur juga <b>Mulai otomatis</b> = nyala dan <b>Penghemat baterai</b> = Tanpa batasan.',
  },
  {
    name: 'OPPO', os: 'ColorOS 13 / 14 / 15', color: '#3ddc97',
    info: path_('Pengaturan', 'Aplikasi', 'Manajemen aplikasi', 'APRO BC'),
    where: 'Tekan <b>⋮</b> kanan atas, pilih <b>Izinkan pengaturan terbatas</b>. Di sebagian versi tombolnya langsung ada di daftar menu (gulir ke bawah).',
    a11y: path_('Pengaturan', 'Pengaturan tambahan', 'Aksesibilitas', 'Aplikasi yang diunduh', 'APRO BC'),
    note: 'ColorOS 14 ke atas: menu Aksesibilitas bisa langsung di <b>Pengaturan › Aksesibilitas</b>. Atur <b>Penggunaan baterai</b> APRO BC ke "Izinkan aktivitas latar belakang".',
  },
  {
    name: 'realme', os: 'realme UI 4 / 5 / 6', color: '#f2d33d',
    info: path_('Pengaturan', 'Aplikasi', 'Manajemen aplikasi', 'APRO BC'),
    where: 'Tekan <b>⋮</b> kanan atas, pilih <b>Izinkan pengaturan terbatas</b>, konfirmasi.',
    a11y: path_('Pengaturan', 'Pengaturan tambahan', 'Aksesibilitas', 'Aplikasi yang diunduh', 'APRO BC'),
    note: 'Menunya mirip OPPO. Bila tidak ketemu, pakai kolom <b>Cari</b> di atas halaman Pengaturan, ketik <b>aksesibilitas</b>.',
  },
  {
    name: 'vivo · iQOO', os: 'Funtouch OS 13 / 14 / 15, OriginOS', color: '#4fb0ff',
    info: path_('Pengaturan', 'Aplikasi', 'Manajemen aplikasi', 'APRO BC'),
    where: 'Tekan <b>⋮</b> kanan atas, pilih <b>Izinkan pengaturan terbatas</b>. Nama menu bisa juga "Aplikasi terinstal".',
    a11y: path_('Pengaturan', 'Pintasan &amp; aksesibilitas', 'Aksesibilitas', 'Aplikasi terunduh', 'APRO BC'),
    note: 'vivo sering <b>mematikan Aksesibilitas otomatis</b>. Atur <b>Baterai › Konsumsi daya latar belakang tinggi</b> = izinkan APRO BC, dan kunci APRO BC di daftar aplikasi terbaru (tekan lama › ikon gembok).',
  },
  {
    name: 'Infinix · Tecno · itel', os: 'XOS / HiOS / itel OS (Android 13 ke atas)', color: '#c27bff',
    info: path_('Pengaturan', 'Aplikasi', 'Lihat semua aplikasi', 'APRO BC'),
    where: 'Tekan <b>⋮</b> kanan atas, pilih <b>Izinkan pengaturan terbatas</b>.',
    a11y: path_('Pengaturan', 'Aksesibilitas', 'Aplikasi yang diunduh', 'APRO BC'),
    note: 'Di sebagian HP titik tiga <b>tidak muncul</b>. Coba: nyalakan Aksesibilitas sekali sampai ditolak, tutup APRO BC dari aplikasi terbaru, lalu <b>tekan lama ikon APRO BC › Info aplikasi</b>. Biasanya titik tiga muncul.',
  },
  {
    name: 'Google Pixel · Motorola · Nokia · ASUS · Sony · lainnya', os: 'Android 13 / 14 / 15 / 16 bawaan', color: '#9fe8dc',
    info: path_('Setelan', 'Aplikasi', 'Lihat semua aplikasi', 'APRO BC'),
    where: 'Tekan <b>⋮</b> kanan atas, pilih <b>Izinkan setelan terbatas</b>, konfirmasi PIN / sidik jari.',
    a11y: path_('Setelan', 'Aksesibilitas', 'Aplikasi terdownload', 'APRO BC (otomatis kirim)'),
    note: 'Bahasa Inggris: <b>Allow restricted settings</b>. Kalau menu masih bahasa Inggris, cari kata <b>restricted</b>.',
  },
];

const brandCard = (b) => `<div class="brand" style="--c:${b.color}">
  <div class="b-head"><h3>${b.name}</h3><span>${b.os}</span></div>
  <ol class="b-steps">
    <li><b>Buka Info aplikasi</b>${b.info}</li>
    <li><b>Izinkan</b><span>${b.where}</span></li>
    <li><b>Nyalakan Aksesibilitas</b>${b.a11y}</li>
  </ol>
  <p class="b-note">💡 ${b.note}</p>
</div>`;

const pages = [];

// 1. Sampul
pages.push(`<div class="page cover">
  <img src="${LOGO}">
  <span class="tag">PANDUAN KHUSUS</span>
  <h1>Remove Restriction<br><small>Izinkan Setelan Terbatas</small></h1>
  <p>Cara membuka pembatasan agar <b>Aksesibilitas APRO BC</b> bisa dinyalakan, lengkap per merek HP: Samsung, Xiaomi / Redmi / POCO, OPPO, realme, vivo / iQOO, Infinix / Tecno / itel, Pixel dan lainnya.</p>
  <div class="box"><b>Siapa yang perlu?</b>
    <ul><li>HP <b>Android 13 ke atas</b> yang memasang APRO BC dari file APK (bukan Play Store).</li>
    <li>Tanda-tandanya: tombol APRO BC di menu Aksesibilitas <b>abu-abu / tidak bisa ditekan</b>, atau muncul pesan <b>"Setelan terbatas"</b> / <b>"Aplikasi ditolak aksesnya"</b> / <b>"Controlled by restricted setting"</b>.</li>
    <li>Android 12 ke bawah <b>tidak perlu</b> langkah ini, langsung nyalakan Aksesibilitas.</li></ul></div>
  <div class="box"><b>Kenapa dibatasi?</b> Ini fitur keamanan Android untuk semua aplikasi yang dipasang dari APK, bukan karena APRO BC berbahaya. Cukup diizinkan <b>sekali</b>; setelah itu tidak perlu diulang, kecuali aplikasi dihapus lalu dipasang ulang.</div>
  ${foot()}</div>`);

// 2. Konsep universal
pages.push(`<div class="page">
  ${head('Bagian 1', 'Rumus 4 langkah (semua merek)', 'Urutannya penting. Menu "Izinkan" biasanya baru muncul setelah HP pernah menolak sekali.')}
  <div class="flow">
    <div class="step"><i>1</i><b>Coba nyalakan dulu</b><span>Buka menu Aksesibilitas, tekan <b>APRO BC</b>, lalu tekan tombolnya. HP akan <b>menolak</b> ("Setelan terbatas"). Tekan <b>OK / Tutup</b>. Ini normal dan wajib.</span></div>
    <div class="step"><i>2</i><b>Buka Info aplikasi APRO BC</b><span>Cara paling mudah: <b>tekan lama ikon APRO BC</b> di layar HP › <b>ⓘ Info aplikasi</b>. Atau di aplikasi APRO BC: <b>Pengaturan › Info aplikasi</b>.</span></div>
    <div class="step"><i>3</i><b>Izinkan setelan terbatas</b><span>Tekan <b>⋮</b> (titik tiga) di pojok kanan atas › <b>Izinkan setelan terbatas</b>. Di Xiaomi bisa berupa banner <b>"Hapus pembatasan"</b> di paling atas. Konfirmasi PIN / sidik jari.</span></div>
    <div class="step"><i>4</i><b>Nyalakan Aksesibilitas lagi</b><span>Kembali ke Aksesibilitas › <b>APRO BC (otomatis kirim)</b> › nyalakan › <b>Izinkan</b>. Sekarang tombolnya bisa ditekan. Selesai!</span></div>
  </div>
  <div class="box wide"><b>Jalan pintas dari aplikasi APRO BC</b>
    <ul><li>Menu <b>WhatsApp › Izin HP › Aksesibilitas</b> tombol <b>Aktifkan</b> = langsung membuka menu Aksesibilitas (langkah 1 &amp; 4).</li>
    <li>Menu <b>Pengaturan › Info aplikasi</b> = langsung membuka Info aplikasi APRO BC (langkah 2 &amp; 3).</li></ul></div>
  <div class="box wide"><b>Nama menunya beda-beda?</b> Wajar. Tiap merek dan versi Android memakai kata berbeda. Cari yang mengandung kata <b>terbatas</b>, <b>pembatasan</b>, atau <b>restricted</b>:
    <div class="chips"><span>Izinkan setelan terbatas</span><span>Izinkan pengaturan terbatas</span><span>Hapus pembatasan</span><span>Allow restricted settings</span><span>Remove restriction</span></div></div>
  <div class="box wide"><b>Cek versi Android</b>
    <div class="kv2"><span>Kebanyakan HP</span>${path_('Setelan', 'Tentang ponsel', 'Versi Android')}</div>
    <div class="kv2"><span>Samsung</span>${path_('Pengaturan', 'Tentang ponsel', 'Informasi perangkat lunak')}</div></div>
  ${foot()}</div>`);

// 3. Dua tampilan tombol Izinkan
pages.push(`<div class="page">
  ${head('Bagian 2', 'Seperti apa tombol "Izinkan"-nya?', 'Ada 2 tampilan yang paling sering. Gambar di bawah adalah ilustrasi; warna dan letak bisa sedikit beda di HP kamu.')}
  <div class="two">
    <div><h4>A. Menu titik tiga ⋮</h4><p class="muted">Samsung, OPPO, realme, vivo, Infinix, Tecno, Pixel, dll.</p>${phoneMenu('Izinkan setelan terbatas', 'Izinkan setelan terbatas?')}
      <ol class="mini"><li>Tekan <b>⋮</b> di pojok kanan atas.</li><li>Pilih <b>Izinkan setelan terbatas</b>.</li><li>Konfirmasi PIN / sidik jari.</li></ol></div>
    <div><h4>B. Banner di atas halaman</h4><p class="muted">Xiaomi / Redmi / POCO (HyperOS)</p>${phoneBanner()}
      <ol class="mini"><li>Tekan banner <b>Aplikasi ini telah dibatasi</b>.</li><li>Muncul "Hapus pembatasan?".</li><li>Tekan <b>Hapus</b>.</li></ol></div>
  </div>
  ${foot()}</div>`);

// 4. Contoh asli (Xiaomi HyperOS)
pages.push(`<div class="page">
  ${head('Bagian 3', 'Contoh asli di HP Xiaomi (HyperOS)', 'Tangkapan layar dari HP sungguhan, menu berbahasa Inggris. Urutannya sama untuk merek lain.')}
  <div class="grid4">
    <figure><img src="${img(8)}"><figcaption><i>1</i> Tombol abu-abu, tekan sekali</figcaption></figure>
    <figure><img src="${img(9)}"><figcaption><i>1</i> Ditolak dulu, tekan Close</figcaption></figure>
    <figure><img src="${img(13)}"><figcaption><i>3</i> Info aplikasi › Remove restriction</figcaption></figure>
    <figure><img src="${img(14)}"><figcaption><i>4</i> Nyalakan lagi, sekarang bisa</figcaption></figure>
  </div>
  ${foot()}</div>`);

// 5–7. Per merek
[[0, 2], [2, 5], [5, 7]].forEach(([a, z], i) => {
  pages.push(`<div class="page">
    ${head('Bagian 4', `Langkah per merek HP${i ? ' (lanjutan)' : ''}`, i ? '' : 'Lakukan dulu langkah 1 (coba nyalakan sampai ditolak), lalu ikuti kartu sesuai merek HP kamu.')}
    <div class="brands">${BRANDS.slice(a, z).map(brandCard).join('')}</div>
    ${foot()}</div>`);
});

// 8. Masalah & solusi
const faq = [
  ['Titik tiga / menu "Izinkan" tidak muncul', 'Pastikan langkah 1 sudah dilakukan (Aksesibilitas pernah ditolak). Lalu tutup APRO BC dari daftar aplikasi terbaru, <b>tekan lama ikon APRO BC › Info aplikasi</b>, cek lagi pojok kanan atas dan <b>gulir sampai bawah</b>. Masih tidak ada? Restart HP lalu ulangi.'],
  ['Sudah diizinkan tapi tombol masih abu-abu', 'Keluar dari menu Aksesibilitas sepenuhnya, buka lagi. Bila tetap abu-abu: matikan dulu <b>Perlindungan Lanjutan / Advanced Protection</b> Google (bila menyala), lalu ulangi langkah 3.'],
  ['Aksesibilitas mati sendiri setelah beberapa saat', 'Biasanya karena penghemat baterai. Di APRO BC: <b>Pengaturan › Penghemat baterai</b> pilih <b>Tanpa batasan</b>. Xiaomi: nyalakan <b>Mulai otomatis</b>. vivo/OPPO: izinkan aktivitas latar belakang. Kunci APRO BC di aplikasi terbaru (ikon gembok).'],
  ['Muncul hitung mundur saat menyalakan', 'Normal di Xiaomi / HyperOS. Tunggu hitungan selesai, lalu tekan <b>Izinkan / OK</b>.'],
  ['Play Protect memperingatkan saat memasang APK', 'Tekan <b>Detail lainnya › Tetap instal</b> (tulisan bisa sedikit beda). Pasang hanya APK dari link resmi admin APRO BC.'],
  ['Aplikasi bank (Livin, BCA, SeaBank, dll.) tidak mau dibuka', 'Bank menolak dibuka selama Aksesibilitas aplikasi lain menyala. Di APRO BC menu WhatsApp tekan <b>Matikan</b> (atau nyalakan <b>Matikan otomatis</b>), pakai aplikasi bank, lalu nyalakan Aksesibilitas lagi sebelum START.'],
  ['Setelah update APK, apakah harus diulang?', 'Update biasa (tanpa hapus aplikasi) <b>tidak perlu</b>. Kalau aplikasi dihapus lalu dipasang ulang, ulangi panduan ini dari langkah 1.'],
];
pages.push(`<div class="page">
  ${head('Bagian 5', 'Masalah yang sering ditanyakan')}
  <div class="faq">${faq.map(([q, a]) => `<div class="qa"><b>${q}</b><p>${a}</p></div>`).join('')}</div>
  ${foot()}</div>`);

// 9. Jawaban cepat untuk admin (siap salin)
const quick = [
  ['Semua HP (rumus)', '1) Buka Aksesibilitas, tekan APRO BC sampai ditolak, tekan OK. 2) Tekan lama ikon APRO BC › Info aplikasi. 3) Titik tiga kanan atas › Izinkan setelan terbatas (konfirmasi PIN). 4) Kembali ke Aksesibilitas › APRO BC › nyalakan.'],
  ['Samsung', 'Pengaturan › Aplikasi › APRO BC › titik tiga kanan atas › Izinkan pengaturan terbatas › PIN. Lalu Pengaturan › Aksesibilitas › Aplikasi terinstal › APRO BC › nyalakan.'],
  ['Xiaomi / Redmi / POCO', 'Setelan › Aplikasi › Kelola aplikasi › APRO BC › tekan banner "Hapus pembatasan" di atas (atau titik tiga › Izinkan setelan terbatas) › Hapus. Lalu Setelan › Setelan tambahan › Aksesibilitas › Aplikasi terunduh › APRO BC › nyalakan, tunggu hitung mundur, Izinkan.'],
  ['OPPO / realme', 'Pengaturan › Aplikasi › Manajemen aplikasi › APRO BC › titik tiga › Izinkan pengaturan terbatas. Lalu Pengaturan › Pengaturan tambahan › Aksesibilitas › Aplikasi yang diunduh › APRO BC › nyalakan.'],
  ['vivo / iQOO', 'Pengaturan › Aplikasi › Manajemen aplikasi › APRO BC › titik tiga › Izinkan pengaturan terbatas. Lalu Pengaturan › Pintasan & aksesibilitas › Aksesibilitas › Aplikasi terunduh › APRO BC › nyalakan.'],
  ['Infinix / Tecno / itel', 'Pengaturan › Aplikasi › Lihat semua aplikasi › APRO BC › titik tiga › Izinkan pengaturan terbatas. Titik tiga tidak ada? Tekan lama ikon APRO BC › Info aplikasi, cek lagi.'],
];
pages.push(`<div class="page">
  ${head('Bagian 6', 'Jawaban cepat (untuk admin)', 'Teks singkat siap salin untuk menjawab blaster di chat.')}
  <div class="quick">${quick.map(([t, x]) => `<div class="qk"><b>${t}</b><p>${x}</p></div>`).join('')}</div>
  <p class="muted small">Disusun dari panduan resmi Google tentang "Izinkan setelan terbatas" dan panduan publik per merek. Letak menu bisa berubah setelah update sistem HP; bila beda, pakai kolom Cari di Setelan HP dengan kata "terbatas" atau "aksesibilitas".</p>
  ${foot()}</div>`);

if (pages.length !== TOTAL) throw new Error(`TOTAL harus ${pages.length}`);

const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><style>
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe.ttf'].data});font-weight:400}
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe-Bold.ttf'].data});font-weight:700}
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font:10.5pt/1.5 LGC,sans-serif;color:#e8fffb;background:#0a2623;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;height:297mm;padding:12mm 12mm 14mm;position:relative;page-break-after:always;overflow:hidden;background:#0a2623}
.page:last-child{page-break-after:auto}
.cover{background:linear-gradient(160deg,#0f4c47,#0a2623 70%);display:flex;flex-direction:column;justify-content:center;padding:18mm}
.cover>img{width:75mm;height:auto;margin-bottom:6mm}
.tag{color:#f2b33d;font-weight:700;letter-spacing:.12em;font-size:10pt}
h1{font-size:32pt;line-height:1.08;margin:3mm 0 5mm}
h1 small{font-size:18pt;color:#f2b33d}
.cover>p{color:#bfe6df;font-size:12pt;max-width:165mm;margin:0 0 2mm}
.box{background:rgba(255,255,255,.06);border:1px solid #2a7a70;border-radius:4mm;padding:4mm 6mm;margin-top:5mm}
.box b{color:#f2b33d}
.box ul{margin:1.5mm 0 0;padding-left:5mm}.box li{margin:1.2mm 0}
.box.wide{margin-top:4mm}
.sec{border-bottom:2px solid #f2b33d;padding-bottom:3mm;margin-bottom:5mm}
.sec span{color:#f2b33d;font-weight:700;font-size:9.5pt;letter-spacing:.08em;text-transform:uppercase}
.sec h2{margin:1mm 0 0;font-size:20pt;line-height:1.2}
.sec p{margin:1.5mm 0 0;color:#8fc9bf;font-size:10.5pt}
.foot{position:absolute;left:12mm;right:12mm;bottom:6mm;display:flex;justify-content:space-between;font-size:8.5pt;color:#8fc9bf}
.path{display:block;margin-top:1mm;font-size:9.5pt}
.path b{display:inline-block;background:#134a44;border:1px solid #2a7a70;border-radius:2mm;padding:.3mm 2mm;color:#e8fffb;font-weight:700;margin:.6mm 0}
.path i{color:#f2b33d;font-style:normal;margin:0 1.2mm;font-weight:700}
.box .path b{color:#e8fffb}
.flow{display:grid;gap:3.5mm}
.kv2{display:flex;align-items:center;gap:3mm;margin-top:1.5mm}.kv2>span{width:28mm;color:#cfeee8}.kv2 .path{display:block;flex:1;margin:0}
.step{display:grid;grid-template-columns:11mm 1fr;column-gap:3mm;background:#0f3a35;border:1px solid #2a7a70;border-radius:4mm;padding:3.5mm 5mm}
.step i{grid-row:span 2;width:10mm;height:10mm;border-radius:50%;background:#f2b33d;color:#10201d;display:grid;place-items:center;font-style:normal;font-weight:700;font-size:13pt}
.step b{font-size:12pt}
.step span{color:#cfeee8}
.step span b{font-size:inherit;color:#f2b33d}
.chips{display:flex;flex-wrap:wrap;gap:2mm;margin-top:2mm}
.chips span{background:#f2b33d;color:#10201d;border-radius:10mm;padding:.6mm 3mm;font-weight:700;font-size:9pt}
.two{display:grid;grid-template-columns:1fr 1fr;gap:8mm}
.two h4{margin:0;font-size:13pt;color:#f2b33d}
.muted{color:#8fc9bf}.small{font-size:9pt}
.two p{margin:.5mm 0 3mm}
.phone{width:78mm;height:150mm;margin:0 auto;background:#f4f6f5;color:#1d2b29;border:3mm solid #06100f;border-radius:7mm;position:relative;overflow:hidden;font-size:9pt}
.ph-top{display:flex;align-items:center;gap:3mm;padding:4mm 4mm 3mm;font-size:11pt}
.ph-top b{flex:1}
.dots{font-size:15pt;width:8mm;height:8mm;display:grid;place-items:center;border-radius:50%}
.hl{outline:1mm solid #ff3b5c;outline-offset:.3mm}
.hl-box{outline:1mm solid #ff3b5c;outline-offset:-.6mm;border-radius:2mm}
.ph-menu{position:absolute;right:3mm;top:13mm;width:52mm;background:#fff;border-radius:3mm;box-shadow:0 2mm 6mm rgba(0,0,0,.25);padding:1.5mm;z-index:2}
.ph-menu div{padding:2.5mm 3mm;font-size:8.8pt}
.ph-menu .hl-box{font-weight:700;background:#fff4f6}
.ph-app{display:flex;gap:3mm;align-items:center;padding:6mm 4mm 4mm}
.ph-app b{display:block;font-size:11pt}.ph-app small{color:#6b7a77}
.ph-ic{width:11mm;height:11mm;border-radius:3mm;background:#0f4c47;color:#f2b33d;display:grid;place-items:center;font-weight:700;font-size:13pt}
.ph-row{margin:0 4mm;padding:3.2mm 1mm;border-bottom:1px solid #dfe5e3}
.ph-btns{display:flex;gap:3mm;margin:0 4mm 3mm}.ph-btns span{flex:1;text-align:center;background:#e4e9e7;border-radius:3mm;padding:2mm}
.ph-banner{margin:1mm 4mm;background:#fff1ec;color:#c4401c;padding:2.5mm 3mm;font-size:8.6pt}
.ph-banner em{display:block;margin-top:.8mm;font-style:normal;font-weight:700}
.ph-dialog{position:absolute;left:3mm;right:3mm;bottom:3mm;background:#fff;border-radius:4mm;padding:4mm;box-shadow:0 -1mm 5mm rgba(0,0,0,.15)}
.ph-dialog b{display:block;font-size:10.5pt;margin-bottom:1mm}.ph-dialog small{color:#6b7a77}
.ph-dialog u{color:#c4401c;font-weight:700;text-decoration:none}
.mini{margin:4mm 0 0;padding-left:5mm}.mini li{margin:1mm 0}
.grid4{display:grid;grid-template-columns:1fr 1fr;gap:5mm 6mm}
.grid4 figure{margin:0;text-align:center}
.grid4 img{height:105mm;max-width:100%;object-fit:contain;border-radius:3mm}
.grid4 figcaption{margin-top:1.5mm;font-size:9.5pt;color:#cfeee8}
.grid4 figcaption i{display:inline-grid;place-items:center;width:5.5mm;height:5.5mm;border-radius:50%;background:#f2b33d;color:#10201d;font-style:normal;font-weight:700;margin-right:1.5mm;font-size:8.5pt}
.brands{display:grid;gap:5mm}
.brand{background:#0f3a35;border:1px solid #2a7a70;border-left:2.5mm solid var(--c);border-radius:4mm;padding:4mm 5mm}
.b-head{display:flex;justify-content:space-between;align-items:baseline;gap:4mm;border-bottom:1px dashed #2a7a70;padding-bottom:2mm}
.b-head h3{margin:0;font-size:14pt;color:var(--c)}
.b-head span{color:#8fc9bf;font-size:9pt;text-align:right}
.b-steps{margin:2.5mm 0 0;padding-left:6mm}
.b-steps li{margin:2mm 0}
.b-steps li>b{display:block;color:#f2b33d}
.b-steps li>span{display:block;color:#e0f5f1}
.b-steps li>span b{color:#fff}
.b-note{margin:2.5mm 0 0;background:rgba(242,179,61,.1);border-radius:2.5mm;padding:2mm 3mm;font-size:9.3pt;color:#f6e3bb}
.faq{display:grid;gap:3.2mm}
.qa{background:#0f3a35;border:1px solid #2a7a70;border-radius:4mm;padding:3mm 5mm}
.qa>b{color:#f2b33d;font-size:11pt}
.qa p{margin:1mm 0 0;color:#e0f5f1}
.quick{display:grid;gap:3mm;margin-bottom:4mm}
.qk{background:#f4f6f5;color:#1d2b29;border-radius:3mm;padding:3mm 4.5mm}
.qk b{color:#0f4c47;font-size:10.5pt}
.qk p{margin:.8mm 0 0;font-size:9.6pt}
</style></head><body>${pages.join('')}</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: 'load' });
await page.pdf({ path: OUT, format: 'A4', printBackground: true, preferCSSPageSize: true });
await browser.close();
console.log('PDF:', OUT);
