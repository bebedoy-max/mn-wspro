// Jalankan semua file db/migrations/*.sql yang belum pernah dijalankan (urut nama file).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

await pool.query(`create table if not exists schema_migrations (
  name text primary key, applied_at timestamptz not null default now())`);
const done = new Set((await pool.query('select name from schema_migrations')).rows.map((r) => r.name));
const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

for (const f of files) {
  if (done.has(f)) continue;
  const sql = await fs.readFile(path.join(dir, f), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query(sql);
    await client.query('insert into schema_migrations (name) values ($1)', [f]);
    await client.query('commit');
    console.log(`migrasi ${f} selesai`);
  } catch (err) {
    await client.query('rollback');
    console.error(`migrasi ${f} gagal:`, err.message);
    process.exitCode = 1;
    break;
  } finally {
    client.release();
  }
}
await pool.end();
