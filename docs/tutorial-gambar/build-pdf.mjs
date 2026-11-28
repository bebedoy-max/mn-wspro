// PDF panduan instalasi dari gambar langkah bertanda (docs/tutorial-gambar/langkah-XX.jpg).
// Jalankan dari folder repo: node docs/tutorial-gambar/build-pdf.mjs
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

const SECTIONS = [
  ['Pasang aplikasi', 'Unduh APK dari link admin, lalu pasang di HP.', [1, 2, 3, 4]],
  ['Login & mulai aktifkan', 'Masuk ke akun, lalu coba nyalakan Aksesibilitas (akan ditolak dulu, itu normal).', [5, 6, 7, 8, 9]],
  ['Izinkan setelan terbatas', 'Buka pembatasan APRO BC dari Setelan HP agar Aksesibilitas bisa dinyalakan.', [10, 11, 12, 13]],
  ['Nyalakan Aksesibilitas & START', 'Nyalakan Aksesibilitas, lalu mulai blast.', [14, 15, 16]],
  ['Buka mobile banking', 'Aplikasi bank menolak dibuka selama Aksesibilitas APRO BC menyala. Matikan dulu, nyalakan lagi sebelum START.', [17, 18, 19]],
];

let page = 1;
const foot = () => `<div class="foot"><span>APRO BC · Panduan Instalasi</span><span>Halaman ${++page}</span></div>`;
const pages = [];
SECTIONS.forEach(([title, desc, steps], si) => {
  for (let i = 0; i < steps.length; i += 2) {
    const pair = steps.slice(i, i + 2);
    pages.push(`<div class="page">
      <div class="sec"><span>Bagian ${si + 1}/${SECTIONS.length}</span><h2>${title}</h2>${i === 0 ? `<p>${desc}</p>` : ''}</div>
      <div class="pair">${pair.map((n) => `<img src="${img(n)}">`).join('')}</div>${foot()}</div>`);
  }
});

const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><style>
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe.ttf'].data});font-weight:400}
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe-Bold.ttf'].data});font-weight:700}
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font:11pt/1.5 LGC,sans-serif;color:#e8fffb;background:#0a2623;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;height:297mm;padding:12mm 12mm 14mm;position:relative;page-break-after:always;overflow:hidden;background:#0a2623}
.page:last-child{page-break-after:auto}
.cover{background:linear-gradient(160deg,#0f4c47,#0a2623 70%);display:flex;flex-direction:column;justify-content:center;padding:20mm}
.cover img{width:80mm;height:auto;margin-bottom:6mm}
.tag{color:#f2b33d;font-weight:700;letter-spacing:.1em;font-size:10pt}
h1{font-size:32pt;line-height:1.1;margin:3mm 0 5mm}
.cover p{color:#8fc9bf;font-size:13pt;max-width:150mm;margin:0 0 4mm}
.box{background:rgba(255,255,255,.06);border:1px solid #2a7a70;border-radius:5mm;padding:5mm 7mm;max-width:160mm;margin-top:6mm}
.box b{color:#f2b33d}
.box ol,.box ul{margin:2mm 0 0;padding-left:6mm}.box li{margin:1.5mm 0}
.legend{display:flex;gap:5mm;flex-wrap:wrap;margin-top:6mm;font-size:10.5pt;color:#8fc9bf}
.legend i{display:inline-block;width:5mm;height:3.5mm;border-radius:1mm;border:2px solid;vertical-align:-0.6mm;margin-right:1.5mm}
.sec{border-bottom:2px solid #f2b33d;padding-bottom:3mm;margin-bottom:5mm}
.sec span{color:#f2b33d;font-weight:700;font-size:9.5pt;letter-spacing:.08em;text-transform:uppercase}
.sec h2{margin:1mm 0 0;font-size:20pt}
.sec p{margin:1.5mm 0 0;color:#8fc9bf;font-size:10.5pt}
.pair{display:flex;gap:6mm;justify-content:center;align-items:flex-start;height:228mm}
.pair img{max-width:88mm;max-height:228mm;object-fit:contain;border-radius:4mm}
.foot{position:absolute;left:12mm;right:12mm;bottom:6mm;display:flex;justify-content:space-between;font-size:8.5pt;color:#8fc9bf}
table{width:100%;border-collapse:collapse;font-size:10pt;margin-top:3mm}
td,th{border:1px solid #2a7a70;padding:2.5mm 3mm;vertical-align:top;text-align:left}
th{background:#0f4c47}
</style></head><body>
<div class="page cover">
  <img src="${LOGO}">
  <div class="tag">PANDUAN UNTUK WORKER</div>
  <h1>Cara Instal &amp; Menjalankan<br>APRO BC</h1>
  <p>Ikuti 19 langkah bergambar ini sekali saja di HP kamu. Beberapa izin wajib diizinkan agar aplikasi bisa mengirim pesan otomatis dari WhatsApp kamu.</p>
  <div class="box"><b>Siapkan dulu</b><ul>
    <li>HP Android 8 atau lebih baru</li>
    <li>WhatsApp / WhatsApp Business <b>sudah login</b> di HP ini</li>
    <li>Internet stabil dan baterai cukup</li>
    <li>File APK dari admin (atau buka <b>mn.wspro.io/apk</b>)</li></ul></div>
  <div class="legend"><span><i style="border-color:#ff2d55"></i>Kotak merah = ketuk</span><span><i style="border-color:#f2b33d"></i>Kotak kuning = isi / ketik</span><span><i style="border-color:#4fe0a0"></i>Kotak hijau = berhasil</span></div>
  <p style="margin-top:8mm;font-size:10pt">Gambar diambil dari HP Honor. Nama menu bisa sedikit berbeda di merek HP lain.</p>
</div>
${pages.join('\n')}
<div class="page">
  <div class="sec"><span>Penting</span><h2>Tips selama blast &amp; masalah umum</h2></div>
  <div class="box" style="max-width:none;margin-top:0"><b>Selama blast</b><ul>
    <li>Biarkan layar menyala dan HP tidak terkunci. Jangan sentuh layar saat WhatsApp terbuka otomatis.</li>
    <li>Matikan penghemat baterai untuk APRO BC: Setelan &gt; Apps &gt; APRO BC &gt; Baterai &gt; <b>Tanpa batasan</b>.</li>
    <li>Hentikan kapan saja dengan tombol <b>STOP</b> di aplikasi atau di notifikasi.</li>
    <li>Mau buka mobile banking? Matikan Aksesibilitas dulu (langkah 17–19), nyalakan lagi sebelum START.</li>
    <li>Update aplikasi: tekan <b>Update sekarang</b> saat ada notifikasi, lalu Instal. Tidak perlu uninstall.</li></ul></div>
  <table>
    <tr><th style="width:38%">Masalah</th><th>Solusi</th></tr>
    <tr><td>Tombol Aksesibilitas abu-abu</td><td>Lakukan langkah 8 sampai 13 (Remove restriction), lalu langkah 14.</td></tr>
    <tr><td>Aksesibilitas mati sendiri</td><td>Nyalakan lagi (langkah 14–15) dan matikan penghemat baterai untuk aplikasi.</td></tr>
    <tr><td>"Belum ada kampanye berjalan"</td><td>Belum ada pesan untuk dikirim. Biarkan aplikasi berjalan atau coba lagi nanti.</td></tr>
    <tr><td>Berhenti: "pesan beruntun tanpa centang"</td><td>Cek internet dan akun WhatsApp (dibatasi/diblokir?), lalu START lagi.</td></tr>
    <tr><td>"Akun diblacklist"</td><td>Akun dihentikan admin. Hubungi admin.</td></tr>
    <tr><td>Aplikasi bank (SeaBank, Livin, BCA) menolak dibuka / "Risky App Detected"</td><td>Normal. Matikan Aksesibilitas APRO BC (langkah 18), buka bank, lalu nyalakan lagi (langkah 19). Atau pakai HP terpisah untuk blast.</td></tr>
    <tr><td>Di Setelan HP masih tertulis nama lama</td><td>Restart HP agar daftar aplikasi diperbarui.</td></tr>
    <tr><td>Lupa kata sandi</td><td>Hubungi admin untuk reset kata sandi.</td></tr>
  </table>
  ${foot()}
</div>
</body></html>`;

const out = path.join(root, 'docs', 'Panduan-Instalasi-APRO-BC.pdf');
const browser = await chromium.launch();
const p = await browser.newPage();
await p.setContent(html, { waitUntil: 'load' });
await p.evaluate(() => document.fonts.ready);
await p.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
await browser.close();
console.log('PDF:', out);
