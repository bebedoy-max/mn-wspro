// Rilis aplikasi PC (installer Windows .exe): unggah (super admin), info versi, unduh /download/pc,
// dan feed update otomatis untuk aplikasi desktop (electron-updater, provider "generic": /updates/latest.yml).
import crypto from 'node:crypto';
import { pool } from './db.js';
import { HttpError, wrap } from './errors.js';

export const MAX_INSTALLER_BYTES = 250 * 1024 * 1024;
const META = 'id, version_code, version_name, size, sha256, sha512, file_name, notes, force_update, created_at';

/** "1.2.3" -> 1002003 (nomor build CI bisa > 99). */
export function versionCode(name) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(name || '').trim());
  if (!m) return null;
  return Number(m[1]) * 1000000 + Number(m[2]) * 1000 + Number(m[3]);
}

/** Versi dari nama file installer, mis. "APRO-BC-PC-Setup-1.2.3.exe". */
export function versionFromFileName(name) {
  return /(\d{1,3}\.\d{1,3}\.\d{1,3})(?=\.exe$)/i.exec(String(name || ''))?.[1] ?? null;
}

const fileNameFor = (v) => `APRO-BC-PC-Setup-${v}.exe`;

export async function latestPcRelease() {
  const { rows } = await pool.query(`select ${META} from pc_releases order by id desc limit 1`);
  return rows[0] ?? null;
}

export function publicPcRelease(r) {
  return r ? {
    version_code: r.version_code, version_name: r.version_name, size: r.size, sha256: r.sha256,
    notes: r.notes, force_update: r.force_update, created_at: r.created_at, url: '/download/pc',
  } : null;
}

/** Unggah installer: body = isi file .exe (mentah). Versi dari ?version= atau nama file (?filename=). */
export async function uploadPcRelease(userId, buf, q = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 1000) throw new HttpError(400, 'Pilih file installer (.exe)');
  if (buf.readUInt16LE(0) !== 0x5a4d) throw new HttpError(400, 'File bukan installer Windows (.exe)');
  if (buf.length > MAX_INSTALLER_BYTES) throw new HttpError(400, 'Ukuran installer maksimal 250 MB');
  const version = String(q.version || '').trim() || versionFromFileName(q.filename);
  const code = versionCode(version);
  if (!code) throw new HttpError(400, 'Versi tidak terbaca. Pakai file hasil build (APRO-BC-PC-Setup-x.y.z.exe) atau isi versinya, mis. 1.0.0');
  const current = await latestPcRelease();
  if (current && code <= current.version_code && q.allow_same !== 'true') {
    throw new HttpError(409, `Versi ${version} tidak lebih baru dari versi aktif (${current.version_name})`);
  }
  const notes = String(q.notes ?? '').trim().slice(0, 2000) || null;
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const sha512 = crypto.createHash('sha512').update(buf).digest('base64');
  const { rows } = await pool.query(
    `insert into pc_releases (version_code, version_name, size, sha256, sha512, file_name, notes, force_update, data, uploaded_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning ${META}`,
    [code, version, buf.length, sha256, sha512, fileNameFor(version), notes, q.force_update === 'true', buf, userId],
  );
  // Simpan 3 versi terakhir saja (installer besar).
  await pool.query('delete from pc_releases where id not in (select id from pc_releases order by id desc limit 3)');
  return rows[0];
}

export async function updatePcReleaseMeta(body) {
  const r = await latestPcRelease();
  if (!r) throw new HttpError(404, 'Belum ada installer PC');
  const notes = body?.notes !== undefined ? String(body.notes).trim().slice(0, 2000) || null : r.notes;
  const force = body?.force_update !== undefined ? !!body.force_update : r.force_update;
  await pool.query('update pc_releases set notes = $2, force_update = $3 where id = $1', [r.id, notes, force]);
  return latestPcRelease();
}

async function sendInstaller(res, fileName = null) {
  const { rows } = fileName
    ? await pool.query('select version_name, sha256, file_name, data from pc_releases where file_name = $1 order by id desc limit 1', [fileName])
    : await pool.query('select version_name, sha256, file_name, data from pc_releases order by id desc limit 1');
  const r = rows[0];
  if (!r) return res.status(404).type('text/plain').send('Aplikasi PC belum tersedia. Hubungi admin.');
  res.set({
    'Content-Type': 'application/vnd.microsoft.portable-executable',
    'Content-Disposition': `attachment; filename="${r.file_name}"`,
    'Content-Length': r.data.length,
    'Cache-Control': 'no-store',
    ETag: `"${r.sha256}"`,
  });
  return res.send(r.data);
}

export const pcDownloadHandler = wrap(async (_req, res) => sendInstaller(res));

/** Feed electron-updater: versi terbaru + sha512 + ukuran file. */
export const pcUpdateFeedHandler = wrap(async (_req, res) => {
  const r = await latestPcRelease();
  if (!r) return res.status(404).type('text/plain').send('no release');
  const yml = [
    `version: ${r.version_name}`,
    'files:',
    `  - url: ${r.file_name}`,
    `    sha512: ${r.sha512}`,
    `    size: ${r.size}`,
    `path: ${r.file_name}`,
    `sha512: ${r.sha512}`,
    `releaseDate: '${new Date(r.created_at).toISOString()}'`,
    '',
  ].join('\n');
  res.set('Cache-Control', 'no-store').type('text/yaml').send(yml);
});

/** File installer yang disebut di latest.yml. */
export const pcUpdateFileHandler = wrap(async (req, res) => {
  const name = String(req.params.file || '');
  if (!/^APRO-BC-PC-Setup-\d{1,3}\.\d{1,3}\.\d{1,3}\.exe$/.test(name)) return res.status(404).end();
  return sendInstaller(res, name);
});

/** Permintaan dari aplikasi PC (header X-Platform: pc dari aplikasi desktop, atau ?platform=pc dari panel). */
export const platformOf = (req) => (String(req.get('x-platform') || req.query?.platform || '').toLowerCase() === 'pc'
  || /^pc\./i.test(req.hostname || '') ? 'pc' : 'hp');
