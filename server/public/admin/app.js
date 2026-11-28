'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const TOKEN_KEY = 'mnw_admin_token';
let token = '';
try { token = localStorage.getItem(TOKEN_KEY) || ''; } catch { /* penyimpanan diblokir */ }

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n) => 'Rp' + Math.round(Number(n || 0)).toLocaleString('id-ID');
const num = (n) => Number(n || 0).toLocaleString('id-ID');
const time = (t) => (t ? new Date(t).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '-');
const STATUS = {
  draft: 'Draft', running: 'Berjalan', paused: 'Dijeda', completed: 'Selesai',
  pending: 'Menunggu', claimed: 'Dikerjakan', sent: 'Centang 1', delivered: 'Centang 2', read: 'Dibaca',
  unconfirmed: 'Tanpa centang', failed: 'Gagal', invalid: 'Tidak terdaftar',
  approved: 'Disetujui', rejected: 'Ditolak',
};
const badge = (s) => `<span class="badge ${esc(s)}">${esc(STATUS[s] || s)}</span>`;

async function api(method, path, body) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { logout(); throw new Error(data.error || 'Silakan login'); }
  if (!res.ok) throw new Error(data.error || 'Gagal (' + res.status + ')');
  return data;
}

function table(el, headers, rows) {
  el.innerHTML = `<thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${headers.length}" class="muted">Belum ada data</td></tr>`}</tbody>`;
}

// ---------- Login ----------
function logout() {
  token = '';
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* abaikan */ }
  $('#shell').classList.add('hidden');
  $('#login').classList.remove('hidden');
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
    if (data.user.role !== 'admin') throw new Error('Akun ini bukan admin. Blaster memakai aplikasi Android.');
    token = data.token;
    try { localStorage.setItem(TOKEN_KEY, token); } catch { /* abaikan */ }
    start();
  } catch (err) {
    $('#loginError').textContent = err.message;
  }
});
$('#logout').addEventListener('click', logout);

// ---------- Tab ----------
let current = 'dashboard';
const loaders = {};
function show(tab) {
  current = tab;
  $$('header nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab));
  loaders[tab]?.().catch((err) => console.error(err));
}
$$('header nav button').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));

// ---------- Dasbor ----------
loaders.dashboard = async () => {
  const d = await api('GET', '/admin/summary');
  const items = [
    ['Kampanye berjalan', num(d.campaigns_running)],
    ['Sisa antrean', num(d.queue)],
    ['Blaster aktif (2 mnt)', `${num(d.blasters_active)} / ${num(d.blasters)}`],
    ['Terkirim hari ini', num(d.sent_today)],
    ['Centang 2 hari ini', num(d.delivered_today)],
    ['Reward hari ini', rp(d.reward_today)],
    ['Penarikan menunggu', num(d.withdrawals_pending)],
  ];
  $('#stats').innerHTML = items.map(([k, v]) => `<div class="stat"><b>${v}</b><span>${k}</span></div>`).join('');
  table($('#recent'), ['Waktu', 'Blaster', 'Kampanye', 'Nomor', 'Status', 'Catatan'],
    d.recent.map((r) => `<tr><td>${time(r.sent_at || r.claimed_at)}</td><td>${esc(r.username || '-')}</td>
      <td>${esc(r.campaign_name)}</td><td>${esc(r.phone)}</td><td>${badge(r.status)}</td><td class="muted">${esc(r.fail_reason || '')}</td></tr>`));
};

// ---------- Kampanye ----------
$$('input[type=file][data-fill]').forEach((input) => input.addEventListener('change', async () => {
  const file = input.files[0];
  if (!file) return;
  const ta = input.form.elements[input.dataset.fill];
  const text = await file.text();
  ta.value = ta.value.trim() ? ta.value.trim() + '\n' + text : text;
  input.value = '';
}));

$('#campaignForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = $('[data-error]', f);
  err.textContent = '';
  try {
    const r = await api('POST', '/admin/campaigns', {
      name: f.name.value, message: f.message.value, reward: Number(f.reward.value || 0), targets: f.targets.value,
    });
    alert(importText(r.imported));
    f.reset();
    $('#newCampaign').open = false;
    loaders.campaigns();
  } catch (ex) {
    err.textContent = ex.message;
  }
});

function importText(i) {
  let s = `${num(i.added)} nomor ditambahkan.`;
  if (i.duplicates) s += ` ${num(i.duplicates)} duplikat dilewati.`;
  if (i.invalid) s += ` ${num(i.invalid)} baris tidak valid (contoh: ${i.invalid_samples.join(', ')}).`;
  return s;
}

loaders.campaigns = async () => {
  const { items } = await api('GET', '/admin/campaigns');
  const list = $('#campaignList');
  if (!items.length) { list.innerHTML = '<p class="muted">Belum ada kampanye.</p>'; return; }
  list.innerHTML = items.map((c) => {
    const total = Number(c.total) || 1;
    const pct = (n) => ((Number(n) / total) * 100).toFixed(2) + '%';
    const done = Number(c.sent) + Number(c.failed) + Number(c.invalid) + Number(c.unconfirmed);
    const canRun = c.status === 'draft' || c.status === 'paused';
    return `<article class="campaign" data-id="${c.id}">
      <div class="campaign-head">
        <h3>${esc(c.name)} ${badge(c.status)}</h3>
        <div class="row" style="margin:0">
          ${canRun ? '<button class="small" data-act="run">Jalankan</button>' : ''}
          ${c.status === 'running' ? '<button class="small ghost" data-act="pause">Jeda</button>' : ''}
          <button class="small ghost" data-act="targets">Lihat nomor</button>
          <button class="small ghost" data-act="add">+ Nomor</button>
          <button class="small ghost" data-act="edit">Ubah</button>
          ${Number(c.failed) + Number(c.unconfirmed) ? '<button class="small ghost" data-act="requeue">Antre ulang gagal</button>' : ''}
          <button class="small ghost" data-act="delete">Hapus</button>
        </div>
      </div>
      <pre>${esc(c.message)}</pre>
      <div class="bar"><i class="s" style="width:${pct(c.sent)}"></i><i class="u" style="width:${pct(c.unconfirmed)}"></i><i class="f" style="width:${pct(Number(c.failed) + Number(c.invalid))}"></i></div>
      <div class="counts">
        <span>Selesai <b>${num(done)} / ${num(c.total)}</b></span>
        <span>Menunggu <b>${num(c.pending)}</b></span>
        <span>Dikerjakan <b>${num(c.claimed)}</b></span>
        <span>Centang 1+ <b>${num(c.sent)}</b></span>
        <span>Centang 2 <b>${num(c.delivered)}</b></span>
        <span>Dibaca <b>${num(c.read)}</b></span>
        <span>Tanpa centang <b>${num(c.unconfirmed)}</b></span>
        <span>Gagal <b>${num(c.failed)}</b></span>
        <span>Tidak terdaftar <b>${num(c.invalid)}</b></span>
        <span>Reward <b>${rp(c.reward)}</b>/pesan</span>
      </div>
    </article>`;
  }).join('');
  list._items = items;
};

$('#campaignList').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const card = btn.closest('.campaign');
  const id = card.dataset.id;
  const c = $('#campaignList')._items.find((x) => String(x.id) === id);
  try {
    switch (btn.dataset.act) {
      case 'run': await api('POST', `/admin/campaigns/${id}/status`, { status: 'running' }); break;
      case 'pause': await api('POST', `/admin/campaigns/${id}/status`, { status: 'paused' }); break;
      case 'targets': openTargets(c); return;
      case 'add': {
        const text = prompt('Tempel nomor (satu per baris, boleh "nomor,nama"):');
        if (!text) return;
        alert(importText(await api('POST', `/admin/campaigns/${id}/targets`, { targets: text })));
        break;
      }
      case 'edit': {
        const message = prompt('Pesan:', c.message);
        if (message === null) return;
        const reward = prompt('Reward per pesan (Rp):', c.reward);
        if (reward === null) return;
        await api('PATCH', `/admin/campaigns/${id}`, { message, reward: Number(reward) });
        break;
      }
      case 'requeue':
        if (!confirm('Kembalikan nomor gagal & tanpa centang ke antrean? Nomor tanpa centang bisa menerima pesan dua kali.')) return;
        alert(`${(await api('POST', `/admin/campaigns/${id}/requeue`, { statuses: ['failed', 'unconfirmed'] })).requeued} nomor diantrekan ulang.`);
        break;
      case 'delete':
        if (!confirm(`Hapus kampanye "${c.name}" beserta semua nomornya?`)) return;
        await api('DELETE', `/admin/campaigns/${id}`);
        break;
    }
    loaders.campaigns();
  } catch (ex) {
    alert(ex.message);
  }
});

let targetsCampaign = null;
async function loadTargets() {
  const { items } = await api('GET', `/admin/campaigns/${targetsCampaign.id}/targets?status=${encodeURIComponent($('#targetsFilter').value)}`);
  table($('#targetsTable'), ['Nomor', 'Status', 'Blaster', 'Percobaan', 'Terkirim', 'Diterima', 'Catatan'],
    items.map((t) => `<tr><td>${esc(t.phone)}</td><td>${badge(t.status)}</td><td>${esc(t.username || '-')}</td>
      <td>${t.attempts}</td><td>${time(t.sent_at)}</td><td>${time(t.delivered_at)}</td><td class="muted">${esc(t.fail_reason || '')}</td></tr>`));
}
function openTargets(c) {
  targetsCampaign = c;
  $('#targetsTitle').textContent = c.name + ' (maks 500 baris)';
  $('#targetsFilter').value = '';
  $('#targetsDialog').showModal();
  loadTargets().catch((ex) => alert(ex.message));
}
$('#targetsFilter').addEventListener('change', () => loadTargets().catch((ex) => alert(ex.message)));

// ---------- Pengguna ----------
loaders.users = async () => {
  const { items } = await api('GET', '/admin/users');
  table($('#userTable'), ['Username', 'Peran', 'Status', 'Terkirim', 'Total reward', 'Saldo', 'Terakhir kirim', ''],
    items.map((u) => `<tr data-id="${u.id}"><td>${esc(u.username)}</td><td>${u.role === 'admin' ? 'Admin' : 'Blaster'}</td>
      <td>${u.active ? 'Aktif' : '<span class="badge failed">Nonaktif</span>'}</td><td>${num(u.sent)}</td>
      <td>${rp(u.earned)}</td><td>${rp(u.balance)}</td><td>${time(u.last_claim_at)}</td>
      <td class="actions"><button class="small ghost" data-act="toggle" data-active="${u.active}">${u.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
      <button class="small ghost" data-act="password">Ganti sandi</button></td></tr>`));
};

$('#userForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('[data-error]', f).textContent = '';
  try {
    await api('POST', '/admin/users', { username: f.username.value, password: f.password.value, role: f.role.value });
    f.reset();
    loaders.users();
  } catch (ex) {
    $('[data-error]', f).textContent = ex.message;
  }
});

$('#userTable').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('tr').dataset.id;
  try {
    if (btn.dataset.act === 'toggle') {
      await api('PATCH', `/admin/users/${id}`, { active: btn.dataset.active !== 'true' });
    } else {
      const password = prompt('Kata sandi baru (min 6 karakter):');
      if (!password) return;
      await api('PATCH', `/admin/users/${id}`, { password });
      alert('Kata sandi diganti.');
    }
    loaders.users();
  } catch (ex) {
    alert(ex.message);
  }
});

// ---------- Penarikan ----------
loaders.withdrawals = async () => {
  const { items } = await api('GET', `/admin/withdrawals?status=${encodeURIComponent($('#wdFilter').value)}`);
  table($('#wdTable'), ['Waktu', 'Blaster', 'Jumlah', 'Metode', 'Rekening', 'Status', 'Catatan', ''],
    items.map((w) => `<tr data-id="${w.id}"><td>${time(w.created_at)}</td><td>${esc(w.username)}</td><td>${rp(w.amount)}</td>
      <td>${esc(w.method)}</td><td>${esc(w.account)}</td><td>${badge(w.status)}</td><td class="muted">${esc(w.note || '')}</td>
      <td class="actions">${w.status === 'pending'
        ? '<button class="small" data-act="approved">Sudah dibayar</button><button class="small ghost" data-act="rejected">Tolak</button>' : ''}</td></tr>`));
};
$('#wdFilter').addEventListener('change', () => loaders.withdrawals());
$('#wdTable').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('tr').dataset.id;
  const status = btn.dataset.act;
  const note = status === 'rejected' ? prompt('Alasan penolakan (opsional):') : '';
  if (note === null) return;
  try {
    await api('POST', `/admin/withdrawals/${id}`, { status, note });
    loaders.withdrawals();
  } catch (ex) {
    alert(ex.message);
  }
});

// ---------- Pengaturan ----------
loaders.settings = async () => {
  const { settings } = await api('GET', '/admin/settings');
  const f = $('#settingsForm');
  for (const [k, v] of Object.entries(settings)) {
    const el = f.elements[k];
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
  }
};
$('#settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('[data-ok]', f).textContent = '';
  $('[data-error]', f).textContent = '';
  const body = {};
  for (const el of f.elements) {
    if (!el.name) continue;
    body[el.name] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
  }
  try {
    const { settings } = await api('PUT', '/admin/settings', body);
    await loaders.settings();
    $('[data-ok]', f).textContent = settings.delay_min > body.delay_min
      ? `Tersimpan. Jarak minimal dinaikkan ke ${settings.delay_min} detik.` : 'Tersimpan.';
  } catch (ex) {
    $('[data-error]', f).textContent = ex.message;
  }
});

// ---------- Mulai ----------
function start() {
  $('#login').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  show(current);
}
setInterval(() => {
  if (token && document.visibilityState === 'visible' && current === 'dashboard') loaders.dashboard().catch(() => {});
}, 15000);
if (token) start(); else logout();
