// Manajemen penarikan: ringkasan, tab status, pencarian, salin jumlah/nomor, proses atau tolak.
import {
  $, ago, api, badge, confirmBox, copyBtn, download, empty, esc, icon, isSuper, modal, modalHead, num, pageHead, pager, panel,
  promptBox, rp, stat, table, tabs, time, toast,
} from '../lib.js';
import { openUser } from './users.js';

const explorer = (w) => {
  if (!w.txid || w.usdt_network === 'binance') return null;
  if (w.usdt_network === 'bep20') return `https://bscscan.com/tx/${w.txid}`;
  if (w.usdt_network === 'erc20') return `https://etherscan.io/tx/${w.txid}`;
  return `https://tronscan.org/#/transaction/${w.txid}`;
};

export default async function withdrawals(el) {
  const state = { status: 'pending', q: '', page: 1, data: null, period: 'all', from: '', to: '' };
  // Tanggal WIB (YYYY-MM-DD), n hari ke belakang.
  const wib = (n = 0) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
  const PERIODS = [['all', 'Semua'], ['today', 'Hari ini'], ['yesterday', 'Kemarin'], ['7', '7 hari'], ['30', '30 hari'], ['custom', 'Custom']];
  const setPeriod = (k) => {
    state.period = k;
    if (k === 'all') { state.from = ''; state.to = ''; }
    else if (k === 'today') { state.from = wib(); state.to = wib(); }
    else if (k === 'yesterday') { state.from = wib(1); state.to = wib(1); }
    else if (k === '7' || k === '30') { state.from = wib(Number(k) - 1); state.to = wib(); }
    else { state.from = state.from || wib(6); state.to = state.to || wib(); }
  };
  const periodLabel = () => (state.period === 'all' ? 'semua waktu'
    : state.from === state.to ? state.from : `${state.from} s/d ${state.to}`);
  let searchTimer = null;

  el.innerHTML = pageHead('Manajemen Penarikan', 'Tinjau dan proses pengajuan pencairan saldo blaster.', `
    <button class="ghost" id="wReload">${icon('refresh')} Muat ulang</button>
    <button class="ghost" id="wExport">${icon('download')} Unduh</button>`) + '<div class="period-bar" id="wPeriod"></div><div id="wStats" class="grid-3"></div><div id="wPanel"></div>';

  function renderPeriod() {
    $('#wPeriod').innerHTML = `<div class="tabs period-tabs">${PERIODS.map(([k, l]) => `<button type="button" data-period="${k}" class="${state.period === k ? 'active' : ''}">${l}</button>`).join('')}</div>
      ${state.period === 'custom' ? `<div class="period-custom"><input type="date" id="wFrom" value="${state.from}" max="${wib()}"><span>s/d</span>
        <input type="date" id="wTo" value="${state.to}" max="${wib()}"><button class="sm" id="wApply">Terapkan</button></div>` : ''}`;
  }
  $('#wPeriod').addEventListener('click', (e) => {
    const b = e.target.closest('[data-period]');
    if (b) { setPeriod(b.dataset.period); state.page = 1; renderPeriod(); load(); return; }
    if (e.target.closest('#wApply')) {
      const f = $('#wFrom').value; const t = $('#wTo').value;
      if (!f || !t) { toast('Isi tanggal awal dan akhir', 'bad'); return; }
      [state.from, state.to] = f <= t ? [f, t] : [t, f];
      state.page = 1; renderPeriod(); load();
    }
  });
  renderPeriod();

  async function load() {
    const recap = state.status === 'recap';
    const p = new URLSearchParams({ status: recap ? 'approved' : state.status, q: state.q, page: state.page });
    if (state.from) p.set('from', state.from);
    if (state.to) p.set('to', state.to);
    const rq = new URLSearchParams();
    if (state.from) rq.set('from', state.from);
    if (state.to) rq.set('to', state.to);
    [state.data, state.recap] = await Promise.all([
      api('GET', `/admin/withdrawals?${p}`),
      recap ? api('GET', `/admin/withdrawals-recap?${rq}`) : null,
    ]);
    render();
  }

  function render() {
    const { items, total, page, size, summary: s } = state.data;
    $('#wStats').innerHTML = [
      stat({ label: 'Menunggu diproses', value: rp(s.pending_amount), iconName: 'clock', tone: 'warning', hint: `${num(s.pending_count)} pengajuan${state.period === 'all' ? '' : ` · ${periodLabel()}`}` }),
      stat({ label: 'Sudah dibayar', value: rp(s.paid_amount), iconName: 'check', tone: 'success', hint: state.period === 'all' ? `${rp(s.paid_today)} hari ini · ${num(s.paid_count)} pengajuan` : `${num(s.paid_count)} pengajuan · ${periodLabel()}` }),
      stat({ label: 'Ditolak', value: rp(s.rejected_amount), iconName: 'x', tone: 'danger', hint: `${num(s.rejected_count)} pengajuan${state.period === 'all' ? '' : ` · ${periodLabel()}`}` }),
    ].join('');
    const pending = state.status === 'pending';
    const rows = items.map((w) => `<tr data-id="${w.id}">
      <td><div class="who"><div><b class="link" data-user="${w.user_id}">${esc(w.username)}</b>
        <span>${num(w.today_count)}x penarikan hari ini · reward total ${rp(w.earned_total)}</span></div></div></td>
      <td>${w.usdt_network
        ? `<b class="amount">${Number(w.usdt_amount).toFixed(2)} USDT</b> ${copyBtn(Number(w.usdt_amount).toFixed(2), 'Jumlah USDT disalin')}
           <span class="sub">${rp(w.amount)} · kurs ${rp(w.usdt_rate)}${Number(w.fee) ? ` · biaya ${rp(w.fee)}` : ''}</span>`
        : `<b class="amount">${rp(Number(w.amount) - Number(w.fee || 0))}</b> ${copyBtn(Math.round(Number(w.amount) - Number(w.fee || 0)), 'Jumlah transfer disalin')}
           ${Number(w.fee) ? `<span class="sub">diajukan ${rp(w.amount)} · biaya ${rp(w.fee)}</span>` : ''}`}</td>
      <td><div class="dest">${w.usdt_network
        ? `${badge('superadmin', w.usdt_network === 'binance' ? 'Binance Pay' : `USDT ${w.usdt_network.toUpperCase()}`)}
           <span class="mono">${esc(w.account_number)} ${w.status !== 'pending' || w.claimed_by_me ? copyBtn(w.account_number, w.usdt_network === 'binance' ? 'Binance ID disalin' : 'Alamat disalin') : ''}</span>
           ${w.txid ? `<span class="sub">TxID: ${explorer(w) ? `<a href="${explorer(w)}" target="_blank" rel="noopener">${esc(w.txid.slice(0, 18))}...</a>` : esc(w.txid)}</span>` : ''}`
        : `${badge(w.provider_kind === 'ewallet' ? 'standby' : 'admin', w.provider_kind === 'ewallet' ? 'E-wallet' : 'Bank')} <b>${esc(w.method)}</b>
           <span class="mono">${esc(w.account_number)} ${w.status !== 'pending' || w.claimed_by_me ? copyBtn(w.account_number, 'Nomor disalin') : ''}</span>
           ${w.account_name ? `<span class="sub">a.n. ${esc(w.account_name)}</span>` : ''}`}</div></td>
      <td>${time(w.created_at)}<span class="sub">${ago(w.created_at)}</span></td>
      <td>${badge(w.status)}${w.note ? `<span class="sub">${esc(w.note)}</span>` : ''}${w.processed_at ? `<span class="sub">${time(w.processed_at)}</span>` : ''}</td>
      <td class="right">${w.status !== 'pending' ? (w.processed_by_name ? `<span class="sub">oleh ${esc(w.processed_by_name)}</span>` : '')
        : w.claimed_by_me ? `<button class="sm" data-proc>${icon('play')} Proses</button>`
        : w.claimed_by ? `<div class="row-btns"><span class="badge tone-info">Diproses ${esc(w.claimed_by_name || 'admin lain')}</span>${isSuper() ? '<button class="sm ghost" data-force>Lepas paksa</button>' : ''}</div>`
        : `<button class="sm" data-proc>${icon('play')} Proses</button>`}</td>
    </tr>`);
    const TABS = [['pending', 'Menunggu', s.pending_count], ['approved', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua'], ...(isSuper() ? [['recap', 'Rekap admin']] : [])];
    if (state.status === 'recap' && state.recap) { renderRecap(TABS); return; }
    $('#wPanel').innerHTML = panel({
      title: 'Pengajuan penarikan', desc: `${num(total)} pengajuan · ${periodLabel()}${pending ? ' · terlama di atas' : ''} · diperbarui otomatis tiap 10 detik`,
      actions: tabs(TABS, state.status, 'data-wtab'),
      body: `<div class="toolbar"><label class="search">${icon('search')}<input id="wSearch" placeholder="Cari username atau nomor rekening..." value="${esc(state.q)}"></label></div>`
        + table(['Blaster', 'Jumlah', 'Tujuan pencairan', 'Diajukan', 'Status', ''], rows, pending ? 'Tidak ada pengajuan yang menunggu' : 'Tidak ada pengajuan', `m-rows ${pending ? 'm-wd-pending' : 'm-wd-done'}`)
        + pager(page, size, total, 'data-wpage'),
    });
    const input = $('#wSearch');
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { state.q = input.value.trim(); state.page = 1; load(); }, 350);
    });
    if (state.q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  // Rekap per admin (khusus super admin): berapa kali & berapa nominal yang diproses tiap admin.
  const usdtTxt = (n) => `${Number(n || 0).toFixed(2)} USDT`;
  function renderRecap(TABS) {
    const r = state.recap;
    const T = r.totals;
    const rej = (c, a) => (c ? `${num(c)}x · ${rp(a)}` : '—');
    const rows = r.admins.map((a) => {
      const open = state.recapOpen === String(a.admin_id);
      return `<tr><td><b>${esc(a.admin_name)}</b>${a.admin_role ? ` ${badge(a.admin_role)}` : ''}</td>
        <td class="right">${num(a.approved_count)}x</td>
        <td class="right"><b>${rp(a.approved_amount)}</b></td>
        <td class="right">${rp(a.approved_net)}${Number(a.approved_usdt) ? `<span class="sub">${usdtTxt(a.approved_usdt)} via USDT</span>` : ''}</td>
        <td class="right muted">${rej(a.rejected_count, a.rejected_amount)}</td>
        <td>${a.last_at ? time(a.last_at) : '—'}</td>
        <td class="right"><button class="ghost sm" data-recap="${a.admin_id}">${open ? 'Tutup' : 'Rincian'}</button></td></tr>
        ${open ? `<tr class="recap-detail"><td colspan="7"><div class="recap-items">
          <div class="ri ri-head"><span>Waktu</span><span>Blaster</span><span>Metode</span><span>Jumlah</span><span>Biaya</span><span>Status</span></div>
          ${a.items.map((it) => `<div class="ri"><span class="ri-t">${time(it.processed_at)}</span><b>${esc(it.worker)}</b><span>${esc(it.method)}</span>
            <span><b>${rp(it.amount)}</b>${it.usdt_network ? ` <small>${usdtTxt(it.usdt_amount)}</small>` : ''}</span>
            <span class="muted${Number(it.fee) ? '' : ' ri-nofee'}">${Number(it.fee) ? `biaya ${rp(it.fee)}` : '—'}</span>
            <span>${badge(it.status)}${it.note ? ` <small class="muted">${esc(it.note)}</small>` : ''}</span></div>`).join('')}
          ${a.approved_count + a.rejected_count > a.items.length ? `<p class="hint">Menampilkan ${a.items.length} terbaru dari ${num(a.approved_count + a.rejected_count)}.</p>` : ''}</div></td></tr>` : ''}`;
    });
    $('#wPanel').innerHTML = panel({
      title: 'Rekap penarikan per admin',
      desc: `Jumlah & nominal penarikan yang diproses tiap admin · ${periodLabel()} (tanggal diproses, WIB) · hanya terlihat oleh super admin`,
      actions: tabs(TABS, state.status, 'data-wtab'),
      body: r.admins.length ? `<div class="recap-totals">
          <div><span>Diproses</span><b>${num(T.approved_count)}x</b></div>
          <div><span>Total diajukan</span><b>${rp(T.approved_amount)}</b></div>
          <div><span>Total ditransfer</span><b>${rp(T.approved_net)}</b>${T.approved_usdt ? `<small>${usdtTxt(T.approved_usdt)} via USDT</small>` : ''}</div>
          <div><span>Ditolak</span><b>${rej(T.rejected_count, T.rejected_amount)}</b></div></div>`
        + table(['Admin', 'Diproses', 'Total diajukan', 'Total ditransfer', 'Ditolak', 'Terakhir diproses', ''], rows, '', 'recap-table')
        : empty('Belum ada penarikan yang diproses', 'Tidak ada penarikan yang dibayar atau ditolak admin pada periode ini.'),
    });
  }

  el.addEventListener('click', async (e) => {
    const rc = e.target.closest('[data-recap]');
    if (rc) { state.recapOpen = state.recapOpen === rc.dataset.recap ? null : rc.dataset.recap; renderRecap([['pending', 'Menunggu', state.data.summary.pending_count], ['approved', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua'], ['recap', 'Rekap admin']]); return; }
    const t = e.target.closest('[data-wtab],[data-wpage],[data-proc],[data-force],[data-user]');
    if (!t) return;
    if (t.dataset.wtab) { state.status = t.dataset.wtab; state.page = 1; load(); return; }
    if (t.dataset.wpage) { state.page = Number(t.dataset.wpage); load(); return; }
    if (t.dataset.user) { openUser(Number(t.dataset.user), load); return; }
    const id = t.closest('tr').dataset.id;
    const w = state.data.items.find((x) => String(x.id) === id);
    try {
      if (t.hasAttribute('data-force')) {
        if (!(await confirmBox('Lepas paksa?', `Penarikan ${w.username} sedang diproses ${w.claimed_by_name}. Lepas hanya bila admin itu tidak sedang mentransfer, agar tidak terjadi transfer ganda.`, 'Lepas paksa', 'danger'))) return;
        await api('POST', `/admin/withdrawals/${id}/release`);
        toast('Kunci proses dilepas');
        load();
        return;
      }
      // "Proses": server mengunci untuk admin ini dulu; data rekening penuh baru tampil setelah berhasil.
      const r = await api('POST', `/admin/withdrawals/${id}/claim`);
      processDialog({ ...w, ...r.withdrawal, username: w.username, provider_kind: w.provider_kind });
    } catch (ex) { toast(ex.message, 'bad'); load(); }
  });

  /** Pop up proses: data rekening lengkap, Sudah dibayar / Tolak / Lepas. Kunci diperpanjang tiap 45 dtk. */
  function processDialog(w) {
    const usdt = w.usdt_network;
    const onchain = usdt && usdt !== 'binance';
    const amount = usdt ? `${Number(w.usdt_amount).toFixed(2)} USDT` : rp(Number(w.amount) - Number(w.fee || 0));
    const amountCopy = usdt ? Number(w.usdt_amount).toFixed(2) : Math.round(Number(w.amount) - Number(w.fee || 0));
    const d = modal(`${modalHead(`Proses penarikan ${esc(w.username)}`, 'Dikunci untuk Anda: admin lain tidak bisa memproses pengajuan ini.')}
      <div class="modal-body">
        <div class="kv-list">
          <div class="kv"><span>Jumlah transfer</span><b class="amount">${amount} ${copyBtn(amountCopy, 'Jumlah disalin')}</b></div>
          ${usdt ? `<div class="kv"><span>Rincian</span><b>${rp(w.amount)} · kurs ${rp(w.usdt_rate)}${Number(w.fee) ? ` · biaya ${rp(w.fee)}` : ''}</b></div>`
            : Number(w.fee) ? `<div class="kv"><span>Rincian</span><b>diajukan ${rp(w.amount)} · biaya ${rp(w.fee)}</b></div>` : ''}
          <div class="kv"><span>Metode</span><b>${esc(usdt ? (usdt === 'binance' ? 'Binance Pay' : `USDT ${usdt.toUpperCase()}`) : w.method)}</b></div>
          <div class="kv"><span>${usdt === 'binance' ? 'Binance ID' : usdt ? 'Alamat' : 'Nomor'}</span><b class="mono">${esc(w.account_number)} ${copyBtn(w.account_number, 'Disalin')}</b></div>
          ${w.account_name ? `<div class="kv"><span>Atas nama</span><b>${esc(w.account_name)}</b></div>` : ''}
          <div class="kv"><span>Diajukan</span><b>${time(w.created_at)}</b></div>
        </div>
        ${usdt ? `<label>${onchain ? 'TxID transfer (wajib, diverifikasi server)' : 'Order ID Binance (opsional)'}<input data-txid autocomplete="off"></label>` : ''}
        <p class="hint">Transfer dulu, lalu tekan <b>Sudah dibayar</b>. Tekan <b>Cancel</b> (atau tutup pop up) bila batal: pengajuan kembali ke daftar dan bisa diproses admin lain.</p>
        <p class="error" data-err></p>
      </div>
      <div class="modal-foot spread">
        <button type="button" class="ghost" data-release>Cancel</button>
        <div class="row-btns"><button type="button" class="ghost" data-rej>Tolak</button><button type="button" data-paid>${icon('check')} Sudah dibayar</button></div>
      </div>`, { onClose: () => {
      clearInterval(beat);
      // Ditutup tanpa dibayar / ditolak (Cancel, X, ketuk luar): kunci dilepas agar kembali "Proses".
      const rel = done ? Promise.resolve() : api('POST', `/admin/withdrawals/${w.id}/release`).catch(() => {});
      rel.finally(() => load());
    } });
    let done = false;
    const beat = setInterval(() => api('POST', `/admin/withdrawals/${w.id}/touch`).catch((ex) => { $('[data-err]', d).textContent = ex.message; }), 45000);
    const busy = (on) => d.querySelectorAll('.modal-foot button').forEach((b) => { b.disabled = on; });
    $('[data-paid]', d).addEventListener('click', async () => {
      const txid = $('[data-txid]', d)?.value.trim();
      if (onchain && !txid) { $('[data-err]', d).textContent = 'Isi TxID transfer'; return; }
      if (!usdt && !(await confirmBox('Tandai sudah dibayar?', `${w.username}\n${amount} ke ${w.method} ${w.account_number}${w.account_name ? ` a.n. ${w.account_name}` : ''}\n\nPastikan transfer sudah berhasil.`, 'Sudah dibayar'))) return;
      busy(true);
      try {
        await api('POST', `/admin/withdrawals/${w.id}`, { status: 'approved', txid: txid || undefined });
        done = true;
        toast(`Penarikan ${w.username} ditandai dibayar`);
        d.close();
      } catch (ex) { $('[data-err]', d).textContent = ex.message; busy(false); }
    });
    $('[data-rej]', d).addEventListener('click', async () => {
      const note = await promptBox(`Tolak penarikan ${w.username}?`, 'Alasan penolakan (opsional, terlihat oleh blaster)', { okLabel: 'Tolak' });
      if (note === null) return;
      busy(true);
      try {
        await api('POST', `/admin/withdrawals/${w.id}`, { status: 'rejected', note });
        done = true;
        toast('Penarikan ditolak, saldo kembali ke blaster');
        d.close();
      } catch (ex) { $('[data-err]', d).textContent = ex.message; busy(false); }
    });
    $('[data-release]', d).addEventListener('click', () => { toast('Dibatalkan, pengajuan kembali ke daftar'); d.close(); });
  }

  $('#wReload').addEventListener('click', () => load().then(() => toast('Data diperbarui')));
  $('#wExport').addEventListener('click', (e) => {
    // Unduh sesuai periode yang dipilih (Semua = sejak awal sampai hari ini).
    download({ type: 'withdrawals', from: state.from || '2020-01-01', to: state.to || wib() }, e.currentTarget);
  });

  await load();
  // Refresh otomatis: pengajuan baru & yang diproses admin lain langsung terlihat.
  // Dilewati saat pop up terbuka atau kolom cari sedang diketik agar tidak mengganggu.
  const timer = setInterval(() => {
    if (document.querySelector('dialog[open]') || document.activeElement?.id === 'wSearch') return;
    load().catch(() => {});
  }, 10000);
  return () => clearInterval(timer);
}
