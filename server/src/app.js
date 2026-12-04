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
import { getSettings } from './settings.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  // Unggah APK (base64) butuh batas lebih besar; rute lain tetap 20 MB.
  app.use('/api/admin/app-release', express.json({ limit: '120mb' }));
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  // Gambar kampanye, publik berdasarkan hash isi (sha256) agar bisa diunduh aplikasi & <img> admin.
  app.get('/api/media/:sha', mediaHandler);
  // Versi APK terbaru & unduhan (publik): blaster cukup membuka https://<server>/apk.
  app.get('/api/app/version', versionHandler);
  app.get('/apk', downloadHandler);
  // Info publik untuk landing page (tarif, minimal penarikan, versi APK, kontak support).
  app.get('/api/public/landing', async (_req, res, next) => {
    try {
      const [s, rel] = await Promise.all([getSettings(), latestRelease()]);
      res.set('Cache-Control', 'public, max-age=60').json({
        reward_image: s.reward_per_message, reward_text: s.reward_per_message_text, min_withdraw: s.min_withdraw,
        usdt: s.usdt_enabled, referral_l1: s.referral_levels > 0 ? s.referral_rate_l1 : 0,
        support_telegram: s.support_telegram || null, apk: rel ? { version_name: rel.version_name, size: rel.size } : null,
      });
    } catch (e) { next(e); }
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

  app.use('/admin', express.static(path.join(here, '..', 'public', 'admin')));
  // Aplikasi worker (dibuka di WebView APK; bisa juga di browser untuk klaim/referal).
  app.use('/app', express.static(path.join(here, '..', 'public', 'app')));
  // Halaman utama = landing page (variasi dipilih di Pengaturan admin); admin login lewat /admin.
  const landingDir = path.join(here, '..', 'public', 'landing');
  // Bahasa mengikuti negara pengunjung (IP) atau pilihan pengunjung; lihat src/lang.js.
  const inLang = (name, lang) => {
    const f = path.join(landingDir, name.replace('{lang}', lang));
    return fs.existsSync(f) ? f : path.join(landingDir, name.replace('{lang}', 'id'));
  };
  app.get('/', async (req, res, next) => {
    try {
      const v = (await getSettings()).landing_variant || 1;
      const lang = pickLang(req, res);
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
