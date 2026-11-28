// Pengaturan (super admin), dibagi per tab: Pengiriman, Reward & Penarikan, Aplikasi (APK), Akun.
import {
  $, $$, api, badge, esc, icon, num, pageHead, panel, rp, tabs, time, toast,
} from '../lib.js';

const mb = (n) => `${(Number(n || 0) / 1048576).toFixed(1)} MB`;

export default async function settings(el) {
  const state = { tab: 'send', settings: null, providers: [] };
  el.innerHTML = pageHead('Pengaturan', 'Khusus super admin. Perubahan langsung berlaku untuk semua blaster.') + '<div id="sTabs"></div><div id="sBody"></div>';

  const field = (name, label, attrs = '', hint = '') => `<label>${label}<input name="${name}" ${attrs}>${hint ? `<span class="hint">${hint}</span>` : ''}</label>`;

  function renderTabs() {
    $('#sTabs').innerHTML = tabs([['send', 'Pengiriman'], ['money', 'Reward & Penarikan'], ['apk', 'Aplikasi (APK)'], ['account', 'Akun & pendaftaran']], state.tab, 'data-stab');
  }

  function render() {
    renderTabs();
    const save = `<div class="save-bar"><button type="submit">${icon('check')} Simpan pengaturan</button><span class="ok" data-ok></span><span class="error" data-err></span></div>`;
    if (state.tab === 'send') {
      $('#sBody').innerHTML = `<form id="sForm"><div class="grid-2">
        ${panel({ title: 'Jarak kirim', desc: 'Aplikasi menunggu waktu acak di antara dua angka ini setelah setiap pesan. Minimal 15 detik, ditegakkan juga oleh server.',
          body: `<div class="form-2">${field('delay_min', 'Minimal (detik)', 'type="number" min="15"')}${field('delay_max', 'Maksimal (detik)', 'type="number" min="15"')}</div>` })}
        ${panel({ title: 'Antrean & keamanan', desc: 'Pengaturan nomor yang diklaim dan perlindungan akun WhatsApp blaster.',
          body: `<div class="form-2">${field('claim_timeout_sec', 'Batas klaim (detik)', 'type="number" min="60"', 'Nomor kembali ke antrean bila tidak dilaporkan')}
            ${field('max_attempts', 'Maks percobaan per nomor', 'type="number" min="1" max="10"')}</div>
            ${field('max_unconfirmed_streak', 'Berhenti otomatis setelah N pesan tanpa centang beruntun', 'type="number" min="1"')}` })}
      </div>${save}</form>`;
    } else if (state.tab === 'money') {
      $('#sBody').innerHTML = `<form id="sForm"><div class="grid-2">
        ${panel({ title: 'Reward', desc: 'Berlaku untuk semua kampanye; tidak perlu diisi lagi saat membuat kampanye.',
          body: `${field('reward_per_message', 'Harga per pesan (Rp)', 'type="number" min="0" step="1"', 'Reward yang masuk ke saldo blaster untuk setiap pesan yang berhasil')}
            <label>Reward diberikan saat<select name="reward_on"><option value="sent">Centang 1 (terkirim)</option>
            <option value="delivered">Centang 2 (diterima)</option><option value="read">Centang biru (dibaca)</option></select></label>
            ${field('min_withdraw', 'Minimal penarikan (Rp)', 'type="number" min="0"')}${save}` })}
        <div>${panel({ title: 'Bank & e-wallet penarikan', desc: 'Pilihan di aplikasi saat blaster mengisi rekening; nomor dicek sesuai digit min/maks.',
          body: '<div id="provTable" class="prov-scroll"></div><div class="row-btns top"><button type="button" class="ghost sm" id="provAdd">' + icon('plus') + ' Tambah</button><button type="button" class="sm" id="provSave">Simpan daftar</button></div>' })}</div>
      </div></form>`;
      renderProviders();
    } else if (state.tab === 'apk') {
      $('#sBody').innerHTML = `<div class="grid-2"><div id="apkPanel"></div>${panel({ title: 'Cara update blaster',
        body: `<ol class="steps"><li>Setiap perbaikan, GitHub Actions membuat APK baru (nomor build naik otomatis).</li>
          <li>Unduh APK dari Actions, lalu unggah di sini.</li>
          <li>Blaster mendapat notifikasi <b>Update tersedia</b> (dicek tiap 30 menit, saat aplikasi dibuka, dan saat blast).</li>
          <li>Blaster tekan <b>Update sekarang</b> → APK terunduh → <b>Instal</b>. Tanpa uninstall, akun & saldo aman.</li>
          <li>Centang <b>Update wajib</b> bila versi lama harus berhenti dipakai (START dikunci).</li></ol>
          <p class="hint">Link unduh tetap untuk blaster baru: <a href="/apk" target="_blank" rel="noopener">${location.origin}/apk</a></p>` })}</div>`;
      loadApk();
      return;
    } else {
      $('#sBody').innerHTML = `<form id="sForm"><div class="grid-2">
        ${panel({ title: 'Pendaftaran', body: `<label class="check"><input name="allow_register" type="checkbox"> Izinkan blaster mendaftar sendiri dari aplikasi</label>
          <p class="hint">Bila dimatikan, akun blaster hanya bisa dibuat admin dari menu Pengguna.</p>` })}
        ${panel({ title: 'Nomor target', body: field('default_country', 'Kode negara bawaan', '', '0812... otomatis menjadi 62812... saat nomor diimpor') })}
      </div>${save}</form>`;
    }
    fillForm();
  }

  function fillForm() {
    const f = $('#sForm');
    if (!f) return;
    for (const [k, v] of Object.entries(state.settings)) {
      const input = f.elements[k];
      if (!input) continue;
      if (input.type === 'checkbox') input.checked = !!v; else input.value = v;
    }
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {};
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

  async function loadApk() {
    const { release: r } = await api('GET', '/admin/app-release');
    $('#apkPanel').innerHTML = panel({
      title: 'Aplikasi (APK) blaster',
      desc: r ? `Versi aktif <b>${esc(r.version_name)}</b> (build ${r.version_code}) · ${mb(r.size)} · diunggah ${time(r.created_at)} ${r.force_update ? badge('failed', 'Wajib') : ''}` : 'Belum ada APK yang diunggah.',
      body: `<label>File APK <input type="file" id="apkFile" accept=".apk,application/vnd.android.package-archive"></label>
        <label>Apa yang baru (opsional, satu poin per baris)<textarea id="apkNotes" rows="3" maxlength="2000">${esc(r?.notes || '')}</textarea></label>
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

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-stab],[data-del],#provAdd,#provSave');
    if (!t) return;
    if (t.dataset.stab) { state.tab = t.dataset.stab; render(); return; }
    if (t.hasAttribute('data-del')) { state.providers.splice(Number(t.closest('tr').dataset.i), 1); renderProviders(); return; }
    if (t.id === 'provAdd') { state.providers.push({ kind: 'bank', name: '', digits_min: 10, digits_max: 14 }); renderProviders(); $('#provTable tr:last-child input[data-f="name"]').focus(); return; }
    if (t.id === 'provSave') {
      try {
        state.providers = (await api('PUT', '/admin/payout-providers', { items: state.providers })).items;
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
  state.providers = p.items;
  render();
  void $$; void num; void rp;
}
