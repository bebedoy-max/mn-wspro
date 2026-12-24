import crypto from 'node:crypto';
import { pool } from './db.js';
import { HttpError, wrap } from './errors.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MIMES = ['image/jpeg', 'image/png', 'image/webp'];

/** Kenali jenis gambar dari isi file (bukan dari nama/klaim klien). */
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** base64 / data URL -> { buffer, mime, sha256 }; menolak yang bukan JPG/PNG/WebP atau > 5 MB. */
export function decodeImage(data, _claimedMime) {
  const raw = String(data ?? '').replace(/^data:[^;,]+;base64,/, '');
  if (!raw) throw new HttpError(400, 'Gambar wajib diisi');
  const buffer = Buffer.from(raw, 'base64');
  if (!buffer.length) throw new HttpError(400, 'Gambar tidak valid');
  if (buffer.length > MAX_IMAGE_BYTES) throw new HttpError(400, 'Ukuran gambar maksimal 5 MB');
  const mime = sniff(buffer);
  if (!mime || !MIMES.includes(mime)) throw new HttpError(400, 'Format gambar harus JPG, PNG, atau WebP');
  return { buffer, mime, sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
}

export const mediaHandler = wrap(async (req, res) => {
  const sha = String(req.params.sha || '');
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new HttpError(404, 'Tidak ditemukan');
  const { rows } = await pool.query(
    `select mime, data from campaign_images where sha256 = $1
     union all select mime, data from app_media where sha256 = $1 limit 1`, [sha]);
  if (!rows[0]) throw new HttpError(404, 'Tidak ditemukan');
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type(rows[0].mime).send(rows[0].data);
});
