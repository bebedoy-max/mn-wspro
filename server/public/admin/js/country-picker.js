// Pemilih kode negara untuk nomor target (seperti WS Pro web): tombol "ID +62" + daftar dengan pencarian.
import { COUNTRIES, countryByIso } from './countries.js';
import { esc } from './lib.js';

const KEY = 'mnw_target_country';
const load = () => { try { return localStorage.getItem(KEY) || 'ID'; } catch { return 'ID'; } };
const save = (iso) => { try { localStorage.setItem(KEY, iso); } catch { /* abaikan */ } };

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
export function countryPicker(host, onChange) {
  let iso = load();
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
  render();
  host.addEventListener('click', (e) => {
    if (e.target.closest('.cpick-btn')) {
      const pop = host.querySelector('.cpick-pop');
      pop.classList.toggle('hidden');
      if (!pop.classList.contains('hidden')) { list(); const s = host.querySelector('.cpick-search'); s.value = ''; s.focus(); }
      return;
    }
    const it = e.target.closest('.cpick-item');
    if (it) { iso = it.dataset.iso; save(iso); render(); onChange?.(); }
  });
  host.addEventListener('input', (e) => { if (e.target.classList.contains('cpick-search')) list(e.target.value); });
  document.addEventListener('click', (e) => { if (!host.contains(e.target)) host.querySelector('.cpick-pop')?.classList.add('hidden'); });
  return { get dial() { return countryByIso(iso).dial; }, get iso() { return iso; } };
}
