// Manajemen penarikan: ringkasan, tab status, pencarian, salin jumlah/nomor, proses atau tolak.
import {
  $, ago, api, badge, can, confirmBox, copyBtn, download, empty, esc, icon, isSuper, modal, modalHead, num, pageHead, pager, panel,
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
  const state = { status: 'pending', q: '', page: 1, data: null, period: 'today', from: '', to: '', rf: null };
  // Tanggal WIB (YYYY-MM-DD), n hari ke belakang.
  const wib = (n = 0) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
  const PERIODS = [['today', 'Hari ini'], ['yesterday', 'Kemarin'], ['7', '7 hari'], ['30', '30 hari'], ['custom', 'Custom']];
  const setPeriod = (k) => {
    state.period = k;
    if (k === 'today') { state.from = wib(); state.to = wib(); }
    else if (k === 'yesterday') { state.from = wib(1); state.to = wib(1); }
    else if (k === '7' || k === '30') { state.from = wib(Number(k) - 1); state.to = wib(); }
    else { state.from = state.from || wib(6); state.to = state.to || wib(); }
  };
  const periodLabel = () => (state.period === 'today' ? 'hari ini' : state.period === 'yesterday' ? 'kemarin'
    : state.from === state.to ? state.from : `${state.from} s/d ${state.to}`);
  setPeriod('today');
  let searchTimer = null;

  el.innerHTML = pageHead('Manajemen Penarikan', 'Tinjau dan proses pengajuan pencairan saldo blaster.', `
    <button class="ghost" id="wReload">${icon('refresh')} Muat ulang</button>
    ${can('data.export') ? `<button class="ghost" id="wExport">${icon('download')} Unduh</button>` : ''}`) + '<div class="period-bar" id="wPeriod"></div><div id="wStats" class="grid-3"></div><div id="wPanel"></div>';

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
    const rq = recapQuery();
    [state.data, state.recap] = await Promise.all([
      api('GET', `/admin/withdrawals?${p}`),
      recap ? api('GET', `/admin/withdrawals-recap?${rq}`) : null,
    ]);
    render();
  }

  function render() {
    $('#wPeriod').hidden = state.status === 'recap';
    const { items, total, page, size, summary: s } = state.data;
    $('#wStats').innerHTML = [
      stat({ label: 'Menunggu diproses', value: rp(s.pending_amount), iconName: 'clock', tone: 'warning', hint: `${num(s.pending_count)} pengajuan · semua tanggal` }),
      stat({ label: 'Sudah dibayar', value: rp(s.paid_amount), iconName: 'check', tone: 'success', hint: `${num(s.paid_count)} pengajuan · ${periodLabel()}` }),
      stat({ label: 'Ditolak', value: rp(s.rejected_amount), iconName: 'x', tone: 'danger', hint: `${num(s.rejected_count)} pengajuan · ${periodLabel()}` }),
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
        : !can('wd.process') ? (w.claimed_by ? `<span class="badge tone-info">Diproses ${esc(w.claimed_by_name || 'admin lain')}</span>` : '<span class="muted small">Menunggu</span>')
        : w.claimed_by_me ? `<button class="sm" data-proc>${icon('play')} Proses</button>`
        : w.claimed_by ? `<div class="row-btns"><span class="badge tone-info">Diproses ${esc(w.claimed_by_name || 'admin lain')}</span>${isSuper() ? '<button class="sm ghost" data-force>Lepas paksa</button>' : ''}</div>`
        : `<button class="sm" data-proc>${icon('play')} Proses</button>`}</td>
    </tr>`);
    const TABS = [['pending', 'Menunggu', s.pending_count], ['approved', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua'], ...(can('wd.recap') ? [['recap', 'Rekap admin']] : [])];
    state.TABS = TABS;
    if (state.status === 'recap' && state.recap) { renderRecap(); return; }
    $('#wPanel').innerHTML = panel({
      title: 'Pengajuan penarikan', desc: `${num(total)} pengajuan · ${pending ? 'semua tanggal · terlama di atas' : periodLabel()} · diperbarui otomatis tiap 10 detik`,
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

  // ---------- Rekap per admin: per jam, orang dilayani, nominal, dana dari owner & selisih ----------
  const usdtTxt = (n) => `${Number(n || 0).toFixed(2)} USDT`;
  // Filter rekap: waktu mulai (tanggal + jam) s/d waktu selesai (tanggal + jam), WIB. Menit selesai ikut dihitung.
  const SHIFTS = [['00:00', '23:59', 'Seharian'], ['08:00', '15:59', 'Pagi 08–16'], ['16:00', '23:59', 'Sore 16–24'], ['00:00', '07:59', 'Malam 00–08']];
  const nowHM = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(11, 16);
  // Bawaan saat menu dibuka: hari ini 00:00 s/d hari ini jam sekarang (WIB).
  const recapDefaults = (admin = '') => ({ sd: wib(), st: '00:00', ed: wib(), et: nowHM(), daily: false, admin });
  const syncDates = () => {
    const rf = state.rf;
    state.from = rf.sd; state.to = rf.ed;
    state.period = rf.sd === wib() && rf.ed === wib() ? 'today' : rf.sd === wib(1) && rf.ed === wib(1) ? 'yesterday' : 'custom';
  };
  function recapQuery() {
    const rf = state.rf || (state.rf = recapDefaults());
    const q = new URLSearchParams();
    if (rf.daily) {
      q.set('from', rf.sd); q.set('to', rf.ed);
      q.set('daily', '1'); q.set('tf', rf.st); q.set('tt', rf.et);
    } else {
      q.set('from', `${rf.sd}T${rf.st}`); q.set('to', `${rf.ed}T${rf.et}`);
    }
    if (rf.admin) q.set('admin', rf.admin);
    return q;
  }
  const fmtD = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const recapLabel = () => {
    const rf = state.rf;
    if (rf.daily) return `${fmtD(rf.sd)} – ${fmtD(rf.ed)} · jam ${rf.st}–${rf.et} setiap hari`;
    if (rf.sd === rf.ed) return `${fmtD(rf.sd)} · ${rf.st}–${rf.et}`;
    return `${fmtD(rf.sd)} ${rf.st} s/d ${fmtD(rf.ed)} ${rf.et}`;
  };
  function wrongRange(start, end) {
    const d = modal(`${modalHead(`${icon('alert')} Pilihan tanggal & jam salah`)}
      <div class="modal-body"><p>Waktu mulai harus lebih awal dari waktu selesai.</p>
        <div class="rf-bad"><div><span>Mulai</span><b>${esc(start)}</b></div><div><span>Selesai</span><b>${esc(end)}</b></div></div>
        <p class="hint">Pilihan dikembalikan ke rentang sebelumnya.</p></div>
      <div class="modal-foot"><button type="button" data-close>Mengerti</button></div>`);
    $('[data-close]', d).focus();
  }

  const diffTxt = (d) => (Math.abs(d) < 1 ? `<b class="ok">Pas ${rp(0)}</b>` : d > 0 ? `<b class="warnc">+${rp(d)}</b><span class="sub">sisa dana di admin</span>`
    : `<b class="bad">−${rp(-d)}</b><span class="sub">admin menalangi</span>`);
  const hm = (t) => (t ? new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }) : '—');
  const dur = (m) => (m === null || m === undefined ? '—' : m < 60 ? `${m} mnt` : `${Math.floor(m / 60)} j ${m % 60} mnt`);

  function recapDetail(a) {
    const max = Math.max(1, ...a.hours.map((h) => Number(h.net)));
    const multiDay = new Set(a.hours.map((h) => h.hour.slice(0, 10))).size > 1;
    const hourRows = a.hours.map((h) => `<tr><td class="mono">${multiDay ? `${h.hour.slice(5, 10)} ` : ''}${h.hour.slice(11, 13)}:00–${String((Number(h.hour.slice(11, 13)) + 1) % 24).padStart(2, '0')}:00</td>
      <td class="right">${num(h.users)} orang</td><td class="right">${num(h.approved_count)}x</td><td class="right"><b>${rp(h.net)}</b></td>
      <td class="right muted">${h.rejected_count ? `${num(h.rejected_count)}x` : '—'}</td>
      <td class="hbar"><i style="width:${(Number(h.net) / max) * 100}%"></i></td></tr>`);
    const fundRows = a.funds.map((f) => `<tr><td>${time(f.funded_at)}</td><td class="right"><b class="${Number(f.amount) < 0 ? 'bad' : ''}">${rp(f.amount)}</b></td>
      <td>${esc(f.note || '')}</td><td class="muted small">${esc(f.created_by || '')}</td>
      <td class="right">${isSuper() ? `<button class="icon-btn" data-fund-del="${f.id}" title="Hapus">${icon('x')}</button>` : ''}</td></tr>`);
    return `<div class="recap-x">
      <div class="recap-x-sum">
        <div><span>Bank & e-wallet</span><b>${rp(a.approved_net_idr)}</b></div>
        <div><span>USDT / Binance</span><b>${rp(a.approved_net_usdt_rp)}</b>${Number(a.approved_usdt) ? `<small>${usdtTxt(a.approved_usdt)}</small>` : ''}</div>
        <div><span>Dana masuk periode ini</span><b>${rp(a.funds_in)}</b><small>${num(a.funds_count)}x transfer dari owner</small></div>
        <div><span>Sisa dana berjalan</span>${diffTxt(a.cum_diff)}<small>total dana ${rp(a.cum_funds)} − total dibayar ${rp(a.cum_paid)} s/d akhir periode</small></div>
      </div>
      <div class="grid-2">
        <div><h4>Per jam (WIB)</h4>${table(['Jam', 'Orang', 'Dibayar', 'Ditransfer', 'Ditolak', ''], hourRows, 'Tidak ada', 'compact')}</div>
        <div><div class="h4row"><h4>Dana dari owner</h4>${isSuper() ? `<button class="sm" data-fund-add="${a.admin_id}">${icon('plus')} Input dana</button>` : ''}</div>
          ${table(['Waktu', 'Nominal', 'Catatan', 'Oleh', ''], fundRows, 'Belum ada dana yang dicatat di periode ini', 'compact')}</div>
      </div>
      <h4>Rincian penarikan</h4>
      <div class="recap-items">
        <div class="ri ri-head"><span>Diproses</span><span>Blaster</span><span>Metode</span><span>Jumlah</span><span>Ditransfer</span><span>Status</span></div>
        ${a.items.map((it) => `<div class="ri"><span class="ri-t">${time(it.processed_at)}<small class="muted"> · tunggu ${dur(Math.round((new Date(it.processed_at) - new Date(it.created_at)) / 60000))}</small></span><b>${esc(it.worker)}</b><span>${esc(it.method)}</span>
          <span><b>${rp(it.amount)}</b>${it.usdt_network ? ` <small>${usdtTxt(it.usdt_amount)}</small>` : ''}</span>
          <span class="muted">${it.status === 'approved' ? rp(Number(it.amount) - Number(it.fee || 0)) : '—'}</span>
          <span>${badge(it.status)}${it.note ? ` <small class="muted">${esc(it.note)}</small>` : ''}</span></div>`).join('') || '<p class="muted small">Tidak ada</p>'}
        ${a.approved_count + a.rejected_count > a.items.length ? `<p class="hint">Menampilkan ${a.items.length} terbaru dari ${num(a.approved_count + a.rejected_count)}.</p>` : ''}
      </div></div>`;
  }

  function renderRecap() {
    const r = state.recap;
    const T = r.totals;
    const rf = state.rf;
    const rows = r.admins.map((a) => {
      const open = state.recapOpen === String(a.admin_id);
      return `<tr class="${open ? 'open' : ''}"><td><b>${esc(a.admin_name)}</b>${a.admin_role ? ` ${badge(a.admin_role)}` : ''}</td>
        <td class="right"><b>${num(a.served_users)}</b> orang</td>
        <td class="right">${num(a.approved_count)}x</td>
        <td class="right"><b>${rp(a.approved_net)}</b><span class="sub">diajukan ${rp(a.approved_amount)}</span></td>
        <td class="right muted">${a.rejected_count ? `${num(a.rejected_count)}x · ${rp(a.rejected_amount)}` : '—'}</td>
        <td>${a.first_at ? `${hm(a.first_at)}–${hm(a.last_at)}` : '—'}<span class="sub">tunggu rata-rata ${dur(a.avg_wait_min)}</span></td>
        <td class="right">${a.funds_in ? rp(a.funds_in) : '<span class="muted">—</span>'}</td>
        <td class="right">${a.funds_in ? diffTxt(a.diff) : '<span class="muted">—</span>'}</td>
        <td class="right"><button class="ghost sm" data-recap="${a.admin_id}">${open ? 'Tutup' : 'Rincian'}</button></td></tr>
        ${open ? `<tr class="recap-detail"><td colspan="9">${recapDetail(a)}</td></tr>` : ''}`;
    });
    const today = wib();
    const DQ = [['today', 'Hari ini'], ['yesterday', 'Kemarin'], ['7', '7 hari'], ['30', '30 hari']];
    const dt = (k, label, d, t) => `<div class="rf-field"><span>${icon(k === 's' ? 'play' : 'check')} ${label}</span>
      <div class="rf-range"><input type="date" id="rf${k}d" value="${d}" max="${today}"><i></i><input type="time" id="rf${k}t" value="${t}"></div></div>`;
    const filter = `<div class="rf">
      <div class="rf-row rf-main">
        ${dt('s', 'Mulai', rf.sd, rf.st)}
        <span class="rf-arrow">${icon('chevron')}</span>
        ${dt('e', 'Selesai', rf.ed, rf.et)}
        <div class="rf-field rf-admin"><span>${icon('users')} Admin</span>
          <select id="rfAdmin"><option value="">Semua admin</option>${r.staff.map((x) => `<option value="${x.id}"${String(x.id) === rf.admin ? ' selected' : ''}>${esc(x.username)}</option>`).join('')}</select></div>
        <label class="rf-toggle" title="Contoh: 1-7 Des, hanya jam 08:00–15:59 di setiap harinya">
          <span class="switch"><input type="checkbox" id="rfDaily"${rf.daily ? ' checked' : ''}><i></i></span><span>Jam sama<br>setiap hari</span></label>
      </div>
      <div class="rf-row rf-chips">
        <div class="rf-seg">${DQ.map(([k, l]) => `<button type="button" data-rdate="${k}" class="${rf.q === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        <div class="rf-seg">${SHIFTS.map(([f, t, l]) => `<button type="button" data-shift="${f}|${t}" class="${rf.st === f && rf.et === t ? 'active' : ''}">${l}</button>`).join('')}</div>
        ${isSuper() ? `<button type="button" class="sm rf-fund" data-fund-add="">${icon('plus')} Input dana ke admin</button>` : ''}
      </div></div>`;
    $('#wPanel').innerHTML = panel({
      title: 'Rekap penarikan per admin',
      desc: `${recapLabel()} (waktu diproses, WIB) · selisih = dana dari owner − yang ditransfer admin ke blaster`,
      actions: tabs(state.TABS, state.status, 'data-wtab'),
      body: `${filter}<div class="recap-totals six">
          <div><span>Orang dilayani</span><b>${num(T.served_users)}</b></div>
          <div><span>Penarikan dibayar</span><b>${num(T.approved_count)}x</b></div>
          <div><span>Total ditransfer</span><b>${rp(T.approved_net)}</b>${T.approved_usdt ? `<small>${usdtTxt(T.approved_usdt)} via USDT</small>` : ''}</div>
          <div><span>Ditolak</span><b>${T.rejected_count ? `${num(T.rejected_count)}x · ${rp(T.rejected_amount)}` : '—'}</b></div>
          <div><span>Dana dari owner</span><b>${rp(T.funds_in)}</b></div>
          <div><span>Selisih</span>${T.funds_in ? diffTxt(T.diff) : '<b class="muted">—</b>'}</div></div>`
        + (r.admins.length ? table(['Admin', 'Dilayani', 'Dibayar', 'Total ditransfer', 'Ditolak', 'Jam aktif', 'Dana masuk', 'Selisih', ''], rows, '', 'recap-table')
          : empty('Belum ada penarikan yang diproses', 'Tidak ada penarikan yang dibayar / ditolak atau dana yang dicatat pada rentang ini.')),
    });
  }

  function fundDialog(adminId) {
    const now = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 16);
    const d = modal(`${modalHead('Input dana ke admin', 'Catat dana yang Anda transfer ke admin penarikan. Dipakai untuk menghitung selisih dengan yang sudah dibayarkan ke blaster.')}
      <form class="modal-body" data-f>
        <label>Admin penerima<select name="admin_id" required>${state.recap.staff.map((x) => `<option value="${x.id}"${String(x.id) === String(adminId) ? ' selected' : ''}>${esc(x.username)}</option>`).join('')}</select></label>
        <label>Nominal (Rp)<input name="amount" type="number" step="1" required placeholder="mis. 5000000"><span class="hint">Isi negatif bila dana ditarik kembali dari admin.</span></label>
        <label>Waktu transfer (WIB)<input name="funded_at" type="datetime-local" value="${now}" required></label>
        <label>Catatan (opsional)<input name="note" maxlength="200" placeholder="mis. Modal shift pagi, via BCA"></label>
        <p class="error" data-err></p>
      </form>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="button" data-save>${icon('check')} Simpan</button></div>`);
    $('[data-save]', d).addEventListener('click', async () => {
      const f = $('[data-f]', d);
      try {
        await api('POST', '/admin/admin-funds', { admin_id: Number(f.admin_id.value), amount: Number(f.amount.value), funded_at: f.funded_at.value, note: f.note.value });
        toast('Dana tercatat');
        d.close();
        load();
      } catch (ex) { $('[data-err]', d).textContent = ex.message; }
    });
  }

  // Filter rekap langsung diterapkan saat diubah. Mulai > selesai: pop up peringatan, filter tidak berubah.
  function applyRecap(next) {
    const a = `${next.sd} ${next.st}`;
    const b = `${next.ed} ${next.et}`;
    const bad = next.daily ? next.sd > next.ed : a > b;
    if (bad) { wrongRange(`${fmtD(next.sd)} ${next.st}`, `${fmtD(next.ed)} ${next.et}`); renderRecap(); return; }
    state.rf = next;
    syncDates();
    renderPeriod();
    load();
  }
  el.addEventListener('change', (e) => {
    if (!e.target.closest('.rf')) return;
    const v = (id) => $(`#${id}`).value;
    if (!v('rfsd') || !v('rfed') || !v('rfst') || !v('rfet')) return;
    applyRecap({ sd: v('rfsd'), st: v('rfst'), ed: v('rfed'), et: v('rfet'), daily: $('#rfDaily').checked, admin: v('rfAdmin') });
  });
  el.addEventListener('click', async (e) => {
    const sh = e.target.closest('[data-shift]');
    if (sh) { const [st, et] = sh.dataset.shift.split('|'); applyRecap({ ...state.rf, st, et, q: state.rf.q }); return; }
    const rd = e.target.closest('[data-rdate]');
    if (rd) {
      const k = rd.dataset.rdate;
      const base = { daily: state.rf.daily, admin: state.rf.admin, q: k };
      if (k === 'today') applyRecap({ ...base, sd: wib(), st: '00:00', ed: wib(), et: nowHM() });
      else if (k === 'yesterday') applyRecap({ ...base, sd: wib(1), st: '00:00', ed: wib(1), et: '23:59' });
      else applyRecap({ ...base, sd: wib(Number(k) - 1), st: '00:00', ed: wib(), et: nowHM() });
      return;
    }
    const fa = e.target.closest('[data-fund-add]');
    if (fa) { fundDialog(fa.dataset.fundAdd); return; }
    const fd = e.target.closest('[data-fund-del]');
    if (fd) {
      if (!(await confirmBox('Hapus catatan dana?', 'Catatan dana ini dihapus dari perhitungan selisih.', 'Hapus', 'danger'))) return;
      try { await api('DELETE', `/admin/admin-funds/${fd.dataset.fundDel}`); toast('Catatan dana dihapus'); load(); } catch (ex) { toast(ex.message, 'bad'); }
    }
  });

  el.addEventListener('click', async (e) => {
    const rc = e.target.closest('[data-recap]');
    if (rc) { state.recapOpen = state.recapOpen === rc.dataset.recap ? null : rc.dataset.recap; renderRecap(); return; }
    const t = e.target.closest('[data-wtab],[data-wpage],[data-proc],[data-force],[data-user]');
    if (!t) return;
    if (t.dataset.wtab) {
      // Rekap admin punya filter tanggal sendiri; dibuka selalu mulai dari hari ini.
      if (t.dataset.wtab === 'recap' && state.status !== 'recap') { state.rf = { ...recapDefaults(state.rf?.admin), q: 'today' }; syncDates(); renderPeriod(); }
      state.status = t.dataset.wtab; state.page = 1; load(); return;
    }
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
  $('#wExport')?.addEventListener('click', (e) => {
    // Unduh sesuai periode yang dipilih.
    download({ type: 'withdrawals', from: state.from, to: state.to }, e.currentTarget);
  });

  await load();
  // Refresh otomatis: pengajuan baru & yang diproses admin lain langsung terlihat.
  // Dilewati saat pop up terbuka atau kolom cari sedang diketik agar tidak mengganggu.
  const timer = setInterval(() => {
    if (document.querySelector('dialog[open]') || document.activeElement?.id === 'wSearch' || document.activeElement?.closest?.('.rf')) return;
    load().catch(() => {});
  }, 10000);
  return () => clearInterval(timer);
}
