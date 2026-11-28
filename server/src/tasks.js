import { pool, tx } from './db.js';
import { HttpError } from './errors.js';
import { renderMessage } from './message.js';
import { getSettings } from './settings.js';
import { getAccount } from './payout.js';

export const RANK = { sent: 1, delivered: 2, read: 3 };
export const REPORT_STATUSES = ['sent', 'delivered', 'read', 'unconfirmed', 'failed', 'invalid'];

// image_sha/image_mime terisi bila kampanye bergambar; aplikasi mengunduhnya dari /api/media/<sha>.
const TASK_COLUMNS = `t.id, t.phone, t.message, c.id as campaign_id, c.name as campaign_name, c.reward,
  (select sha256 from campaign_images where campaign_id = c.id) as image_sha,
  (select mime from campaign_images where campaign_id = c.id) as image_mime`;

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
      `select id, active, extract(epoch from (now() - last_claim_at))::float as since
       from users where id = $1 for update`,
      [userId],
    );
    const u = urows[0];
    if (!u || !u.active) throw new HttpError(403, 'Akun nonaktif');

    // Tugas yang belum dilaporkan (misal aplikasi tertutup) dilanjutkan, bukan diganti baru.
    // Harga per pesan global (Pengaturan > Reward & Penarikan).
    const withReward = (task) => ({ ...task, reward: s.reward_per_message });
    const open = await c.query(
      `select ${TASK_COLUMNS} from targets t join campaigns c on c.id = t.campaign_id
       where t.claimed_by = $1 and t.status = 'claimed' and c.status = 'running'
         and t.claimed_at > now() - make_interval(secs => $2::int)
       order by t.claimed_at desc limit 1`,
      [userId, s.claim_timeout_sec],
    );
    if (open.rows[0]) return { task: withReward(open.rows[0]), resumed: true };

    if (u.since !== null && u.since < s.delay_min) {
      return { wait: Math.ceil(s.delay_min - u.since) };
    }

    // Klaim yang kedaluwarsa dikembalikan ke antrean.
    await c.query(
      `update targets set status = 'pending', claimed_by = null, claimed_at = null
       where status = 'claimed' and claimed_at < now() - make_interval(secs => $1::int)`,
      [s.claim_timeout_sec],
    );

    const { rows } = await c.query(
      `select t.id, t.vars, c.message as template
       from targets t join campaigns c on c.id = t.campaign_id
       where c.status = 'running' and t.status = 'pending'
       order by c.id, t.id
       limit 1
       for update of t skip locked`,
    );
    const pick = rows[0];
    if (!pick) return { none: true };

    const message = renderMessage(pick.template, pick.vars);
    await c.query(
      `update targets set status = 'claimed', claimed_by = $1, claimed_at = now(),
         attempts = attempts + 1, message = $2, fail_reason = null
       where id = $3`,
      [userId, message, pick.id],
    );
    await c.query('update users set last_claim_at = now() where id = $1', [userId]);

    const { rows: task } = await c.query(
      `select ${TASK_COLUMNS} from targets t join campaigns c on c.id = t.campaign_id where t.id = $1`,
      [pick.id],
    );
    return { task: withReward(task[0]) };
  });
}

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
  return tx(async (c) => {
    const { rows } = await c.query(
      `select t.id, t.status, t.claimed_by, t.attempts, t.campaign_id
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
    const reward = s.reward_per_message;
    if ((RANK[next] ?? 0) >= RANK[s.reward_on] && reward > 0) {
      const ins = await c.query(
        `insert into reward_ledger (user_id, target_id, amount) values ($1, $2, $3)
         on conflict (target_id) do nothing returning amount`,
        [userId, t.id, reward],
      );
      rewarded = ins.rows[0]?.amount ?? 0;
    }

    await c.query(
      `update campaigns set status = 'completed', updated_at = now()
       where id = $1 and status = 'running'
         and not exists (select 1 from targets where campaign_id = $1 and status in ('pending', 'claimed'))`,
      [t.campaign_id],
    );

    return { status: next, rewarded };
  });
}

export async function getBalance(userId, db = pool) {
  const { rows } = await db.query(
    `select
       coalesce((select sum(amount) from reward_ledger where user_id = $1), 0)::numeric as earned,
       coalesce((select sum(amount) from withdrawals where user_id = $1 and status in ('pending', 'approved')), 0)::numeric as withdrawn`,
    [userId],
  );
  const { earned, withdrawn } = rows[0];
  return { earned, withdrawn, balance: earned - withdrawn };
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

/** Ajukan penarikan ke rekening tersimpan. Jumlah: minimal pengaturan admin, maksimal saldo. */
export async function requestWithdrawal(userId, { amount }) {
  const s = await getSettings();
  const amt = Math.round(Number(amount));
  if (!Number.isFinite(amt) || amt <= 0) throw new HttpError(400, 'Jumlah tidak valid');
  if (amt < s.min_withdraw) throw new HttpError(400, `Minimal penarikan Rp${s.min_withdraw.toLocaleString('id-ID')}`);
  return tx(async (c) => {
    await c.query('select id from users where id = $1 for update', [userId]);
    const acc = await getAccount(userId, c);
    if (!acc) throw new HttpError(400, 'Isi rekening penarikan dulu');
    if (!acc.active) throw new HttpError(400, `${acc.provider} sudah tidak tersedia. Ganti rekening penarikan dulu.`);
    const { balance } = await getBalance(userId, c);
    if (amt > balance) throw new HttpError(400, `Maksimal penarikan sesuai saldo: Rp${Math.floor(balance).toLocaleString('id-ID')}`);
    const { rows } = await c.query(
      `insert into withdrawals (user_id, amount, method, account) values ($1, $2, $3, $4)
       returning id, amount, method, account, status, created_at`,
      [userId, amt, acc.provider, `${acc.account_number} a.n. ${acc.account_name}`],
    );
    return rows[0];
  });
}
