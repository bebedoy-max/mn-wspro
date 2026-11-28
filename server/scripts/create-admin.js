// Buat atau perbarui akun SUPER ADMIN (maks 2): npm run create-admin -- <username> <password>
// Admin biasa dibuat/diangkat dari halaman admin oleh super admin.
import { pool } from '../src/db.js';
import { hashPassword, validateCredentials } from '../src/auth.js';

const [, , u, p] = process.argv;
if (!u || !p) {
  console.error('Pemakaian: npm run create-admin -- <username> <password>');
  process.exit(1);
}
const { username, password } = validateCredentials(u, p);
try {
  await pool.query(
    `insert into users (username, password_hash, role) values ($1, $2, 'superadmin')
     on conflict (lower(username)) do update
       set password_hash = excluded.password_hash, role = 'superadmin', active = true`,
    [username, await hashPassword(password)],
  );
  console.log(`Super admin "${username}" siap.`);
} catch (err) {
  console.error(err.code === 'P0001' ? `Gagal: ${err.message}` : err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
