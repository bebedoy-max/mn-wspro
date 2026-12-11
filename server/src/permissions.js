// Hak akses admin biasa. Super admin selalu punya semuanya.
// Admin yang BELUM diatur (permissions null) memakai hak bawaan (legacy) = kemampuan admin sebelum fitur ini,
// jadi memasang fitur ini tidak mengubah apa pun sampai super admin mengaturnya.
import { HttpError } from './errors.js';

export const PERMISSION_GROUPS = [
  ['pages', 'Halaman yang boleh dibuka'],
  ['campaigns', 'Kampanye'],
  ['users', 'Pengguna (blaster)'],
  ['withdrawals', 'Penarikan'],
  ['seeds', 'Nomor pantau & kecurangan'],
  ['data', 'Data'],
];

// [kunci, grup, judul, keterangan, bawaan admin lama]
export const PERMISSIONS = [
  ['page.campaigns', 'pages', 'Kampanye', 'Melihat daftar kampanye, progres, dan nomor target', true],
  ['page.users', 'pages', 'Pengguna', 'Melihat daftar dan detail blaster', true],
  ['page.withdrawals', 'pages', 'Penarikan', 'Melihat pengajuan penarikan', true],
  ['page.reports', 'pages', 'Laporan', 'Rekap harian dan Analisa Rate C2', true],
  ['page.seeds', 'pages', 'Nomor Pantau', 'Melihat nomor pantau dan catatan kecurangan', true],
  ['campaigns.manage', 'campaigns', 'Kelola kampanye', 'Buat, ubah pesan, tambah nomor, gambar, duplikat, hapus', true],
  ['campaigns.run', 'campaigns', 'Jalankan / jeda kampanye', 'Termasuk "Jeda semua" di dasbor dan antre ulang nomor gagal', true],
  ['users.create', 'users', 'Buat akun blaster', 'Menambah akun blaster baru', true],
  ['users.block', 'users', 'Blacklist / buka blacklist', 'Memblokir atau membuka akun blaster', false],
  ['users.reset_password', 'users', 'Reset kata sandi', 'Mengganti kata sandi akun blaster', false],
  ['users.reset_telegram', 'users', 'Reset Telegram', 'Melepas Telegram yang terhubung ke akun blaster', false],
  ['users.fraud', 'users', 'Tindak lanjut kecurangan', 'Batalkan reward, tahan penarikan, selesaikan dugaan kecurangan', false],
  ['wd.process', 'withdrawals', 'Proses penarikan', 'Menyetujui atau menolak penarikan', true],
  ['wd.recap', 'withdrawals', 'Rekap per admin', 'Melihat tab rekap penarikan per admin', false],
  ['seeds.manage', 'seeds', 'Kelola nomor pantau', 'Tambah, pasang, nonaktifkan, lepas, hapus nomor pantau', true],
  ['data.export', 'data', 'Unduh Excel', 'Unduh laporan, daftar pengguna, penarikan, dan laporan kampanye', true],
];

export const ALL_PERMS = PERMISSIONS.map((p) => p[0]);
export const LEGACY_PERMS = PERMISSIONS.filter((p) => p[4]).map((p) => p[0]);

export const PERMISSION_PRESETS = [
  ['view', 'Lihat saja (tamu)', ALL_PERMS.filter((k) => k.startsWith('page.'))],
  ['wd', 'Petugas penarikan', ['page.users', 'page.withdrawals', 'wd.process']],
  ['legacy', 'Bawaan admin', LEGACY_PERMS],
  ['all', 'Semua', ALL_PERMS],
  ['none', 'Kosongkan', []],
];

export function sanitizePerms(input) {
  const ok = new Set(ALL_PERMS);
  return [...new Set((Array.isArray(input) ? input : []).map(String).filter((k) => ok.has(k)))];
}

/** Hak efektif sebuah akun (dari baris users dengan kolom role & permissions). */
export function effectivePerms(user) {
  if (user?.role === 'superadmin') return ALL_PERMS;
  if (user?.role !== 'admin') return [];
  return Array.isArray(user.permissions) ? sanitizePerms(user.permissions) : LEGACY_PERMS;
}

export const can = (user, key) => user?.role === 'superadmin' || (user?.perms || effectivePerms(user)).includes(key);

export const PERM_LABEL = Object.fromEntries(PERMISSIONS.map((p) => [p[0], p[2]]));

/** Middleware: wajib punya salah satu hak yang disebut. */
export function perm(...keys) {
  return (req, _res, next) => {
    if (keys.some((k) => can(req.user, k))) return next();
    next(new HttpError(403, `Anda tidak punya hak akses: ${PERM_LABEL[keys[0]] || keys[0]}. Hubungi super admin.`));
  };
}
