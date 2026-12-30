// Pusat notifikasi bersuara "Aprooo" ke aplikasi blaster: kirim manual / terjadwal, pemicu otomatis
// (kampanye baru, data baru, penarikan diproses), jadwal harian, riwayat, dan push instan (Firebase).
import { $, $$, api, badge, confirmBox, empty, esc, icon, modal, modalHead, num, pageHead, table, tabs, time, toast } from '../lib.js';

const SOURCE = { manual: 'Manual', campaign: 'Kampanye baru', data: 'Data baru', schedule: 'Jadwal harian', update: 'Update APK' };
const wibNow = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16);
const AUTO = [
  ['campaign', 'Kampanye baru dijalankan', 'Saat admin menekan Jalankan pada kampanye.', true],
  ['data', 'Data / nomor baru masuk', 'Saat nomor ditambahkan ke kampanye berjalan (maks 1× per 10 menit).', true],
  ['wd', 'Penarikan diproses', 'Ke blaster yang bersangkutan saat penarikannya dibayar / ditolak, lengkap dengan jumlahnya.', false],
  ['update', 'Update APK baru', 'Saat APK versi baru diunggah di Pengaturan → APK: judul berisi nomor versi, isi = catatan rilis (Apa yang baru).', false],
];

export default async function notifications(el) {
  let settings = null;
  let fcm = null;
  let hist = { items: [], recipients: 0 };
  let rows = [];
  let tab = 'send';
  let hf = 'all';

  el.innerHTML = pageHead('Notifikasi', 'Notifikasi bersuara "Aprooo" ke HP blaster.', '<div id="nFcmBtn"></div>')
    + '<div id="nStats" class="nt-stats"></div><div id="nTabs" class="nt-tabs"></div><div id="nBody"></div>';

  // ---------- Ringkasan ----------
  const scheduledCount = () => hist.items.filter((n) => n.scheduled).length;
  function renderTop() {
    const on = !!fcm?.configured;
    $('#nFcmBtn').innerHTML = fcm ? `<button type="button" class="nt-fcm ${on ? 'on' : ''}" id="fcmOpen">
      <span class="dot"></span>${on ? 'Push instan aktif' : 'Aktifkan push instan'}${icon('settings')}</button>` : '';
    const card = (ic, label, value, sub, tone = '') => `<div class="nt-stat ${tone}"><span class="ic-box">${icon(ic)}</span>
      <div><small>${label}</small><b>${value}</b><span>${sub}</span></div></div>`;
    $('#nStats').innerHTML = [
      card('bell', 'Pengiriman', on ? 'Instan' : 'Berkala', on ? '≤ 5 detik, walau aplikasi tertutup' : '±30 dtk aplikasi terbuka · ±15 mnt tertutup', on ? 'good' : 'warn'),
      card('phone', 'HP terdaftar push', fcm ? `${num(fcm.tokens)} HP` : '–', fcm ? `${num(fcm.users)} blaster · APK 1.12.1+` : 'Khusus super admin'),
      card('users', 'Blaster aktif', num(hist.recipients), 'Penerima "Semua blaster"'),
      card('clock', 'Terjadwal', num(scheduledCount()), `${rows.filter((r) => r.enabled).length} jadwal harian aktif`),
    ].join('');
    $('#nTabs').innerHTML = tabs([['send', 'Kirim'], ['auto', 'Otomatis'], ['sched', 'Jadwal harian', rows.length], ['hist', 'Riwayat', hist.items.length]], tab);
  }
  el.addEventListener('click', (e) => {
    const t = e.target.closest('#nTabs [data-tab]');
    if (t) { tab = t.dataset.tab; renderTop(); renderBody(); return; }
    if (e.target.closest('#fcmOpen')) fcmDialog();
  });

  // ---------- Isi per tab ----------
  function renderBody() {
    if (tab === 'send') renderSend();
    else if (tab === 'auto') renderAuto();
    else if (tab === 'sched') renderSched();
    else renderHist();
  }

  // Kirim manual
  function renderSend() {
    $('#nBody').innerHTML = `<section class="panel"><div class="panel-body nt-send">
      <form id="sendForm" class="form-col">
        <label><span class="lbl-row">Judul <small data-c="title">0/80</small></span><input name="title" maxlength="80" required placeholder="Contoh: Bonus malam ini 🔥"></label>
        <label><span class="lbl-row">Pesan <small data-c="body">0/300</small></span><textarea name="body" rows="4" maxlength="300" required placeholder="Contoh: Reward naik jadi Rp1.500/pesan sampai jam 23.00. Ayo START!"></textarea></label>
        <label><span class="lbl-row">Link <small>opsional · dibuka saat notif diketuk</small></span><input name="link" type="url" maxlength="300" inputmode="url" placeholder="https://..."></label>
        <div class="nt-opt"><span>Penerima</span><div class="rf-seg" data-seg="target">
          <button type="button" data-v="all" class="active">Semua blaster</button><button type="button" data-v="one">Satu blaster</button></div></div>
        <label class="hidden" data-user>Username blaster<input name="username" autocomplete="off" placeholder="username"></label>
        <div class="nt-opt"><span>Waktu</span><div class="rf-seg" data-seg="when">
          <button type="button" data-v="now" class="active">Sekarang</button><button type="button" data-v="later">Jadwalkan</button></div></div>
        <label class="hidden" data-at>Tanggal & jam (WIB)<input name="send_at" type="datetime-local" min="${wibNow()}"></label>
        <p class="error" data-err></p>
        <button type="submit" class="nt-submit">${icon('send')} <span data-sl>Kirim sekarang</span></button>
      </form>
      <div class="nt-phone"><div class="nt-screen">
        <div class="nt-clock">${new Date(Date.now() + 7 * 3600_000).toISOString().slice(11, 16)}</div>
        <div class="nt-card"><div class="nt-app"><span class="np-icon">${icon('bell')}</span>APRO BC · <span data-pw>sekarang</span></div>
          <b data-pt>Judul notifikasi</b><p data-pb>Isi pesan tampil di sini</p><p class="nt-plink hidden" data-plink>${icon('globe')} Ketuk untuk buka link</p></div>
        <p class="nt-meta" data-pm></p></div></div>
    </div></section>`;
    const f = $('#sendForm');
    const st = { target: 'all', when: 'now' };
    const sync = () => {
      $('[data-user]', f).classList.toggle('hidden', st.target !== 'one');
      $('[data-at]', f).classList.toggle('hidden', st.when !== 'later');
      $('[data-c="title"]', f).textContent = `${f.title.value.length}/80`;
      $('[data-c="body"]', f).textContent = `${f.body.value.length}/300`;
      $('[data-pt]').textContent = f.title.value || 'Judul notifikasi';
      $('[data-pb]').textContent = f.body.value || 'Isi pesan tampil di sini';
      $('[data-plink]').classList.toggle('hidden', !f.link.value.trim());
      const at = st.when === 'later' && f.send_at.value ? f.send_at.value.replace('T', ' ') : '';
      $('[data-pw]').textContent = at ? at.slice(11) : 'sekarang';
      $('[data-sl]', f).textContent = st.when === 'later' ? 'Jadwalkan' : 'Kirim sekarang';
      const who = st.target === 'one' ? (f.username.value.trim() ? `@${f.username.value.trim()}` : '1 blaster') : `${num(hist.recipients)} blaster`;
      $('[data-pm]').textContent = `Ke ${who} · ${at ? `${at} WIB` : fcm?.configured ? 'sampai ≤ 5 detik' : 'sampai ±30 dtk – 15 mnt'}`;
    };
    f.addEventListener('click', (e) => {
      const b = e.target.closest('[data-seg] [data-v]');
      if (!b) return;
      const seg = b.parentElement;
      st[seg.dataset.seg] = b.dataset.v;
      $$('[data-v]', seg).forEach((x) => x.classList.toggle('active', x === b));
      sync();
    });
    f.addEventListener('input', sync);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      $('[data-err]', f).textContent = '';
      const link = f.link.value.trim();
      if (link && !/^https?:\/\/\S+$/i.test(link)) { $('[data-err]', f).textContent = 'Link harus diawali http:// atau https://'; return; }
      const body = { title: f.title.value, body: f.body.value };
      if (link) body.link = link;
      if (st.target === 'one') {
        if (!f.username.value.trim()) { $('[data-err]', f).textContent = 'Isi username blaster'; return; }
        body.username = f.username.value.trim();
      }
      if (st.when === 'later') {
        if (!f.send_at.value) { $('[data-err]', f).textContent = 'Pilih tanggal & jam kirim'; return; }
        body.send_at = `${f.send_at.value}:00+07:00`;
      }
      try {
        await api('POST', '/admin/push', body);
        toast(body.send_at ? 'Notifikasi dijadwalkan' : 'Notifikasi dikirim');
        f.reset(); sync();
        await loadHistory(); renderTop();
      } catch (ex) { $('[data-err]', f).textContent = ex.message; }
    });
    sync();
  }

  // Otomatis: tersimpan langsung saat sakelar diubah / teks selesai diketik
  function renderAuto() {
    $('#nBody').innerHTML = `<section class="panel"><div class="panel-body nt-auto">${AUTO.map(([k, label, desc, custom]) => `
      <div class="nt-auto-row">
        <div class="nt-auto-head"><div><b>${label}</b><span>${desc}</span></div>
          <label class="switch"><input type="checkbox" data-k="notif_${k}" ${settings[`notif_${k}`] ? 'checked' : ''}><i></i></label></div>
        ${custom ? `<details ${settings[`notif_${k}_title`] || settings[`notif_${k}_body`] ? 'open' : ''}><summary>Teks sendiri <small>(kosong = teks bawaan sesuai bahasa blaster)</small></summary>
          <div class="form-2"><input data-k="notif_${k}_title" maxlength="80" placeholder="Judul" value="${esc(settings[`notif_${k}_title`] || '')}">
          <input data-k="notif_${k}_body" maxlength="300" placeholder="Pesan" value="${esc(settings[`notif_${k}_body`] || '')}"></div></details>` : ''}
      </div>`).join('')}</div></section>`;
    const save = async (input) => {
      const v = input.type === 'checkbox' ? input.checked : input.value;
      try { settings = (await api('PUT', '/admin/settings', { [input.dataset.k]: v })).settings; toast('Tersimpan'); }
      catch (ex) { toast(ex.message, 'bad'); }
    };
    $$('#nBody [data-k]').forEach((i) => i.addEventListener('change', () => save(i)));
  }

  // Jadwal harian
  function renderSched() {
    $('#nBody').innerHTML = `<section class="panel"><div class="panel-head"><div><h2>Jadwal harian</h2>
      <p>Dikirim otomatis setiap hari pada jam yang ditentukan (WIB), maks 10 jadwal.</p></div>
      <div class="panel-actions"><button class="ghost sm" id="schAdd" ${rows.length >= 10 ? 'disabled' : ''}>${icon('plus')} Tambah</button></div></div>
      <div class="panel-body"><div class="sched-list">${rows.length ? rows.map((r, i) => `<div class="sched-row ${r.enabled ? '' : 'off'}" data-i="${i}">
          <input type="time" data-f="time" value="${esc(r.time)}">
          <input data-f="title" maxlength="80" placeholder="Judul" value="${esc(r.title)}">
          <input data-f="body" maxlength="300" placeholder="Pesan" value="${esc(r.body)}">
          <label class="switch" title="Aktif"><input type="checkbox" data-f="enabled" ${r.enabled ? 'checked' : ''}><i></i></label>
          <button class="icon-btn" data-del title="Hapus">${icon('x')}</button></div>`).join('')
        : empty('Belum ada jadwal', 'Contoh: pengingat jam 08:00 untuk mulai blast.')}</div>
        <p class="error" data-err></p>${rows.length ? `<button id="schSave">${icon('check')} Simpan jadwal</button>` : ''}</div></section>`;
  }
  $('#nBody').addEventListener('input', (e) => {
    const row = e.target.closest('.sched-row');
    if (!row || !e.target.dataset.f) return;
    const r = rows[Number(row.dataset.i)];
    r[e.target.dataset.f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (e.target.type === 'checkbox') row.classList.toggle('off', !e.target.checked);
  });
  $('#nBody').addEventListener('click', async (e) => {
    if (e.target.closest('#schAdd')) { rows.push({ time: '09:00', title: '', body: '', enabled: true }); renderSched(); renderTop(); return; }
    const del = e.target.closest('.sched-row [data-del]');
    if (del) { rows.splice(Number(del.closest('[data-i]').dataset.i), 1); renderSched(); renderTop(); return; }
    if (e.target.closest('#schSave')) {
      if (rows.some((r) => !r.title.trim() || !r.body.trim())) { $('#nBody [data-err]').textContent = 'Isi judul dan pesan setiap jadwal'; return; }
      try {
        settings = (await api('PUT', '/admin/settings', { notif_schedules: rows })).settings;
        rows = settings.notif_schedules.map((r) => ({ ...r }));
        renderSched(); renderTop();
        toast('Jadwal tersimpan');
      } catch (ex) { $('#nBody [data-err]').textContent = ex.message; }
      return;
    }
    const hb = e.target.closest('[data-hf]');
    if (hb) { hf = hb.dataset.hf; renderHist(); return; }
    const c = e.target.closest('[data-cancel]');
    if (c) {
      if (!(await confirmBox('Batalkan notifikasi terjadwal?', 'Notifikasi ini tidak akan dikirim.', 'Batalkan', 'danger'))) return;
      try { await api('DELETE', `/admin/push/${c.dataset.cancel}`); toast('Dibatalkan'); await loadHistory(); renderTop(); renderHist(); }
      catch (ex) { toast(ex.message, 'bad'); }
    }
  });

  // Riwayat
  async function loadHistory() { hist = await api('GET', '/admin/push'); }
  function renderHist() {
    const items = hist.items.filter((n) => hf === 'all' || (hf === 'sched' ? n.scheduled : !n.scheduled));
    $('#nBody').innerHTML = `<section class="panel"><div class="panel-head"><div><h2>Riwayat notifikasi</h2><p>60 terakhir · manual & otomatis</p></div>
      <div class="panel-actions"><div class="rf-seg">${[['all', 'Semua'], ['sched', 'Terjadwal'], ['sent', 'Terkirim']].map(([k, l]) =>
        `<button type="button" data-hf="${k}" class="${hf === k ? 'active' : ''}">${l}</button>`).join('')}</div></div></div>
      <div class="panel-body">${items.length ? table(['Waktu', 'Judul & pesan', 'Penerima', 'Sumber', 'Status', ''], items.map((n) => `<tr>
        <td class="m-t">${time(n.send_at)}</td>
        <td class="m-d"><b>${esc(n.source === 'update' ? `Update APRO BC ${n.title || ''}` : n.title || '(teks bawaan)')}</b><span class="sub">${esc(n.body || 'Sesuai bahasa aplikasi blaster')}</span></td>
        <td class="m-s">${n.username ? esc(n.username) : 'Semua blaster'}</td>
        <td class="m-hide">${SOURCE[n.source] || n.source}${n.created_by_name ? `<span class="sub">oleh ${esc(n.created_by_name)}</span>` : ''}</td>
        <td class="m-c">${n.scheduled ? badge('pending', 'Terjadwal') : n.pushed_at ? badge('delivered', 'Terkirim · push') : badge('delivered', 'Terkirim')}</td>
        <td class="right">${n.scheduled ? `<button class="ghost sm" data-cancel="${n.id}">Batalkan</button>` : ''}</td></tr>`), 'Belum ada notifikasi', 'm-rows m-push')
        : empty('Belum ada notifikasi', 'Notifikasi yang dikirim manual maupun otomatis tampil di sini.')}</div></section>`;
  }

  // ---------- Push instan (Firebase) ----------
  function fcmDialog() {
    const c = fcm;
    const d = modal(`${modalHead('Push instan (Firebase)', 'Notifikasi langsung muncul di HP blaster dalam hitungan detik, walau aplikasi tertutup.')}
      <div class="modal-body">
        <div class="nt-fcm-status ${c.configured ? 'on' : ''}">${c.configured ? icon('check') : icon('alert')}
          <div><b>${c.configured ? 'Aktif' : 'Belum diatur'}</b><span>${c.configured ? `Project ${esc(c.project_id)} · ${num(c.tokens)} HP terdaftar` : 'Pasang kunci service account dari Firebase Console.'}</span></div></div>
        ${c.source === 'env' ? '<p class="hint">Kunci diambil dari variabel server FCM_SERVICE_ACCOUNT.</p>' : `
        <form id="fcmForm" class="form-col">
          <label class="nt-drop">${icon('file')}<b>${c.configured ? 'Ganti kunci' : 'Pilih file kunci .json'}</b>
            <span>Firebase → Project settings → Service accounts → Generate new private key</span>
            <input type="file" accept=".json,application/json" hidden></label>
          <details><summary>atau tempel isi JSON</summary><textarea name="sa" rows="4" placeholder='{"type": "service_account", ...}'></textarea></details>
          <p class="error" data-err></p>
          <div class="row-btns"><button type="submit">${icon('check')} Simpan kunci</button>
            ${c.configured ? '<button type="button" class="ghost danger" data-clear>Hapus kunci</button>' : ''}</div>
        </form>`}
        ${c.configured ? `<form id="fcmTest" class="nt-test"><input name="username" placeholder="username blaster (kosong = semua)" autocomplete="off">
          <button type="submit" class="ghost">${icon('send')} Kirim uji</button></form>` : ''}
      </div>`);
    const f = $('#fcmForm', d);
    const saveKey = async (raw) => {
      try { await api('PUT', '/admin/push-config', { service_account: raw }); toast('Kunci Firebase tersimpan'); d.close(); await loadFcm(); renderTop(); }
      catch (ex) { $('[data-err]', f).textContent = ex.message; }
    };
    if (f) {
      $('input[type=file]', f).addEventListener('change', async (e) => { const file = e.target.files?.[0]; if (file) saveKey(await file.text()); });
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!f.sa.value.trim()) { $('[data-err]', f).textContent = 'Pilih file kunci atau tempel isinya dulu'; return; }
        saveKey(f.sa.value);
      });
      $('[data-clear]', f)?.addEventListener('click', async () => {
        if (!(await confirmBox('Hapus kunci Firebase?', 'Notifikasi kembali memakai cek berkala (tidak instan).', 'Hapus', 'danger'))) return;
        await api('PUT', '/admin/push-config', { service_account: '' }); toast('Kunci Firebase dihapus'); d.close(); await loadFcm(); renderTop();
      });
    }
    $('#fcmTest', d)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await api('POST', '/admin/push-test', { username: e.target.username.value.trim() });
        toast(r.sent ? `Terkirim ke ${r.sent} HP${r.failed ? ` · ${r.failed} gagal` : ''}` : 'Belum ada HP terdaftar (pasang APK 1.12.1+ lalu login)', r.sent ? 'ok' : 'bad');
      } catch (ex) { toast(ex.message, 'bad'); }
    });
  }
  async function loadFcm() { fcm = await api('GET', '/admin/push-config').catch(() => null); }

  [settings] = await Promise.all([api('GET', '/admin/settings').then((r) => r.settings), loadHistory(), loadFcm()]);
  rows = (settings.notif_schedules || []).map((r) => ({ ...r }));
  renderTop();
  renderBody();
}
