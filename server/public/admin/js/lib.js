// Komponen & utilitas bersama halaman admin (gaya konsol WS Pro web).

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
export const num = (n) => Number(n || 0).toLocaleString('id-ID');
export const rp = (n) => 'Rp' + Math.round(Number(n || 0)).toLocaleString('id-ID');
export const rpShort = (n) => {
  const v = Number(n || 0);
  if (Math.abs(v) >= 1e9) return 'Rp' + (v / 1e9).toFixed(1).replace('.', ',') + ' M';
  if (Math.abs(v) >= 1e6) return 'Rp' + (v / 1e6).toFixed(1).replace('.', ',') + ' jt';
  return rp(v);
};
export const time = (t) => (t ? new Date(t).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '-');
export const date = (t) => (t ? new Date(t).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
export const clock = (t) => (t ? new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '-');
export function ago(t) {
  if (!t) return '-';
  const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000);
  if (s < 60) return 'baru saja';
  if (s < 3600) return `${Math.floor(s / 60)} mnt lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
}
export const duration = (min) => {
  if (min === null || min === undefined) return '-';
  if (min < 60) return `${min} mnt`;
  return `${Math.floor(min / 60)} j ${min % 60} mnt`;
};

// ---------- Sesi & API ----------
// Admin dan aplikasi worker memakai kunci token berbeda (window.MNW_TOKEN_KEY diisi oleh /app).
const TOKEN_KEY = (typeof window !== 'undefined' && window.MNW_TOKEN_KEY) || 'mnw_admin_token';
export const session = {
  get token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } },
  set token(v) { try { if (v) localStorage.setItem(TOKEN_KEY, v); else localStorage.removeItem(TOKEN_KEY); } catch { /* diblokir */ } },
  me: null,
};
export const isSuper = () => session.me?.role === 'superadmin';
/** Hak akses admin (super admin selalu boleh). Server tetap memeriksa ulang setiap permintaan. */
export const can = (key) => isSuper() || !!session.me?.perms?.includes(key);

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + session.token },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { onUnauthorized(); throw new Error(data.error || 'Silakan login'); }
  if (!res.ok) throw Object.assign(new Error(data.error || `Gagal (${res.status})`), { status: res.status, data });
  return data;
}

export async function download(params, btn) {
  const old = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.textContent = 'Menyiapkan...'; }
  try {
    const res = await fetch('/api/admin/reports/export?' + new URLSearchParams(params), {
      headers: { authorization: 'Bearer ' + session.token },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Gagal mengunduh');
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'laporan.xlsx';
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (ex) {
    toast(ex.message, 'bad');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = old; }
  }
}

// ---------- Ikon (garis, gaya lucide) ----------
const P = {
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
  battery: '<rect width="16" height="10" x="2" y="7" rx="2" ry="2"/><line x1="22" x2="22" y1="11" y2="13"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  bank: '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
};
export const icon = (name, cls = '') =>
  `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

// ---------- Komponen HTML ----------
export const pageHead = (title, desc, actions = '') => `
  <div class="page-head">
    <div><h1>${esc(title)}</h1>${desc ? `<p>${desc}</p>` : ''}</div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </div>`;

/** Kartu statistik: label kecil, nilai besar, petunjuk, ikon bernada, bar progres opsional. */
export function stat({ label, value, hint = '', iconName = '', tone = 'primary', progress, unit = '', action = '' }) {
  return `<div class="stat">
    <div class="stat-top">
      <div class="stat-main">
        <span class="stat-label">${esc(label)}</span>
        <span class="stat-value">${value}${unit ? `<small> ${esc(unit)}</small>` : ''}</span>
        ${hint ? `<span class="stat-hint">${hint}</span>` : ''}
      </div>
      ${iconName ? `<span class="stat-ic tone-${tone}">${icon(iconName)}</span>` : ''}
    </div>
    ${progress !== undefined ? `<div class="bar"><i style="width:${Math.max(2, Math.min(100, progress || 0))}%"></i></div>` : ''}
    ${action}
  </div>`;
}

export const panel = ({ title = '', desc = '', actions = '', body = '', cls = '', bodyCls = '' }) => `
  <section class="panel ${cls}">
    ${title || actions ? `<div class="panel-head"><div><h2>${title}</h2>${desc ? `<p>${desc}</p>` : ''}</div>${actions ? `<div class="panel-actions">${actions}</div>` : ''}</div>` : ''}
    <div class="panel-body ${bodyCls}">${body}</div>
  </section>`;

export const tabs = (items, active, attr = 'data-tab') => `<div class="tabs" role="tablist">${items
  .map(([key, label, count]) => `<button type="button" ${attr}="${key}" class="${key === active ? 'active' : ''}">${esc(label)}${count !== undefined && count !== null ? ` <span class="count">${num(count)}</span>` : ''}</button>`)
  .join('')}</div>`;

export const empty = (title, desc = '') => `<div class="empty"><p>${esc(title)}</p>${desc ? `<span>${desc}</span>` : ''}</div>`;

export function table(headers, rows, emptyText = 'Belum ada data', cls = '') {
  return `<div class="tbl-wrap"><table class="tbl ${cls}">
    <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${headers.length}">${empty(emptyText)}</td></tr>`}</tbody>
  </table></div>`;
}

export function pager(page, size, total, attr = 'data-page') {
  const pages = Math.max(1, Math.ceil(Number(total) / size));
  if (total <= size) return total ? `<div class="pager"><span>${num(total)} data</span></div>` : '';
  const from = (page - 1) * size + 1;
  const to = Math.min(total, page * size);
  return `<div class="pager"><span>${num(from)}–${num(to)} dari ${num(total)}</span>
    <div><button class="ghost sm" ${attr}="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Sebelumnya</button>
    <span class="muted">Hal ${page}/${pages}</span>
    <button class="ghost sm" ${attr}="${page + 1}" ${page >= pages ? 'disabled' : ''}>Berikutnya</button></div></div>`;
}

const STATUS = {
  draft: ['Draft', 'muted'], running: ['Berjalan', 'ok'], paused: ['Dijeda', 'warn'], completed: ['Selesai', 'info'],
  pending: ['Menunggu', 'warn'], claimed: ['Dikerjakan', 'info'], sent: ['Centang 1', 'ok'], delivered: ['Centang 2', 'ok'],
  read: ['Dibaca', 'ok'], unconfirmed: ['Tanpa centang', 'warn'], failed: ['Gagal', 'bad'], invalid: ['Tidak terdaftar', 'bad'],
  approved: ['Dibayar', 'ok'], rejected: ['Ditolak', 'bad'],
  sending: ['Mengirim', 'ok'], standby: ['Standby', 'info'], offline: ['Offline', 'muted'], blacklist: ['Blacklist', 'bad'],
  superadmin: ['Super Admin', 'brand'], admin: ['Admin', 'info'], blaster: ['Blaster', 'muted'],
};
export const badge = (key, label) => {
  const [text, tone] = STATUS[key] || [key, 'muted'];
  return `<span class="badge tone-${tone}">${esc(label || text)}</span>`;
};
export const statusLabel = (key) => (STATUS[key] || [key])[0];

export function avatar(name) {
  const s = String(name || '?');
  const initials = s.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '?';
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="avatar" style="--h:${h}">${esc(initials)}</span>`;
}

// ---------- Alur pengiriman kampanye (seperti WS Pro web) ----------
/** Kotak alur: terkirim -> tanpa centang -> centang 1 -> centang 2, lalu ronde 1-3 dan gagal. */
export function campaignFlow(c, maxRounds = 3) {
  const n = (k) => Number(c[k]) || 0;
  const sentAll = n('sent') + n('unconfirmed');
  const tick2 = n('delivered');
  const tick1 = c.tick1 !== undefined ? n('tick1') : n('sent') - n('delivered');
  const box = (label, val, cls = '', title = '') => `<div class="flow-box ${cls}" title="${esc(title)}"><span>${label}</span><b>${num(val)}</b></div>`;
  // Ronde berjalan berurutan: ronde berikutnya mulai setelah ronde sebelumnya habis (ditandai ✓).
  const maxRound = Math.max(1, n('max_round'));
  const round = (i) => {
    if (i > maxRounds) return box(`Ronde ${i}`, 0, 'off', 'Ronde dimatikan di Pengaturan');
    const left = n(`round${i}`);
    const title = i === 1 ? 'Belum terbukti sampai (termasuk antrean awal)' : `Dikirim ulang lewat worker lain (ronde ${i})`;
    if (left) return box(`Ronde ${i}`, left, i === maxRound ? 'active' : '', title);
    if (i < maxRound || (i === maxRound && n('total'))) {
      return `<div class="flow-box done-ok" title="Ronde ${i} selesai"><span>Ronde ${i}</span><b>✓</b></div>`;
    }
    return `<div class="flow-box wait" title="Mulai setelah ronde ${i - 1} selesai"><span>Ronde ${i}</span><b>–</b></div>`;
  };
  return `<div class="flow">
    <div class="flow-row">${box('Pesan terkirim', sentAll)}${box('Tanpa centang', n('unconfirmed'), '', 'Tombol Kirim ditekan tapi centang tidak muncul')}
      ${box('Centang 1', tick1, '', 'Terkirim ke server WhatsApp')}${box('Centang 2', tick2, 'ok', 'Sampai di HP target')}</div>
    <div class="flow-row">${round(1)}${round(2)}${round(3)}${box('Pesan gagal', n('failed_final'), 'bad', 'Tanpa reward setelah ronde terakhir / nomor tidak terdaftar')}</div>
  </div>`;
}

// ---------- Tabel jadi kartu di HP ----------
// Setiap <td> diberi data-label dari judul kolomnya; CSS mobile menampilkannya sebagai kartu.
function labelTables() {
  document.querySelectorAll('table.tbl').forEach((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    if (!heads.length) return;
    t.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((td, i) => { if (!td.hasAttribute('data-label')) td.setAttribute('data-label', td.colSpan > 1 ? '' : (heads[i] || '')); });
    });
  });
}
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; labelTables(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
}

// ---------- Toast & salin ----------
export function toast(msg, tone = 'ok') {
  // Pop up info di tengah layar (admin, aplikasi HP & PC) agar pasti terlihat; ketuk untuk menutup.
  let box = $('#toasts');
  if (!box) { box = Object.assign(document.createElement('div'), { id: 'toasts' }); document.body.appendChild(box); }
  while (box.children.length >= 3) box.firstElementChild.remove();
  const el = Object.assign(document.createElement('div'), { className: `toast tone-${tone}` });
  el.setAttribute('role', tone === 'bad' ? 'alert' : 'status');
  const ic = Object.assign(document.createElement('span'), { className: 'toast-ic', textContent: tone === 'bad' ? '!' : '✓' });
  const tx = Object.assign(document.createElement('span'), { className: 'toast-tx', textContent: String(msg ?? '') });
  el.append(ic, tx);
  box.appendChild(el);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  el.addEventListener('click', close);
  setTimeout(close, tone === 'bad' ? 4200 : 2800);
}

export async function copy(text, label = 'Disalin') {
  try {
    await navigator.clipboard.writeText(String(text));
    toast(`${label}: ${text}`);
  } catch {
    toast('Gagal menyalin, salin manual.', 'bad');
  }
}
export const copyBtn = (text, label = 'Disalin') =>
  `<button type="button" class="icon-btn" data-copy="${esc(text)}" data-copy-label="${esc(label)}" title="Salin">${icon('copy')}</button>`;

// ---------- Modal ----------
/** Buka dialog modal; mengembalikan elemen dialog. Tombol [data-close] menutup. */
export function modal(html, { wide = false, xwide = false, onClose } = {}) {
  const d = document.createElement('dialog');
  d.className = `modal${wide ? ' wide' : ''}${xwide ? ' xwide' : ''}`;
  d.innerHTML = html;
  document.body.appendChild(d);
  d.addEventListener('click', (e) => {
    if (e.target === d || e.target.closest('[data-close]')) d.close();
  });
  d.addEventListener('close', () => { onClose?.(); d.remove(); });
  d.showModal();
  return d;
}
export const modalHead = (title, sub = '') => `<div class="modal-head"><div><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}</div>
  <button type="button" class="icon-btn" data-close title="Tutup">${icon('x')}</button></div>`;

export function confirmBox(title, message, okLabel = 'Lanjutkan', tone = 'brand') {
  return new Promise((resolve) => {
    let ok = false;
    const d = modal(`${modalHead(esc(title))}<div class="modal-body"><p class="pre">${esc(message)}</p></div>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button>
      <button type="button" class="${tone === 'danger' ? 'danger' : ''}" data-ok>${esc(okLabel)}</button></div>`,
    { onClose: () => resolve(ok) });
    $('[data-ok]', d).addEventListener('click', () => { ok = true; d.close(); });
  });
}

export function promptBox(title, label, { value = '', placeholder = '', okLabel = 'Simpan', multiline = false } = {}) {
  return new Promise((resolve) => {
    let out = null;
    const field = multiline
      ? `<textarea rows="3" data-in placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input data-in value="${esc(value)}" placeholder="${esc(placeholder)}">`;
    const d = modal(`${modalHead(esc(title))}<div class="modal-body"><label>${esc(label)} ${field}</label></div>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="button" data-ok>${esc(okLabel)}</button></div>`,
    { onClose: () => resolve(out) });
    const input = $('[data-in]', d);
    input.focus();
    $('[data-ok]', d).addEventListener('click', () => { out = input.value; d.close(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !multiline) { out = input.value; d.close(); } });
  });
}

// Salin global untuk tombol [data-copy].
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (b) { e.stopPropagation(); copy(b.dataset.copy, b.dataset.copyLabel || 'Disalin'); }
});

/** Badge kecil asal pesan: kotak hijau ikon Android (blast dari APK HP) / kotak biru ikon Windows (blast dari PC). */
const ANDROID_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.6 9.48l1.84-3.18a.38.38 0 0 0-.66-.38l-1.86 3.22A11.4 11.4 0 0 0 12 8.1c-1.77 0-3.43.38-4.92 1.04L5.22 5.92a.38.38 0 0 0-.66.38L6.4 9.48A10.8 10.8 0 0 0 1 18h22a10.8 10.8 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z"/></svg>';
const WINDOWS_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 5.1l7.4-1v7.2H3V5.1zm8.3-1.1L21 2.6v8.7h-9.7V4zM3 12.6h7.4v7.2L3 18.9v-6.3zm8.3 0H21v8.8l-9.7-1.4v-7.4z"/></svg>';
export function platBadge(p) {
  if (p === 'pc') return `<span class="plat plat-pc" title="Dikirim dari aplikasi PC (Windows)">${WINDOWS_SVG}</span>`;
  if (p === 'hp') return `<span class="plat plat-hp" title="Dikirim dari aplikasi HP (Android)">${ANDROID_SVG}</span>`;
  return '';
}
