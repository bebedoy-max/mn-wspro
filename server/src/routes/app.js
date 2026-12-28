// API untuk aplikasi Android blaster (dan login admin).
import { assertDeviceAllowed, trackDevice, waOfficial } from '../device.js';
import { normalizeOwnPhone, normalizePhone } from '../message.js';
import { linkStatus, startLink, withdrawJoinCheck } from '../telegram.js';
import { Router } from 'express';
import { attestGuard, makeChallenge, registerKey } from '../attest.js';
import { pool } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import {
  blockedMessage, checkPassword, hashPassword, requireAuth, signToken, validateCredentials,
} from '../auth.js';
import { effectiveSpeed, getSettings, publicSettings, SPEEDS, speedOf } from '../settings.js';
import { deleteAccount, listAccounts, listProviders, MAX_ACCOUNTS, saveAccount } from '../payout.js';
import { eventsFor } from '../events.js';
import { enrollBioKey, finishChallenge, requireVerified, sendOtp, startChallenge } from '../verify.js';
import { latestRelease, publicRelease } from '../releases.js';
import { latestPcRelease, platformOf, publicPcRelease } from '../pcreleases.js';
import {
  BATCH_SIZES, claimBatch, claimTask, effectiveImage, resetAutoSlow, getBalance, getTodayStats, recheckTasks, watchTasks, releaseTask, reportTask, requestWithdrawal, withdrawQuote,
} from '../tasks.js';

export const appRouter = Router();

appRouter.post('/auth/login', wrap(async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const { rows } = await pool.query(
    'select id, username, role, active, blacklist_reason, password_hash from users where lower(username) = lower($1)',
    [username],
  );
  const user = rows[0];
  if (!user || !(await checkPassword(password, user.password_hash))) {
    throw new HttpError(401, 'Username atau kata sandi salah');
  }
  if (!user.active) throw new HttpError(403, blockedMessage(user));
  res.json({ token: signToken(user), user: { id: user.id, username: user.username, role: user.role } });
}));

appRouter.post('/auth/register', wrap(async (req, res) => {
  const s = await getSettings();
  if (!s.allow_register) throw new HttpError(403, 'Pendaftaran ditutup. Hubungi admin.');
  const { username, password } = validateCredentials(req.body?.username, req.body?.password);
  const hash = await hashPassword(password);
  // Kode referral opsional (dari link /app/?ref=KODE); kode salah ditolak agar upline tidak hilang diam-diam.
  const code = String(req.body?.referral_code ?? '').trim().toUpperCase();
  let referredBy = null;
  if (code) {
    const { rows: ref } = await pool.query('select id from users where referral_code = $1 and active', [code]);
    if (!ref[0]) throw new HttpError(400, 'Kode referral tidak ditemukan');
    referredBy = ref[0].id;
  }
  try {
    const { rows } = await pool.query(
      `insert into users (username, password_hash, referred_by, tg_required) values ($1, $2, $3, $4) returning id, username, role`,
      [username, hash, referredBy, !!s.require_telegram],
    );
    res.status(201).json({ token: signToken(rows[0]), user: rows[0] });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'Username sudah dipakai');
    throw err;
  }
}));

appRouter.use(requireAuth);
appRouter.use(trackDevice);

/** Akun baru (tg_required) belum menautkan Telegram: belum boleh mengambil tugas / menarik saldo. */
const tgPending = async (userId) => {
  const s = await getSettings();
  // Hanya berlaku bila aturan aktif dan bot Telegram sudah diatur (tanpa bot, worker tidak mungkin menautkan).
  if (!s.require_telegram || !s.telegram_bot_token) return false;
  return (await pool.query(
  `select 1 from users u where u.id = $1 and u.tg_required
     and not exists (select 1 from telegram_links t where t.user_id = u.id and t.chat_id is not null)`, [userId],
  )).rowCount > 0;
};
/** Nomor WA sudah lebih dulu dipakai akun lain (1 nomor WA = 1 akun APRO; akun yang lebih dulu memakainya yang berhak). */
// "Terpakai" hanya bila akun lain yang lebih dulu sudah MEMVERIFIKASI nomor ini (bukan sekadar mengetik).
// Nomor bisa pindah akun/perangkat: verifikasi di akun baru melepasnya dari akun lama (lihat PUT /me/wa).
const WA_TAKEN_SQL = (col) => `nullif(u.${col}, '') is not null and exists (select 1 from users o where o.id <> u.id
  and ((u.${col} = o.wa_phone and o.wa_phone_verified_at is not null)
    or (u.${col} = o.wa_business_phone and o.wa_business_phone_verified_at is not null))
  and (o.created_at, o.id) < (u.created_at, u.id))`;
export const WA_TAKEN_MSG = 'Nomor WA ini sudah dipakai akun APRO BC lain. Satu nomor WA hanya untuk satu akun. Silakan gunakan nomor WA yang lain.';
const assertWaFree = async (userId) => {
  const { rows } = await pool.query(
    `select case when u.wa_active = 'business' then u.wa_business_phone else u.wa_phone end as phone,
       case when u.wa_active = 'business' then ${WA_TAKEN_SQL('wa_business_phone')} else ${WA_TAKEN_SQL('wa_phone')} end as taken
     from users u where u.id = $1`, [userId],
  );
  if (rows[0]?.taken) {
    throw new HttpError(403, `Nomor WA +${rows[0].phone} sudah dipakai akun APRO BC lain. Satu nomor WA hanya untuk satu akun. Ganti nomor WA kamu di menu Blast.`);
  }
};
const TG_REQUIRED_MSG = 'Hubungkan akun Telegram dulu (wajib untuk akun baru). Buka aplikasi APRO BC lalu tekan "Hubungkan Telegram".';
// APK APRO asli: kunci attestation (lihat src/attest.js). Tantangan -> APK membuat kunci di chip HP -> rantai sertifikat.
appRouter.get('/attest/challenge', wrap(async (req, res) => {
  res.json({ challenge: makeChallenge(req.user.id).toString('base64') });
}));
appRouter.post('/attest', wrap(async (req, res) => {
  res.json({ ok: true, ...(await registerKey(req.user.id, req.body?.chain, req.body?.model, req.body?.error)) });
}));
appRouter.use('/tasks', attestGuard);

appRouter.use(['/tasks', '/withdrawals'], wrap(async (req, _res, next) => {
  if (req.method !== 'GET' && await tgPending(req.user.id)) throw new HttpError(403, TG_REQUIRED_MSG);
  next();
}));

appRouter.get('/me', wrap(async (req, res) => {
  const pc = platformOf(req) === 'pc';
  const [s, balance, today, payoutAccounts, release] = await Promise.all([
    getSettings(), getBalance(req.user.id), getTodayStats(req.user.id), listAccounts(req.user.id), pc ? latestPcRelease() : latestRelease(),
  ]);
  const { rows: extra } = await pool.query(
    `select u.referral_code, u.created_at, u.last_claim_at, u.wa_phone, u.wa_business_phone, u.wa_active, u.send_image, u.send_speed, u.typing_effect, u.rest_enabled, u.save_contact, u.auto_level, u.send_mode, u.batch_size, u.max_messages, u.wa_phone_verified_at, u.wa_business_phone_verified_at,
       ${WA_TAKEN_SQL('wa_phone')} as wa_phone_taken, ${WA_TAKEN_SQL('wa_business_phone')} as wa_business_phone_taken,
       (select count(*) from targets where claimed_by = u.id and sent_at is not null) as sent_total,
       (select count(*) from targets t join campaigns c on c.id = t.campaign_id
          where c.status = 'running' and t.status = 'pending') as queue_running,
       (select count(*) from withdrawals where user_id = u.id and status <> 'rejected'
          and created_at >= (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta')) as withdrawals_today
     from users u where u.id = $1`, [req.user.id],
  );
  // Jeda kirim mengikuti kecepatan pilihan blaster (dibaca aplikasi Android dari settings).
  // Kecepatan efektif: NEKAD/Barbar bisa turun otomatis ke Aman Banget bila pesan terus centang 1.
  const sp = speedOf(effectiveSpeed(extra[0]));
  // Pilihan gambar & mode mengikuti yang diaktifkan admin (pilihan yang dimatikan tidak tampil di aplikasi).
  if (extra[0]) {
    extra[0].send_image = effectiveImage(s, extra[0].send_image);
    if (!s.reward_text_enabled) extra[0].send_mode = 'normal';
  }
  res.json({
    telegram_required: await tgPending(req.user.id),
    user: { ...req.user, ...extra[0] }, ...balance, today, payout_account: payoutAccounts[0] ?? null, payout_accounts: payoutAccounts, max_accounts: MAX_ACCOUNTS,
    settings: {
      ...publicSettings(s), delay_min: sp.min, delay_max: sp.max, speeds: SPEEDS,
      // Dibaca APK: ketik pesan huruf demi huruf (hanya Aman Banget).
      typing_effect: extra[0]?.send_mode !== 'batch' && typingAllowed(extra[0]) && extra[0].typing_effect === true,
      // Mode Batch (dibaca APK): N nomor dibuat draft lalu dikirim beruntun.
      send_mode: extra[0]?.send_mode === 'batch' ? 'batch' : 'normal',
      batch_size: extra[0]?.batch_size || 10,
      batch_sizes: BATCH_SIZES,
      // Dibaca APK: berhenti otomatis setelah N pesan terkirim dalam satu sesi (mode Normal); 0 = tanpa batas.
      max_messages: extra[0]?.max_messages || 0,
      // Istirahat acak: diizinkan admin (rest_available) dan dinyalakan blaster (dibaca APK sebagai rest_enabled).
      rest_available: s.rest_enabled,
      // Tahap 2 penyesuaian otomatis menyalakan istirahat acak walau dimatikan.
      rest_enabled: (s.rest_enabled && extra[0]?.rest_enabled !== false) || (Number(extra[0]?.auto_level) >= 2 && extra[0]?.send_mode !== 'batch'),
      // Simpan kontak sebelum kirim: diizinkan admin (save_contact_available) dan dinyalakan blaster (dibaca APK).
      // "Paksa" (save_contact_force): selalu aktif untuk semua blaster, tanpa perlu blaster menyalakannya.
      save_contact_available: s.save_contact_enabled || s.save_contact_force,
      save_contact: s.save_contact_force || (s.save_contact_enabled && extra[0]?.save_contact === true),
    },
    app_release: pc ? publicPcRelease(release) : publicRelease(release),
  });
}));

/** Efek mengetik hanya untuk kecepatan Aman Banget dan mode Tanpa gambar. */
const typingAllowed = (u) => !!u && u.send_speed === 'aman_banget';

// Nomor WhatsApp di HP blaster (WhatsApp biasa / Business) dan aplikasi yang sedang dipakai blast.
appRouter.put('/me/wa', wrap(async (req, res) => {
  const b = req.body || {};
  const s = await getSettings();
  // Terbukti login di HP ini: aplikasi berhasil membuka chat "(Anda)" / chat tanpa tombol panggilan untuk nomor itu.
  const verified = b.verified === true || b.verified === 'true';
  const sets = [];
  const vals = [req.user.id];
  for (const key of ['wa_phone', 'wa_business_phone']) {
    if (b[key] === undefined) continue;
    let v = null;
    if (String(b[key] || '').trim()) {
      // Dengan kode negara dari pemilih negara (aplikasi baru) memakai aturan nomor target; tanpa itu tebakan lama.
      v = b.country ? normalizePhone(b[key], String(b.country).replace(/\D/g, '').slice(0, 4) || '62') : normalizeOwnPhone(b[key]);
      if (!v) throw new HttpError(400, 'Nomor WhatsApp tidak valid');
      // 1 nomor = 1 akun, tapi boleh pindah perangkat/akun. Begitu TERBUKTI login di HP ini (verified),
      // nomor dilepas dari akun lain (termasuk salinan yang belum terverifikasi) dan jadi milik akun ini.
      // Menyimpan nomor tanpa verifikasi tidak memblokir — nomor baru "terpakai" setelah ada akun yang memverifikasinya.
      if (verified) {
        await pool.query(
          `update users set
             wa_phone = case when wa_phone = $2 then null else wa_phone end,
             wa_phone_verified_at = case when wa_phone = $2 then null else wa_phone_verified_at end,
             wa_business_phone = case when wa_business_phone = $2 then null else wa_business_phone end,
             wa_business_phone_verified_at = case when wa_business_phone = $2 then null else wa_business_phone_verified_at end
           where id <> $1 and $2 in (wa_phone, wa_business_phone)`, [req.user.id, v],
        );
      }
    }
    vals.push(v);
    sets.push(`${key} = $${vals.length}`);
    // Nomor hanya bertanda terverifikasi bila aplikasi berhasil membuka chat "(Anda)" untuk nomor itu.
    sets.push(`${key}_verified_at = ${verified && v ? 'now()' : 'null'}`);
  }
  if (b.active !== undefined) {
    if (!['normal', 'business'].includes(b.active)) throw new HttpError(400, 'Aplikasi WhatsApp tidak dikenal');
    vals.push(b.active);
    sets.push(`wa_active = $${vals.length}`);
  }
  if (b.send_speed !== undefined) {
    if (!SPEEDS[b.send_speed]) throw new HttpError(400, 'Kecepatan kirim tidak dikenal');
    vals.push(b.send_speed);
    sets.push(`send_speed = $${vals.length}`, 'auto_level = 0', 'auto_level_at = now()');
  }
  if (b.send_mode !== undefined) {
    if (!['normal', 'batch'].includes(b.send_mode)) throw new HttpError(400, 'Mode kirim tidak dikenal');
    vals.push(b.send_mode);
    sets.push(`send_mode = $${vals.length}`);
  }
  if (b.batch_size !== undefined) {
    if (!BATCH_SIZES.includes(Number(b.batch_size))) throw new HttpError(400, 'Jumlah batch tidak valid');
    vals.push(Number(b.batch_size));
    sets.push(`batch_size = $${vals.length}`);
  }
  if (b.max_messages !== undefined) {
    const n = b.max_messages === '' || b.max_messages === null ? 0 : Number(b.max_messages);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new HttpError(400, 'Maks pesan harus angka 0 - 100.000 (0 = tanpa batas)');
    vals.push(n);
    sets.push(`max_messages = $${vals.length}`);
  }
  if (b.rest_enabled !== undefined) {
    vals.push(!(b.rest_enabled === false || b.rest_enabled === 'false'));
    sets.push(`rest_enabled = $${vals.length}`);
  }
  if (b.save_contact !== undefined) {
    const on = b.save_contact === true || b.save_contact === 'true';
    if (on && !s.save_contact_enabled) throw new HttpError(403, 'Fitur simpan kontak sedang dinonaktifkan admin');
    vals.push(on);
    sets.push(`save_contact = $${vals.length}`);
  }
  if (b.typing_effect !== undefined) {
    vals.push(b.typing_effect === true || b.typing_effect === 'true');
    sets.push(`typing_effect = $${vals.length}`);
  }
  if (b.send_image !== undefined) {
    vals.push(b.send_image === true || b.send_image === 'true');
    sets.push(`send_image = $${vals.length}`);
  }
  if (sets.length) sets.push('wa_issue = null', 'wa_issue_at = null'); // pengaturan WhatsApp diubah -> boleh mencoba lagi
  if (sets.length) await pool.query(`update users set ${sets.join(', ')} where id = $1`, vals);
  const { rows } = await pool.query('select wa_phone, wa_business_phone, wa_active, send_image, send_speed, typing_effect, rest_enabled, save_contact, send_mode, batch_size, max_messages, wa_phone_verified_at, wa_business_phone_verified_at from users where id = $1', [req.user.id]);
  res.json(rows[0]);
}));

appRouter.put('/me/password', wrap(async (req, res) => {
  const { rows } = await pool.query('select password_hash from users where id = $1', [req.user.id]);
  if (!(await checkPassword(String(req.body?.old_password ?? ''), rows[0].password_hash))) {
    throw new HttpError(400, 'Kata sandi lama salah');
  }
  const { password } = validateCredentials(req.user.username, req.body?.new_password);
  const done = await requireVerified(req.user.id, 'password', req.body?.verify_id);
  await pool.query('update users set password_hash = $2 where id = $1', [req.user.id, await hashPassword(password)]);
  await done();
  res.json({ ok: true });
}));

// ---------- Verifikasi sidik jari / OTP Telegram ----------
appRouter.post('/verify/start', wrap(async (req, res) => {
  res.json(await startChallenge(req.user.id, String(req.body?.purpose ?? '')));
}));
appRouter.post('/verify/otp', wrap(async (req, res) => {
  res.json(await sendOtp(req.user.id, req.body?.id));
}));
appRouter.post('/verify/finish', wrap(async (req, res) => {
  res.json(await finishChallenge(req.user.id, req.body?.id, req.body ?? {}));
}));
appRouter.post('/verify/bio-key', wrap(async (req, res) => {
  const check = async (pw) => {
    const { rows } = await pool.query('select password_hash from users where id = $1', [req.user.id]);
    return checkPassword(pw, rows[0].password_hash);
  };
  res.json(await enrollBioKey(req.user.id, req.body ?? {}, check));
}));

// Peringkat harian (WIB): pesan berbayar hari ini.
// Catatan diagnosa dari aplikasi (isi layar WhatsApp saat gagal). Dibatasi agar tidak membanjiri database.
appRouter.post('/diag', wrap(async (req, res) => {
  const kind = String(req.body?.kind || '').slice(0, 40);
  const detail = String(req.body?.detail || '').slice(0, 4000);
  if (!kind || !detail) return res.json({ ok: false });
  const { rows } = await pool.query(
    `select count(*)::int as n from app_diag where user_id = $1 and created_at > now() - interval '1 hour'`, [req.user.id],
  );
  if (rows[0].n >= 60) return res.json({ ok: false });
  const tid = Number(req.body?.target_id) || null;
  const ver = String(req.get('user-agent') || '').match(/ManualWSPro\/([\w.]+)/)?.[1] || null;
  await pool.query('insert into app_diag (user_id, target_id, kind, detail, app_version) values ($1, $2, $3, $4, $5)',
    [req.user.id, tid, kind, detail, ver]);
  res.json({ ok: true });
}));

appRouter.get('/rank', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `with day as (select (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') as start),
     r as (select user_id, count(*) as msgs from reward_ledger, day where kind = 'message' and created_at >= day.start group by user_id)
     select u.id, u.username, r.msgs, rank() over (order by r.msgs desc) as pos
     from r join users u on u.id = r.user_id order by r.msgs desc, u.username`,
  );
  const me = rows.find((r) => r.id === req.user.id);
  res.json({ top: rows.slice(0, 10).map(({ id, ...r }) => ({ ...r, me: id === req.user.id })), me: me ? { pos: me.pos, msgs: me.msgs } : null, total: rows.length });
}));

// Referral: kode, tarif komisi, ringkasan tim, dan daftar anggota (level 1-3).
appRouter.get('/referral', wrap(async (req, res) => {
  const s = await getSettings();
  const { rows: me } = await pool.query('select referral_code from users where id = $1', [req.user.id]);
  const { rows: team } = await pool.query(
    `with recursive tree as (
       select id, username, created_at, 1 as level from users where referred_by = $1
       union all
       select u.id, u.username, u.created_at, t.level + 1 from users u join tree t on u.referred_by = t.id where t.level < 3)
     select t.username, t.level, t.created_at,
       (select count(*) from targets where claimed_by = t.id and sent_at is not null) as messages,
       (select coalesce(sum(amount), 0) from reward_ledger where kind = 'referral' and user_id = $1 and source_user_id = t.id)::numeric as bonus
     from tree t order by t.created_at desc limit 200`, [req.user.id],
  );
  const { rows: tot } = await pool.query(
    `select coalesce(sum(amount), 0)::numeric as bonus, count(*) as messages from reward_ledger where kind = 'referral' and user_id = $1`,
    [req.user.id],
  );
  res.json({
    code: me[0].referral_code,
    levels: s.referral_levels,
    rates: [s.referral_rate_l1, s.referral_rate_l2, s.referral_rate_l3].slice(0, s.referral_levels),
    active: s.referral_levels > 0 && s.referral_rate_l1 > 0,
    total_team: team.length,
    team_messages: team.reduce((a, t) => a + Number(t.messages), 0),
    total_bonus: tot[0].bonus,
    bonus_messages: tot[0].messages,
    team,
  });
}));

appRouter.get('/withdrawals/quote', wrap(async (req, res) => {
  res.json(await withdrawQuote(req.user.id, req.query.amount, undefined, Number(req.query.account_id) || null));
}));

// Dipanggil tombol START: sesi baru mulai lagi dari kecepatan pilihan blaster.
appRouter.post('/me/blast-start', wrap(async (req, res) => {
  await resetAutoSlow(req.user.id);
  res.json({ ok: true });
}));

// Notifikasi bersuara di APK: penarikan diproses & kampanye baru (dicek berkala oleh aplikasi).
appRouter.get('/events', wrap(async (req, res) => {
  // push=1: HP ini menerima push instan (FCM); yang sudah dikirim lewat push tidak ditampilkan lagi oleh polling.
  res.json(await eventsFor(req.user.id, req.query.since, String(req.query.lang || ''), req.query.push === '1'));
}));

appRouter.post('/tasks/claim', wrap(async (req, res) => {
  await assertPlatformOn(req);
  await assertDeviceAllowed(req);
  await assertWaFree(req.user.id);
  res.json(await markPlatform(req, await claimTask(req.user.id)));
}));

appRouter.post('/tasks/claim-batch', wrap(async (req, res) => {
  await assertPlatformOn(req);
  await assertDeviceAllowed(req);
  await assertWaFree(req.user.id);
  res.json(await markPlatform(req, await claimBatch(req.user.id, req.body?.n)));
}));

/** Catat tugas yang baru diambil dikirim dari HP atau PC (laporan admin), plus kapan terakhir memakai tiap jenis. */
/** Aplikasi HP / PC dimatikan admin: tidak boleh mengambil tugas dari jenis itu. */
async function assertPlatformOn(req) {
  const s = await getSettings();
  const p = platformOf(req);
  if (p === 'pc' && !s.pc_enabled) throw new HttpError(403, 'Blast lewat aplikasi PC sedang dinonaktifkan admin. Silakan blast memakai aplikasi APRO BC di HP.');
  if (p === 'hp' && !s.hp_enabled) throw new HttpError(403, 'Blast lewat aplikasi HP sedang dinonaktifkan admin. Silakan blast memakai aplikasi APRO BC PC di komputer.');
}

async function markPlatform(req, out) {
  const p = platformOf(req);
  const ids = [out?.task?.id, ...(out?.tasks || []).map((t) => t.id)].filter(Boolean);
  if (ids.length) {
    // Sidik pengiriman untuk analisa rate centang 2 (perangkat, WhatsApp, APK, mode & kecepatan saat diambil).
    const d = req.device || {};
    const { rows: u } = await pool.query('select send_mode, batch_size, send_speed, typing_effect, save_contact, auto_level, device from users where id = $1', [req.user.id]);
    const dv = p === 'hp' ? { ...(u[0]?.device || {}), ...d } : {};
    const ctx = Object.fromEntries(Object.entries({
      wa_pkg: dv.wa_pkg, wa_ver: dv.wa_ver, model: dv.model, sdk: dv.sdk, build: dv.app_build,
      wa_off: dv.wa_cert ? waOfficial(dv, await getSettings()) : undefined,
      mode: p === 'pc' ? 'normal' : u[0]?.send_mode, batch: u[0]?.send_mode === 'batch' && p === 'hp' ? u[0]?.batch_size : undefined,
      speed: u[0]?.send_speed, typing: u[0]?.typing_effect, auto: Number(u[0]?.auto_level) || undefined,
      // Kontak disimpan dulu sebelum chat dibuka (hanya APK HP, dan hanya bila diizinkan admin).
      // APK lama / izin kontak belum diberi (header X-Contacts bukan "1") = kontak tidak disimpan.
      contact: p === 'hp' ? !!((await getSettings()).save_contact_enabled && u[0]?.save_contact && req.get('x-contacts') === '1') : undefined,
    }).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    await pool.query(`update targets set platform = $2, ctx = $3::jsonb || jsonb_strip_nulls(jsonb_build_object('img', with_image)) where id = any($1)`, [ids, p, ctx]);
  }
  await pool.query(`update users set ${p === 'pc' ? 'pc_seen_at' : 'hp_seen_at'} = now() where id = $1`, [req.user.id]);
  return out;
}

appRouter.post('/tasks/:id/release', wrap(async (req, res) => {
  res.json({ released: await releaseTask(req.user.id, Number(req.params.id)) });
}));

// Token push (FCM) HP ini untuk akun yang sedang login. Token yang sama pindah ke akun terbaru yang login di HP itu.
appRouter.post('/push/token', wrap(async (req, res) => {
  const token = String(req.body?.token ?? '').trim();
  if (token.length < 20 || token.length > 4096) throw new HttpError(400, 'Token push tidak valid');
  const lang = String(req.body?.lang ?? '').trim().slice(0, 8) || null;
  await pool.query(
    `insert into push_tokens (token, user_id, lang) values ($1, $2, $3)
     on conflict (token) do update set user_id = excluded.user_id, lang = coalesce(excluded.lang, push_tokens.lang), updated_at = now()`,
    [token, req.user.id, lang],
  );
  res.json({ ok: true });
}));
appRouter.delete('/push/token', wrap(async (req, res) => {
  await pool.query('delete from push_tokens where token = $1 and user_id = $2', [String(req.body?.token ?? ''), req.user.id]);
  res.json({ ok: true });
}));

appRouter.get('/tasks/watch', wrap(async (req, res) => {
  res.json({ items: await watchTasks(req.user.id, req.query.limit) });
}));

appRouter.get('/tasks/recheck', wrap(async (req, res) => {
  res.json({ items: await recheckTasks(req.user.id, req.query.limit) });
}));

appRouter.post('/tasks/:id/report', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, 'ID tidak valid');
  res.json(await reportTask(req.user.id, id, req.body?.status, req.body?.reason));
}));

appRouter.get('/history', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `select t.id, t.phone, t.status, t.sent_at, t.fail_reason, c.name as campaign_name, t.platform,
            r.amount as reward,
            -- Tanpa centang yang masih dicek ulang otomatis (24 jam, maks 6 kali): reward bisa masih masuk.
            (t.status = 'unconfirmed' and t.recheck_count < 6
              and coalesce(t.sent_at, t.claimed_at) > now() - interval '24 hours') as recheck
     from targets t join campaigns c on c.id = coalesce(t.decoy_campaign_id, t.campaign_id)
     left join reward_ledger r on r.target_id = t.id and r.kind = 'message'
     where t.claimed_by = $1 and t.status <> 'claimed'
     order by coalesce(t.sent_at, t.claimed_at) desc nulls last limit 50`,
    [req.user.id],
  );
  res.json({ items: rows });
}));

appRouter.get('/withdrawals', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `select id, amount, method, account, status, note, created_at, processed_at, fee,
       usdt_network, usdt_rate, usdt_amount, txid
     from withdrawals where user_id = $1 order by created_at desc limit 50`,
    [req.user.id],
  );
  res.json({ items: rows });
}));

appRouter.get('/payout/providers', wrap(async (_req, res) => {
  res.json({ items: await listProviders({ forWorker: true }) });
}));

appRouter.put('/payout/account', wrap(async (req, res) => {
  res.json({ account: await saveAccount(req.user.id, req.body ?? {}) });
}));
appRouter.delete('/payout/account/:id', wrap(async (req, res) => {
  res.json({ items: await deleteAccount(req.user.id, req.params.id) });
}));

// Telegram: hubungkan akun (syarat join channel pembayaran sebelum menarik saldo).
appRouter.get('/telegram', wrap(async (req, res) => {
  res.json(await linkStatus(req.user.id, await getSettings()));
}));
const tgConnected = async (userId) => (await pool.query(
  'select 1 from telegram_links where user_id = $1 and chat_id is not null', [userId],
)).rowCount > 0;

// Menghubungkan akun baru saat sudah terhubung = ganti akun: wajib verifikasi (sidik jari / OTP ke akun lama).
appRouter.post('/telegram/link', wrap(async (req, res) => {
  const s = await getSettings();
  const done = (await tgConnected(req.user.id)) ? await requireVerified(req.user.id, 'telegram', req.body?.verify_id) : null;
  let out;
  try { out = await startLink(req.user.id, s); } catch { throw new HttpError(400, 'Bot Telegram belum diatur admin'); }
  if (done) await done();
  res.json(out);
}));
appRouter.delete('/telegram', wrap(async (req, res) => {
  const done = (await tgConnected(req.user.id)) ? await requireVerified(req.user.id, 'telegram', req.body?.verify_id) : null;
  await pool.query('delete from telegram_links where user_id = $1', [req.user.id]);
  if (done) await done();
  res.json({ ok: true });
}));

appRouter.post('/withdrawals', wrap(async (req, res) => {
  const block = await withdrawJoinCheck(req.user.id, await getSettings());
  if (block) {
    throw new HttpError(409, block.need_link
      ? 'Hubungkan akun Telegram kamu dulu, lalu join channel pembayaran APRO BC.'
      : 'Join channel pembayaran APRO BC dulu sebelum menarik saldo.', block);
  }
  const done = await requireVerified(req.user.id, 'withdraw', req.body?.verify_id);
  const w = await requestWithdrawal(req.user.id, req.body ?? {});
  await done();
  res.status(201).json(w);
}));
