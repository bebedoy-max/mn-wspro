// Pusat notifikasi bersuara ke aplikasi blaster (APK 1.10+): kirim manual / terjadwal,
// pemicu otomatis (kampanye baru, data baru, penarikan diproses) dan jadwal harian.
import { $, $$, api, badge, confirmBox, empty, esc, icon, pageHead, panel, table, time, toast } from '../lib.js';

const SOURCE = { manual: 'Manual', campaign: 'Kampanye baru', data: 'Data baru', schedule: 'Jadwal harian' };
const wibNow = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16);

export default async function notifications(el) {
  let settings = null;
  el.innerHTML = pageHead('Notifikasi', 'Notifikasi bersuara "Aprooo" ke HP blaster. Dengan push instan (Firebase) langsung sampai dalam hitungan detik walau aplikasi tertutup (APK 1.12.0+); tanpa itu ±30 detik saat aplikasi terbuka, maks ±15 menit saat tertutup.')
    + `<div id="nFcm"></div><div class="grid-2 notif-grid"><div id="nSend"></div><div id="nAuto"></div></div><div id="nSched"></div><div id="nHist"></div>`;

  // ---------- Push instan (Firebase Cloud Messaging) ----------
  async function loadFcm() {
    const c = await api('GET', '/admin/push-config').catch(() => null);
    if (!c) { $('#nFcm').innerHTML = ''; return; }
    $('#nFcm').innerHTML = panel({
      title: 'Push instan (Firebase)',
      desc: 'Notifikasi langsung muncul di HP blaster dalam hitungan detik, walau aplikasi APRO BC tertutup (seperti WSPro).',
      actions: c.configured ? badge('success', 'Aktif') : badge('failed', 'Belum diatur'),
      body: `<div class="kv"><span>Project Firebase</span><b>${esc(c.project_id || '–')}</b></div>
        <div class="kv"><span>HP terdaftar</span><b>${c.tokens} HP · ${c.users} blaster</b></div>
        ${c.source === 'env' ? '<p class="hint">Kunci dari variabel server FCM_SERVICE_ACCOUNT.</p>' : `
        <form id="fcmForm" class="form-col" style="margin-top:10px">
          <label>Kunci service account Firebase (JSON)<textarea name="sa" rows="3" placeholder='${c.configured ? 'Tersimpan. Tempel kunci baru untuk mengganti.' : 'Tempel isi file JSON service account dari Firebase Console'}'></textarea></label>
          <label class="file-pick">${icon('file')} Atau pilih file .json<input type="file" accept=".json,application/json" hidden></label>
          <p class="error" data-err></p>
          <div class="row-btns"><button type="submit">${icon('check')} Simpan kunci</button>
            ${c.configured ? '<button type="button" class="ghost" data-clear>Hapus kunci</button>' : ''}</div>
        </form>`}
        ${c.configured ? `<form id="fcmTest" class="form-2" style="margin-top:12px;align-items:end">
          <label>Kirim uji ke (kosongkan = semua blaster)<input name="username" placeholder="username blaster" autocomplete="off"></label>
          <button type="submit" class="ghost">${icon('send')} Kirim uji</button></form>` : ''}` });
    const f = $('#fcmForm');
    if (f) {
      $('input[type=file]', f).addEventListener('change', async (e) => { const file = e.target.files?.[0]; if (file) f.sa.value = await file.text(); });
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!f.sa.value.trim()) { $('[data-err]', f).textContent = 'Tempel kunci service account dulu'; return; }
        try { await api('PUT', '/admin/push-config', { service_account: f.sa.value }); toast('Kunci Firebase tersimpan'); loadFcm(); }
        catch (ex) { $('[data-err]', f).textContent = ex.message; }
      });
      $('[data-clear]', f)?.addEventListener('click', async () => {
        if (!(await confirmBox('Hapus kunci Firebase?', 'Notifikasi kembali memakai cek berkala (tidak instan).'))) return;
        await api('PUT', '/admin/push-config', { service_account: '' }); toast('Kunci Firebase dihapus'); loadFcm();
      });
    }
    $('#fcmTest')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await api('POST', '/admin/push-test', { username: e.target.username.value.trim() });
        toast(r.sent ? `Terkirim ke ${r.sent} HP${r.failed ? ` · ${r.failed} gagal` : ''}` : 'Belum ada HP terdaftar (pasang APK 1.12.0+ lalu login)', r.sent ? 'ok' : 'bad');
      } catch (ex) { toast(ex.message, 'bad'); }
    });
  }
  loadFcm();

  // ---------- Kirim manual ----------
  $('#nSend').innerHTML = panel({
    title: 'Kirim notifikasi', desc: 'Ke semua blaster atau satu blaster, sekarang atau terjadwal.',
    body: `<form id="sendForm" class="form-col">
      <label>Judul<input name="title" maxlength="80" required placeholder="Contoh: Bonus malam ini 🔥"></label>
      <label>Pesan<textarea name="body" rows="3" maxlength="300" required placeholder="Contoh: Reward naik jadi Rp1.500/pesan sampai jam 23.00. Ayo START!"></textarea></label>
      <div class="form-2">
        <label>Penerima<select name="target"><option value="all">Semua blaster</option><option value="one">Satu blaster</option></select></label>
        <label class="hidden" data-user>Username blaster<input name="username" autocomplete="off"></label>
      </div>
      <div class="form-2">
        <label>Waktu kirim<select name="when"><option value="now">Sekarang</option><option value="later">Jadwalkan</option></select></label>
        <label class="hidden" data-at>Tanggal & jam (WIB)<input name="send_at" type="datetime-local" min="${wibNow()}"></label>
      </div>
      <div class="notif-preview"><span class="np-icon">${icon('bell')}</span><div><b data-pt>Judul notifikasi</b><span data-pb>Isi pesan tampil di sini</span></div><small>APRO BC · sekarang</small></div>
      <p class="error" data-err></p>
      <button type="submit">${icon('send')} Kirim</button>
    </form>` });
  const f = $('#sendForm');
  const sync = () => {
    $('[data-user]', f).classList.toggle('hidden', f.target.value !== 'one');
    $('[data-at]', f).classList.toggle('hidden', f.when.value !== 'later');
    $('[data-pt]', f).textContent = f.title.value || 'Judul notifikasi';
    $('[data-pb]', f).textContent = f.body.value || 'Isi pesan tampil di sini';
  };
  f.addEventListener('input', sync);
  f.addEventListener('change', sync);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('[data-err]', f).textContent = '';
    const body = { title: f.title.value, body: f.body.value };
    if (f.target.value === 'one') {
      if (!f.username.value.trim()) { $('[data-err]', f).textContent = 'Isi username blaster'; return; }
      body.username = f.username.value.trim();
    }
    if (f.when.value === 'later') {
      if (!f.send_at.value) { $('[data-err]', f).textContent = 'Pilih tanggal & jam kirim'; return; }
      body.send_at = `${f.send_at.value}:00+07:00`;
    }
    try {
      await api('POST', '/admin/push', body);
      toast(body.send_at ? 'Notifikasi dijadwalkan' : 'Notifikasi dikirim');
      f.reset(); sync(); loadHistory();
    } catch (ex) { $('[data-err]', f).textContent = ex.message; }
  });

  // ---------- Otomatis ----------
  const autoRow = (key, label, desc, custom) => `<div class="auto-row">
      <label class="check"><input type="checkbox" name="notif_${key}"> <b>${label}</b></label><p class="hint">${desc}</p>
      ${custom ? `<div class="auto-custom"><input name="notif_${key}_title" maxlength="80" placeholder="Judul (kosong = teks bawaan sesuai bahasa)">
        <input name="notif_${key}_body" maxlength="300" placeholder="Pesan (kosong = teks bawaan sesuai bahasa)"></div>` : ''}</div>`;
  function renderAuto() {
    $('#nAuto').innerHTML = panel({
      title: 'Notifikasi otomatis', desc: 'Dikirim sendiri oleh sistem saat kejadian terjadi.',
      body: `<form id="autoForm">
        ${autoRow('campaign', 'Kampanye baru dijalankan', 'Saat admin menekan Jalankan pada kampanye.', true)}
        ${autoRow('data', 'Data / nomor baru masuk', 'Saat nomor ditambahkan ke kampanye yang sedang berjalan (maks 1x per 10 menit).', true)}
        ${autoRow('wd', 'Penarikan diproses', 'Ke blaster yang bersangkutan saat penarikannya dibayar atau ditolak (teks otomatis berisi jumlah).', false)}
        <p class="ok" data-ok></p><p class="error" data-err></p>
        <button type="submit">${icon('check')} Simpan</button></form>` });
    const a = $('#autoForm');
    for (const k of ['campaign', 'data', 'wd']) a[`notif_${k}`].checked = !!settings[`notif_${k}`];
    for (const k of ['campaign_title', 'campaign_body', 'data_title', 'data_body']) a[`notif_${k}`].value = settings[`notif_${k}`] || '';
    a.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {};
      for (const k of ['campaign', 'data', 'wd']) body[`notif_${k}`] = a[`notif_${k}`].checked;
      for (const k of ['campaign_title', 'campaign_body', 'data_title', 'data_body']) body[`notif_${k}`] = a[`notif_${k}`].value;
      try { settings = (await api('PUT', '/admin/settings', body)).settings; toast('Notifikasi otomatis tersimpan'); } catch (ex) { $('[data-err]', a).textContent = ex.message; }
    });
  }

  // ---------- Jadwal harian ----------
  let rows = [];
  function renderSched() {
    $('#nSched').innerHTML = panel({
      title: 'Jadwal harian', desc: 'Dikirim otomatis setiap hari pada jam yang ditentukan (WIB), maks 10 jadwal. Contoh: pengingat pagi untuk mulai blast.',
      actions: `<button class="ghost sm" id="schAdd" ${rows.length >= 10 ? 'disabled' : ''}>${icon('plus')} Tambah jadwal</button>`,
      body: `<div class="sched-list">${rows.length ? rows.map((r, i) => `<div class="sched-row" data-i="${i}">
          <input type="time" data-f="time" value="${esc(r.time)}">
          <input data-f="title" maxlength="80" placeholder="Judul" value="${esc(r.title)}">
          <input data-f="body" maxlength="300" placeholder="Pesan" value="${esc(r.body)}">
          <label class="check"><input type="checkbox" data-f="enabled" ${r.enabled ? 'checked' : ''}> Aktif</label>
          <button class="icon-btn" data-del title="Hapus">${icon('x')}</button></div>`).join('')
        : '<p class="muted">Belum ada jadwal.</p>'}</div>
        <p class="error" data-err></p><button id="schSave" ${rows.length ? '' : 'class="ghost"'}>${icon('check')} Simpan jadwal</button>` });
  }
  $('#nSched').addEventListener('input', (e) => {
    const row = e.target.closest('[data-i]');
    if (!row || !e.target.dataset.f) return;
    const r = rows[Number(row.dataset.i)];
    r[e.target.dataset.f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  });
  $('#nSched').addEventListener('click', async (e) => {
    if (e.target.closest('#schAdd')) { rows.push({ time: '09:00', title: '', body: '', enabled: true }); renderSched(); return; }
    const del = e.target.closest('[data-del]');
    if (del) { rows.splice(Number(del.closest('[data-i]').dataset.i), 1); renderSched(); return; }
    if (e.target.closest('#schSave')) {
      if (rows.some((r) => !r.title.trim() || !r.body.trim())) { $('#nSched [data-err]').textContent = 'Isi judul dan pesan setiap jadwal'; return; }
      try {
        settings = (await api('PUT', '/admin/settings', { notif_schedules: rows })).settings;
        rows = settings.notif_schedules.map((r) => ({ ...r }));
        renderSched();
        toast('Jadwal tersimpan');
      } catch (ex) { $('#nSched [data-err]').textContent = ex.message; }
    }
  });

  // ---------- Riwayat ----------
  async function loadHistory() {
    const d = await api('GET', '/admin/push');
    $('#nHist').innerHTML = panel({
      title: 'Riwayat notifikasi', desc: `${d.recipients} blaster aktif · 60 terakhir`,
      body: d.items.length ? table(['Waktu', 'Judul & pesan', 'Penerima', 'Sumber', 'Status', ''], d.items.map((n) => `<tr>
        <td class="m-t">${time(n.send_at)}</td>
        <td class="m-d"><b>${esc(n.title || '(teks bawaan)')}</b><span class="sub">${esc(n.body || 'Sesuai bahasa aplikasi blaster')}</span></td>
        <td class="m-s">${n.username ? esc(n.username) : 'Semua blaster'}</td>
        <td class="m-hide">${SOURCE[n.source] || n.source}${n.created_by_name ? `<span class="sub">oleh ${esc(n.created_by_name)}</span>` : ''}</td>
        <td class="m-c">${n.scheduled ? badge('pending', 'Terjadwal') : badge('delivered', 'Terkirim')}</td>
        <td class="right">${n.scheduled ? `<button class="ghost sm" data-cancel="${n.id}">Batalkan</button>` : ''}</td></tr>`), 'Belum ada notifikasi', 'm-rows m-push')
        : empty('Belum ada notifikasi', 'Notifikasi yang dikirim manual maupun otomatis tampil di sini.'),
    });
  }
  $('#nHist').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-cancel]');
    if (!b) return;
    if (!(await confirmBox('Batalkan notifikasi terjadwal?', 'Notifikasi ini tidak akan dikirim.', 'Batalkan', 'danger'))) return;
    try { await api('DELETE', `/admin/push/${b.dataset.cancel}`); toast('Dibatalkan'); loadHistory(); } catch (ex) { toast(ex.message, 'bad'); }
  });

  settings = (await api('GET', '/admin/settings')).settings;
  rows = (settings.notif_schedules || []).map((r) => ({ ...r }));
  renderAuto();
  renderSched();
  await loadHistory();
  void $$;
}
