// Rilis APK: unggah (super admin), info versi terbaru (publik), unduh /apk (publik).
import crypto from 'node:crypto';
import { pool } from './db.js';
import { HttpError, wrap } from './errors.js';
import { readApkInfo } from './apk.js';

export const APP_PACKAGE = 'com.mnwspro.manual';
export const MAX_APK_BYTES = 80 * 1024 * 1024;

const META = `id, version_code, version_name, size, sha256, notes, force_update, created_at`;

export async function latestRelease(db = pool) {
  const { rows } = await db.query(`select ${META} from app_releases order by id desc limit 1`);
  return rows[0] ?? null;
}

/** Info versi untuk aplikasi (dibandingkan dengan BuildConfig.VERSION_CODE). */
export function publicRelease(r) {
  if (!r) return null;
  return {
    version_code: r.version_code,
    version_name: r.version_name,
    notes: r.notes || '',
    size: r.size,
    sha256: r.sha256,
    force_update: r.force_update,
    url: '/apk',
  };
}

export async function uploadRelease(userId, body) {
  const raw = String(body?.data ?? '').replace(/^data:[^;,]*;base64,/, '');
  if (!raw) throw new HttpError(400, 'Pilih file APK');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length < 1000 || buf.readUInt32LE(0) !== 0x04034b50) throw new HttpError(400, 'File bukan APK');
  if (buf.length > MAX_APK_BYTES) throw new HttpError(400, 'Ukuran APK maksimal 80 MB');
  const info = readApkInfo(buf);
  if (!info?.versionCode || !info.versionName) throw new HttpError(400, 'Versi APK tidak bisa dibaca. Pastikan file APK dari build Manual WS Pro.');
  if (info.packageName && info.packageName !== APP_PACKAGE) {
    throw new HttpError(400, `APK ini bukan Manual WS Pro (paket ${info.packageName})`);
  }
  const current = await latestRelease();
  if (current && info.versionCode <= current.version_code && !body?.allow_same) {
    throw new HttpError(409, `Versi APK (${info.versionName}, build ${info.versionCode}) tidak lebih baru dari versi aktif (${current.version_name}, build ${current.version_code})`);
  }
  const notes = String(body?.notes ?? '').trim().slice(0, 2000) || null;
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const { rows } = await pool.query(
    `insert into app_releases (version_code, version_name, package_name, size, sha256, notes, force_update, data, uploaded_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning ${META}`,
    [info.versionCode, info.versionName, info.packageName || APP_PACKAGE, buf.length, sha256, notes, !!body?.force_update, buf, userId],
  );
  // Simpan 3 rilis terakhir saja agar database tidak membengkak.
  await pool.query(`delete from app_releases where id not in (select id from app_releases order by id desc limit 3)`);
  return rows[0];
}

export const versionHandler = wrap(async (_req, res) => {
  res.set('Cache-Control', 'no-store').json({ release: publicRelease(await latestRelease()) });
});

export const downloadHandler = wrap(async (_req, res) => {
  const { rows } = await pool.query(
    'select version_name, version_code, sha256, data from app_releases order by id desc limit 1',
  );
  const r = rows[0];
  if (!r) return res.status(404).type('text/plain').send('APK belum tersedia. Hubungi admin.');
  res.set({
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="manual-wspro-${r.version_name}.apk"`,
    'Cache-Control': 'no-store',
    ETag: `"${r.sha256}"`,
  });
  res.send(r.data);
});
