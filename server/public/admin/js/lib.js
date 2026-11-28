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
const TOKEN_KEY = 'mnw_admin_token';
export const session = {
  get token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } },
  set token(v) { try { if (v) localStorage.setItem(TOKEN_KEY, v); else localStorage.removeItem(TOKEN_KEY); } catch { /* diblokir */ } },
  me: null,
};
export const isSuper = () => session.me?.role === 'superadmin';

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
  if (!res.ok) throw new Error(data.error || `Gagal (${res.status})`);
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
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  phone: '<rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><path d="M12 18h.01"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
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

export function table(headers, rows, emptyText = 'Belum ada data') {
  return `<div class="tbl-wrap"><table class="tbl">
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

// ---------- Toast & salin ----------
export function toast(msg, tone = 'ok') {
  let box = $('#toasts');
  if (!box) { box = Object.assign(document.createElement('div'), { id: 'toasts' }); document.body.appendChild(box); }
  const el = Object.assign(document.createElement('div'), { className: `toast tone-${tone}` });
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.classList.add('out'), 3200);
  setTimeout(() => el.remove(), 3700);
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
