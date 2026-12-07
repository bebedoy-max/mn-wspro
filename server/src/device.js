// Sidik perangkat blaster (anti kecurangan). APK 1.10.5+ mengirim header di setiap permintaan:
//   X-App-Build, X-App-Sig, X-App-Pkg  : versi, tanda tangan, & nama paket APK APRO (APK dimodifikasi = tanda tangan beda)
//   X-WA                               : "paket|versi|sha256 tanda tangan" WhatsApp yang dipakai (WA modifikasi = tanda tangan beda)
//   X-Acc                              : layanan aksesibilitas lain yang aktif (auto-klik / makro)
//   X-Dev                              : "merek model|SDK"
// Disimpan di users.device (ditulis bila berubah atau tiap 10 menit).
import { pool } from './db.js';
import { HttpError } from './errors.js';
import { getSettings } from './settings.js';

/** Tanda tangan resmi WhatsApp & WhatsApp Business (SHA-256 sertifikat). */
export const OFFICIAL_WA_CERTS = ['3987d043d10aefaf5a8710b3671418fe57e0e19b653c9df82558feb5ffce5d44'];

const hex = (v) => (/^[0-9a-f]{64}$/.test(v) ? v : null);
const txt = (v, n) => String(v ?? '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, n);

export function parseDevice(req) {
  const wa = req.get('x-wa');
  const build = req.get('x-app-build');
  if (!wa && !build) return null;
  const [waPkg, waVer, waCert] = txt(wa, 200).split('|');
  const [model, sdk] = txt(req.get('x-dev'), 120).split('|');
  return {
    app_build: Number(build) || null,
    app_sig: hex(txt(req.get('x-app-sig'), 64)),
    app_pkg: txt(req.get('x-app-pkg'), 80) || null,
    wa_pkg: txt(waPkg, 80) || null,
    wa_ver: txt(waVer, 40) || null,
    wa_cert: hex(waCert || ''),
    acc: txt(req.get('x-acc'), 400).split(',').map((x) => x.trim()).filter(Boolean),
    model: model || null,
    sdk: Number(sdk) || null,
  };
}

/** Sertifikat WhatsApp dianggap resmi? null = belum diketahui (APK lama / gagal dibaca). */
export function waOfficial(device, s) {
  if (!device?.wa_cert) return null;
  return [...OFFICIAL_WA_CERTS, ...(s?.wa_extra_certs || [])].includes(device.wa_cert);
}

const lastWrite = new Map(); // userId -> { key, at }
/** Middleware (setelah requireAuth): simpan sidik perangkat. */
export function trackDevice(req, _res, next) {
  const d = parseDevice(req);
  if (!d || !req.user?.id) return next();
  req.device = d;
  const key = JSON.stringify(d);
  const prev = lastWrite.get(req.user.id);
  if (prev && prev.key === key && Date.now() - prev.at < 10 * 60_000) return next();
  lastWrite.set(req.user.id, { key, at: Date.now() });
  pool.query('update users set device = $2, device_at = now() where id = $1', [req.user.id, d])
    .catch((e) => console.error('[perangkat]', e.message));
  return next();
}

/** Dipanggil sebelum klaim tugas: tolak WhatsApp modifikasi bila diaktifkan admin. */
export async function assertDeviceAllowed(req) {
  const s = await getSettings();
  if (!s.block_unofficial_wa || !req.device) return;
  if (waOfficial(req.device, s) === false) {
    throw new HttpError(403, 'WhatsApp yang dipakai bukan WhatsApp resmi (modifikasi seperti GB / FM / YO WhatsApp). Pasang WhatsApp resmi dari Play Store untuk melanjutkan.');
  }
}

/** Ringkasan untuk admin: kelompok tanda tangan WhatsApp & APK APRO dari blaster aktif 7 hari terakhir. */
export async function deviceSummary() {
  const s = await getSettings();
  const { rows } = await pool.query(
    `select id, username, device, device_at from users
     where role = 'blaster' and device is not null and device_at > now() - interval '7 days'`,
  );
  const group = (keyFn) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r.device) || '-';
      if (!m.has(k)) m.set(k, { key: k, count: 0, users: [] });
      const g = m.get(k);
      g.count++;
      if (g.users.length < 30) g.users.push(r.username);
    }
    return [...m.values()].sort((a, b) => b.count - a.count);
  };
  const wa = group((d) => d.wa_cert).map((g) => ({ ...g, official: g.key === '-' ? null : [...OFFICIAL_WA_CERTS, ...(s.wa_extra_certs || [])].includes(g.key) }));
  const app = group((d) => d.app_sig);
  const acc = [];
  for (const r of rows) if (r.device.acc?.length) acc.push({ username: r.username, acc: r.device.acc });
  return { total: rows.length, wa, app, acc: acc.slice(0, 100), block_unofficial_wa: s.block_unofficial_wa, wa_extra_certs: s.wa_extra_certs };
}
