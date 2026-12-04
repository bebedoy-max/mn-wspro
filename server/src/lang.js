// Bahasa landing page & panduan PDF: ?lang= (disimpan di cookie) > cookie > negara dari IP > Inggris.
// Negara dicari offline (database GeoLite2 dari paket geoip-country; tidak ada IP yang dikirim keluar).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let geoip = null;
try { geoip = require('geoip-country'); } catch (e) { console.error('[lang] geoip-country tidak tersedia:', e.message); }

export const LANGS = ['en', 'id', 'zh', 'hi', 'ur'];
export const DEFAULT_LANG = 'en';
const BY_COUNTRY = { ID: 'id', CN: 'zh', HK: 'zh', MO: 'zh', TW: 'zh', IN: 'hi', PK: 'ur' };
const COOKIE = 'apro_lang';

export function countryOf(ip) {
  if (!geoip || !ip) return null;
  const clean = String(ip).replace(/^::ffff:/, '');
  try { return geoip.lookup(clean)?.country || null; } catch { return null; }
}

const cookieLang = (req) => {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-z]{2})`).exec(req.headers.cookie || '');
  return m && LANGS.includes(m[1]) ? m[1] : null;
};

/** Bahasa untuk permintaan ini. Pilihan manual (?lang=) diingat 1 tahun lewat cookie (res = null: hanya membaca). */
export function pickLang(req, res) {
  const q = String(req.query?.lang || '').toLowerCase();
  if (res && LANGS.includes(q)) {
    res.cookie(COOKIE, q, { maxAge: 365 * 24 * 3600 * 1000, sameSite: 'lax', httpOnly: false });
    return q;
  }
  return cookieLang(req) || BY_COUNTRY[countryOf(req.ip)] || DEFAULT_LANG;
}
