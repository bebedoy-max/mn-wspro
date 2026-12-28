import fs from 'node:fs';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS } from './assets.js';
import { errorHandler } from './errors.js';
import { appRouter } from './routes/app.js';
import { adminRouter } from './routes/admin.js';
import { mediaHandler } from './media.js';
import { pickLang } from './lang.js';
import { downloadHandler, latestRelease, versionHandler } from './releases.js';
import { latestPcRelease, pcDownloadHandler, pcUpdateFeedHandler, pcUpdateFileHandler, publicPcRelease } from './pcreleases.js';
import { getSettings } from './settings.js';
import { stockAvailable } from './stock.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  // Unggah APK (base64) butuh batas lebih besar; rute lain tetap 20 MB.
  app.use('/api/admin/app-release', express.json({ limit: '120mb' }));
  // Unggah installer PC: isi file mentah (bukan base64), maks 250 MB.
  app.put('/api/admin/pc-release', express.raw({ type: () => true, limit: '260mb' }));
  // Isi mentah disimpan untuk memeriksa tanda tangan APK asli (src/attest.js).
  app.use(express.json({ limit: '20mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  // Gambar kampanye, publik berdasarkan hash isi (sha256) agar bisa diunduh aplikasi & <img> admin.
  app.get('/api/media/:sha', mediaHandler);
  // Versi APK terbaru & unduhan (publik): blaster cukup membuka https://<server>/apk.
  app.get('/api/app/version', versionHandler);
  const offPage = (msg) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>APRO BC</title><body style="background:#0a2623;color:#e8fffb;font-family:sans-serif;padding:32px;text-align:center"><h2>${msg}</h2><p><a style="color:#3ee0c8" href="/">Kembali</a></p></body>`;
  app.get('/apk', async (req, res, next) => {
    try {
      if (!(await getSettings()).hp_enabled) return res.status(403).type('html').send(offPage('Aplikasi APRO BC HP sedang dinonaktifkan admin.'));
      return downloadHandler(req, res, next);
    } catch (e) { return next(e); }
  });
  // Aplikasi PC (installer Windows): unduhan, info versi, dan feed update otomatis electron-updater.
  app.get('/download/pc', async (req, res, next) => {
    try {
      if (!(await getSettings()).pc_enabled) return res.status(403).type('html').send(offPage('Aplikasi APRO BC PC sedang dinonaktifkan admin.'));
      return pcDownloadHandler(req, res, next);
    } catch (e) { return next(e); }
  });
  app.get('/api/app/version/pc', async (_req, res, next) => {
    try { res.set('Cache-Control', 'no-store').json({ release: publicPcRelease(await latestPcRelease()) }); } catch (e) { next(e); }
  });
  app.get('/updates/latest.yml', pcUpdateFeedHandler);
  app.get('/updates/:file', pcUpdateFileHandler);
  // Domain lama server PC (pc.apro.fly diarahkan ke server ini): /download = installer PC, / = landing PC.
  const pcHost = (req) => /^pc\./i.test(req.hostname || '');
  app.get('/download', (req, res) => res.redirect(302, pcHost(req) ? '/download/pc' : '/apk'));
  // Info publik untuk landing page (tarif, minimal penarikan, versi APK, kontak support).
  app.get('/api/public/landing', async (_req, res, next) => {
    try {
      const [s, rel, pc] = await Promise.all([getSettings(), latestRelease(), latestPcRelease()]);
      res.set('Cache-Control', 'public, max-age=60').json({
        reward_image: s.reward_per_message, reward_text: s.reward_per_message_text, min_withdraw: s.min_withdraw,
        usdt: s.usdt_enabled, referral_l1: s.referral_levels > 0 ? s.referral_rate_l1 : 0,
        support_telegram: s.support_telegram || null, apk: rel ? { version_name: rel.version_name, size: rel.size } : null,
        pc: pc ? { version_name: pc.version_name, size: pc.size } : null,
        hp_enabled: s.hp_enabled, pc_enabled: s.pc_enabled,
      });
    } catch (e) { next(e); }
  });
  // Dibaca server WS Pro: ajakan pindah ke APRO BC hanya tampil bila di sini masih ada nomor. Hanya ya/tidak, tanpa jumlah.
  app.get('/api/public/stock', async (_req, res, next) => {
    try { res.set('Cache-Control', 'no-store').json({ available: await stockAvailable() }); } catch (e) { next(e); }
  });
  app.use('/api/admin', adminRouter);
  // Bahasa bawaan aplikasi worker (pilihan di landing page / negara IP).
  app.get('/api/public/lang', (req, res) => res.set('Cache-Control', 'no-store').json({ lang: pickLang(req, null) }));
  app.use('/api', appRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Tidak ditemukan' }));

  // Font & logo WS Pro disimpan base64 (src/assets.js) agar tidak rusak saat sinkron Git.
  app.get('/assets/:name', (req, res) => {
    const a = ASSETS[req.params.name];
    if (!a) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=604800').type(a.type).send(Buffer.from(a.data, 'base64'));
  });

  // no-cache: browser menyimpan file tapi selalu memeriksa versi terbaru ke server (304 bila sama),
  // sehingga pembaruan tampilan admin/aplikasi langsung muncul tanpa perlu hapus cache manual.
  const freshStatic = (dir) => express.static(path.join(here, '..', 'public', dir), {
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  });
  app.use('/admin', freshStatic('admin'));
  // Aplikasi worker (dibuka di WebView APK; bisa juga di browser untuk klaim/referal).
  // Aplikasi PC versi lama (alamat pc.apro.fly) membuka /app/: arahkan ke aplikasi worker versi PC.
  app.use('/app', (req, res, next) => (pcHost(req) ? res.redirect(302, `/app-pc${req.url}`) : next()));
  app.use('/app', freshStatic('app'));
  // Aplikasi worker versi PC (dibuka di panel kiri aplikasi desktop APRO BC PC).
  app.use('/app-pc', freshStatic('app-pc'));
  // Halaman utama = landing page (variasi dipilih di Pengaturan admin); admin login lewat /admin.
  const landingDir = path.join(here, '..', 'public', 'landing');
  // Bahasa mengikuti negara pengunjung (IP) atau pilihan pengunjung; lihat src/lang.js.
  const inLang = (name, lang) => {
    const f = path.join(landingDir, name.replace('{lang}', lang));
    return fs.existsSync(f) ? f : path.join(landingDir, name.replace('{lang}', 'id'));
  };
  // Landing page versi PC: https://<server>/pc
  app.get('/pc', (req, res) => {
    const lang = pickLang(req, res);
    res.set({ 'Cache-Control': 'no-cache', Vary: 'Cookie', 'Content-Language': lang }).sendFile(inLang('pc.{lang}.html', lang));
  });
  app.get('/', async (req, res, next) => {
    try {
      const lang = pickLang(req, res);
      if (pcHost(req)) {
        return res.set({ 'Cache-Control': 'no-cache', Vary: 'Cookie', 'Content-Language': lang }).sendFile(inLang('pc.{lang}.html', lang));
      }
      const v = (await getSettings()).landing_variant || 1;
      res.set({ 'Cache-Control': 'no-cache', Vary: 'Cookie', 'Content-Language': lang })
        .sendFile(inLang(`v${v}.{lang}.html`, lang));
    } catch (e) { next(e); }
  });
  const GUIDE_NAME = { id: 'Panduan-Instalasi-APRO-BC', en: 'APRO-BC-Installation-Guide', zh: 'APRO-BC-安装教程', hi: 'APRO-BC-Installation-Guide-Hindi', ur: 'APRO-BC-Installation-Guide-Urdu' };
  const RR_NAME = { id: 'Panduan-Remove-Restriction-APRO-BC', en: 'APRO-BC-Remove-Restriction-Guide', zh: 'APRO-BC-解除限制教程', hi: 'APRO-BC-Remove-Restriction-Hindi', ur: 'APRO-BC-Remove-Restriction-Urdu' };
  app.get('/panduan', (req, res) => {
    const lang = pickLang(req, res);
    res.download(inLang('panduan-apro-bc.{lang}.pdf', lang), `${GUIDE_NAME[lang]}.pdf`);
  });
  app.get('/panduan-restriction', (req, res) => {
    const lang = pickLang(req, res);
    res.download(inLang('panduan-restriction-apro-bc.{lang}.pdf', lang), `${RR_NAME[lang]}.pdf`);
  });
  app.use('/landing', express.static(landingDir));

  app.use(errorHandler);
  return app;
}
