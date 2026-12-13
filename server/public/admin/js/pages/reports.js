// Laporan: ringkasan per rentang tanggal (WIB) dan unduhan Excel.
import { $, $$, api, can, download, esc, icon, modal, modalHead, num, pageHead, pager, panel, rp, stat, table, tabs } from '../lib.js';
import { COUNTRIES } from '../countries.js';

const wibDate = (offsetDays = 0) => new Date(Date.now() + 7 * 3600_000 - offsetDays * 86400_000).toISOString().slice(0, 10);

export default async function reports(el) {
  el.innerHTML = pageHead('Laporan', 'Rekap pengiriman, reward, dan penarikan per tanggal (WIB). Unduh dalam format Excel.',
    `<button id="anaBtn">${icon('check')} Analisa Rate C2</button>`) + `
    <section class="panel"><div class="panel-body">
      <div class="filter-row">
        <label>Dari tanggal <input type="date" id="rFrom" value="${wibDate()}"></label>
        <label>Sampai tanggal <input type="date" id="rTo" value="${wibDate()}"></label>
        <button id="rShow">${icon('search')} Tampilkan</button>
        <div class="quick">
          <button class="ghost sm" data-range="0">Hari ini</button><button class="ghost sm" data-range="1">Kemarin</button>
          <button class="ghost sm" data-range="7">7 hari</button><button class="ghost sm" data-range="30">30 hari</button>
        </div>
      </div>
    </div></section>
    <div id="rStats" class="grid-4"></div>
    <div class="grid-2-1"><div id="rTable"></div><div id="rDl"></div></div>`;

  if (can('data.export')) $('#rDl').innerHTML = panel({
    title: 'Unduh laporan (Excel)', desc: 'Mengikuti rentang tanggal di atas',
    body: `<div class="dl-list">
      <button class="ghost block" data-export="blaster">${icon('users')} Rekap per blaster</button>
      <button class="ghost block" data-export="detail">${icon('send')} Detail pengiriman</button>
      <button class="ghost block" data-export="withdrawals">${icon('wallet')} Penarikan</button>
      <button class="ghost block" data-export="users">${icon('users')} Daftar pengguna (semua)</button></div>
      <p class="hint">Laporan per kampanye: menu Kampanye → ⋯ → Unduh laporan.</p>`,
  });

  async function load() {
    const d = await api('GET', `/admin/reports/summary?from=${$('#rFrom').value}&to=${$('#rTo').value}`);
    const t = d.total;
    const sent = Number(t.sent) || 0;
    $('#rStats').innerHTML = [
      stat({ label: 'Terkirim (centang 1+)', value: num(t.sent), iconName: 'send', tone: 'primary', hint: `${num(t.delivered)} centang 2 · ${num(t.read)} dibaca` }),
      stat({ label: 'Tingkat centang 2', value: sent ? `${Math.round((t.delivered / sent) * 100)}%` : '-', iconName: 'check', tone: 'success', hint: 'Dari pesan terkirim' }),
      stat({ label: 'Kendala', value: num(Number(t.unconfirmed) + Number(t.failed) + Number(t.invalid)), iconName: 'alert', tone: 'warning', hint: `${num(t.unconfirmed)} tanpa centang · ${num(t.invalid)} tidak terdaftar · ${num(t.failed)} gagal` }),
      stat({ label: 'Reward', value: rp(t.reward), iconName: 'coins', tone: 'info', hint: `${rp(t.paid)} penarikan dibayar` }),
    ].join('');
    rows = d.rows;
    rangeLabel = d.from === d.to ? `Tanggal ${d.from}` : `${d.from} s/d ${d.to}`;
    page = 1;
    renderTable();
  }

  // ---------- Analisa rate centang 2 per parameter ----------
  const DIM_TABS = [
    ['wa_ver', 'Versi WhatsApp'], ['wa_app', 'Jenis WhatsApp'], ['brand', 'Merek HP'], ['model', 'Tipe HP'], ['sdk', 'Android SDK'],
    ['build', 'Versi APK'], ['platform', 'HP / PC'], ['mode', 'Mode kirim'], ['speed', 'Kecepatan'], ['content', 'Gambar / teks'],
    ['typing', 'Efek mengetik'], ['contact', 'Simpan kontak'], ['country', 'Negara nomor blast'], ['hour', 'Jam kirim (WIB)'], ['age', 'Umur akun'], ['wa_off', 'WA resmi'],
  ];
  const SPEED = { nekad: 'NEKAD 7-15 dtk', barbar: 'Barbar 15-30 dtk', aman: 'Aman 30-40 dtk', aman_banget: 'Aman Banget 40-60 dtk' };
  const BY_DIAL = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);
  const countryOf = (prefix) => (prefix ? BY_DIAL.find((c) => prefix.startsWith(c.dial)) : null);
  let ana = null;
  let dim = 'wa_ver';
  let sortKey = 'n';
  let sortDir = -1;
  let dlg = null;
  const pct = (a, b) => (Number(b) ? Math.round((Number(a) / Number(b)) * 1000) / 10 : null);
  // Kolom tabel: [kunci urut, judul, nilai untuk diurutkan]
  const COLS = [
    ['key', 'Parameter', (r) => String(r.key ?? '')],
    ['n', 'Pesan', (r) => Number(r.n)],
    ['users', 'Blaster', (r) => Number(r.users)],
    ['sent', 'Terkirim (centang 1+)', (r) => Number(r.sent)],
    ['c2', 'Rate centang 2', (r) => pct(r.delivered, r.sent) ?? -1],
    ['read', 'Dibaca', (r) => pct(r.read, r.sent) ?? -1],
    ['unc', 'Tanpa centang', (r) => pct(r.unconfirmed, r.n) ?? -1],
    ['fail', 'Gagal / tidak terdaftar', (r) => pct(Number(r.failed) + Number(r.invalid), r.n) ?? -1],
  ];

  function openAnalysis() {
    dlg = modal(`${modalHead('Analisa rate centang 2', 'Rate centang 2 per parameter pengiriman (WIB). Klik judul kolom untuk mengurutkan.')}
      <div class="modal-body">
        <div class="filter-row">
          <label>Dari tanggal <input type="date" id="aFrom" value="${$('#rFrom').value}"></label>
          <label>Sampai tanggal <input type="date" id="aTo" value="${$('#rTo').value}"></label>
          <button id="aShow">${icon('search')} Tampilkan</button>
          <div class="quick"><button class="ghost sm" data-arange="0">Hari ini</button><button class="ghost sm" data-arange="1">Kemarin</button>
            <button class="ghost sm" data-arange="7">7 hari</button><button class="ghost sm" data-arange="30">30 hari</button></div>
        </div>
        <div id="rAna"><div class="loading">Memuat...</div></div>
      </div>
      <div class="modal-foot"><button type="button" data-close>Tutup</button></div>`, { xwide: true, onClose: () => { dlg = null; } });
    dlg.addEventListener('click', (e) => {
      const dt = e.target.closest('[data-dim]');
      if (dt && ana) { dim = dt.dataset.dim; renderAnalysis(); return; }
      const so = e.target.closest('[data-sort]');
      if (so && ana) {
        const k = so.dataset.sort;
        if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'key' ? 1 : -1; }
        renderAnalysis();
        return;
      }
      const r = e.target.closest('[data-arange]');
      if (r) {
        const n = Number(r.dataset.arange);
        $('#aFrom', dlg).value = wibDate(n === 1 ? 1 : Math.max(0, n - 1));
        $('#aTo', dlg).value = n === 1 ? wibDate(1) : wibDate();
        $$('[data-arange]', dlg).forEach((b) => b.classList.toggle('active', b === r));
        loadAnalysis();
      }
    });
    $('#aShow', dlg).addEventListener('click', loadAnalysis);
    loadAnalysis();
  }

  async function loadAnalysis() {
    if (!dlg) return;
    try { ana = await api('GET', `/admin/reports/analysis?from=${$('#aFrom', dlg).value}&to=${$('#aTo', dlg).value}`); } catch (ex) {
      $('#rAna', dlg).innerHTML = `<div class="loading error">${esc(ex.message)}</div>`; return;
    }
    renderAnalysis();
  }
  function dimRows() {
    let rows = ana.dims[dim === 'country' ? 'prefix' : dim] || [];
    if (dim === 'country') {
      const m = new Map();
      for (const r of rows) {
        const c = countryOf(r.key);
        const key = c ? `${c.flag} ${c.name} (+${c.dial})` : null;
        const a = m.get(key) || { key, n: 0, sent: 0, delivered: 0, read: 0, unconfirmed: 0, failed: 0, invalid: 0, users: 0 };
        for (const f of ['n', 'sent', 'delivered', 'read', 'unconfirmed', 'failed', 'invalid', 'users']) a[f] += Number(r[f]) || 0;
        m.set(key, a);
      }
      rows = [...m.values()];
    }
    if (dim === 'speed') rows = rows.map((r) => ({ ...r, key: SPEED[r.key] || r.key }));
    const col = COLS.find((c) => c[0] === sortKey) || COLS[1];
    return [...rows].sort((a, b) => {
      const x = col[2](a);
      const y = col[2](b);
      return (typeof x === 'string' ? x.localeCompare(y, 'id', { numeric: true }) : x - y) * sortDir;
    });
  }
  function renderAnalysis() {
    if (!dlg) return;
    const t = ana.total;
    const base = Number(t.sent) ? Number(t.delivered) / Number(t.sent) : 0;
    const fmt = (v) => (v === null ? '-' : `${v}%`);
    const rows = dimRows().map((r) => {
      const c2 = pct(r.delivered, r.sent);
      const small = Number(r.sent) < 30;
      const tone = small || c2 === null ? '' : c2 >= base * 100 + 5 ? 'ok' : c2 <= base * 100 - 5 ? 'bad' : '';
      const label = r.key === null || r.key === undefined ? '<span class="muted">Tidak diketahui</span>' : esc(String(r.key).replace(/^\d\. /, ''));
      return `<tr${small ? ' class="muted"' : ''}><td><b>${label}</b>${small ? ' <span class="muted small">sampel kecil</span>' : ''}</td>
        <td>${num(r.n)}</td><td>${num(r.users)}</td><td>${num(r.sent)} <span class="muted small">${fmt(pct(r.sent, r.n))}</span></td>
        <td><b class="${tone}">${fmt(c2)}</b><div class="bar"><i style="width:${c2 || 0}%"></i></div></td>
        <td>${fmt(pct(r.read, r.sent))}</td><td>${fmt(pct(r.unconfirmed, r.n))}</td><td>${fmt(pct(Number(r.failed) + Number(r.invalid), r.n))}</td></tr>`;
    });
    const heads = COLS.map(([k, label]) => `<button type="button" class="sort-th${sortKey === k ? ' on' : ''}" data-sort="${k}">${label}<span class="arr">${sortKey === k ? (sortDir > 0 ? '▲' : '▼') : '↕'}</span></button>`);
    $('#rAna', dlg).innerHTML = `<p class="muted small">Rata-rata centang 2: <b>${fmt(pct(t.delivered, t.sent))}</b> dari ${num(t.sent)} pesan terkirim · ${num(t.with_ctx)} dari ${num(t.n)} pesan punya data perangkat.
        Hijau = ≥ 5 poin di atas rata-rata, merah = ≥ 5 poin di bawah. Baris abu-abu: kurang dari 30 pesan terkirim (belum bisa disimpulkan).</p>
        ${tabs(DIM_TABS, dim, 'data-dim')}
        ${table(heads, rows, 'Belum ada data di rentang ini', 'ana-tbl')}
        <p class="hint">Rate centang 2 = pesan centang 2 / dibaca dibagi pesan terkirim (centang 1+). Pesan ke nomor pantau tidak dihitung.</p>`;
  }
  $('#anaBtn').addEventListener('click', openAnalysis);

  // Rekap per blaster: 20 baris per halaman.
  const PAGE_SIZE = 20;
  let rows = [];
  let rangeLabel = '';
  let page = 1;
  function renderTable() {
    const slice = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    $('#rTable').innerHTML = panel({
      title: `Rekap per blaster <span class="count">${num(rows.length)}</span>`, desc: rangeLabel,
      body: table(['Blaster', 'Terkirim', 'Centang 2', 'Dibaca', 'Tanpa centang', 'Gagal', 'Tidak terdaftar', 'Reward', 'Dibayar'],
        slice.map((r) => `<tr><td><b>${esc(r.username)}</b></td><td>${num(r.sent)}</td><td>${num(r.delivered)}</td><td>${num(r.read)}</td>
          <td>${num(r.unconfirmed)}</td><td>${num(r.failed)}</td><td>${num(r.invalid)}</td><td>${rp(r.reward)}</td><td>${rp(r.paid)}</td></tr>`),
        'Tidak ada aktivitas di rentang ini', 'm-rows m-rekap') + pager(page, PAGE_SIZE, rows.length, 'data-rpage'),
    });
  }

  el.addEventListener('click', (e) => {
    const pg = e.target.closest('[data-rpage]');
    if (pg && !pg.disabled) { page = Number(pg.dataset.rpage); renderTable(); $('#rTable').scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    const r = e.target.closest('[data-range]');
    const x = e.target.closest('[data-export]');
    if (r) {
      const n = Number(r.dataset.range);
      $('#rFrom').value = wibDate(n === 1 ? 1 : Math.max(0, n - 1));
      $('#rTo').value = n === 1 ? wibDate(1) : wibDate();
      $$('[data-range]').forEach((b) => b.classList.toggle('active', b === r));
      load();
    } else if (x) {
      download({ type: x.dataset.export, from: $('#rFrom').value, to: $('#rTo').value }, x);
    }
  });
  $('#rShow').addEventListener('click', load);
  await load();
}
