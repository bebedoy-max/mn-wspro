/**
 * Ubah nomor ke format internasional tanpa "+": 0812... -> 62812...
 * Mengembalikan null bila panjangnya tidak masuk akal.
 */
/**
 * Rapikan nomor ke format internasional tanpa "+".
 *   +55 11 9...  / 0055...  -> dipakai apa adanya (sudah internasional)
 *   0812...                 -> kode negara terpilih + 812...
 *   62812... (diawali kode negara terpilih) -> apa adanya
 *   812...                  -> kode negara terpilih + 812...
 */
/**
 * Negara yang angka 0 di depan nomornya BAGIAN dari nomor (bukan awalan panggilan lokal), jadi tidak dibuang:
 * Pantai Gading +225 07 xx xx xx xx, Benin +229 01 xx xx xx xx (10 digit), Kongo +242 06 xxx xx xx.
 * `len` = panjang nomor nasional; bila diketik tanpa 0 (kurang satu digit), 0 ditambahkan.
 */
const KEEP_ZERO = { 225: 10, 229: 10, 242: 9 };

export function normalizePhone(raw, defaultCountry = '62') {
  const s = String(raw ?? '').trim();
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  const keep = KEEP_ZERO[defaultCountry];
  if (s.startsWith('+')) { /* sudah internasional */ }
  else if (d.startsWith('00')) d = d.slice(2);
  else if (keep && d.startsWith(defaultCountry) && d.length === defaultCountry.length + keep) { /* sudah lengkap */ }
  else if (keep && d.startsWith('0')) d = defaultCountry + d;
  else if (keep && d.length === keep - 1) d = defaultCountry + '0' + d;
  else if (d.startsWith('0')) d = defaultCountry + d.slice(1);
  else if (!d.startsWith(defaultCountry)) d = defaultCountry + d;
  if (d.length < 8 || d.length > 15) return null;
  return d;
}

/**
 * Nomor WhatsApp milik worker (bisa nomor luar negeri): diawali 0 / 8 = Indonesia, diawali + atau
 * kode negara lain = dipakai apa adanya. Berbeda dengan nomor target yang memakai kode negara terpilih.
 */
export function normalizeOwnPhone(raw) {
  const s = String(raw ?? '').trim();
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  if (s.startsWith('+')) { /* sudah internasional */ }
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '62' + d.slice(1);
  // Tanpa 0: hanya nomor pendek (9-11 digit, mis. 812 3456 7890) yang dianggap Indonesia; nomor luar negeri
  // yang diawali 8 (Laos 856, Tiongkok 86, ...) lebih panjang dan dipakai apa adanya.
  else if (d.startsWith('8') && d.length >= 9 && d.length <= 11) d = '62' + d;
  if (d.length < 8 || d.length > 15) return null;
  return d;
}

function splitCsvLine(line) {
  return line.split(/[,;\t|]/).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
}

/**
 * Baca daftar target dari teks: satu baris per nomor.
 *   6281234567890
 *   081234567890,Budi
 * Atau CSV dengan baris judul, misal "phone,nama,kota" -> {nama} dan {kota} bisa dipakai di pesan.
 */
export function parseTargets(text, defaultCountry = '62') {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return { targets: [], invalid: [], duplicates: 0 };

  let headers = null;
  const first = splitCsvLine(lines[0]);
  if (first.length > 1 && !/\d{6,}/.test(first[0])) {
    headers = first.map((h) => h.toLowerCase());
    lines.shift();
  }
  const phoneCol = headers
    ? Math.max(0, headers.findIndex((h) => /^(phone|nomor|no|hp|wa|number|telepon)$/.test(h)))
    : 0;

  const seen = new Set();
  const targets = [];
  const invalid = [];
  let duplicates = 0;
  for (const line of lines) {
    const cols = splitCsvLine(line);
    const phone = normalizePhone(cols[phoneCol], defaultCountry);
    if (!phone) {
      invalid.push(line);
      continue;
    }
    if (seen.has(phone)) {
      duplicates++;
      continue;
    }
    seen.add(phone);
    const vars = {};
    if (headers) {
      headers.forEach((h, i) => {
        if (i !== phoneCol && h && cols[i] !== undefined) vars[h] = cols[i];
      });
    } else if (cols[1]) {
      vars.nama = cols[1];
    }
    targets.push({ phone, vars });
  }
  return { targets, invalid, duplicates };
}

/**
 * Isi template pesan:
 *   {nama}            -> variabel dari daftar target (kosong bila tidak ada)
 *   {Halo|Hai|Pagi}   -> spintax, dipilih acak agar tiap pesan sedikit berbeda
 * Spintax boleh bersarang: {Halo|{Hai|Hei}}.
 */
export function renderMessage(template, vars = {}, rnd = Math.random) {
  const lower = {};
  for (const [k, v] of Object.entries(vars || {})) lower[k.toLowerCase()] = v == null ? '' : String(v);

  const KEEP_OPEN = '\u0000';
  const KEEP_CLOSE = '\u0001';
  let s = String(template ?? '');
  for (let i = 0; i < 20 && /\{[^{}]*\}/.test(s); i++) {
    s = s.replace(/\{([^{}]*)\}/g, (_m, inner) => {
      if (inner.includes('|')) {
        const opts = inner.split('|').map((o) => o.trim());
        return opts[Math.floor(rnd() * opts.length) % opts.length];
      }
      const key = inner.trim().toLowerCase();
      if (/^[a-z0-9_]+$/.test(key)) return lower[key] ?? '';
      return KEEP_OPEN + inner + KEEP_CLOSE; // bukan variabel/spintax: biarkan apa adanya
    });
  }
  return s.split(KEEP_OPEN).join('{').split(KEEP_CLOSE).join('}');
}

/**
 * Placeholder {kata} di template yang bukan spintax dan bukan variabel yang dikenal.
 * Contoh salah ketik: {HaloIHai} (huruf I, bukan garis |) akan dikosongkan saat dikirim.
 */
export function unknownPlaceholders(template, knownVars = []) {
  const known = new Set(['nama', ...knownVars.map((k) => String(k).toLowerCase())]);
  const out = new Set();
  // Hanya placeholder terdalam tanpa '|' (variabel); spintax diperiksa terpisah.
  for (const m of String(template ?? '').matchAll(/\{([^{}|]*)\}/g)) {
    const key = m[1].trim().toLowerCase();
    if (/^[a-z0-9_]+$/.test(key) && !known.has(key)) out.add(m[0]);
  }
  return [...out];
}
