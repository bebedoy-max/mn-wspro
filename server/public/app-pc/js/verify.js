// Verifikasi tindakan penting: sidik jari (APK) atau kode OTP Telegram (HP tanpa sidik jari / emulator / browser).
import { $, api, icon, modal, modalHead, toast } from '/admin/js/lib.js';
import { bridge } from './bridge.js';

const TITLES = { withdraw: 'Konfirmasi penarikan', password: 'Konfirmasi ganti kata sandi', telegram: 'Konfirmasi ganti akun Telegram', bio: 'Aktifkan sidik jari' };

/**
 * Jalankan tindakan yang dilindungi. action(verifyId) dipanggil tanpa verifikasi dulu; bila server
 * meminta (428 need_verify), pengguna diverifikasi lalu action dipanggil lagi dengan verify_id.
 * Mengembalikan hasil action, atau null bila pengguna membatalkan verifikasi.
 */
export async function withVerify(purpose, action) {
  try {
    return await action(null);
  } catch (ex) {
    if (!ex.data?.need_verify) throw ex;
  }
  const id = await runVerify(purpose);
  if (!id) return null;
  return action(id);
}

/** Verifikasi pengguna; mengembalikan verify_id, atau null bila dibatalkan / tidak diperlukan. */
export async function runVerify(purpose) {
  const ch = await api('POST', '/verify/start', { purpose });
  if (!ch.required) return null;
  const bio = bridge.bioStatus();
  // Sidik jari: HP ini memegang kunci yang terdaftar di server.
  if (bio?.available && ch.bio_key_id && bio.keyId === ch.bio_key_id) {
    const r = await bridge.bioSign(ch.nonce, TITLES[purpose]);
    if (r.ok) {
      try { return (await api('POST', '/verify/finish', { id: ch.id, signature: r.signature })).verify_id; } catch (ex) { toast(ex.message, 'bad'); }
    } else if (!r.cancelled && r.error) toast(r.error, 'bad');
  }
  if (!ch.otp) {
    toast(ch.bio_key_id ? 'Sidik jari HP ini belum terdaftar. Hubungkan Telegram dulu atau hubungi admin.' : 'Hubungkan akun Telegram dulu.', 'bad');
    return null;
  }
  const id = await otpDialog(ch, purpose);
  // Setelah lolos OTP: tawarkan sidik jari agar berikutnya cukup tempel jari.
  if (id && bio?.available && bio.keyId !== ch.bio_key_id) offerEnroll(ch, id);
  return id;
}

function otpDialog(ch, purpose) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    const d = modal(`${modalHead(`${icon('lock')} ${TITLES[purpose]}`, 'Kode 6 angka dikirim ke akun Telegram kamu yang terhubung.')}
      <form class="modal-body" id="otpForm">
        <label>Kode verifikasi<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••" class="otp-input"></label>
        <div class="row-btns"><button type="button" class="ghost sm" data-resend disabled>Kirim ulang</button></div>
        <p class="hint" data-info>Mengirim kode...</p><p class="error" data-err></p>
        <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Verifikasi</button></div>
      </form>`);
    const f = $('#otpForm', d);
    const info = $('[data-info]', d);
    const resend = $('[data-resend]', d);
    let timer = null;
    const countdown = (s) => {
      clearInterval(timer);
      resend.disabled = true;
      let left = s;
      resend.textContent = `Kirim ulang (${left})`;
      timer = setInterval(() => {
        left -= 1;
        resend.textContent = left > 0 ? `Kirim ulang (${left})` : 'Kirim ulang';
        if (left <= 0) { clearInterval(timer); resend.disabled = false; }
      }, 1000);
    };
    const send = async () => {
      $('[data-err]', d).textContent = '';
      try {
        const r = await api('POST', '/verify/otp', { id: ch.id });
        info.textContent = 'Kode terkirim ke Telegram. Buka chat bot APRO BC.';
        countdown(r.resend_after || 60);
      } catch (ex) {
        info.textContent = '';
        $('[data-err]', d).textContent = ex.message;
        resend.disabled = false;
        resend.textContent = 'Kirim ulang';
      }
    };
    send();
    resend.addEventListener('click', send);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const r = await api('POST', '/verify/finish', { id: ch.id, code: f.code.value });
        clearInterval(timer);
        finish(r.verify_id);
        d.close();
      } catch (ex) { $('[data-err]', d).textContent = ex.message; }
    });
    // Tutup (Batal / X / klik luar) = batal.
    d.addEventListener('close', () => { clearInterval(timer); finish(null); });
    f.code.focus();
  });
}

async function offerEnroll(ch, verifyId) {
  const d = modal(`${modalHead(`${icon('lock')} Aktifkan sidik jari?`)}
    <div class="modal-body"><p>Berikutnya cukup tempel sidik jari untuk penarikan, ganti kata sandi, dan ganti akun Telegram, tanpa menunggu kode.</p></div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Nanti</button><button type="button" data-yes>Aktifkan</button></div>`);
  $('[data-yes]', d).addEventListener('click', async () => {
    d.close();
    const r = await bridge.bioEnroll(ch.nonce, 'Aktifkan sidik jari');
    if (!r.ok) { if (!r.cancelled) toast(r.error || 'Gagal mengaktifkan sidik jari', 'bad'); return; }
    try {
      await api('POST', '/verify/bio-key', { verify_id: verifyId, public_key: r.publicKey, key_id: r.keyId, signature: r.signature });
      toast('Sidik jari aktif');
    } catch (ex) { bridge.bioReset(); toast(ex.message, 'bad'); }
  });
}

/** Aktifkan sidik jari dari Pengaturan (verifikasi dulu bila akun sudah punya cara verifikasi). */
export async function enrollFromSettings() {
  const bio = bridge.bioStatus();
  if (!bio?.available) { toast('HP ini tidak punya sidik jari yang terdaftar. Verifikasi memakai kode Telegram.', 'bad'); return false; }
  const ch = await api('POST', '/verify/start', { purpose: 'bio' });
  let body;
  if (ch.required) {
    if (!ch.otp) { toast('Hubungkan akun Telegram dulu, atau hubungi admin untuk reset.', 'bad'); return false; }
    const id = await otpDialog(ch, 'bio');
    if (!id) return false;
    body = { verify_id: id };
  } else {
    const pw = await passwordDialog();
    if (!pw) return false;
    body = { challenge_id: ch.id, password: pw };
  }
  const r = await bridge.bioEnroll(ch.nonce, 'Aktifkan sidik jari');
  if (!r.ok) { if (!r.cancelled) toast(r.error || 'Gagal mengaktifkan sidik jari', 'bad'); return false; }
  try {
    await api('POST', '/verify/bio-key', { ...body, public_key: r.publicKey, key_id: r.keyId, signature: r.signature });
    toast('Sidik jari aktif');
    return true;
  } catch (ex) { bridge.bioReset(); toast(ex.message, 'bad'); return false; }
}

function passwordDialog() {
  return new Promise((resolve) => {
    let done = false;
    const d = modal(`${modalHead('Masukkan kata sandi')}<form class="modal-body" id="pwq">
      <label>Kata sandi akun<input name="pw" type="password" autocomplete="current-password" required></label>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Lanjut</button></div></form>`);
    $('#pwq', d).addEventListener('submit', (e) => { e.preventDefault(); done = true; resolve(e.target.pw.value); d.close(); });
    d.addEventListener('close', () => { if (!done) resolve(null); });
  });
}
