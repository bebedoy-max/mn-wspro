// Pengamanan "hanya APK APRO asli" dengan Android Key Attestation.
//
// 1. APK membuat kunci di chip keamanan HP (TEE / StrongBox) dengan tantangan dari server. Chip itu menerbitkan rantai
//    sertifikat yang berakar di Google dan memuat: nama paket + sidik tanda tangan APK yang membuat kunci, status
//    bootloader (terkunci / tidak), dan tantangan tadi. Data ini ditulis oleh chip, bukan oleh aplikasi, jadi tidak bisa
//    dipalsukan bot, APK modifikasi, maupun emulator.
// 2. Server memeriksa rantai (akar Google, tidak dicabut), tantangan, paket, sidik tanda tangan (= APK yang diunggah
//    admin), dan bootloader terkunci. Bila lolos, kunci publiknya disimpan untuk akun itu.
// 3. Setiap permintaan tugas (ambil / lapor / lepas / cek ulang) ditandatangani kunci itu. Kunci privat tidak pernah
//    keluar dari chip dan hanya bisa dipakai APK yang membuatnya.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pool } from './db.js';
import { HttpError, wrap } from './errors.js';
import { apkSignerDigests } from './apk.js';
import { APP_PACKAGE, latestRelease } from './releases.js';
import { platformOf } from './pcreleases.js';
import { getSettings } from './settings.js';

// ---------------------------------------------------------------- DER (ASN.1) minimal
function tlv(buf, pos) {
  const start = pos;
  const b = buf[pos++];
  const cls = b >> 6;
  let tag = b & 0x1f;
  if (tag === 0x1f) {
    tag = 0;
    let c;
    do { c = buf[pos++]; tag = tag * 128 + (c & 0x7f); } while (c & 0x80);
  }
  let len = buf[pos++];
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[pos++];
  }
  if (pos + len > buf.length) throw new Error('DER rusak');
  return { cls, tag, value: buf.subarray(pos, pos + len), end: pos + len, start };
}
function kids(buf) {
  const out = [];
  for (let p = 0; p < buf.length;) { const t = tlv(buf, p); out.push(t); p = t.end; }
  return out;
}
const uint = (t) => { let v = 0; for (const x of t.value) v = v * 256 + x; return v; };

const KEY_DESC_OID = '2b06010401d679020111'; // 1.3.6.1.4.1.11129.2.1.17

/** Ekstensi KeyDescription dari sertifikat attestation (DER), atau null. */
function keyDescription(der) {
  const tbs = kids(tlv(der, 0).value)[0];
  const ext = kids(tbs.value).find((t) => t.cls === 2 && t.tag === 3);
  if (!ext) return null;
  for (const e of kids(kids(ext.value)[0].value)) {
    const parts = kids(e.value);
    if (parts[0].value.toString('hex') === KEY_DESC_OID) return parts[parts.length - 1].value;
  }
  return null;
}

/** Baca KeyDescription: tantangan, tingkat keamanan, paket & sidik APK, status bootloader. */
export function parseKeyDescription(desc) {
  const f = kids(tlv(desc, 0).value);
  const lists = [f[6], f[7]].map((l) => (l ? kids(l.value) : []));
  const find = (tag) => {
    for (const l of lists) { const x = l.find((t) => t.cls === 2 && t.tag === tag); if (x) return tlv(x.value, 0); }
    return null;
  };
  const out = { securityLevel: uint(f[1]), challenge: Buffer.from(f[4].value), packages: [], digests: [], locked: null, bootState: null };
  const app = find(709);
  if (app) {
    const [pk, dg] = kids(tlv(app.value, 0).value);
    for (const p of kids(pk.value)) out.packages.push(kids(p.value)[0].value.toString('utf8'));
    for (const d of kids(dg.value)) out.digests.push(d.value.toString('hex'));
  }
  const rot = find(704);
  if (rot) {
    const r = kids(rot.value);
    out.locked = r[1] ? r[1].value[0] !== 0 : null;
    out.bootState = r[2] ? uint(r[2]) : null;
  }
  return out;
}

// ---------------------------------------------------------------- akar Google & daftar pencabutan
let rootKeys = JSON.parse(readFileSync(new URL('./attest-roots.json', import.meta.url), 'utf8'))
  .map((pem) => new crypto.X509Certificate(pem).publicKey.export({ type: 'spki', format: 'der' }).toString('hex'));
let revoked = new Map();
let revokedAt = 0;
let fetchStatus = true;

/** Daftar kunci attestation yang dicabut Google (kunci pabrik bocor, dipakai modul root untuk memalsukan). Diperbarui tiap 12 jam. */
async function refreshRevoked() {
  if (!fetchStatus || Date.now() - revokedAt < 12 * 3600_000) return;
  revokedAt = Date.now();
  try {
    const r = await fetch('https://android.googleapis.com/attestation/status', { signal: AbortSignal.timeout(15_000) });
    const j = await r.json();
    if (j?.entries) revoked = new Map(Object.entries(j.entries).map(([k, v]) => [k.toLowerCase().replace(/^0+/, ''), v]));
  } catch (e) {
    revokedAt = Date.now() - 11 * 3600_000; // coba lagi 1 jam lagi
    console.error('[attestation] daftar pencabutan gagal diambil:', e.message);
  }
}

// ---------------------------------------------------------------- sidik APK resmi
let digestCache = { at: 0, list: [] };
/** Sidik tanda tangan APK resmi: dari APK yang diunggah admin (3 rilis terakhir) + tambahan di pengaturan. */
export async function officialDigests(s = null) {
  s = s || await getSettings();
  if (Date.now() - digestCache.at > 60_000) {
    const { rows } = await pool.query('select data from app_releases order by id desc limit 3');
    const set = new Set();
    for (const r of rows) for (const d of apkSignerDigests(r.data)) set.add(d);
    digestCache = { at: Date.now(), list: [...set] };
  }
  return [...new Set([...digestCache.list, ...(s.app_cert_sha256 || [])])];
}

// ---------------------------------------------------------------- tantangan (tanpa tabel: ditandatangani server)
const secret = () => process.env.JWT_SECRET || 'dev';
const mac = (userId, body) => crypto.createHmac('sha256', secret()).update(`attest:${userId}:`).update(body).digest().subarray(0, 16);
export function makeChallenge(userId) {
  const body = Buffer.alloc(24);
  crypto.randomBytes(16).copy(body, 0);
  body.writeBigUInt64BE(BigInt(Date.now()), 16);
  return Buffer.concat([body, mac(userId, body)]);
}
function challengeOk(userId, c) {
  if (c.length !== 40) return false;
  const body = c.subarray(0, 24);
  if (!crypto.timingSafeEqual(mac(userId, body), c.subarray(24))) return false;
  const age = Date.now() - Number(body.readBigUInt64BE(16));
  return age >= -60_000 && age < 15 * 60_000;
}

const keyId = (spki) => crypto.createHash('sha256').update(spki).digest('hex').slice(0, 32);

/**
 * Periksa rantai sertifikat attestation dari APK. Lolos = kunci disimpan untuk akun ini. Gagal = HttpError dengan alasan
 * singkat (juga dicatat untuk admin).
 */
export async function registerKey(userId, chainB64, model = null, devError = null) {
  const fail = async (msg) => {
    await pool.query('update users set attest_error = $2, attest_error_at = now() where id = $1', [userId, msg]);
    throw new HttpError(400, msg, { code: 'attest' });
  };
  if (devError && !chainB64?.length) return fail(`HP tidak bisa membuat kunci keamanan: ${String(devError).slice(0, 150)}`);
  if (!Array.isArray(chainB64) || chainB64.length < 2 || chainB64.length > 10) return fail('Sertifikat perangkat tidak lengkap');
  let certs;
  try { certs = chainB64.map((b) => new crypto.X509Certificate(Buffer.from(String(b), 'base64'))); } catch { return fail('Sertifikat perangkat rusak'); }
  for (let i = 0; i < certs.length - 1; i++) {
    if (!certs[i].verify(certs[i + 1].publicKey)) return fail('Rantai sertifikat perangkat tidak sah');
  }
  const root = certs[certs.length - 1];
  const rootKey = root.publicKey.export({ type: 'spki', format: 'der' }).toString('hex');
  if (!root.verify(root.publicKey) || !rootKeys.includes(rootKey)) return fail('Bukan chip keamanan HP asli (emulator / dipalsukan)');
  await refreshRevoked();
  for (const c of certs) {
    if (revoked.has(c.serialNumber.toLowerCase().replace(/^0+/, ''))) return fail('Kunci perangkat sudah dicabut Google (HP di-root / dipalsukan)');
  }
  let kd;
  try {
    const raw = keyDescription(Buffer.from(certs[0].raw));
    if (!raw) return fail('Bukan sertifikat attestation');
    kd = parseKeyDescription(raw);
  } catch { return fail('Sertifikat attestation tidak terbaca'); }
  if (!challengeOk(userId, kd.challenge)) return fail('Tantangan kedaluwarsa, coba lagi');
  if (kd.securityLevel < 1) return fail('HP tidak punya chip keamanan (software saja)');
  // Nama paket dari chip ikut dicatat: paket lain = APK dikloning / dijalankan di aplikasi kloning (Parallel Space,
  // Dual App pihak ketiga, dll.); kosong = HP tidak menyertakan nama aplikasi di sertifikat (kekhasan perangkat).
  if (!kd.packages.includes(APP_PACKAGE)) {
    const where = model ? ` [${String(model).slice(0, 60)}]` : '';
    return fail(kd.packages.length
      ? `Bukan aplikasi APRO BC: berjalan sebagai ${kd.packages.slice(0, 3).join(', ').slice(0, 120)}${where}`
      : `Sertifikat HP tidak memuat nama aplikasi${where}`);
  }
  const official = await officialDigests();
  if (!official.length) return fail('Sidik APK resmi belum diketahui: admin perlu mengunggah APK terbaru');
  if (!kd.digests.some((d) => official.includes(d))) return fail('APK bukan versi resmi (sudah dimodifikasi)');
  if (kd.locked === false || (kd.bootState !== null && kd.bootState !== 0)) return fail('Bootloader HP terbuka / sistem dimodifikasi (root)');
  const spki = certs[0].publicKey.export({ type: 'spki', format: 'der' });
  const id = keyId(spki);
  await pool.query(
    `insert into device_keys (id, user_id, public_key, security_level, model) values ($1, $2, $3, $4, $5)
     on conflict (id) do update set user_id = excluded.user_id, revoked_at = null`,
    [id, userId, spki, kd.securityLevel, model ? String(model).slice(0, 120) : null],
  );
  await pool.query('update users set attest_error = null, attest_error_at = null, attest_ok_at = now() where id = $1', [userId]);
  return { key_id: id, strongbox: kd.securityLevel === 2 };
}

let latestCache = { at: 0, r: null };
async function cachedLatest() {
  if (Date.now() - latestCache.at > 60_000) latestCache = { at: Date.now(), r: await latestRelease() };
  return latestCache.r;
}

// ---------------------------------------------------------------- tanda tangan per permintaan
const seen = new Map(); // tanda tangan yang sudah dipakai (anti kirim ulang), 15 menit
function replayed(sig) {
  const now = Date.now();
  if (seen.size > 20_000) for (const [k, t] of seen) if (now - t > 15 * 60_000) seen.delete(k);
  if (seen.has(sig)) return true;
  seen.set(sig, now);
  return false;
}
const keyCache = new Map();
async function publicKeyOf(id, userId) {
  const k = keyCache.get(id);
  if (k && k.userId === userId && Date.now() - k.at < 60_000) return k.key;
  const { rows } = await pool.query('select public_key from device_keys where id = $1 and user_id = $2 and revoked_at is null', [id, userId]);
  const key = rows[0] ? crypto.createPublicKey({ key: rows[0].public_key, format: 'der', type: 'spki' }) : null;
  keyCache.set(id, { key, userId, at: Date.now() });
  return key;
}

/** Teks yang ditandatangani APK: waktu, metode, path (+ query), SHA-256 isi permintaan. */
export const signedText = (ts, method, path, body) =>
  `${ts}\n${method.toUpperCase()}\n${path}\n${crypto.createHash('sha256').update(body || Buffer.alloc(0)).digest('hex')}`;

/** Periksa tanda tangan permintaan. Mengembalikan null bila sah, atau alasan singkat. */
export async function checkRequest(req) {
  const id = req.get('x-att-key');
  const ts = Number(req.get('x-att-ts'));
  const sig = req.get('x-att-sig');
  if (!id || !ts || !sig) return 'APK lama / tanpa tanda tangan APK asli';
  if (Math.abs(Date.now() - ts) > 15 * 60_000) return 'Jam HP tidak sesuai (atur tanggal & jam otomatis)';
  const key = await publicKeyOf(String(id), req.user.id);
  if (!key) return 'Kunci perangkat belum terdaftar';
  let ok = false;
  try { ok = crypto.verify('sha256', Buffer.from(signedText(ts, req.method, req.originalUrl, req.rawBody)), key, Buffer.from(sig, 'base64')); } catch { ok = false; }
  if (!ok) return 'Tanda tangan permintaan tidak sah';
  if (replayed(sig)) return 'Permintaan dikirim ulang';
  return null;
}

/**
 * Penjaga rute tugas. Bila "Wajib APK asli" aktif: permintaan dari HP harus bertanda tangan kunci attestation yang sah;
 * aplikasi PC hanya diterima bila diizinkan admin (PC tidak punya attestation). Bila tidak wajib: hanya dicatat.
 */
export const attestGuard = wrap(async (req, _res, next) => {
  const s = await getSettings();
  const pc = platformOf(req) === 'pc';
  const err = pc ? null : await checkRequest(req);
  // Tanpa tanda tangan tapi versinya terbaru: bukan APK lama, melainkan HP ini gagal mendaftarkan kunci APK asli.
  // Alasan sebenarnya (dari pendaftaran kunci) jangan ditimpa "APK lama" agar terlihat di admin & oleh blaster.
  const latest = pc ? null : await cachedLatest();
  const build = Number(req.get('x-app-build')) || 0;
  const unsigned = !!err && err.startsWith('APK lama');
  const current = unsigned && build > 0 && (!latest || build >= latest.version_code);
  if (!pc && !current) {
    if (!err) {
      pool.query(`update users set attest_ok_at = now() where id = $1 and (attest_ok_at is null or attest_ok_at < now() - interval '5 minutes' or attest_error_at >= attest_ok_at)`, [req.user.id]).catch(() => {});
    } else if (req.get('x-att-key') || s.attest_required) {
      pool.query(`update users set attest_error = $2, attest_error_at = now() where id = $1`, [req.user.id, err]).catch(() => {});
    }
  }
  if (!s.attest_required) return next();
  if (pc) {
    if (s.attest_allow_pc) return next();
    throw new HttpError(403, 'Blast lewat aplikasi PC sedang tidak diizinkan (pengamanan APK asli). Silakan blast memakai APK APRO BC di HP.', { code: 'attest_pc' });
  }
  if (current) {
    const { rows } = await pool.query('select attest_error from users where id = $1', [req.user.id]);
    const why = rows[0]?.attest_error && !rows[0].attest_error.startsWith('APK lama') ? rows[0].attest_error : '';
    throw new HttpError(403, `HP ini belum lolos pemeriksaan APK asli${why ? `: ${why}` : ''}. Tutup lalu buka lagi APRO BC dan tekan START (dicoba ulang tiap 10 menit). Bila tetap, hubungi admin.`, { code: 'attest' });
  }
  if (err) {
    throw new HttpError(403, unsigned ? 'Perbarui APRO BC ke versi terbaru untuk melanjutkan blast.' : `Perangkat belum terverifikasi sebagai APK APRO BC asli: ${err}`, { code: 'attest' });
  }
  // Wajib versi terbaru: APK asli tidak bisa diubah, jadi nomor build yang dikirimnya bisa dipercaya.
  if (latest && build < latest.version_code) {
    throw new HttpError(403, `Perbarui APRO BC ke versi terbaru (${latest.version_name}) untuk melanjutkan blast.`, { code: 'update' });
  }
  next();
});

/** Ringkasan untuk admin: blaster aktif 7 hari & status APK asli. */
export async function attestSummary() {
  const s = await getSettings();
  const { rows } = await pool.query(
    `select u.id, u.username, u.attest_ok_at, u.attest_error, u.attest_error_at, u.last_claim_at,
       (select count(*) from device_keys k where k.user_id = u.id and k.revoked_at is null)::int as keys
     from users u
     where u.role = 'blaster' and u.active and u.last_claim_at > now() - interval '7 days'
     order by u.last_claim_at desc limit 500`,
  );
  const items = rows.map((r) => {
    const ok = r.keys > 0 && r.attest_ok_at && (!r.attest_error_at || r.attest_ok_at >= r.attest_error_at);
    return { ...r, state: ok ? 'ok' : r.attest_error ? 'fail' : 'old' };
  });
  return {
    required: s.attest_required, allow_pc: s.attest_allow_pc, digests: await officialDigests(s), extra: s.app_cert_sha256 || [],
    counts: { ok: items.filter((x) => x.state === 'ok').length, fail: items.filter((x) => x.state === 'fail').length, old: items.filter((x) => x.state === 'old').length },
    items: items.filter((x) => x.state !== 'ok').slice(0, 100),
  };
}

export const _test = {
  setRoots: (pems) => { rootKeys = pems.map((pem) => new crypto.X509Certificate(pem).publicKey.export({ type: 'spki', format: 'der' }).toString('hex')); },
  noStatusFetch: () => { fetchStatus = false; },
  clearCache: () => { digestCache = { at: 0, list: [] }; keyCache.clear(); latestCache = { at: 0, r: null }; },
};
