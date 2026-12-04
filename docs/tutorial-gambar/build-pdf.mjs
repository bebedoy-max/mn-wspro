// PDF panduan instalasi APRO BC per bahasa.
// Gambar: layar asli yang sudah di-rebrand (layar/<n>.jpg) + kotak penanda (marks.json).
// Teks (judul, keterangan, label kotak): docs/i18n/panduan.<lang>.json, digambar sebagai HTML
// sehingga huruf Cina / Hindi / Urdu tampil benar (butuh font Noto: fonts-noto-core, fonts-noto-cjk).
// Jalankan dari folder repo: node docs/tutorial-gambar/build-pdf.mjs [id en zh hi ur]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const { ASSETS } = await import(pathToFileURL(path.join(root, 'server/src/assets.js')).href);
const LOGO = `data:image/png;base64,${ASSETS['logo-wide.png'].data}`;
const MARKS = JSON.parse(fs.readFileSync(path.join(here, 'marks.json'), 'utf8'));
const SECTION_STEPS = [[1, 4], [5, 9], [10, 13], [14, 16], [17, 19]];
const COLORS = { red: '#ff2d55', gold: '#f2b33d', ok: '#4fe0a0' };
const TOTAL = 19;
const langs = process.argv.slice(2).length ? process.argv.slice(2) : ['id', 'en', 'zh', 'hi', 'ur'];

/** Ukuran asli gambar JPEG (dibaca dari header SOF). */
function jpegSize(buf) {
  let i = 2;
  while (i < buf.length) {
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  throw new Error('bukan JPEG');
}

const shots = {};
for (let n = 1; n <= TOTAL; n++) {
  const buf = fs.readFileSync(path.join(here, 'layar', `${n}.jpg`));
  shots[n] = { src: `data:image/jpeg;base64,${buf.toString('base64')}`, ...jpegSize(buf) };
}

function stepCard(T, n) {
  const s = shots[n];
  const [title, caption] = T.steps[n - 1];
  const pct = (v, total) => `${((v / total) * 100).toFixed(3)}%`;
  const marks = (MARKS[String(n)] || []).map((m) => {
    const [x1, y1, x2, y2] = m.box;
    const c = COLORS[m.color];
    const label = [m.num, m.label ? T.labels[m.label] : ''].filter(Boolean).join('  ');
    return `<i class="box" style="left:${pct(x1, s.w)};top:${pct(y1, s.h)};width:${pct(x2 - x1, s.w)};height:${pct(y2 - y1, s.h)};--c:${c}"></i>
      <b class="lbl ${m.pos}" data-pos="${m.pos}" data-x1="${x1 / s.w}" data-y1="${y1 / s.h}" data-x2="${x2 / s.w}" data-y2="${y2 / s.h}" style="--c:${c};color:${m.color === 'gold' ? '#1c1604' : '#fff'}">${label}</b>`;
  }).join('');
  return `<div class="card">
    <div class="ch"><img src="${LOGO}"><span>${T.doc}</span><em>${T.step} ${n}/${TOTAL}</em></div>
    <div class="shot"><div class="frame"><img src="${s.src}">${marks}</div></div>
    <div class="cap"><i>${n}</i><b>${title}</b><p>${caption}</p></div>
  </div>`;
}

function html(T, lang) {
  let pageNo = 1;
  const foot = () => `<div class="foot"><span>APRO BC · ${T.doc}</span><span>${T.page} ${++pageNo}</span></div>`;
  const pages = [];
  SECTION_STEPS.forEach(([a, b], si) => {
    const steps = [];
    for (let n = a; n <= b; n++) steps.push(n);
    for (let i = 0; i < steps.length; i += 2) {
      const [title, desc] = T.sections[si];
      pages.push(`<div class="page">
        <div class="sec"><span>${T.part} ${si + 1}/${SECTION_STEPS.length}</span><h2>${title}</h2>${i === 0 ? `<p>${desc}</p>` : ''}</div>
        <div class="pair">${steps.slice(i, i + 2).map((n) => stepCard(T, n)).join('')}</div>${foot()}</div>`);
    }
  });
  const rtl = lang === 'ur';
  return `<!doctype html><html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><style>
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe.ttf'].data});font-weight:400}
@font-face{font-family:LGC;src:url(data:font/ttf;base64,${ASSETS['LouisGeorgeCafe-Bold.ttf'].data});font-weight:700}
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font:11pt/1.5 LGC,"Noto Sans CJK SC","Noto Sans Devanagari","Noto Nastaliq Urdu",sans-serif;color:#e8fffb;background:#0a2623;-webkit-print-color-adjust:exact;print-color-adjust:exact}
${rtl ? 'body{line-height:2}h1,h2,h3{line-height:1.7!important}.cap p{line-height:2}' : ''}
.page{width:210mm;height:297mm;padding:12mm 12mm 14mm;position:relative;page-break-after:always;overflow:hidden;background:#0a2623}
.page:last-child{page-break-after:auto}
.cover{background:linear-gradient(160deg,#0f4c47,#0a2623 70%);display:flex;flex-direction:column;justify-content:center;padding:20mm}
.cover>img{width:80mm;height:auto;margin-bottom:6mm}
.tag{color:#f2b33d;font-weight:700;letter-spacing:.1em;font-size:10pt}
h1{font-size:30pt;line-height:1.15;margin:3mm 0 5mm}
.cover p{color:#8fc9bf;font-size:12.5pt;max-width:160mm;margin:0 0 4mm}
.box{background:rgba(255,255,255,.06);border:1px solid #2a7a70;border-radius:5mm;padding:5mm 7mm;max-width:165mm;margin-top:6mm}
.box b{color:#f2b33d}
.box ul{margin:2mm 0 0;padding-inline-start:6mm}.box li{margin:1.5mm 0}
.legend{display:flex;gap:5mm;flex-wrap:wrap;margin-top:6mm;font-size:10.5pt;color:#8fc9bf}
.legend i{display:inline-block;width:5mm;height:3.5mm;border-radius:1mm;border:2px solid;vertical-align:-0.6mm;margin-inline-end:1.5mm}
.sec{border-bottom:2px solid #f2b33d;padding-bottom:3mm;margin-bottom:4mm}
.sec span{color:#f2b33d;font-weight:700;font-size:9.5pt;letter-spacing:.06em;text-transform:uppercase}
.sec h2{margin:1mm 0 0;font-size:19pt;line-height:1.25}
.sec p{margin:1mm 0 0;color:#8fc9bf;font-size:10pt}
.pair{display:flex;gap:5mm;justify-content:center;align-items:flex-start}
.card{width:89mm;background:#0a2623;border-radius:4mm;overflow:hidden;border:1px solid #1d5a53;display:flex;flex-direction:column}
.ch{display:flex;align-items:center;gap:2.5mm;padding:2.5mm 3mm;background:linear-gradient(#0f4c47,#0a2623)}
.ch img{height:7mm}.ch span{flex:1;font-weight:700;font-size:9pt}
.ch em{font-style:normal;background:#f2b33d;color:#1c1604;border-radius:10mm;padding:.6mm 2.6mm;font-weight:700;font-size:8.5pt;white-space:nowrap}
.shot{padding:2mm 3mm 0;display:flex;justify-content:center}
.frame{position:relative;border:1.6mm solid #0d1f1c;border-radius:4mm;overflow:visible;line-height:0;max-height:170mm}
.frame>img{display:block;max-width:100%;max-height:166mm;width:auto;border-radius:2.4mm}
.box{position:static}
.frame .box{position:absolute;margin:0;padding:0;max-width:none;background:none;border:1mm solid var(--c);border-radius:2.4mm;box-shadow:0 0 0 .8mm color-mix(in srgb,var(--c) 35%,transparent)}
.lbl{position:absolute;white-space:nowrap;background:var(--c);border-radius:1.6mm;padding:.5mm 1.6mm;font-size:7pt;line-height:1.5;font-weight:700;direction:ltr;unicode-bidi:isolate}
.cap{margin:3mm;padding:3mm 3.5mm;border:1px solid #2a7a70;border-radius:3.5mm;background:#0f3531;display:grid;grid-template-columns:7mm 1fr;column-gap:2.5mm;row-gap:1mm}
.cap i{grid-row:span 2;width:7mm;height:7mm;border-radius:50%;background:#f2b33d;color:#1c1604;display:grid;place-items:center;font-style:normal;font-weight:700;font-size:10pt}
.cap b{font-size:11pt}.cap p{margin:0;font-size:9.3pt;color:#e0f5f1}
.foot{position:absolute;left:12mm;right:12mm;bottom:6mm;display:flex;justify-content:space-between;font-size:8.5pt;color:#8fc9bf}
table{width:100%;border-collapse:collapse;font-size:10pt;margin-top:3mm}
td,th{border:1px solid #2a7a70;padding:2.5mm 3mm;vertical-align:top;text-align:start}
th{background:#0f4c47}
</style></head><body>
<div class="page cover">
  <img src="${LOGO}">
  <div class="tag">${T.cover_tag}</div>
  <h1>${T.cover_h1}</h1>
  <p>${T.cover_p}</p>
  <div class="box"><b>${T.prep_h}</b><ul>${T.prep.map((x) => `<li>${x}</li>`).join('')}</ul></div>
  <div class="legend">${T.legend.map((x, i) => `<span><i style="border-color:${['#ff2d55', '#f2b33d', '#4fe0a0'][i]}"></i>${x}</span>`).join('')}</div>
  <p style="margin-top:8mm;font-size:10pt">${T.cover_note}</p>
</div>
${pages.join('\n')}
<div class="page">
  <div class="sec"><span>${T.tips_tag}</span><h2>${T.tips_h}</h2></div>
  <div class="box" style="max-width:none;margin-top:0"><b>${T.tips_box}</b><ul>${T.tips.map((x) => `<li>${x}</li>`).join('')}</ul></div>
  <table><tr><th style="width:38%">${T.th_problem}</th><th>${T.th_solution}</th></tr>
    ${T.faq.map(([q, a]) => `<tr><td>${q}</td><td>${a}</td></tr>`).join('')}</table>
  ${foot()}
</div>
<script>
// Label penanda: di atas kotak (atau di bawah / kanan), tetap di dalam gambar. Dipanggil setelah gambar dimuat.
window.placeLabels = () => { for (const f of document.querySelectorAll('.frame')) {
  const W = f.clientWidth, H = f.clientHeight;
  for (const l of f.querySelectorAll('.lbl')) {
    const d = l.dataset, w = l.offsetWidth, h = l.offsetHeight;
    let x = d.x1 * W - 2, y = d.y1 * H - h - 4;
    if (y < 2) y = d.y2 * H + 4;
    if (d.pos === 'below') y = d.y2 * H + 4;
    if (d.pos === 'right') { x = d.x2 * W + 5; y = (d.y1 * 1 + d.y2 * 1) / 2 * H - h / 2; }
    x = Math.max(2, Math.min(x, W - w - 2));
    y = Math.max(2, Math.min(y, H - h - 2));
    l.style.left = x + 'px'; l.style.top = y + 'px';
  }
} };
</script>
</body></html>`;
}

const browser = await chromium.launch();
for (const lang of langs) {
  const T = JSON.parse(fs.readFileSync(path.join(root, 'docs/i18n', `panduan.${lang}.json`), 'utf8'));
  const p = await browser.newPage();
  await p.setContent(html(T, lang), { waitUntil: 'load' });
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = r; im.onerror = r; }))));
    window.placeLabels();
  });
  const out = path.join(root, 'server/public/landing', `panduan-apro-bc.${lang}.pdf`);
  await p.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
  if (lang === 'id') fs.copyFileSync(out, path.join(root, 'docs', 'Panduan-Instalasi-APRO-BC.pdf'));
  await p.close();
  console.log('PDF:', out);
}
await browser.close();
