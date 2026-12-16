// Aplikasi worker APRO BC (dibuka di WebView APK): login, navigasi bawah dengan tombol START di tengah.
import { $, api, esc, icon, modal, modalHead, session, setUnauthorizedHandler, toast } from '/admin/js/lib.js';
import { bridge, inApp } from './bridge.js';
import { initI18n, LANGS, lang, langPicker } from './i18n.js';
import { showSupport } from './telegram.js';
import home from './pages/home.js';
import blast from './pages/blast.js';
import claim from './pages/claim.js';
import referral from './pages/referral.js';
import settings from './pages/settings.js';

const PAGES = { home, blast, claim, referral, settings };
const NAV = [['home', 'Beranda', 'home'], ['blast', 'WhatsApp', 'phone'], null, ['claim', 'Klaim', 'wallet'], ['referral', 'Referal', 'network']];

export const store = { me: null, engine: null };
let cleanup = null;
let current = null;

export async function refreshMe() {
  store.me = await api('GET', '/me');
  return store.me;
}

/** Status mesin blast dari APK; null di browser biasa. */
export function engine() { return store.engine; }

export function updateBlocked() {
  const r = store.me?.app_release;
  const v = bridge.version();
  return !!(r && v && r.force_update && r.version_code > v.versionCode);
}

/** START / STOP dari tombol tengah atau halaman WhatsApp. */
export async function toggleBlast() {
  if (!inApp) { toast('Buka aplikasi APRO BC di HP untuk mulai blast.', 'bad'); return; }
  const st = bridge.state();
  if (st?.running) { bridge.stop(); return; }
  if (updateBlocked()) { toast('Pasang update aplikasi dulu sebelum START.', 'bad'); location.hash = '#/settings'; return; }
  try { await refreshMe(); } catch (ex) { toast(ex.message, 'bad'); return; }
  if (!Number(store.me.user.queue_running)) {
    showNotice('Tidak ada kampanye aktif', 'Belum ada kampanye yang berjalan saat ini. Coba lagi nanti.');
    return;
  }
  // Nomor WhatsApp pengirim wajib terverifikasi (dicek ulang oleh aplikasi setiap START).
  const me = store.me.user;
  const kind = st?.waPackage === 'com.whatsapp.w4b' ? 'business' : 'normal';
  const phone = kind === 'business' ? me.wa_business_phone : me.wa_phone;
  const verified = kind === 'business' ? me.wa_business_phone_verified_at : me.wa_phone_verified_at;
  if (!phone || !verified) {
    toast(`Isi dan verifikasi dulu nomor ${kind === 'business' ? 'WA Business' : 'WhatsApp'} kamu.`, 'bad');
    location.hash = '#/blast';
    return;
  }
  if (kind === 'business' ? me.wa_business_phone_taken : me.wa_phone_taken) {
    showNotice('Nomor WA sudah dipakai akun lain', `Nomor WA +${phone} sudah dipakai akun APRO BC lain. Satu nomor WA hanya untuk satu akun. Silakan ganti dengan nomor WA yang lain.`);
    location.hash = '#/blast';
    return;
  }
  bridge.setSenderPhone(phone);
  if (me.wa_active !== kind) {
    try { Object.assign(me, await api('PUT', '/me/wa', { active: kind })); } catch (ex) { toast(ex.message, 'bad'); return; }
  }
  // Sesi baru: penyesuaian otomatis (NEKAD/Barbar yang centang 1 terus) mulai dari awal lagi.
  await api('POST', '/me/blast-start').catch(() => {});
  const r = bridge.start();
  if (!r?.ok) {
    toast(r?.error || 'Tidak bisa mulai blast', 'bad');
    if (r?.need === 'accessibility') location.hash = '#/blast';
  }
}

/** Pop up info (mis. tidak ada kampanye, blast berhenti karena WhatsApp dibatasi). */
export function showNotice(title, text) {
  document.querySelectorAll('dialog.modal.notice').forEach((d) => d.close());
  const d = modal(`${modalHead(esc(title))}<div class="modal-body"><p>${esc(text)}</p></div>
    <div class="modal-foot"><button type="button" data-close>OK</button></div>`);
  d.classList.add('notice');
}

function renderNav() {
  const st = store.engine;
  const running = st?.running;
  const btn = $('#navStart');
  btn.className = `app-start${running ? ' stop' : ''}`;
  btn.setAttribute('aria-label', running ? 'STOP' : 'START');
  btn.innerHTML = `${icon(running ? 'pause' : 'play')}<span>${running ? 'STOP' : 'START'}</span>`;
  $('#nav').innerHTML = NAV.map((n) => {
    // Slot tengah: ikon Pengaturan kecil di bawah tombol START (berjarak, tidak menempel).
    if (!n) return `<a href="#/settings" class="nav-gear ${current === 'settings' ? 'active' : ''}" aria-label="Pengaturan" title="Pengaturan">${icon('settings')}</a>`;
    const [key, label, ic] = n;
    return `<a href="#/${key}" class="${key === current ? 'active' : ''}">${icon(ic)}<span>${label}</span></a>`;
  }).join('');
}

async function route() {
  const key = location.hash.replace(/^#\/?/, '').split('?')[0] || 'home';
  const page = PAGES[key] ? key : 'home';
  if (page !== key) { location.hash = '#/home'; return; }
  if (cleanup) { try { cleanup(); } catch { /* abaikan */ } cleanup = null; }
  document.querySelectorAll('dialog.modal').forEach((d) => d.close());
  current = page;
  renderNav();
  // Elemen baru per halaman agar pendengar klik halaman sebelumnya tidak menumpuk.
  const old = $('#page');
  const el = old.cloneNode(false);
  old.replaceWith(el);
  el.innerHTML = '<div class="loading">Memuat...</div>';
  window.scrollTo(0, 0);
  try {
    cleanup = (await PAGES[page](el)) || null;
  } catch (ex) {
    el.innerHTML = `<div class="loading error">${esc(ex.message)}</div>`;
  }
}

// ---------- Login / daftar ----------
function showAuth(msg = '', mode = null) {
  session.token = '';
  bridge.clearSession();
  $('#shell').classList.add('hidden');
  const ref = new URLSearchParams(location.search).get('ref') || '';
  // Link referral langsung membuka tab Daftar (hanya saat pertama tampil; tab tetap bisa dipindah).
  if (!mode) mode = ref && !msg ? 'register' : 'login';
  const el = $('#auth');
  el.classList.remove('hidden');
  el.innerHTML = `<div class="login">
    <form class="login-card" id="authForm">
      <img class="logo-wide" src="/assets/logo-wide.png?v=2" alt="APRO BC">
      <p class="muted">Blast otomatis dari WhatsApp asli di HP kamu</p>
      <div class="tabs auth-tabs"><button type="button" data-mode="login" class="${mode === 'login' ? 'active' : ''}">Masuk</button>
        <button type="button" data-mode="register" class="${mode === 'register' ? 'active' : ''}">Daftar</button></div>
      <label>Username <input name="username" autocomplete="username" required></label>
      <label>Kata sandi <input name="password" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required></label>
      ${mode === 'register' ? `<label>Kode referral (opsional) <input name="referral_code" value="${esc(ref)}" autocapitalize="characters" placeholder="Contoh: AB3K9XQ"></label>` : ''}
      <button type="submit" class="block">${mode === 'login' ? 'Masuk' : 'Daftar akun'}</button>
      <p class="error" id="authErr">${esc(msg)}</p>
      <button type="button" class="ghost sm lang-btn" id="authLang" data-no-tr>🌐 ${LANGS[lang]}</button>
    </form></div>`;
  $('#authLang').addEventListener('click', () => langPicker(modal, modalHead));
  el.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => showAuth('', b.dataset.mode)));
  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { username: f.get('username'), password: f.get('password') };
    if (mode === 'register') body.referral_code = f.get('referral_code') || undefined;
    try {
      const res = await fetch(`/api/auth/${mode}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (data.user.role !== 'blaster') throw new Error('Akun admin dipakai di halaman admin, bukan di aplikasi blaster.');
      session.token = data.token;
      bridge.setSession(data.token, data.user.username);
      start();
    } catch (ex) { $('#authErr').textContent = ex.message; }
  });
}
setUnauthorizedHandler(() => showAuth('Sesi berakhir, silakan login lagi.'));

export function logout() {
  if (bridge.state()?.running) bridge.stop();
  showAuth();
}

/** Akun baru wajib menautkan Telegram (satu akun Telegram = satu akun APRO BC) sebelum bisa memakai aplikasi. */
function showTelegramGate() {
  $('#shell').classList.add('hidden');
  const el = $('#auth');
  el.classList.remove('hidden');
  el.innerHTML = `<div class="login"><div class="login-card">
      <img class="logo-wide" src="/assets/logo-wide.png?v=2" alt="APRO BC">
      <h3>Satu langkah lagi: hubungkan Telegram</h3>
      <p class="muted">Akun <b>${esc(store.me.user.username)}</b> wajib terhubung ke akun Telegram sebelum bisa mulai blast dan menarik saldo.</p>
      <ul class="support-list"><li>Satu akun Telegram hanya bisa dipakai untuk <b>satu</b> akun APRO BC.</li>
        <li>Bila Telegram kamu sudah tertaut ke akun lain, gunakan akun Telegram yang lain.</li></ul>
      <button type="button" class="block tg-btn" id="tgGo">${icon('send')} Hubungkan Telegram</button>
      <button type="button" class="ghost block" id="tgOut">Keluar</button>
    </div></div>`;
  $('#tgGo').addEventListener('click', async () => {
    const { connectTelegram } = await import('./telegram.js');
    connectTelegram(() => start());
  });
  $('#tgOut').addEventListener('click', () => logout());
}

async function start() {
  try {
    await refreshMe();
  } catch (ex) {
    showAuth(ex.message);
    return;
  }
  bridge.setSession(session.token, store.me.user.username);
  if (store.me.telegram_required) { showTelegramGate(); return; }
  $('#auth').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  const sup = store.me.settings.support_telegram;
  const fab = $('#supportFab');
  fab.classList.toggle('hidden', !sup);
  fab.innerHTML = icon('message');
  route();
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#navStart')) toggleBlast();
  if (e.target.closest('#supportFab') && store.me?.settings.support_telegram) showSupport(store.me.settings.support_telegram);
});
window.addEventListener('hashchange', () => { if (store.me) route(); });

// Notifikasi bersuara (penarikan diproses / kampanye baru): dicek APK tiap 30 detik selama aplikasi terbuka.
if (inApp) {
  setTimeout(() => bridge.checkEvents(), 3000);
  setInterval(() => { if (session.token) bridge.checkEvents(); }, 30000);
}

// Pantau status mesin blast (APK) untuk tombol tengah & halaman WhatsApp.
if (inApp) {
  let last = '';
  let lastNotice = null;
  setInterval(() => {
    store.engine = bridge.state();
    // Pesan penting dari mesin blast (alasan berhenti) tampil sebagai pop up sekali.
    const nid = store.engine?.noticeId ?? 0;
    if (lastNotice === null) lastNotice = nid;
    else if (nid !== lastNotice) {
      lastNotice = nid;
      if (store.me && store.engine.notice) showNotice('Info blast', store.engine.notice);
    }
    const sig = store.engine ? String(store.engine.running) : '';
    if (sig !== last && store.me) { last = sig; renderNav(); }
  }, 1000);
}

// Token lama dari login native (APK versi sebelumnya) dipakai agar worker tidak perlu login ulang.
if (!session.token && bridge.nativeToken()) session.token = bridge.nativeToken();
// Bahasa ditentukan dulu (kamus terjemahan dimuat) sebelum halaman pertama digambar.
initI18n().finally(() => { if (session.token) start(); else showAuth(); });
