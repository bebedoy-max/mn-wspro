// Buat atau perbarui akun admin: npm run create-admin -- <username> <password>
import { pool } from '../src/db.js';
import { hashPassword, validateCredentials } from '../src/auth.js';

const [, , u, p] = process.argv;
if (!u || !p) {
  console.error('Pemakaian: npm run create-admin -- <username> <password>');
  process.exit(1);
}
const { username, password } = validateCredentials(u, p);
await pool.query(
  `insert into users (username, password_hash, role) values ($1, $2, 'admin')
   on conflict (lower(username)) do update set password_hash = excluded.password_hash, role = 'admin', active = true`,
  [username, await hashPassword(password)],
);
console.log(`Admin "${username}" siap.`);
await pool.end();
