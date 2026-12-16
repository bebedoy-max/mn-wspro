// Pemilih kode negara untuk nomor target (seperti WS Pro web): tombol "ID +62" + daftar dengan pencarian.
import { COUNTRIES, countryByIso } from './countries.js';
import { esc } from './lib.js';

const load = (key) => { try { return localStorage.getItem(key) || 'ID'; } catch { return 'ID'; } };
const save = (key, iso) => { try { localStorage.setItem(key, iso); } catch { /* abaikan */ } };

/** Negara dari nomor internasional (kode terpanjang yang cocok), mis. 8562057462914 -> LA. */
export function isoFromPhone(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (!d) return null;
  const hit = COUNTRIES.filter((c) => d.startsWith(c.dial)).sort((a, b) => b.dial.length - a.dial.length || (a.iso === 'ID' ? -1 : 0))[0];
  return hit?.iso || null;
}

/** Rapikan nomor seperti server (src/message.js normalizePhone) untuk contoh hasil. */
export function normalizeLike(raw, dial) {
  const s = String(raw ?? '').trim();
  let d = s.replace(/\D/g, '');
  if (!d) return null;
  if (s.startsWith('+')) { /* sudah internasional */ } else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = dial + d.slice(1);
  else if (!d.startsWith(dial)) d = dial + d;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

/** Pasang pemilih di [host]; mengembalikan { get dial(), get iso() }. onChange dipanggil saat negara berubah. */
export function countryPicker(host, onChange, { key = 'mnw_target_country', initialIso = null } = {}) {
  let iso = initialIso || load(key);
  host.classList.add('cpick');
  const render = () => {
    const c = countryByIso(iso);
    host.innerHTML = `<button type="button" class="cpick-btn" aria-haspopup="listbox"><span class="iso">${c.iso}</span> <b>+${c.dial}</b> <span class="caret">▾</span></button>
      <div class="cpick-pop hidden"><input class="cpick-search" placeholder="Cari negara atau kode" autocomplete="off"><div class="cpick-list" role="listbox"></div></div>`;
  };
  const list = (q = '') => {
    const t = q.trim().toLowerCase().replace(/^\+/, '');
    const rows = COUNTRIES.filter((c) => !t || c.name.toLowerCase().includes(t) || c.iso.toLowerCase() === t || c.dial.startsWith(t));
    host.querySelector('.cpick-list').innerHTML = rows.map((c) => `<button type="button" class="cpick-item ${c.iso === iso ? 'on' : ''}" data-iso="${c.iso}">
      <span class="iso">${c.iso}</span><span class="nm">${esc(c.name)}</span><span class="dl">+${c.dial}</span>${c.iso === iso ? '<span class="ck">✓</span>' : ''}</button>`).join('')
      || '<p class="muted small" style="padding:8px">Negara tidak ditemukan</p>';
  };
  // Naikkan kartu/modal pembungkus saat daftar terbuka agar tidak tertutup kartu berikutnya. Pakai kelas, bukan
  // :has(), karena WebView Android lama belum mendukung :has().
  const sync = () => {
    const open = !host.querySelector('.cpick-pop')?.classList.contains('hidden');
    host.closest('.panel, dialog .modal-body')?.classList.toggle('cpick-open', open);
  };
  render();
  host.addEventListener('click', (e) => {
    if (e.target.closest('.cpick-btn')) {
      const pop = host.querySelector('.cpick-pop');
      pop.classList.toggle('hidden');
      if (!pop.classList.contains('hidden')) { list(); const s = host.querySelector('.cpick-search'); s.value = ''; s.focus(); }
      sync();
      return;
    }
    const it = e.target.closest('.cpick-item');
    if (it) { iso = it.dataset.iso; save(key, iso); render(); sync(); onChange?.(); }
  });
  host.addEventListener('input', (e) => { if (e.target.classList.contains('cpick-search')) list(e.target.value); });
  document.addEventListener('click', (e) => { if (!host.contains(e.target)) { host.querySelector('.cpick-pop')?.classList.add('hidden'); sync(); } });
  return { get dial() { return countryByIso(iso).dial; }, get iso() { return iso; } };
}
