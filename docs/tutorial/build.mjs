// Membangun docs/tutorial-instalasi-apk.pdf dari HTML (Playwright/Chromium).
// Jalankan dari folder repo: node docs/tutorial/build.mjs
// Gambar asli HP ada di docs/tutorial/img/*.png; font & logo diambil dari server/src/assets.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { ASSETS } = await import(pathToFileURL(path.join(root, 'server/src/assets.js')).href);

const img = (f) => `data:image/png;base64,${fs.readFileSync(path.join(here, 'img', f)).toString('base64')}`;
const LOGO = `data:image/png;base64,${ASSETS['logo.png'].data}`;

// ---------- komponen mockup ----------
const status = (dark = true) => `<div class="sb ${dark ? 'd' : 'l'}"><span>11.15</span><span>▂▄▆ ▮</span></div>`;
const phone = (inner, cap = '') => `<figure class="ph"><div class="frame">${inner}</div>${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>`;
const shot = (src, cap) => phone(`<img class="shot" src="${src}">`, cap);
const tap = (txt) => `<span class="tap">${txt}</span>`;

const appLogin = phone(`${status()}<div class="app">
  <img class="alogo" src="${LOGO}"><div class="atitle">Manual WS Pro</div>
  <div class="asub">Blast otomatis dari WhatsApp asli di HP kamu</div>
  <div class="field">Username</div><div class="field">Kata sandi</div>
  <div class="btn gold ring">Masuk</div><div class="btn line">Daftar akun baru</div></div>`, 'Layar login aplikasi');

const appHomeOff = phone(`${status()}<div class="app home">
  <div class="hello">Halo, budi <span>Keluar</span></div>
  <div class="hero"><small>Saldo</small><b>Rp0</b><small>Hari ini: 0 terkirim · reward Rp0</small></div>
  <div class="card"><small>Aplikasi WhatsApp yang dipakai</small>
    <div class="radio"><i class="on"></i>WhatsApp <i></i>WA Business</div>
    <div class="bad">● Aksesibilitas belum aktif</div>
    <div class="btn line ring sm">Aktifkan Aksesibilitas</div></div>
  <div class="btn gold big">START</div></div>`, 'Aksesibilitas belum aktif');

const appHomeOn = phone(`${status()}<div class="app home">
  <div class="hello">Halo, budi <span>Keluar</span></div>
  <div class="hero"><small>Saldo</small><b>Rp12.500</b><small>Hari ini: 84 terkirim · reward Rp12.500</small></div>
  <div class="card"><small>Aplikasi WhatsApp yang dipakai</small>
    <div class="radio"><i class="on"></i>WhatsApp <i></i>WA Business</div>
    <div class="ok">● Aksesibilitas aktif</div>
    <small>Jarak kirim acak 15–30 detik per pesan.</small></div>
  <div class="btn gold big ring">START</div></div>`, 'Siap: tekan START');

const appRunning = phone(`${status()}<div class="app home">
  <div class="hello">Halo, budi <span>Keluar</span></div>
  <div class="btn red big">STOP</div>
  <div class="card"><b class="st">Terkirim ke 62812xxxx, memantau centang · 18 dtk</b>
  <small>Sesi ini: 12 centang · 9 centang 2 · 0 gagal · Rp1.800</small>
  <pre>11:15:02  [Promo] membuka chat 62812...
11:14:31  62813...: centang 2
11:14:05  [Promo] membuka chat 62813...</pre></div></div>`, 'Sedang berjalan');

const sysDialog = (title, body, buttons, extra = '') => phone(`${status(false)}<div class="sys">
  ${extra}<div class="sheet"><div class="stitle">${title}</div><div class="sbody">${body}</div>
  <div class="sbtns">${buttons}</div></div></div>`);

const downloadWarn = phone(`${status(false)}<div class="sys"><div class="browser">🔒 mn.wspro.io/apk</div>
  <div class="sheet"><div class="stitle">Download file?</div>
  <div class="sbody">File jenis ini dapat membahayakan perangkat. Tetap download <b>manual-wspro.apk</b>?</div>
  <div class="sbtns"><span>Batal</span>${tap('Tetap download')}</div></div></div>`, 'Peringatan browser saat mengunduh');

const unknownSrc = phone(`${status(false)}<div class="sys"><div class="settings">
  <div class="shead">‹ Instal aplikasi tak dikenal</div>
  <div class="srow"><div><b>Chrome</b><small>Izinkan dari sumber ini</small></div><div class="sw on ring"></div></div>
  <p class="snote">Ponsel dan data pribadi Anda lebih rentan terhadap serangan aplikasi dari sumber yang tidak dikenal.</p>
  </div></div>`, 'Nyalakan "Izinkan dari sumber ini"');

const playProtect = sysDialog('Diblokir oleh Play Protect',
  'Play Protect tidak mengenali developer aplikasi ini. Aplikasi dari developer tak dikenal terkadang tidak aman.',
  `<span class="ring">Detail lainnya ⌄</span>`,
  '').replace('</figure>', '<figcaption>Tekan "Detail lainnya"</figcaption></figure>');

const playProtect2 = sysDialog('Diblokir oleh Play Protect',
  'Play Protect tidak mengenali developer aplikasi ini...<br><br><span class="link ring">Tetap instal (tidak aman)</span>',
  `<span>OK</span>`).replace('</figure>', '<figcaption>Lalu "Tetap instal"</figcaption></figure>');

const notifPerm = sysDialog('Izinkan Manual WS Pro mengirim notifikasi?', '',
  `<span>Jangan izinkan</span>${tap('Izinkan')}`).replace('</figure>', '<figcaption>Izinkan notifikasi (untuk tombol STOP)</figcaption></figure>');

const appInfo = phone(`${status(false)}<div class="sys"><div class="settings">
  <div class="shead">‹ Info aplikasi <span class="dots ring">⋮</span></div>
  <div class="menu"><div class="ring2">Izinkan setelan terbatas</div><div>Uninstal untuk semua pengguna</div></div>
  <div class="appid"><img src="${LOGO}"><b>Manual WS Pro</b><small>versi 1.0.0</small></div>
  <div class="srow"><b>Notifikasi</b></div><div class="srow"><b>Izin</b></div><div class="srow"><b>Penghemat baterai</b></div>
  </div></div>`, 'Info aplikasi → ⋮ → Izinkan setelan terbatas');

const a11yOn = phone(`${status(false)}<div class="sys"><div class="settings">
  <div class="shead">‹ Manual WS Pro (otomatis kirim)</div>
  <div class="srow card2"><b>Manual WS Pro (otomatis kirim)</b><div class="sw on ring"></div></div>
  <div class="sheet in"><div class="stitle">Izinkan Manual WS Pro mengontrol perangkat sepenuhnya?</div>
  <div class="sbody">Aplikasi dapat melihat dan mengontrol layar serta melakukan tindakan.</div>
  <div class="sbtns col">${tap('Izinkan')}<span>Tolak</span></div></div></div></div>`, 'Nyalakan lalu tekan "Izinkan"');

const battery = phone(`${status(false)}<div class="sys"><div class="settings">
  <div class="shead">‹ Penghemat baterai</div>
  <div class="srow"><div><b>Tanpa batasan</b><small>Aplikasi bebas berjalan di latar belakang</small></div><i class="rb on ring"></i></div>
  <div class="srow"><div><b>Penghemat baterai (disarankan)</b></div><i class="rb"></i></div>
  <div class="srow"><div><b>Batasi aplikasi latar belakang</b></div><i class="rb"></i></div>
  </div></div>`, 'Pilih "Tanpa batasan"');

const notifStop = phone(`${status(false)}<div class="sys shade"><div class="ntf"><div class="nh"><img src="${LOGO}"> Manual WS Pro</div>
  <div class="nb">Mengirim ke 62812xxxx</div><div class="na">${tap('STOP')}</div></div>
  <div class="ntf dim"><div class="nh">WhatsApp</div><div class="nb">...</div></div></div>`, 'Hentikan dari notifikasi');

// ---------- halaman ----------
const step = (n, title, body, figs, note = '') => `<section class="step">
  <div class="sh"><span class="num">${n}</span><h2>${title}</h2></div>
  <div class="sbody2"><div class="txt">${body}${note ? `<div class="note">${note}</div>` : ''}</div>
  <div class="figs">${figs.join('')}</div></div></section>`;

const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><style>
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe.ttf'].data});font-weight:400}
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe-Bold.ttf'].data});font-weight:700}
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font:11pt/1.5 LGC,sans-serif;color:#17302c;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;min-height:297mm;padding:14mm 14mm 12mm;page-break-after:always;position:relative}
.page:last-child{page-break-after:auto}
.foot{position:absolute;bottom:7mm;left:14mm;right:14mm;font-size:8pt;color:#6a8a84;display:flex;justify-content:space-between}
h1{font-size:30pt;margin:0;line-height:1.1}
h2{font-size:15pt;margin:0}
b{font-weight:700}
.cover{background:linear-gradient(160deg,#0f4c47,#0a2623 70%);color:#e8fffb;display:flex;flex-direction:column;justify-content:center}
.cover .lg{width:110px;height:110px;border-radius:26px;margin-bottom:22px}
.cover .tag{color:#f2b33d;font-weight:700;letter-spacing:.08em;font-size:10pt;margin-bottom:10px}
.cover p{color:#8fc9bf;font-size:12.5pt;max-width:140mm}
.cover .box{margin-top:26px;background:rgba(255,255,255,.06);border:1px solid #2a7a70;border-radius:16px;padding:16px 20px;max-width:150mm}
.cover .box li{margin:4px 0}
.cover .foot{color:#8fc9bf}
.ph-head{display:flex;align-items:center;gap:10px;border-bottom:2px solid #f2b33d;padding-bottom:8px;margin-bottom:12px}
.ph-head img{width:28px;height:28px;border-radius:7px}
.ph-head span{font-weight:700;color:#0f4c47}
.step{border:1px solid #cfe3df;border-radius:16px;padding:10px 14px;margin-bottom:8px;break-inside:avoid}
.sh{display:flex;align-items:center;gap:10px;margin-bottom:6px}
.num{flex:0 0 30px;height:30px;border-radius:50%;background:#f2b33d;color:#1c1604;font-weight:700;display:grid;place-items:center}
.sbody2{display:flex;gap:14px;align-items:flex-start}
.txt{flex:1;font-size:10.5pt}
.txt ol,.txt ul{margin:4px 0;padding-left:18px}.txt li{margin:3px 0}
.note{margin-top:8px;background:#fff6e2;border-left:4px solid #f2b33d;padding:6px 10px;border-radius:6px;font-size:9.5pt}
.warn{background:#ffe9ee;border-left-color:#ff6b8a}
.figs{display:flex;gap:10px;flex:0 0 auto}
.ph{margin:0;width:150px;text-align:center;zoom:.7}
.frame{width:150px;height:318px;border:6px solid #1b1f1e;border-radius:22px;overflow:hidden;position:relative;background:#0a2623;box-shadow:0 4px 12px rgba(0,0,0,.18)}
figcaption{font-size:10.5pt;color:#4f6f69;margin-top:4px;line-height:1.3}
.shot{width:100%;height:100%;object-fit:cover;object-position:top}
.sb{height:16px;font-size:7pt;display:flex;justify-content:space-between;padding:2px 9px}
.sb.d{color:#e8fffb;background:#0f4c47}.sb.l{color:#222;background:#f1f3f6}
.app{padding:12px 10px;color:#e8fffb;font-size:7.5pt;text-align:center;background:#0a2623;height:100%}
.alogo{width:44px;height:44px;border-radius:11px;margin:14px auto 6px;display:block}
.atitle{font-size:11pt;font-weight:700}.asub{color:#8fc9bf;font-size:6.5pt;margin-bottom:10px}
.field{background:#134440;border:1px solid #2a7a70;border-radius:8px;padding:7px;text-align:left;color:#8fc9bf;margin:5px 0}
.btn{border-radius:9px;padding:7px;font-weight:700;margin:6px 0}
.gold{background:#f2b33d;color:#1c1604}.red{background:#ff6b8a;color:#2a0a14}
.line{border:1px solid #2a7a70;color:#e8fffb}.sm{padding:5px;font-size:7pt}
.big{padding:11px;font-size:10pt;margin-top:8px}
.home{text-align:left}
.hello{font-weight:700;font-size:9pt;display:flex;justify-content:space-between}.hello span{color:#8fc9bf;font-weight:400}
.hero{background:linear-gradient(135deg,#0f4c47,#0a2623);border:1px solid #2a7a70;border-radius:10px;padding:8px;margin:6px 0}
.hero b{display:block;color:#f2b33d;font-size:14pt}.hero small,.card small{color:#8fc9bf;display:block;font-size:6.5pt}
.card{background:#0f3531;border:1px solid #2a7a70;border-radius:10px;padding:8px;margin:6px 0}
.radio{margin:4px 0;font-size:7pt}.radio i{display:inline-block;width:8px;height:8px;border-radius:50%;border:1.5px solid #8fc9bf;margin:0 3px 0 6px;vertical-align:-1px}
.radio i.on{background:#f2b33d;border-color:#f2b33d}
.ok{color:#4fe0a0;font-weight:700;margin:4px 0}.bad{color:#ff6b8a;font-weight:700;margin:4px 0}
.st{font-size:7pt}
.card pre{font:5.6pt monospace;color:#8fc9bf;white-space:pre-wrap;margin:5px 0 0}
.sys{background:#f1f3f6;height:100%;position:relative;color:#1d1d1f;font-size:7.5pt}
.sheet{position:absolute;left:8px;right:8px;bottom:14px;background:#fff;border-radius:14px;padding:12px;box-shadow:0 4px 18px rgba(0,0,0,.18)}
.sheet.in{bottom:20px}
.stitle{font-weight:700;font-size:9pt;margin-bottom:6px}
.sbody{color:#444;font-size:7pt;margin-bottom:8px}
.sbtns{display:flex;justify-content:flex-end;gap:10px;color:#1a6fd8;font-weight:700}
.sbtns.col{flex-direction:column;align-items:stretch;text-align:center}
.link{color:#1a6fd8;font-weight:700}
.browser{background:#fff;margin:8px;border-radius:14px;padding:6px 9px;font-size:7pt;color:#555}
.settings{padding:6px 8px}
.shead{font-weight:700;font-size:9pt;margin:6px 0 10px;display:flex;justify-content:space-between}
.srow{background:#fff;border-radius:10px;padding:8px;margin:5px 0;display:flex;justify-content:space-between;align-items:center}
.srow small{display:block;color:#666;font-size:6.5pt}
.snote{color:#666;font-size:6.5pt}
.sw{width:24px;height:13px;border-radius:7px;background:#ccc;position:relative;flex:0 0 auto}
.sw.on{background:#1a73e8}.sw.on:after{content:"";position:absolute;right:2px;top:2px;width:9px;height:9px;border-radius:50%;background:#fff}
.rb{width:10px;height:10px;border-radius:50%;border:1.5px solid #888;flex:0 0 auto}.rb.on{border:3px solid #1a73e8}
.menu{position:absolute;right:10px;top:42px;background:#fff;border-radius:10px;box-shadow:0 4px 14px rgba(0,0,0,.2);z-index:2;font-size:7pt;width:112px}
.menu div{padding:7px 9px}
.appid{text-align:center;margin:30px 0 10px}.appid img{width:36px;height:36px;border-radius:9px;display:block;margin:0 auto 4px}.appid small{display:block;color:#666}
.dots{padding:0 5px;border-radius:50%}
.shade{background:#2b3130;padding:8px}
.ntf{background:#f5f7f7;border-radius:12px;padding:8px;margin-bottom:6px}
.ntf.dim{opacity:.5}
.nh{font-size:6.5pt;color:#555;display:flex;align-items:center;gap:4px}.nh img{width:11px;height:11px;border-radius:3px}
.nb{font-weight:700;margin:3px 0}.na{color:#1a6fd8;font-weight:700}
.ring{outline:2.5px solid #ff2d55;outline-offset:2px;border-radius:8px}
.ring2{outline:2.5px solid #ff2d55;outline-offset:-3px;border-radius:8px;font-weight:700}
.tap{outline:2.5px solid #ff2d55;outline-offset:2px;border-radius:6px;padding:0 3px}
table{width:100%;border-collapse:collapse;font-size:9.5pt}
td,th{border:1px solid #cfe3df;padding:6px 8px;vertical-align:top;text-align:left}
th{background:#0f4c47;color:#e8fffb}
.legend{font-size:9pt;color:#4f6f69;margin:0 0 10px}
</style></head><body>

<div class="page cover">
  <img class="lg" src="${LOGO}">
  <div class="tag">PANDUAN BLASTER</div>
  <h1>Cara Instal &amp; Menjalankan<br>Aplikasi Manual WS Pro</h1>
  <p>Ikuti langkah ini sekali saja di HP kamu. Ada beberapa izin yang wajib diizinkan agar aplikasi bisa mengirim pesan otomatis dari WhatsApp kamu.</p>
  <div class="box"><b>Yang perlu disiapkan</b><ul>
    <li>HP Android 8 atau lebih baru</li>
    <li>WhatsApp atau WhatsApp Business <b>sudah login</b> di HP ini</li>
    <li>Internet stabil (WiFi / data) dan baterai cukup</li>
    <li>Link download: <b>mn.wspro.io/apk</b></li>
    <li>Waktu sekitar 5 menit</li></ul></div>
  <div class="foot"><span>Manual WS Pro</span><span>Tampilan setelan bisa sedikit berbeda tergantung merek HP</span></div>
</div>

<div class="page">
  <div class="ph-head"><img src="${LOGO}"><span>Bagian 1 — Download &amp; instal</span></div>
  <p class="legend">Kotak <b style="color:#ff2d55">merah</b> pada gambar = bagian yang perlu ditekan.</p>
  ${step(1, 'Download file APK', `<ol>
    <li>Buka <b>https://mn.wspro.io/apk</b> di <b>Chrome</b> (atau link dari admin).</li>
    <li>Bila muncul peringatan "file dapat membahayakan", tekan <b>Tetap download</b>.</li>
    <li>Setelah selesai, tekan file <b>manual-wspro.apk</b> di notifikasi download (atau buka aplikasi <i>File / Download</i>).</li></ol>`,
    [downloadWarn], 'Download APK hanya dari link resmi admin. Jangan pasang APK kiriman orang lain.')}
  ${step(2, 'Izinkan instal dari sumber ini', `<ol>
    <li>Saat membuka APK pertama kali, HP akan meminta izin.</li>
    <li>Tekan <b>Setelan</b>, lalu nyalakan <b>Izinkan dari sumber ini</b>.</li>
    <li>Tekan tombol kembali (‹), lalu tekan <b>Instal</b>.</li></ol>`, [unknownSrc],
    'Di HP Xiaomi/Redmi/POCO, izin ini mungkin muncul sebagai pertanyaan "Izinkan instalasi?" — pilih Izinkan.')}
  ${step(3, 'Lewati peringatan Play Protect', `<ol>
    <li>Bila muncul <b>"Diblokir oleh Play Protect"</b>, tekan <b>Detail lainnya</b>.</li>
    <li>Tekan <b>Tetap instal</b>.</li>
    <li>Tunggu sampai muncul "Aplikasi terinstal", lalu tekan <b>Buka</b>.</li></ol>
    Peringatan ini muncul karena aplikasi tidak dipasang dari Play Store, bukan karena virus.`, [playProtect, playProtect2],
    'Bila Play Protect menawarkan "Kirim aplikasi untuk dipindai", boleh dipilih <b>Jangan kirim</b>.')}
  <div class="foot"><span>Manual WS Pro — Panduan Blaster</span><span>Halaman 2</span></div>
</div>

<div class="page">
  <div class="ph-head"><img src="${LOGO}"><span>Bagian 2 — Login &amp; izin notifikasi</span></div>
  ${step(4, 'Login atau daftar akun', `<ol>
    <li>Buka aplikasi <b>Manual WS Pro</b>.</li>
    <li>Sudah punya akun? Isi username &amp; kata sandi, tekan <b>Masuk</b>.</li>
    <li>Belum punya? Isi username &amp; kata sandi baru, tekan <b>Daftar akun baru</b>.</li></ol>`, [appLogin],
    'Lupa kata sandi? Hubungi admin untuk reset. Akun yang di-blacklist tidak bisa login.')}
  ${step(5, 'Izinkan notifikasi', `<ol>
    <li>Saat pertama dibuka, aplikasi meminta izin notifikasi.</li>
    <li>Tekan <b>Izinkan</b>.</li></ol>
    Notifikasi menampilkan status blast dan tombol <b>STOP</b> saat WhatsApp sedang terbuka.`, [notifPerm])}
  ${step(6, 'Pilih WhatsApp yang dipakai', `<ol>
    <li>Di beranda, pilih <b>WhatsApp</b> atau <b>WA Business</b> sesuai akun yang mau dipakai mengirim.</li>
    <li>Status <b style="color:#c8244f">"● Aksesibilitas belum aktif"</b> masih merah — lanjut ke Bagian 3.</li></ol>`, [appHomeOff])}
  <div class="foot"><span>Manual WS Pro — Panduan Blaster</span><span>Halaman 3</span></div>
</div>

<div class="page">
  <div class="ph-head"><img src="${LOGO}"><span>Bagian 3 — Aktifkan Aksesibilitas (WAJIB)</span></div>
  <p class="legend">Aksesibilitas dipakai aplikasi untuk menekan tombol <b>Kirim</b> di WhatsApp dan membaca centang. Tanpa izin ini aplikasi tidak bisa berjalan.</p>
  ${step(7, 'Coba nyalakan sekali (akan ditolak dulu)', `<ol>
    <li>Tekan <b>Aktifkan Aksesibilitas</b> di aplikasi.</li>
    <li>Pilih <b>Manual WS Pro (otomatis kirim)</b>.</li>
    <li>Tombolnya abu-abu bertuliskan <i>"Controlled by restricted setting"</i> dan muncul pesan <b>"App was denied access"</b>. Ini normal — tekan <b>Close</b>.</li></ol>`,
    [shot(img('a11y-restricted.png'), 'Tombol masih terkunci'), shot(img('a11y-denied.png'), 'Pesan "App was denied access"')],
    'Langkah ini perlu dilakukan dulu agar menu "Izinkan setelan terbatas" muncul di langkah 8.')}
  ${step(8, 'Izinkan setelan terbatas', `<ol>
    <li>Buka <b>Setelan → Aplikasi → Manual WS Pro</b> (atau tekan lama ikon aplikasi → <b>Info aplikasi</b>).</li>
    <li>Tekan <b>⋮</b> (titik tiga, kanan atas).</li>
    <li>Pilih <b>Izinkan setelan terbatas</b>, lalu masukkan PIN / sidik jari.</li></ol>`, [appInfo],
    'Tidak ada titik tiga? Pastikan langkah 7 sudah dilakukan. Di sebagian HP, pilihan ini ada di bagian bawah halaman Info aplikasi.')}
  <div class="foot"><span>Manual WS Pro — Panduan Blaster</span><span>Halaman 4</span></div>
</div>

<div class="page">
  <div class="ph-head"><img src="${LOGO}"><span>Bagian 3 — lanjutan</span></div>
  ${step(9, 'Nyalakan Aksesibilitas', `<ol>
    <li>Buka lagi <b>Setelan → Aksesibilitas → Manual WS Pro (otomatis kirim)</b>
      (di Xiaomi: <i>Setelan tambahan → Aksesibilitas → Aplikasi terinstal</i>).</li>
    <li>Nyalakan tombolnya — sekarang sudah bisa ditekan.</li>
    <li>Tekan <b>Izinkan</b> pada pertanyaan "mengontrol perangkat sepenuhnya".</li></ol>`, [a11yOn])}
  ${step(10, 'Matikan penghemat baterai untuk aplikasi', `<ol>
    <li><b>Setelan → Aplikasi → Manual WS Pro → Penghemat baterai</b>.</li>
    <li>Pilih <b>Tanpa batasan</b>.</li>
    <li>HP Xiaomi: nyalakan juga <b>Mulai otomatis</b> (Autostart) di halaman yang sama.</li></ol>
    Tanpa ini, HP bisa mematikan aplikasi diam-diam di tengah blast.`, [battery])}
  ${step(11, 'Cek status di aplikasi', `<ol>
    <li>Kembali ke aplikasi Manual WS Pro.</li>
    <li>Pastikan tertulis <b style="color:#137a4f">"● Aksesibilitas aktif"</b> (hijau).</li></ol>
    Bila masih merah, ulangi langkah 9.`, [appHomeOn])}
  <div class="foot"><span>Manual WS Pro — Panduan Blaster</span><span>Halaman 5</span></div>
</div>

<div class="page">
  <div class="ph-head"><img src="${LOGO}"><span>Bagian 4 — Mulai blast</span></div>
  ${step(12, 'Tekan START', `<ol>
    <li>Tekan <b>START</b>. Aplikasi akan membuka WhatsApp, mengisi pesan, dan menekan <b>Kirim</b> sendiri.</li>
    <li>Setiap pesan diberi jeda acak <b>15–30 detik</b>, lalu lanjut ke nomor berikutnya otomatis.</li>
    <li>Reward masuk ke saldo setelah pesan terkirim (centang).</li></ol>`, [appRunning],
    '<b>Selama blast:</b> biarkan layar menyala dan HP tidak terkunci, jangan sentuh layar saat WhatsApp terbuka otomatis, dan jangan buka aplikasi lain.')}
  ${step(13, 'Menghentikan blast', `<ul>
    <li>Tarik bilah notifikasi ke bawah, tekan <b>STOP</b> pada notifikasi Manual WS Pro; atau</li>
    <li>Buka aplikasi Manual WS Pro dan tekan tombol merah <b>STOP</b>.</li></ul>
    Aplikasi juga berhenti sendiri bila beberapa pesan beruntun tidak mendapat centang (cek internet / akun WhatsApp kamu).`, [notifStop])}
  ${step(14, 'Tarik saldo', `<ol>
    <li>Di beranda, tekan <b>Tarik saldo</b>.</li>
    <li>Pertama kali: isi <b>rekening penarikan</b>, yaitu pilih bank / e-wallet dari daftar, nomor rekening / HP e-wallet (jumlah digit dicek), dan nama pemilik. Cukup sekali; bisa diubah lewat <b>Ubah rekening</b>.</li>
    <li>Isi jumlah: minimal sesuai ketentuan admin, maksimal sebesar saldo (tekan <b>Tarik semua</b> untuk menarik seluruh saldo).</li>
    <li>Tekan <b>Ajukan</b>. Admin akan memproses pembayaran. Rekening tidak bisa diubah selama penarikan masih diproses.</li></ol>`, [])}
  <div class="foot"><span>Manual WS Pro — Panduan Blaster</span><span>Halaman 6</span></div>
</div>

<div class="page">
  <div class="ph-head"><img src="${LOGO}"><span>Masalah yang sering terjadi</span></div>
  <table>
    <tr><th style="width:38%">Masalah</th><th>Solusi</th></tr>
    <tr><td>Ada notifikasi / kartu "Update tersedia"</td><td>Tekan <b>Update sekarang</b>, tunggu unduhan selesai, buka file APK lalu tekan <b>Update / Instal</b>. Tidak perlu uninstall; akun &amp; saldo tetap. Bila Aksesibilitas mati setelah update, nyalakan lagi (langkah 9).</td></tr>
    <tr><td>"Aplikasi tidak terpasang" saat update</td><td>Terjadi bila aplikasi lama berasal dari versi uji coba lama. Uninstall sekali, pasang APK terbaru dari mn.wspro.io/apk, lalu ulangi Bagian 3. Update berikutnya tidak perlu uninstall lagi.</td></tr>
    <tr><td>Tombol Aksesibilitas abu-abu / "Controlled by restricted setting"</td><td>Lakukan langkah 7 lalu 8 (Izinkan setelan terbatas), kemudian langkah 9.</td></tr>
    <tr><td>Muncul "Aksesibilitas harus aktif" saat START</td><td>Aksesibilitas mati (sering terjadi setelah HP restart atau aplikasi dimatikan HP). Nyalakan lagi di langkah 9 dan pastikan langkah 10 sudah dilakukan.</td></tr>
    <tr><td>"Aplikasi WhatsApp yang dipilih belum terpasang"</td><td>Pilih jenis WhatsApp yang benar (WhatsApp / WA Business) di beranda, dan pastikan sudah login.</td></tr>
    <tr><td>Status "Belum ada kampanye berjalan"</td><td>Belum ada pesan untuk dikirim. Biarkan aplikasi berjalan (cek ulang tiap 30 detik) atau coba lagi nanti.</td></tr>
    <tr><td>Berhenti: "pesan beruntun tanpa centang"</td><td>Pesan hanya bertanda jam. Cek internet, buka WhatsApp dan pastikan akun tidak dibatasi/diblokir, lalu START lagi.</td></tr>
    <tr><td>"Akun diblacklist: ..."</td><td>Akun dihentikan admin. Hubungi admin.</td></tr>
    <tr><td>Aplikasi berhenti sendiri di tengah jalan</td><td>Matikan penghemat baterai (langkah 10), jangan kunci layar, dan jangan tutup aplikasi dari daftar aplikasi terbaru.</td></tr>
  </table>
  <div class="note warn" style="margin-top:14px"><b>Penting:</b> WhatsApp dapat membatasi akun yang mengirim banyak pesan ke nomor yang tidak menyimpan kontak kamu. Gunakan akun WhatsApp yang memang disiapkan untuk blast.</div>
  <div class="foot"><span>Manual WS Pro — Panduan Blaster</span><span>Halaman 7</span></div>
</div>
</body></html>`;

const out = path.join(root, 'docs', 'tutorial-instalasi-apk.pdf');
fs.writeFileSync(path.join(here, 'tutorial.html'), html);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
await browser.close();
console.log('PDF:', out);
