// Telegram worker: tombol bantuan (akun official) dan syarat join channel pembayaran sebelum menarik saldo.
import { $, api, copy, esc, icon, modal, modalHead, toast } from '/admin/js/lib.js';
import { bridge } from './bridge.js';

const open = (url) => bridge.openUrl(url);

/** Pop up bantuan dari tombol chat mengambang. */
export function showSupport(username) {
  const d = modal(`${modalHead(`${icon('message')} Butuh bantuan?`)}
    <div class="modal-body support-body">
      <p>Ada kendala saat blast, penarikan, atau akun? Tim APRO BC siap membantu lewat Telegram official.</p>
      <ul class="support-list"><li>Kendala blast / WhatsApp</li><li>Penarikan saldo belum masuk</li><li>Lupa kata sandi / akun diblokir</li></ul>
      <button type="button" class="block tg-btn" data-tg>${icon('send')} Chat @${esc(username)} di Telegram</button>
      <p class="hint center">Sertakan username APRO BC kamu agar cepat dibantu.</p>
    </div>`);
  d.querySelector('[data-tg]').addEventListener('click', () => open(`https://t.me/${username}`));
}

/**
 * Pop up hubungkan akun Telegram: Telegram dibuka otomatis ke bot APRO BC; pop up tetap terbuka
 * dengan langkah, kode cadangan (/start KODE) dan cek status otomatis sampai akun terhubung.
 */
export function showLinkDialog(r, onLinked) {
  const cmd = `/start ${r.code || ''}`.trim();
  const d = modal(`${modalHead(`${icon('send')} Hubungkan Telegram`, 'Ikuti 3 langkah ini')}
    <div class="modal-body">
      <ol class="join-steps">
        <li><b>Buka bot APRO BC di Telegram</b><span>Tekan tombol di bawah, aplikasi Telegram akan terbuka.</span>
          <button type="button" class="sm" data-open>${icon('send')} Buka Telegram</button></li>
        <li><b>Tekan START di bot</b><span>Tombol START ada di bagian bawah chat bot @${esc(r.bot_username || '')}.</span></li>
        <li><b>Kembali ke aplikasi APRO BC</b><span>Status terhubung dicek otomatis.</span></li>
      </ol>
      <div class="tg-fallback"><b>Telegram tidak terbuka?</b>
        <span>Buka aplikasi Telegram sendiri, cari <b>@${esc(r.bot_username || '')}</b>, lalu kirim pesan ini ke bot:</span>
        <div class="tg-cmd"><code data-no-tr>${esc(cmd)}</code><button type="button" class="ghost sm" data-copy-cmd>Salin</button></div>
        <span class="hint">Kode berlaku 15 menit.</span></div>
      <p class="hint center" data-state>Menunggu kamu menekan START di bot...</p>
    </div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Tutup</button><button type="button" data-check>Saya sudah tekan START</button></div>`);
  const openTg = () => {
    // APK 1.10.1+ membuka Telegram langsung (true); APK lama tidak mengembalikan apa-apa dan hanya bisa link https.
    let ok = r.tg_url ? bridge.openUrl(r.tg_url) : undefined;
    if (ok !== true) ok = bridge.openUrl(r.url);
    if (ok === false) $('[data-state]', d).textContent = 'Telegram tidak bisa dibuka otomatis. Pakai cara di kotak "Telegram tidak terbuka?".';
  };
  let done = false;
  const check = async (manual) => {
    try {
      const st = await api('GET', '/telegram');
      if (st.connected) {
        done = true;
        clearInterval(timer);
        d.close();
        toast(`Telegram terhubung${st.username ? ` · @${st.username}` : ''}`);
        onLinked?.(st);
      } else if (st.error === 'taken') {
        $('[data-state]', d).innerHTML = '<b class="bad">Akun Telegram ini sudah tertaut ke akun APRO BC lain.</b> Silakan gunakan akun Telegram yang lain: login Telegram dengan akun lain, lalu tekan Buka Telegram lagi.';
      } else if (manual) {
        $('[data-state]', d).textContent = 'Belum terhubung. Pastikan sudah menekan START di bot @' + (r.bot_username || '') + ', lalu coba lagi.';
      }
    } catch (ex) { if (manual) toast(ex.message, 'bad'); }
  };
  const timer = setInterval(() => check(false), 3000);
  d.addEventListener('close', () => clearInterval(timer));
  $('[data-open]', d).addEventListener('click', openTg);
  $('[data-check]', d).addEventListener('click', () => check(true));
  $('[data-copy-cmd]', d).addEventListener('click', () => copy(cmd, 'Kode disalin'));
  openTg();
  void done;
}

/** Hubungkan akun Telegram lewat bot (dari Pengaturan / syarat penarikan). */
export async function connectTelegram(onLinked) {
  try {
    const { withVerify } = await import('./verify.js');
    const r = await withVerify('telegram', (verifyId) => api('POST', '/telegram/link', { verify_id: verifyId || undefined }));
    if (!r) return;
    showLinkDialog(r, onLinked);
  } catch (ex) { toast(ex.message, 'bad'); }
}

/** Pop up syarat penarikan: hubungkan Telegram, lalu join channel pembayaran. */
export function showJoinDialog(info, onRetry) {
  const linked = !info.need_link;
  const d = modal(`${modalHead(`${icon('send')} Join channel pembayaran`, 'Wajib sebelum menarik saldo')}
    <div class="modal-body">
      <p>Bukti setiap penarikan diumumkan di channel Telegram APRO BC. Selesaikan langkah berikut, lalu tarik saldo lagi.</p>
      <ol class="join-steps">
        <li class="${linked ? 'done' : ''}"><b>Hubungkan akun Telegram</b><span>${linked ? 'Sudah terhubung' : 'Buka bot APRO BC lalu tekan START'}</span>
          ${linked ? '' : `<button type="button" class="sm" data-link>${icon('send')} Hubungkan</button>`}</li>
        <li><b>Join channel pembayaran</b><span>Pakai akun Telegram yang sama</span>
          ${info.join_url ? `<button type="button" class="sm" data-join>${icon('send')} Buka channel</button>` : ''}</li>
      </ol>
    </div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Nanti</button><button type="button" data-retry>Sudah, tarik lagi</button></div>`);
  d.querySelector('[data-link]')?.addEventListener('click', connectTelegram);
  d.querySelector('[data-join]')?.addEventListener('click', () => open(info.join_url));
  d.querySelector('[data-retry]').addEventListener('click', () => { d.close(); onRetry?.(); });
}
