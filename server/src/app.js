import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS } from './assets.js';
import { errorHandler } from './errors.js';
import { appRouter } from './routes/app.js';
import { adminRouter } from './routes/admin.js';
import { mediaHandler } from './media.js';
import { downloadHandler, versionHandler } from './releases.js';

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
  app.use('/api/admin', adminRouter);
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
  app.get('/', (_req, res) => res.redirect('/admin/'));

  app.use(errorHandler);
  return app;
}
