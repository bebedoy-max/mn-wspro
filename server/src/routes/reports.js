// Laporan admin: ringkasan (JSON) dan unduhan Excel (.xlsx). Tanggal mengikuti WIB.
import { Router } from 'express';
import ExcelJS from 'exceljs';
import { pool } from '../db.js';
import { HttpError, wrap } from '../errors.js';

export const reportsRouter = Router();

const MAX_ROWS = 200_000;
const STATUS_LABEL = {
  pending: 'Menunggu', claimed: 'Dikerjakan', sent: 'Centang 1', delivered: 'Centang 2', read: 'Dibaca',
  unconfirmed: 'Tanpa centang', failed: 'Gagal', invalid: 'Tidak terdaftar',
  approved: 'Disetujui', rejected: 'Ditolak',
};
const ROLE_LABEL = { superadmin: 'Super Admin', admin: 'Admin', blaster: 'Blaster' };
const WIB = (col) => `to_char(${col} at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI:SS')`;

function todayWib() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}

/** Rentang tanggal WIB inklusif dari query ?from=YYYY-MM-DD&to=YYYY-MM-DD (bawaan: hari ini). */
function dateRange(q) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = re.test(q.from || '') ? q.from : todayWib();
  const to = re.test(q.to || '') ? q.to : from;
  if (to < from) throw new HttpError(400, 'Tanggal akhir sebelum tanggal awal');
  return { from, to };
}

// $1 = from, $2 = to (date) -> batas waktu WIB [from 00:00, to+1 00:00)
const IN_RANGE = (col) => `${col} >= ($1::date)::timestamp at time zone 'Asia/Jakarta'
  and ${col} < ($2::date + 1)::timestamp at time zone 'Asia/Jakarta'`;

async function blasterSummary(from, to) {
  const { rows } = await pool.query(
    `with t as (
       select claimed_by as user_id,
         count(*) filter (where status in ('sent', 'delivered', 'read')) as sent,
         count(*) filter (where status in ('delivered', 'read')) as delivered,
         count(*) filter (where status = 'read') as read,
         count(*) filter (where status = 'unconfirmed') as unconfirmed,
         count(*) filter (where status = 'failed') as failed,
         count(*) filter (where status = 'invalid') as invalid
       from targets
       where claimed_by is not null and status not in ('pending', 'claimed')
         and ${IN_RANGE('coalesce(sent_at, claimed_at)')}
       group by claimed_by),
     r as (select user_id, sum(amount) as reward from reward_ledger where ${IN_RANGE('created_at')} group by user_id),
     w as (select user_id, sum(amount) as paid from withdrawals
           where status = 'approved' and ${IN_RANGE('processed_at')} group by user_id)
     select u.username,
       coalesce(t.sent, 0) as sent, coalesce(t.delivered, 0) as delivered, coalesce(t.read, 0) as read,
       coalesce(t.unconfirmed, 0) as unconfirmed, coalesce(t.failed, 0) as failed, coalesce(t.invalid, 0) as invalid,
       coalesce(r.reward, 0)::numeric as reward, coalesce(w.paid, 0)::numeric as paid
     from users u
     left join t on t.user_id = u.id
     left join r on r.user_id = u.id
     left join w on w.user_id = u.id
     where t.user_id is not null or r.user_id is not null or w.user_id is not null
     order by sent desc, u.username`,
    [from, to],
  );
  return rows;
}

reportsRouter.get('/summary', wrap(async (req, res) => {
  const { from, to } = dateRange(req.query);
  const rows = await blasterSummary(from, to);
  const total = rows.reduce((a, r) => {
    for (const k of ['sent', 'delivered', 'read', 'unconfirmed', 'failed', 'invalid', 'reward', 'paid']) a[k] += Number(r[k]);
    return a;
  }, { sent: 0, delivered: 0, read: 0, unconfirmed: 0, failed: 0, invalid: 0, reward: 0, paid: 0 });
  res.json({ from, to, rows, total });
}));

// ---------- Excel ----------

const REPORTS = {
  blaster: {
    title: 'Rekap per blaster',
    columns: [
      ['Blaster', 'username', 22], ['Terkirim (centang 1+)', 'sent', 18], ['Centang 2', 'delivered', 12],
      ['Dibaca', 'read', 10], ['Tanpa centang', 'unconfirmed', 14], ['Gagal', 'failed', 10],
      ['Tidak terdaftar', 'invalid', 15], ['Reward (Rp)', 'reward', 14, 'money'], ['Penarikan dibayar (Rp)', 'paid', 20, 'money'],
    ],
    rows: (q) => blasterSummary(q.from, q.to),
  },
  detail: {
    title: 'Detail pengiriman',
    columns: [
      ['Waktu (WIB)', 'time', 20], ['Kampanye', 'campaign', 24], ['Blaster', 'username', 18], ['Nomor blast', 'sender_phone', 16], ['Nomor', 'phone', 16],
      ['Gambar', 'with_image', 9], ['Status', 'status', 15, 'status'], ['Centang 2 (WIB)', 'delivered_at', 20], ['Dibaca (WIB)', 'read_at', 20],
      ['Percobaan', 'attempts', 10], ['Reward (Rp)', 'reward', 12, 'money'], ['Catatan', 'fail_reason', 30], ['Pesan', 'message', 60],
    ],
    rows: async (q) => (await pool.query(
      `select ${WIB('coalesce(t.sent_at, t.claimed_at)')} as time, c.name as campaign, u.username, t.sender_phone, t.phone,
         case when t.with_image then 'Ya' when t.with_image is false then 'Tidak' end as with_image, t.status,
         ${WIB('t.delivered_at')} as delivered_at, ${WIB('t.read_at')} as read_at, t.attempts,
         coalesce(r.amount, 0) as reward, t.fail_reason, t.message
       from targets t join campaigns c on c.id = t.campaign_id
       left join users u on u.id = t.claimed_by
       left join reward_ledger r on r.target_id = t.id and r.kind = 'message'
       where t.status not in ('pending', 'claimed') and ${IN_RANGE('coalesce(t.sent_at, t.claimed_at)')}
       order by coalesce(t.sent_at, t.claimed_at) limit ${MAX_ROWS}`,
      [q.from, q.to],
    )).rows,
  },
  withdrawals: {
    title: 'Penarikan',
    columns: [
      ['Diajukan (WIB)', 'created', 20], ['Blaster', 'username', 18], ['Jumlah (Rp)', 'amount', 14, 'money'],
      ['Metode', 'method', 14], ['Rekening', 'account', 28], ['Status', 'status', 12, 'status'],
      ['Diproses (WIB)', 'processed', 20], ['Catatan', 'note', 30],
    ],
    rows: async (q) => (await pool.query(
      `select ${WIB('w.created_at')} as created, u.username, w.amount, w.method, w.account, w.status,
         ${WIB('w.processed_at')} as processed, w.note
       from withdrawals w join users u on u.id = w.user_id
       where ${IN_RANGE('w.created_at')} order by w.created_at limit ${MAX_ROWS}`,
      [q.from, q.to],
    )).rows,
  },
  campaign: {
    title: 'Laporan kampanye',
    columns: [
      ['Nomor', 'phone', 16], ['Status', 'status', 15, 'status'], ['Blaster', 'username', 18], ['Nomor blast', 'sender_phone', 16],
      ['Terkirim (WIB)', 'sent_at', 20], ['Pesan', 'message', 60],
    ],
    rows: async (q) => (await pool.query(
      `select t.phone, t.status, u.username, t.sender_phone, ${WIB('t.sent_at')} as sent_at, t.message
       from targets t left join users u on u.id = t.claimed_by
       where t.campaign_id = $1 order by t.id limit ${MAX_ROWS}`,
      [q.campaignId],
    )).rows,
  },
  users: {
    title: 'Pengguna',
    columns: [
      ['Username', 'username', 22], ['Peran', 'role', 12, 'role'], ['Aktif', 'active', 8, 'bool'],
      ['Total terkirim', 'sent', 14], ['Total reward (Rp)', 'earned', 16, 'money'], ['Saldo (Rp)', 'balance', 14, 'money'],
      ['Terakhir kirim (WIB)', 'last_claim', 20], ['Terdaftar (WIB)', 'created', 20],
    ],
    rows: async () => (await pool.query(
      `select u.username, u.role, u.active, coalesce(s.sent, 0) as sent, coalesce(e.earned, 0) as earned,
         coalesce(e.earned, 0) - coalesce(w.withdrawn, 0) as balance,
         ${WIB('u.last_claim_at')} as last_claim, ${WIB('u.created_at')} as created
       from users u
       left join (select user_id, sum(amount) as earned from reward_ledger group by user_id) e on e.user_id = u.id
       left join (select user_id, sum(amount) as withdrawn from withdrawals
                  where status in ('pending', 'approved') group by user_id) w on w.user_id = u.id
       left join (select claimed_by, count(*) as sent from targets where sent_at is not null group by claimed_by) s
         on s.claimed_by = u.id
       order by u.id`,
    )).rows,
  },
};

function cellValue(kind, v) {
  if (v === null || v === undefined) return '';
  if (kind === 'money') return Number(v);
  if (kind === 'status') return STATUS_LABEL[v] || v;
  if (kind === 'role') return ROLE_LABEL[v] || v;
  if (kind === 'bool') return v ? 'Ya' : 'Tidak';
  return v;
}

reportsRouter.get('/export', wrap(async (req, res) => {
  const type = String(req.query.type || '');
  const def = REPORTS[type];
  if (!def) throw new HttpError(400, 'Jenis laporan tidak dikenal');

  const q = {};
  let subtitle;
  let fileTag;
  if (type === 'campaign') {
    q.campaignId = Number(req.query.campaign_id);
    if (!Number.isInteger(q.campaignId)) throw new HttpError(400, 'Kampanye tidak valid');
    const { rows } = await pool.query('select name from campaigns where id = $1', [q.campaignId]);
    if (!rows[0]) throw new HttpError(404, 'Kampanye tidak ditemukan');
    subtitle = `Kampanye: ${rows[0].name}`;
    fileTag = rows[0].name.replace(/[^\w-]+/g, '_').slice(0, 40);
  } else if (type === 'users') {
    subtitle = `Per ${todayWib()}`;
    fileTag = todayWib();
  } else {
    Object.assign(q, dateRange(req.query));
    subtitle = q.from === q.to ? `Tanggal ${q.from} (WIB)` : `Periode ${q.from} s/d ${q.to} (WIB)`;
    fileTag = q.from === q.to ? q.from : `${q.from}_${q.to}`;
  }

  const rows = await def.rows(q);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'APRO BC';
  const ws = wb.addWorksheet(def.title.slice(0, 31));
  ws.addRow([`APRO BC — ${def.title}`]).font = { bold: true, size: 14 };
  ws.addRow([subtitle]).font = { color: { argb: 'FF555555' } };
  ws.addRow([]);
  const head = ws.addRow(def.columns.map((c) => c[0]));
  head.font = { bold: true, color: { argb: 'FF1C1604' } };
  head.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2B33D' } };
  });
  def.columns.forEach(([, , width, kind], i) => {
    const col = ws.getColumn(i + 1);
    col.width = width;
    if (kind === 'money') col.numFmt = '#,##0';
  });
  for (const r of rows) ws.addRow(def.columns.map(([, key, , kind]) => cellValue(kind, r[key])));
  if (rows.length) {
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: def.columns.length } };
  }
  ws.views = [{ state: 'frozen', ySplit: 4 }];
  if (rows.length >= MAX_ROWS) ws.addRow([`Dibatasi ${MAX_ROWS} baris pertama; persempit rentang tanggal.`]);

  const name = `laporan-${type}-${fileTag}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  await wb.xlsx.write(res);
  res.end();
}));

// ---------- Analisa rate centang 2 per parameter (perangkat, WhatsApp, APK, mode, negara, jam, ...) ----------
const DIMS = {
  wa_app: `case when h.platform = 'pc' then 'WhatsApp Web (PC)' when h.ctx->>'wa_pkg' = 'com.whatsapp.w4b' then 'WA Business'
           when h.ctx->>'wa_pkg' = 'com.whatsapp' then 'WhatsApp' else null end`,
  wa_ver: `case when h.ctx->>'wa_ver' is null then null else
           (case when h.ctx->>'wa_pkg' = 'com.whatsapp.w4b' then 'Business ' else 'WA ' end) || (h.ctx->>'wa_ver') end`,
  wa_off: `case when h.ctx ? 'wa_off' then case when (h.ctx->>'wa_off')::boolean then 'Resmi' else 'Modifikasi' end end`,
  brand: `upper(nullif(split_part(h.ctx->>'model', ' ', 1), ''))`,
  model: `h.ctx->>'model'`,
  sdk: `case when h.ctx->>'sdk' is not null then 'SDK ' || (h.ctx->>'sdk') end`,
  build: `case when h.ctx->>'build' is not null then 'build ' || (h.ctx->>'build') end`,
  platform: `case h.platform when 'pc' then 'PC' when 'hp' then 'HP' end`,
  mode: `case when h.ctx->>'mode' = 'batch' then 'Batch ' || coalesce(h.ctx->>'batch', '') when h.ctx->>'mode' is not null then 'Normal' end`,
  speed: `h.ctx->>'speed'`,
  content: `case when coalesce(h.with_image, (h.ctx->>'img')::boolean) then 'Gambar' when coalesce(h.with_image, (h.ctx->>'img')::boolean) = false then 'Teks' end`,
  typing: `case when (h.ctx->>'typing')::boolean then 'Efek mengetik' when h.ctx ? 'typing' then 'Tanpa efek mengetik' end`,
  contact: `case when (h.ctx->>'contact')::boolean then 'Simpan kontak' when h.ctx ? 'contact' then 'Tanpa simpan kontak' end`,
  prefix: `left(h.sender_phone, 4)`,
  hour: `lpad(extract(hour from h.at at time zone 'Asia/Jakarta')::int::text, 2, '0') || ':00'`,
  age: `case when h.at - u.created_at < interval '1 day' then '1. < 1 hari' when h.at - u.created_at < interval '3 days' then '2. 1-3 hari'
          when h.at - u.created_at < interval '7 days' then '3. 3-7 hari' when h.at - u.created_at < interval '30 days' then '4. 7-30 hari' else '5. > 30 hari' end`,
};

reportsRouter.get('/analysis', wrap(async (req, res) => {
  const { from, to } = dateRange(req.query);
  const HIST = `with h as (
      select t.claimed_by as user_id, t.status, coalesce(t.sent_at, t.claimed_at) as at, t.sender_phone, t.platform, t.ctx, t.with_image
      from targets t where t.claimed_by is not null and t.seed_id is null and t.status not in ('pending', 'claimed')
        and ${IN_RANGE('coalesce(t.sent_at, t.claimed_at)')}
      union all
      select tr.user_id, case when tr.fail_reason like 'Dibatalkan (curang)%' then regexp_replace(tr.fail_reason, '^Dibatalkan \\(curang\\), lapor: ', '') else tr.status end,
        coalesce(tr.sent_at, tr.created_at), tr.sender_phone, tr.platform, tr.ctx, null
      from target_rounds tr where tr.user_id is not null and ${IN_RANGE('coalesce(tr.sent_at, tr.created_at)')})`;
  const COUNTS = `count(*)::int as n,
      count(*) filter (where h.status in ('sent', 'delivered', 'read'))::int as sent,
      count(*) filter (where h.status in ('delivered', 'read'))::int as delivered,
      count(*) filter (where h.status = 'read')::int as read,
      count(*) filter (where h.status = 'unconfirmed')::int as unconfirmed,
      count(*) filter (where h.status = 'failed')::int as failed,
      count(*) filter (where h.status = 'invalid')::int as invalid,
      count(distinct h.user_id)::int as users`;
  const { rows: total } = await pool.query(`${HIST} select ${COUNTS}, count(*) filter (where h.ctx ? 'model' or h.platform = 'pc')::int as with_ctx
    from h`, [from, to]);
  const dims = {};
  for (const [k, expr] of Object.entries(DIMS)) {
    const { rows } = await pool.query(
      `${HIST} select ${expr} as key, ${COUNTS} from h join users u on u.id = h.user_id group by 1 order by n desc limit 60`, [from, to]);
    dims[k] = rows;
  }
  res.json({ from, to, total: total[0], dims });
}));
