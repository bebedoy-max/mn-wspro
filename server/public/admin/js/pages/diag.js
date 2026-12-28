// Diagnosa: rekaman isi layar WhatsApp dari aplikasi blaster saat gagal (tombol kirim tak ada, layar pilih
// kontak, nomor tidak terbaca, dll.). Dipakai untuk menyesuaikan pembacaan layar ketika UI WhatsApp berubah.
import {
  $, $$, api, badge, copyBtn, esc, icon, pageHead, panel, time,
} from '../lib.js';

// Penjelasan singkat tiap jenis catatan (kind) agar mudah dibaca super admin.
const KIND_INFO = {
  send_missing: 'Tombol Kirim tidak ditemukan (chat mungkin tidak terbuka / UI berubah)',
  picker: 'WhatsApp membuka layar "Kirim ke..." (nomor belum tersimpan)',
  blocked: 'WhatsApp dibatasi / logout',
  detect_fail: 'Nomor tidak terbaca otomatis dari Setelan › Profil',
  verify_fail: 'Verifikasi nomor gagal',
  profile_fail: 'Ganti nama/foto profil gagal',
  profile_ok: 'Ganti profil berhasil',
  touched: 'WhatsApp disentuh saat blast',
  wa_hidden: 'WhatsApp tidak tampil saat ditutup penutup',
};

export default async function diag(el, { embedded = false } = {}) {
  const state = { kind: '', q: '', data: null };

  el.innerHTML = (embedded ? '<p class="hint" style="margin:0 0 14px">Rekaman layar WhatsApp blaster saat ada kendala (3 hari terakhir).</p>' : pageHead('Diagnosa', 'Rekaman layar WhatsApp blaster saat ada kendala (3 hari terakhir).'))
    + `<div class="diag-bar"><input id="dq" placeholder="Cari username atau isi layar..." autocomplete="off"></div>
       <div id="dKinds" class="diag-kinds"></div><div id="dList"></div>`;

  const load = async () => {
    $('#dList').innerHTML = '<div class="loading">Memuat...</div>';
    try {
      const qs = new URLSearchParams();
      if (state.kind) qs.set('kind', state.kind);
      if (state.q) qs.set('q', state.q);
      state.data = await api('GET', `/admin/diag${qs.toString() ? `?${qs}` : ''}`);
    } catch (ex) { $('#dList').innerHTML = `<div class="loading error">${esc(ex.message)}</div>`; return; }
    renderKinds();
    renderList();
  };

  function renderKinds() {
    const kinds = state.data.kinds || [];
    const chip = (k, label, n) => `<button type="button" class="chip ${state.kind === k ? 'active' : ''}" data-kind="${esc(k)}">${esc(label)}${n != null ? ` <b>${n}</b>` : ''}</button>`;
    $('#dKinds').innerHTML = chip('', 'Semua', kinds.reduce((a, x) => a + x.n, 0))
      + kinds.map((x) => chip(x.kind, x.kind, x.n)).join('');
  }

  function renderList() {
    const items = state.data.items || [];
    if (!items.length) { $('#dList').innerHTML = '<div class="empty-mini">Tidak ada catatan pada rentang/filter ini. Bagus — berarti tidak ada kendala tercatat.</div>'; return; }
    $('#dList').innerHTML = items.map((d) => panel({
      cls: 'diag-card',
      title: `${esc(d.username)} · <span class="mono">${esc(d.kind)}</span>`,
      desc: `${KIND_INFO[d.kind] || ''}${d.app_version ? ` · APK ${esc(d.app_version)}` : ''} · ${time(d.created_at)}${d.target_id ? ` · target ${d.target_id}` : ''}`,
      actions: copyBtn(d.detail, 'Isi layar disalin'),
      body: `<pre class="diag-dump">${esc(d.detail)}</pre>`,
    })).join('');
  }

  let t;
  $('#dq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); load(); }, 400); });
  $('#dKinds').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b) return;
    state.kind = b.dataset.kind;
    load();
  });

  await load();
}
