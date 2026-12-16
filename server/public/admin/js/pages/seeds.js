// Nomor pantau (super admin): nomor WhatsApp milik admin yang ditautkan langsung ke server (QR / kode pairing).
// Sesekali blaster mendapat tugas ke nomor ini; server mencocokkan laporan blaster dengan pesan yang benar-benar masuk.
import { openUser } from './users.js';
import { $, $$, ago, api, can, badge, confirmBox, esc, icon, modal, modalHead, num, pageHead, pager, panel, table, time, toast } from '../lib.js';

const KIND = {
  missing: 'Pesan tidak masuk',
  fake_read: 'Centang biru palsu',
  fake_invalid: '"Tidak terdaftar" palsu',
  fake_sent: 'Terkirim ke nomor jebakan',
  pattern_read: 'Pola centang biru tidak wajar', missing_intl: 'Centang 2 dari nomor luar negeri (dugaan)',
  read_all: 'Semua pesan dibaca (100%)',
  seed_skip: 'Menghindari nomor pantau',
  revoked: 'Pesan ditarik / diedit',
};
const ACTIONS = {
  flag: 'Tandai saja (tanpa tindakan)',
  hold: 'Tahan penarikan (disarankan)',
  block: 'Nonaktifkan akun + tahan penarikan',
};
const STATUS = {
  connected: ['running', 'Tersambung'],
  pairing: ['draft', 'Menunggu ditautkan'],
  disconnected: ['paused', 'Terputus'],
  logged_out: ['failed', 'Dikeluarkan'],
  banned: ['failed', 'Diblokir WA'],
};

function seedState(x) {
  if (!x.active) return badge('paused', 'Nonaktif');
  if (x.live) return badge('running', 'Aktif dipakai');
  const [tone, label] = STATUS[x.status] || ['draft', x.status];
  return badge(tone, label);
}

/** Dialog penautan: QR (scan dari WhatsApp > Perangkat tertaut) atau kode pairing; diperbarui tiap 2 detik. */
function pairDialog(id, onDone) {
  let timer = null;
  let stopped = false;
  const d = modal(`${modalHead(`${icon('phone')} Tautkan nomor pantau`, 'Di HP nomor pantau: WhatsApp → Perangkat tertaut → Tautkan perangkat')}
    <div class="modal-body">
      <div id="pairBox" class="pair-box"><div class="loading">Menyiapkan…</div></div>
      <p class="hint" id="pairMsg"></p>
    </div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Tutup</button></div>`,
  { onClose: () => { stopped = true; clearTimeout(timer); onDone?.(); } });
  const box = $('#pairBox', d);
  const msg = $('#pairMsg', d);
  let tries = 0;
  async function poll() {
    if (stopped) return;
    try {
      const r = await api('GET', `/admin/seeds/${id}/pair`);
      if (r.status === 'connected') {
        box.innerHTML = `<div class="pair-ok">${icon('check')}<b>Tersambung</b><span class="mono">+${esc(r.phone || '')}</span></div>`;
        msg.textContent = 'Nomor siap dipakai. Jangan membuka chat di nomor ini dan jangan simpan nomor blaster sebagai kontak.';
        toast('Nomor pantau tersambung');
        return;
      }
      if (r.pair_code) {
        box.innerHTML = `<div class="pair-code mono">${esc(r.pair_code)}</div>
          <ol class="steps"><li>Ketuk <b>Tautkan dengan nomor telepon saja</b>.</li><li>Masukkan kode di atas.</li></ol>`;
      } else if (r.qr_svg) {
        box.innerHTML = `<div class="qr">${r.qr_svg}</div>`;
      } else if (!r.session && tries > 3) {
        box.innerHTML = `<div class="empty"><p>${esc(r.status_detail || 'QR / kode kedaluwarsa')}</p></div>`;
        msg.textContent = 'Tutup lalu klik Tautkan untuk mencoba lagi.';
        return;
      }
      msg.textContent = r.status_detail || 'QR / kode diperbarui otomatis. Biarkan jendela ini terbuka.';
    } catch (ex) { msg.textContent = ex.message; }
    tries++;
    timer = setTimeout(poll, 2000);
  }
  poll();
}

function addDialog(onAdded) {
  const d = modal(`${modalHead('Tambah nomor pantau', 'Pakai nomor WhatsApp khusus milik admin (bukan nomor pribadi / blaster).')}
    <form class="modal-body" id="addForm">
      <label>Label (opsional)<input name="label" maxlength="60" placeholder="Contoh: Pantau 1"></label>
      <label>Cara menautkan<select name="mode"><option value="qr">Scan QR (HP lain / layar ini)</option><option value="code">Kode pairing (8 karakter)</option></select></label>
      <label data-phone class="hidden">Nomor WhatsApp yang akan ditautkan<input name="phone" placeholder="0812… atau +62812…" inputmode="tel"></label>
      <p class="error" data-err></p>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Lanjut</button></div>
    </form>`);
  const f = $('#addForm', d);
  f.mode.addEventListener('change', () => $('[data-phone]', d).classList.toggle('hidden', f.mode.value !== 'code'));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const body = { label: f.label.value };
      if (f.mode.value === 'code') body.phone = f.phone.value;
      const r = await api('POST', '/admin/seeds', body);
      d.close();
      pairDialog(r.id, onAdded);
    } catch (ex) { $('[data-err]', d).textContent = ex.message; }
  });
}

function relinkDialog(x, onDone) {
  const d = modal(`${modalHead('Tautkan ulang', x.phone ? `+${esc(x.phone)}` : '')}
    <div class="modal-body list">
      <button class="row-item" data-m="qr">${icon('phone')}<div><b>Scan QR</b></div></button>
      <button class="row-item" data-m="code">${icon('key')}<div><b>Kode pairing</b></div></button>
    </div>`);
  $$('[data-m]', d).forEach((b) => b.addEventListener('click', async () => {
    let phone = null;
    if (b.dataset.m === 'code') {
      phone = x.phone ? `+${x.phone}` : prompt('Nomor WhatsApp yang akan ditautkan');
      if (!phone) return;
    }
    try {
      await api('POST', `/admin/seeds/${x.id}/pair`, phone ? { phone } : {});
      d.close();
      pairDialog(x.id, onDone);
    } catch (ex) { toast(ex.message, 'bad'); }
  }));
}

async function receiptsDialog(x) {
  const { items } = await api('GET', `/admin/seeds/${x.id}/receipts`);
  const rows = items.map((r) => `<tr><td>${time(r.received_at)}</td>
    <td class="mono">${r.sender_phone ? `+${esc(r.sender_phone)}` : `<span class="muted">tersembunyi</span>`}</td>
    <td><small>${esc((r.body || '').slice(0, 140))}</small></td>
    <td>${r.target_id ? badge('running', 'Cocok') : ''}</td></tr>`);
  modal(`${modalHead(`Pesan masuk: +${esc(x.phone || '')}`, '30 pesan terakhir')}
    <div class="modal-body">${table(['Waktu', 'Dari', 'Isi', ''], rows, 'Belum ada pesan masuk')}</div>`, { wide: true });
}

export default async function seeds(el, { embedded = false } = {}) {
  const intro = 'Nomor WhatsApp milik admin yang ditautkan langsung ke server. Sesekali blaster mendapat tugas ke nomor ini; server memeriksa otomatis apakah pesannya benar-benar masuk.';
  // Menu "Nomor Pantau" (admin & super admin): daftar nomor. Tab Pengaturan > Nomor pantau (super admin): pengaturan,
  // cara kerja, kecurangan, perangkat.
  el.innerHTML = embedded
    ? `<p class="hint" style="margin:0 0 14px">${intro} Daftar & penautan nomor ada di menu <a href="#/seeds">Nomor Pantau</a>.</p>`
      + '<div class="grid-2"><div id="sSet"></div><div id="sHow"></div></div><div id="sAtt"></div><div id="sDev"></div>'
    : pageHead('Nomor Pantau', intro) + '<div id="sWarn"></div><div id="sDummy"></div><div id="sSeeds"></div><div id="sFraud"></div>';

  if (embedded) $('#sHow').innerHTML = panel({
    title: 'Cara kerja',
    body: `<ul class="steps">
      <li><b>Nomor jebakan (diutamakan)</b>: nomor HP acak yang sudah dicek <b>tidak terdaftar di WhatsApp</b>. Blaster jujur pasti melapor "tidak terdaftar"; lapor terkirim / centang 2 / dibaca = <b>${KIND.fake_sent}</b>. Berdiri sendiri, tidak butuh syarat 20 pesan terakhir dibaca. Sebelum dicatat curang, nomornya dicek ulang saat itu juga; bila ternyata kini terdaftar, tidak dihitung curang dan nomor itu tidak dipakai lagi. Pengecekan lewat nomor pantau yang tersambung (minimal 1).</li>
      <li>Rata-rata 1 dari setiap <b>N</b> tugas diganti ke salah satu nomor pantau yang sedang tersambung (dipilih acak). Nama kampanye, teks &amp; gambar sama dengan kampanye yang berjalan, jadi blaster tidak bisa membedakan.</li>
      <li>Server menerima pesan yang masuk ke nomor pantau <b>tanpa pernah menandai dibaca</b>, jadi pesan ke nomor pantau tidak mungkin centang biru.</li>
      <li>Setelah batas waktu: lapor centang 2 tapi pesan tidak masuk = <b>${KIND.missing}</b>; lapor dibaca = <b>${KIND.fake_read}</b>; lapor tidak terdaftar = <b>${KIND.fake_invalid}</b>. Lapor centang 1 yang tidak masuk <b>tidak dihitung curang</b> (nomor baru / dibatasi WhatsApp memang tertahan di centang 1).</li>
      <li>Nomor terputus / diblokir otomatis tidak dipakai; tugas yang sudah terkirim ke nomor itu menunggu sampai tersambung lagi (maks. 24 jam), bukan dianggap curang.</li>
      <li><b>Deteksi pola</b> (tanpa nomor pantau): ≥ 50 pesan centang 2 dalam 3 hari, ≥ 90% dibaca dan median dibaca ≤ 5 detik. Hanya menahan penarikan, tidak menonaktifkan akun.</li>
      <li>Makin banyak nomor pantau, makin sulit ditebak. Satu akun / nomor WA blaster tidak dikirimi nomor pantau yang sama lebih dari sekali dalam 24 jam.</li>
    </ul>` });

  async function load() {
    const r = await api('GET', '/admin/seeds');
    if (!embedded) {
      renderWarn(r.items, r.settings);
      renderDummies(r.dummy_summary || {}, r.settings);
      renderSeeds(r.items);
      loadFraud();
      return;
    }
    if (!$('#seedForm')) renderSettings(r.settings);
    loadAttest();
    loadDevices();
  }

  // APK APRO asli (Key Attestation): hanya APK resmi di HP asli yang boleh mengambil & melapor tugas.
  async function loadAttest() {
    const a = await api('GET', '/admin/attest');
    const c = a.counts;
    const short = (d) => `<span class="mono">${esc(d.slice(0, 16))}…</span>`;
    $('#sAtt').innerHTML = panel({
      title: 'APK asli (anti bot)',
      desc: 'Chip keamanan HP membuktikan permintaan datang dari APK APRO resmi. Bot, APK modifikasi, emulator & HP root ditolak.',
      body: `<div class="att-stats">
          <div class="att-stat ok"><b>${num(c.ok)}</b><span>Lolos</span></div>
          <div class="att-stat old"><b>${num(c.old)}</b><span>Belum update</span></div>
          <div class="att-stat bad"><b>${num(c.fail)}</b><span>Gagal</span></div>
        </div>
        <small class="hint">Blaster aktif 7 hari terakhir. Rincian per blaster (versi APK &amp; status) ada di info blaster.</small>
        <label class="check"><input type="checkbox" id="attReq" ${a.required ? 'checked' : ''} ${a.digests.length ? '' : 'disabled'}> <b>Wajib APK asli &amp; versi terbaru untuk blast</b></label>
        <small class="hint" style="margin-top:-6px">Nyalakan setelah hampir semua blaster "Lolos". Blast hanya jalan dari APK resmi versi terbaru yang diunggah admin; selain itu ditolak.</small>
        <label class="check"><input type="checkbox" id="attPc" ${a.allow_pc ? 'checked' : ''}> Izinkan aplikasi PC</label>
        <small class="hint" style="margin-top:-6px">PC tidak punya chip keamanan, jadi tidak bisa dibuktikan asli. Matikan bila tidak dipakai.</small>
        <p class="hint">Tanda tangan APK resmi: ${a.digests.length ? a.digests.map(short).join(', ') : '<b class="warn">belum ada, unggah APK terbaru di Pengaturan › Aplikasi HP &amp; PC</b>'}</p>`,
    });
    $('#attReq').addEventListener('change', async (e) => {
      if (e.target.checked && (c.old || c.fail) && !await confirmBox('Wajibkan APK asli?', `${num(c.old + c.fail)} blaster aktif belum lolos dan tidak akan bisa blast sampai memperbarui APK (atau HP-nya memenuhi syarat).`, 'Wajibkan')) { e.target.checked = false; return; }
      try { await api('PUT', '/admin/settings', { attest_required: e.target.checked }); toast(e.target.checked ? 'APK asli diwajibkan' : 'Tidak diwajibkan'); } catch (ex) { toast(ex.message, 'bad'); e.target.checked = !e.target.checked; }
    });
    $('#attPc').addEventListener('change', async (e) => {
      try { await api('PUT', '/admin/settings', { attest_allow_pc: e.target.checked }); toast('Disimpan'); } catch (ex) { toast(ex.message, 'bad'); e.target.checked = !e.target.checked; }
    });
  }

  async function loadDevices() {
    const r = await api('GET', '/admin/devices');
    const short = (k) => (k === '-' ? '<span class="muted">tidak terbaca</span>' : `<span class="mono">${esc(k.slice(0, 12))}…</span>`);
    const users = (g) => `<small>${g.users.map(esc).join(', ')}${g.count > g.users.length ? ` +${num(g.count - g.users.length)}` : ''}</small>`;
    const waRows = r.wa.map((g) => `<tr><td>${short(g.key)}</td>
      <td>${g.official === true ? badge('delivered', 'Resmi') : g.official === false ? badge('failed', 'Modifikasi') : badge('unconfirmed', '-')}</td>
      <td>${num(g.count)}</td><td>${users(g)}</td>
      <td>${g.official === false ? `<button class="ghost sm" data-wa-ok="${esc(g.key)}">Tandai resmi</button>` : ''}</td></tr>`);
    const appRows = r.app.map((g, i) => `<tr><td>${short(g.key)}</td>
      <td>${i === 0 ? badge('delivered', 'Asli (terbanyak)') : badge('failed', 'Beda tanda tangan')}</td><td>${num(g.count)}</td><td>${users(g)}</td></tr>`);
    const accRows = r.acc.map((x) => `<tr><td><b>${esc(x.username)}</b></td><td><small class="mono">${esc(x.acc.join(', '))}</small></td></tr>`);
    $('#sDev').innerHTML = panel({
      title: 'Perangkat blaster', desc: `Dari APK 1.10.5 ke atas, ${num(r.total)} blaster aktif 7 hari terakhir. WhatsApp modifikasi (GB / FM / YO) dan APK APRO yang diubah punya tanda tangan berbeda.`,
      actions: `<label class="check"><input type="checkbox" id="blockWa" ${r.block_unofficial_wa ? 'checked' : ''}> Tolak WhatsApp modifikasi</label>`,
      body: `<h4>WhatsApp</h4>${table(['Tanda tangan', 'Status', 'Blaster', 'Contoh', ''], waRows, 'Belum ada data')}
        <h4>APK APRO</h4>${table(['Tanda tangan', 'Status', 'Blaster', 'Contoh'], appRows, 'Belum ada data')}
        <h4>Layanan aksesibilitas lain yang aktif (auto-klik / makro)</h4>${table(['Blaster', 'Aplikasi'], accRows, 'Tidak ada')}`,
    });
    $('#blockWa').addEventListener('change', async (e) => {
      if (e.target.checked && !await confirmBox('Tolak WhatsApp modifikasi?', 'Blaster yang memakai WhatsApp modifikasi tidak bisa mengambil tugas sampai memasang WhatsApp resmi dari Play Store. Pastikan dulu kelompok terbanyak di tabel WhatsApp berstatus Resmi.', 'Aktifkan')) { e.target.checked = false; return; }
      try { await api('PUT', '/admin/settings', { block_unofficial_wa: e.target.checked }); toast('Disimpan'); } catch (ex) { toast(ex.message, 'bad'); e.target.checked = !e.target.checked; }
    });
    $$('[data-wa-ok]').forEach((b) => b.addEventListener('click', async () => {
      if (!await confirmBox('Tandai tanda tangan ini resmi?', 'Gunakan hanya bila Anda yakin ini WhatsApp asli (mis. versi beta resmi).', 'Tandai')) return;
      try { await api('PUT', '/admin/settings', { wa_extra_certs: [...(r.wa_extra_certs || []), b.dataset.waOk] }); loadDevices(); } catch (ex) { toast(ex.message, 'bad'); }
    }));
  }

  function renderWarn(items, s) {
    const live = items.filter((x) => x.live).length;
    const msgs = [];
    if (!items.length) msgs.push('Belum ada nomor pantau. Tambahkan minimal 2-3 nomor.');
    else if (!live) msgs.push('Tidak ada nomor pantau yang tersambung: pemeriksaan otomatis sedang tidak berjalan.');
    else if (live < 2) msgs.push('Hanya 1 nomor pantau tersambung. Tambah nomor agar tetap berjalan bila satu nomor terputus / dibatasi.');
    if (s.seed_dummy && !live) msgs.push('Nomor jebakan butuh minimal 1 nomor pantau tersambung untuk mengecek nomor tidak terdaftar di WhatsApp.');
    if (!s.seed_enabled) msgs.push('Nomor pantau dinonaktifkan: blaster tidak dikirimi tugas pantau.');
    else if (!s.seed_rate) msgs.push('Frekuensi pancingan = 0 (mati).');
    $('#sWarn').innerHTML = msgs.map((m) => `<div class="alert warn">${icon('alert')}<span>${esc(m)}</span></div>`).join('');
  }

  function renderSettings(s) {
    $('#sSet').innerHTML = panel({
      title: 'Pengaturan', desc: 'Berlaku untuk semua blaster.',
      body: `<form id="seedForm" class="form-col">
        <label class="check"><input type="checkbox" name="seed_enabled" ${s.seed_enabled ? 'checked' : ''}> <b>Aktifkan nomor pantau</b></label>
        <small class="hint" style="margin-top:-6px">Matikan bila sistem sudah dirasa aman: blaster tidak dikirimi tugas ke nomor pantau lagi. Tugas pantau yang sudah terkirim tetap dinilai. Tugas pantau tidak mendapat reward.</small>
        <label class="check"><input type="checkbox" name="seed_dummy" ${s.seed_dummy ? 'checked' : ''}> <b>Pakai nomor jebakan (nomor tidak terdaftar)</b></label>
        <small class="hint" style="margin-top:-6px">Diutamakan daripada nomor pantau asli: tidak ada pesan masuk ke nomor admin, jadi nomor pantau tidak rawan dibatasi WhatsApp. Nomor pantau asli tetap dipakai bila stok nomor jebakan habis.</small>
        <label>Stok nomor jebakan siap pakai<input name="seed_dummy_pool" type="number" min="5" max="200" value="${s.seed_dummy_pool ?? 20}"><small class="hint">Dibuat &amp; dicek otomatis tiap 10 menit. Tiap nomor dipakai 24 jam sejak pertama dikirimi lalu diganti, dan tidak pernah dikirim 2x ke akun yang sama.</small></label>
        <div class="form-2">
          <label>Frekuensi: 1 tiap N tugas<input name="seed_rate" type="number" min="0" max="1000" value="${s.seed_rate}"><small class="hint">0 = mati. Acak, tapi pasti dikirimi paling lambat tiap N tugas (selama ada nomor pantau yang belum dikirimi akun itu dalam 24 jam). Tugas pantau yang 2x berturut-turut dilepas / gagal = tercatat "Menghindari nomor pantau".</small></label>
          <label>Batas waktu pesan masuk (menit)<input name="seed_window_minutes" type="number" min="5" max="240" value="${s.seed_window_minutes}"><small class="hint">Disarankan 30. Terlalu pendek: pesan yang tertunda (sinyal / pending) dianggap tidak masuk.</small></label>
        </div>
        <div class="form-2">
          <label>Tindakan bila curang<select name="seed_action">${Object.entries(ACTIONS).map(([k, v]) => `<option value="${k}" ${k === s.seed_action ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label>Ambil tindakan setelah (kali)<input name="seed_fail_threshold" type="number" min="1" max="20" value="${s.seed_fail_threshold}"></label>
        </div>
        <div class="form-2">
          <label>Lewati bila sudah terbukti jujur (kali)<input name="seed_trust_after" type="number" min="0" max="50" value="${s.seed_trust_after}"><small class="hint">Akun + nomor WA yang pesannya sudah N kali masuk tidak dikirimi nomor pantau lagi. Ganti nomor = dicek lagi. 0 = selalu dicek.</small></label>
          <label>Status jujur berlaku (hari)<input name="seed_trust_days" type="number" min="0" max="365" value="${s.seed_trust_days}"><small class="hint">Setelah itu dicek ulang. 0 = selamanya.</small></label>
        </div>
        <label>Tahan reward baru selama (jam)<input name="reward_hold_hours" type="number" min="0" max="720" value="${s.reward_hold_hours}"><small class="hint">0 = langsung bisa ditarik. Disarankan 24, memberi waktu sistem menangkap kecurangan sebelum uang keluar.</small></label>
        <label class="check"><input type="checkbox" name="fraud_revert" ${s.fraud_revert ? 'checked' : ''}> Tertangkap curang: kembalikan nomor &amp; tarik reward pesannya</label>
        <label>… dari pesan berapa hari terakhir<input name="fraud_revert_days" type="number" min="1" max="90" value="${s.fraud_revert_days}"><small class="hint">Nomor kembali ke antrean kampanyenya dan dikirim blaster lain (tidak pernah ke dia lagi). Reward &amp; komisi referral dari pesan itu ditarik; saldo bisa minus.</small></label>
        <label class="check"><input type="checkbox" name="pattern_check" ${s.pattern_check ? 'checked' : ''}> <b>Auto blacklist: semua pesan terakhir dibaca (100%)</b></label>
        <small class="hint" style="margin-top:-6px">Berjalan tanpa nomor pantau. Bila N pesan terakhir blaster (3 hari terakhir, semua nomor WA-nya) 100% berstatus dibaca, akun langsung di-blacklist. Satu saja yang tidak dibaca = tidak ditangkap.</small>
        <div class="form-2">
          <label>Jumlah pesan terakhir yang dinilai<input name="read_all_count" type="number" min="10" max="100" value="${s.read_all_count ?? 20}"><small class="hint">Syarat deteksi nomor pantau asli, pola &amp; menghindar: blaster hanya ditangkap bila N pesan terakhirnya 100% dibaca. Nomor jebakan berdiri sendiri: lapor terkirim ke nomor jebakan = langsung tertangkap.</small></label>
          <label>Berlaku untuk<select name="read_all_scope"><option value="all" ${s.read_all_scope !== 'new' ? 'selected' : ''}>Semua blaster (akun baru &lt; 24 jam ditandai)</option><option value="new" ${s.read_all_scope === 'new' ? 'selected' : ''}>Hanya akun baru (&lt; 24 jam)</option></select></label>
        </div>
        <p class="error" data-err></p>
        <button type="submit">${icon('check')} Simpan</button>
      </form>` });
    const f = $('#seedForm');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(['seed_rate', 'seed_window_minutes', 'seed_fail_threshold', 'reward_hold_hours', 'seed_trust_after', 'seed_trust_days', 'fraud_revert_days'].map((k) => [k, Number(f[k].value)]));
      body.seed_action = f.seed_action.value;
      body.pattern_check = f.pattern_check.checked;
      body.read_all_count = Number(f.read_all_count.value);
      body.read_all_scope = f.read_all_scope.value;
      body.seed_enabled = f.seed_enabled.checked;
      body.seed_dummy = f.seed_dummy.checked;
      body.seed_dummy_pool = Number(f.seed_dummy_pool.value);
      body.fraud_revert = f.fraud_revert.checked;
      $('[data-err]', f).textContent = '';
      try { await api('PUT', '/admin/settings', body); toast('Pengaturan disimpan'); } catch (ex) { $('[data-err]', f).textContent = ex.message; }
    });
  }

  // Hasil tugas per nomor jebakan: satu bar berwarna + label singkat (hanya yang ada isinya).
  const RES = [
    ['ok', 'Jujur', 'Lapor "tidak terdaftar" (benar)'],
    ['fraud', 'Curang', 'Lapor terkirim ke nomor yang tidak ada di WhatsApp'],
    ['waiting', 'Proses', 'Belum dilapor / menunggu dicek'],
    ['skipped', 'Dilepas', 'STOP / gagal sebelum dikirim'],
    ['unverified', 'Tak dinilai', 'Lapor belum pasti, atau nomor ternyata terdaftar'],
  ];
  function dummyResult(x) {
    const total = Number(x.tasks);
    if (!total) return '<span class="muted">Belum dipakai</span>';
    const parts = RES.map(([k, label, tip]) => [k, label, tip, Number(x[k]) || 0]).filter((p) => p[3]);
    return `<div class="dm-res"><b>${num(total)} tugas</b>
      <div class="dm-bar">${parts.map(([k, , , n]) => `<i class="dm-${k}" style="flex:${n}"></i>`).join('')}</div>
      <div class="dm-chips">${parts.map(([k, label, tip, n]) => `<span class="dm-chip dm-${k}" title="${esc(tip)}"><i></i>${label} <b>${num(n)}</b></span>`).join('')}</div></div>`;
  }
  const DSTATUS = { dummy_ok: ['running', 'Siap'], dummy_new: ['draft', 'Menunggu dicek'], dummy_taken: ['failed', 'Ternyata terdaftar'] };
  // Daftar nomor jebakan (dibuka dari ringkasan).
  async function dummyList() {
    const { items } = await api('GET', '/admin/seeds/dummies');
    const rows = items.map((x) => {
      const [tone, label] = !x.active && x.status === 'dummy_ok' ? ['paused', 'Diganti'] : x.active && x.status === 'dummy_ok' && !x.ready ? ['draft', 'Dicek ulang'] : (DSTATUS[x.status] || ['draft', x.status]);
      return `<tr>
      <td><div class="dm-head"><b class="mono">+${esc(x.phone)}</b><span class="dm-mstat">${badge(tone, label)}</span></div>
        <small class="muted">${x.label === 'manual' ? 'Tambahan admin' : 'Otomatis'}<span class="dm-mstat">${x.checked_at ? ` · dicek ${ago(x.checked_at)}` : ''}</span></small></td>
      <td class="dm-stat">${badge(tone, label)}<br><small class="muted">${x.checked_at ? `dicek ${ago(x.checked_at)}` : ''}</small></td>
      <td class="dm-cell">${dummyResult(x)}</td>
      <td class="row-actions">${can('seeds.manage') ? `<button class="ghost sm danger" data-dum-del="${x.id}">Hapus</button>` : ''}</td></tr>`;
    });
    const d = modal(`${modalHead('Daftar nomor jebakan', `${num(items.length)} nomor terbaru · yang siap dipakai di atas`)}
      <div class="modal-body">${table(['Nomor', 'Status', 'Hasil', ''], rows, 'Belum ada nomor jebakan')}</div>`, { wide: true });
    $$('[data-dum-del]', d).forEach((b) => b.addEventListener('click', async () => {
      if (!await confirmBox('Hapus nomor jebakan?', 'Nomor tidak dipakai lagi. Riwayat tugasnya tetap tersimpan.', 'Hapus', 'danger')) return;
      try { await api('DELETE', `/admin/seeds/${b.dataset.dumDel}`); b.closest('tr').remove(); load(); } catch (ex) { toast(ex.message, 'bad'); }
    }));
  }

  function renderDummies(sum, s) {
    const x = { ...sum, tasks: Number(sum?.tasks) || 0 };
    $('#sDummy').innerHTML = panel({
      title: 'Nomor jebakan',
      desc: `${s.seed_dummy === false ? 'Sedang dimatikan (Pengaturan › Nomor pantau). ' : ''}Nomor acak yang tidak terdaftar di WhatsApp. Lapor terkirim ke nomor ini = curang.`,
      actions: can('seeds.manage') ? `<button class="ghost" id="dumFill">${icon('refresh')} Isi sekarang</button> <button id="dumAdd">${icon('plus')} Tambah manual</button>` : '',
      body: `<div class="att-stats dm-stats">
          <div class="att-stat"><b>${num(x.ready || 0)}<small>/${num(s.seed_dummy_pool ?? 20)}</small></b><span>Nomor siap</span></div>
          <div class="att-stat"><b>${num(x.tasks)}</b><span>Tugas</span></div>
          <div class="att-stat ok"><b>${num(x.ok || 0)}</b><span>Jujur</span></div>
          <div class="att-stat bad"><b>${num(x.fraud || 0)}</b><span>Curang</span></div>
        </div>
        ${x.tasks ? `<div class="dm-sum">${dummyResult(x)}</div>` : ''}
        <button type="button" class="ghost dm-open" id="dumList">${icon('list')} Lihat ${num(x.numbers || 0)} nomor</button>`,
    });
    $('#dumList').addEventListener('click', () => dummyList().catch((ex) => toast(ex.message, 'bad')));
    const fillMsg = (r) => (r.checker === false ? toast('Tidak bisa mengecek: tidak ada nomor pantau yang tersambung', 'bad')
      : toast(`Nomor jebakan: +${r.added} baru${r.taken ? `, ${r.taken} ternyata terdaftar (dibuang)` : ''}`));
    $('#dumFill')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { fillMsg(await api('POST', '/admin/seeds/dummies/fill')); load(); } catch (ex) { toast(ex.message, 'bad'); } finally { e.target.disabled = false; }
    });
    $('#dumAdd')?.addEventListener('click', () => {
      const d = modal(`${modalHead('Tambah nomor jebakan', 'Nomor yang Anda yakini tidak terdaftar di WhatsApp. Tetap dicek dulu sebelum dipakai.')}
        <form class="modal-body" id="dumForm">
          <label>Nomor (satu per baris)<textarea name="phones" rows="5" placeholder="081234561234"></textarea></label>
          <p class="error" data-err></p>
          <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Tambah</button></div>
        </form>`);
      const f = $('#dumForm', d);
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const r = await api('POST', '/admin/seeds/dummies', { phones: f.phones.value });
          d.close(); toast(`${num(r.added)} nomor ditambahkan${r.checker === false ? ' (dicek saat nomor pantau tersambung)' : ''}`); load();
        } catch (ex) { $('[data-err]', d).textContent = ex.message; }
      });
    });
  }

  let seedItems = [];
  function renderSeeds(items) {
    seedItems = items;
    const rows = items.map((x) => `<tr>
      <td><b class="mono">${x.phone ? `+${esc(x.phone)}` : '<span class="muted">belum tertaut</span>'}</b>${x.label ? `<br><small class="muted">${esc(x.label)}</small>` : ''}</td>
      <td>${seedState(x)}<br><small class="muted">${esc(x.status_detail || (x.status === 'connected' && x.last_seen_at ? `detak ${ago(x.last_seen_at)}` : ''))}</small></td>
      <td>${num(x.received24)}</td>
      <td>${num(x.tasks)}${Number(x.waiting) ? `<br><small class="muted">${num(x.waiting)} menunggu</small>` : ''}</td>
      <td><span class="ok">${num(x.ok)}</span></td>
      <td>${Number(x.fraud) ? `<b class="bad">${num(x.fraud)}</b>` : '0'}</td>
      <td class="row-actions">
        ${!can('seeds.manage') ? '' : x.status !== 'connected' ? `<button class="sm" data-pair="${x.id}">Tautkan</button>` : ''}
        ${x.phone ? `<button class="ghost sm" data-rec="${x.id}">Pesan</button>` : ''}
        ${can('seeds.manage') ? `<button class="ghost sm" data-toggle="${x.id}" data-active="${x.active}">${x.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
        ${x.status === 'connected' ? `<button class="ghost sm" data-unlink="${x.id}">Keluarkan</button>` : ''}
        <button class="ghost sm danger" data-seed-del="${x.id}">Hapus</button>` : ''}
      </td></tr>`);
    $('#sSeeds').innerHTML = panel({
      title: 'Daftar nomor pantau', desc: 'Dipakai bergantian; nomor yang terputus / dibatasi otomatis dilewati.',
      actions: can('seeds.manage') ? `<button id="addSeed">${icon('plus')} Tambah nomor</button>` : '',
      body: table(['Nomor', 'Status', 'Masuk 24j', 'Tugas', 'Cocok', 'Curang', ''], rows, 'Belum ada nomor pantau'),
    });
    const byId = (id) => seedItems.find((x) => String(x.id) === String(id));
    $('#addSeed')?.addEventListener('click', () => addDialog(() => load().catch(() => {})));
    $$('[data-pair]').forEach((b) => b.addEventListener('click', () => relinkDialog(byId(b.dataset.pair), () => load().catch(() => {}))));
    $$('[data-rec]').forEach((b) => b.addEventListener('click', () => receiptsDialog(byId(b.dataset.rec)).catch((ex) => toast(ex.message, 'bad'))));
    $$('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      try { await api('PATCH', `/admin/seeds/${b.dataset.toggle}`, { active: b.dataset.active !== 'true' }); load(); } catch (ex) { toast(ex.message, 'bad'); }
    }));
    $$('[data-unlink]').forEach((b) => b.addEventListener('click', async () => {
      if (!await confirmBox('Keluarkan perangkat?', 'Server keluar dari WhatsApp nomor ini. Untuk memakainya lagi harus ditautkan ulang.', 'Keluarkan', 'danger')) return;
      try { await api('POST', `/admin/seeds/${b.dataset.unlink}/unlink`); load(); } catch (ex) { toast(ex.message, 'bad'); }
    }));
    $$('[data-seed-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!await confirmBox('Hapus nomor pantau?', 'Server keluar dari WhatsApp nomor ini dan nomornya dihapus dari daftar. Catatan kecurangan tetap tersimpan.', 'Hapus', 'danger')) return;
      try { await api('DELETE', `/admin/seeds/${b.dataset.seedDel}`); load(); } catch (ex) { toast(ex.message, 'bad'); }
    }));
  }

  let showAll = false;
  let fPage = 1;
  const F_SIZE = 20;
  async function loadFraud() {
    let { items, total } = await api('GET', `/admin/fraud?size=${F_SIZE}&page=${fPage}${showAll ? '&all=1' : ''}`);
    if (!items.length && fPage > 1) { fPage = Math.max(1, Math.ceil(total / F_SIZE)); ({ items, total } = await api('GET', `/admin/fraud?size=${F_SIZE}&page=${fPage}${showAll ? '&all=1' : ''}`)); }
    const rows = items.map((f) => `<tr>
      <td><a href="#" data-uid="${f.user_id}"><b>${esc(f.username)}</b></a><br>
        ${f.wd_hold ? badge('failed', 'Penarikan ditahan') : ''} ${!f.active ? badge('blacklist') : ''}</td>
      <td>${badge('failed', KIND[f.kind] || f.kind)}</td>
      <td><small>${esc(f.detail || '')}</small></td>
      <td>${time(f.created_at)}</td>
      <td>${f.resolved_at ? `<small class="muted">Selesai ${time(f.resolved_at)}${f.resolved_by_name ? ` · ${esc(f.resolved_by_name)}` : ''}</small>`
        : can('users.fraud') ? `<button class="ghost sm" data-resolve="${f.user_id}" data-name="${esc(f.username)}">Tindak lanjut</button>` : ''}</td></tr>`);
    $('#sFraud').innerHTML = panel({
      title: 'Tertangkap curang', desc: `Dari pemeriksaan nomor pantau dan deteksi pola · terbaru di atas · ${F_SIZE} per halaman`,
      actions: `<label class="check"><input type="checkbox" id="fAll" ${showAll ? 'checked' : ''}> Tampilkan yang sudah selesai</label>`,
      body: table(['Blaster', 'Jenis', 'Detail', 'Waktu', ''], rows, 'Belum ada kecurangan terdeteksi') + pager(fPage, F_SIZE, total, 'data-fpage'),
    });
    $$('#sFraud [data-uid]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); openUser(Number(a.dataset.uid), load); }));
    $('#fAll').addEventListener('change', (e) => { showAll = e.target.checked; fPage = 1; loadFraud(); });
    $$('[data-fpage]').forEach((b) => b.addEventListener('click', () => { fPage = Number(b.dataset.fpage); loadFraud().then(() => $('#sFraud')?.scrollIntoView({ behavior: 'smooth' })); }));
    $$('[data-resolve]').forEach((b) => b.addEventListener('click', () => {
      const d = modal(`${modalHead(`Tindak lanjut: ${esc(b.dataset.name)}`, 'Semua catatan terbuka blaster ini ditandai selesai.')}
        <div class="modal-body list">
          <button class="row-item" data-r="release">${icon('check')}<div><b>Salah deteksi: pulihkan akun seperti semula</b><br><span class="muted">Reward yang ditarik dikembalikan, blacklist dibuka, penarikan bisa lagi</span></div></button>
          <button class="row-item" data-r="keep">${icon('lock')}<div><b>Sah curang: tandai selesai</b><br><span class="muted">Blacklist, tahanan penarikan &amp; penarikan reward tetap berlaku</span></div></button>
          <p class="hint">Nomor kampanye yang sudah dikirim ulang blaster lain tidak ditarik kembali.</p>
        </div>`);
      $$('[data-r]', d).forEach((x) => x.addEventListener('click', async () => {
        try {
          await api('POST', `/admin/fraud/user/${b.dataset.resolve}/resolve`, { release: x.dataset.r === 'release' });
          d.close(); toast('Ditindaklanjuti'); load();
        } catch (ex) { toast(ex.message, 'bad'); }
      }));
    }));
  }

  await load();
  // Segarkan tiap 30 detik; dilewati saat tab browser tidak dilihat atau ada jendela detail terbuka (ringan).
  let busy = false;
  const t = setInterval(() => {
    if (busy || document.hidden || !document.body.contains(el) || document.querySelector('dialog[open]')) return;
    busy = true;
    load().catch(() => {}).finally(() => { busy = false; });
  }, 30_000);
  return () => clearInterval(t);
}
