// Telegram worker: tombol bantuan (akun official) dan syarat join channel pembayaran sebelum menarik saldo.
import { api, esc, icon, modal, modalHead, toast } from '/admin/js/lib.js';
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

/** Hubungkan akun Telegram lewat bot: buka t.me/<bot>?start=<kode>. */
export async function connectTelegram() {
  try {
    const { withVerify } = await import('./verify.js');
    const r = await withVerify('telegram', (verifyId) => api('POST', '/telegram/link', { verify_id: verifyId || undefined }));
    if (!r) return;
    open(r.url);
    toast('Tekan START di bot Telegram, lalu kembali ke aplikasi.');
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
