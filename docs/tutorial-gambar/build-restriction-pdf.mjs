// PDF "Panduan Remove Restriction" (Izinkan setelan terbatas) per merek HP, per bahasa.
// Teks: docs/i18n/restriction.<lang>.json. Butuh font Noto (fonts-noto-core, fonts-noto-cjk) untuk 中文/हिन्दी/اردو.
// Jalankan dari folder repo: node docs/tutorial-gambar/build-restriction-pdf.mjs [id en zh hi ur]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const { chromium } = createRequire(import.meta.url)('playwright');
const { ASSETS } = await import(pathToFileURL(path.join(root, 'server/src/assets.js')).href);
const shot = (n) => `data:image/jpeg;base64,${fs.readFileSync(path.join(here, 'layar', `${n}.jpg`)).toString('base64')}`;
const LOGO = `data:image/png;base64,${ASSETS['logo-wide.png'].data}`;
const langs = process.argv.slice(2).length ? process.argv.slice(2) : ['id', 'en', 'zh', 'hi', 'ur'];
const TOTAL = 9;
const path_ = (parts) => `<span class="path">${parts.map((p) => `<b>${p}</b>`).join('<i>›</i>')}</span>`;

function build(T, lang) {
  let pageNo = 0;
  const foot = () => `<div class="foot"><span>APRO BC · ${T.doc}</span><span>${T.page_of.replace('{n}', ++pageNo).replace('{t}', TOTAL)}</span></div>`;
  const head = (n, title, desc = '') => `<div class="sec"><span>${T.part} ${n}</span><h2>${title}</h2>${desc ? `<p>${desc}</p>` : ''}</div>`;
  const M = T.mock;
  // Ilustrasi layar HP (bukan tangkapan layar asli).
  const phoneMenu = () => `<div class="phone">
    <div class="ph-top"><span>‹</span><b>${M.app_info}</b><span class="dots hl">⋮</span></div>
    <div class="ph-menu"><div class="hl-box">${M.allow}</div><div>${M.uninstall_all}</div></div>
    <div class="ph-app"><span class="ph-ic">A</span><div><b>APRO BC</b><small>${M.version}</small></div></div>
    <div class="ph-row">${M.notif}</div><div class="ph-row">${M.perms}</div><div class="ph-row">${M.storage}</div>
    <div class="ph-dialog"><b>${M.allow_q}</b><small>${M.confirm}</small></div></div>`;
  const phoneBanner = () => `<div class="phone">
    <div class="ph-top"><span>‹</span><b>${M.app_info}</b><span class="dots">⋮</span></div>
    <div class="ph-banner hl-box">ⓘ ${M.banner} <em>${M.banner_link}</em></div>
    <div class="ph-app"><span class="ph-ic">A</span><div><b>APRO BC</b><small>${M.version}</small></div></div>
    <div class="ph-btns"><span>${M.uninstall}</span><span>${M.force_stop}</span></div>
    <div class="ph-row">${M.notif}</div><div class="ph-row">${M.perms}</div>
    <div class="ph-dialog"><b>${M.remove_q}</b><small>${M.remove_tap}</small></div></div>`;
  const brandCard = (b) => `<div class="brand" style="--c:${b.color}">
    <div class="b-head"><h3>${b.name}</h3><span>${b.os}</span></div>
    <ol class="b-steps"><li><b>${T.b_open}</b>${path_(b.info)}</li><li><b>${T.b_allow}</b><span>${b.where}</span></li><li><b>${T.b_enable}</b>${path_(b.a11y)}</li></ol>
    <p class="b-note">💡 ${b.note}</p></div>`;
  const pages = [];
  pages.push(`<div class="page cover"><img src="${LOGO}"><span class="tag">${T.cover_tag}</span>
    <h1>${T.cover_h1}<br><small>${T.cover_small}</small></h1><p>${T.cover_p}</p>
    <div class="box"><b>${T.who_h}</b><ul>${T.who.map((x) => `<li>${x}</li>`).join('')}</ul></div>
    <div class="box"><b>${T.why_h}</b> ${T.why}</div>${foot()}</div>`);
  pages.push(`<div class="page">${head(1, T.s1_h, T.s1_desc)}
    <div class="flow">${T.s1_steps.map(([t, x], i) => `<div class="step"><i>${i + 1}</i><b>${t}</b><span>${x}</span></div>`).join('')}</div>
    <div class="box wide"><b>${T.shortcut_h}</b><ul>${T.shortcut.map((x) => `<li>${x}</li>`).join('')}</ul></div>
    <div class="box wide"><b>${T.names_h}</b> ${T.names}<div class="chips">${T.chips.map((c) => `<span>${c}</span>`).join('')}</div></div>
    <div class="box wide"><b>${T.ver_h}</b>${T.ver.map(([k, p]) => `<div class="kv2"><span>${k}</span>${path_(p)}</div>`).join('')}</div>${foot()}</div>`);
  pages.push(`<div class="page">${head(2, T.s2_h, T.s2_desc)}<div class="two">
    <div><h4>${T.a_h}</h4><p class="muted">${T.a_brands}</p>${phoneMenu()}<ol class="mini">${T.a_steps.map((x) => `<li>${x}</li>`).join('')}</ol></div>
    <div><h4>${T.b_h}</h4><p class="muted">${T.b_brands}</p>${phoneBanner()}<ol class="mini">${T.b_steps.map((x) => `<li>${x}</li>`).join('')}</ol></div>
    </div>${foot()}</div>`);
  pages.push(`<div class="page">${head(3, T.s3_h, T.s3_desc)}<div class="grid4">
    ${[8, 9, 13, 14].map((n, i) => `<figure><img src="${shot(n)}"><figcaption><i>${T.figs[i][0]}</i> ${T.figs[i][1]}</figcaption></figure>`).join('')}
    </div>${foot()}</div>`);
  [[0, 2], [2, 5], [5, 7]].forEach(([a, z], i) => {
    pages.push(`<div class="page">${head(4, `${T.s4_h}${i ? ` ${T.s4_cont}` : ''}`, i ? '' : T.s4_desc)}
      <div class="brands">${T.brands.slice(a, z).map(brandCard).join('')}</div>${foot()}</div>`);
  });
  pages.push(`<div class="page">${head(5, T.s5_h)}<div class="faq">${T.faq.map(([q, x]) => `<div class="qa"><b>${q}</b><p>${x}</p></div>`).join('')}</div>${foot()}</div>`);
  pages.push(`<div class="page">${head(6, T.s6_h, T.s6_desc)}<div class="quick">${T.quick.map(([t, x]) => `<div class="qk"><b>${t}</b><p>${x}</p></div>`).join('')}</div>
    <p class="muted small">${T.source}</p>${foot()}</div>`);
  if (pages.length !== TOTAL) throw new Error(`TOTAL harus ${pages.length}`);
  const rtl = lang === 'ur';
  return `<!doctype html><html lang="${lang}" dir="${rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><style>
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
body{font-family:LGC,"Noto Sans CJK SC","Noto Sans Devanagari","Noto Nastaliq Urdu",sans-serif}
.path{direction:ltr;unicode-bidi:isolate}
.phone{direction:ltr;text-align:left}
${rtl ? 'body{line-height:1.9}h1,h2,h3,h4{line-height:1.7!important}.brand{border-left:1px solid #2a7a70;border-right:2.5mm solid var(--c)}.b-steps,.mini,.box ul{padding-left:0;padding-right:6mm}' : ''}
</style></head><body>${pages.join('')}</body></html>`;
}

const browser = await chromium.launch();
for (const lang of langs) {
  const T = JSON.parse(fs.readFileSync(path.join(root, 'docs/i18n', `restriction.${lang}.json`), 'utf8'));
  const page = await browser.newPage();
  await page.setContent(build(T, lang), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const out = path.join(root, 'server/public/landing', `panduan-restriction-apro-bc.${lang}.pdf`);
  await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
  if (lang === 'id') fs.copyFileSync(out, path.join(root, 'docs/Panduan-Remove-Restriction-APRO-BC.pdf'));
  await page.close();
  console.log('PDF:', out);
}
await browser.close();
