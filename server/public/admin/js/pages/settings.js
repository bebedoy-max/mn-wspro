// Pengaturan (super admin): menu samping per bagian; bagian bisa punya tab di dalamnya (mis. Keuangan).
import {
  $, $$, ago, api, badge, esc, icon, num, pageHead, panel, platBadge, rp, session, tabs, time, toast,
} from '../lib.js';
import seedsPage from './seeds.js';

const mb = (n) => `${(Number(n || 0) / 1048576).toFixed(1)} MB`;

// Bagian menu samping. `tabs` = sub-tab di dalam bagian; tanpa tabs, isi bagian = id bagian.
const SECTIONS = [
  { id: 'send', label: 'Pengiriman', hint: 'Kirim ulang, antrean, istirahat acak', icon: 'send' },
  { id: 'finance', label: 'Keuangan', hint: 'Reward, penarikan, USDT, referral', icon: 'coins',
    tabs: [['money', 'Reward & Penarikan'], ['usdt', 'USDT & Binance'], ['referral', 'Referral']] },
  { id: 'telegram', label: 'Telegram', hint: 'Bot, channel pembayaran, support', icon: 'message' },
  { id: 'apk', label: 'Aplikasi HP & PC', hint: 'Aktif / nonaktif, unggah APK & installer', icon: 'phone' },
  { id: 'seeds', label: 'Nomor pantau', hint: 'Deteksi kecurangan & perangkat', icon: 'shield' },
  { id: 'access', label: 'Hak akses admin', hint: 'Atur wewenang tiap admin', icon: 'key' },
  { id: 'account', label: 'Akun & pendaftaran', hint: 'Landing page dan pendaftaran', icon: 'users' },
];
const sectionOf = (tab) => SECTIONS.find((x) => x.id === tab || x.tabs?.some((t) => t[0] === tab));

export default async function settings(el) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const sec0 = SECTIONS.find((x) => x.id === q.get('sec')) || sectionOf(q.get('tab')) || SECTIONS[0];
  const tab0 = sec0.tabs ? (sec0.tabs.find((t) => t[0] === q.get('tab')) || sec0.tabs[0])[0] : sec0.id;
  const state = { sec: sec0.id, tab: tab0, open: q.has('sec') || q.has('tab'), settings: null, providers: [] };
  el.innerHTML = pageHead('Pengaturan', 'Khusus super admin. Perubahan langsung berlaku untuk semua blaster.')
    + `<div class="set-layout"><nav class="set-nav" id="sNav"></nav>
      <div class="set-main"><div class="set-mhead" id="sMHead"></div><div id="sTabs"></div><div id="sBody"></div></div></div>`;

  const field = (name, label, attrs = '', hint = '') => `<label>${label}<input name="${name}" ${attrs}>${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;

  function renderTabs() {
    const sec = SECTIONS.find((x) => x.id === state.sec);
    $('.set-layout').dataset.open = state.open;
    $('#sNav').innerHTML = SECTIONS.map((x) => `<button type="button" data-sec="${x.id}" class="${x.id === state.sec ? 'active' : ''}">
      <span class="set-ico">${icon(x.icon)}</span><span class="set-txt"><b>${x.label}</b><small>${x.hint}</small></span><span class="set-chev">${icon('chevron')}</span></button>`).join('');
    $('#sMHead').innerHTML = `<button type="button" class="icon-btn" data-back aria-label="Kembali">${icon('chevron')}</button><div><small>Pengaturan</small><b>${sec.label}</b></div>`;
    $('#sTabs').innerHTML = sec.tabs ? tabs(sec.tabs, state.tab, 'data-stab') : '';
    history.replaceState(null, '', `#/settings?sec=${state.sec}${sec.tabs ? `&tab=${state.tab}` : ''}`);
  }

  function render() {
    renderTabs();
    const save = `<div class="save-bar"><button type="submit">${icon('check')} Simpan pengaturan</button><span class="ok" data-ok></span><span class="error" data-err></span></div>`;
    if (state.tab === 'send') {
      $('#sBody').innerHTML = `<form id="sForm"><div class="set-flow">
        ${panel({ title: 'Ronde kirim ulang', desc: 'Pesan yang tidak dapat reward (tanpa centang, gagal, atau belum mencapai "Reward diberikan saat") dikirim ulang lewat worker/nomor lain. Nomor tidak terdaftar di WhatsApp tidak diulang.',
          body: `<div class="form-2"><label>Maksimal ronde per pesan<select name="max_rounds"><option value="1">1 (tanpa kirim ulang)</option><option value="2">2 ronde</option><option value="3">3 ronde</option></select></label>
            ${field('round_grace_minutes', 'Tunggu sebelum ronde berikutnya (menit)', 'type="number" min="5" max="1440"', 'Memberi waktu cek ulang centang 2 sebelum dikirim ulang')}</div>` })}
        ${panel({ title: 'Antrean & keamanan', desc: 'Pengaturan nomor yang diklaim dan perlindungan akun WhatsApp blaster.',
          body: `<div class="form-2">${field('claim_timeout_sec', 'Batas klaim (detik)', 'type="number" min="60"', 'Nomor kembali ke antrean bila tidak dilaporkan')}
            ${field('max_attempts', 'Maks percobaan per nomor', 'type="number" min="1" max="10"')}</div>
            ${field('max_unconfirmed_streak', 'Berhenti otomatis setelah N pesan tanpa centang beruntun', 'type="number" min="1"')}` })}
        ${panel({ title: 'Istirahat acak (anti deteksi)', desc: 'Aplikasi blaster berhenti sejenak setelah sejumlah pesan acak, dengan lama istirahat acak, agar pola kirim tidak seragam. Berlaku di mode Normal (APK 1.9.0+); blaster bisa mematikannya sendiri lewat toggle Istirahat Acak di aplikasi.',
          body: `<label class="check"><input name="rest_enabled" type="checkbox"> Aktifkan istirahat acak</label>
            <div class="form-2">${field('rest_every_min', 'Istirahat setiap minimal (pesan)', 'type="number" min="1" max="500"')}
            ${field('rest_every_max', 'Istirahat setiap maksimal (pesan)', 'type="number" min="1" max="500"')}</div>
            <div class="form-2">${field('rest_sec_min', 'Lama istirahat minimal (detik)', 'type="number" min="10" max="3600"')}
            ${field('rest_sec_max', 'Lama istirahat maksimal (detik)', 'type="number" min="10" max="3600"')}</div>
            <p class="hint">Contoh: 5–10 pesan &amp; 60–180 detik = setelah 5 sampai 10 pesan (acak), istirahat 1 sampai 3 menit (acak).</p>` })}
        ${panel({ title: 'Simpan kontak sebelum kirim', desc: 'Aplikasi HP menyimpan nomor tujuan ke kontak HP blaster sebelum chat dibuka, agar pesan pertama tidak dianggap nomor asing. Kontak buatan APRO dihapus otomatis setelah 24 jam; kontak pribadi blaster tidak disentuh. Berlaku APK 1.11.0+.',
          body: `<label class="check"><input name="save_contact_enabled" type="checkbox"> Izinkan blaster memakai Simpan Kontak</label>
            <p class="hint">Bila diizinkan, blaster menyalakan/mematikan sendiri lewat toggle Simpan Kontak di menu WhatsApp aplikasi. Dampaknya bisa dilihat di Laporan → Analisa Rate C2 → Simpan kontak.</p>
            <label class="check"><input name="save_contact_force" type="checkbox"> Paksa semua blaster memakai Simpan Kontak</label>
            <p class="hint"><b>Untuk kampanye bergambar.</b> Nomor disimpan jadi kontak dulu sebelum kirim, otomatis untuk semua blaster (tanpa perlu blaster menyalakannya), agar bisa ditemukan di layar "Kirim ke..." WhatsApp versi baru. Aplikasi akan meminta izin kontak ke blaster bila belum. Matikan lagi bila kampanye tanpa gambar.</p>` })}
        ${panel({ title: 'Anti-deteksi gambar', desc: 'Khusus kampanye bergambar. WhatsApp lebih cepat membatasi bila gambar yang sama persis dikirim ke banyak nomor (terdeteksi sebagai media identik massal).',
          body: `<label class="check"><input name="unique_image" type="checkbox"> Buat tiap kiriman gambar sedikit unik</label>
            <p class="hint">Aplikasi HP mengubah gambar sangat sedikit (tak terlihat mata) sebelum tiap pengiriman, sehingga tiap gambar terlihat berbeda bagi WhatsApp. Mengurangi risiko pembatasan saat blast bergambar. Berlaku APK 1.15.4+. Tidak berpengaruh pada kampanye tanpa gambar.</p>
            <label class="check"><input name="image_via_gallery" type="checkbox"> Lampirkan gambar dari galeri (jalan baru)</label>
            <p class="hint"><b>Untuk WhatsApp versi baru yang gagal kirim gambar.</b> Aplikasi menyimpan gambar ke galeri lalu melampirkannya dari dalam chat (tombol 📎 → Galeri), bukan lewat layar "Kirim ke..." yang tak menemukan nomor asing. Berlaku APK 1.15.5+. <b>Uji dulu di beberapa HP</b> — bila gagal, kejadiannya tercatat di Diagnosa (attach_fail / gallery_pick_fail) untuk disesuaikan.</p>` })}
        ${panel({ title: 'Ganti profil WhatsApp sebelum blast', desc: 'Saat blaster menekan START, aplikasi HP mengganti nama dan/atau foto profil WhatsApp blaster sesuai pengaturan ini (sekali saja; diulang bila admin menggantinya). Berlaku APK 1.15.0+.',
          body: `<label class="check"><input name="profile_enabled" type="checkbox"> Aktifkan ganti profil WhatsApp</label>
            ${field('profile_name', 'Nama profil', 'maxlength="25" autocomplete="off" placeholder="mis. Toko Sinar Jaya"', 'Maks 25 karakter. Kosongkan bila nama tidak perlu diubah.')}
            <div class="opt-field"><span>Foto profil</span><div id="pfBox"></div>
              <div class="row-btns"><button type="button" class="ghost sm" id="pfPick">${icon('image')} Pilih foto</button><input type="file" id="pfFile" accept="image/jpeg,image/png,image/webp" hidden>
              <button type="button" class="ghost sm" id="pfDel">${icon('x')} Hapus foto</button></div>
              <span class="hint">JPG/PNG/WebP, maks 5 MB, sebaiknya persegi. Tanpa foto = foto tidak diubah.</span></div>
            <p class="hint">Blaster diberi tahu di aplikasi bahwa profil WhatsApp-nya akan diganti. Bila gagal (mis. versi WhatsApp berbeda), blast tetap berjalan dan kejadiannya tercatat di diagnosa.</p>` })}
      </div>${save}</form>`;
      const pfShow = () => {
        const sha = state.settings.profile_photo_sha;
        $('#pfBox').innerHTML = sha ? `<img class="thumb" src="/api/media/${esc(sha)}" alt="Foto profil">` : '<span class="hint">Belum ada foto.</span>';
        $('#pfDel').hidden = !sha;
      };
      setTimeout(() => {
        pfShow();
        $('#pfPick').addEventListener('click', () => $('#pfFile').click());
        $('#pfFile').addEventListener('change', async (e) => {
          const file = e.target.files[0];
          if (!file) return;
          try {
            const data = await new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(file); });
            state.settings = (await api('PUT', '/admin/settings/profile-photo', { data, mime: file.type })).settings;
            pfShow(); toast('Foto profil tersimpan');
          } catch (ex) { toast(ex.message, 'bad'); }
          e.target.value = '';
        });
        $('#pfDel').addEventListener('click', async () => {
          try { state.settings = (await api('DELETE', '/admin/settings/profile-photo')).settings; pfShow(); toast('Foto profil dihapus'); } catch (ex) { toast(ex.message, 'bad'); }
        });
      });
    } else if (state.tab === 'money') {
      $('#sBody').innerHTML = `<form id="sForm"><div class="grid-2">
        ${panel({ title: 'Reward', desc: 'Berlaku untuk semua kampanye; tidak perlu diisi lagi saat membuat kampanye.',
          body: `<div class="form-2"><div class="opt-field"><label class="check"><input name="reward_image_enabled" type="checkbox"> Aktifkan "Pakai gambar"</label>
            ${field('reward_per_message', 'Harga per pesan dengan gambar (Rp)', 'type="number" min="0" step="1"', 'Worker memilih "Pakai gambar"')}</div>
            <div class="opt-field"><label class="check"><input name="reward_text_enabled" type="checkbox"> Aktifkan "Tanpa gambar"</label>
            ${field('reward_per_message_text', 'Harga per pesan tanpa gambar (Rp)', 'type="number" min="0" step="1"', 'Worker memilih "Tanpa gambar", atau kampanye tanpa gambar. Mode Batch ikut mati bila ini dimatikan.')}</div></div>
            <p class="hint">Pilihan yang tidak dicentang tidak tampil di aplikasi blaster; bila hanya satu yang aktif, aplikasi otomatis memakai pilihan itu. Minimal satu harus aktif.</p>
            <label>Reward diberikan saat<select name="reward_on"><option value="sent">Centang 1 (terkirim)</option>
            <option value="delivered">Centang 2 (diterima)</option><option value="read">Centang biru (dibaca)</option></select></label>
            ${field('min_withdraw', 'Minimal penarikan (Rp)', 'type="number" min="0"')}
            <div class="form-2">${field('withdraw_fee', 'Biaya penarikan (Rp)', 'type="number" min="0"', 'Dipotong dari jumlah yang diajukan')}
            ${field('max_withdrawals_per_day', 'Maks penarikan per hari', 'type="number" min="0" max="100"', '0 = tanpa batas')}</div>
            <label class="check"><input name="payout_local_enabled" type="checkbox"> Izinkan penarikan ke bank &amp; e-wallet</label>${save}` })}
        <div>${panel({ title: 'Bank & e-wallet penarikan', desc: 'Pilihan di aplikasi saat blaster mengisi rekening; nomor dicek sesuai digit min/maks.',
          body: '<div id="provTable" class="prov-scroll"></div><div class="row-btns top"><button type="button" class="ghost sm" id="provAdd">' + icon('plus') + ' Tambah</button><button type="button" class="sm" id="provSave">Simpan daftar</button></div>' })}</div>
      </div></form>`;
      renderProviders();
    } else if (state.tab === 'usdt') {
      const net = (n, label) => `<label class="check"><input type="checkbox" data-arr="usdt_networks" value="${n}"> ${label}</label>`;
      $('#sBody').innerHTML = `<form id="sForm"><div class="set-flow">
        ${panel({ title: 'Penarikan USDT & Binance Pay', desc: 'Saldo tetap Rupiah. USDT = (jumlah - biaya penarikan) / kurs - biaya jaringan. Kurs dikunci saat blaster mengajukan.',
          body: `<label class="check"><input name="usdt_enabled" type="checkbox"> Aktifkan penarikan USDT</label>
            ${(() => {
              const st = state.settings;
              const names = { trc20: 'USDT TRC20', bep20: 'USDT BEP20', erc20: 'USDT ERC20', binance: 'Binance ID' };
              const on = st.usdt_enabled ? (st.usdt_networks || []).map((n) => names[n]).filter(Boolean) : [];
              return on.length
                ? `<p class="ok">Tampil di aplikasi blaster: <b>${on.join(', ')}</b></p>`
                : `<p class="warn"><b>Belum tampil di aplikasi blaster.</b> ${st.usdt_enabled ? 'Centang minimal satu jaringan di bawah' : 'Centang "Aktifkan penarikan USDT" dan jaringannya'}, lalu Simpan.</p>`;
            })()}
            <p class="hint">Jaringan yang tersedia untuk blaster:</p>
            ${net('trc20', 'USDT TRC20 (Tron)')}${net('bep20', 'USDT BEP20 (BNB Smart Chain)')}${net('erc20', 'USDT ERC20 (Ethereum)')}${net('binance', 'Binance Pay (Binance ID)')}
            <div class="form-2">${field('usdt_min', 'Minimal diterima on-chain (USDT)', 'type="number" min="0" step="0.01"')}
            ${field('usdt_min_binance', 'Minimal diterima Binance Pay (USDT)', 'type="number" min="0" step="0.01"')}</div>${save}` })}
        ${panel({ title: 'Kurs Rp per USDT', desc: '<span id="rateNow">Memuat kurs...</span>',
          body: `<label>Sumber kurs<select name="usdt_rate_mode"><option value="manual">Manual</option><option value="auto">Otomatis (Indodax + selisih)</option></select></label>
            <div class="form-2">${field('usdt_rate_manual', 'Kurs manual (Rp)', 'type="number" min="0"')}
            ${field('usdt_rate_spread', 'Selisih di atas Indodax (%)', 'type="number" min="0" max="50" step="0.1"')}</div>` })}
        ${panel({ title: 'Biaya jaringan & verifikasi', desc: 'Biaya jaringan (USDT) dipotong dari jumlah yang diterima blaster.',
          body: `<div class="form-2">${field('usdt_fee_trc20', 'TRC20', 'type="number" min="0" step="0.01"')}${field('usdt_fee_bep20', 'BEP20', 'type="number" min="0" step="0.01"')}
            ${field('usdt_fee_erc20', 'ERC20', 'type="number" min="0" step="0.01"')}${field('usdt_fee_binance', 'Binance Pay', 'type="number" min="0" step="0.01"')}</div>
            <label class="check"><input name="usdt_verify_required" type="checkbox"> Wajib TxID yang lolos verifikasi on-chain saat menandai dibayar</label>
            ${field('tronscan_api_key', 'TronScan API key (opsional)', 'autocomplete="off"', 'Mengurangi batas permintaan saat verifikasi TRC20')}` })}
      </div></form>`;
      api('GET', '/admin/usdt/rate').then(({ rate }) => {
        $('#rateNow').textContent = rate ? `Kurs berlaku sekarang: ${rp(rate.rate)} (${rate.source === 'manual' ? 'manual' : `Indodax ${rp(rate.market)} + selisih`})` : 'Kurs belum tersedia: isi kurs manual atau periksa koneksi ke Indodax.';
      }).catch(() => {});
    } else if (state.tab === 'referral') {
      $('#sBody').innerHTML = `<form id="sForm"><div class="grid-2">
        ${panel({ title: 'Program referral', desc: 'Upline mendapat komisi Rp tetap untuk setiap pesan berbayar yang dikirim downline-nya.',
          body: `<label>Jumlah level<select name="referral_levels"><option value="0">Mati</option><option value="1">1 level</option><option value="2">2 level</option><option value="3">3 level</option></select></label>
            <div class="form-2">${field('referral_rate_l1', 'Komisi level 1 (Rp/pesan)', 'type="number" min="0"')}${field('referral_rate_l2', 'Komisi level 2 (Rp/pesan)', 'type="number" min="0"')}</div>
            ${field('referral_rate_l3', 'Komisi level 3 (Rp/pesan)', 'type="number" min="0"')}${save}` })}
        ${panel({ title: 'Cara kerja', body: `<ol class="steps"><li>Setiap blaster punya kode referral di menu Referal aplikasi.</li>
          <li>Teman mendaftar memakai kode / link tersebut dan menjadi downline level 1.</li>
          <li>Setiap pesan berbayar downline memberi komisi ke upline sesuai level (dari saldo platform, tidak mengurangi reward downline).</li>
          <li>Komisi masuk ke saldo dan bisa ditarik seperti reward biasa.</li></ol>` })}
      </div></form>`;
    } else if (state.tab === 'telegram') {
      $('#sBody').innerHTML = `<form id="sForm"><div class="grid-2"><div>
        ${panel({ title: 'Bantuan & support', desc: 'Tombol chat mengambang di aplikasi worker membuka akun Telegram official ini.',
          body: field('support_telegram', 'Username Telegram official', 'placeholder="aprobc_official" autocomplete="off"', 'Tanpa @. Kosongkan untuk menyembunyikan tombol chat.') })}
        ${panel({ title: 'Bot Telegram', desc: 'Dipakai untuk menghubungkan akun Telegram worker, cek anggota channel, dan posting bukti penarikan.',
          body: `${field('telegram_bot_token', 'Token bot', 'type="password" autocomplete="off" placeholder="123456789:AA..."', 'Buat bot di @BotFather lalu tempel tokennya. Jadikan bot ini <b>admin</b> di channel pembayaran.')}` })}
        </div>
        ${panel({ title: 'Channel pembayaran', desc: 'Bukti penarikan yang disetujui diposting ke channel (nama & rekening disamarkan).',
          body: `<label class="check"><input name="payout_channel_enabled" type="checkbox"> Posting bukti penarikan ke channel</label>
            ${field('payout_channel_chat_id', 'ID channel', 'placeholder="-1001234567890 atau @namachannel" autocomplete="off"')}
            ${field('payout_channel_link', 'Tautan join channel', 'placeholder="https://t.me/namachannel" autocomplete="off"', 'Ditunjukkan ke worker yang belum join')}
            <label class="check"><input name="payout_channel_require_join" type="checkbox"> Wajib join channel sebelum menarik saldo</label>
            <p class="hint">Worker menghubungkan akun Telegram-nya lewat bot (Pengaturan aplikasi), lalu diperiksa sudah join atau belum saat menekan Tarik.</p>
            <div class="row-btns">${save.replace('<div class="save-bar">', '<div class="save-bar" style="margin:0">')}<button type="button" class="ghost" id="tgTest">${icon('send')} Kirim pesan uji</button></div>` })}
      </div></form>`;
      fillForm();
      $('#tgTest').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await api('POST', '/admin/telegram/test');
          toast(r.channel ? `Bot @${r.bot_username} berhasil mengirim pesan uji ke channel` : `Bot @${r.bot_username} aktif. Isi ID channel untuk uji kirim.`);
        } catch (ex) { toast(ex.message, 'bad'); }
        btn.disabled = false;
      });
      return;
    } else if (state.tab === 'seeds') {
      $('#sBody').innerHTML = '<div id="seedHost"></div>';
      seedsPage($('#seedHost'), { embedded: true }).catch((ex) => { $('#seedHost').innerHTML = `<div class="loading error">${esc(ex.message)}</div>`; });
      return;
    } else if (state.tab === 'access') {
      $('#sBody').innerHTML = '<div id="permHost"><div class="loading">Memuat...</div></div>';
      loadAccess();
      return;
    } else if (state.tab === 'apk') {
      $('#sBody').innerHTML = `${panel({ title: 'Aplikasi aktif', desc: 'Matikan salah satu bila sementara tidak ingin dipakai blast. Blaster yang sedang memakai aplikasi yang dimatikan tidak bisa mengambil tugas baru; tombol unduhnya hilang dari landing page.',
        body: `<label class="check"><input type="checkbox" id="hpOn"${state.settings.hp_enabled !== false ? ' checked' : ''}> <span>${platBadge('hp')}<b>APRO BC HP</b> (aplikasi Android)</span></label>
          <label class="check"><input type="checkbox" id="pcOn"${state.settings.pc_enabled !== false ? ' checked' : ''}> <span>${platBadge('pc')}<b>APRO BC PC</b> (aplikasi Windows)</span></label>
          <div class="row-btns top"><button type="button" id="platSave">Simpan</button></div>` })}
        <div class="set-flow"><div id="apkPanel"></div>${panel({ title: 'Cara update blaster',
        body: `<ol class="steps"><li>Setiap perbaikan, GitHub Actions membuat APK baru (nomor build naik otomatis).</li>
          <li>Unduh APK dari Actions, lalu unggah di sini.</li>
          <li>Blaster mendapat notifikasi <b>Update tersedia</b> (dicek tiap 30 menit, saat aplikasi dibuka, dan saat blast).</li>
          <li>Blaster tekan <b>Update sekarang</b> → APK terunduh → <b>Instal</b>. Tanpa uninstall, akun & saldo aman.</li>
          <li>Centang <b>Update wajib</b> bila versi lama harus berhenti dipakai (START dikunci).</li></ol>
          <p class="hint">Link unduh tetap untuk blaster baru: <a href="/apk" target="_blank" rel="noopener">${location.origin}/apk</a></p>` })}
        <div id="pcPanel"></div>${panel({ title: 'Cara update aplikasi PC',
        body: `<ol class="steps"><li>GitHub Actions (repo APRO PC) membuat installer <b>APRO-BC-PC-Setup-x.y.z.exe</b>.</li>
          <li>Unduh installer dari Actions, lalu unggah di sini.</li>
          <li>Aplikasi PC blaster mengunduh update otomatis di latar belakang dan memasangnya saat ditutup / tombol <b>Pasang update</b>.</li>
          <li>Centang <b>Update wajib</b> bila versi lama harus berhenti dipakai.</li></ol>
          <p class="hint">Landing page PC: <a href="/pc" target="_blank" rel="noopener">${location.origin}/pc</a> · unduh langsung: <a href="/download/pc" target="_blank" rel="noopener">${location.origin}/download/pc</a></p>` })}</div>`;
      loadApk();
      loadPc();
      $('#platSave').addEventListener('click', async () => {
        const hp = $('#hpOn').checked;
        const pc = $('#pcOn').checked;
        if (!hp && !pc) { toast('Minimal satu aplikasi harus aktif.', 'bad'); return; }
        try {
          const r = await api('PUT', '/admin/settings', { hp_enabled: hp, pc_enabled: pc });
          state.settings = r.settings;
          toast(`Aplikasi HP ${hp ? 'aktif' : 'nonaktif'} · aplikasi PC ${pc ? 'aktif' : 'nonaktif'}`);
        } catch (ex) { toast(ex.message, 'bad'); }
      });
      return;
    } else {
      $('#sBody').innerHTML = `<form id="sForm"><div class="grid-2">
        ${panel({ title: 'Landing page', desc: 'Halaman yang tampil saat pengunjung membuka alamat utama. Admin login lewat /admin.',
          body: `<label>Tampilan<select name="landing_variant">${[[1, 'Teal Glass'], [2, 'Neon Gold'], [3, 'Clean Light'], [4, 'Phone Mockup'], [5, 'Bold Gradient']]
            .map(([v, n]) => `<option value="${v}">${v}. ${n}</option>`).join('')}</select></label>
            <p class="hint">Pratinjau: ${[1, 2, 3, 4, 5].map((v) => `<a href="/landing/v${v}.html" target="_blank" rel="noopener">${v}</a>`).join(' · ')}</p>` })}
        ${panel({ title: 'Pendaftaran', body: `<label class="check"><input name="allow_register" type="checkbox"> Izinkan blaster mendaftar sendiri dari aplikasi</label>
          <label class="check"><input name="require_telegram" type="checkbox"> Akun baru wajib menautkan Telegram (satu akun Telegram hanya untuk satu akun)</label>
          <p class="hint">Akun baru belum bisa blast / menarik saldo sebelum Telegram tertaut. Berlaku bila bot Telegram sudah diatur di tab Telegram. Telegram yang sudah tertaut ke akun lain selalu ditolak.</p>
          <p class="hint">Bila dimatikan, akun blaster hanya bisa dibuat admin dari menu Pengguna.</p>` })}
      </div>${save}</form>`;
    }
    fillForm();
  }

  function fillForm() {
    const f = $('#sForm');
    if (!f) return;
    for (const [k, v] of Object.entries(state.settings)) {
      if (Array.isArray(v)) { $$(`[data-arr="${k}"]`, f).forEach((cb) => { cb.checked = v.includes(cb.value); }); continue; }
      const input = f.elements[k];
      if (!input) continue;
      if (input.type === 'checkbox') input.checked = !!v; else input.value = v;
    }
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {};
      $$('[data-arr]', f).forEach((cb) => {
        body[cb.dataset.arr] = body[cb.dataset.arr] || [];
        if (cb.checked) body[cb.dataset.arr].push(cb.value);
      });
      for (const input of f.elements) {
        if (!input.name) continue;
        body[input.name] = input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
      }
      $('[data-ok]', f).textContent = '';
      $('[data-err]', f).textContent = '';
      try {
        const prevMin = body.delay_min;
        state.settings = (await api('PUT', '/admin/settings', body)).settings;
        render();
        toast(prevMin && state.settings.delay_min > prevMin ? `Tersimpan. Jarak minimal dinaikkan ke ${state.settings.delay_min} detik.` : 'Pengaturan tersimpan');
      } catch (ex) { $('[data-err]', f).textContent = ex.message; }
    });
  }

  function renderProviders() {
    const box = $('#provTable');
    if (!box) return;
    box.innerHTML = `<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Jenis</th><th>Nama</th><th>Digit min</th><th>Digit maks</th><th></th></tr></thead><tbody>
      ${state.providers.map((p, i) => `<tr data-i="${i}">
        <td><select data-f="kind"><option value="bank"${p.kind === 'bank' ? ' selected' : ''}>Bank</option><option value="ewallet"${p.kind === 'ewallet' ? ' selected' : ''}>E-wallet</option></select></td>
        <td><input data-f="name" value="${esc(p.name)}" maxlength="40">${p.active === false ? ' <span class="badge tone-muted">nonaktif</span>' : ''}</td>
        <td><input data-f="digits_min" type="number" min="4" max="30" value="${p.digits_min}" class="w-num"></td>
        <td><input data-f="digits_max" type="number" min="4" max="30" value="${p.digits_max}" class="w-num"></td>
        <td><button type="button" class="icon-btn" data-del title="Hapus">${icon('x')}</button></td></tr>`).join('')}
    </tbody></table></div>`;
  }

  async function loadPc() {
    const { release: r } = await api('GET', '/admin/pc-release');
    $('#pcPanel').innerHTML = panel({
      title: 'Aplikasi PC (installer Windows)',
      desc: r ? `Versi aktif <b>${esc(r.version_name)}</b> · ${mb(r.size)} · diunggah ${time(r.created_at)} ${r.force_update ? badge('failed', 'Wajib') : ''}` : 'Belum ada installer yang diunggah.',
      body: `<label>File installer (.exe) <input type="file" id="pcFile" accept=".exe,application/vnd.microsoft.portable-executable"></label>
        <label>Versi (otomatis dari nama file APRO-BC-PC-Setup-x.y.z.exe; isi bila nama file diubah)<input id="pcVer" placeholder="mis. 1.0.0" maxlength="12"></label>
        <label>Apa yang baru (opsional, satu poin per baris)<textarea id="pcNotes" rows="3" maxlength="2000">${esc(r?.notes || '')}</textarea></label>
        <label class="check"><input type="checkbox" id="pcForce"${r?.force_update ? ' checked' : ''}> Update wajib (blaster tidak bisa START sebelum update)</label>
        <div class="row-btns top"><button type="button" id="pcUpload">${icon('download')} Unggah installer</button>
        ${r ? '<button type="button" class="ghost" id="pcMeta">Simpan catatan & status wajib</button>' : ''}</div>
        <p class="error" id="pcErr"></p>`,
    });
    $('#pcUpload').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const file = $('#pcFile').files[0];
      if (!file) { $('#pcErr').textContent = 'Pilih file installer dulu.'; return; }
      btn.disabled = true;
      btn.textContent = 'Mengunggah...';
      try {
        const q = new URLSearchParams({ filename: file.name, version: $('#pcVer').value.trim(), notes: $('#pcNotes').value, force_update: String($('#pcForce').checked) });
        const res = await fetch(`/api/admin/pc-release?${q}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', authorization: 'Bearer ' + session.token }, body: file });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Gagal (${res.status})`);
        toast(`Aplikasi PC ${data.release.version_name} aktif. Aplikasi blaster akan update otomatis.`);
        loadPc();
      } catch (ex) {
        $('#pcErr').textContent = ex.message;
        btn.disabled = false;
        btn.innerHTML = `${icon('download')} Unggah installer`;
      }
    });
    $('#pcMeta')?.addEventListener('click', async () => {
      try {
        await api('PATCH', '/admin/pc-release', { notes: $('#pcNotes').value, force_update: $('#pcForce').checked });
        toast('Tersimpan');
        loadPc();
      } catch (ex) { $('#pcErr').textContent = ex.message; }
    });
  }

  async function loadApk() {
    const { release: r } = await api('GET', '/admin/app-release');
    $('#apkPanel').innerHTML = panel({
      title: 'Aplikasi (APK) blaster',
      desc: r ? `Versi aktif <b>${esc(r.version_name)}</b> (build ${r.version_code}) · ${mb(r.size)} · diunggah ${time(r.created_at)} ${r.force_update ? badge('failed', 'Wajib') : ''}` : 'Belum ada APK yang diunggah.',
      body: `<label>File APK <input type="file" id="apkFile" accept=".apk,application/vnd.android.package-archive"></label>
        <label>Apa yang baru (opsional, satu poin per baris)<textarea id="apkNotes" rows="3" maxlength="2000">${esc(r?.notes || '')}</textarea></label>
        <p class="hint">Saat APK baru diunggah, notifikasi "Update APRO BC (versi)" berisi catatan ini langsung dikirim ke semua blaster (bisa dimatikan di Notifikasi → Otomatis).</p>
        <label class="check"><input type="checkbox" id="apkForce"${r?.force_update ? ' checked' : ''}> Update wajib (blaster tidak bisa START sebelum update)</label>
        <div class="row-btns top"><button type="button" id="apkUpload">${icon('download')} Unggah APK</button>
        ${r ? '<button type="button" class="ghost" id="apkMeta">Simpan catatan & status wajib</button>' : ''}</div>
        <p class="error" id="apkErr"></p>`,
    });
    $('#apkUpload').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const file = $('#apkFile').files[0];
      if (!file) { $('#apkErr').textContent = 'Pilih file APK dulu.'; return; }
      btn.disabled = true;
      btn.textContent = 'Mengunggah...';
      try {
        const data = await new Promise((ok, fail) => { const rd = new FileReader(); rd.onload = () => ok(rd.result); rd.onerror = () => fail(new Error('Gagal membaca file')); rd.readAsDataURL(file); });
        const { release } = await api('PUT', '/admin/app-release', { data, notes: $('#apkNotes').value, force_update: $('#apkForce').checked });
        toast(`APK ${release.version_name} (build ${release.version_code}) aktif. Blaster akan mendapat notifikasi update.`);
        loadApk();
      } catch (ex) {
        $('#apkErr').textContent = ex.message;
        btn.disabled = false;
        btn.innerHTML = `${icon('download')} Unggah APK`;
      }
    });
    $('#apkMeta')?.addEventListener('click', async () => {
      try {
        await api('PATCH', '/admin/app-release', { notes: $('#apkNotes').value, force_update: $('#apkForce').checked });
        toast('Tersimpan');
        loadApk();
      } catch (ex) { $('#apkErr').textContent = ex.message; }
    });
  }

  // ---------- Hak akses admin ----------
  let perm = null;
  let permSel = '';
  let permDraft = null;
  async function loadAccess() {
    try { perm = await api('GET', '/admin/permissions'); } catch (ex) { $('#permHost').innerHTML = `<div class="loading error">${esc(ex.message)}</div>`; return; }
    if (!perm.admins.some((a) => String(a.id) === permSel)) { permSel = perm.admins[0] ? String(perm.admins[0].id) : ''; permDraft = null; }
    renderAccess();
  }
  function renderAccess() {
    const host = $('#permHost');
    if (!host || !perm) return;
    const a = perm.admins.find((x) => String(x.id) === permSel);
    if (a && !permDraft) permDraft = [...a.permissions];
    const same = a && permDraft.length === a.permissions.length && permDraft.every((k) => a.permissions.includes(k));
    const info = panel({ title: 'Cara kerja', body: `<ul class="steps">
      <li><b>Super admin</b> selalu punya semua hak dan satu-satunya yang bisa membuka Pengaturan & Notifikasi.</li>
      <li>Admin yang <b>belum diatur</b> memakai hak bawaan admin (sama seperti sebelum fitur ini).</li>
      <li>Admin tamu yang hanya boleh melihat: pilih paket <b>Lihat saja (tamu)</b>. Semua tombol aksi disembunyikan dan ditolak server.</li>
      <li>Perubahan berlaku saat admin tersebut memuat ulang halaman / membuka menu lain.</li>
      <li>Akun admin baru dibuat dari menu <a href="#/users">Pengguna</a> (peran Admin).</li></ul>` });
    if (!perm.admins.length) {
      host.innerHTML = `<div class="grid-2-1">${panel({ title: 'Hak akses admin', body: '<div class="empty-mini">Belum ada akun admin biasa. Buat akun dengan peran Admin di menu Pengguna.</div>' })}${info}</div>`;
      return;
    }
    const groups = perm.groups.map((g) => `<div class="perm-group"><h4>${g.label}</h4>${perm.defs.filter((d) => d.group === g.id).map((d) => `
      <label class="perm-row"><span><b>${esc(d.label)}</b><small>${esc(d.hint)}</small></span>
        <span class="switch"><input type="checkbox" data-perm="${d.key}"${permDraft.includes(d.key) ? ' checked' : ''}><i></i></span></label>`).join('')}</div>`).join('');
    host.innerHTML = `<div class="grid-2-1">${panel({
      title: 'Hak akses admin',
      desc: 'Pilih admin, lalu atur halaman dan tindakan yang boleh dilakukan.',
      body: `<label>Admin<select id="permSel">${perm.admins.map((x) => `<option value="${x.id}"${String(x.id) === permSel ? ' selected' : ''}>${esc(x.username)}${x.active ? '' : ' (diblacklist)'}${x.configured ? '' : ' · bawaan'}</option>`).join('')}</select></label>
        <div class="perm-meta">${a.configured ? badge('approved', 'Sudah diatur') : badge('pending', 'Hak bawaan')}
          <span class="badge tone-muted">${permDraft.length} dari ${perm.defs.length} hak</span>
          ${a.updated_at ? `<span class="muted small">Diubah ${esc(a.updated_by || '-')} · ${ago(a.updated_at)}</span>` : ''}</div>
        <div class="perm-presets"><span class="muted small">Paket cepat:</span>${perm.presets.map((p) => `<button type="button" class="ghost sm" data-preset="${p.id}">${esc(p.label)}</button>`).join('')}</div>
        <div class="perm-grid">${groups}</div>
        <div class="row-btns top">
          <button type="button" id="permSave"${same ? ' disabled' : ''}>${icon('check')} Simpan hak akses</button>
          ${same ? '' : '<button type="button" class="ghost" id="permRevert">Batalkan perubahan</button>'}
          ${a.configured ? '<button type="button" class="ghost" id="permReset">Kembalikan ke bawaan</button>' : ''}
        </div>`,
    })}${info}</div>`;
  }
  el.addEventListener('change', (e) => {
    if (e.target.id === 'permSel') { permSel = e.target.value; permDraft = null; renderAccess(); return; }
    const c = e.target.closest('[data-perm]');
    if (c) {
      permDraft = c.checked ? [...new Set([...permDraft, c.dataset.perm])] : permDraft.filter((k) => k !== c.dataset.perm);
      renderAccess();
    }
  });
  el.addEventListener('click', async (e) => {
    const pr = e.target.closest('[data-preset]');
    if (pr) { permDraft = [...perm.presets.find((p) => p.id === pr.dataset.preset).keys]; renderAccess(); return; }
    if (e.target.closest('#permRevert')) { permDraft = null; renderAccess(); return; }
    const sv = e.target.closest('#permSave,#permReset');
    if (!sv) return;
    const reset = sv.id === 'permReset';
    if (reset && !confirm('Kembalikan admin ini ke hak bawaan admin?')) return;
    sv.disabled = true;
    try {
      await api('PUT', `/admin/permissions/${permSel}`, reset ? { reset: true } : { permissions: permDraft });
      toast(reset ? 'Hak akses dikembalikan ke bawaan' : 'Hak akses tersimpan');
      permDraft = null;
      await loadAccess();
    } catch (ex) { toast(ex.message, 'bad'); sv.disabled = false; }
  });

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-sec],[data-back],[data-stab],[data-del],#provAdd,#provSave');
    if (!t) return;
    if (t.dataset.sec) {
      const sec = SECTIONS.find((x) => x.id === t.dataset.sec);
      if (sec.id !== state.sec) { state.sec = sec.id; state.tab = sec.tabs ? sec.tabs[0][0] : sec.id; }
      state.open = true;
      render();
      window.scrollTo(0, 0);
      return;
    }
    if (t.hasAttribute('data-back')) { state.open = false; renderTabs(); window.scrollTo(0, 0); return; }
    if (t.dataset.stab) { state.tab = t.dataset.stab; render(); return; }
    if (t.hasAttribute('data-del')) { state.providers.splice(Number(t.closest('tr').dataset.i), 1); renderProviders(); return; }
    if (t.id === 'provAdd') { state.providers.push({ kind: 'bank', name: '', digits_min: 10, digits_max: 14 }); renderProviders(); $('#provTable tr:last-child input[data-f="name"]').focus(); return; }
    if (t.id === 'provSave') {
      try {
        state.providers = (await api('PUT', '/admin/payout-providers', { items: state.providers })).items.filter((x) => x.kind !== 'usdt');
        renderProviders();
        toast('Daftar bank & e-wallet tersimpan');
      } catch (ex) { toast(ex.message, 'bad'); }
    }
  });
  el.addEventListener('input', (e) => {
    const input = e.target.closest('#provTable [data-f]');
    if (!input) return;
    const p = state.providers[input.closest('tr').dataset.i];
    p[input.dataset.f] = input.type === 'number' ? Number(input.value) : input.value;
  });
  el.addEventListener('change', (e) => {
    const input = e.target.closest('#provTable select[data-f]');
    if (input) state.providers[input.closest('tr').dataset.i].kind = input.value;
  });

  const [s, p] = await Promise.all([api('GET', '/admin/settings'), api('GET', '/admin/payout-providers')]);
  state.settings = s.settings;
  state.providers = p.items.filter((x) => x.kind !== 'usdt');
  render();
  void $$; void num; void rp;
}
