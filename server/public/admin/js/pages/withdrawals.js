// Manajemen penarikan: ringkasan, tab status, pencarian, salin jumlah/nomor, proses atau tolak.
import {
  $, ago, api, badge, confirmBox, copyBtn, download, esc, icon, modal, modalHead, num, pageHead, pager, panel,
  promptBox, rp, stat, table, tabs, time, toast,
} from '../lib.js';
import { openUser } from './users.js';

export default async function withdrawals(el) {
  const state = { status: 'pending', q: '', page: 1, data: null };
  let searchTimer = null;

  el.innerHTML = pageHead('Manajemen Penarikan', 'Tinjau dan proses pengajuan pencairan saldo blaster.', `
    <button class="ghost" id="wReload">${icon('refresh')} Muat ulang</button>
    <button class="ghost" id="wExport">${icon('download')} Unduh hari ini</button>`) + '<div id="wStats" class="grid-3"></div><div id="wPanel"></div>';

  async function load() {
    const p = new URLSearchParams({ status: state.status, q: state.q, page: state.page });
    state.data = await api('GET', `/admin/withdrawals?${p}`);
    render();
  }

  function render() {
    const { items, total, page, size, summary: s } = state.data;
    $('#wStats').innerHTML = [
      stat({ label: 'Menunggu diproses', value: rp(s.pending_amount), iconName: 'clock', tone: 'warning', hint: `${num(s.pending_count)} pengajuan` }),
      stat({ label: 'Sudah dibayar', value: rp(s.paid_amount), iconName: 'check', tone: 'success', hint: `${rp(s.paid_today)} hari ini · ${num(s.paid_count)} pengajuan` }),
      stat({ label: 'Ditolak', value: rp(s.rejected_amount), iconName: 'x', tone: 'danger', hint: `${num(s.rejected_count)} pengajuan` }),
    ].join('');
    const pending = state.status === 'pending';
    const rows = items.map((w) => `<tr data-id="${w.id}">
      <td><div class="who"><div><b class="link" data-user="${w.user_id}">${esc(w.username)}</b>
        <span>${num(w.today_count)}x penarikan hari ini · reward total ${rp(w.earned_total)}</span></div></div></td>
      <td><b class="amount">${rp(w.amount)}</b> ${copyBtn(Math.round(w.amount), 'Jumlah disalin')}</td>
      <td><div class="dest">${badge(w.provider_kind === 'ewallet' ? 'standby' : 'admin', w.provider_kind === 'ewallet' ? 'E-wallet' : 'Bank')} <b>${esc(w.method)}</b>
        <span class="mono">${esc(w.account_number)} ${copyBtn(w.account_number, 'Nomor disalin')}</span>
        ${w.account_name ? `<span class="sub">a.n. ${esc(w.account_name)}</span>` : ''}</div></td>
      <td>${time(w.created_at)}<span class="sub">${ago(w.created_at)}</span></td>
      <td>${badge(w.status)}${w.note ? `<span class="sub">${esc(w.note)}</span>` : ''}${w.processed_at ? `<span class="sub">${time(w.processed_at)}</span>` : ''}</td>
      <td class="right">${pending ? `<div class="row-btns"><button class="sm" data-pay>${icon('check')} Sudah dibayar</button><button class="sm ghost" data-reject>Tolak</button></div>` : ''}</td>
    </tr>`);
    $('#wPanel').innerHTML = panel({
      title: 'Pengajuan penarikan', desc: `${num(total)} pengajuan${pending ? ' · terlama di atas' : ''}`,
      actions: tabs([['pending', 'Menunggu', s.pending_count], ['approved', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua']], state.status, 'data-wtab'),
      body: `<div class="toolbar"><label class="search">${icon('search')}<input id="wSearch" placeholder="Cari username atau nomor rekening..." value="${esc(state.q)}"></label></div>`
        + table(['Blaster', 'Jumlah', 'Tujuan pencairan', 'Diajukan', 'Status', ''], rows, pending ? 'Tidak ada pengajuan yang menunggu' : 'Tidak ada pengajuan')
        + pager(page, size, total, 'data-wpage'),
    });
    const input = $('#wSearch');
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { state.q = input.value.trim(); state.page = 1; load(); }, 350);
    });
    if (state.q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-wtab],[data-wpage],[data-pay],[data-reject],[data-user]');
    if (!t) return;
    if (t.dataset.wtab) { state.status = t.dataset.wtab; state.page = 1; load(); return; }
    if (t.dataset.wpage) { state.page = Number(t.dataset.wpage); load(); return; }
    if (t.dataset.user) { openUser(Number(t.dataset.user), load); return; }
    const id = t.closest('tr').dataset.id;
    const w = state.data.items.find((x) => String(x.id) === id);
    try {
      if (t.hasAttribute('data-pay')) {
        if (!(await confirmBox('Tandai sudah dibayar?',
          `${w.username}\n${rp(w.amount)} ke ${w.method} ${w.account_number}${w.account_name ? ` a.n. ${w.account_name}` : ''}\n\nPastikan transfer sudah berhasil sebelum menandai.`, 'Sudah dibayar'))) return;
        await api('POST', `/admin/withdrawals/${id}`, { status: 'approved' });
        toast(`Penarikan ${w.username} ditandai dibayar`);
      } else {
        const note = await promptBox(`Tolak penarikan ${w.username}?`, 'Alasan penolakan (opsional, terlihat oleh blaster)', { okLabel: 'Tolak' });
        if (note === null) return;
        await api('POST', `/admin/withdrawals/${id}`, { status: 'rejected', note });
        toast('Penarikan ditolak, saldo kembali ke blaster');
      }
      load();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('#wReload').addEventListener('click', () => load().then(() => toast('Data diperbarui')));
  $('#wExport').addEventListener('click', (e) => {
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    download({ type: 'withdrawals', from: today, to: today }, e.currentTarget);
  });

  await load();
  // modal & modalHead diekspor untuk konsistensi impor
  void modal; void modalHead;
}
