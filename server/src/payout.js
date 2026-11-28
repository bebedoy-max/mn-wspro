// Rekening penarikan blaster dan daftar bank/e-wallet.
import { pool, tx } from './db.js';
import { HttpError } from './errors.js';

export async function listProviders({ activeOnly = true } = {}, db = pool) {
  const { rows } = await db.query(
    `select id, kind, name, digits_min, digits_max, active from payout_providers
     ${activeOnly ? 'where active' : ''} order by kind, sort, name`,
  );
  return rows;
}

export async function getAccount(userId, db = pool) {
  const { rows } = await db.query(
    `select a.provider_id, p.name as provider, p.kind, a.account_number, a.account_name, p.active
     from payout_accounts a join payout_providers p on p.id = a.provider_id where a.user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

/** Simpan rekening (satu per akun). Nomor harus angka sesuai panjang digit bank/e-wallet. */
export async function saveAccount(userId, body) {
  const providerId = Number(body?.provider_id);
  const number = String(body?.account_number ?? '').replace(/[\s-]/g, '');
  const name = String(body?.account_name ?? '').trim().replace(/\s+/g, ' ');
  if (!Number.isInteger(providerId)) throw new HttpError(400, 'Pilih bank / e-wallet');
  if (!/^[A-Za-z .,'-]{3,60}$/.test(name)) throw new HttpError(400, 'Nama pemilik rekening 3-60 huruf');
  return tx(async (c) => {
    const { rows } = await c.query('select * from payout_providers where id = $1 and active', [providerId]);
    const p = rows[0];
    if (!p) throw new HttpError(400, 'Bank / e-wallet tidak tersedia');
    if (!/^\d+$/.test(number) || number.length < p.digits_min || number.length > p.digits_max) {
      const len = p.digits_min === p.digits_max ? `${p.digits_min}` : `${p.digits_min}-${p.digits_max}`;
      throw new HttpError(400, `Nomor ${p.name} harus ${len} digit angka`);
    }
    const pending = await c.query(
      `select 1 from withdrawals where user_id = $1 and status = 'pending' limit 1`, [userId],
    );
    if (pending.rowCount) throw new HttpError(409, 'Rekening tidak bisa diubah saat ada penarikan yang sedang diproses');
    await c.query(
      `insert into payout_accounts (user_id, provider_id, account_number, account_name) values ($1, $2, $3, $4)
       on conflict (user_id) do update set provider_id = excluded.provider_id,
         account_number = excluded.account_number, account_name = excluded.account_name, updated_at = now()`,
      [userId, providerId, number, name],
    );
    return getAccount(userId, c);
  });
}

/**
 * Ganti seluruh daftar bank/e-wallet (super admin). Yang hilang dari daftar dihapus, atau
 * dinonaktifkan bila masih dipakai rekening blaster.
 */
export async function saveProviders(list) {
  if (!Array.isArray(list) || !list.length) throw new HttpError(400, 'Daftar bank / e-wallet kosong');
  const clean = list.map((p, i) => {
    const kind = p.kind === 'ewallet' ? 'ewallet' : p.kind === 'bank' ? 'bank' : null;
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
    await c.query(`update payout_providers set name = name || ' #' || id`);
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
      `delete from payout_providers p where not (id = any($1::bigint[]))
         and not exists (select 1 from payout_accounts a where a.provider_id = p.id)`, [keep],
    );
    // Masih dipakai rekening: nonaktifkan, kembalikan namanya.
    await c.query(
      `update payout_providers p set active = false, name = regexp_replace(p.name, ' #[0-9]+$', '')
       where not (p.id = any($1::bigint[]))
         and not exists (select 1 from payout_providers q
                         where q.id <> p.id and lower(q.name) = lower(regexp_replace(p.name, ' #[0-9]+$', '')))`, [keep],
    );
    return listProviders({ activeOnly: false }, c);
  });
}
