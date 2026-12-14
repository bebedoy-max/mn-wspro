// Data untuk dasbor monitoring, manajemen pengguna, dan penarikan (halaman admin bergaya WS Pro).
import { waOfficial } from '../device.js';
import { Router } from 'express';
import { pool } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import { getSettings } from '../settings.js';
import { perm } from '../permissions.js';
import { listAccounts } from '../payout.js';
import { getBalance, roundStatsSql } from '../tasks.js';

export const monitorRouter = Router();

const DAY_START = `(date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta')`;
const PAGE_SIZE = 20;

function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---------- Dasbor ----------
monitorRouter.get('/dashboard', wrap(async (_req, res) => {
  const s = await getSettings();
  const [queue, blasters, series, issues30, issueKinds, campaigns, finance, live, recent] = await Promise.all([
    pool.query(`
      select count(*) filter (where t.status = 'pending') as queue,
             count(*) filter (where t.status = 'claimed') as working,
             count(*) as total,
             count(*) filter (where t.status in ('sent', 'delivered', 'read')) as sent
      from targets t join campaigns c on c.id = t.campaign_id where c.status = 'running'`),
    pool.query(`
      select count(*) filter (where role = 'blaster') as total,
        count(*) filter (where role = 'blaster' and active and last_claim_at > now() - interval '2 minutes') as sending,
        count(*) filter (where role = 'blaster' and active and last_seen_at > now() - interval '2 minutes'
          and (last_claim_at is null or last_claim_at <= now() - interval '2 minutes')) as standby,
        count(*) filter (where role = 'blaster' and active and last_seen_at > now() - interval '24 hours') as active24,
        count(*) filter (where role = 'blaster' and not active) as blacklisted
      from users`),
    pool.query(`
      select to_char(date_trunc('minute', sent_at) at time zone 'Asia/Jakarta', 'HH24:MI') as m,
             extract(epoch from date_trunc('minute', sent_at))::bigint as ts,
             count(*) as sent, count(distinct claimed_by) as blasters
      from targets where sent_at > now() - interval '60 minutes' group by 1, 2 order by 2`),
    pool.query(`
      select status, count(*) as n from targets
      where status in ('unconfirmed', 'failed', 'invalid') and claimed_at > now() - interval '30 minutes'
      group by status`),
    pool.query(`
      select t.status, count(*) as n from targets t join campaigns c on c.id = t.campaign_id
      where c.status = 'running' and t.status in ('unconfirmed', 'failed', 'invalid') group by t.status`),
    pool.query(`
      select c.id, c.name, c.reward,
        (select sha256 from campaign_images where campaign_id = c.id order by id limit 1) as image_sha,
        count(t.id) as total,
        count(t.id) filter (where t.status = 'pending') as pending,
        count(t.id) filter (where t.status = 'claimed') as claimed,
        count(t.id) filter (where t.status in ('sent', 'delivered', 'read')) as sent,
        count(t.id) filter (where t.status in ('delivered', 'read')) as delivered,
        count(t.id) filter (where t.status in ('unconfirmed', 'failed', 'invalid')) as failed,
        count(t.id) filter (where t.sent_at > now() - interval '10 minutes') as sent10,
        count(t.id) filter (where t.status = 'unconfirmed') as unconfirmed,
        count(t.id) filter (where t.status = 'sent') as tick1,
        ${roundStatsSql('t', s)}
      from campaigns c left join targets t on t.campaign_id = c.id
      where c.status = 'running' group by c.id order by c.id`),
    pool.query(`
      select
        (select coalesce(sum(amount), 0) from reward_ledger)::numeric as reward_total,
        (select coalesce(sum(amount), 0) from reward_ledger where created_at >= ${DAY_START})::numeric as reward_today,
        (select coalesce(sum(amount), 0) from withdrawals where status = 'pending')::numeric as wd_pending,
        (select count(*) from withdrawals where status = 'pending') as wd_pending_count,
        (select coalesce(sum(amount), 0) from withdrawals where status = 'approved')::numeric as wd_paid,
        (select count(*) from targets where sent_at is not null) as sent_all,
        (select count(*) from targets where sent_at >= ${DAY_START}) as sent_today,
        (select count(*) from targets where delivered_at >= ${DAY_START}) as delivered_today`),
    pool.query(`
      with s as (select claimed_by as uid, sent_at from targets where sent_at > now() - interval '60 minutes')
      select u.id, u.username, u.active, u.last_claim_at, u.last_seen_at,
        count(s.sent_at) filter (where s.sent_at > now() - interval '10 minutes') as m10,
        count(s.sent_at) as h1,
        (select count(*) from targets x where x.claimed_by = u.id and x.sent_at >= ${DAY_START}) as today,
        max(s.sent_at) as last_sent,
        array_remove(array_agg(extract(epoch from s.sent_at) order by s.sent_at), null) as times,
        (select count(*) from targets x where x.claimed_by = u.id and x.status = 'unconfirmed'
           and x.claimed_at > now() - interval '60 minutes') as unconfirmed
      from users u left join s on s.uid = u.id
      where u.role = 'blaster' and (s.uid is not null or u.last_seen_at > now() - interval '5 minutes')
      group by u.id order by max(s.sent_at) desc nulls last, u.last_seen_at desc nulls last limit 300`),
    pool.query(`
      select t.id, t.phone, t.sender_phone, t.status, coalesce(t.sent_at, t.claimed_at) as at, t.fail_reason, t.platform,
             t.claimed_by as user_id, u.username, c.name as campaign_name, r.amount as reward
      from targets t join campaigns c on c.id = t.campaign_id
      left join users u on u.id = t.claimed_by
      left join reward_ledger r on r.target_id = t.id and r.kind = 'message'
      where t.status not in ('pending', 'claimed') and coalesce(t.sent_at, t.claimed_at) > now() - interval '60 minutes'
      order by coalesce(t.sent_at, t.claimed_at) desc limit 500`),
  ]);

  const now = Date.now();
  const liveRows = live.rows.map((r) => {
    const times = (r.times || []).map(Number);
    const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0 && g < 3600);
    const seen = r.last_seen_at ? now - new Date(r.last_seen_at).getTime() : Infinity;
    const claim = r.last_claim_at ? now - new Date(r.last_claim_at).getTime() : Infinity;
    const mode = !r.active ? 'blacklist' : claim < 120_000 ? 'sending' : seen < 120_000 ? 'standby' : 'offline';
    return {
      id: r.id, username: r.username, mode, m10: r.m10, h1: r.h1, today: r.today, last_sent: r.last_sent,
      median_gap: median(gaps), unconfirmed: r.unconfirmed,
    };
  });

  const sent10 = campaigns.rows.reduce((a, c) => a + Number(c.sent10), 0);
  const ratePerMin = sent10 / 10;
  const q = queue.rows[0];
  res.json({
    queue: { ...q, eta_minutes: ratePerMin > 0 ? Math.ceil(Number(q.queue) / ratePerMin) : null },
    blasters: blasters.rows[0],
    rate: { per_min: Math.round(ratePerMin * 10) / 10, last_hour: series.rows.reduce((a, r) => a + Number(r.sent), 0) },
    series: series.rows,
    issues30: Object.fromEntries(issues30.rows.map((r) => [r.status, r.n])),
    issue_kinds: Object.fromEntries(issueKinds.rows.map((r) => [r.status, r.n])),
    campaigns: campaigns.rows,
    finance: finance.rows[0],
    settings: {
      delay_min: s.delay_min, delay_max: s.delay_max, reward_on: s.reward_on, min_withdraw: s.min_withdraw,
      reward_per_message: s.reward_per_message, reward_per_message_text: s.reward_per_message_text,
      max_rounds: s.max_rounds, round_grace_minutes: s.round_grace_minutes,
    },
    live_blasters: liveRows,
    live_blasts: recent.rows,
    server_time: new Date().toISOString(),
  });
}));

monitorRouter.post('/campaigns/pause-all', perm('campaigns.run'), wrap(async (_req, res) => {
  const r = await pool.query(`update campaigns set status = 'paused', updated_at = now() where status = 'running'`);
  res.json({ paused: r.rowCount });
}));

// ---------- Pengguna ----------
const USER_COLUMNS = `
  u.id, u.username, u.role, u.active, u.blacklist_reason, u.blacklisted_at, u.last_claim_at, u.last_seen_at, u.created_at,
  u.wa_phone, u.wa_business_phone, u.wa_active, u.send_image, u.send_speed, u.typing_effect, u.rest_enabled, u.auto_level, u.send_mode, u.batch_size, u.wa_phone_verified_at, u.wa_business_phone_verified_at,
  coalesce(e.earned, 0)::numeric as earned,
  coalesce(e.earned, 0) - coalesce(w.withdrawn, 0) as balance,
  coalesce(wp.pending, 0)::numeric as wd_pending,
  coalesce(st.sent, 0) as sent,
  coalesce(st.sent_today, 0) as sent_today,
  p.name as payout_provider`;
const USER_JOINS = `
  from users u
  left join (select user_id, sum(amount) as earned from reward_ledger group by user_id) e on e.user_id = u.id
  left join (select user_id, sum(amount) as withdrawn from withdrawals
             where status in ('pending', 'approved') group by user_id) w on w.user_id = u.id
  left join (select user_id, sum(amount) as pending from withdrawals where status = 'pending' group by user_id) wp
    on wp.user_id = u.id
  left join (select claimed_by, count(*) as sent, count(*) filter (where sent_at >= ${DAY_START}) as sent_today
             from targets where sent_at is not null group by claimed_by) st on st.claimed_by = u.id
  left join lateral (select provider_id, account_number, account_name from payout_accounts a
    where a.user_id = u.id order by a.id limit 1) pa on true
  left join payout_providers p on p.id = pa.provider_id`;

// Kolom yang bisa diurutkan (nilai tetap, bukan dari input pengguna).
const USER_SORTS = {
  username: 'lower(u.username)',
  balance: 'coalesce(e.earned, 0) - coalesce(w.withdrawn, 0)',
  sent: 'coalesce(st.sent, 0)',
  payout: 'lower(p.name)',
  role: 'u.role',
  status: '(not u.active)', // A-Z: Aktif dulu, lalu Blacklist
};

monitorRouter.get('/users', perm('page.users'), wrap(async (req, res) => {
  const tab = String(req.query.tab || 'all');
  const q = String(req.query.q || '').trim().toLowerCase();
  const role = String(req.query.role || '');
  const page = Math.max(1, Number(req.query.page) || 1);
  const size = Math.min(500, Math.max(1, Number(req.query.size) || PAGE_SIZE));
  const where = [];
  const vals = [];
  if (tab === 'blacklist') where.push('not u.active');
  if (tab === 'staff') where.push(`u.role in ('admin', 'superadmin')`);
  if (tab === 'active') where.push('u.active');
  if (role) { vals.push(role); where.push(`u.role = $${vals.length}`); }
  // Cari username APRO BC, atau akun Telegram tertaut: ID Telegram (angka) / @username Telegram.
  if (q) {
    vals.push(`%${q}%`);
    const like = `$${vals.length}`;
    vals.push(q.replace(/^@/, ''));
    const exact = `$${vals.length}`;
    where.push(`(lower(u.username) like ${like} or exists (select 1 from telegram_links tl where tl.user_id = u.id
      and (tl.chat_id::text = ${exact} or lower(tl.username) = ${exact} or lower(tl.username) like ${like})))`);
  }
  const w = where.length ? `where ${where.join(' and ')}` : '';
  // Urutan dari klik judul kolom (2 arah); tanpa sort = urutan bawaan.
  const sortExpr = USER_SORTS[String(req.query.sort || '')];
  const dir = String(req.query.dir) === 'desc' ? 'desc' : 'asc';
  const order = sortExpr
    ? `${sortExpr} ${dir} nulls last, u.id ${dir}`
    : `(u.role = 'blaster') asc, coalesce(u.last_seen_at, u.created_at) desc`;
  const [list, count, stats] = await Promise.all([
    pool.query(`select ${USER_COLUMNS} ${USER_JOINS} ${w}
      order by ${order}
      limit ${size} offset ${(page - 1) * size}`, vals),
    pool.query(`select count(*) as n from users u ${w}`, vals),
    pool.query(`
      select count(*) as total,
        count(*) filter (where not active) as blacklisted,
        count(*) filter (where role in ('admin', 'superadmin')) as staff,
        count(*) filter (where role = 'blaster' and last_seen_at > now() - interval '24 hours') as active24,
        (select coalesce(sum(amount), 0) from reward_ledger)::numeric
          - (select coalesce(sum(amount), 0) from withdrawals where status in ('pending', 'approved'))::numeric as balance_total,
        (select coalesce(sum(amount), 0) from withdrawals where status = 'pending')::numeric as wd_pending,
        (select count(*) from targets where sent_at >= ${DAY_START}) as sent_today
      from users`),
  ]);
  res.json({ items: list.rows, total: count.rows[0].n, page, size, stats: stats.rows[0] });
}));

monitorRouter.get('/users/:id', perm('page.users'), wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, 'ID tidak valid');
  const { rows } = await pool.query(`select ${USER_COLUMNS} ${USER_JOINS} where u.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Akun tidak ditemukan');
  // Riwayat lengkap blaster: tugas yang masih tercatat atas namanya + percobaan lama (ronde sebelumnya / dibatalkan
  // karena curang) dari target_rounds. Untuk yang dibatalkan, status = laporan aslinya.
  const HIST = `with hist as (
      select t.id as target_id, t.phone, t.sender_phone, t.status, coalesce(t.sent_at, t.claimed_at) as at, t.campaign_id,
        t.decoy_campaign_id, t.seed_id, t.seed_verdict, false as cancelled, t.round, t.platform
      from targets t where t.claimed_by = $1 and t.status <> 'pending'
      union all
      select tr.target_id, t.phone, tr.sender_phone,
        case when tr.fail_reason like 'Dibatalkan (curang)%' then regexp_replace(tr.fail_reason, '^Dibatalkan \\(curang\\), lapor: ', '') else tr.status end,
        coalesce(tr.sent_at, tr.created_at), t.campaign_id, null, null, null, tr.fail_reason like 'Dibatalkan (curang)%', tr.round, tr.platform
      from target_rounds tr join targets t on t.id = tr.target_id where tr.user_id = $1)`;
  const [stats, sends, wds, account, balance] = await Promise.all([
    pool.query(`${HIST}
      select count(*) filter (where status in ('sent', 'delivered', 'read')) as sent,
        count(*) filter (where status = 'sent') as sent_only,
        count(*) filter (where status in ('delivered', 'read')) as delivered,
        count(*) filter (where status = 'read') as read,
        count(*) filter (where status = 'unconfirmed') as unconfirmed,
        count(*) filter (where status = 'failed') as failed,
        count(*) filter (where status = 'invalid') as invalid,
        count(*) filter (where cancelled) as cancelled,
        count(*) filter (where seed_id is not null) as seed_tasks
      from hist`, [id]),
    pool.query(`${HIST}
      select h.phone, h.sender_phone, h.status, h.at, h.cancelled, h.round, h.seed_id is not null as seed, h.seed_verdict, h.platform,
        coalesce(dc.name, c.name) as campaign_name, r.amount as reward
      from hist h join campaigns c on c.id = h.campaign_id left join campaigns dc on dc.id = h.decoy_campaign_id
        left join reward_ledger r on r.target_id = h.target_id and r.kind = 'message' and not h.cancelled
      order by h.at desc nulls last limit 200`, [id]),
    pool.query(`select id, amount, method, account, status, note, created_at, processed_at
      from withdrawals where user_id = $1 order by created_at desc limit 100`, [id]),
    listAccounts(id),
    getBalance(id),
  ]);
  // Analisa: nomor WA yang pernah dipakai blast, cek nomor pantau, catatan curang.
  const { rows: senders } = await pool.query(`${HIST}
    select sender_phone, count(*)::int as n, min(at) as first_at, max(at) as last_at,
      count(*) filter (where status in ('delivered', 'read'))::int as delivered, count(*) filter (where status = 'read')::int as read
    from hist where sender_phone is not null and sender_phone <> '' group by sender_phone order by max(at) desc nulls last limit 200`, [id]);
  const { rows: seedChecks } = await pool.query(
    `select t.claimed_at as at, t.sender_phone, sn.phone as seed_phone, t.status, t.seed_verdict,
       exists (select 1 from seed_receipts r where r.target_id = t.id) as received,
       (select r.sender_phone from seed_receipts r where r.target_id = t.id limit 1) as received_from
     from targets t left join seed_numbers sn on sn.id = t.seed_id
     where t.seed_id is not null and t.claimed_by = $1 order by t.claimed_at desc limit 30`, [id]);
  // Ringkasan semua riwayat cek nomor pantau (daftar di atas hanya 30 terakhir).
  const { rows: [seedSummary] } = await pool.query(
    `select count(*)::int as total,
       count(*) filter (where t.seed_verdict = 'ok')::int as ok,
       count(*) filter (where t.seed_verdict in ('missing','fake_read','fake_invalid','fake_sent','revoked'))::int as fraud,
       count(*) filter (where t.seed_verdict is null)::int as waiting,
       count(*) filter (where t.seed_verdict = 'skipped')::int as skipped,
       count(*) filter (where t.seed_verdict in ('unverified','read_mismatch','offline','cleared'))::int as unverified
     from targets t where t.seed_id is not null and t.claimed_by = $1`, [id]);
  const { rows: frauds } = await pool.query(
    `select f.kind, f.detail, f.created_at, f.resolved_at, r.username as resolved_by_name
     from fraud_events f left join users r on r.id = f.resolved_by where f.user_id = $1 order by f.created_at desc limit 30`, [id]);
  const { rows: tg } = await pool.query(
    `select t.chat_id, t.username, t.first_name, t.connected_at
     from telegram_links t where t.user_id = $1 and t.chat_id is not null`, [id],
  );
  const { rows: tgShared } = tg[0] ? await pool.query(
    `select u.username from telegram_links t join users u on u.id = t.user_id where t.chat_id = $1 and t.user_id <> $2 order by u.username`,
    [tg[0].chat_id, id],
  ) : { rows: [] };
  if (tg[0]) tg[0].shared_with = tgShared.map((r) => r.username);
  const { rows: waShared } = await pool.query(
    `select o.username from users u join users o on o.id <> u.id
       and (nullif(u.wa_phone, '') in (o.wa_phone, o.wa_business_phone) or nullif(u.wa_business_phone, '') in (o.wa_phone, o.wa_business_phone))
     where u.id = $1 order by o.username`, [id],
  );
  const { rows: bio } = await pool.query('select created_at from bio_keys where user_id = $1', [id]);
  // APK asli (Key Attestation): lolos / gagal + alasan, kunci terdaftar & chip (TEE / StrongBox).
  const { rows: at } = await pool.query(
    `select u.attest_ok_at, u.attest_error, u.attest_error_at,
       (select count(*) from device_keys k where k.user_id = u.id and k.revoked_at is null)::int as keys,
       (select max(k.security_level) from device_keys k where k.user_id = u.id and k.revoked_at is null) as level
     from users u where u.id = $1`, [id],
  );
  const a = at[0] || {};
  const attest = {
    state: a.keys > 0 && a.attest_ok_at && (!a.attest_error_at || a.attest_ok_at >= a.attest_error_at) ? 'ok' : a.attest_error ? 'fail' : 'old',
    ok_at: a.attest_ok_at, error: a.attest_error, error_at: a.attest_error_at, strongbox: Number(a.level) === 2,
  };
  const { rows: dv } = await pool.query('select device, device_at from users where id = $1', [id]);
  const device = dv[0]?.device ? { ...dv[0].device, at: dv[0].device_at, wa_official: waOfficial(dv[0].device, await getSettings()) } : null;
  const { rows: fr } = await pool.query(
    'select count(*)::int as total, count(*) filter (where resolved_at is null)::int as open from fraud_events where user_id = $1', [id],
  );
  const { rows: ref } = await pool.query(
    `select u.referral_code, up.username as upline,
       (select count(*) from users d where d.referred_by = u.id) as team_l1,
       (select coalesce(sum(amount), 0) from reward_ledger where kind = 'referral' and user_id = u.id)::numeric as referral_bonus
     from users u left join users up on up.id = u.referred_by where u.id = $1`, [id],
  );
  res.json({ user: rows[0], stats: stats.rows[0], sends: sends.rows, withdrawals: wds.rows, payout_account: account[0] ?? null, payout_accounts: account, balance, referral: ref[0],
    telegram: tg[0] ?? null, bio_enrolled_at: bio[0]?.created_at ?? null, fraud: fr[0], device, attest,
    wa_shared_with: waShared.map((r) => r.username), senders, seed_checks: seedChecks, seed_summary: seedSummary, frauds });
}));

// ---------- Penarikan ----------
// Kunci proses penarikan berlaku selama ada perpanjangan (pop up Proses terbuka); lewat 10 menit = lepas.
export const WD_CLAIM_TTL_MIN = 10;
const mask = (v) => { const d = String(v || '').replace(/\s+/g, ''); return d.length > 4 ? `${'•'.repeat(Math.min(8, d.length - 4))}${d.slice(-4)}` : d; };

monitorRouter.get('/withdrawals', perm('page.withdrawals'), wrap(async (req, res) => {
  const status = String(req.query.status || 'pending');
  const q = String(req.query.q || '').trim().toLowerCase();
  const page = Math.max(1, Number(req.query.page) || 1);
  const vals = [];
  const where = [];
  if (status && status !== 'all') { vals.push(status); where.push(`w.status = $${vals.length}`); }
  if (q) { vals.push(`%${q}%`); where.push(`(lower(u.username) like $${vals.length} or lower(w.account) like $${vals.length})`); }
  // Periode (tanggal WIB, YYYY-MM-DD) untuk selesai/ditolak = tanggal diproses.
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  const from = day(req.query.from);
  const to = day(req.query.to);
  const range = (col, list) => {
    const out = [];
    if (from) { list.push(from); out.push(`${col} >= ($${list.length}::date::timestamp at time zone 'Asia/Jakarta')`); }
    if (to) { list.push(to); out.push(`${col} < (($${list.length}::date + 1)::timestamp at time zone 'Asia/Jakarta')`); }
    return out.join(' and ') || 'true';
  };
  // Pengajuan yang masih menunggu selalu tampil semua (agar yang dari hari sebelumnya tidak terlewat).
  if (from || to) where.push(`(w.status = 'pending' or ${range('coalesce(w.processed_at, w.created_at)', vals)})`);
  const sv = [];
  const pendR = 'true';
  const doneR = range('coalesce(processed_at, created_at)', sv);
  const wh = where.length ? `where ${where.join(' and ')}` : '';
  const [list, count, summary] = await Promise.all([
    pool.query(`
      select w.*, u.username, p.kind as provider_kind, ca.username as claimed_by_name, pa.username as processed_by_name,
        (w.claimed_by is not null and w.claimed_at > now() - make_interval(mins => ${WD_CLAIM_TTL_MIN})) as claim_active,
        (select count(*) from withdrawals x where x.user_id = w.user_id and x.created_at >= ${DAY_START}) as today_count,
        (select coalesce(sum(amount), 0) from reward_ledger where user_id = w.user_id)::numeric as earned_total
      from withdrawals w join users u on u.id = w.user_id
      left join payout_providers p on lower(p.name) = lower(w.method)
      left join users ca on ca.id = w.claimed_by
      left join users pa on pa.id = w.processed_by
      ${wh} order by ${status === 'pending' ? 'w.created_at asc' : 'coalesce(w.processed_at, w.created_at) desc'}
      limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`, vals),
    pool.query(`select count(*) as n from withdrawals w join users u on u.id = w.user_id ${wh}`, vals),
    pool.query(`
      select coalesce(sum(amount) filter (where status = 'pending' and ${pendR}), 0)::numeric as pending_amount,
        count(*) filter (where status = 'pending' and ${pendR}) as pending_count,
        coalesce(sum(amount) filter (where status = 'approved' and ${doneR}), 0)::numeric as paid_amount,
        count(*) filter (where status = 'approved' and ${doneR}) as paid_count,
        coalesce(sum(amount) filter (where status = 'approved' and processed_at >= ${DAY_START}), 0)::numeric as paid_today,
        coalesce(sum(amount) filter (where status = 'rejected' and ${doneR}), 0)::numeric as rejected_amount,
        count(*) filter (where status = 'rejected' and ${doneR}) as rejected_count
      from withdrawals`, sv),
  ]);
  const me = req.user.id;
  const items = list.rows.map((r) => {
    const [number, holder] = String(r.account).split(' a.n. ');
    const mine = r.claim_active && Number(r.claimed_by) === Number(me);
    const out = { ...r, account_number: number, account_name: holder || '', claimed_by_me: mine };
    if (!r.claim_active) { out.claimed_by = null; out.claimed_by_name = null; }
    // Data rekening penarikan yang menunggu hanya terlihat penuh oleh admin yang sedang memprosesnya.
    if (r.status === 'pending' && !mine) {
      out.account = mask(number);
      out.account_number = mask(number);
    }
    return out;
  });
  res.json({ items, total: count.rows[0].n, page, size: PAGE_SIZE, summary: summary.rows[0], from, to });
}));

// Kurs USDT saat ini (untuk tampilan pengaturan admin).
monitorRouter.get('/usdt/rate', wrap(async (_req, res) => {
  const { currentRate } = await import('../usdt.js');
  res.json({ rate: await currentRate(await getSettings()) });
}));
