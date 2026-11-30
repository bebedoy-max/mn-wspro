// Rekening penarikan blaster dan daftar bank/e-wallet.
import { pool, tx } from './db.js';
import { HttpError } from './errors.js';
import { getSettings } from './settings.js';
import { addressHint, validAddress } from './usdt.js';

/** Metode yang boleh dipakai worker sesuai sakelar Pengaturan (bank/e-wallet, USDT per jaringan). */
export function providerEnabled(p, s) {
  if (!p.active) return false;
  if (p.kind === 'usdt') return s.usdt_enabled && s.usdt_networks.includes(p.network);
  return s.payout_local_enabled;
}

export async function listProviders({ activeOnly = true, forWorker = false } = {}, db = pool) {
  const { rows } = await db.query(
    `select id, kind, name, digits_min, digits_max, active, network from payout_providers
     ${activeOnly ? 'where active' : ''} order by sort, kind, name`,
  );
  if (!forWorker) return rows;
  const s = await getSettings(db);
  return rows.filter((p) => providerEnabled(p, s));
}

export const MAX_ACCOUNTS = 2;

/** Semua rekening penarikan akun (maks 2), yang pertama dibuat lebih dulu. */
export async function listAccounts(userId, db = pool) {
  const { rows } = await db.query(
    `select a.id, a.provider_id, p.name as provider, p.kind, p.network, a.account_number, a.account_name, p.active
     from payout_accounts a join payout_providers p on p.id = a.provider_id where a.user_id = $1 order by a.id`,
    [userId],
  );
  return rows;
}

/** Satu rekening: yang dipilih (accountId) atau rekening pertama. */
export async function getAccount(userId, db = pool, accountId = null) {
  const list = await listAccounts(userId, db);
  if (accountId) return list.find((a) => Number(a.id) === Number(accountId)) ?? null;
  return list[0] ?? null;
}

async function noPending(c, userId) {
  const pending = await c.query(`select 1 from withdrawals where user_id = $1 and status = 'pending' limit 1`, [userId]);
  if (pending.rowCount) throw new HttpError(409, 'Rekening tidak bisa diubah saat ada penarikan yang sedang diproses');
}

export async function deleteAccount(userId, accountId) {
  return tx(async (c) => {
    await noPending(c, userId);
    const r = await c.query('delete from payout_accounts where id = $1 and user_id = $2', [Number(accountId), userId]);
    if (!r.rowCount) throw new HttpError(404, 'Rekening tidak ditemukan');
    return listAccounts(userId, c);
  });
}

/**
 * Simpan rekening (maks 2 per akun): body.id = ubah rekening itu, tanpa id = tambah baru.
 * Nomor harus angka sesuai panjang digit bank/e-wallet.
 */
export async function saveAccount(userId, body) {
  const providerId = Number(body?.provider_id);
  const accountId = body?.id ? Number(body.id) : null;
  const rawNumber = String(body?.account_number ?? '').trim();
  let name = String(body?.account_name ?? '').trim().replace(/\s+/g, ' ');
  if (!Number.isInteger(providerId)) throw new HttpError(400, 'Pilih metode penarikan');
  const s = await getSettings();
  return tx(async (c) => {
    const { rows } = await c.query('select * from payout_providers where id = $1 and active', [providerId]);
    const p = rows[0];
    if (!p || !providerEnabled(p, s)) throw new HttpError(400, 'Metode penarikan ini sedang tidak tersedia');
    let number;
    if (p.kind === 'usdt') {
      number = rawNumber.replace(/\s/g, '');
      if (!validAddress(p.network, number)) throw new HttpError(400, addressHint(p.network));
      if (name && !/^[A-Za-z0-9 .,'-]{2,60}$/.test(name)) throw new HttpError(400, 'Nama 2-60 karakter');
      name = name || '-';
    } else {
      number = rawNumber.replace(/[\s-]/g, '');
      if (!/^[A-Za-z .,'-]{3,60}$/.test(name)) throw new HttpError(400, 'Nama pemilik rekening 3-60 huruf');
      if (!/^\d+$/.test(number) || number.length < p.digits_min || number.length > p.digits_max) {
        const len = p.digits_min === p.digits_max ? `${p.digits_min}` : `${p.digits_min}-${p.digits_max}`;
        throw new HttpError(400, `Nomor ${p.name} harus ${len} digit angka`);
      }
    }
    await c.query('select id from users where id = $1 for update', [userId]);
    const list = await listAccounts(userId, c);
    const dup = list.find((a) => Number(a.id) !== accountId && Number(a.provider_id) === providerId && a.account_number === number);
    if (dup) throw new HttpError(409, 'Rekening ini sudah tersimpan');
    if (accountId) {
      if (!list.some((a) => Number(a.id) === accountId)) throw new HttpError(404, 'Rekening tidak ditemukan');
      await noPending(c, userId);
      await c.query(
        `update payout_accounts set provider_id = $3, account_number = $4, account_name = $5, updated_at = now()
         where id = $1 and user_id = $2`, [accountId, userId, providerId, number, name],
      );
      return (await listAccounts(userId, c)).find((a) => Number(a.id) === accountId);
    }
    if (list.length >= MAX_ACCOUNTS) throw new HttpError(409, `Maksimal ${MAX_ACCOUNTS} rekening. Ubah atau hapus salah satu.`);
    const { rows: ins } = await c.query(
      `insert into payout_accounts (user_id, provider_id, account_number, account_name) values ($1, $2, $3, $4) returning id`,
      [userId, providerId, number, name],
    );
    return (await listAccounts(userId, c)).find((a) => Number(a.id) === Number(ins[0].id));
  });
}

/**
 * Ganti seluruh daftar bank/e-wallet (super admin). Yang hilang dari daftar dihapus, atau
 * dinonaktifkan bila masih dipakai rekening blaster.
 */
export async function saveProviders(list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'Daftar bank / e-wallet kosong');
  list = list.filter((p) => p.kind !== 'usdt'); // USDT/Binance dikelola di pengaturan USDT
  if (!list.length) throw new HttpError(400, 'Daftar bank / e-wallet kosong');
  const clean = list.map((p, i) => {
    const kind = p.kind === 'ewallet' ? 'ewallet' : p.kind === 'bank' ? 'bank' : null;
    // USDT/Binance diatur lewat Pengaturan USDT, bukan daftar bank.
    const name = String(p.name ?? '').trim();
    const dmin = Math.round(Number(p.digits_min));
    const dmax = Math.round(Number(p.digits_max));
    if (!kind) throw new HttpError(400, `Baris ${i + 1}: jenis harus Bank atau E-wallet`);
    if (!name || name.length > 40) throw new HttpError(400, `Baris ${i + 1}: nama wajib (maks 40 karakter)`);
    if (!(dmin >= 4 && dmax <= 30 && dmax >= dmin)) throw new HttpError(400, `Baris ${i + 1} (${name}): digit min/maks tidak valid`);
    return { id: Number(p.id) || null, kind, name, dmin, dmax, sort: i + 1 };
  });
  const names = clean.map((p) => p.name.toLowerCase());
  if (new Set(names).size !== names.length) throw new HttpError(400, 'Ada nama bank / e-wallet yang ganda');

  return tx(async (c) => {
    const keep = [];
    // Bebaskan nama dulu agar penukaran nama antar baris tidak bentrok dengan indeks unik.
    await c.query(`update payout_providers set name = name || ' #' || id where kind <> 'usdt'`);
    for (const p of clean) {
      const { rows } = p.id
        ? await c.query(
          `update payout_providers set kind = $2, name = $3, digits_min = $4, digits_max = $5, sort = $6, active = true
           where id = $1 returning id`, [p.id, p.kind, p.name, p.dmin, p.dmax, p.sort])
        : { rows: [] };
      if (rows[0]) { keep.push(rows[0].id); continue; }
      const ins = await c.query(
        `insert into payout_providers (kind, name, digits_min, digits_max, sort) values ($1, $2, $3, $4, $5) returning id`,
        [p.kind, p.name, p.dmin, p.dmax, p.sort],
      );
      keep.push(ins.rows[0].id);
    }
    await c.query(
      `delete from payout_providers p where not (id = any($1::bigint[])) and kind <> 'usdt'
         and not exists (select 1 from payout_accounts a where a.provider_id = p.id)`, [keep],
    );
    // Masih dipakai rekening: nonaktifkan, kembalikan namanya.
    await c.query(
      `update payout_providers p set active = false, name = regexp_replace(p.name, ' #[0-9]+$', '')
       where not (p.id = any($1::bigint[])) and p.kind <> 'usdt'
         and not exists (select 1 from payout_providers q
                         where q.id <> p.id and lower(q.name) = lower(regexp_replace(p.name, ' #[0-9]+$', '')))`, [keep],
    );
    return listProviders({ activeOnly: false }, c);
  });
}
