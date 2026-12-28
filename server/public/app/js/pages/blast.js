// Halaman WhatsApp (pengganti "Perangkat" WS Pro web): WhatsApp di HP ini, izin, START/STOP, status & log langsung.
import { $, api, esc, icon, num, rp, toast } from '/admin/js/lib.js';
import { bridge, inApp } from '../bridge.js';
import { countryPicker, isoFromPhone } from '/admin/js/country-picker.js';
import { countryByIso } from '/admin/js/countries.js';

/** Nomor tanpa kode negara (kode negara sudah tampil di pemilih), mis. 6285770... -> 85770... */
const localPart = (phone) => {
  const iso = isoFromPhone(phone);
  const dial = iso ? countryByIso(iso).dial : '';
  return phone && dial && phone.startsWith(dial) ? phone.slice(dial.length) : (phone || '');
};
import { refreshMe, store, toggleBlast } from '../app.js';

export default async function blast(el) {
  if (!inApp) {
    el.innerHTML = `<div class="page-title"><h1>WhatsApp</h1><p>Blast berjalan dari WhatsApp asli di HP kamu.</p></div>
      <section class="panel"><div class="panel-body center">
        <p>${icon('phone', 'big')}</p><b>Buka di aplikasi APRO BC</b>
        <p class="muted">Fitur blast hanya bisa dijalankan dari aplikasi Android karena perlu menekan tombol Kirim di WhatsApp.</p>
        <a class="btn" href="/apk">${icon('download')} Unduh aplikasi</a></div></section>`;
    return;
  }

  el.innerHTML = `<div class="page-title"><h1>WhatsApp</h1><p>Akun WhatsApp di HP ini dipakai untuk mengirim pesan kampanye.</p></div>
    <div id="bBody"></div>`;

  // Minta izin kontak (Simpan kontak). Ditolak permanen -> buka Info aplikasi agar izin dinyalakan manual.
  async function askContacts() {
    const ok = await bridge.requestContacts();
    if (ok === null) { toast('Update aplikasi APRO BC ke versi terbaru untuk memakai Simpan Kontak', 'bad'); return false; }
    if (ok) { toast('Izin kontak aktif'); return true; }
    toast('Izin kontak ditolak. Nyalakan izin Kontak di Info aplikasi → Izin.', 'bad');
    setTimeout(() => bridge.openAppInfo(), 1200);
    return false;
  }

  let lastSig = '';
  let lastLog = null;
  let waCountry = null;
  let detecting = false;
  let forcedContactsAsked = false;
  function render() {
    const st = bridge.state() || {};
    const me = store.me;
    const u = me.user;
    const sig = JSON.stringify([st.running, st.a11y, st.waPackage, st.waInstalled, st.autoA11yOff, u.wa_phone, u.wa_business_phone, u.send_image,
      u.wa_phone_verified_at, u.wa_business_phone_verified_at, u.wa_phone_taken, u.wa_business_phone_taken, st.verify?.status, st.otherProfile, u.send_speed, u.typing_effect, u.rest_enabled, u.save_contact, st.contacts, u.send_mode, u.batch_size, u.max_messages]);
    const structural = sig !== lastSig;
    lastSig = sig;
    if (structural) {
      lastLog = null;
      const wa = st.waInstalled || {};
      $('#bBody').innerHTML = `
        <section class="panel">
          <div class="panel-head"><div><h2>Aplikasi WhatsApp yang dipakai</h2><p>Pastikan sudah login di HP ini.</p></div></div>
          <div class="panel-body wa-pick">
            ${[['com.whatsapp', 'WhatsApp', wa.normal], ['com.whatsapp.w4b', 'WA Business', wa.business]].map(([pkg, label, ok]) => `
              <button type="button" class="wa-opt ${st.waPackage === pkg ? 'active' : ''}" data-pkg="${pkg}" ${st.running ? 'disabled' : ''}>
                <span class="radio"></span><div><b>${label}</b><span>${ok ? 'Terpasang' : 'Belum terpasang'}</span></div></button>`).join('')}
          </div>
          ${(() => {
            const biz = st.waPackage === 'com.whatsapp.w4b';
            const cur = biz ? u.wa_business_phone : u.wa_phone;
            const ok = cur && (biz ? u.wa_business_phone_verified_at : u.wa_phone_verified_at);
            const busy = st.verify?.status === 'running';
            const taken = cur && (biz ? u.wa_business_phone_taken : u.wa_phone_taken);
            const auto = bridge.canDetect();
            const dis = st.running || busy ? 'disabled' : '';
            const msg = taken ? '<span class="warn">Nomor WA ini sudah dipakai akun APRO BC lain.</span> Satu nomor WA hanya untuk satu akun. Silakan ganti dengan nomor WA yang lain.'
              : busy ? `<span class="muted">${auto && detecting ? 'Mendeteksi nomor' : 'Memverifikasi'}... WhatsApp akan terbuka sebentar, jangan sentuh layar.</span>`
              : ok ? `<span class="ok">${icon('check')} Terverifikasi.</span> Dicek ulang otomatis setiap START.`
                : auto ? '<span class="warn">Wajib diverifikasi sebelum START.</span> Tekan Deteksi otomatis: aplikasi membuka WhatsApp yang dipilih, membaca nomor di Setelan › Profil, lalu memastikan itu akun kamu. Tidak ada pesan yang dikirim.'
                  : '<span class="warn">Wajib diverifikasi sebelum START.</span> Pilih kode negara, isi nomor WhatsApp kamu sendiri, lalu tekan Verifikasi. Aplikasi membuka chat ke nomor itu dan memastikan itu akun kamu (chat "Anda"). Tidak ada pesan yang dikirim.';
            const manual = `<div class="wa-num-row"><div id="waCountry"></div><input id="waNum" inputmode="tel" autocomplete="tel" placeholder="Nomor WhatsApp" value="${esc(localPart(cur))}" ${dis}>
                <button type="button" class="sm${auto ? ' ghost' : ''}" data-act="savenum" ${dis}>Verifikasi</button></div>`;
            if (!auto) {
              return `<div class="panel-body wa-num">
              <label>Nomor ${biz ? 'WA Business' : 'WhatsApp'} di HP ini${manual}</label>
              <p class="hint">${msg}</p></div>`;
            }
            // Ringkas: nomor + status di kiri, tombol Deteksi di kanan; keterangan hanya bila perlu.
            const [tone, label] = taken ? ['bad', 'Dipakai akun lain'] : busy ? ['muted', detecting ? 'Mendeteksi...' : 'Memverifikasi...']
              : ok ? ['ok', 'Terverifikasi'] : ['warn', 'Belum diverifikasi'];
            const note = taken ? 'Satu nomor WA hanya untuk satu akun.' : busy ? 'Jangan sentuh layar.' : '';
            return `<div class="panel-body wa-num">
              <div class="wa-auto">
                <div class="wa-id"><b class="${cur ? '' : 'muted'}">${cur ? `+${esc(cur)}` : 'Belum ada nomor'}</b>
                  <span class="wa-st ${tone}">${tone === 'ok' ? icon('check') : ''}${label}</span></div>
                <button type="button" class="sm${ok && !taken ? ' ghost' : ''}" data-act="autonum" ${dis}>${icon('refresh')} Deteksi</button></div>
              ${note ? `<p class="hint">${note}</p>` : ''}
              <details class="wa-manual"><summary>Isi manual</summary>${manual}</details></div>`;
          })()}
        </section>

        <section class="panel">
          <div class="panel-head"><div><h2>Kirim pesan</h2></div>
            ${me.settings.reward_text_enabled !== false ? `<div class="tabs send-tabs">${[['normal', 'Normal'], ['batch', 'Batch']].map(([k, l]) =>
              `<button type="button" data-mode="${k}" class="${(u.send_mode || 'normal') === k ? 'active' : ''}" ${st.running ? 'disabled' : ''}>${l}</button>`).join('')}</div>` : ''}</div>
          ${me.settings.profile ? '<p class="hint" style="padding:0 16px;margin:0 0 8px">Saat START, nama & foto profil WhatsApp kamu diganti otomatis sesuai ketentuan admin.</p>' : ''}
          ${(u.send_mode || 'normal') === 'batch' ? `
          <div class="panel-body batch-pick">
            ${me.settings.reward_image_enabled !== false ? `<div class="wa-opt active static"><span class="radio"></span><div><b>Tanpa Gambar</b><span>${rp(me.settings.reward_per_message_text)}/pesan</span></div></div>` : ''}
            <label>Jumlah per batch
              <select id="batchSel" ${st.running ? 'disabled' : ''}>${(me.settings.batch_sizes || [10, 20, 30, 40, 50]).map((n) =>
                `<option value="${n}" ${Number(u.batch_size || 10) === n ? 'selected' : ''}>${n} nomor</option>`).join('')}</select></label>
            <ol class="batch-steps">
              <li>Aplikasi membuat <b>draft</b> pesan untuk ${Number(u.batch_size || 10)} nomor (nomor tidak terdaftar langsung ketahuan).</li>
              <li>Semua draft <b>dikirim beruntun</b>, jeda 2–3 detik per pesan sambil membaca centang.</li>
              <li><b>Istirahat</b> 45–90 detik antar batch (sekalian cek ulang centang 2), lalu batch berikutnya.</li></ol>
            <p class="hint">${me.settings.reward_image_enabled === false ? 'Pengiriman beruntun lebih berisiko dibatasi WhatsApp.' : 'Batch hanya untuk pesan teks (draft WhatsApp tidak bisa menyimpan gambar). Pengiriman beruntun lebih berisiko dibatasi WhatsApp.'}</p>
          </div>` : `
          ${me.settings.reward_image_enabled !== false && me.settings.reward_text_enabled !== false ? `
          <div class="panel-body wa-pick">
            ${[[true, 'Pakai Gambar', me.settings.reward_per_message], [false, 'Tanpa Gambar', me.settings.reward_per_message_text]].map(([v, label, r]) => `
              <button type="button" class="wa-opt ${(u.send_image !== false) === v ? 'active' : ''}" data-img="${v}" ${st.running ? 'disabled' : ''}>
                <span class="radio"></span><div><b>${label}</b><span>${rp(r)}/pesan</span></div></button>`).join('')}
          </div>
          <p class="hint" style="padding:0 16px 4px;margin:0">${u.send_image !== false ? 'Gambar kampanye ikut dikirim bersama pesan.' : 'Hanya teks yang dikirim, gambar kampanye dilewati.'}</p>` : ''}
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
          ${me.settings.save_contact_available ? `<div class="panel-body typing-pick">
              <label class="switch-row"><div><b>Simpan Kontak</b><span>${me.settings.save_contact_force ? 'Diwajibkan admin (kampanye bergambar)' : 'Simpan kontak sebelum blast'}</span></div>
                <input type="checkbox" class="switch" data-act="savecontact" ${u.save_contact ? 'checked' : ''} ${st.running || me.settings.save_contact_force ? 'disabled' : ''}></label>
              ${!u.save_contact ? '' : st.contacts === undefined
                ? '<p class="hint contact-warn">Perlu aplikasi APRO BC versi 1.11.0 atau lebih baru. Update aplikasi dulu agar kontak bisa disimpan.</p>'
                : st.contacts === false
                  ? '<div class="contact-warn"><span>Izin kontak belum diberikan, kontak belum bisa disimpan.</span><button type="button" class="btn-sm" data-act="contactperm">Beri izin</button></div>'
                  : '<p class="hint contact-ok">✓ Izin kontak aktif</p>'}
            </div>` : ''}
          ${(() => {
            const ok = u.send_speed === 'aman_banget';
            return `<div class="panel-body typing-pick ${ok ? '' : 'off'}">
              <label class="switch-row"><div><b>Efek Mengetik</b>
                <span>Khusus Aman Banget</span></div>
                <input type="checkbox" class="switch" data-act="typing" ${ok && u.typing_effect ? 'checked' : ''} ${!ok || st.running ? 'disabled' : ''}></label>
            </div>`;
          })()}
`}
        </section>

        <section class="panel">
          <div class="panel-head"><div><h2>Izin HP</h2><p>Wajib aktif agar aplikasi bisa menekan tombol Kirim.</p></div></div>
          <div class="panel-body">
            ${st.otherProfile && !st.a11y ? `<div class="profile-warn">${icon('alert')}<div><b>APRO BC sedang berjalan di Island / profil kerja / aplikasi kloning</b>
              <span>Android tidak mengizinkan Aksesibilitas untuk aplikasi di profil seperti ini, jadi blast tidak bisa berjalan di sini walaupun di Pengaturan terlihat ON (itu milik APRO BC di profil utama). Pakai APRO BC di profil utama. Butuh akun WhatsApp kedua? Pakai WhatsApp Business di profil utama.</span></div></div>` : ''}
            <div class="perm ${st.a11y ? 'ok' : 'bad'}">${icon(st.a11y ? 'check' : 'alert')}
              <div><b>Aksesibilitas ${st.a11y ? 'aktif' : 'belum aktif'}</b><span>${st.a11y ? 'Siap blast.' : 'Ketuk Aktifkan, pilih APRO BC, lalu nyalakan.'}</span></div>
              ${st.a11y ? '' : '<button class="sm" data-act="a11y">Aktifkan</button>'}</div>
            ${st.a11y ? '' : `<p class="hint">Tombol abu-abu / "restricted setting"? Buka <a href="#" data-act="appinfo">Info aplikasi</a> → titik tiga / "Remove restriction" → izinkan, lalu nyalakan lagi.</p>`}
            ${bridge.canDisableA11y() ? `<div class="perm muted">${icon('lock')}<div><b>Mau buka aplikasi bank?</b><span>Livin, BCA mobile, dll. menolak dibuka selama Aksesibilitas aplikasi lain aktif. Matikan dulu, nyalakan lagi sebelum START.</span></div>
              ${st.a11y && !st.running ? '<button class="sm ghost" data-act="a11yoff">Matikan</button>' : ''}</div>
            <label class="perm-check"><input type="checkbox" data-act="autooff" ${st.autoA11yOff ? 'checked' : ''}> Matikan Aksesibilitas otomatis saat blast berhenti</label>` : ''}
            <div class="perm muted">${icon('battery')}<div><b>Penghemat baterai</b><span>Pilih "Tanpa batasan" agar blast tidak dihentikan HP.</span></div><button class="sm ghost" data-act="battery">Atur</button></div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><div><h2 id="bStatus">-</h2><p id="bSession"></p></div></div>
          <div class="panel-body"><div class="log-box" id="bLog"></div></div>
        </section>
        <p class="hint">Selama blast: biarkan layar menyala dan HP tidak terkunci, jangan sentuh layar saat WhatsApp terbuka otomatis. Hentikan kapan saja dengan tombol STOP di bawah atau di notifikasi.</p>`;
    }
    if (structural) {
      // Pemilih kode negara nomor WhatsApp worker (mis. Laos +856): dipasang ulang tiap render struktur.
      const biz = st.waPackage === 'com.whatsapp.w4b';
      const cur = biz ? u.wa_business_phone : u.wa_phone;
      waCountry = countryPicker($('#waCountry'), null, { key: 'mnw_own_country', initialIso: isoFromPhone(cur) });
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
    // Simpan Kontak diwajibkan admin tapi izin kontak belum ada: minta izin otomatis sekali.
    if (me.settings.save_contact_force && u.save_contact && st.contacts === false && !forcedContactsAsked && !st.running) {
      forcedContactsAsked = true;
      askContacts().then(() => { lastSig = ''; render(); });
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
    if (e.target.dataset?.act === 'savecontact') {
      const box = e.target;
      const on = box.checked;
      api('PUT', '/me/wa', { save_contact: on })
        .then(async (r) => {
          Object.assign(store.me.user, r);
          toast(r.save_contact ? 'Simpan Kontak aktif' : 'Simpan Kontak mati');
          if (r.save_contact && bridge.contactsGranted() === false) await askContacts();
          lastSig = ''; render(); refreshMe().catch(() => {});
        })
        .catch((ex) => { box.checked = !on; toast(ex.message, 'bad'); });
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
    if (e.target.dataset?.act === 'autooff') { bridge.setAutoA11yOff(e.target.checked); lastSig = ''; render(); }
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act],[data-pkg],[data-img],[data-mode]');
    if (['autooff', 'typing', 'rest', 'savecontact'].includes(b?.dataset.act)) return;
    if (!b) return;
    e.preventDefault();
    if (b.dataset.act === 'contactperm') { askContacts().then(() => { lastSig = ''; render(); }); return; }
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
    if (b.dataset.pkg) {
      bridge.setWaPackage(b.dataset.pkg);
      api('PUT', '/me/wa', { active: b.dataset.pkg === 'com.whatsapp.w4b' ? 'business' : 'normal' }).then((r) => Object.assign(store.me.user, r)).catch(() => {});
      lastSig = ''; render(); return;
    }
    if (b.dataset.act === 'savenum') { verifyNumber(); return; }
    if (b.dataset.act === 'autonum') { detectNumber(); return; }
    ({ a11y: bridge.openAccessibility, appinfo: bridge.openAppInfo, battery: bridge.openBattery, toggle: toggleBlast,
      a11yoff: () => { bridge.disableAccessibility(); toast('Aksesibilitas dimatikan. Aplikasi bank sudah bisa dibuka.'); } })[b.dataset.act]?.();
    setTimeout(() => { lastSig = ''; render(); }, 300);
  });

  // Simpan nomor (belum terverifikasi), minta aplikasi membuka chat "(Anda)", lalu tandai terverifikasi.
  async function verifyNumber() {
    if (!bridge.canVerify()) { toast('Update aplikasi APRO BC ke versi terbaru untuk verifikasi nomor.', 'bad'); location.hash = '#/settings'; return; }
    const biz = (bridge.state() || {}).waPackage === 'com.whatsapp.w4b';
    const key = biz ? 'wa_business_phone' : 'wa_phone';
    try {
      const saved = await api('PUT', '/me/wa', { [key]: $('#waNum').value, country: waCountry?.dial || '62', active: biz ? 'business' : 'normal' });
      Object.assign(store.me.user, saved);
      const phone = saved[key];
      if (!phone) { toast('Isi nomor WhatsApp dulu', 'bad'); lastSig = ''; render(); return; }
      if (!bridge.verifyNumber(phone)) { toast('Aktifkan Aksesibilitas dulu agar nomor bisa diverifikasi.', 'bad'); return; }
      lastSig = ''; render();
      const t0 = Date.now();
      await new Promise((r) => setTimeout(r, 800));
      while (Date.now() - t0 < 40000) {
        const v = (bridge.state() || {}).verify || {};
        if (v.status === 'ok' && v.phone === phone) {
          Object.assign(store.me.user, await api('PUT', '/me/wa', { [key]: phone, verified: true }));
          toast('Nomor WhatsApp terverifikasi');
          break;
        }
        if (v.status === 'fail') { toast(v.message || 'Verifikasi gagal', 'bad'); break; }
        await new Promise((r) => setTimeout(r, 700));
      }
    } catch (ex) { toast(ex.message, 'bad'); }
    lastSig = ''; render();
  }

  // Deteksi otomatis: aplikasi membaca nomor di Setelan › Profil WhatsApp lalu memverifikasi "(Anda)".
  async function detectNumber() {
    const biz = (bridge.state() || {}).waPackage === 'com.whatsapp.w4b';
    const key = biz ? 'wa_business_phone' : 'wa_phone';
    if (!bridge.detectNumber()) { toast('Aktifkan Aksesibilitas dulu agar nomor bisa dideteksi.', 'bad'); return; }
    detecting = true; lastSig = ''; render();
    const t0 = Date.now();
    await new Promise((r) => setTimeout(r, 800));
    try {
      while (Date.now() - t0 < 80000) {
        const v = (bridge.state() || {}).verify || {};
        if (v.status === 'ok' && v.phone) {
          Object.assign(store.me.user, await api('PUT', '/me/wa', { [key]: `+${v.phone}`, country: '62', active: biz ? 'business' : 'normal', verified: true }));
          toast(`Nomor +${v.phone} terdeteksi & terverifikasi`);
          break;
        }
        if (v.status === 'fail') { toast(v.message || 'Deteksi gagal', 'bad'); break; }
        await new Promise((r) => setTimeout(r, 700));
      }
    } catch (ex) { toast(ex.message, 'bad'); }
    detecting = false; lastSig = ''; render();
  }

  render();
  const timer = setInterval(render, 1000);
  return () => clearInterval(timer);
}
