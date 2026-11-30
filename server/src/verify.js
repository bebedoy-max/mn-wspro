// Verifikasi tindakan penting blaster: penarikan, ganti kata sandi, ganti akun Telegram.
// Cara: sidik jari (kunci Android Keystore menandatangani tantangan dari server) atau OTP Telegram
// (untuk HP tanpa sidik jari / emulator). Tantangan berlaku 10 menit dan sekali pakai.
import crypto from 'node:crypto';
import { pool } from './db.js';
import { HttpError } from './errors.js';
import { getSettings } from './settings.js';
import { callTelegram } from './telegram.js';

export const PURPOSES = {
  withdraw: 'Penarikan saldo', password: 'Ganti kata sandi', telegram: 'Ganti akun Telegram', bio: 'Aktifkan sidik jari',
};
const TTL_MIN = 10;
const OTP_RESEND_SEC = 60;
const MAX_ATTEMPTS = 5;

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

async function methodsFor(userId) {
  const [bio, tg, s] = await Promise.all([
    pool.query('select key_id from bio_keys where user_id = $1', [userId]),
    pool.query('select chat_id from telegram_links where user_id = $1 and chat_id is not null', [userId]),
    getSettings(),
  ]);
  return {
    bio_key_id: bio.rows[0]?.key_id || null,
    otp: !!(tg.rows[0] && s.telegram_bot_token),
  };
}

/** Wajib verifikasi bila akun punya salah satu cara (kunci sidik jari atau Telegram terhubung). */
export async function verifyRequired(userId) {
  const m = await methodsFor(userId);
  return !!(m.bio_key_id || m.otp);
}

export async function startChallenge(userId, purpose) {
  if (!PURPOSES[purpose]) throw new HttpError(400, 'Jenis verifikasi tidak dikenal');
  await pool.query(`delete from verify_challenges where created_at < now() - interval '1 day'`);
  const m = await methodsFor(userId);
  const id = crypto.randomBytes(16).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  await pool.query(
    'insert into verify_challenges (id, user_id, purpose, nonce) values ($1, $2, $3, $4)', [id, userId, purpose, nonce],
  );
  return { id, nonce, purpose, required: !!(m.bio_key_id || m.otp), bio_key_id: m.bio_key_id, otp: m.otp };
}

async function loadChallenge(userId, id) {
  const { rows } = await pool.query(
    `select *, created_at > now() - make_interval(mins => ${TTL_MIN}) as fresh,
       extract(epoch from (now() - otp_sent_at))::float as since_otp
     from verify_challenges where id = $1 and user_id = $2`, [String(id ?? ''), userId],
  );
  const ch = rows[0];
  if (!ch || !ch.fresh || ch.used_at) throw new HttpError(400, 'Sesi verifikasi kedaluwarsa. Ulangi lagi.');
  return ch;
}

/** Kirim kode 6 angka ke akun Telegram yang terhubung. */
export async function sendOtp(userId, id) {
  const ch = await loadChallenge(userId, id);
  if (ch.since_otp !== null && ch.since_otp < OTP_RESEND_SEC) {
    throw new HttpError(429, `Tunggu ${Math.ceil(OTP_RESEND_SEC - ch.since_otp)} detik untuk kirim ulang kode`);
  }
  const s = await getSettings();
  const { rows } = await pool.query('select chat_id from telegram_links where user_id = $1 and chat_id is not null', [userId]);
  if (!rows[0] || !s.telegram_bot_token) throw new HttpError(400, 'Akun Telegram belum terhubung');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  try {
    await callTelegram(s.telegram_bot_token, 'sendMessage', {
      chat_id: rows[0].chat_id,
      parse_mode: 'HTML',
      text: `🔐 Kode verifikasi APRO BC: <b>${code}</b>\n\nUntuk: ${PURPOSES[ch.purpose]}\nBerlaku ${TTL_MIN} menit. `
        + 'Jangan berikan kode ini ke siapa pun, termasuk yang mengaku admin.',
    });
  } catch (e) {
    throw new HttpError(502, `Kode gagal dikirim ke Telegram: ${e.message}. Pastikan bot tidak kamu blokir.`);
  }
  await pool.query(
    'update verify_challenges set otp_hash = $2, otp_sent_at = now(), attempts = 0 where id = $1', [ch.id, sha(`${ch.id}:${code}`)],
  );
  return { sent: true, resend_after: OTP_RESEND_SEC };
}

function checkSignature(publicKey, nonce, signature) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify('sha256', Buffer.from(nonce), key, Buffer.from(String(signature || ''), 'base64'));
  } catch {
    return false;
  }
}

/** Selesaikan tantangan dengan tanda tangan sidik jari ({ signature }) atau kode OTP ({ code }). */
export async function finishChallenge(userId, id, body) {
  const ch = await loadChallenge(userId, id);
  if (ch.verified_at) return { ok: true, verify_id: ch.id };
  if (ch.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'Terlalu banyak percobaan. Ulangi verifikasi.');
  let method = null;
  if (body?.signature) {
    const { rows } = await pool.query('select public_key from bio_keys where user_id = $1', [userId]);
    if (rows[0] && checkSignature(rows[0].public_key, ch.nonce, body.signature)) method = 'bio';
  } else if (body?.code) {
    if (ch.otp_hash && sha(`${ch.id}:${String(body.code).replace(/\D/g, '')}`) === ch.otp_hash) method = 'otp';
  }
  if (!method) {
    await pool.query('update verify_challenges set attempts = attempts + 1 where id = $1', [ch.id]);
    throw new HttpError(400, body?.signature ? 'Sidik jari tidak cocok dengan akun ini. Pakai kode Telegram.' : 'Kode salah');
  }
  await pool.query('update verify_challenges set verified_at = now(), method = $2 where id = $1', [ch.id, method]);
  return { ok: true, verify_id: ch.id, method };
}

/**
 * Pastikan tindakan sudah diverifikasi. Tanpa verify_id yang sah -> 428 { need_verify }.
 * Kembalikan fungsi done() untuk menandai tantangan terpakai setelah tindakan berhasil.
 */
export async function requireVerified(userId, purpose, verifyId) {
  if (!(await verifyRequired(userId))) return async () => {};
  const { rows } = verifyId ? await pool.query(
    `select id from verify_challenges where id = $1 and user_id = $2 and purpose = $3 and verified_at is not null
       and used_at is null and verified_at > now() - make_interval(mins => ${TTL_MIN})`,
    [String(verifyId), userId, purpose],
  ) : { rows: [] };
  if (!rows[0]) throw new HttpError(428, 'Verifikasi dulu dengan sidik jari atau kode Telegram', { need_verify: true, purpose });
  return async () => { await pool.query('update verify_challenges set used_at = now() where id = $1', [rows[0].id]); };
}

/**
 * Daftarkan kunci sidik jari HP ini. Syarat: tantangan yang baru saja lolos verifikasi (OTP/sidik jari lama),
 * atau kata sandi bila akun belum punya cara verifikasi. Tanda tangan membuktikan kunci bisa dipakai.
 */
export async function enrollBioKey(userId, body, checkPasswordFn) {
  const publicKey = String(body?.public_key ?? '').replace(/\s/g, '');
  const keyId = String(body?.key_id ?? '').slice(0, 80);
  if (!publicKey || publicKey.length > 2000 || !keyId) throw new HttpError(400, 'Kunci sidik jari tidak valid');
  let nonce = null;
  if (body?.verify_id) {
    const { rows } = await pool.query(
      `select nonce from verify_challenges where id = $1 and user_id = $2 and verified_at is not null
         and verified_at > now() - make_interval(mins => ${TTL_MIN})`, [String(body.verify_id), userId],
    );
    nonce = rows[0]?.nonce ?? null;
  } else if (body?.password && body?.challenge_id && !(await verifyRequired(userId))) {
    if (!(await checkPasswordFn(String(body.password)))) throw new HttpError(400, 'Kata sandi salah');
    nonce = (await loadChallenge(userId, body.challenge_id)).nonce;
  }
  if (!nonce) throw new HttpError(400, 'Verifikasi dulu sebelum mengaktifkan sidik jari');
  if (!checkSignature(publicKey, nonce, body?.signature)) throw new HttpError(400, 'Tanda tangan sidik jari tidak valid');
  await pool.query(
    `insert into bio_keys (user_id, key_id, public_key) values ($1, $2, $3)
     on conflict (user_id) do update set key_id = excluded.key_id, public_key = excluded.public_key, created_at = now()`,
    [userId, keyId, publicKey],
  );
  return { ok: true };
}
