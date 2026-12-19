import { pool, tx } from './db.js';
import { HttpError } from './errors.js';
import { renderMessage } from './message.js';
import { AUTO_STEP, effectiveSpeed, FAST_SPEEDS, getSettings, speedOf } from './settings.js';
import { getAccount, providerEnabled } from './payout.js';
import { currentRate, minUsdt, networkFee, quote } from './usdt.js';
import { maybeSeedTask } from './seeds.js';

export const RANK = { sent: 1, delivered: 2, read: 3 };
export const REPORT_STATUSES = ['sent', 'delivered', 'read', 'unconfirmed', 'failed', 'invalid'];

// image_sha/image_mime terisi bila kampanye bergambar; aplikasi mengunduhnya dari /api/media/<sha>.
// Gambar hanya dikirim bila tugas diklaim dengan pilihan "pakai gambar" (t.with_image).
// Kampanye bisa punya beberapa gambar: t.image_sha = gambar acak yang dipilih saat klaim.
const TASK_COLUMNS = `t.id, t.phone, t.message, t.attempts, c.id as campaign_id, c.name as campaign_name, t.with_image,
  case when t.with_image then img.sha256 end as image_sha,
  case when t.with_image then img.mime end as image_mime`;
const TASK_FROM = `targets t join campaigns c on c.id = t.campaign_id
  left join lateral (select sha256, mime from campaign_images ci where ci.campaign_id = c.id
    order by (ci.sha256 = t.image_sha) desc, ci.id limit 1) img on true`;

/** Rotasi template: pesan utama + variasi teks kampanye, dipilih acak per nomor. */
export function pickTemplate(row) {
  const list = [row.template, ...(row.variants || [])].filter((x) => x && String(x).trim());
  return list[Math.floor(Math.random() * list.length)] || '';
}

/** Tarif reward per pesan: dengan gambar atau tanpa gambar (Pengaturan > Reward & Penarikan). */
export const rewardFor = (s, withImage) => (withImage ? s.reward_per_message : s.reward_per_message_text);
/** Pakai gambar atau tidak: pilihan blaster, dipaksa bila admin hanya mengaktifkan salah satu. */
export const effectiveImage = (s, pref) => (!s.reward_text_enabled ? true : !s.reward_image_enabled ? false : pref !== false);

/**
 * Ambil satu nomor target untuk blaster.
 * Hasil: { task } | { wait: detik } | { none: true }
 * Server menegakkan jarak minimal antar pesan (delay_min) per akun, jadi aplikasi
 * yang dimodifikasi pun tidak bisa mengirim lebih cepat dari pengaturan.
 */
export async function claimTask(userId) {
  const s = await getSettings();
  return tx(async (c) => {
    const { rows: urows } = await c.query(
      `select id, active, send_image, send_speed, auto_level, wa_issue,
         wa_issue_at > now() - make_interval(mins => ${WA_ISSUE_HOLD_MIN}) as wa_hold,
         extract(epoch from (now() - last_claim_at))::float as since
       from users where id = $1 for update`,
      [userId],
    );
    const u = urows[0];
    if (!u || !u.active) throw new HttpError(403, 'Akun nonaktif');
    if (u.wa_hold) {
      throw new HttpError(403, 'WhatsApp di HP kamu belum terdaftar / belum login di aplikasi yang dipilih. '
        + 'Kalau kamu memakai WhatsApp Business, pilih "WA Business" di menu WhatsApp, lalu START lagi.');
    }

    // Harga per pesan global (Pengaturan > Reward & Penarikan).
    const withReward = ({ with_image: img, ...task }) => ({ ...task, reward: rewardFor(s, img) });
    // Tugas yang belum dilaporkan (aplikasi dihentikan / ditutup setelah tombol Kirim mungkin sudah ditekan)
    // TIDAK dikirim ulang (penerima bisa dapat pesan dobel). Ditandai tanpa centang: cek ulang centang
    // nanti menaikkannya ke centang 1/2 bila pesannya memang terkirim; bila tidak, masuk ronde berikutnya.
    await settleOpenClaims(c, userId);

    const minGap = speedOf(effectiveSpeed(u)).min;
    if (u.since !== null && u.since < minGap) {
      return { wait: Math.ceil(minGap - u.since) };
    }

    // Klaim yang kedaluwarsa dikembalikan ke antrean.
    await c.query(
      `update targets set status = 'pending', claimed_by = null, claimed_at = null
       where status = 'claimed' and claimed_at < now() - make_interval(secs => $1::int)`,
      [s.claim_timeout_sec],
    );

    const { rows } = await c.query(
      `select t.id, t.vars, c.message as template, c.message_variants as variants, c.id as campaign_id, c.name as campaign_name
       from targets t join campaigns c on c.id = t.campaign_id
       where c.status = 'running' and t.status = 'pending' and not ($1::bigint = any(t.excluded_users))
       order by c.id, t.round, t.id
       limit 1
       for update of t skip locked`,
      [userId],
    );
    const pick = rows[0];
    if (!pick) return { none: true };
    pick.template_pick = pickTemplate(pick);

    // Sesekali: tugas ke nomor pantau (tampil sama persis dengan tugas kampanye ini).
    const sendImage = effectiveImage(s, u.send_image);
    const seedTask = await maybeSeedTask(c, userId, s, pick, sendImage);
    if (seedTask) return { task: withReward(seedTask) };

    const message = renderMessage(pick.template_pick, pick.vars);
    // Percobaan ulang (setelah gagal) memakai teks & gambar yang sama, agar aplikasi bisa mengenali pesan
    // yang ternyata sudah terkirim di chat itu dan tidak mengirimnya dua kali.
    await c.query(
      `update targets set status = 'claimed', claimed_by = $1, claimed_at = now(),
         attempts = attempts + 1, message = case when attempts > 0 and message is not null then message else $2 end,
         fail_reason = null,
         with_image = $4 and exists (select 1 from campaign_images where campaign_id = targets.campaign_id),
         image_sha = case when $4 then coalesce(case when attempts > 0 then image_sha end,
           (select sha256 from campaign_images where campaign_id = targets.campaign_id order by random() limit 1)) end,
         sender_phone = (select case when wa_active = 'business' then wa_business_phone else wa_phone end from users where id = $1)
       where id = $3`,
      [userId, message, pick.id, sendImage],
    );
    await c.query('update users set last_claim_at = now() where id = $1', [userId]);

    const { rows: task } = await c.query(
      `select ${TASK_COLUMNS} from ${TASK_FROM} where t.id = $1`,
      [pick.id],
    );
    return { task: withReward(task[0]) };
  });
}

export const BATCH_SIZES = [10, 20, 30, 40, 50];
const BATCH_MIN_GAP_SEC = 20; // jeda minimal antar pengambilan batch (aplikasi istirahat 45-90 dtk)

/**
 * Mode Batch: ambil hingga N nomor sekaligus (hanya teks, tarif tanpa gambar).
 * Klaim diberi tenggat sesuai ukuran batch (claimed_at di masa depan) agar tidak dilepas pembersih
 * selama aplikasi membuat draft & mengirim. Tugas batch yang belum dilaporkan dilanjutkan dulu.
 * Hasil: { tasks: [...] } | { wait: detik } | { none: true }
 */
export async function claimBatch(userId, requested) {
  const s = await getSettings();
  // Batch hanya untuk pesan teks: tidak tersedia bila admin mematikan "Tanpa gambar".
  if (!s.reward_text_enabled) throw new HttpError(403, 'Mode Batch sedang tidak tersedia. Pilih mode Normal lalu START lagi.');
  const n = BATCH_SIZES.includes(Number(requested)) ? Number(requested) : 10;
  const lease = n * 12; // detik: draft + kirim + cek ulang per nomor
  return tx(async (c) => {
    const { rows: urows } = await c.query(
      `select id, active, wa_issue_at > now() - make_interval(mins => ${WA_ISSUE_HOLD_MIN}) as wa_hold,
         extract(epoch from (now() - last_claim_at))::float as since
       from users where id = $1 for update`,
      [userId],
    );
    const u = urows[0];
    if (!u || !u.active) throw new HttpError(403, 'Akun nonaktif');
    if (u.wa_hold) {
      throw new HttpError(403, 'WhatsApp di HP kamu belum terdaftar / belum login di aplikasi yang dipilih. '
        + 'Kalau kamu memakai WhatsApp Business, pilih "WA Business" di menu WhatsApp, lalu START lagi.');
    }
    // Batch yang belum dilaporkan tidak dikirim ulang (lihat settleOpenClaims).
    await settleOpenClaims(c, userId);
    if (u.since !== null && u.since < BATCH_MIN_GAP_SEC) {
      return { wait: Math.ceil(BATCH_MIN_GAP_SEC - u.since) };
    }
    await c.query(
      `update targets set status = 'pending', claimed_by = null, claimed_at = null
       where status = 'claimed' and claimed_at < now() - make_interval(secs => $1::int)`,
      [s.claim_timeout_sec],
    );
    const ids = [];
    let seedId = null;
    const need = n;
    if (need > 0) {
      const { rows: picks } = await c.query(
        `select t.id, t.vars, c.message as template, c.message_variants as variants, c.id as campaign_id, c.name as campaign_name
         from targets t join campaigns c on c.id = t.campaign_id
         where c.status = 'running' and t.status = 'pending' and not ($1::bigint = any(t.excluded_users))
         order by c.id, t.round, t.id
         limit $2
         for update of t skip locked`,
        [userId, need],
      );
      // Batch juga bisa berisi satu tugas ke nomor pantau (diselipkan di posisi acak).
      if (picks.length) {
        const p0 = { ...picks[0], template_pick: pickTemplate(picks[0]) };
        const seed = await maybeSeedTask(c, userId, s, p0, false, { batch: picks.length });
        if (seed) {
          seedId = seed.id;
          await c.query('update targets set in_batch = true where id = $1', [seedId]);
        }
      }
      for (const pick of picks) {
        await c.query(
          `update targets set status = 'claimed', claimed_by = $1, attempts = attempts + 1,
             message = case when attempts > 0 and message is not null then message else $2 end,
             fail_reason = null, with_image = false,
             sender_phone = (select case when wa_active = 'business' then wa_business_phone else wa_phone end from users where id = $1)
           where id = $3`,
          [userId, renderMessage(pickTemplate(pick), pick.vars), pick.id],
        );
        ids.push(pick.id);
      }
    }
    if (!ids.length) return { none: true };
    if (seedId) ids.splice(Math.floor(Math.random() * (ids.length + 1)), 0, seedId);
    await c.query(`update targets set claimed_at = now() + make_interval(secs => $2::int) where id = any($1)`, [ids, lease]);
    await c.query('update users set last_claim_at = now() where id = $1', [userId]);
    const { rows } = await c.query(
      `select t.id, t.phone, t.message, t.attempts, c.id as campaign_id, c.name as campaign_name
       from targets t join campaigns c on c.id = coalesce(t.decoy_campaign_id, t.campaign_id) where t.id = any($1)`,
      [ids],
    );
    const pos = new Map(ids.map((id, i) => [String(id), i]));
    rows.sort((a, b) => pos.get(String(a.id)) - pos.get(String(b.id)));
    return { tasks: rows.map((r) => ({ ...r, image_sha: null, image_mime: null, reward: rewardFor(s, false) })) };
  });
}

/**
 * Kondisi SQL: pesan tanpa reward yang masih bisa masuk ronde berikutnya.
 * Tidak dapat reward = tanpa centang, gagal, atau belum mencapai "Reward diberikan saat".
 * Nomor tidak terdaftar di WhatsApp tidak diulang (hasilnya pasti sama).
 */
export function roundCandidate(a, s) {
  const notEnough = { sent: "''", delivered: "'sent'", read: "'sent', 'delivered'" }[s.reward_on] || "''";
  return `${a}.round < ${Number(s.max_rounds)}
    and (${a}.status in ('unconfirmed', 'failed') or ${a}.status in (${notEnough}))
    and not exists (select 1 from reward_ledger rl where rl.target_id = ${a}.id and rl.kind = 'message')`;
}

/**
 * Nomor yang masih diklaim blaster ini tapi belum dilaporkan, saat ia meminta tugas baru: aplikasi berhenti /
 * ditutup / gagal melapor setelah tombol Kirim mungkin sudah ditekan. Jangan dikirim ulang (penerima dapat
 * pesan dobel): tandai tanpa centang. Cek ulang centang menaikkannya bila memang terkirim; bila tidak,
 * nomor itu diulang di ronde berikutnya oleh blaster lain. Nomor yang belum dikirim dilepas aplikasi lewat
 * /release saat STOP, jadi tidak ikut ke sini.
 */
async function settleOpenClaims(c, userId) {
  await c.query(
    `update targets set status = 'unconfirmed',
       fail_reason = 'Aplikasi berhenti sebelum centang terbaca'
     where claimed_by = $1 and status = 'claimed'`,
    [userId],
  );
}

/** Kembalikan klaim kedaluwarsa (aplikasi tertutup / mati tanpa melapor) ke antrean. */
export async function releaseExpiredClaims(s = null) {
  s = s || await getSettings();
  const { rowCount } = await pool.query(
    `update targets set status = 'pending', claimed_by = null, claimed_at = null
     where status = 'claimed' and claimed_at < now() - make_interval(secs => $1::int)`,
    [s.claim_timeout_sec],
  );
  return rowCount;
}

/**
 * Worker menekan STOP sebelum pesan terkirim: nomor langsung kembali ke antrean
 * (percobaan tidak dihitung). Hanya untuk tugas yang masih diklaim worker ini.
 */
export async function releaseTask(userId, targetId) {
  // Tugas ke nomor pantau tidak kembali ke antrean: dicatat dilepas oleh blaster ini (lihat deteksi seed_skip).
  const { rowCount } = await pool.query(
    `update targets set
       status = case when seed_id is null then 'pending' else 'failed' end,
       claimed_by = case when seed_id is null then null else claimed_by end,
       claimed_at = case when seed_id is null then null else claimed_at end,
       fail_reason = case when seed_id is null then fail_reason else 'Dilepas (STOP)' end,
       seed_verdict = case when seed_id is null then seed_verdict else 'skipped' end,
       seed_checked_at = case when seed_id is null then seed_checked_at else now() end,
       attempts = greatest(attempts - 1, 0)
     where id = $1 and claimed_by = $2 and status = 'claimed'`,
    [targetId, userId],
  );
  return rowCount > 0;
}

/** Kolom statistik ronde per kampanye (alias tabel targets = a). */
export function roundStatsSql(a, s) {
  const notEnough = { sent: "''", delivered: "'sent'", read: "'sent', 'delivered'" }[s.reward_on] || "''";
  const noReward = `not exists (select 1 from reward_ledger rl where rl.target_id = ${a}.id and rl.kind = 'message')`;
  const open = (n) => `${a}.round = ${n} and (${a}.status in ('pending', 'claimed') or (${roundCandidate(a, s)}))`;
  return `count(${a}.id) filter (where ${open(1)}) as round1,
    count(${a}.id) filter (where ${open(2)}) as round2,
    count(${a}.id) filter (where ${open(3)}) as round3,
    coalesce(max(${a}.round), 1) as max_round,
    count(${a}.id) filter (where ${noReward} and (${a}.status = 'invalid'
      or (${a}.round >= ${Number(s.max_rounds)} and (${a}.status in ('unconfirmed', 'failed') or ${a}.status in (${notEnough}))))) as failed_final`;
}

/**
 * Kirim ulang pesan tanpa reward ke ronde berikutnya. Ronde berikutnya baru dimulai setelah ronde
 * sebelumnya habis (antrean 0) dan masa tunggu pesan terakhirnya lewat (agar cek ulang centang 2
 * sempat berjalan). Ronde berikutnya diambil worker lain (worker sebelumnya dikecualikan).
 * Dijalankan berkala oleh server; mengembalikan jumlah pesan yang diantre ulang.
 */
export async function requeueRounds(s = null) {
  s = s || await getSettings();
  if (s.max_rounds <= 1) return 0;
  return tx(async (c) => {
    const { rows } = await c.query(
      // Satu ronde dipindah sekaligus, hanya bila ronde itu (dan ronde sebelumnya) sudah habis:
      // tidak ada nomor antre / sedang dikirim, dan pesan terakhirnya sudah lewat masa tunggu.
      `select t.id from targets t join campaigns c on c.id = t.campaign_id
       where c.status in ('running', 'completed') and ${roundCandidate('t', s)}
         and not exists (select 1 from targets x where x.campaign_id = t.campaign_id and x.round <= t.round
                           and x.status in ('pending', 'claimed'))
         and not exists (select 1 from targets y where y.campaign_id = t.campaign_id and y.round = t.round
                           and ${roundCandidate('y', s)}
                           and coalesce(y.sent_at, y.claimed_at) >= now() - make_interval(mins => $1::int))
       limit 20000 for update of t skip locked`,
      [s.round_grace_minutes],
    );
    if (!rows.length) return 0;
    const ids = rows.map((r) => r.id);
    await c.query(
      `insert into target_rounds (target_id, round, user_id, sender_phone, status, sent_at, fail_reason, platform, ctx)
       select id, round, claimed_by, sender_phone, status, sent_at, fail_reason, platform, ctx from targets where id = any($1)`,
      [ids],
    );
    const { rows: camp } = await c.query(
      `update targets set status = 'pending', round = round + 1,
         excluded_users = case when claimed_by is null then excluded_users else array_append(excluded_users, claimed_by) end,
         claimed_by = null, claimed_at = null, attempts = 0, sent_at = null, delivered_at = null, read_at = null,
         fail_reason = null, rechecked_at = null, recheck_count = 0, sender_phone = null, with_image = null, platform = null, ctx = null
       where id = any($1) returning campaign_id`,
      [ids],
    );
    // Kampanye yang sempat selesai dibuka lagi untuk ronde berikutnya.
    await c.query(
      `update campaigns set status = 'running', updated_at = now() where status = 'completed' and id = any($1)`,
      [[...new Set(camp.map((r) => r.campaign_id))]],
    );
    return ids.length;
  });
}

/**
 * Pesan milik blaster yang masih centang 1 / tanpa centang untuk dicek ulang di sela jeda kirim
 * (penerima yang tadinya offline sering baru menerima beberapa menit kemudian; centang yang tadinya
 * masih ikon jam karena sinyal lambat biasanya sudah muncul). Tanpa centang didahulukan.
 * Dicek maks 6 kali per pesan, paling cepat 3 menit setelah kirim / cek terakhir, sampai 24 jam.
 */
export async function recheckTasks(userId, limit = 2) {
  const { rows } = await pool.query(
    `update targets set rechecked_at = now(), recheck_count = recheck_count + 1
     where id in (
       select id from targets
       where claimed_by = $1 and status in ('sent', 'unconfirmed') and recheck_count < 6
         and coalesce(sent_at, claimed_at) between now() - interval '24 hours' and now() - interval '3 minutes'
         and (rechecked_at is null or rechecked_at < now() - interval '3 minutes')
       order by (status = 'unconfirmed') desc, coalesce(rechecked_at, sent_at, claimed_at) limit $2
     )
     returning id, phone, status`,
    [userId, Math.min(5, Math.max(1, Number(limit) || 2))],
  );
  return rows;
}

/**
 * Pesan yang centangnya masih bisa naik (centang 1 / tanpa centang, 24 jam terakhir), terbaru dulu.
 * Dibaca APK dari daftar chat WhatsApp sekaligus (tanpa membuka chat), jadi tidak menandai rechecked_at.
 */
export async function watchTasks(userId, limit = 40) {
  const { rows } = await pool.query(
    `select id, phone, status from targets
     where claimed_by = $1 and status in ('sent', 'unconfirmed')
       and coalesce(sent_at, claimed_at) between now() - interval '24 hours' and now() - interval '20 seconds'
     order by coalesce(sent_at, claimed_at) desc limit $2`,
    [userId, Math.min(100, Math.max(1, Number(limit) || 40))],
  );
  return rows;
}

/** Pesan WhatsApp tentang akun WhatsApp worker sendiri (bukan nomor tujuan). */
export const SELF_WA_ISSUE = /nomor telepon anda|your phone number|aplikasi whatsapp business|with whatsapp business|whatsapp business app/i;
export const WA_ISSUE_HOLD_MIN = 5;

/**
 * Catat hasil kirim dari aplikasi.
 *   sent/delivered/read : centang 1 / 2 / biru (hanya naik, tidak pernah turun)
 *   unconfirmed         : tombol kirim ditekan tapi centang tidak muncul -> tidak dikirim ulang, tanpa reward
 *   failed              : gagal membuka/menekan kirim -> kembali ke antrean sampai batas percobaan
 *   invalid             : nomor tidak terdaftar di WhatsApp
 * Reward diberikan sekali saat status mencapai pengaturan reward_on.
 */
export async function reportTask(userId, targetId, status, reason) {
  if (!REPORT_STATUSES.includes(status)) throw new HttpError(400, 'Status tidak dikenal');
  const s = await getSettings();
  // Aplikasi lama salah membaca "Nomor telepon Anda tidak terdaftar di WhatsApp Messenger" sebagai nomor
  // tujuan tidak terdaftar. Itu masalah WhatsApp worker: kembalikan nomor ke antrean & tahan klaim sebentar.
  if ((status === 'invalid' || status === 'failed') && reason && SELF_WA_ISSUE.test(String(reason))) {
    await releaseTask(userId, targetId);
    await pool.query('update users set wa_issue = $2, wa_issue_at = now() where id = $1', [userId, String(reason).slice(0, 200)]);
    return { status: 'pending', rewarded: 0, stop: true };
  }
  return tx(async (c) => {
    const { rows } = await c.query(
      `select t.id, t.status, t.claimed_by, t.attempts, t.campaign_id, t.with_image, t.seed_id
       from targets t where t.id = $1 for update`,
      [targetId],
    );
    const t = rows[0];
    if (!t || t.claimed_by !== Number(userId)) throw new HttpError(404, 'Tugas tidak ditemukan');

    let next = t.status;
    const note = reason ? String(reason).slice(0, 200) : null;

    if (status in RANK) {
      const allowed = ['claimed', 'unconfirmed', 'sent', 'delivered'];
      const curRank = RANK[t.status] ?? 0;
      if (allowed.includes(t.status) && RANK[status] > curRank) {
        next = status;
        await c.query(
          `update targets set status = $2,
             sent_at = coalesce(sent_at, now()),
             delivered_at = case when $2 in ('delivered', 'read') then coalesce(delivered_at, now()) else delivered_at end,
             read_at = case when $2 = 'read' then coalesce(read_at, now()) else read_at end,
             fail_reason = null
           where id = $1`,
          [t.id, status],
        );
      }
    } else if (t.status === 'claimed') {
      if (status === 'failed') {
        next = t.attempts >= s.max_attempts ? 'failed' : 'pending';
        await c.query(
          `update targets set status = $2, fail_reason = $3,
             claimed_by = case when $2 = 'pending' then null else claimed_by end,
             claimed_at = case when $2 = 'pending' then null else claimed_at end
           where id = $1`,
          [t.id, next, note],
        );
      } else {
        next = status; // invalid | unconfirmed
        await c.query(`update targets set status = $2, fail_reason = $3 where id = $1`, [t.id, next, note]);
      }
    }

    let rewarded = 0;
    // Tugas ke nomor pantau hanya pembuktian (bukan pesan kampanye): tanpa reward & tanpa komisi referral.
    const reward = t.seed_id ? 0 : rewardFor(s, t.with_image);
    if ((RANK[next] ?? 0) >= RANK[s.reward_on] && reward > 0) {
      const ins = await c.query(
        `insert into reward_ledger (user_id, target_id, amount, kind) values ($1, $2, $3, 'message')
         on conflict (target_id, kind, user_id) do nothing returning amount`,
        [userId, t.id, reward],
      );
      rewarded = ins.rows[0]?.amount ?? 0;
      // Komisi referral sekali per pesan, naik ke upline sampai referral_levels (maks 3).
      if (ins.rows[0]) await creditReferral(c, s, userId, t.id);
    }

    await c.query(
      `update campaigns set status = 'completed', updated_at = now()
       where id = $1 and status = 'running'
         and not exists (select 1 from targets where campaign_id = $1 and status in ('pending', 'claimed'))
         and not exists (select 1 from targets t where t.campaign_id = $1 and ${roundCandidate('t', s)})`,
      [t.campaign_id],
    );

    if (['sent', 'unconfirmed'].includes(next)) await autoSlow(c, userId);
    return { status: next, rewarded };
  });
}

/**
 * Penyesuaian otomatis (mode Normal, kecepatan NEKAD/Barbar): bila 10 pesan terakhir sejak tahap ini
 * semuanya hanya centang 1 (belum ada centang 2), naik satu tahap:
 * 1 = kecepatan Aman Banget, 2 = istirahat acak ikut aktif. Setelah itu dibiarkan.
 * Aplikasi membaca pengaturan baru setiap 10 pesan, jadi blast tetap berjalan tanpa jeda.
 */
async function autoSlow(c, userId) {
  const { rows } = await c.query(
    'select send_speed, send_mode, auto_level, auto_level_at from users where id = $1 for update', [userId],
  );
  const u = rows[0];
  if (!u || u.send_mode === 'batch' || !FAST_SPEEDS.includes(u.send_speed) || u.auto_level >= 2) return;
  const { rows: w } = await c.query(
    `select count(*)::int as n, count(*) filter (where status in ('delivered', 'read'))::int as d
     from (select status from targets
           where claimed_by = $1 and status in ('sent', 'delivered', 'read', 'unconfirmed')
             and coalesce(sent_at, claimed_at) >= coalesce($2, '-infinity'::timestamptz)
           order by coalesce(sent_at, claimed_at) desc limit ${AUTO_STEP}) x`,
    [userId, u.auto_level_at],
  );
  if (w[0].n >= AUTO_STEP && w[0].d === 0) {
    await c.query('update users set auto_level = auto_level + 1, auto_level_at = now() where id = $1', [userId]);
  }
}

/** Mulai sesi blast baru: penyesuaian otomatis kembali ke kecepatan pilihan blaster. */
export async function resetAutoSlow(userId, db = pool) {
  await db.query('update users set auto_level = 0, auto_level_at = now() where id = $1', [userId]);
}

/**
 * Saldo blaster. `held` = reward reward_hold_hours jam terakhir (belum bisa ditarik), `available` = boleh ditarik.
 * wd_hold = penarikan akun ditahan admin / sistem anti kecurangan.
 */
export async function getBalance(userId, db = pool, s = null) {
  s = s || await getSettings(db);
  const { rows } = await db.query(
    `select
       coalesce((select sum(amount) from reward_ledger where user_id = $1), 0)::numeric as earned,
       coalesce((select sum(amount) from reward_ledger where user_id = $1
                   and created_at > now() - make_interval(hours => $2::int)), 0)::numeric as held,
       coalesce((select sum(amount) from withdrawals where user_id = $1 and status in ('pending', 'approved')), 0)::numeric as withdrawn,
       (select wd_hold from users where id = $1) as wd_hold,
       (select wd_hold_reason from users where id = $1) as wd_hold_reason`,
    [userId, s.reward_hold_hours],
  );
  const { earned, held, withdrawn } = rows[0];
  const balance = earned - withdrawn;
  return {
    earned, withdrawn, balance,
    held: Math.min(Number(held), Math.max(0, balance)),
    available: Math.max(0, balance - Number(held)),
    wd_hold: !!rows[0].wd_hold,
    wd_hold_reason: rows[0].wd_hold_reason,
  };
}

export async function getTodayStats(userId) {
  const { rows } = await pool.query(
    `with day as (select (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') as start)
     select
       (select count(*) from targets, day where claimed_by = $1 and sent_at >= day.start) as sent,
       (select count(*) from targets, day where claimed_by = $1 and delivered_at >= day.start) as delivered,
       (select coalesce(sum(amount), 0)::numeric from reward_ledger, day where user_id = $1 and created_at >= day.start) as reward`,
    [userId],
  );
  return rows[0];
}

/** Komisi Rp tetap per pesan untuk upline level 1..3 (pengaturan referral_rate_l1..3). */
async function creditReferral(c, s, userId, targetId) {
  const rates = [s.referral_rate_l1, s.referral_rate_l2, s.referral_rate_l3].slice(0, s.referral_levels);
  let current = userId;
  for (let level = 1; level <= rates.length; level++) {
    const { rows } = await c.query(
      `select u.referred_by as upline, up.active from users u left join users up on up.id = u.referred_by where u.id = $1`, [current],
    );
    const upline = rows[0]?.upline;
    if (!upline) break;
    if (rates[level - 1] > 0 && rows[0].active) {
      await c.query(
        `insert into reward_ledger (user_id, target_id, amount, kind, source_user_id, level)
         values ($1, $2, $3, 'referral', $4, $5) on conflict (target_id, kind, user_id) do nothing`,
        [upline, targetId, rates[level - 1], userId, level],
      );
    }
    current = upline;
  }
}

/** Rincian penarikan sebelum diajukan: biaya, jumlah transfer, dan (untuk USDT) kurs & jumlah USDT. */
export async function withdrawQuote(userId, amount, db = pool, accountId = null) {
  const s = await getSettings(db);
  const acc = await getAccount(userId, db, accountId);
  const amt = Math.round(Number(amount) || 0);
  const out = { amount: amt, fee: s.withdraw_fee, transfer: Math.max(0, amt - s.withdraw_fee), account: acc };
  if (acc?.kind === 'usdt') {
    const r = await currentRate(s);
    if (!r) return { ...out, usdt_error: 'Kurs USDT belum tersedia. Coba lagi nanti.' };
    Object.assign(out, quote(amt, s.withdraw_fee, r.rate, networkFee(s, acc.network)), {
      network: acc.network, min_usdt: minUsdt(s, acc.network), rate_source: r.source,
    });
  }
  return out;
}

/** Ajukan penarikan ke rekening tersimpan. Jumlah: minimal pengaturan admin, maksimal saldo. */
export async function requestWithdrawal(userId, { amount, account_id: accountId }) {
  const s = await getSettings();
  const amt = Math.round(Number(amount));
  if (!Number.isFinite(amt) || amt <= 0) throw new HttpError(400, 'Jumlah tidak valid');
  if (amt < s.min_withdraw) throw new HttpError(400, `Minimal penarikan Rp${s.min_withdraw.toLocaleString('id-ID')}`);
  if (amt <= s.withdraw_fee) throw new HttpError(400, `Jumlah harus lebih besar dari biaya penarikan Rp${s.withdraw_fee.toLocaleString('id-ID')}`);
  return tx(async (c) => {
    await c.query('select id from users where id = $1 for update', [userId]);
    const acc = await getAccount(userId, c, accountId || null);
    if (!acc) throw new HttpError(400, accountId ? 'Rekening tidak ditemukan' : 'Isi rekening penarikan dulu');
    if (!acc.active || !providerEnabled(acc, s)) throw new HttpError(400, `${acc.provider} sedang tidak tersedia. Ganti rekening penarikan dulu.`);
    if (s.max_withdrawals_per_day > 0) {
      const { rows } = await c.query(
        `select count(*) as n from withdrawals where user_id = $1 and status <> 'rejected'
           and created_at >= (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta')`, [userId],
      );
      if (rows[0].n >= s.max_withdrawals_per_day) throw new HttpError(400, `Batas penarikan ${s.max_withdrawals_per_day}x per hari sudah tercapai`);
    }
    const bal = await getBalance(userId, c, s);
    if (bal.wd_hold) throw new HttpError(403, 'Penarikan akun ini sedang ditahan untuk pemeriksaan. Hubungi admin.');
    if (amt > bal.available) {
      throw new HttpError(400, bal.held > 0
        ? `Maksimal penarikan saat ini Rp${Math.floor(bal.available).toLocaleString('id-ID')}. Reward ${s.reward_hold_hours} jam terakhir (Rp${Math.floor(bal.held).toLocaleString('id-ID')}) masih ditahan sementara.`
        : `Maksimal penarikan sesuai saldo: Rp${Math.floor(bal.balance).toLocaleString('id-ID')}`);
    }
    let usdt = {};
    if (acc.kind === 'usdt') {
      const r = await currentRate(s);
      if (!r) throw new HttpError(400, 'Kurs USDT belum tersedia. Coba lagi nanti.');
      const q = quote(amt, s.withdraw_fee, r.rate, networkFee(s, acc.network));
      if (q.usdt < minUsdt(s, acc.network)) {
        throw new HttpError(400, `Minimal diterima ${minUsdt(s, acc.network)} USDT (jumlah ini menjadi ${q.usdt.toFixed(2)} USDT)`);
      }
      usdt = { network: acc.network, rate: q.rate, netFee: q.network_fee, amount: q.usdt };
    }
    const { rows } = await c.query(
      `insert into withdrawals (user_id, amount, method, account, fee, usdt_network, usdt_rate, usdt_network_fee, usdt_amount)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       returning id, amount, method, account, status, created_at, fee, usdt_network, usdt_rate, usdt_amount`,
      [userId, amt, acc.provider, acc.kind === 'usdt' ? acc.account_number : `${acc.account_number} a.n. ${acc.account_name}`,
        s.withdraw_fee, usdt.network ?? null, usdt.rate ?? null, usdt.netFee ?? null, usdt.amount ?? null],
    );
    return rows[0];
  });
}
