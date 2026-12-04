// Pengaturan worker: akun, kata sandi, aplikasi & update, izin HP, keluar.
import { connectTelegram } from '../telegram.js';
import { enrollFromSettings, withVerify } from '../verify.js';
import { LANGS, lang, langPicker } from '../i18n.js';
import { $, api, confirmBox, date, esc, icon, modal, modalHead, toast } from '/admin/js/lib.js';
import { bridge, inApp } from '../bridge.js';
import { logout, refreshMe } from '../app.js';

export default async function settings(el) {
  const me = await refreshMe();
  const u = me.user;
  const ver = bridge.version();
  const rel = me.app_release;
  const hasUpdate = rel && ver && rel.version_code > ver.versionCode;
  const st = bridge.state();
  el.innerHTML = `<div class="page-title"><h1>Pengaturan</h1><p>Akun dan aplikasi APRO BC.</p></div>
    <section class="panel"><div class="panel-body">
      <div class="profile">${'<span class="avatar big">' + esc(u.username.slice(0, 2).toUpperCase()) + '</span>'}
        <div><b>${esc(u.username)}</b><span>Bergabung ${date(u.created_at)}</span><span>Kode referal: <b class="mono">${esc(u.referral_code || '-')}</b></span></div></div>
    </div></section>

    ${hasUpdate ? `<section class="panel update-panel"><div class="panel-body">
      <b>${icon('download')} Update ${esc(rel.version_name)} tersedia${rel.force_update ? ' (wajib)' : ''}</b>
      ${rel.notes ? `<ul class="notes">${rel.notes.split('\n').filter(Boolean).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
      <p class="hint">Setelah unduhan selesai, buka file APK lalu tekan Instal / Update. Tidak perlu uninstall; akun &amp; saldo aman.</p>
      <button class="block" id="updBtn">${icon('download')} Update sekarang</button></div></section>` : ''}

    <section class="panel"><div class="panel-body list">
      <button class="row-item" id="langBtn">${icon('globe')}<div><b>Bahasa</b><span data-no-tr>${LANGS[lang]}</span></div>${icon('chevron')}</button>
      <button class="row-item" id="tgBtn">${icon('send')}<div><b>Telegram</b><span id="tgState">Memuat...</span></div>${icon('chevron')}</button>
      ${bridge.bioStatus() ? `<button class="row-item" id="bioBtn">${icon('shield')}<div><b>Sidik jari</b><span id="bioState">Memuat...</span></div>${icon('chevron')}</button>` : ''}
      <button class="row-item" id="pwBtn">${icon('lock')}<div><b>Ganti kata sandi</b><span>Ubah kata sandi akun</span></div>${icon('chevron')}</button>
      ${inApp ? `<button class="row-item" id="a11yBtn">${icon('shield')}<div><b>Aksesibilitas</b><span>${st?.a11y ? 'Aktif' : 'Belum aktif'}</span></div>${icon('chevron')}</button>
      <button class="row-item" id="battBtn">${icon('battery')}<div><b>Penghemat baterai</b><span>Atur ke "Tanpa batasan"</span></div>${icon('chevron')}</button>
      <button class="row-item" id="infoBtn">${icon('info')}<div><b>Info aplikasi</b><span>Izin & "Remove restriction"</span></div>${icon('chevron')}</button>` : ''}
      <a class="row-item" href="/apk">${icon('phone')}<div><b>Aplikasi</b><span>Versi ${esc(ver ? `${ver.versionName} (build ${ver.versionCode})` : 'web')}${rel ? ` · terbaru ${esc(rel.version_name)}` : ''}</span></div>${icon('chevron')}</a>
    </div></section>

    <button class="block danger" id="outBtn">${icon('logout')} Keluar</button>`;

  $('#updBtn')?.addEventListener('click', () => { if (st?.running) bridge.stop(); bridge.openUrl(`${location.origin}/apk?v=${rel.version_code}`); });
  // Status akun Telegram (untuk syarat join channel pembayaran).
  let tg = null;
  api('GET', '/telegram').then((r) => {
    tg = r;
    $('#tgState').textContent = r.connected ? `Terhubung${r.username ? ` · @${r.username}` : ''}` : r.bot_username ? 'Belum terhubung · ketuk untuk menghubungkan' : 'Belum tersedia';
  }).catch(() => { $('#tgState').textContent = 'Belum tersedia'; });
  $('#tgBtn').addEventListener('click', async () => {
    if (!tg?.bot_username) { toast('Fitur Telegram belum diaktifkan admin.', 'bad'); return; }
    if (!tg.connected) { connectTelegram(); return; }
    const d = modal(`${modalHead(`${icon('send')} Akun Telegram`, `Terhubung${tg.username ? ` sebagai @${esc(tg.username)}` : ''}`)}
      <div class="modal-body list">
        ${tg.join_url ? `<button class="row-item" data-join>${icon('send')}<div><b>Buka channel pembayaran</b><span>Wajib join sebelum menarik saldo</span></div>${icon('chevron')}</button>` : ''}
        <button class="row-item" data-change>${icon('refresh')}<div><b>Ganti akun Telegram</b><span>Verifikasi dulu dengan sidik jari atau kode ke Telegram lama</span></div>${icon('chevron')}</button>
        <p class="hint">Akun Telegram lama hilang / tidak bisa dibuka? Hubungi admin untuk reset.</p>
      </div>`);
    $('[data-join]', d)?.addEventListener('click', () => bridge.openUrl(tg.join_url));
    $('[data-change]', d).addEventListener('click', async () => {
      d.close();
      try {
        const r = await withVerify('telegram', (verifyId) => api('POST', '/telegram/link', { verify_id: verifyId || undefined }));
        if (!r) return;
        bridge.openUrl(r.url);
        toast('Buka bot dengan akun Telegram baru lalu tekan START.');
      } catch (ex) { toast(ex.message, 'bad'); }
    });
  });

  // Sidik jari (APK): aktif bila kunci HP ini terdaftar di server.
  const bio = bridge.bioStatus();
  if (bio) {
    api('POST', '/verify/start', { purpose: 'bio' }).then((ch) => {
      const on = bio.keyId && ch.bio_key_id === bio.keyId;
      $('#bioState').textContent = !bio.available ? 'Tidak tersedia'
        : on ? 'Aktif' : 'Belum aktif';
      $('#bioBtn').addEventListener('click', async () => {
        if (!bio.available) { toast('HP ini tidak punya sidik jari yang terdaftar. Verifikasi memakai kode Telegram.', 'bad'); return; }
        if (on) { toast('Sidik jari sudah aktif'); return; }
        if (await enrollFromSettings()) settings(el);
      });
    }).catch(() => { $('#bioState').textContent = 'Belum tersedia'; });
  }
  $('#langBtn').addEventListener('click', () => langPicker(modal, modalHead));
  $('#a11yBtn')?.addEventListener('click', bridge.openAccessibility);
  $('#battBtn')?.addEventListener('click', bridge.openBattery);
  $('#infoBtn')?.addEventListener('click', bridge.openAppInfo);
  $('#outBtn').addEventListener('click', async () => {
    if (await confirmBox('Keluar dari akun?', 'Blast yang berjalan akan dihentikan.', 'Keluar', 'danger')) logout();
  });
  $('#pwBtn').addEventListener('click', () => {
    const d = modal(`${modalHead('Ganti kata sandi')}<form class="modal-body" id="pwForm">
      <label>Kata sandi lama<input name="old" type="password" autocomplete="current-password" required></label>
      <label>Kata sandi baru<input name="new" type="password" autocomplete="new-password" minlength="6" required></label>
      <label>Ulangi kata sandi baru<input name="again" type="password" autocomplete="new-password" required></label>
      <p class="error" data-err></p>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Simpan</button></div></form>`);
    $('#pwForm', d).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      if (f.new.value !== f.again.value) { $('[data-err]', d).textContent = 'Kata sandi baru tidak sama'; return; }
      try {
        const r = await withVerify('password', (verifyId) => api('PUT', '/me/password', { old_password: f.old.value, new_password: f.new.value, verify_id: verifyId || undefined }));
        if (!r) return;
        d.close();
        toast('Kata sandi diganti');
      } catch (ex) { $('[data-err]', d).textContent = ex.message; }
    });
  });
}
