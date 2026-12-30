// Notifikasi push instan ke aplikasi HP blaster lewat Firebase Cloud Messaging (HTTP v1).
//  - Kunci service account: env FCM_SERVICE_ACCOUNT (JSON / base64-nya) atau ditempel super admin di Pengaturan.
//  - Token HP didaftarkan aplikasi (POST /api/push/token); token yang ditolak FCM dihapus otomatis.
//  - Pesan data prioritas tinggi: aplikasi menampilkan sendiri dengan suara "Aprooo", walau aplikasi tertutup.
//  - Pengirim berjalan tiap 5 detik: notifikasi admin/otomatis yang jatuh tempo & penarikan yang baru diproses.
// Tidak pernah melempar: push gagal tidak boleh menggagalkan proses utama.
import { createSign } from 'node:crypto';
import { pool } from './db.js';
import { pushEvent, wdEvent } from './events.js';
import { getSettings } from './settings.js';

export function parseServiceAccount(raw) {
  let text = String(raw ?? '').trim();
  if (!text) return null;
  if (!text.startsWith('{')) {
    try { text = Buffer.from(text, 'base64').toString('utf8').trim(); } catch { return null; }
  }
  try {
    const j = JSON.parse(text);
    const sa = {
      project_id: String(j?.project_id ?? '').trim(),
      client_email: String(j?.client_email ?? '').trim(),
      private_key: String(j?.private_key ?? '').replace(/\\n/g, '\n'),
      token_uri: String(j?.token_uri || 'https://oauth2.googleapis.com/token'),
    };
    if (!sa.project_id || !sa.client_email.includes('@') || !sa.private_key.includes('PRIVATE KEY')) return null;
    return sa;
  } catch { return null; }
}

let cfgCache = { at: 0, v: null };
export async function loadAccount() {
  if (Date.now() - cfgCache.at < 30_000) return cfgCache.v;
  const env = parseServiceAccount(process.env.FCM_SERVICE_ACCOUNT);
  let v = env ? { account: env, source: 'env' } : null;
  if (!v) {
    const { rows } = await pool.query(`select value from app_secrets where key = 'fcm_service_account'`).catch(() => ({ rows: [] }));
    const db = parseServiceAccount(rows[0]?.value);
    v = db ? { account: db, source: 'db' } : { account: null, source: 'none' };
  }
  cfgCache = { at: Date.now(), v };
  return v;
}
export const clearAccountCache = () => { cfgCache = { at: 0, v: null }; tokenCache = null; };

let tokenCache = null;
async function accessToken(sa) {
  if (tokenCache && tokenCache.email === sa.client_email && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: sa.token_uri, iat: now, exp: now + 3600,
  })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url');
  const res = await fetch(sa.token_uri, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`Token Google ditolak: ${j.error_description || j.error || res.status}`);
  tokenCache = { email: sa.client_email, token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return tokenCache.token;
}

/** Kirim ke satu token. Mengembalikan 'ok' | 'gone' (token tidak berlaku) | pesan galat. */
async function sendOne(sa, bearer, token, ev) {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: {
      token,
      // Seperti WSPro: blok notification ditampilkan Android sendiri walau aplikasi tertutup / dimatikan sistem,
      // memakai kanal & suara "Aprooo" aplikasi. Saat aplikasi terbuka, data dipakai aplikasi untuk menampilkannya.
      notification: { title: String(ev.title || 'APRO BC'), body: String(ev.body || '') },
      data: { id: String(ev.id), type: String(ev.type || ''), title: String(ev.title || ''), body: String(ev.body || ''), ...(ev.code ? { code: String(ev.code) } : {}), ...(ev.link ? { link: String(ev.link) } : {}) },
      android: {
        priority: 'HIGH', ttl: '86400s',
        notification: { channel_id: 'apro_events_v1', sound: 'aprooo', tag: String(ev.id), notification_priority: 'PRIORITY_HIGH', default_vibrate_timings: true },
      },
    } }),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.ok) return 'ok';
  const j = await res.json().catch(() => ({}));
  const code = j?.error?.details?.find?.((d) => d.errorCode)?.errorCode || j?.error?.status;
  if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') return 'gone';
  return j?.error?.message || `HTTP ${res.status}`;
}

/**
 * Kirim ke HP blaster: [userId] null = semua blaster aktif. [make](lang) membuat teks per bahasa aplikasi.
 * Mengembalikan { sent, failed, error }.
 */
export async function pushTo(userId, make) {
  const out = { sent: 0, failed: 0, error: null };
  try {
    const { account: sa } = await loadAccount();
    if (!sa) return { ...out, error: 'Kunci Firebase belum diatur' };
    const { rows } = await pool.query(
      `select p.token, p.lang from push_tokens p join users u on u.id = p.user_id
       where u.active and u.role = 'blaster' and ($1::bigint is null or p.user_id = $1)`, [userId],
    );
    if (!rows.length) return out;
    const bearer = await accessToken(sa);
    const gone = [];
    const texts = new Map();
    for (let i = 0; i < rows.length; i += 20) {
      await Promise.all(rows.slice(i, i + 20).map(async (r) => {
        const lang = r.lang || 'en';
        if (!texts.has(lang)) texts.set(lang, make(lang));
        const ev = texts.get(lang);
        if (!ev) return;
        const st = await sendOne(sa, bearer, r.token, ev).catch((e) => e.message);
        if (st === 'ok') out.sent++;
        else { out.failed++; if (st === 'gone') gone.push(r.token); else out.error = st; }
      }));
    }
    if (gone.length) await pool.query('delete from push_tokens where token = any($1)', [gone]);
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

let running = false;
/** Pengirim: notifikasi jatuh tempo & penarikan baru diproses (maks 10 menit ke belakang). Mengembalikan jumlah. */
export async function dispatchPush() {
  if (running) return 0;
  running = true;
  try {
    const { account } = await loadAccount();
    if (!account) return 0;
    let n = 0;
    const { rows: due } = await pool.query(
      `update push_notifications set pushed_at = now() where id in (
         select id from push_notifications where pushed_at is null and send_at <= now() and send_at > now() - interval '10 minutes'
         order by send_at limit 20 for update skip locked) returning *`,
    );
    for (const p of due) { await pushTo(p.user_id, (lang) => pushEvent(p, lang)); n++; }
    const s = await getSettings();
    const { rows: wds } = await pool.query(
      `update withdrawals set pushed_at = now() where id in (
         select id from withdrawals where pushed_at is null and status in ('approved', 'rejected')
           and processed_at > now() - interval '10 minutes' limit 50 for update skip locked) returning *`,
    );
    if (s.notif_wd) for (const w of wds) { await pushTo(w.user_id, (lang) => wdEvent(w, lang)); n++; }
    return n;
  } catch (e) {
    console.error('[push fcm]', e.message);
    return 0;
  } finally {
    running = false;
  }
}
