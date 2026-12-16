// Nomor pantau (pancingan) anti kecurangan.
//
// 1. Admin menautkan beberapa nomor WhatsApp di panel admin (menu Nomor pantau). Server mencatat setiap
//    pesan yang masuk ke nomor-nomor itu (lihat seedwa.js), tanpa pernah menandai dibaca.
// 2. Sesekali (rata-rata 1 dari seed_rate klaim) blaster mendapat tugas ke salah satu nomor pantau yang
//    sedang tersambung. Tugasnya terlihat sama persis dengan tugas kampanye yang sedang diambil
//    (nama kampanye, teks, variabel, gambar).
// 3. Setelah batas waktu, laporan blaster dicocokkan otomatis dengan pesan yang benar-benar masuk:
//      lapor terkirim tapi pesan tidak masuk  -> missing
//      lapor dibaca (centang biru)            -> fake_read (nomor pantau tidak pernah membuka chat)
//      lapor nomor tidak terdaftar            -> fake_invalid
//    Kecurangan dicatat; sesuai pengaturan penarikan ditahan / akun dinonaktifkan.
// 4. Deteksi pola (tanpa nomor pantau): rasio dibaca yang mustahil (hampir semua pesan langsung biru).
// 5. Nomor jebakan (dummy, diutamakan): nomor acak yang dipastikan TIDAK terdaftar di WhatsApp (dicek lewat nomor
//    pantau yang tersambung). Blaster jujur pasti melapor "tidak terdaftar"; lapor terkirim / centang 2 / dibaca =
//    fake_sent (bukti laporan palsu). Tidak perlu nomor WhatsApp asli yang rawan dibatasi.
import { pool, tx } from './db.js';
import { HttpError } from './errors.js';
import { renderMessage } from './message.js';
import { getSettings } from './settings.js';
import { waRegistered } from './seedwa.js';

const digits = (v) => String(v ?? '').replace(/\D/g, '');
/** Nomor pantau dipakai bila tersambung & detaknya baru (server mengirim detak tiap menit). */
export const SEED_LIVE_SQL = `sn.active and sn.deleted_at is null and sn.status = 'connected' and sn.phone is not null
  and sn.last_seen_at > now() - interval '3 minutes'`;

/** Nomor jebakan siap pakai: aktif, dicek tidak terdaftar di WhatsApp dalam 2 hari terakhir. */
const DUMMY_READY_SQL = `sn.kind = 'dummy' and sn.active and sn.deleted_at is null and sn.status = 'dummy_ok'
  and sn.checked_at > now() - interval '2 days'`;

let systemCampaignId = null;
export async function seedCampaignId(db = pool) {
  if (systemCampaignId) return systemCampaignId;
  const { rows } = await db.query(`select id from campaigns where status = 'system' order by id limit 1`);
  systemCampaignId = rows[0]?.id ?? null;
  return systemCampaignId;
}

/**
 * Dipanggil claimTask setelah memilih nomor kampanye `pick` (belum diklaim). Bila undian kena, buat tugas
 * pancingan sebagai gantinya dan kembalikan tugasnya; selain itu null (lanjut tugas biasa).
 */
export async function maybeSeedTask(c, userId, s, pick, sendImage, { batch = 1 } = {}) {
  if (!s.seed_enabled || !s.seed_rate) return null;
  // Acak (rata-rata 1 dari N), tapi PASTI muncul bila sudah N tugas tanpa pancingan (dalam 24 jam terakhir).
  const lucky = Math.random() < 1 - (1 - 1 / s.seed_rate) ** batch;
  if (!lucky) {
    const { rows: g } = await c.query(
      `select count(*)::int as n from (
         select 1 from targets t
         where t.claimed_by = $1 and t.seed_id is null
           and t.claimed_at > greatest(now() - interval '24 hours',
             coalesce((select max(x.claimed_at) from targets x where x.claimed_by = $1 and x.seed_id is not null), '-infinity'))
         limit $2) z`,
      [userId, s.seed_rate],
    );
    if (g[0].n + batch - 1 < s.seed_rate) return null;
  }
  const { rows: ur } = await c.query(
    `select case when wa_active = 'business' then wa_business_phone else wa_phone end as phone from users where id = $1`, [userId],
  );
  const sender = digits(ur[0]?.phone) || null;
  const campId = await seedCampaignId(c);
  if (!campId) return null;
  // Sudah terbukti jujur dengan nomor WA ini (pesan benar-benar masuk ke nomor pantau N kali, tanpa curang): lewati.
  // Ganti nomor WA = dicek dari awal lagi.
  if (s.seed_trust_after > 0 && sender) {
    const { rows: tr } = await c.query(
      `select count(*) filter (where t.seed_verdict = 'ok' and (exists (select 1 from seed_receipts r where r.target_id = t.id)
           or exists (select 1 from seed_numbers d where d.id = t.seed_id and d.kind = 'dummy')))::int as ok,
         count(*) filter (where t.seed_verdict in ('missing', 'fake_read', 'fake_invalid', 'revoked', 'fake_sent'))::int as bad
       from targets t
       where t.seed_id is not null and t.claimed_by = $1 and t.sender_phone = $2
         and ($3::int = 0 or t.claimed_at > now() - make_interval(days => $3::int))`,
      [userId, sender, s.seed_trust_days],
    );
    if (tr[0].bad === 0 && tr[0].ok >= s.seed_trust_after) return null;
  }
  // Nomor pantau tersambung yang belum dikirimi AKUN ini dalam 24 jam (dipilih acak). Sengaja per akun, bukan per
  // nomor WA: nomor WA yang sama di akun kedua tetap dicek (dulu akun kedua lolos karena akun pertama sudah dicek).
  // Nomor jebakan diutamakan: yang sudah dicek tidak terdaftar (2 hari terakhir) dan belum pernah dikirimi akun ini.
  let seed = null;
  if (s.seed_dummy) {
    const { rows: d } = await c.query(
      `select sn.id, sn.phone from seed_numbers sn
       where ${DUMMY_READY_SQL}
         and not exists (select 1 from targets t where t.seed_id = sn.id and t.claimed_by = $1)
       order by random() limit 1`, [userId],
    );
    seed = d[0] || null;
  }
  if (!seed) {
    const { rows: seeds } = await c.query(
      `select sn.id, sn.phone from seed_numbers sn
       where ${SEED_LIVE_SQL} and sn.kind = 'live' and sn.phone <> coalesce($1, '')
         and not exists (select 1 from targets t where t.seed_id = sn.id and t.claimed_at > now() - interval '24 hours'
                           and t.claimed_by = $2)
       order by random() limit 1`,
      [sender, userId],
    );
    seed = seeds[0];
  }
  if (!seed) return null;
  const message = renderMessage(pick.template_pick, pick.vars);
  const { rows: img } = sendImage
    ? await c.query('select sha256, mime from campaign_images where campaign_id = $1 order by random() limit 1', [pick.campaign_id])
    : { rows: [] };
  const { rows } = await c.query(
    `insert into targets (campaign_id, phone, status, message, claimed_by, claimed_at, attempts, with_image, image_sha,
       sender_phone, seed_id, decoy_campaign_id)
     values ($1, $2, 'claimed', $3, $4, now(), 1, $5, $6, $7, $8, $9) returning id`,
    [campId, seed.phone, message, userId, !!img[0], img[0]?.sha256 ?? null, sender, seed.id, pick.campaign_id],
  );
  await c.query('update users set last_claim_at = now() where id = $1', [userId]);
  return {
    id: rows[0].id,
    phone: seed.phone,
    message,
    attempts: 1,
    campaign_id: pick.campaign_id,
    campaign_name: pick.campaign_name,
    with_image: !!img[0],
    image_sha: img[0]?.sha256 ?? null,
    image_mime: img[0]?.mime ?? null,
  };
}

// Jendela pesan masuk. Tugas mode Batch diberi claimed_at di masa depan (sewa = jumlah nomor x 12 dtk, maks 10 menit),
// padahal pesannya bisa terkirim sejak detik pertama: batas bawah dihitung dari waktu tugas dibuat.
const RECEIPT_WINDOW = `r.seed_id = t.seed_id and r.target_id is null
  and r.received_at between least(t.claimed_at, t.created_at) - interval '2 minutes' and t.claimed_at + make_interval(mins => $1::int)`;
const TEXT_KEY = (col) => `left(regexp_replace(lower(coalesce(${col}, '')), '[^a-z0-9]', '', 'g'), 500)`;

/**
 * Pemeriksaan berkala tugas pancingan yang sudah lewat batas waktu. Mengembalikan jumlah yang dinilai.
 * Nomor pantau harus tersambung saat dinilai (pesan yang dikirim saat ia terputus tetap masuk setelah
 * tersambung lagi). Bila nomor pantau tidak tersambung lagi dalam 24 jam, tugasnya dilewati.
 */
export async function checkSeeds(s = null) {
  s = s || await getSettings();
  const win = s.seed_window_minutes;
  return tx(async (c) => {
    // Dilepas (STOP sebelum dikirim) / gagal dibuka: tidak dinilai.
    await c.query(
      `update targets set seed_verdict = 'skipped', seed_checked_at = now(), status = case when status = 'pending' then 'failed' else status end
       where seed_id is not null and seed_verdict is null and claimed_at is null`,
    );
    await c.query(
      `update targets set seed_verdict = 'skipped', seed_checked_at = now()
       where seed_id is not null and seed_verdict is null and status = 'failed'
         and claimed_at < now() - make_interval(mins => $1::int)`, [win],
    );
    // Menghindari nomor pantau: SKIP_STREAK tugas pantau terakhir (7 hari) semuanya dilepas / gagal, tanpa satu pun dikirim.
    const { rows: skippers } = await c.query(
      `select x.user_id, x.n from (
         select t.claimed_by as user_id, count(*)::int as n,
           bool_and(t.seed_verdict = 'skipped') as all_skipped, max(t.seed_checked_at) as last_at
         from (select t.*, row_number() over (partition by t.claimed_by order by t.claimed_at desc) as rn
               from targets t
               where t.seed_id is not null and t.claimed_by is not null and t.seed_verdict is not null
                 and t.claimed_at > now() - interval '7 days'
                 -- Mode Batch: STOP melepas semua nomor yang belum dikirim (nomor pantau ikut, posisinya acak dan
                 -- tidak bisa dipilih blaster). Bukan tanda menghindar, jadi tidak dihitung.
                 and not t.in_batch) t
         where t.rn <= ${SKIP_STREAK}
         group by t.claimed_by) x
       where x.n >= ${SKIP_STREAK} and x.all_skipped
         and not exists (select 1 from fraud_events f where f.user_id = x.user_id and f.kind = 'seed_skip'
                           and (f.resolved_at is null or f.created_at > x.last_at))`,
    );
    for (const r of skippers) {
      await recordFraud(c, s, r.user_id, null, 'seed_skip', `${FRAUD_TEXT.seed_skip} (${r.n}x berturut-turut, 7 hari terakhir)`);
    }
    const nd = await checkDummyTasks(c, s);
    const { rows } = await c.query(
      `select t.id, t.status, t.claimed_by, t.claimed_at, t.sender_phone, t.seed_id, sn.phone as seed_phone,
         (${SEED_LIVE_SQL.replace('sn.active and ', '')} and sn.connected_at < now() - interval '1 minute') as live,
         (select r.id from seed_receipts r
          where ${RECEIPT_WINDOW} and r.sender_phone in (t.sender_phone, u.wa_phone, u.wa_business_phone)
          order by r.received_at limit 1) as receipt_id,
         -- Teks sama persis dari nomor lain: WhatsApp menyembunyikan nomor (LID), atau blaster mengirim dari akun WA lain
         -- di HP-nya (ganti nomor). Nomor asal tidak boleh terdaftar di akun lain.
         (select r.id from seed_receipts r
          where ${RECEIPT_WINDOW} and length(${TEXT_KEY('t.message')}) >= 8 and ${TEXT_KEY('r.body')} = ${TEXT_KEY('t.message')}
            and (r.sender_phone is null or not exists (select 1 from users o where o.id <> t.claimed_by
                   and r.sender_phone in (o.wa_phone, o.wa_business_phone)))
          order by r.received_at limit 1) as text_receipt_id,
         -- Tugas pantau blaster lain ke nomor pantau ini dengan teks sama di waktu berdekatan: pesan tanpa nomor jelas
         -- bisa milik siapa saja, jadi tidak bisa dipakai sebagai bukti untuk / melawan blaster ini.
         exists (select 1 from targets o where o.seed_id = t.seed_id and o.id <> t.id
           and o.claimed_by is distinct from t.claimed_by
           and o.claimed_at between t.claimed_at - make_interval(mins => $1::int) and t.claimed_at + make_interval(mins => $1::int)
           and ${TEXT_KEY('o.message')} = ${TEXT_KEY('t.message')}) as text_twin
       from targets t join seed_numbers sn on sn.id = t.seed_id left join users u on u.id = t.claimed_by
       where t.seed_id is not null and sn.kind = 'live' and t.seed_verdict is null and t.status <> 'claimed'
         and t.claimed_at < now() - make_interval(mins => $1::int)
       order by t.id limit 500 for update of t skip locked`,
      [win],
    );
    let n = nd;
    const used = new Set();
    for (const t of rows) {
      // Pesan dari nomor lain dengan teks sama: dipakai hanya bila tidak ada tugas kembar milik blaster lain.
      // Bila ada kembaran, pesan itu bisa milik siapa saja: tugas ini tidak bisa dinilai (bukan curang, bukan jujur).
      let ambiguous = false;
      if (!t.receipt_id && t.text_receipt_id) {
        if (t.text_twin) ambiguous = true;
        else t.receipt_id = t.text_receipt_id;
      }
      // Pesan yang sama terpilih untuk dua tugas di putaran ini: tugas kedua dinilai ulang di putaran berikutnya.
      if (t.receipt_id && used.has(t.receipt_id)) continue;
      const deadline = new Date(t.claimed_at).getTime() + win * 60_000;
      let verdict = null;
      // Lapor dibaca padahal nomor pantau tidak pernah membuka chat. Bila pesannya benar-benar masuk, blaster jujur
      // mengirim (salah baca centang di HP-nya, tanpa untung apa pun): dicatat, bukan curang.
      const tamper = t.receipt_id ? (await c.query(
        `select case when revoked_at is not null then 'revoked'
           when edited_at is not null and left(regexp_replace(lower(coalesce(edited_body, '')), '[^a-z0-9]', '', 'g'), 500)
             <> left(regexp_replace(lower(coalesce(body, '')), '[^a-z0-9]', '', 'g'), 500) then 'edited' end as how
         from seed_receipts where id = $1`, [t.receipt_id])).rows[0]?.how : null;
      if (ambiguous) verdict = 'unverified';
      else if (tamper) verdict = 'revoked';
      else if (t.status === 'read') verdict = t.receipt_id ? 'read_mismatch' : 'fake_read';
      else if (t.receipt_id) verdict = 'ok';
      else if (!t.live) verdict = null; // tunggu nomor pantau tersambung lagi (pesan antre di WhatsApp)
      else if (t.status === 'invalid') verdict = 'fake_invalid';
      // Centang 2 = pesan sudah sampai di perangkat nomor pantau, jadi pasti tercatat server. Tidak masuk = palsu.
      else if (t.status === 'delivered') verdict = 'missing';
      // Centang 1 = pesan baru sampai server WhatsApp; nomor baru / sedang dibatasi WhatsApp memang tertahan di sini.
      // Tidak bisa dibuktikan curang: tidak dihitung curang, juga tidak dihitung jujur.
      else if (t.status === 'sent') verdict = 'unverified';
      else verdict = 'ok'; // tanpa centang / gagal tanpa pesan masuk: tidak dibayar, bukan curang
      if (!verdict) {
        if (Date.now() - deadline > 24 * 3600_000) verdict = 'offline'; // nomor pantau mati 24 jam: bukan salah blaster
        else continue;
      }
      await c.query('update targets set seed_verdict = $2, seed_checked_at = now() where id = $1', [t.id, verdict]);
      if (['ok', 'read_mismatch', 'revoked'].includes(verdict) && t.receipt_id) used.add(t.receipt_id);
      if (['ok', 'read_mismatch', 'revoked'].includes(verdict) && t.receipt_id) await c.query('update seed_receipts set target_id = $2 where id = $1', [t.receipt_id, t.id]);
      n++;
      if (verdict === 'revoked' && t.claimed_by) {
        await recordFraud(c, s, t.claimed_by, t.id, 'revoked', `${FRAUD_TEXT[tamper]} (pengirim +${t.sender_phone || '?'} → nomor pantau +${t.seed_phone})`);
      }
      if (['missing', 'fake_read', 'fake_invalid'].includes(verdict) && t.claimed_by) {
        // Pengirim beda negara dengan nomor pantau: pesan internasional bisa tampil centang 2 di HP pengirim tapi
        // tidak pernah sampai (nomor baru / dibatasi WhatsApp / rute antarnegara). Bukan bukti pasti: dugaan saja.
        const kind = verdict === 'missing' && !sameCountry(t.sender_phone, t.seed_phone) ? 'missing_intl' : verdict;
        await recordFraud(c, s, t.claimed_by, t.id, kind,
          `${FRAUD_TEXT[verdict]} (pengirim +${t.sender_phone || '?'} → nomor pantau +${t.seed_phone}; pesan ${t.receipt_id ? 'masuk ke nomor pantau' : 'TIDAK masuk ke nomor pantau'})`);
      }
    }
    return n;
  });
}

/**
 * Nilai tugas ke nomor jebakan yang sudah dilaporkan. Lapor tidak terdaftar = jujur. Lapor terkirim / centang 2 /
 * dibaca = mustahil, tapi nomornya dicek ulang dulu saat itu juga: bila ternyata kini terdaftar di WhatsApp, laporan
 * dianggap wajar (tidak dinilai) dan nomor itu tidak dipakai lagi. Tidak bisa dicek (nomor pantau terputus) = tunggu.
 */
async function checkDummyTasks(c, s) {
  const { rows } = await c.query(
    `select t.id, t.status, t.claimed_by, t.claimed_at, t.sender_phone, sn.id as dummy_id, sn.phone as seed_phone
     from targets t join seed_numbers sn on sn.id = t.seed_id
     where sn.kind = 'dummy' and t.seed_verdict is null
       and t.status in ('sent', 'delivered', 'read', 'unconfirmed', 'invalid')
       and t.claimed_at < now() - interval '2 minutes'
     order by t.id limit 200 for update of t skip locked`,
  );
  if (!rows.length) return 0;
  const lies = rows.filter((t) => ['sent', 'delivered', 'read'].includes(t.status));
  const reg = lies.length ? await waRegistered(lies.map((t) => t.seed_phone)) : new Map();
  const LABEL = { sent: 'terkirim (centang 1)', delivered: 'sampai (centang 2)', read: 'dibaca (centang biru)' };
  let n = 0;
  for (const t of rows) {
    let verdict;
    if (t.status === 'invalid') verdict = 'ok';
    else if (t.status === 'unconfirmed') verdict = 'unverified';
    else if (!reg) {
      if (Date.now() - new Date(t.claimed_at).getTime() < 24 * 3600_000) continue; // tunggu bisa dicek
      verdict = 'unverified';
    } else if (reg.get(t.seed_phone)) {
      verdict = 'unverified';
      await c.query(`update seed_numbers set status = 'dummy_taken', active = false, checked_at = now() where id = $1`, [t.dummy_id]);
    } else verdict = 'fake_sent';
    await c.query('update targets set seed_verdict = $2, seed_checked_at = now() where id = $1', [t.id, verdict]);
    n++;
    if (verdict === 'fake_sent' && t.claimed_by) {
      await recordFraud(c, s, t.claimed_by, t.id, 'fake_sent',
        `${FRAUD_TEXT.fake_sent}: lapor ${LABEL[t.status]} (pengirim +${t.sender_phone || '?'} → nomor jebakan +${t.seed_phone})`);
    }
  }
  return n;
}

// Awalan nomor HP Indonesia yang umum dipakai (agar nomor jebakan tampak seperti nomor kampanye biasa).
const ID_PREFIX = ['811', '812', '813', '821', '822', '823', '851', '852', '853', '814', '815', '816', '855', '856', '857',
  '858', '817', '818', '819', '859', '877', '878', '831', '832', '833', '838', '895', '896', '897', '898', '899', '881', '882',
  '883', '887', '888', '889'];
export function genDummyPhone() {
  const p = ID_PREFIX[Math.floor(Math.random() * ID_PREFIX.length)];
  const len = Math.random() < 0.75 ? 8 : 7;
  let rest = String(1 + Math.floor(Math.random() * 9));
  while (rest.length < len) rest += Math.floor(Math.random() * 10);
  return `62${p}${rest}`;
}

const DUMMY_RECHECK = `(checked_at is null or checked_at < now() - interval '1 day')`;
/**
 * Jaga stok nomor jebakan (tiap 10 menit): pensiunkan yang sudah sering dipakai, cek ulang yang lama, lalu buat
 * nomor acak baru dan pakai hanya yang terbukti TIDAK terdaftar di WhatsApp. Pengecekan lewat nomor pantau yang
 * tersambung, sedikit-sedikit (maks. ~20 nomor per putaran) agar nomor pantau tidak dicurigai WhatsApp.
 */
export async function maintainDummies(s = null) {
  s = s || await getSettings();
  const out = { added: 0, rechecked: 0, taken: 0, checker: true };
  if (!s.seed_enabled || !s.seed_dummy) return out;
  // Tiap nomor jebakan dipakai 24 jam sejak pertama kali dikirimi (berapa pun akunnya), lalu diganti nomor baru agar
  // tidak dikenali. Yang belum pernah dipakai tetap di stok sampai umur 14 hari. Nomor tambahan admin tidak dipensiunkan.
  await pool.query(
    `update seed_numbers sn set active = false
     where sn.kind = 'dummy' and sn.active and sn.deleted_at is null and coalesce(sn.label, '') = 'auto'
       and (sn.created_at < now() - interval '14 days'
            or (select min(t.claimed_at) from targets t where t.seed_id = sn.id) < now() - interval '24 hours')`,
  );
  const { rows: stale } = await pool.query(
    `select id, phone from seed_numbers where kind = 'dummy' and active and deleted_at is null
       and status in ('dummy_new', 'dummy_ok') and ${DUMMY_RECHECK}
     order by checked_at nulls first limit 10`,
  );
  if (stale.length) {
    const r = await waRegistered(stale.map((x) => x.phone));
    if (!r) return { ...out, checker: false };
    for (const x of stale) {
      const taken = r.get(x.phone);
      await pool.query(
        `update seed_numbers set status = $2, active = $3, checked_at = now() where id = $1`,
        [x.id, taken ? 'dummy_taken' : 'dummy_ok', !taken],
      );
      out.rechecked++;
      if (taken) out.taken++;
    }
  }
  const { rows: cnt } = await pool.query(`select count(*)::int as n from seed_numbers sn where ${DUMMY_READY_SQL}`);
  let need = s.seed_dummy_pool - cnt[0].n;
  if (need <= 0) return out;
  const cands = [...new Set(Array.from({ length: Math.min(10, need + 4) }, genDummyPhone))];
  const { rows: known } = await pool.query(
    `select phone from seed_numbers where phone = any($1) union select phone from targets where phone = any($1)`, [cands],
  );
  const fresh = cands.filter((p) => !known.some((k) => k.phone === p));
  if (!fresh.length) return out;
  const r = await waRegistered(fresh);
  if (!r) return { ...out, checker: false };
  for (const p of fresh) {
    if (need <= 0 || r.get(p)) continue;
    const ins = await pool.query(
      `insert into seed_numbers (kind, phone, label, status, checked_at) values ('dummy', $1, 'auto', 'dummy_ok', now())
       on conflict (phone) where deleted_at is null do nothing`, [p],
    );
    if (ins.rowCount) { out.added++; need--; }
  }
  return out;
}

export async function listDummies() {
  const { rows } = await pool.query(
    `select sn.id, sn.phone, sn.label, sn.active, sn.status, sn.checked_at, sn.created_at,
       (${DUMMY_READY_SQL}) as ready,
       (select count(*) from targets t where t.seed_id = sn.id) as tasks,
       (select count(*) from targets t where t.seed_id = sn.id and t.seed_verdict = 'ok') as ok,
       (select count(*) from targets t where t.seed_id = sn.id and t.seed_verdict = 'fake_sent') as fraud,
       (select count(*) from targets t where t.seed_id = sn.id and t.seed_verdict is null) as waiting,
       (select count(*) from targets t where t.seed_id = sn.id and t.seed_verdict = 'skipped') as skipped,
       (select count(*) from targets t where t.seed_id = sn.id
          and t.seed_verdict in ('unverified', 'offline', 'cleared', 'read_mismatch')) as unverified
     from seed_numbers sn where sn.kind = 'dummy' and sn.deleted_at is null
     order by (${DUMMY_READY_SQL}) desc, sn.active desc, sn.id desc limit 100`,
  );
  return rows;
}

/** Ringkasan semua nomor jebakan: jumlah nomor & hasil tugasnya. */
export async function dummySummary() {
  const { rows } = await pool.query(
    `select
       (select count(*)::int from seed_numbers sn where sn.kind = 'dummy' and sn.deleted_at is null) as numbers,
       (select count(*)::int from seed_numbers sn where ${DUMMY_READY_SQL}) as ready,
       count(t.id)::int as tasks,
       count(*) filter (where t.seed_verdict = 'ok')::int as ok,
       count(*) filter (where t.seed_verdict = 'fake_sent')::int as fraud,
       count(*) filter (where t.id is not null and t.seed_verdict is null)::int as waiting,
       count(*) filter (where t.seed_verdict = 'skipped')::int as skipped,
       count(*) filter (where t.seed_verdict in ('unverified', 'offline', 'cleared', 'read_mismatch'))::int as unverified
     from targets t join seed_numbers sn on sn.id = t.seed_id and sn.kind = 'dummy'`,
  );
  return rows[0];
}

/** Nomor jebakan tambahan dari admin (dipakai setelah dicek tidak terdaftar). */
export async function addDummies(text) {
  const list = [...new Set(String(text ?? '').split(/[\s,;]+/).map((x) => digits(x)).filter(Boolean)
    .map((x) => (x.startsWith('0') ? `62${x.slice(1)}` : x.startsWith('8') ? `62${x}` : x)))];
  if (!list.length || list.some((x) => x.length < 10 || x.length > 15)) throw new HttpError(400, 'Nomor tidak valid');
  if (list.length > 50) throw new HttpError(400, 'Maksimal 50 nomor sekali tambah');
  let n = 0;
  for (const p of list) {
    const r = await pool.query(
      `insert into seed_numbers (kind, phone, label, status) values ('dummy', $1, 'manual', 'dummy_new')
       on conflict (phone) where deleted_at is null do nothing`, [p],
    );
    n += r.rowCount;
  }
  return n;
}

export const FRAUD_TEXT = {
  fake_sent: 'Lapor terkirim ke nomor jebakan (nomor yang tidak terdaftar di WhatsApp, mustahil terkirim)',
  missing: 'Lapor centang 2 (sampai), tapi pesan tidak pernah masuk ke nomor pantau',
  missing_intl: 'Lapor centang 2 dari nomor luar negeri, tapi pesan tidak masuk ke nomor pantau (dugaan, penarikan ditahan untuk dicek admin)',
  fake_read: 'Lapor dibaca (centang biru), padahal nomor pantau tidak pernah membuka chat',
  fake_invalid: 'Lapor nomor tidak terdaftar, padahal nomor pantau aktif di WhatsApp',
  pattern_read: 'Pola tidak wajar: hampir semua pesan langsung dibaca (centang biru) begitu dikirim',
  read_all: 'Semua pesan terakhir dilaporkan dibaca (centang biru), tidak wajar untuk blaster jujur',
  seed_skip: 'Menghindari nomor pantau: tugas ke nomor pantau selalu dilepas / gagal / tidak dikirim',
  revoked: 'Pesan ditarik ("hapus untuk semua orang") setelah terkirim ke nomor pantau',
  edited: 'Isi pesan diedit setelah terkirim ke nomor pantau',
};

/** Pesan pantau yang sudah dinilai ternyata ditarik / diedit belakangan: dicatat curang (bukti langsung). */
export async function recordSeedTamper(targetId, how) {
  const s = await getSettings();
  await tx(async (c) => {
    const { rows } = await c.query(
      `select t.id, t.claimed_by, t.sender_phone, t.seed_verdict, sn.phone as seed_phone
       from targets t left join seed_numbers sn on sn.id = t.seed_id where t.id = $1 for update of t`, [targetId],
    );
    const t = rows[0];
    if (!t?.claimed_by || t.seed_verdict === 'revoked' || t.seed_verdict === 'cleared') return;
    await c.query(`update targets set seed_verdict = 'revoked', seed_checked_at = now() where id = $1`, [t.id]);
    await recordFraud(c, s, t.claimed_by, t.id, 'revoked', `${FRAUD_TEXT[how]} (pengirim +${t.sender_phone || '?'} → nomor pantau +${t.seed_phone || '?'})`);
  });
}

/**
 * Blaster tertangkap curang: semua nomor kampanye yang ia ambil dalam `days` hari terakhir dikembalikan ke antrean
 * kampanyenya (dikirim ulang oleh blaster lain, tidak pernah ke dia lagi) dan reward pesannya (beserta komisi
 * referral dari pesan itu) ditarik. Riwayat lama disimpan di target_rounds. Mengembalikan { n, amount }.
 */
export async function revertUserTasks(c, userId, days, s = null) {
  const { rows } = await c.query(
    `select t.id, t.campaign_id, t.status, t.with_image, t.claimed_at > now() - interval '30 minutes' as inflight from targets t join campaigns c on c.id = t.campaign_id
     where t.claimed_by = $1 and t.seed_id is null and c.status in ('running', 'paused', 'completed')
       and t.status in ('claimed', 'sent', 'delivered', 'read', 'unconfirmed')
       and t.claimed_at > now() - make_interval(days => $2::int)
     for update of t`,
    [userId, days],
  );
  if (!rows.length) return { n: 0, amount: 0, reverted: [] };
  const ids = rows.map((r) => r.id);
  const { rows: amt } = await c.query(
    `select coalesce(sum(amount), 0)::numeric as amount from reward_ledger where kind = 'message' and user_id = $1 and target_id = any($2)`,
    [userId, ids],
  );
  // Disimpan per penerima (blaster + upline komisi) agar bisa dipulihkan persis bila ternyata salah deteksi.
  const { rows: byUser } = await c.query(
    `select user_id, sum(amount)::numeric as amount from reward_ledger
     where target_id = any($1) and (kind = 'message' or kind = 'referral') group by user_id`, [ids],
  );
  // Tugas yang sedang dikerjakan saat tertangkap (batch / pesan berjalan): HP blaster tetap mengirimnya, tapi laporannya
  // ditolak karena nomornya sudah dikembalikan. Dicatat agar dibayar bila admin menandai "Salah deteksi".
  const fly = rows.filter((r) => r.status === 'claimed' && r.inflight);
  const inflight = s ? fly.reduce((a, r) => a + Number(r.with_image ? s.reward_per_message : s.reward_per_message_text), 0) : 0;
  await c.query(`delete from reward_ledger where target_id = any($1) and (kind = 'message' or kind = 'referral')`, [ids]);
  await c.query(
    `insert into target_rounds (target_id, round, user_id, sender_phone, status, sent_at, fail_reason, platform, ctx)
     select id, round, claimed_by, sender_phone, 'failed', sent_at, 'Dibatalkan (curang), lapor: ' || status, platform, ctx from targets where id = any($1)`,
    [ids],
  );
  await c.query(
    `update targets set status = 'pending',
       excluded_users = case when $2::bigint = any(excluded_users) then excluded_users else array_append(excluded_users, $2::bigint) end,
       claimed_by = null, claimed_at = null, attempts = 0, sent_at = null, delivered_at = null, read_at = null,
       fail_reason = null, rechecked_at = null, recheck_count = 0, sender_phone = null, with_image = null, message = null, platform = null, ctx = null
     where id = any($1)`,
    [ids, userId],
  );
  await c.query(
    `update campaigns set status = 'running', updated_at = now() where status = 'completed' and id = any($1)`,
    [[...new Set(rows.map((r) => r.campaign_id))]],
  );
  return { n: ids.length, amount: Number(amt[0].amount), reverted: [
    ...byUser.map((r) => ({ user_id: Number(r.user_id), amount: Number(r.amount) })),
    ...(inflight > 0 ? [{ user_id: Number(userId), amount: inflight, inflight: fly.length }] : []),
  ] };
}

// Dugaan (bukan bukti langsung dari nomor pantau): tidak mengembalikan nomor & tidak menonaktifkan akun.
const SUSPECT_KINDS = ['pattern_read', 'seed_skip', 'missing_intl'];

/** Kode negara sama (dibandingkan 2 digit awal; cukup untuk membedakan +62 dengan +223, +55, +856, dst.). */
export function sameCountry(a, b) {
  const x = String(a || '').replace(/\D/g, '');
  const y = String(b || '').replace(/\D/g, '');
  if (!x || !y) return true;
  return x.slice(0, 2) === y.slice(0, 2);
}
export const SKIP_STREAK = 2;

/**
 * Syarat sebelum blaster boleh ditangkap (semua deteksi kecuali nomor jebakan): N pesan terakhirnya (default 20, tanpa tugas
 * pantau) SEMUA berstatus dibaca. Satu saja yang tidak dibaca (centang 1 / centang 2 / belum pasti) = tidak ditangkap
 * dalam kondisi apa pun; blaster jujur hampir tidak pernah 100% dibaca.
 */
export async function readAllGate(c, userId, n) {
  const { rows } = await c.query(
    `select count(*)::int as n, count(*) filter (where z.status = 'read')::int as reads
     from (select t.status from targets t
           where t.claimed_by = $1 and t.seed_id is null
             and t.status in ('sent', 'delivered', 'read', 'unconfirmed')
           order by coalesce(t.sent_at, t.claimed_at) desc limit $2) z`, [userId, n],
  );
  return rows[0].n >= n && rows[0].reads === rows[0].n;
}

// Bukti yang berdiri sendiri (tidak butuh syarat 20 pesan dibaca): lapor terkirim ke nomor jebakan yang tidak terdaftar.
const STANDALONE_KINDS = ['fake_sent'];

async function recordFraud(c, s, userId, targetId, kind, detail, propagate = true) {
  if (!STANDALONE_KINDS.includes(kind) && !await readAllGate(c, userId, s.read_all_count)) return false;
  // Bukti nyata dari nomor pantau (bukan dugaan pola): kembalikan nomor & reward ke kampanye.
  const proof = !SUSPECT_KINDS.includes(kind);
  let reverted = [];
  if (s.fraud_revert && proof && s.seed_action !== 'flag') {
    const r = await revertUserTasks(c, userId, s.fraud_revert_days, s);
    if (r.n) detail += ` · ${r.n} nomor dikembalikan ke kampanye, reward Rp${Math.round(r.amount).toLocaleString('id-ID')} ditarik`;
    reverted = r.reverted;
  }
  await c.query('insert into fraud_events (user_id, target_id, kind, detail, reverted) values ($1, $2, $3, $4, $5)',
    [userId, targetId, kind, detail, JSON.stringify(reverted)]);
  // Bukti curang berlaku untuk nomor WA-nya: akun lain yang memakai nomor WA yang sama ikut tertangkap.
  if (propagate && proof && targetId) {
    const { rows: o } = await c.query(
      `select u2.id, t.sender_phone, u1.username from targets t
       join users u1 on u1.id = $2
       join users u2 on u2.id <> $2 and t.sender_phone in (u2.wa_phone, u2.wa_business_phone)
       where t.id = $1 and t.sender_phone is not null and t.sender_phone <> ''`, [targetId, userId],
    );
    for (const r of o) {
      await recordFraud(c, s, r.id, null, kind,
        `Nomor WA +${r.sender_phone} yang sama dipakai akun ${r.username} dan tertangkap: ${detail}`, false);
    }
  }
  const { rows } = await c.query('select count(*)::int as n from fraud_events where user_id = $1 and resolved_at is null', [userId]);
  if (rows[0].n < s.seed_fail_threshold || s.seed_action === 'flag') return true;
  const reason = `Terdeteksi ${rows[0].n}x kecurangan (nomor pantau / pola centang)`;
  // Deteksi pola bukan bukti pasti: paling berat hanya menahan penarikan, tidak menonaktifkan akun.
  const block = s.seed_action === 'block' && proof;
  await c.query(
    `update users set wd_hold = true, wd_hold_reason = $2, active = case when $3 then false else active end where id = $1`,
    [userId, reason, block],
  );
  return true;
}

/**
 * Deteksi otomatis tanpa nomor pantau: N pesan terakhir blaster (dari semua nomor WA-nya, 3 hari terakhir) SEMUA
 * berstatus dibaca (centang biru) = laporan centang palsu -> blacklist otomatis. Satu saja yang tidak dibaca
 * (centang 1 / centang 2 / tanpa centang) = tidak ditangkap: blaster jujur hampir tidak pernah 100% dibaca.
 * Akun baru (< 24 jam) dicatat sebagai penilaian tambahan; pengaturan read_all_scope bisa membatasi ke akun baru saja.
 */
export async function checkPatterns(s = null) {
  s = s || await getSettings();
  if (!s.pattern_check) return 0;
  const N = s.read_all_count;
  return tx(async (c) => {
    const { rows } = await c.query(
      `select u.id as user_id, u.username, x.n, x.reads, x.last_at, x.first_at,
         u.created_at > now() - interval '24 hours' as fresh,
         round(extract(epoch from now() - u.created_at) / 3600)::int as age_h
       from users u
       cross join lateral (
         select count(*)::int as n, count(*) filter (where z.status = 'read')::int as reads,
           max(z.at) as last_at, min(z.at) as first_at
         from (select t.status, coalesce(t.sent_at, t.claimed_at) as at from targets t
               where t.claimed_by = u.id and t.seed_id is null
                 and t.status in ('sent', 'delivered', 'read', 'unconfirmed')
                 and coalesce(t.sent_at, t.claimed_at) > now() - interval '3 days'
               order by coalesce(t.sent_at, t.claimed_at) desc limit $1) z) x
       where u.role = 'blaster' and u.active and u.last_claim_at > now() - interval '3 days'
         and x.n >= $1 and x.reads = x.n
         and ($2 = 'all' or u.created_at > now() - interval '24 hours')
         and not exists (select 1 from fraud_events f where f.user_id = u.id and f.kind = 'read_all'
                           and (f.resolved_at is null or f.created_at >= x.last_at))
       for update of u skip locked`,
      [N, s.read_all_scope],
    );
    let n = 0;
    for (const r of rows) {
      const fresh = r.fresh ? ` · akun baru (${r.age_h} jam sejak daftar)` : '';
      const reason = `Auto blacklist: ${r.n} pesan terakhir 100% dibaca${fresh}`;
      if (!await recordFraud(c, s, r.user_id, null, 'read_all', `${FRAUD_TEXT.read_all}: ${r.reads} dari ${r.n} pesan terakhir dibaca (100%)${fresh}`)) continue;
      await c.query(
        `update users set active = false, wd_hold = true, wd_hold_reason = coalesce(wd_hold_reason, $2),
           blacklist_reason = $2, blacklisted_at = now(), blacklisted_by = null
         where id = $1`, [r.user_id, reason],
      );
      n++;
    }
    return n;
  });
}

// ---------------------------------------------------------------- admin
export async function listSeeds() {
  const { rows } = await pool.query(
    `select sn.id, sn.phone, sn.label, sn.active, sn.status, sn.status_detail, sn.connected_at, sn.offline_since,
       sn.last_seen_at, sn.created_at, (${SEED_LIVE_SQL}) as live,
       (select count(*) from targets t where t.seed_id = sn.id) as tasks,
       (select count(*) from targets t where t.seed_id = sn.id and t.seed_verdict = 'ok') as ok,
       (select count(*) from targets t where t.seed_id = sn.id and t.seed_verdict in ('missing', 'fake_read', 'fake_invalid', 'revoked')) as fraud,
       (select count(*) from targets t where t.seed_id = sn.id and t.seed_verdict is null and t.claimed_at is not null) as waiting,
       (select count(*) from seed_receipts r where r.seed_id = sn.id and r.received_at > now() - interval '24 hours') as received24
     from seed_numbers sn where sn.deleted_at is null and sn.kind = 'live' order by sn.id`,
  );
  return rows;
}

export async function createSeed({ label }) {
  const { rows } = await pool.query(
    `insert into seed_numbers (label, status) values ($1, 'pairing') returning id`,
    [String(label ?? '').trim().slice(0, 60) || null],
  );
  return Number(rows[0].id);
}

export async function updateSeed(id, { active, label }) {
  const sets = [];
  const vals = [id];
  if (active !== undefined) { vals.push(!!active); sets.push(`active = $${vals.length}`); }
  if (label !== undefined) { vals.push(String(label ?? '').trim().slice(0, 60) || null); sets.push(`label = $${vals.length}`); }
  if (!sets.length) throw new HttpError(400, 'Tidak ada perubahan');
  const { rowCount } = await pool.query(`update seed_numbers set ${sets.join(', ')} where id = $1 and deleted_at is null`, vals);
  if (!rowCount) throw new HttpError(404, 'Nomor pantau tidak ditemukan');
}

export async function seedStatus(id) {
  const { rows } = await pool.query(
    `select sn.id, sn.phone, sn.label, sn.status, sn.status_detail, (${SEED_LIVE_SQL}) as live from seed_numbers sn where sn.id = $1 and sn.deleted_at is null`, [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Nomor pantau tidak ditemukan');
  return rows[0];
}

export async function listReceipts(id, limit = 30) {
  const { rows } = await pool.query(
    'select sender_phone, sender_lid, body, received_at, target_id from seed_receipts where seed_id = $1 order by received_at desc limit $2', [id, limit],
  );
  return rows;
}

export async function listFraud({ open = true, userId = null, page = 1, size = 300 } = {}) {
  const where = `($1::boolean is false or f.resolved_at is null) and ($2::bigint is null or f.user_id = $2)`;
  const { rows } = await pool.query(
    `select f.id, f.user_id, u.username, u.wd_hold, u.active, f.target_id, f.kind, f.detail, f.created_at, f.resolved_at,
       r.username as resolved_by_name
     from fraud_events f join users u on u.id = f.user_id left join users r on r.id = f.resolved_by
     where ${where}
     order by f.created_at desc, f.id desc limit $3 offset $4`,
    [open, userId, size, (page - 1) * size],
  );
  const { rows: t } = await pool.query(`select count(*)::int as n from fraud_events f where ${where}`, [open, userId]);
  return { items: rows, total: t[0].n };
}

/** Tandai catatan kecurangan selesai (salah deteksi / sudah ditindak) dan opsional lepas tahanan penarikan. */
export async function resolveFraud(adminId, userId, { release = false } = {}) {
  await tx(async (c) => {
    const { rows: ev } = await c.query(
      'select id, target_id, reverted from fraud_events where user_id = $1 and resolved_at is null for update', [userId],
    );
    await c.query(
      'update fraud_events set resolved_at = now(), resolved_by = $2 where id = any($1)', [ev.map((e) => e.id), adminId],
    );
    if (!release) return;
    // Salah deteksi: pulihkan seperti semula. Reward (dan komisi upline) yang ditarik dikembalikan sebagai penyesuaian,
    // hasil cek nomor pantau dibatalkan, blacklist & tahanan penarikan dibuka.
    const back = new Map();
    for (const e of ev) for (const r of e.reverted || []) back.set(r.user_id, (back.get(r.user_id) || 0) + Number(r.amount));
    for (const [uid, amount] of back) {
      if (amount > 0) await c.query(`insert into reward_ledger (user_id, target_id, amount, kind) values ($1, null, $2, 'adjust')`, [uid, amount]);
    }
    await c.query(
      `update targets set seed_verdict = 'cleared' where id = any($1) and seed_verdict in ('missing', 'fake_read', 'fake_invalid', 'revoked', 'fake_sent')`,
      [ev.map((e) => e.target_id).filter(Boolean)],
    );
    await c.query(
      `update users set wd_hold = false, wd_hold_reason = null, active = true,
         blacklist_reason = null, blacklisted_at = null, blacklisted_by = null where id = $1`, [userId],
    );
  });
}
