// Kerangka konsol admin: login, navigasi, dan router berbasis hash (#/dashboard, #/users, ...).
import { $, $$, api, avatar, can, esc, icon, isSuper, session, setUnauthorizedHandler, badge } from './lib.js';
import dashboard from './pages/dashboard.js';
import campaigns from './pages/campaigns.js';
import users from './pages/users.js';
import withdrawals from './pages/withdrawals.js';
import reports from './pages/reports.js';
import settings from './pages/settings.js';
import notifications from './pages/notifications.js';
import seeds from './pages/seeds.js';
import diag from './pages/diag.js';

const PAGES = [
  { key: 'dashboard', label: 'Dasbor', icon: 'gauge', page: dashboard },
  { key: 'campaigns', perm: 'page.campaigns', label: 'Kampanye', icon: 'send', page: campaigns },
  { key: 'users', perm: 'page.users', label: 'Pengguna', icon: 'users', page: users },
  { key: 'withdrawals', perm: 'page.withdrawals', label: 'Penarikan', icon: 'wallet', page: withdrawals },
  { key: 'reports', perm: 'page.reports', label: 'Laporan', icon: 'file', page: reports },
  { key: 'seeds', perm: 'page.seeds', label: 'Nomor Pantau', icon: 'shield', page: seeds },
  { key: 'notifications', label: 'Notifikasi', icon: 'bell', page: notifications, superOnly: true },
  { key: 'diag', label: 'Diagnosa', icon: 'activity', page: diag, superOnly: true },
  { key: 'settings', label: 'Pengaturan', icon: 'settings', page: settings, superOnly: true },
];

let current = null;
let cleanup = null;

const visible = () => PAGES.filter((p) => (!p.superOnly || isSuper()) && (!p.perm || can(p.perm)));

function renderNav(active) {
  const items = visible();
  $('#nav').innerHTML = items.map((p) => `<a href="#/${p.key}" class="${p.key === active ? 'active' : ''}">${icon(p.icon)}<span>${p.label}</span></a>`).join('');
  // Bar bawah ponsel: Dasbor di tengah; menu aktif naik ke lingkaran emas dengan label di bawahnya.
  const mob = MOBILE_NAV.map((k) => items.find((p) => p.key === k)).filter(Boolean);
  const i = mob.findIndex((p) => p.key === active);
  const on = mob[i];
  const nav = $('#amNav');
  nav.style.setProperty('--am-n', mob.length);
  nav.style.setProperty('--am-i', i >= 0 ? i : Math.floor(mob.length / 2));
  nav.dataset.hasActive = i >= 0;
  nav.innerHTML = `<div class="am-nav-bg"></div><div class="am-nav-items">${mob.map((p, j) =>
    `<a href="#/${p.key}" class="am-nav-item" aria-label="${p.label}" data-on="${j === i}">${icon(p.icon)}</a>`).join('')}</div>
    ${on ? `<span class="am-nav-bubble">${icon(on.icon)}</span><span class="am-nav-label">${on.label}</span>` : ''}`;
  $('#amPill').innerHTML = `${can('page.seeds') ? `<a href="#/seeds" title="Nomor Pantau" aria-label="Nomor Pantau" data-active="${active === 'seeds'}">${icon('shield')}</a>` : ''}${isSuper() ? `<a href="#/notifications" title="Notifikasi" aria-label="Notifikasi" data-active="${active === 'notifications'}">${icon('bell')}</a><a href="#/settings" title="Pengaturan" aria-label="Pengaturan" data-active="${active === 'settings'}">${icon('settings')}</a><i></i>` : ''}
    <button type="button" class="am-out" title="Keluar" aria-label="Keluar">${icon('logout')}</button>`;
  fitNav();
}
/** Pilih tingkat ringkas terkecil agar menu atas tidak menimpa logo / Live / nama admin. */
function fitNav() {
  const bar = $('.topbar');
  const nav = $('#nav');
  if (!bar || !nav || bar.offsetParent === null || getComputedStyle(nav).display === 'none') return;
  const brand = $('.topbar > .brand');
  const me = $('.topbar > .me');
  for (let level = 0; level <= 4; level++) {
    bar.dataset.fit = level;
    const n = nav.getBoundingClientRect();
    const fits = nav.scrollWidth <= nav.clientWidth + 1
      && n.left >= brand.getBoundingClientRect().right + 8
      && n.right <= me.getBoundingClientRect().left - 8;
    if (fits) return;
  }
}
let fitRaf = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(fitNav); });
document.fonts?.ready?.then(() => fitNav());

const MOBILE_NAV = ['campaigns', 'users', 'dashboard', 'withdrawals', 'reports'];

async function route() {
  const key = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard');
  const def = visible().find((p) => p.key === key) || visible()[0];
  if (def.key !== key) { location.hash = `#/${def.key}`; return; }
  if (cleanup) { try { cleanup(); } catch { /* abaikan */ } cleanup = null; }
  // Dialog dari halaman sebelumnya ditutup saat berpindah menu.
  $$('dialog.modal').forEach((d) => d.close());
  current = def.key;
  renderNav(def.key);
  // Ganti #page dengan elemen baru agar pendengar klik halaman sebelumnya ikut terbuang
  // (tanpa ini, setiap kunjungan menambah pendengar baru: satu klik membuka beberapa dialog).
  const old = $('#page');
  const el = old.cloneNode(false);
  old.replaceWith(el);
  el.innerHTML = '<div class="loading">Memuat...</div>';
  window.scrollTo(0, 0);
  try {
    cleanup = await def.page(el) || null;
  } catch (ex) {
    el.innerHTML = `<div class="loading error">${esc(ex.message)}</div>`;
  }
}

function showLogin(msg = '') {
  session.token = '';
  session.me = null;
  $('#shell').classList.add('hidden');
  $('#login').classList.remove('hidden');
  $('#loginError').textContent = msg;
  if (cleanup) { try { cleanup(); } catch { /* abaikan */ } cleanup = null; }
}
setUnauthorizedHandler(() => showLogin('Sesi berakhir, silakan login lagi.'));

async function start() {
  try {
    session.me = (await api('GET', '/me')).user;
  } catch (ex) {
    showLogin(ex.message);
    return;
  }
  if (!['admin', 'superadmin'].includes(session.me.role)) {
    showLogin('Akun ini bukan admin. Blaster memakai aplikasi Android.');
    return;
  }
  $('#meChip').innerHTML = `${avatar(session.me.username)}<div><b>${esc(session.me.username)}</b>${badge(session.me.role)}</div>`;
  $('#logout').innerHTML = icon('logout');
  $('#login').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  route();
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  $('#loginError').textContent = '';
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: f.get('username'), password: f.get('password') }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (!['admin', 'superadmin'].includes(data.user.role)) throw new Error('Akun ini bukan admin. Blaster memakai aplikasi Android.');
    session.token = data.token;
    start();
  } catch (ex) {
    $('#loginError').textContent = ex.message;
  }
});
$('#logout').addEventListener('click', () => showLogin());
document.addEventListener('click', (e) => { if (e.target.closest('.am-out') && confirm('Keluar dari konsol admin?')) showLogin(); });
window.addEventListener('hashchange', () => { if (session.me) route(); });

if (session.token) start(); else showLogin();
export { current };
