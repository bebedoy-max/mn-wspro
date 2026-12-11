import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from './db.js';
import { HttpError } from './errors.js';
import { effectivePerms } from './permissions.js';

const SECRET = process.env.JWT_SECRET || '';
if (!SECRET || SECRET.length < 16) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET wajib diisi (minimal 16 karakter)');
  }
  console.warn('[auth] JWT_SECRET belum diisi; memakai kunci pengembangan. Jangan dipakai di produksi.');
}
const KEY = SECRET || 'dev-only-secret-change-me';

export const hashPassword = (p) => bcrypt.hash(p, 10);
export const checkPassword = (p, hash) => bcrypt.compare(p, hash);

export function signToken(user) {
  return jwt.sign({ sub: String(user.id), role: user.role }, KEY, { expiresIn: '30d' });
}

export function validateCredentials(username, password) {
  const u = String(username ?? '').trim();
  const p = String(password ?? '');
  if (!/^[a-zA-Z0-9_.]{3,32}$/.test(u)) {
    throw new HttpError(400, 'Username 3-32 karakter: huruf, angka, titik, garis bawah');
  }
  if (p.length < 6 || p.length > 128) throw new HttpError(400, 'Kata sandi minimal 6 karakter');
  return { username: u, password: p };
}

export async function requireAuth(req, _res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!token) throw new HttpError(401, 'Silakan login');
    let payload;
    try {
      payload = jwt.verify(token, KEY);
    } catch {
      throw new HttpError(401, 'Sesi berakhir, silakan login lagi');
    }
    const { rows } = await pool.query(
      `update users set last_seen_at = now() where id = $1
       returning id, username, role, active, blacklist_reason, permissions`,
      [payload.sub],
    );
    const user = rows[0];
    if (!user) throw new HttpError(401, 'Akun tidak ditemukan');
    if (!user.active) throw new HttpError(403, blockedMessage(user));
    delete user.blacklist_reason;
    user.perms = effectivePerms(user);
    delete user.permissions;
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export const STAFF_ROLES = ['superadmin', 'admin'];
export const isStaff = (role) => STAFF_ROLES.includes(role);

export function blockedMessage(user) {
  return user.blacklist_reason ? `Akun diblacklist: ${user.blacklist_reason}` : 'Akun diblacklist admin';
}

/** Admin atau super admin. */
export function requireAdmin(req, _res, next) {
  if (!isStaff(req.user?.role)) return next(new HttpError(403, 'Khusus admin'));
  next();
}

export function requireSuperAdmin(req, _res, next) {
  if (req.user?.role !== 'superadmin') return next(new HttpError(403, 'Khusus super admin'));
  next();
}
