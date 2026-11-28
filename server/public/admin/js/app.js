// Kerangka konsol admin: login, navigasi, dan router berbasis hash (#/dashboard, #/users, ...).
import { $, $$, api, avatar, esc, icon, isSuper, session, setUnauthorizedHandler, badge } from './lib.js';
import dashboard from './pages/dashboard.js';
import campaigns from './pages/campaigns.js';
import users from './pages/users.js';
import withdrawals from './pages/withdrawals.js';
import reports from './pages/reports.js';
import settings from './pages/settings.js';

const PAGES = [
  { key: 'dashboard', label: 'Dasbor', icon: 'gauge', page: dashboard },
  { key: 'campaigns', label: 'Kampanye', icon: 'send', page: campaigns },
  { key: 'users', label: 'Pengguna', icon: 'users', page: users },
  { key: 'withdrawals', label: 'Penarikan', icon: 'wallet', page: withdrawals },
  { key: 'reports', label: 'Laporan', icon: 'file', page: reports },
  { key: 'settings', label: 'Pengaturan', icon: 'settings', page: settings, superOnly: true },
];

let current = null;
let cleanup = null;

const visible = () => PAGES.filter((p) => !p.superOnly || isSuper());

function renderNav(active) {
  const items = visible();
  $('#nav').innerHTML = items.map((p) => `<a href="#/${p.key}" class="${p.key === active ? 'active' : ''}">${icon(p.icon)}<span>${p.label}</span></a>`).join('');
  $('#bottomNav').innerHTML = items.map((p) => `<a href="#/${p.key}" class="${p.key === active ? 'active' : ''}">${icon(p.icon)}<span>${p.label}</span></a>`).join('');
}

async function route() {
  const key = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard');
  const def = visible().find((p) => p.key === key) || visible()[0];
  if (def.key !== key) { location.hash = `#/${def.key}`; return; }
  if (cleanup) { try { cleanup(); } catch { /* abaikan */ } cleanup = null; }
  // Dialog dari halaman sebelumnya ditutup saat berpindah menu.
  $$('dialog.modal').forEach((d) => d.close());
  current = def.key;
  renderNav(def.key);
  const el = $('#page');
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
window.addEventListener('hashchange', () => { if (session.me) route(); });

if (session.token) start(); else showLogin();
export { current };
