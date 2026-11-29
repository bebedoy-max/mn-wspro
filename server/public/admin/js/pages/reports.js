// Laporan: ringkasan per rentang tanggal (WIB) dan unduhan Excel.
import { $, $$, api, download, esc, icon, num, pageHead, pager, panel, rp, stat, table } from '../lib.js';

const wibDate = (offsetDays = 0) => new Date(Date.now() + 7 * 3600_000 - offsetDays * 86400_000).toISOString().slice(0, 10);

export default async function reports(el) {
  el.innerHTML = pageHead('Laporan', 'Rekap pengiriman, reward, dan penarikan per tanggal (WIB). Unduh dalam format Excel.') + `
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

  $('#rDl').innerHTML = panel({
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
