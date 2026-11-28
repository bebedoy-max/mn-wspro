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
    if (!['admin', 'superadmin'].includes(data.user.role)) throw new Error('Akun ini bukan admin. Blaster memakai aplikasi Android.');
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

// ---------- Editor pesan: spintax & variabel ----------
function insertAtCursor(ta, text) {
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = start + text.length;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Nama kolom variabel dari daftar nomor (judul CSV), selain kolom nomor. */
function varsFromTargets(text) {
  const first = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!first) return ['nama'];
  const cols = first.split(/[,;\t|]/).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  if (cols.length > 1 && !/\d{6,}/.test(cols[0])) {
    const vars = cols.map((c) => c.toLowerCase()).filter((c) => c && !/^(phone|nomor|no|hp|wa|number|telepon)$/.test(c) && /^[a-z0-9_]+$/.test(c));
    return vars.length ? vars : ['nama'];
  }
  return ['nama'];
}

let spinTarget = null;
function spinRow(value = '') {
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = `<input placeholder="Pilihan" maxlength="300"><button type="button" class="small ghost">Hapus</button>`;
  row.querySelector('input').value = value;
  row.querySelector('button').addEventListener('click', () => { row.remove(); updateSpinResult(); });
  row.querySelector('input').addEventListener('input', updateSpinResult);
  $('#spinOptions').appendChild(row);
  return row;
}
function spinValues() {
  return $$('#spinOptions input').map((i) => i.value.replace(/[{}|]/g, '').trim()).filter(Boolean);
}
function updateSpinResult() {
  const v = spinValues();
  $('#spinResult').textContent = v.length ? `{${v.join('|')}}` : '-';
}
function openSpin(ta) {
  spinTarget = ta;
  $('#spinOptions').innerHTML = '';
  $('#spinErr').textContent = '';
  const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd).replace(/[{}|]/g, '').trim();
  spinRow(selected);
  spinRow();
  updateSpinResult();
  $('#spinDialog').showModal();
  $('#spinOptions input').focus();
}
$('#spinAdd').addEventListener('click', () => spinRow().querySelector('input').focus());
$('#spinInsert').addEventListener('click', () => {
  const v = spinValues();
  if (v.length < 2) { $('#spinErr').textContent = 'Isi minimal 2 pilihan.'; return; }
  $('#spinDialog').close();
  insertAtCursor(spinTarget, `{${v.join('|')}}`);
});

/** Tombol + Variasi, tombol variabel, dan Contoh hasil untuk satu kotak pesan. */
function setupMsgTools(tools, ta, previewBox, context) {
  let shown = null;
  const render = () => {
    const vars = context().vars || ['nama'];
    // Gambar ulang hanya bila daftar variabel berubah (agar klik tombol tidak hilang).
    if (shown === vars.join(',')) return;
    shown = vars.join(',');
    tools.innerHTML = `<button type="button" data-spin>+ Variasi (spintax)</button>
      ${vars.map((v) => `<button type="button" class="var" data-var="${esc(v)}">{${esc(v)}}</button>`).join('')}
      <button type="button" class="ghost" data-preview>Contoh hasil</button>`;
  };
  tools.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-spin')) openSpin(ta);
    else if (b.dataset.var) insertAtCursor(ta, `{${b.dataset.var}}`);
    else if (b.hasAttribute('data-preview')) await showPreview(ta, previewBox, context);
  });
  tools.refresh = render;
  render();
}

async function fetchPreview(message, context) {
  const ctx = context();
  return api('POST', '/admin/campaigns/preview', { message, targets: ctx.targets, campaign_id: ctx.campaignId });
}

async function showPreview(ta, box, context) {
  try {
    const r = await fetchPreview(ta.value, context);
    box.classList.remove('hidden');
    box.innerHTML = `<b>Contoh hasil pesan:</b><ol>${r.samples.map((x) => `<li>${esc(x) || '<i>(kosong)</i>'}</li>`).join('')}</ol>`
      + (r.unknown.length ? `<p class="warn">⚠ ${r.unknown.map(esc).join(', ')} bukan variabel yang dikenal dan akan <b>dikosongkan</b>. Untuk variasi kata, pakai tombol <b>+ Variasi</b>.</p>` : '');
  } catch (ex) {
    alert(ex.message);
  }
}

/** Sebelum menyimpan: konfirmasi bila ada placeholder yang tidak dikenal. */
async function confirmMessage(message, context) {
  const r = await fetchPreview(message, context);
  if (!r.unknown.length) return true;
  return confirm(`${r.unknown.join(', ')} bukan variabel yang dikenal dan akan dikosongkan saat dikirim (kemungkinan salah ketik spintax).\n\nTetap simpan?`);
}

// ---------- Kampanye ----------
/** Kecilkan gambar (maks 1600 px) di browser agar hemat kuota blaster. Hasil: data URL. */
async function prepareImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Format gambar harus JPG, PNG, atau WebP');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) {
    return await new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(file); });
  }
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale),
  });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // PNG transparan -> latar putih (WhatsApp juga begitu)
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function uploadImage(campaignId, file) {
  const data = await prepareImage(file);
  return api('PUT', `/admin/campaigns/${campaignId}/image`, { data });
}

$$('input[data-image-preview]').forEach((input) => input.addEventListener('change', () => {
  const img = input.closest('form').querySelector('.img-preview');
  const file = input.files[0];
  img.classList.toggle('hidden', !file);
  if (file) img.src = URL.createObjectURL(file);
}));

$$('input[type=file][data-fill]').forEach((input) => input.addEventListener('change', async () => {
  const file = input.files[0];
  if (!file) return;
  const ta = input.form.elements[input.dataset.fill];
  const text = await file.text();
  ta.value = ta.value.trim() ? ta.value.trim() + '\n' + text : text;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  input.value = '';
}));

const newCtx = () => ({ targets: $('#campaignForm').targets.value, vars: varsFromTargets($('#campaignForm').targets.value) });
setupMsgTools($('#newMsgTools'), $('#campaignForm').message, $('#newMsgPreview'), newCtx);
$('#campaignForm').targets.addEventListener('input', () => $('#newMsgTools').refresh());

$('#campaignForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = $('[data-error]', f);
  err.textContent = '';
  try {
    if (!(await confirmMessage(f.message.value, newCtx))) return;
    const r = await api('POST', '/admin/campaigns', {
      name: f.name.value, message: f.message.value, reward: Number(f.reward.value || 0), targets: f.targets.value,
    });
    let note = '';
    if (f.image.files[0]) {
      try {
        await uploadImage(r.campaign.id, f.image.files[0]);
        note = '\nGambar tersimpan.';
      } catch (ex) {
        note = `\nKampanye tersimpan, tapi gambar gagal diunggah: ${ex.message}. Coba lagi lewat tombol "+ Gambar".`;
      }
    }
    alert(importText(r.imported) + note);
    f.reset();
    $('.img-preview', f).classList.add('hidden');
    $('#newMsgPreview').classList.add('hidden');
    $('#newMsgTools').refresh();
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
        <h3>${esc(c.name)} ${badge(c.status)}${c.image_sha ? '<span class="tag-img">Gambar</span>' : ''}</h3>
        <div class="row" style="margin:0">
          ${canRun ? '<button class="small" data-act="run">Jalankan</button>' : ''}
          ${c.status === 'running' ? '<button class="small ghost" data-act="pause">Jeda</button>' : ''}
          <button class="small ghost" data-act="targets">Lihat nomor</button>
          <button class="small ghost" data-act="add">+ Nomor</button>
          <button class="small ghost" data-act="edit">Ubah</button>
          <button class="small ghost" data-act="image">${c.image_sha ? 'Ganti gambar' : '+ Gambar'}</button>
          ${c.image_sha ? '<button class="small ghost" data-act="noimage">Hapus gambar</button>' : ''}
          ${Number(c.failed) + Number(c.unconfirmed) ? '<button class="small ghost" data-act="requeue">Antre ulang gagal</button>' : ''}
          <button class="small ghost" data-act="report">Unduh laporan</button>
          <button class="small ghost" data-act="delete">Hapus</button>
        </div>
      </div>
      <div class="campaign-body">
        ${c.image_sha ? `<a href="/api/media/${c.image_sha}" target="_blank" rel="noopener"><img class="campaign-thumb" src="/api/media/${c.image_sha}" alt="Gambar kampanye"></a>` : ''}
        <pre>${esc(c.message)}</pre>
      </div>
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
      case 'edit': openEdit(c); return;
      case 'requeue':
        if (!confirm('Kembalikan nomor gagal & tanpa centang ke antrean? Nomor tanpa centang bisa menerima pesan dua kali.')) return;
        alert(`${(await api('POST', `/admin/campaigns/${id}/requeue`, { statuses: ['failed', 'unconfirmed'] })).requeued} nomor diantrekan ulang.`);
        break;
      case 'report': download({ type: 'campaign', campaign_id: id }, btn); return;
      case 'image': {
        const picker = $('#imagePicker');
        picker.value = '';
        picker.onchange = async () => {
          if (!picker.files[0]) return;
          try {
            await uploadImage(id, picker.files[0]);
            loaders.campaigns();
          } catch (ex) {
            alert(ex.message);
          }
        };
        picker.click();
        return;
      }
      case 'noimage':
        if (!confirm('Hapus gambar? Pesan berikutnya dikirim sebagai teks saja.')) return;
        await api('DELETE', `/admin/campaigns/${id}/image`);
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

// ---------- Dialog ubah kampanye ----------
let editCampaign = null;
let editVars = ['nama'];
const editCtx = () => ({ campaignId: editCampaign?.id, vars: editVars });
setupMsgTools($('#editMsgTools'), $('#editMessage'), $('#editMsgPreview'), editCtx);
async function openEdit(c) {
  editCampaign = c;
  $('#editTitle').textContent = `Ubah: ${c.name}`;
  $('#editMessage').value = c.message;
  $('#editReward').value = c.reward;
  $('#editErr').textContent = '';
  $('#editMsgPreview').classList.add('hidden');
  editVars = ['nama'];
  $('#editMsgTools').refresh();
  $('#editDialog').showModal();
  try {
    editVars = (await fetchPreview('', editCtx)).variables;
    $('#editMsgTools').refresh();
  } catch { /* tetap pakai {nama} */ }
}
$('#editSave').addEventListener('click', async () => {
  $('#editErr').textContent = '';
  try {
    const message = $('#editMessage').value;
    if (!(await confirmMessage(message, editCtx))) return;
    await api('PATCH', `/admin/campaigns/${editCampaign.id}`, { message, reward: Number($('#editReward').value || 0) });
    $('#editDialog').close();
    loaders.campaigns();
  } catch (ex) {
    $('#editErr').textContent = ex.message;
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
const ROLE = { superadmin: 'Super Admin', admin: 'Admin', blaster: 'Blaster' };
let me = null; // { id, username, role }
const isSuper = () => me?.role === 'superadmin';
let userItems = [];

function renderUsers() {
  const q = $('#userSearch').value.trim().toLowerCase();
  const rf = $('#userRoleFilter').value;
  const rows = userItems.filter((u) => (!q || u.username.toLowerCase().includes(q)) && (!rf || u.role === rf));
  const headers = ['Username', 'Peran', 'Status', 'Terkirim', 'Total reward', 'Saldo', 'Terakhir kirim'];
  if (isSuper()) headers.push('');
  table($('#userTable'), headers,
    rows.map((u) => {
      const self = me && u.id === me.id;
      // Super admin lain dilindungi: tidak bisa diubah peran, di-blacklist, atau direset sandinya.
      const protectedRow = u.role === 'superadmin' && !self;
      const role = isSuper() && !self && !protectedRow
        ? `<select class="small" data-act="role">${Object.entries(ROLE).reverse()
          .map(([v, l]) => `<option value="${v}"${v === u.role ? ' selected' : ''}>${l}</option>`).join('')}</select>`
        : `${ROLE[u.role] || u.role}${self ? ' (Anda)' : ''}`;
      const status = u.active
        ? 'Aktif'
        : `<span class="badge failed" title="${esc(u.blacklist_reason || '')}">Blacklist</span>${u.blacklist_reason ? ` <span class="muted">${esc(u.blacklist_reason)}</span>` : ''}`;
      const actions = isSuper() && !protectedRow
        ? `${self ? '' : `<button class="small ghost" data-act="blacklist" data-active="${u.active}">${u.active ? 'Blacklist' : 'Buka blacklist'}</button>`}
           <button class="small ghost" data-act="password">Reset sandi</button>`
        : '';
      return `<tr data-id="${u.id}" data-name="${esc(u.username)}"><td>${esc(u.username)}</td><td>${role}</td><td>${status}</td>
        <td>${num(u.sent)}</td><td>${rp(u.earned)}</td><td>${rp(u.balance)}</td><td>${time(u.last_claim_at)}</td>
        ${isSuper() ? `<td class="actions">${actions}</td>` : ''}</tr>`;
    }));
}

loaders.users = async () => {
  userItems = (await api('GET', '/admin/users')).items;
  renderUsers();
};
$('#userSearch').addEventListener('input', renderUsers);
$('#userRoleFilter').addEventListener('change', renderUsers);

$('#userForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('[data-error]', f).textContent = '';
  try {
    await api('POST', '/admin/users', {
      username: f.username.value, password: f.password.value, role: isSuper() ? f.role.value : 'blaster',
    });
    f.reset();
    loaders.users();
  } catch (ex) {
    $('[data-error]', f).textContent = ex.message;
  }
});

function randomPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const buf = new Uint32Array(8);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => chars[n % chars.length]).join('');
}

$('#userTable').addEventListener('change', async (e) => {
  const sel = e.target.closest('select[data-act="role"]');
  if (!sel) return;
  const tr = sel.closest('tr');
  const role = sel.value;
  if (!confirm(`Ubah peran "${tr.dataset.name}" menjadi ${ROLE[role]}?`)) { loaders.users(); return; }
  try {
    await api('POST', `/admin/users/${tr.dataset.id}/role`, { role });
  } catch (ex) {
    alert(ex.message);
  }
  loaders.users();
});

$('#userTable').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const tr = btn.closest('tr');
  const id = tr.dataset.id;
  try {
    if (btn.dataset.act === 'blacklist') {
      if (btn.dataset.active === 'true') {
        const reason = prompt(`Blacklist "${tr.dataset.name}"? Akun tidak bisa login dan nomor yang sedang dikerjakan kembali ke antrean.\n\nAlasan:`);
        if (reason === null) return;
        await api('PATCH', `/admin/users/${id}`, { blacklist: true, reason });
      } else {
        if (!confirm(`Buka blacklist "${tr.dataset.name}"?`)) return;
        await api('PATCH', `/admin/users/${id}`, { blacklist: false });
      }
    } else {
      const password = prompt(`Kata sandi baru untuk "${tr.dataset.name}" (min 6 karakter):`, randomPassword());
      if (!password) return;
      await api('PATCH', `/admin/users/${id}`, { password });
      alert(`Kata sandi "${tr.dataset.name}" direset menjadi:\n\n${password}\n\nBerikan ke pemilik akun.`);
    }
    loaders.users();
  } catch (ex) {
    alert(ex.message);
  }
});

// ---------- Laporan ----------
const wibDate = (offsetDays = 0) => new Date(Date.now() + 7 * 3600_000 - offsetDays * 86400_000).toISOString().slice(0, 10);
$('#repFrom').value = wibDate();
$('#repTo').value = wibDate();

loaders.reports = async () => {
  const from = $('#repFrom').value;
  const to = $('#repTo').value;
  const d = await api('GET', `/admin/reports/summary?from=${from}&to=${to}`);
  const t = d.total;
  $('#repStats').innerHTML = [
    ['Terkirim (centang 1+)', num(t.sent)], ['Centang 2', num(t.delivered)], ['Dibaca', num(t.read)],
    ['Tanpa centang', num(t.unconfirmed)], ['Gagal', num(t.failed)], ['Tidak terdaftar', num(t.invalid)],
    ['Reward', rp(t.reward)], ['Penarikan dibayar', rp(t.paid)],
  ].map(([k, v]) => `<div class="stat"><b>${v}</b><span>${k}</span></div>`).join('');
  table($('#repTable'), ['Blaster', 'Terkirim', 'Centang 2', 'Dibaca', 'Tanpa centang', 'Gagal', 'Tidak terdaftar', 'Reward', 'Dibayar'],
    d.rows.map((r) => `<tr><td>${esc(r.username)}</td><td>${num(r.sent)}</td><td>${num(r.delivered)}</td><td>${num(r.read)}</td>
      <td>${num(r.unconfirmed)}</td><td>${num(r.failed)}</td><td>${num(r.invalid)}</td><td>${rp(r.reward)}</td><td>${rp(r.paid)}</td></tr>`));
};
$('#repShow').addEventListener('click', () => loaders.reports().catch((ex) => alert(ex.message)));
$$('[data-range]').forEach((b) => b.addEventListener('click', () => {
  const n = Number(b.dataset.range);
  $('#repFrom').value = wibDate(n === 1 ? 1 : Math.max(0, n - 1));
  $('#repTo').value = n === 1 ? wibDate(1) : wibDate();
  loaders.reports().catch((ex) => alert(ex.message));
}));

async function download(params, btn) {
  const old = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Menyiapkan...'; }
  try {
    const res = await fetch('/api/admin/reports/export?' + new URLSearchParams(params), {
      headers: { authorization: 'Bearer ' + token },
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
    alert(ex.message);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = old; }
  }
}
$$('[data-export]').forEach((b) => b.addEventListener('click', () => download({
  type: b.dataset.export, from: $('#repFrom').value, to: $('#repTo').value,
}, b)));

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
// ---------- Bank & e-wallet ----------
let providers = [];
function renderProviders() {
  table($('#providerTable'), ['Jenis', 'Nama', 'Digit min', 'Digit maks', ''],
    providers.map((p, i) => `<tr data-i="${i}"${p.active === false ? ' class="muted"' : ''}>
      <td><select data-f="kind"><option value="bank"${p.kind === 'bank' ? ' selected' : ''}>Bank</option>
        <option value="ewallet"${p.kind === 'ewallet' ? ' selected' : ''}>E-wallet</option></select></td>
      <td><input data-f="name" value="${esc(p.name)}" maxlength="40">${p.active === false ? '<span class="hint"> nonaktif</span>' : ''}</td>
      <td><input data-f="digits_min" type="number" min="4" max="30" value="${p.digits_min}" style="width:80px"></td>
      <td><input data-f="digits_max" type="number" min="4" max="30" value="${p.digits_max}" style="width:80px"></td>
      <td><button type="button" class="small ghost" data-del>Hapus</button></td></tr>`));
}
async function loadProviders() {
  providers = (await api('GET', '/admin/payout-providers')).items;
  renderProviders();
}
$('#providerTable').addEventListener('input', (e) => {
  const el = e.target.closest('[data-f]');
  if (!el) return;
  const p = providers[el.closest('tr').dataset.i];
  p[el.dataset.f] = el.type === 'number' ? Number(el.value) : el.value;
});
$('#providerTable').addEventListener('click', (e) => {
  if (!e.target.closest('[data-del]')) return;
  providers.splice(Number(e.target.closest('tr').dataset.i), 1);
  renderProviders();
});
$('#providerAdd').addEventListener('click', () => {
  providers.push({ kind: 'bank', name: '', digits_min: 10, digits_max: 14 });
  renderProviders();
  $('#providerTable tr:last-child input[data-f="name"]').focus();
});
$('#providerSave').addEventListener('click', async () => {
  $('#providerOk').textContent = '';
  $('#providerErr').textContent = '';
  try {
    providers = (await api('PUT', '/admin/payout-providers', { items: providers })).items;
    renderProviders();
    $('#providerOk').textContent = 'Daftar tersimpan.';
  } catch (ex) {
    $('#providerErr').textContent = ex.message;
  }
});

// ---------- Aplikasi (APK) ----------
const mb = (n) => (Number(n || 0) / 1048576).toFixed(1) + ' MB';
async function loadApk() {
  $('#apkLink').textContent = location.origin + '/apk';
  $('#apkLink').href = '/apk';
  const { release: r } = await api('GET', '/admin/app-release');
  $('#apkCurrent').innerHTML = r
    ? `Versi aktif: <b>${esc(r.version_name)}</b> (build ${r.version_code}) · ${mb(r.size)} · diunggah ${time(r.created_at)}${r.force_update ? ' · <span class="badge failed">wajib</span>' : ''}`
    : 'Belum ada APK yang diunggah.';
  $('#apkNotes').value = r?.notes || '';
  $('#apkForce').checked = !!r?.force_update;
}
$('#apkUpload').addEventListener('click', async () => {
  const btn = $('#apkUpload');
  const file = $('#apkFile').files[0];
  $('#apkOk').textContent = '';
  $('#apkErr').textContent = '';
  if (!file) { $('#apkErr').textContent = 'Pilih file APK dulu.'; return; }
  btn.disabled = true;
  btn.textContent = 'Mengunggah...';
  try {
    const data = await new Promise((ok, fail) => {
      const rd = new FileReader();
      rd.onload = () => ok(rd.result);
      rd.onerror = () => fail(new Error('Gagal membaca file'));
      rd.readAsDataURL(file);
    });
    const { release: r } = await api('PUT', '/admin/app-release', {
      data, notes: $('#apkNotes').value, force_update: $('#apkForce').checked,
    });
    $('#apkFile').value = '';
    $('#apkOk').textContent = `APK versi ${r.version_name} (build ${r.version_code}) aktif. Blaster akan mendapat notifikasi update.`;
    await loadApk();
  } catch (ex) {
    $('#apkErr').textContent = ex.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unggah APK';
  }
});
$('#apkSaveMeta').addEventListener('click', async () => {
  $('#apkOk').textContent = '';
  $('#apkErr').textContent = '';
  try {
    await api('PATCH', '/admin/app-release', { notes: $('#apkNotes').value, force_update: $('#apkForce').checked });
    $('#apkOk').textContent = 'Tersimpan.';
    await loadApk();
  } catch (ex) {
    $('#apkErr').textContent = ex.message;
  }
});

loaders.settings = async () => {
  loadApk().catch((ex) => { $('#apkErr').textContent = ex.message; });
  loadProviders().catch((ex) => { $('#providerErr').textContent = ex.message; });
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
async function start() {
  try {
    me = (await api('GET', '/me')).user;
  } catch (ex) {
    logout();
    $('#loginError').textContent = ex.message;
    return;
  }
  if (!['admin', 'superadmin'].includes(me.role)) { logout(); return; }
  $$('[data-super]').forEach((el) => el.classList.toggle('hidden', !isSuper()));
  $('#whoami').textContent = `${me.username} · ${ROLE[me.role]}`;
  if (!isSuper() && current === 'settings') current = 'dashboard';
  $('#login').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  show(current);
}
setInterval(() => {
  if (token && document.visibilityState === 'visible' && current === 'dashboard') loaders.dashboard().catch(() => {});
}, 15000);
if (token) start(); else logout();
