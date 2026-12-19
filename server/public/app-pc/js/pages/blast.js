// Halaman WhatsApp (APRO BC PC): status WhatsApp Web, verifikasi nomor, pengaturan kirim, status & log langsung.
import { $, api, esc, icon, num, rp, toast } from '/admin/js/lib.js';
import { bridge, inApp } from '../bridge.js';
import { refreshMe, store, toggleBlast } from '../app.js';

export default async function blast(el) {
  if (!inApp) {
    el.innerHTML = `<div class="page-title"><h1>WhatsApp</h1><p>Blast berjalan dari WhatsApp Web resmi di aplikasi APRO BC PC.</p></div>
      <section class="panel"><div class="panel-body center">
        <p>${icon('phone', 'big')}</p><b>Buka di aplikasi APRO BC PC</b>
        <p class="muted">Fitur blast hanya bisa dijalankan dari aplikasi APRO BC PC di komputer Windows.</p>
        <a class="btn" href="/download/pc">${icon('download')} Unduh aplikasi PC</a></div></section>`;
    return;
  }

  el.innerHTML = `<div class="page-title"><h1>WhatsApp</h1><p>Akun WhatsApp Web di panel kanan dipakai untuk mengirim pesan kampanye.</p></div>
    <div id="bBody"></div>`;

  let lastSig = '';
  let lastLog = null;
  function render() {
    const st = bridge.state() || {};
    const me = store.me;
    const u = me.user;
    const wa = st.wa || {};
    const sig = JSON.stringify([st.running, wa.loggedIn, wa.qr, wa.me, u.wa_phone, u.send_image,
      u.wa_phone_verified_at, st.verify?.status, u.send_speed, u.typing_effect, u.rest_enabled, u.max_messages]);
    const structural = sig !== lastSig;
    lastSig = sig;
    if (structural) {
      lastLog = null;
      const verified = !!(u.wa_phone && u.wa_phone_verified_at);
      const match = verified && wa.me && wa.me === u.wa_phone;
      const busy = st.verify?.status === 'running';
      $('#bBody').innerHTML = `
        <section class="panel">
          <div class="panel-head"><div><h2>WhatsApp Web</h2><p>Login di panel kanan dengan scan kode QR dari HP kamu.</p></div></div>
          <div class="panel-body">
            <div class="perm ${wa.loggedIn ? 'ok' : 'bad'}">${icon(wa.loggedIn ? 'check' : 'alert')}
              <div><b>${wa.loggedIn ? `Login sebagai +${esc(wa.me || '...')}` : 'Belum login'}</b>
              <span>${wa.loggedIn ? 'WhatsApp Web siap dipakai.' : 'Di HP: WhatsApp → Perangkat tertaut → Tautkan perangkat, lalu scan kode QR di panel kanan.'}</span></div>
              <button class="sm ghost" data-act="reloadwa">Muat ulang</button></div>
            <div class="perm ${match ? 'ok' : 'bad'}">${icon(match ? 'check' : 'alert')}
              <div><b>${match ? `Nomor +${esc(u.wa_phone)} terverifikasi` : verified ? `Nomor terverifikasi +${esc(u.wa_phone)} berbeda dengan WhatsApp Web` : 'Nomor belum diverifikasi'}</b>
              <span>${match ? 'Dicek ulang otomatis setiap pesan: blast berhenti bila akun WhatsApp Web diganti.' : 'Wajib sebelum START. Nomor diambil dari akun WhatsApp Web yang sedang login.'}</span></div>
              ${!match && wa.loggedIn && wa.me ? `<button class="sm" data-act="savenum" ${st.running || busy ? 'disabled' : ''}>Verifikasi +${esc(wa.me)}</button>` : ''}</div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><div><h2>Kirim pesan</h2></div></div>
          ${false ? `
          <div class="panel-body batch-pick">
            <div class="wa-opt active static"><span class="radio"></span><div><b>Tanpa Gambar</b><span>${rp(me.settings.reward_per_message_text)}/pesan</span></div></div>
            <label>Jumlah per batch
              <select id="batchSel" ${st.running ? 'disabled' : ''}>${(me.settings.batch_sizes || [10, 20, 30, 40, 50]).map((n) =>
                `<option value="${n}" ${Number(u.batch_size || 10) === n ? 'selected' : ''}>${n} nomor</option>`).join('')}</select></label>
            <ol class="batch-steps">
              <li>Aplikasi membuat <b>draft</b> pesan untuk ${Number(u.batch_size || 10)} nomor (nomor tidak terdaftar langsung ketahuan).</li>
              <li>Semua draft <b>dikirim beruntun</b>, jeda 2–3 detik per pesan sambil membaca centang.</li>
              <li><b>Istirahat</b> 45–90 detik antar batch (sekalian cek ulang centang 2), lalu batch berikutnya.</li></ol>
            <p class="hint">Batch hanya untuk pesan teks (draft WhatsApp tidak bisa menyimpan gambar). Pengiriman beruntun lebih berisiko dibatasi WhatsApp.</p>
          </div>` : `
          <div class="panel-body wa-pick">
            ${(() => {
              // Hanya pilihan yang diaktifkan admin; satu pilihan = otomatis dipakai (tidak bisa diganti).
              const opts = [[true, 'Pakai Gambar', me.settings.reward_per_message, me.settings.reward_image_enabled !== false],
                [false, 'Tanpa Gambar', me.settings.reward_per_message_text, me.settings.reward_text_enabled !== false]].filter((o) => o[3]);
              if (opts.length === 1) return `<div class="wa-opt active static"><span class="radio"></span><div><b>${opts[0][1]}</b><span>${rp(opts[0][2])}/pesan</span></div></div>`;
              return opts.map(([v, label, r]) => `
              <button type="button" class="wa-opt ${(u.send_image !== false) === v ? 'active' : ''}" data-img="${v}" ${st.running ? 'disabled' : ''}>
                <span class="radio"></span><div><b>${label}</b><span>${rp(r)}/pesan</span></div></button>`).join('');
            })()}
          </div>
          <p class="hint" style="padding:0 16px 4px;margin:0">${u.send_image !== false ? 'Gambar kampanye ikut dikirim bersama pesan.' : 'Hanya teks yang dikirim, gambar kampanye dilewati.'}</p>
          <div class="panel-body speed-pick">
            <label>Kecepatan kirim
              <select id="speedSel" ${st.running ? 'disabled' : ''}>${Object.entries(me.settings.speeds || {}).map(([k, v]) =>
                `<option value="${k}" data-short="${esc(v.label)}" data-full="${esc(v.label)} (${v.min}–${v.max} detik)" ${(u.send_speed || 'aman') === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>
            <label>Maks pesan
              <input id="maxMsg" type="number" inputmode="numeric" min="0" max="100000" step="1" placeholder="0 = Unlimited"
                value="${Number(u.max_messages) > 0 ? Number(u.max_messages) : ''}" ${st.running ? 'disabled' : ''}></label>
          </div>
          ${me.settings.rest_available ? `<div class="panel-body typing-pick">
              <label class="switch-row"><div><b>Istirahat Acak</b><span>Jeda istirahat acak anti deteksi</span></div>
                <input type="checkbox" class="switch" data-act="rest" ${u.rest_enabled !== false ? 'checked' : ''} ${st.running ? 'disabled' : ''}></label>
            </div>` : ''}
          ${(() => {
            const ok = u.send_speed === 'aman_banget' && u.send_image === false;
            return `<div class="panel-body typing-pick ${ok ? '' : 'off'}">
              <label class="switch-row"><div><b>Efek Mengetik</b>
                <span>Khusus Aman Banget dan Tanpa Gambar</span></div>
                <input type="checkbox" class="switch" data-act="typing" ${ok && u.typing_effect ? 'checked' : ''} ${!ok || st.running ? 'disabled' : ''}></label>
            </div>`;
          })()}
`}
        </section>

        <section class="panel">
          <div class="panel-head"><div><h2 id="bStatus">-</h2><p id="bSession"></p></div></div>
          <div class="panel-body"><div class="log-box" id="bLog"></div></div>
        </section>
        <p class="hint">Selama blast: biarkan aplikasi terbuka dan komputer tidak tidur (sleep), jangan klik atau mengetik di panel WhatsApp Web. HP tidak perlu online terus, tapi WhatsApp di HP jangan logout. Hentikan kapan saja dengan tombol STOP.</p>`;
    }
    $('#bStatus').textContent = st.countdown > 0 ? `${st.status} · ${st.countdown} dtk` : (st.status || 'Siap');
    $('#bSession').textContent = `Sesi ini: ${num(st.sent)} centang · ${num(st.delivered)} centang 2 · ${num(st.failed)} gagal · ${rp(st.reward)}`;
    // Satu baris = satu elemen (jam terpisah) agar tiap baris bisa diterjemahkan.
    const raw = (st.log || []).join('\n');
    if (lastLog !== raw) {
      lastLog = raw;
      $('#bLog').innerHTML = (st.log || []).map((l) => {
        const m = /^(\d{1,2}[:.]\d{2}(?:[:.]\d{2})?)\s+(.*)$/.exec(l);
        return m ? `<div><span class="lt">${esc(m[1])}</span> <span>${esc(m[2])}</span></div>` : `<div>${esc(l)}</div>`;
      }).join('') || '<span class="muted">Log aktivitas blast muncul di sini.</span>';
    }
  }

  // Kecepatan: kotak hanya menampilkan nama (mis. "Aman Banget"); saat dibuka, pilihan lengkap dengan detiknya.
  const speedLabels = (full) => { const sel = $('#speedSel'); if (sel) [...sel.options].forEach((o) => { o.textContent = full ? o.dataset.full : o.dataset.short; }); };
  ['pointerdown', 'touchstart', 'focusin', 'keydown'].forEach((ev) => el.addEventListener(ev, (e) => { if (e.target.id === 'speedSel') speedLabels(true); }, { passive: true }));
  el.addEventListener('focusout', (e) => { if (e.target.id === 'speedSel') speedLabels(false); });
  el.addEventListener('change', (e) => {
    if (e.target.id === 'speedSel') speedLabels(false);
    if (e.target.id === 'maxMsg') {
      api('PUT', '/me/wa', { max_messages: e.target.value === '' ? 0 : Number(e.target.value) })
        .then((r) => { Object.assign(store.me.user, r); toast(r.max_messages ? `Blast berhenti otomatis setelah ${r.max_messages} pesan` : 'Maks pesan: Unlimited'); refreshMe().catch(() => {}); })
        .catch((ex) => toast(ex.message, 'bad'));
      return;
    }
    if (e.target.id === 'batchSel') {
      api('PUT', '/me/wa', { batch_size: Number(e.target.value) })
        .then((r) => { Object.assign(store.me.user, r); toast(`Batch ${r.batch_size} nomor`); lastSig = ''; render(); refreshMe().catch(() => {}); })
        .catch((ex) => toast(ex.message, 'bad'));
      return;
    }
    if (e.target.dataset?.act === 'rest') {
      api('PUT', '/me/wa', { rest_enabled: e.target.checked })
        .then((r) => { Object.assign(store.me.user, r); toast(r.rest_enabled ? 'Istirahat Acak aktif' : 'Istirahat Acak mati'); refreshMe().catch(() => {}); })
        .catch((ex) => toast(ex.message, 'bad'));
      return;
    }
    if (e.target.dataset?.act === 'typing') {
      api('PUT', '/me/wa', { typing_effect: e.target.checked })
        .then((r) => { Object.assign(store.me.user, r); toast(r.typing_effect ? 'Efek Mengetik aktif' : 'Efek Mengetik mati'); refreshMe().catch(() => {}); })
        .catch((ex) => toast(ex.message, 'bad'));
      return;
    }
    if (e.target.id === 'speedSel') {
      api('PUT', '/me/wa', { send_speed: e.target.value })
        .then((r) => { Object.assign(store.me.user, r); toast('Kecepatan kirim tersimpan'); lastSig = ''; render(); refreshMe().catch(() => {}); })
        .catch((ex) => toast(ex.message, 'bad'));
      return;
    }
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act],[data-pkg],[data-img],[data-mode]');
    if (b?.dataset.act === 'typing' || b?.dataset.act === 'rest') return;
    if (!b) return;
    e.preventDefault();
    if (b.dataset.mode) {
      api('PUT', '/me/wa', { send_mode: b.dataset.mode })
        .then((r) => { Object.assign(store.me.user, r); toast(r.send_mode === 'batch' ? 'Mode Batch aktif' : 'Mode Normal aktif'); lastSig = ''; render(); refreshMe().catch(() => {}); })
        .catch((ex) => toast(ex.message, 'bad'));
      return;
    }
    if (b.dataset.img) {
      api('PUT', '/me/wa', { send_image: b.dataset.img === 'true' })
        .then((r) => { Object.assign(store.me.user, r); lastSig = ''; render(); refreshMe().catch(() => {}); })
        .catch((ex) => toast(ex.message, 'bad'));
      return;
    }
    if (b.dataset.act === 'savenum') { verifyNumber(); return; }
    ({ toggle: toggleBlast, reloadwa: () => window.WSProNative?.reloadWhatsApp?.() })[b.dataset.act]?.();
    setTimeout(() => { lastSig = ''; render(); }, 300);
  });

  // Nomor = akun yang login di WhatsApp Web (dibaca aplikasi); disimpan lalu ditandai terverifikasi.
  async function verifyNumber() {
    const st = bridge.state() || {};
    const phone = st.wa?.me;
    if (!phone) { toast('WhatsApp Web belum login.', 'bad'); return; }
    try {
      if (!bridge.verifyNumber(phone)) { toast('Hentikan blast dulu.', 'bad'); return; }
      const t0 = Date.now();
      await new Promise((r) => setTimeout(r, 400));
      while (Date.now() - t0 < 15000) {
        const v = (bridge.state() || {}).verify || {};
        if (v.status === 'ok' && v.phone === phone) {
          Object.assign(store.me.user, await api('PUT', '/me/wa', { wa_phone: `+${phone}`, active: 'normal', verified: true }));
          bridge.setSenderPhone(store.me.user.wa_phone);
          toast('Nomor WhatsApp terverifikasi');
          break;
        }
        if (v.status === 'fail') { toast(v.message || 'Verifikasi gagal', 'bad'); break; }
        await new Promise((r) => setTimeout(r, 400));
      }
    } catch (ex) { toast(ex.message, 'bad'); }
    lastSig = ''; render();
  }

  render();
  const timer = setInterval(render, 1000);
  return () => clearInterval(timer);
}
