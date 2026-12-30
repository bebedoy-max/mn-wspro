// API halaman admin.
import { deviceSummary } from '../device.js';
import { clearAccountCache, loadAccount, parseServiceAccount, pushTo } from '../fcm.js';
import { Router } from 'express';
import { pool, tx } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import {
  hashPassword, isStaff, requireAdmin, requireAuth, requireSuperAdmin, validateCredentials,
} from '../auth.js';
import { normalizeOwnPhone, parseTargets, renderMessage, unknownPlaceholders } from '../message.js';
import { decodeImage } from '../media.js';
import { roundCandidate, roundStatsSql } from '../tasks.js';
import { onAppRelease, onCampaignStarted, onDataAdded, queuePush } from '../events.js';
import { getSettings, normalizeSettings, saveSettings } from '../settings.js';
import { botUsername, callTelegram, postPayout } from '../telegram.js';
import { reportsRouter } from './reports.js';
import { monitorRouter, WD_CLAIM_TTL_MIN } from './monitor.js';
import { listProviders, saveProviders } from '../payout.js';
import { latestRelease, uploadRelease } from '../releases.js';
import { latestPcRelease, updatePcReleaseMeta, uploadPcRelease } from '../pcreleases.js';
import { isOnchain, LABEL, normalizeTxid, verifyTransfer } from '../usdt.js';
import { attestSummary } from '../attest.js';
import { addDummies, createSeed, dummySummary, listDummies, maintainDummies, revertUserTasks, listFraud, listReceipts, listSeeds, resolveFraud, seedStatus, updateSeed } from '../seeds.js';
import { pairingInfo, startPairing, unlinkSeed } from '../seedwa.js';
import { perm, PERMISSIONS, PERMISSION_GROUPS, PERMISSION_PRESETS, LEGACY_PERMS, sanitizePerms, can } from '../permissions.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);
// Unduh Excel dipakai di banyak halaman (hak data.export); sisanya halaman Laporan.
adminRouter.use('/reports', (req, res, next) => perm(req.path.startsWith('/export') ? 'data.export' : 'page.reports')(req, res, next), reportsRouter);
adminRouter.use(monitorRouter);

const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, 'ID tidak valid');
  return id;
};

const CAMPAIGN_STATS = (s) => `
  select c.*, ${roundStatsSql('t', s)},
    (select sha256 from campaign_images where campaign_id = c.id order by id limit 1) as image_sha,
    (select coalesce(json_agg(json_build_object('id', ci.id, 'sha', ci.sha256) order by ci.id), '[]')
       from campaign_images ci where ci.campaign_id = c.id) as images,
    count(t.id) as total,
    count(t.id) filter (where t.status = 'pending') as pending,
    count(t.id) filter (where t.status = 'claimed') as claimed,
    count(t.id) filter (where t.status in ('sent', 'delivered', 'read')) as sent,
    count(t.id) filter (where t.status in ('delivered', 'read')) as delivered,
    count(t.id) filter (where t.status = 'read') as read,
    count(t.id) filter (where t.status = 'unconfirmed') as unconfirmed,
    count(t.id) filter (where t.status = 'failed') as failed,
    count(t.id) filter (where t.status = 'invalid') as invalid
  from campaigns c left join targets t on t.campaign_id = c.id`;

adminRouter.get('/summary', wrap(async (_req, res) => {
  const { rows } = await pool.query(`
    with day as (select (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') as start)
    select
      (select count(*) from campaigns where status = 'running') as campaigns_running,
      (select count(*) from targets t join campaigns c on c.id = t.campaign_id
         where c.status = 'running' and t.status = 'pending') as queue,
      (select count(*) from users where role = 'blaster') as blasters,
      (select count(*) from users where role = 'blaster' and last_claim_at > now() - interval '2 minutes') as blasters_active,
      (select count(*) from targets, day where sent_at >= day.start) as sent_today,
      (select count(*) from targets, day where delivered_at >= day.start) as delivered_today,
      (select coalesce(sum(amount), 0)::numeric from reward_ledger, day where created_at >= day.start) as reward_today,
      (select count(*) from withdrawals where status = 'pending') as withdrawals_pending`);
  const { rows: recent } = await pool.query(`
    select t.id, t.phone, t.status, t.sent_at, t.claimed_at, t.fail_reason, u.username, c.name as campaign_name
    from targets t join campaigns c on c.id = t.campaign_id
    left join users u on u.id = t.claimed_by
    where t.claimed_at is not null
    order by coalesce(t.sent_at, t.claimed_at) desc limit 30`);
  res.json({ ...rows[0], recent });
}));

// ---------- Kampanye ----------
adminRouter.get('/campaigns', perm('page.campaigns'), wrap(async (_req, res) => {
  const s = await getSettings();
  const { rows } = await pool.query(`${CAMPAIGN_STATS(s)} where c.status <> 'system' group by c.id order by c.id desc`);
  res.json({ items: rows, max_rounds: s.max_rounds });
}));

const MAX_TEMPLATES = 10;
const MAX_IMAGES = 5;

function campaignInput(body, partial = false) {
  const out = {};
  if (!partial || body.name !== undefined) {
    out.name = String(body.name ?? '').trim();
    if (!out.name || out.name.length > 100) throw new HttpError(400, 'Nama kampanye wajib (maks 100 karakter)');
  }
  // Rotasi template: body.messages = [teks 1, teks 2, ...] (maks 10); teks pertama = pesan utama.
  if (Array.isArray(body.messages)) {
    const list = body.messages.map((m) => String(m ?? '').trim()).filter(Boolean);
    if (!list.length) throw new HttpError(400, 'Pesan wajib diisi');
    if (list.length > MAX_TEMPLATES) throw new HttpError(400, `Maksimal ${MAX_TEMPLATES} variasi teks`);
    list.forEach((m, i) => { if (m.length > 4000) throw new HttpError(400, `Teks ${i + 1} terlalu panjang (maks 4000 karakter)`); });
    out.message = list[0];
    out.message_variants = list.slice(1);
  } else if (!partial || body.message !== undefined) {
    out.message = String(body.message ?? '').trim();
    if (!out.message || out.message.length > 4000) throw new HttpError(400, 'Pesan wajib (maks 4000 karakter)');
  }
  if (!partial || body.reward !== undefined) {
    out.reward = Number(body.reward ?? 0);
    if (!Number.isFinite(out.reward) || out.reward < 0) throw new HttpError(400, 'Reward tidak valid');
  }
  return out;
}

/** Kode negara dari pemilih negara di dialog kampanye (mis. "62", "55"); bawaan Indonesia. */
const dialOf = (v) => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 1 && d.length <= 4 ? d : '62'; };

async function insertTargets(c, campaignId, text, country) {
  const { targets, invalid, duplicates } = parseTargets(text, dialOf(country));
  let added = 0;
  for (let i = 0; i < targets.length; i += 500) {
    const chunk = targets.slice(i, i + 500);
    const r = await c.query(
      `insert into targets (campaign_id, phone, vars)
       select $1, x.phone, x.vars from jsonb_to_recordset($2::jsonb) as x(phone text, vars jsonb)
       on conflict (campaign_id, phone) where seed_id is null do nothing`,
      [campaignId, JSON.stringify(chunk)],
    );
    added += r.rowCount;
  }
  return { added, invalid: invalid.length, invalid_samples: invalid.slice(0, 5), duplicates: duplicates + (targets.length - added) };
}

const uniqueName = (err) => {
  if (err.code === '23505') throw new HttpError(409, 'Nama kampanye sudah dipakai');
  throw err;
};

// Pratinjau pesan: 3 contoh hasil spintax + variabel, dan placeholder yang tidak dikenal.
// Body: { message, targets?: teks daftar nomor (baris pertama dipakai), campaign_id?: ambil variabel dari kampanye }.
adminRouter.post('/campaigns/preview', perm('campaigns.manage'), wrap(async (req, res) => {
  const message = String(req.body?.message ?? '');
  const s = await getSettings();
  let vars = {};
  let known = [];
  if (req.body?.targets) {
    const first = parseTargets(String(req.body.targets).split(/\r?\n/).slice(0, 3).join('\n'), dialOf(req.body.country)).targets[0];
    if (first) { vars = first.vars; known = Object.keys(first.vars); }
  } else if (req.body?.campaign_id) {
    const { rows } = await pool.query(
      'select vars from targets where campaign_id = $1 order by id limit 1', [Number(req.body.campaign_id)],
    );
    if (rows[0]) { vars = rows[0].vars; known = Object.keys(rows[0].vars); }
  }
  if (!known.length) vars = { nama: 'Budi' }; // contoh bila daftar nomor belum diisi
  const samples = [];
  for (let i = 0; i < 6 && samples.length < 3; i++) {
    const out = renderMessage(message, vars);
    if (!samples.includes(out) || i >= 3) samples.push(out);
  }
  res.json({
    samples, unknown: unknownPlaceholders(message, known), variables: ['nama', ...known.filter((k) => k !== 'nama')],
    sample_vars: known.length ? vars : null,
  });
}));

adminRouter.post('/campaigns', perm('campaigns.manage'), wrap(async (req, res) => {
  const input = campaignInput(req.body ?? {});
  const result = await tx(async (c) => {
    const { rows } = await c.query(
      `insert into campaigns (name, message, reward, message_variants) values ($1, $2, $3, $4) returning *`,
      [input.name, input.message, input.reward, input.message_variants ?? []],
    ).catch(uniqueName);
    const imported = req.body?.targets ? await insertTargets(c, rows[0].id, req.body.targets, req.body.country) : { added: 0 };
    // Duplikat kampanye: salin gambar terpilih dari kampanye asal (di server, tanpa unggah ulang).
    const ids = (Array.isArray(req.body?.copy_image_ids) ? req.body.copy_image_ids : []).map(Number).filter(Number.isInteger).slice(0, MAX_IMAGES);
    if (ids.length && Number.isInteger(Number(req.body?.copy_from))) {
      await c.query(
        `insert into campaign_images (campaign_id, mime, data, size, sha256)
         select $1, mime, data, size, sha256 from campaign_images where campaign_id = $2 and id = any($3::bigint[]) order by id
         on conflict (campaign_id, sha256) do nothing`,
        [rows[0].id, Number(req.body.copy_from), ids],
      );
    }
    return { campaign: rows[0], imported };
  });
  res.status(201).json(result);
}));

/** Kampanye yang sudah selesai dikunci: tidak bisa diubah, ditambah nomor, atau diganti gambarnya. */
async function assertEditable(id, db = pool) {
  const { rows } = await db.query('select status from campaigns where id = $1', [id]);
  if (!rows[0] || rows[0].status === 'system') throw new HttpError(404, 'Kampanye tidak ditemukan');
  if (rows[0].status === 'completed') {
    throw new HttpError(409, 'Kampanye sudah selesai dan tidak bisa diubah. Pakai "Duplikat kampanye" untuk membuat kampanye baru dengan isi yang sama.');
  }
}

adminRouter.patch('/campaigns/:id', perm('campaigns.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  await assertEditable(id);
  const input = campaignInput(req.body ?? {}, true);
  const sets = [];
  const vals = [id];
  for (const [k, v] of Object.entries(input)) {
    vals.push(v);
    sets.push(`${k} = $${vals.length}`);
  }
  if (!sets.length) throw new HttpError(400, 'Tidak ada perubahan');
  const { rows } = await pool.query(
    `update campaigns set ${sets.join(', ')}, updated_at = now() where id = $1 returning *`, vals,
  ).catch(uniqueName);
  if (!rows[0]) throw new HttpError(404, 'Kampanye tidak ditemukan');
  res.json({ campaign: rows[0] });
}));

adminRouter.post('/campaigns/:id/targets', perm('campaigns.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  const result = await tx(async (c) => {
    const { rows } = await c.query('select id, status from campaigns where id = $1 for update', [id]);
    if (!rows[0]) throw new HttpError(404, 'Kampanye tidak ditemukan');
    await assertEditable(id, c);
    const imported = await insertTargets(c, id, req.body?.targets, req.body?.country);
    return { ...imported, running: rows[0].status === 'running' };
  });
  if (result.running && result.added > 0) await onDataAdded().catch((e) => console.error('[push]', e.message));
  delete result.running;
  res.json(result);
}));

adminRouter.post('/campaigns/:id/status', perm('campaigns.run'), wrap(async (req, res) => {
  const id = idParam(req);
  const status = req.body?.status;
  if (!['running', 'paused'].includes(status)) throw new HttpError(400, 'Status harus running atau paused');
  const { rows } = await pool.query(
    `with prev as (select status from campaigns where id = $1)
     update campaigns set status = $2, updated_at = now(),
       started_at = case when $2 = 'running' and status <> 'running' then now() else started_at end
     where id = $1 and status <> 'system' returning *, (select status from prev) as prev_status`, [id, status],
  );
  if (!rows[0]) throw new HttpError(404, 'Kampanye tidak ditemukan');
  if (status === 'running' && rows[0].prev_status !== 'running') await onCampaignStarted().catch((e) => console.error('[push]', e.message));
  if (status === 'running') {
    // Kampanye tanpa sisa antrean langsung selesai.
    await pool.query(
      `update campaigns set status = 'completed', updated_at = now()
       where id = $1 and not exists (select 1 from targets where campaign_id = $1 and status in ('pending', 'claimed'))
         and not exists (select 1 from targets t where t.campaign_id = $1 and ${roundCandidate('t', await getSettings())})`,
      [id],
    );
  }
  res.json({ ok: true });
}));

adminRouter.post('/campaigns/:id/requeue', perm('campaigns.run'), wrap(async (req, res) => {
  const id = idParam(req);
  const kinds = (Array.isArray(req.body?.statuses) ? req.body.statuses : ['failed'])
    .filter((k) => ['failed', 'unconfirmed'].includes(k));
  if (!kinds.length) throw new HttpError(400, 'Pilih status yang diantrekan ulang');
  const r = await pool.query(
    `update targets set status = 'pending', claimed_by = null, claimed_at = null, attempts = 0, fail_reason = null
     where campaign_id = $1 and status = any($2::text[])`,
    [id, kinds],
  );
  res.json({ requeued: r.rowCount });
}));

// Gambar kampanye (opsional). Body: { data: base64 atau data URL, mime }.
adminRouter.put('/campaigns/:id/image', perm('campaigns.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  await assertEditable(id);
  const img = decodeImage(req.body?.data, req.body?.mime);
  const { rowCount } = await pool.query('select 1 from campaigns where id = $1', [id]);
  if (!rowCount) throw new HttpError(404, 'Kampanye tidak ditemukan');
  // Ganti semua gambar dengan satu gambar ini.
  await tx(async (c) => {
    await c.query('delete from campaign_images where campaign_id = $1', [id]);
    await c.query(
      'insert into campaign_images (campaign_id, mime, data, size, sha256) values ($1, $2, $3, $4, $5)',
      [id, img.mime, img.buffer, img.buffer.length, img.sha256],
    );
  });
  await pool.query('update campaigns set updated_at = now() where id = $1', [id]);
  res.json({ image_sha: img.sha256, size: img.buffer.length });
}));

adminRouter.delete('/campaigns/:id/image', perm('campaigns.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  await assertEditable(id);
  await pool.query('delete from campaign_images where campaign_id = $1', [id]);
  res.json({ ok: true });
}));

// Beberapa gambar per kampanye (maks 5); tiap pesan memakai salah satu secara acak.
adminRouter.post('/campaigns/:id/images', perm('campaigns.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  await assertEditable(id);
  const img = decodeImage(req.body?.data, req.body?.mime);
  const out = await tx(async (c) => {
    const { rowCount } = await c.query('select 1 from campaigns where id = $1 for update', [id]);
    if (!rowCount) throw new HttpError(404, 'Kampanye tidak ditemukan');
    const { rows } = await c.query('select count(*)::int as n from campaign_images where campaign_id = $1', [id]);
    const ins = await c.query(
      `insert into campaign_images (campaign_id, mime, data, size, sha256) values ($1, $2, $3, $4, $5)
       on conflict (campaign_id, sha256) do nothing returning id`,
      [id, img.mime, img.buffer, img.buffer.length, img.sha256],
    );
    if (ins.rowCount && rows[0].n >= MAX_IMAGES) throw new HttpError(400, `Maksimal ${MAX_IMAGES} gambar per kampanye`);
    await c.query('update campaigns set updated_at = now() where id = $1', [id]);
    return { id: ins.rows[0]?.id ?? null, sha: img.sha256, duplicate: !ins.rowCount };
  });
  res.json(out);
}));

adminRouter.delete('/campaigns/:id/images/:imageId', perm('campaigns.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  await assertEditable(id);
  await pool.query('delete from campaign_images where campaign_id = $1 and id = $2', [id, Number(req.params.imageId)]);
  res.json({ ok: true });
}));

adminRouter.delete('/campaigns/:id', perm('campaigns.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  const { rows: st } = await pool.query('select status from campaigns where id = $1', [id]);
  if (st[0]?.status === 'system') throw new HttpError(404, 'Kampanye tidak ditemukan');
  if (st[0]?.status === 'completed') throw new HttpError(409, 'Kampanye yang sudah selesai tidak bisa dihapus (riwayat & laporan tetap tersimpan).');
  const { rows } = await pool.query(
    `select exists (select 1 from reward_ledger r join targets t on t.id = r.target_id where t.campaign_id = $1) as paid`,
    [id],
  );
  if (rows[0].paid) throw new HttpError(409, 'Kampanye sudah memberi reward; jeda saja, jangan dihapus');
  const r = await pool.query('delete from campaigns where id = $1', [id]);
  if (!r.rowCount) throw new HttpError(404, 'Kampanye tidak ditemukan');
  res.json({ ok: true });
}));

adminRouter.get('/campaigns/:id/targets', perm('page.campaigns'), wrap(async (req, res) => {
  const id = idParam(req);
  const status = String(req.query.status || '');
  const { rows } = await pool.query(
    `select t.id, t.phone, t.status, t.attempts, t.sent_at, t.delivered_at, t.fail_reason, u.username
     from targets t left join users u on u.id = t.claimed_by
     where t.campaign_id = $1 and ($2 = '' or t.status = $2)
     order by t.id limit 500`,
    [id, status],
  );
  res.json({ items: rows });
}));

// ---------- Pengguna ----------
const ROLES = ['blaster', 'admin', 'superadmin'];

/** Admin biasa hanya boleh mengelola akun blaster; super admin boleh semua akun. */
async function loadTarget(req) {
  const id = idParam(req);
  const { rows } = await pool.query('select id, role from users where id = $1', [id]);
  if (!rows[0]) throw new HttpError(404, 'Akun tidak ditemukan');
  if (req.user.role !== 'superadmin' && isStaff(rows[0].role)) {
    throw new HttpError(403, 'Hanya super admin yang bisa mengubah akun admin');
  }
  // Sesama super admin saling terlindungi (akun sendiri tetap boleh reset sandi).
  if (rows[0].role === 'superadmin' && rows[0].id !== req.user.id) {
    throw new HttpError(403, 'Super admin tidak bisa mengubah akun super admin lain');
  }
  return rows[0];
}

adminRouter.post('/users', perm('users.create'), wrap(async (req, res) => {
  const { username, password } = validateCredentials(req.body?.username, req.body?.password);
  const role = req.body?.role || 'blaster';
  if (!ROLES.includes(role)) throw new HttpError(400, 'Peran tidak dikenal');
  if (role !== 'blaster' && req.user.role !== 'superadmin') {
    throw new HttpError(403, 'Hanya super admin yang bisa membuat akun admin');
  }
  try {
    const { rows } = await pool.query(
      `insert into users (username, password_hash, role) values ($1, $2, $3) returning id, username, role, active`,
      [username, await hashPassword(password), role],
    );
    res.status(201).json({ user: rows[0] });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'Username sudah dipakai');
    throw err;
  }
}));

// Blacklist / buka blacklist (hak users.block) dan reset kata sandi (hak users.reset_password).
adminRouter.patch('/users/:id', wrap(async (req, res) => {
  const body = req.body ?? {};
  const deny = (k, l) => { if (!can(req.user, k)) throw new HttpError(403, `Anda tidak punya hak akses: ${l}. Hubungi super admin.`); };
  if (body.blacklist !== undefined) deny('users.block', 'Blacklist / buka blacklist');
  if (body.password) deny('users.reset_password', 'Reset kata sandi');
  if (body.blacklist === undefined && !body.password) throw new HttpError(400, 'Tidak ada perubahan');
  const target = await loadTarget(req);
  if (body.blacklist !== undefined) {
    if (target.id === req.user.id) throw new HttpError(400, 'Tidak bisa mem-blacklist akun sendiri');
    if (body.blacklist) {
      const reason = String(body.reason ?? '').trim().slice(0, 200) || null;
      await tx(async (c) => {
        await c.query(
          `update users set active = false, blacklist_reason = $2, blacklisted_at = now(), blacklisted_by = $3
           where id = $1`,
          [target.id, reason, req.user.id],
        );
        // Nomor yang sedang dikerjakan akun ini kembali ke antrean.
        await c.query(
          `update targets set status = 'pending', claimed_by = null, claimed_at = null
           where claimed_by = $1 and status = 'claimed'`,
          [target.id],
        );
      });
    } else {
      await pool.query(
        `update users set active = true, blacklist_reason = null, blacklisted_at = null, blacklisted_by = null
         where id = $1`,
        [target.id],
      );
    }
  }
  if (body.password) {
    const { password } = validateCredentials('placeholder', body.password);
    await pool.query('update users set password_hash = $2 where id = $1', [target.id, await hashPassword(password)]);
  }
  res.json({ ok: true });
}));

// ---------- Rekap penarikan per admin (hak wd.recap; input dana khusus super admin) ----------
// Rentang waktu WIB: `from`/`to` = YYYY-MM-DD atau YYYY-MM-DDTHH:MM. Menit akhir ikut dihitung (s/d 15:59 = sampai 15:59:59),
// tanggal saja = seharian. `daily=1` + `tf`/`tt` (HH:MM) = jam yang sama di setiap hari (inklusif).
const RE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const RE_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const RE_TM = /^\d{2}:\d{2}$/;
function recapRange(q, col, vals) {
  const where = [];
  const from = String(q.from || '');
  const to = String(q.to || '');
  if (RE_DT.test(from) || RE_DAY.test(from)) { vals.push(from); where.push(`${col} >= ($${vals.length}::timestamp at time zone 'Asia/Jakarta')`); }
  if (RE_DT.test(to)) { vals.push(to); where.push(`${col} < (($${vals.length}::timestamp + interval '1 minute') at time zone 'Asia/Jakarta')`); }
  else if (RE_DAY.test(to)) { vals.push(to); where.push(`${col} < (($${vals.length}::date + 1)::timestamp at time zone 'Asia/Jakarta')`); }
  const tf = String(q.tf || '');
  const tt = String(q.tt || '');
  if (q.daily === '1' && RE_TM.test(tf) && RE_TM.test(tt) && tf !== tt) {
    vals.push(tf, tt);
    const t = `to_char(${col} at time zone 'Asia/Jakarta', 'HH24:MI')`;
    const [x, y] = [`$${vals.length - 1}::text`, `$${vals.length}::text`];
    // Shift melewati tengah malam (mis. 22:00-05:59).
    where.push(tf < tt ? `(${t} >= ${x} and ${t} <= ${y})` : `(${t} >= ${x} or ${t} <= ${y})`);
  }
  const end = RE_DT.test(to) ? { v: to, sql: `(($X::timestamp + interval '1 minute') at time zone 'Asia/Jakarta')` }
    : RE_DAY.test(to) ? { v: to, sql: `(($X::date + 1)::timestamp at time zone 'Asia/Jakarta')` } : null;
  return { where, end };
}

adminRouter.get('/withdrawals-recap', perm('wd.recap'), wrap(async (req, res) => {
  const q = req.query;
  const vals = [];
  const { where: rw, end } = recapRange(q, 'w.processed_at', vals);
  const where = [`w.status in ('approved', 'rejected')`, 'w.processed_at is not null', ...rw];
  const adminId = Number(q.admin) || null;
  if (adminId) { vals.push(adminId); where.push(`w.processed_by = $${vals.length}`); }
  const wh = where.join(' and ');
  const { rows: admins } = await pool.query(`
    select w.processed_by as admin_id, coalesce(a.username, '(tidak tercatat)') as admin_name, a.role as admin_role,
      count(*) filter (where w.status = 'approved')::int as approved_count,
      count(distinct w.user_id) filter (where w.status = 'approved')::int as approved_users,
      count(distinct w.user_id)::int as served_users,
      coalesce(sum(w.amount) filter (where w.status = 'approved'), 0)::numeric as approved_amount,
      coalesce(sum(w.amount - coalesce(w.fee, 0)) filter (where w.status = 'approved'), 0)::numeric as approved_net,
      coalesce(sum(w.amount - coalesce(w.fee, 0)) filter (where w.status = 'approved' and w.usdt_network is null), 0)::numeric as approved_net_idr,
      coalesce(sum(w.amount - coalesce(w.fee, 0)) filter (where w.status = 'approved' and w.usdt_network is not null), 0)::numeric as approved_net_usdt_rp,
      coalesce(sum(w.usdt_amount) filter (where w.status = 'approved' and w.usdt_network is not null), 0)::numeric as approved_usdt,
      count(*) filter (where w.status = 'rejected')::int as rejected_count,
      coalesce(sum(w.amount) filter (where w.status = 'rejected'), 0)::numeric as rejected_amount,
      min(w.processed_at) as first_at, max(w.processed_at) as last_at,
      round(avg(extract(epoch from (w.processed_at - w.created_at))) / 60)::int as avg_wait_min
    from withdrawals w left join users a on a.id = w.processed_by
    where ${wh} group by w.processed_by, a.username, a.role order by approved_net desc, approved_count desc`, vals);

  // Per jam (WIB) per admin.
  const { rows: hours } = await pool.query(`
    select w.processed_by as admin_id, to_char(date_trunc('hour', w.processed_at at time zone 'Asia/Jakarta'), 'YYYY-MM-DD"T"HH24:00') as hour,
      count(*) filter (where w.status = 'approved')::int as approved_count,
      count(distinct w.user_id) filter (where w.status = 'approved')::int as users,
      coalesce(sum(w.amount - coalesce(w.fee, 0)) filter (where w.status = 'approved'), 0)::numeric as net,
      count(*) filter (where w.status = 'rejected')::int as rejected_count
    from withdrawals w where ${wh} group by 1, 2 order by 2`, vals);

  // Rincian (maks 300 per admin).
  const { rows: items } = await pool.query(`
    select * from (
      select w.id, w.processed_by as admin_id, w.created_at, w.processed_at, w.status, w.amount, w.fee, w.method, w.usdt_network, w.usdt_amount, w.note,
        u.username as worker, row_number() over (partition by w.processed_by order by w.processed_at desc) as rn
      from withdrawals w join users u on u.id = w.user_id where ${wh}) x
    where rn <= 300 order by processed_at desc`, vals);

  // Dana dari owner: di periode ini, dan kumulatif s/d akhir periode (untuk sisa dana berjalan).
  const fv = [];
  const { where: fw } = recapRange(q, 'f.funded_at', fv);
  const { rows: fundsIn } = await pool.query(`
    select f.admin_id, coalesce(sum(f.amount), 0)::numeric as amount, count(*)::int as n
    from admin_funds f where f.deleted_at is null ${fw.length ? `and ${fw.join(' and ')}` : ''} group by f.admin_id`, fv);
  const cv = [];
  const endF = end ? (cv.push(end.v), end.sql.replace('$X', '$1')) : 'now()';
  const { rows: cum } = await pool.query(`
    select id as admin_id,
      coalesce((select sum(amount) from admin_funds f where f.admin_id = u.id and f.deleted_at is null and f.funded_at < ${endF}), 0)::numeric as funds,
      coalesce((select sum(amount - coalesce(fee, 0)) from withdrawals w where w.processed_by = u.id and w.status = 'approved' and w.processed_at < ${endF}), 0)::numeric as paid
    from users u where u.role in ('admin', 'superadmin')`, cv);
  const { rows: funds } = await pool.query(`
    select f.id, f.admin_id, f.amount, f.note, f.funded_at, b.username as created_by
    from admin_funds f left join users b on b.id = f.created_by
    where f.deleted_at is null ${fw.length ? `and ${fw.join(' and ')}` : ''} order by f.funded_at desc limit 500`, fv);
  const { rows: staff } = await pool.query(`select id, username, role from users where role in ('admin', 'superadmin') order by role desc, lower(username)`);

  const group = (list) => list.reduce((m, x) => { const k = String(x.admin_id); (m[k] ||= []).push(x); return m; }, {});
  const H = group(hours); const I = group(items); const F = group(funds);
  const FI = Object.fromEntries(fundsIn.map((x) => [String(x.admin_id), x]));
  const C = Object.fromEntries(cum.map((x) => [String(x.admin_id), x]));
  // Admin yang menerima dana tapi belum memproses apa pun tetap ditampilkan.
  const ids = new Set(admins.map((a) => String(a.admin_id)));
  for (const f of fundsIn) {
    if (ids.has(String(f.admin_id)) || (adminId && Number(f.admin_id) !== adminId)) continue;
    const st = staff.find((x) => String(x.id) === String(f.admin_id));
    admins.push({ admin_id: f.admin_id, admin_name: st?.username || '?', admin_role: st?.role, approved_count: 0, approved_users: 0, served_users: 0,
      approved_amount: 0, approved_net: 0, approved_net_idr: 0, approved_net_usdt_rp: 0, approved_usdt: 0, rejected_count: 0, rejected_amount: 0,
      first_at: null, last_at: null, avg_wait_min: null });
  }
  const out = admins.map((a) => {
    const k = String(a.admin_id);
    const fin = Number(FI[k]?.amount || 0);
    const c = C[k];
    return {
      ...a, items: I[k] || [], hours: H[k] || [], funds: F[k] || [],
      funds_in: fin, funds_count: FI[k]?.n || 0, diff: fin - Number(a.approved_net),
      cum_funds: c ? Number(c.funds) : 0, cum_paid: c ? Number(c.paid) : 0, cum_diff: c ? Number(c.funds) - Number(c.paid) : 0,
    };
  });
  const sum = (k) => out.reduce((acc, r) => acc + Number(r[k] || 0), 0);
  res.json({
    from: q.from || null, to: q.to || null, staff,
    admins: out,
    totals: {
      approved_count: sum('approved_count'), approved_amount: sum('approved_amount'), approved_net: sum('approved_net'),
      approved_usdt: sum('approved_usdt'), rejected_count: sum('rejected_count'), rejected_amount: sum('rejected_amount'),
      served_users: sum('served_users'), funds_in: sum('funds_in'), diff: sum('diff'),
    },
  });
}));

/** Owner / super admin mencatat dana yang ditransfer ke admin penarikan (negatif = dana ditarik kembali). */
adminRouter.post('/admin-funds', requireSuperAdmin, wrap(async (req, res) => {
  const adminId = Number(req.body?.admin_id);
  const amount = Math.round(Number(req.body?.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1e11) throw new HttpError(400, 'Nominal dana tidak valid');
  const { rows: a } = await pool.query(`select id from users where id = $1 and role in ('admin', 'superadmin')`, [adminId]);
  if (!a[0]) throw new HttpError(400, 'Pilih admin penerima dana');
  const at = String(req.body?.funded_at || '');
  const { rows } = await pool.query(
    `insert into admin_funds (admin_id, amount, note, funded_at, created_by)
     values ($1, $2, $3, coalesce(($4::text)::timestamp at time zone 'Asia/Jakarta', now()), $5) returning id`,
    [adminId, amount, String(req.body?.note ?? '').trim().slice(0, 200) || null, RE_DT.test(at) ? at : null, req.user.id],
  );
  res.status(201).json({ id: rows[0].id });
}));
adminRouter.delete('/admin-funds/:id', requireSuperAdmin, wrap(async (req, res) => {
  const { rowCount } = await pool.query(
    `update admin_funds set deleted_at = now(), deleted_by = $2 where id = $1 and deleted_at is null`, [idParam(req), req.user.id],
  );
  if (!rowCount) throw new HttpError(404, 'Catatan dana tidak ditemukan');
  res.json({ ok: true });
}));

// ---------- Notifikasi ke aplikasi blaster (khusus super admin) ----------
adminRouter.get('/push', requireSuperAdmin, wrap(async (_req, res) => {
  const { rows } = await pool.query(`
    select p.*, u.username, c.username as created_by_name, p.send_at > now() as scheduled
    from push_notifications p left join users u on u.id = p.user_id left join users c on c.id = p.created_by
    order by p.send_at desc limit 60`);
  const { rows: rc } = await pool.query(`select count(*)::int as n from users where role = 'blaster' and active`);
  res.json({ items: rows, recipients: rc[0].n });
}));
adminRouter.post('/push', requireSuperAdmin, wrap(async (req, res) => {
  const title = String(req.body?.title ?? '').replace(/\s+/g, ' ').trim();
  const body = String(req.body?.body ?? '').trim();
  if (!title || title.length > 80) throw new HttpError(400, 'Judul wajib (maks 80 karakter)');
  if (!body || body.length > 300) throw new HttpError(400, 'Pesan wajib (maks 300 karakter)');
  let link = String(req.body?.link ?? '').trim();
  if (link) {
    if (link.length > 300) throw new HttpError(400, 'Link terlalu panjang (maks 300 karakter)');
    if (!/^https?:\/\/\S+$/i.test(link)) throw new HttpError(400, 'Link harus diawali http:// atau https://');
  } else {
    link = null;
  }
  let userId = null;
  const uname = String(req.body?.username ?? '').trim();
  if (uname) {
    const { rows } = await pool.query(`select id from users where lower(username) = lower($1) and role = 'blaster'`, [uname]);
    if (!rows[0]) throw new HttpError(404, `Blaster "${uname}" tidak ditemukan`);
    userId = rows[0].id;
  }
  let sendAt = null;
  if (req.body?.send_at) {
    sendAt = new Date(req.body.send_at);
    if (Number.isNaN(sendAt.getTime())) throw new HttpError(400, 'Waktu kirim tidak valid');
    if (sendAt.getTime() > Date.now() + 90 * 86400_000) throw new HttpError(400, 'Jadwal maksimal 90 hari ke depan');
    if (sendAt.getTime() < Date.now()) sendAt = null;
  }
  res.status(201).json({ item: await queuePush({ title, body, link, userId, sendAt, source: 'manual', createdBy: req.user.id }) });
}));
// Push instan (FCM): status kunci, simpan kunci service account, kirim uji.
adminRouter.get('/push-config', requireSuperAdmin, wrap(async (_req, res) => {
  const { account, source } = await loadAccount();
  const { rows } = await pool.query(
    `select count(*)::int as tokens, count(distinct user_id)::int as users from push_tokens p join users u on u.id = p.user_id where u.active`,
  );
  res.json({ configured: !!account, source, project_id: account?.project_id ?? null, client_email: account?.client_email ?? null, ...rows[0] });
}));
adminRouter.put('/push-config', requireSuperAdmin, wrap(async (req, res) => {
  const raw = String(req.body?.service_account ?? '').trim();
  if (!raw) {
    await pool.query(`delete from app_secrets where key = 'fcm_service_account'`);
  } else {
    const sa = parseServiceAccount(raw);
    if (!sa) throw new HttpError(400, 'Bukan file kunci service account Firebase yang sah (JSON berisi project_id, client_email, private_key)');
    await pool.query(
      `insert into app_secrets (key, value, updated_by) values ('fcm_service_account', $1, $2)
       on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
      [JSON.stringify(sa), req.user.id],
    );
  }
  clearAccountCache();
  res.json({ ok: true });
}));
adminRouter.post('/push-test', requireSuperAdmin, wrap(async (req, res) => {
  let userId = null;
  const uname = String(req.body?.username ?? '').trim();
  if (uname) {
    const { rows } = await pool.query(`select id from users where lower(username) = lower($1) and role = 'blaster'`, [uname]);
    if (!rows[0]) throw new HttpError(404, `Blaster "${uname}" tidak ditemukan`);
    userId = rows[0].id;
  }
  const r = await pushTo(userId, () => ({ id: `test${Date.now()}`, type: 'test', title: 'APRO BC', body: 'Tes notifikasi push instan ✅' }));
  if (r.error && !r.sent) throw new HttpError(400, `Push gagal: ${r.error}`);
  res.json(r);
}));
adminRouter.delete('/push/:id', requireSuperAdmin, wrap(async (req, res) => {
  const r = await pool.query('delete from push_notifications where id = $1 and send_at > now()', [idParam(req)]);
  if (!r.rowCount) throw new HttpError(409, 'Hanya notifikasi terjadwal yang belum terkirim yang bisa dibatalkan');
  res.json({ ok: true });
}));

// Reset akun Telegram tertaut blaster (mis. akun Telegram lama hilang / ganti HP): khusus super admin.
// Kunci sidik jari ikut dihapus agar blaster bisa menghubungkan Telegram & sidik jari baru.
adminRouter.delete('/users/:id/telegram', perm('users.reset_telegram'), wrap(async (req, res) => {
  const target = await loadTarget(req);
  const r = await tx(async (c) => {
    const tg = await c.query('delete from telegram_links where user_id = $1', [target.id]);
    await c.query('delete from bio_keys where user_id = $1', [target.id]);
    return tg;
  });
  res.json({ ok: true, removed: r.rowCount > 0 });
}));

// Angkat / turunkan peran: blaster <-> admin <-> super admin (maks 2, dijaga trigger database).
adminRouter.post('/users/:id/role', requireSuperAdmin, wrap(async (req, res) => {
  const id = idParam(req);
  const role = req.body?.role;
  if (!ROLES.includes(role)) throw new HttpError(400, 'Peran tidak dikenal');
  if (id === req.user.id) throw new HttpError(400, 'Tidak bisa mengubah peran akun sendiri');
  // Peran super admin lain tidak bisa diturunkan (dicek di dalam update agar atomik).
  const { rows } = await pool.query(
    `update users set role = $2 where id = $1 and role <> 'superadmin'
     returning id, username, role`, [id, role],
  );
  if (!rows[0]) {
    const { rowCount } = await pool.query('select 1 from users where id = $1', [id]);
    if (rowCount) throw new HttpError(403, 'Super admin tidak bisa mengubah peran super admin lain');
  }
  if (!rows[0]) throw new HttpError(404, 'Akun tidak ditemukan');
  res.json({ user: rows[0] });
}));

// ---------- Hak akses admin (khusus super admin) ----------
adminRouter.get('/permissions', requireSuperAdmin, wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `select u.id, u.username, u.active, u.permissions, u.perms_updated_at, b.username as perms_updated_by, u.last_seen_at
     from users u left join users b on b.id = u.perms_updated_by
     where u.role = 'admin' order by lower(u.username)`,
  );
  res.json({
    defs: PERMISSIONS.map(([key, group, label, hint, legacy]) => ({ key, group, label, hint, legacy })),
    groups: PERMISSION_GROUPS.map(([id, label]) => ({ id, label })),
    presets: PERMISSION_PRESETS.map(([id, label, keys]) => ({ id, label, keys })),
    admins: rows.map((r) => ({
      id: r.id, username: r.username, active: r.active, last_seen_at: r.last_seen_at,
      configured: Array.isArray(r.permissions), permissions: Array.isArray(r.permissions) ? sanitizePerms(r.permissions) : LEGACY_PERMS,
      updated_at: r.perms_updated_at, updated_by: r.perms_updated_by,
    })),
  });
}));
/** Simpan hak admin. `reset: true` kembali ke hak bawaan admin. */
adminRouter.put('/permissions/:id', requireSuperAdmin, wrap(async (req, res) => {
  const reset = !!req.body?.reset;
  const perms = reset ? null : JSON.stringify(sanitizePerms(req.body?.permissions));
  const { rows } = await pool.query(
    `update users set permissions = $2::jsonb, perms_updated_at = now(), perms_updated_by = $3
     where id = $1 and role = 'admin' returning id`, [idParam(req), perms, req.user.id],
  );
  if (!rows[0]) throw new HttpError(404, 'Admin tidak ditemukan (hak akses hanya untuk admin biasa)');
  res.json({ ok: true });
}));

// ---------- Telegram ----------
adminRouter.post('/telegram/test', requireSuperAdmin, wrap(async (_req, res) => {
  const s = await getSettings();
  let bot;
  try { bot = await botUsername(s.telegram_bot_token); } catch (e) { throw new HttpError(400, `Token bot ditolak Telegram: ${e.message}`); }
  if (s.payout_channel_chat_id) {
    try {
      await callTelegram(s.telegram_bot_token, 'sendMessage', { chat_id: s.payout_channel_chat_id, text: '🔔 Pesan uji dari APRO BC. Channel pembayaran siap.' });
    } catch (e) { throw new HttpError(400, `Bot @${bot} tidak bisa mengirim ke channel (jadikan bot admin channel): ${e.message}`); }
  }
  res.json({ ok: true, bot_username: bot, channel: !!s.payout_channel_chat_id });
}));

// ---------- Penarikan ----------
const CLAIM_LIVE = `claimed_by is not null and claimed_at > now() - make_interval(mins => ${WD_CLAIM_TTL_MIN})`;

/** "Proses": kunci penarikan untuk admin ini. Gagal bila sedang dikunci admin lain. */
adminRouter.post('/withdrawals/:id/claim', perm('wd.process'), wrap(async (req, res) => {
  const id = idParam(req);
  const { rows } = await pool.query(
    `update withdrawals set claimed_by = $2, claimed_at = now()
     where id = $1 and status = 'pending' and (claimed_by = $2 or not (${CLAIM_LIVE}))
     returning *`,
    [id, req.user.id],
  );
  if (!rows[0]) {
    const { rows: cur } = await pool.query(
      `select w.status, u.username from withdrawals w left join users u on u.id = w.claimed_by where w.id = $1`, [id],
    );
    if (!cur[0] || cur[0].status !== 'pending') throw new HttpError(409, 'Penarikan ini sudah diproses');
    throw new HttpError(409, `Sedang diproses oleh admin ${cur[0].username || 'lain'}`);
  }
  const [number, holder] = String(rows[0].account).split(' a.n. ');
  res.json({ withdrawal: { ...rows[0], account_number: number, account_name: holder || '', claimed_by_me: true } });
}));

/** Perpanjang kunci selama pop up Proses terbuka. */
adminRouter.post('/withdrawals/:id/touch', perm('wd.process'), wrap(async (req, res) => {
  const { rowCount } = await pool.query(
    `update withdrawals set claimed_at = now() where id = $1 and status = 'pending' and claimed_by = $2`, [idParam(req), req.user.id],
  );
  if (!rowCount) throw new HttpError(409, 'Kunci proses sudah lepas');
  res.json({ ok: true });
}));

/** Lepas kunci: pemilik kunci, atau super admin (melepas paksa kunci admin lain). */
adminRouter.post('/withdrawals/:id/release', perm('wd.process'), wrap(async (req, res) => {
  const superAdmin = req.user.role === 'superadmin';
  const { rowCount } = await pool.query(
    `update withdrawals set claimed_by = null, claimed_at = null
     where id = $1 and status = 'pending' and (claimed_by = $2 or $3::boolean)`,
    [idParam(req), req.user.id, superAdmin],
  );
  if (!rowCount) throw new HttpError(409, 'Tidak bisa melepas: kunci milik admin lain');
  res.json({ ok: true });
}));

adminRouter.post('/withdrawals/:id', perm('wd.process'), wrap(async (req, res) => {
  const id = idParam(req);
  const status = req.body?.status;
  if (!['approved', 'rejected'].includes(status)) throw new HttpError(400, 'Status harus approved atau rejected');
  const note = req.body?.note ? String(req.body.note).slice(0, 200) : null;
  const { rows: cur } = await pool.query('select * from withdrawals where id = $1', [id]);
  const w = cur[0];
  if (!w || w.status !== 'pending') throw new HttpError(409, 'Penarikan tidak ditemukan atau sudah diproses');
  // Hanya admin yang memegang kunci "Proses" yang boleh membayar / menolak (mencegah transfer ganda).
  if (Number(w.claimed_by) !== Number(req.user.id)) {
    throw new HttpError(409, 'Tekan "Proses" dulu. Penarikan hanya bisa dibayar / ditolak oleh admin yang memprosesnya.');
  }

  let txid = null;
  if (status === 'approved' && w.usdt_network) {
    // USDT on-chain wajib TxID yang lolos verifikasi; Binance Pay cukup Order ID (opsional).
    const s = await getSettings();
    const raw = String(req.body?.txid ?? '').trim();
    if (isOnchain(w.usdt_network) || raw) {
      if (!raw) throw new HttpError(400, `Isi TxID transfer ${LABEL[w.usdt_network]}`);
      if (isOnchain(w.usdt_network) && s.usdt_verify_required) {
        const v = await verifyTransfer(w.usdt_network, raw, w.account, Number(w.usdt_amount), s);
        if (!v.ok) throw new HttpError(400, v.reason);
        txid = v.txid;
      } else {
        txid = normalizeTxid(w.usdt_network, raw);
        if (!txid) throw new HttpError(400, `Format ${w.usdt_network === 'binance' ? 'Order ID' : 'TxID'} tidak valid`);
      }
    }
  }
  try {
    const { rows } = await pool.query(
      `update withdrawals set status = $2, note = $3, txid = $4, processed_at = now(), processed_by = $5,
         claimed_by = null, claimed_at = null
       where id = $1 and status = 'pending' and claimed_by = $5 returning *`,
      [id, status, note, txid, req.user.id],
    );
    if (!rows[0]) throw new HttpError(409, 'Penarikan tidak ditemukan atau sudah diproses');
    if (status === 'approved') {
      const { rows: u } = await pool.query('select username from users where id = $1', [rows[0].user_id]);
      postPayout(rows[0], u[0]?.username); // tidak ditunggu; gagal kirim tidak memengaruhi penarikan
    }
    res.json({ withdrawal: rows[0] });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'TxID ini sudah dipakai untuk penarikan lain');
    throw err;
  }
}));

// ---------- Pengaturan ----------
adminRouter.get('/settings', requireSuperAdmin, wrap(async (_req, res) => {
  res.json({ settings: await getSettings() });
}));

// Foto profil WhatsApp blaster (dipasang aplikasi sebelum blast bila "Ganti profil" aktif).
adminRouter.put('/settings/profile-photo', requireSuperAdmin, wrap(async (req, res) => {
  const img = decodeImage(req.body?.data, req.body?.mime);
  await pool.query(
    `insert into app_media (sha256, mime, data, size) values ($1, $2, $3, $4) on conflict (sha256) do nothing`,
    [img.sha256, img.mime, img.buffer, img.buffer.length],
  );
  res.json({ settings: await saveSettings({ profile_photo_sha: img.sha256, profile_photo_mime: img.mime }) });
}));

adminRouter.delete('/settings/profile-photo', requireSuperAdmin, wrap(async (_req, res) => {
  res.json({ settings: await saveSettings({ profile_photo_sha: '', profile_photo_mime: '' }) });
}));

adminRouter.put('/settings', requireSuperAdmin, wrap(async (req, res) => {
  const b = req.body ?? {};
  const merged = { ...(await getSettings()), ...b };
  const s = normalizeSettings(merged);
  if (s.usdt_enabled && !s.usdt_networks.length) throw new HttpError(400, 'Pilih minimal satu jaringan USDT / Binance Pay agar tampil di aplikasi blaster');
  if (s.support_telegram && !/^[A-Za-z0-9_]{4,32}$/.test(s.support_telegram)) throw new HttpError(400, 'Username Telegram official tidak valid (contoh: aprobc_official)');
  if (s.telegram_bot_token && !/^\d{5,15}:[A-Za-z0-9_-]{30,}$/.test(s.telegram_bot_token)) throw new HttpError(400, 'Token bot Telegram tidak valid (dari @BotFather, contoh 123456:ABC...)');
  if (s.payout_channel_chat_id && !/^(-100\d{5,20}|-?\d{5,20}|@[A-Za-z][A-Za-z0-9_]{3,31})$/.test(s.payout_channel_chat_id)) throw new HttpError(400, 'ID channel tidak valid. Contoh: -1001234567890 atau @namachannel');
  if (s.payout_channel_link && !/^https:\/\/t\.me\/[A-Za-z0-9_+\/-]{2,}$/.test(s.payout_channel_link)) throw new HttpError(400, 'Tautan channel harus berbentuk https://t.me/...');
  if ((s.payout_channel_enabled || s.payout_channel_require_join) && (!s.payout_channel_chat_id || !s.telegram_bot_token)) throw new HttpError(400, 'Isi token bot dan ID channel sebelum menyalakan channel pembayaran');
  if (s.payout_channel_require_join && !s.payout_channel_link && !s.payout_channel_chat_id.startsWith('@')) throw new HttpError(400, 'Isi tautan channel (https://t.me/...) agar worker bisa join');
  res.json({ settings: await saveSettings(b) });
}));

// ---------- Bank & e-wallet penarikan (super admin) ----------
adminRouter.get('/payout-providers', requireSuperAdmin, wrap(async (_req, res) => {
  res.json({ items: await listProviders({ activeOnly: false }) });
}));

adminRouter.put('/payout-providers', requireSuperAdmin, wrap(async (req, res) => {
  res.json({ items: await saveProviders(req.body?.items) });
}));

// ---------- Rilis APK (super admin) ----------
adminRouter.get('/app-release', requireSuperAdmin, wrap(async (_req, res) => {
  res.json({ release: await latestRelease() });
}));

adminRouter.put('/app-release', requireSuperAdmin, wrap(async (req, res) => {
  const release = await uploadRelease(req.user.id, req.body ?? {});
  // Notifikasi update ke semua blaster (versi + catatan rilis). Gagal antre tidak menggagalkan unggah.
  await onAppRelease(release).catch((e) => console.error('[push update]', e.message));
  res.json({ release });
}));

adminRouter.patch('/app-release', requireSuperAdmin, wrap(async (req, res) => {
  const r = await latestRelease();
  if (!r) throw new HttpError(404, 'Belum ada APK');
  const notes = req.body?.notes !== undefined ? String(req.body.notes).trim().slice(0, 2000) || null : r.notes;
  const force = req.body?.force_update !== undefined ? !!req.body.force_update : r.force_update;
  await pool.query('update app_releases set notes = $2, force_update = $3 where id = $1', [r.id, notes, force]);
  res.json({ release: await latestRelease() });
}));

// ---------- Rilis aplikasi PC / installer Windows (super admin) ----------
adminRouter.get('/pc-release', requireSuperAdmin, wrap(async (_req, res) => {
  res.json({ release: await latestPcRelease() });
}));

adminRouter.put('/pc-release', requireSuperAdmin, wrap(async (req, res) => {
  res.json({ release: await uploadPcRelease(req.user.id, req.body, req.query) });
}));

adminRouter.patch('/pc-release', requireSuperAdmin, wrap(async (req, res) => {
  res.json({ release: await updatePcReleaseMeta(req.body) });
}));

// ---------- Nomor pantau (anti kecurangan) & catatan kecurangan (super admin) ----------
/** Nomor untuk kode pairing (opsional; kosong = QR). */
function pairPhone(raw) {
  if (!String(raw ?? '').trim()) return null;
  const p = normalizeOwnPhone(raw);
  if (!p) throw new HttpError(400, 'Nomor WhatsApp tidak valid');
  return p;
}
const pickSeedSettings = (s) => ({
  seed_enabled: s.seed_enabled, seed_rate: s.seed_rate, seed_window_minutes: s.seed_window_minutes, seed_action: s.seed_action,
  seed_fail_threshold: s.seed_fail_threshold, pattern_check: s.pattern_check, read_all_count: s.read_all_count, read_all_scope: s.read_all_scope, reward_hold_hours: s.reward_hold_hours,
  seed_trust_after: s.seed_trust_after, seed_trust_days: s.seed_trust_days, fraud_revert: s.fraud_revert, fraud_revert_days: s.fraud_revert_days,
  seed_dummy: s.seed_dummy, seed_dummy_pool: s.seed_dummy_pool,
});
adminRouter.get('/seeds', perm('page.seeds'), wrap(async (req, res) => {
  const s = await getSettings();
  res.json({
    items: await listSeeds(), dummy_summary: await dummySummary(),
    settings: req.user.role === 'superadmin' ? pickSeedSettings(s) : { seed_enabled: s.seed_enabled, seed_rate: s.seed_rate, seed_dummy: s.seed_dummy, seed_dummy_pool: s.seed_dummy_pool },
  });
}));
/** Nomor jebakan tambahan dari admin (dicek dulu tidak terdaftar sebelum dipakai). */
adminRouter.post('/seeds/dummies', perm('seeds.manage'), wrap(async (req, res) => {
  const added = await addDummies(req.body?.phones);
  const m = await maintainDummies();
  res.status(201).json({ ...m, added });
}));
adminRouter.get('/seeds/dummies', perm('page.seeds'), wrap(async (_req, res) => {
  res.json({ items: await listDummies() });
}));
/** Isi / cek stok nomor jebakan sekarang (tanpa menunggu putaran 10 menit). */
adminRouter.post('/seeds/dummies/fill', perm('seeds.manage'), wrap(async (_req, res) => {
  res.json(await maintainDummies());
}));
/** Tambah nomor pantau lalu langsung mulai menautkan (QR, atau kode pairing bila `phone` diisi). */
adminRouter.post('/seeds', perm('seeds.manage'), wrap(async (req, res) => {
  const phone = pairPhone(req.body?.phone);
  const id = await createSeed(req.body ?? {});
  await startPairing(id, { phone });
  res.status(201).json({ id });
}));
adminRouter.post('/seeds/:id/pair', perm('seeds.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  const phone = pairPhone(req.body?.phone);
  await seedStatus(id);
  await startPairing(id, { phone });
  res.json({ ok: true });
}));
/** Dipanggil berkala oleh dialog tautkan: status + QR / kode pairing terbaru. */
adminRouter.get('/seeds/:id/pair', perm('page.seeds'), wrap(async (req, res) => {
  const id = idParam(req);
  res.json({ ...(await seedStatus(id)), ...(await pairingInfo(id)) });
}));
adminRouter.get('/seeds/:id/receipts', perm('page.seeds'), wrap(async (req, res) => {
  res.json({ items: await listReceipts(idParam(req)) });
}));
adminRouter.patch('/seeds/:id', perm('seeds.manage'), wrap(async (req, res) => {
  await updateSeed(idParam(req), req.body ?? {});
  res.json({ ok: true });
}));
adminRouter.post('/seeds/:id/unlink', perm('seeds.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  await seedStatus(id);
  await unlinkSeed(id);
  res.json({ ok: true });
}));
adminRouter.delete('/seeds/:id', perm('seeds.manage'), wrap(async (req, res) => {
  const id = idParam(req);
  await seedStatus(id);
  await unlinkSeed(id);
  await pool.query(`update seed_numbers set deleted_at = now(), active = false where id = $1`, [id]);
  res.json({ ok: true });
}));
adminRouter.get('/attest', requireSuperAdmin, wrap(async (_req, res) => {
  res.json(await attestSummary());
}));
adminRouter.get('/devices', requireSuperAdmin, wrap(async (_req, res) => {
  res.json(await deviceSummary());
}));
// Diagnosa aplikasi blaster: rekaman isi layar WhatsApp saat gagal (tombol kirim tak ada, layar pilih kontak, dll.),
// untuk menyesuaikan pembacaan layar ketika UI WhatsApp berubah. 3 hari terakhir.
adminRouter.get('/diag', requireSuperAdmin, wrap(async (req, res) => {
  const kind = String(req.query.kind || '').trim().slice(0, 40);
  const q = String(req.query.q || '').trim().slice(0, 60);
  const vals = [];
  const where = ["d.created_at > now() - interval '3 days'"];
  if (kind) { vals.push(kind); where.push(`d.kind = $${vals.length}`); }
  if (q) { vals.push(`%${q}%`); where.push(`(u.username ilike $${vals.length} or d.detail ilike $${vals.length})`); }
  const { rows } = await pool.query(
    `select d.id, u.username, d.kind, d.app_version, d.detail, d.target_id, d.created_at
     from app_diag d join users u on u.id = d.user_id
     where ${where.join(' and ')} order by d.created_at desc limit 80`, vals,
  );
  const { rows: kinds } = await pool.query(
    "select kind, count(*)::int as n from app_diag where created_at > now() - interval '3 days' group by kind order by n desc",
  );
  res.json({ items: rows, kinds });
}));
adminRouter.get('/fraud', perm('page.seeds'), wrap(async (req, res) => {
  const size = Math.min(300, Math.max(1, Number(req.query.size) || 300));
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  res.json(await listFraud({ open: req.query.all !== '1', userId: req.query.user ? Number(req.query.user) : null, page, size }));
}));
/** Manual: kembalikan nomor kampanye blaster ke antrean & tarik reward pesannya (N hari terakhir). */
adminRouter.post('/users/:id/revert-tasks', perm('users.fraud'), wrap(async (req, res) => {
  const days = Math.min(90, Math.max(1, Number(req.body?.days) || 7));
  await loadTarget(req);
  res.json(await tx((c) => revertUserTasks(c, idParam(req), days)));
}));
adminRouter.post('/fraud/user/:id/resolve', perm('users.fraud'), wrap(async (req, res) => {
  await loadTarget(req);
  await resolveFraud(req.user.id, idParam(req), { release: !!req.body?.release });
  res.json({ ok: true });
}));
adminRouter.post('/users/:id/wd-hold', perm('users.fraud'), wrap(async (req, res) => {
  const hold = !!req.body?.hold;
  await loadTarget(req);
  const { rowCount } = await pool.query(
    'update users set wd_hold = $2, wd_hold_reason = case when $2 then $3 else null end where id = $1',
    [idParam(req), hold, String(req.body?.reason ?? '').trim().slice(0, 200) || 'Ditahan admin'],
  );
  if (!rowCount) throw new HttpError(404, 'User tidak ditemukan');
  res.json({ ok: true });
}));
