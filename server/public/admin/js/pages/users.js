// Manajemen pengguna: statistik, tab, pencarian, daftar berhalaman, dan detail lengkap per akun.
import {
  $, $$, ago, api, avatar, badge, can, confirmBox, copyBtn, date, download, empty, esc, icon, isSuper, modal, modalHead,
  num, pageHead, pager, panel, platBadge, promptBox, rp, session, stat, table, tabs, time, toast,
} from '../lib.js';

const ROLE_LABEL = { superadmin: 'Super Admin', admin: 'Admin', blaster: 'Blaster' };

export default async function users(el) {
  const state = { tab: 'all', q: '', page: 1, data: null, sort: '', dir: 'asc' };
  let searchTimer = null;
  // Kolom angka: klik pertama besar→kecil; kolom teks: A→Z. Klik lagi membalik arah.
  const SORT_COLS = [['username', 'Pengguna', 'text'], ['balance', 'Saldo', 'num'], ['sent', 'Terkirim', 'num'],
    ['payout', 'Rekening', 'text'], ['role', 'Peran', 'text'], ['status', 'Status', 'text']];
  const sortHead = ([key, label]) => {
    const on = state.sort === key;
    const arrow = on ? (state.dir === 'asc' ? '▲' : '▼') : '⇅';
    return `<button type="button" class="th-sort${on ? ' on' : ''}" data-usort="${key}">${label}<i>${arrow}</i></button>`;
  };

  el.innerHTML = pageHead('Manajemen Pengguna', 'Daftar blaster & admin beserta saldo, pengiriman, dan rekening penarikan.', `
    ${can('data.export') ? `<button class="ghost" id="uExport">${icon('download')} Unduh Excel</button>` : ''}
    ${can('users.create') ? `<button id="uAdd">${icon('plus')} Tambah akun</button>` : ''}`) + '<div id="uStats" class="grid-4"></div><div id="uPanel"></div>';

  async function load() {
    const p = new URLSearchParams({ tab: state.tab, q: state.q, page: state.page });
    if (state.sort) { p.set('sort', state.sort); p.set('dir', state.dir); }
    state.data = await api('GET', `/admin/users?${p}`);
    render();
  }

  function render() {
    const { items, total, page, size, stats: s } = state.data;
    $('#uStats').innerHTML = [
      stat({ label: 'Total pengguna', value: num(s.total), iconName: 'users', tone: 'primary', hint: `${num(s.blacklisted)} diblacklist · ${num(s.staff)} admin` }),
      stat({ label: 'Total saldo blaster', value: rp(s.balance_total), iconName: 'wallet', tone: 'success', hint: `${rp(s.wd_pending)} menunggu pencairan` }),
      stat({ label: 'Aktif 24 jam', value: num(s.active24), iconName: 'activity', tone: 'info', hint: 'Blaster yang membuka aplikasi' }),
      stat({ label: 'Terkirim hari ini', value: num(s.sent_today), iconName: 'send', tone: 'primary', hint: 'Semua blaster (WIB)' }),
    ].join('');

    const rows = items.map((u) => `<tr class="click" data-id="${u.id}">
      <td><div class="who">${avatar(u.username)}<div><b>${esc(u.username)}</b><span>aktif ${ago(u.last_seen_at)} · daftar ${date(u.created_at)}</span></div></div></td>
      <td><b>${rp(u.balance)}</b>${Number(u.wd_pending) ? `<span class="sub warn">${rp(u.wd_pending)} diajukan</span>` : ''}</td>
      <td><b>${num(u.sent)}</b><span class="sub">${num(u.sent_today)} hari ini</span></td>
      <td>${u.payout_provider ? esc(u.payout_provider) : '<span class="muted">-</span>'}</td>
      <td>${badge(u.role)}</td>
      <td>${u.active ? badge('sending', 'Aktif') : `${badge('blacklist')}${u.blacklist_reason ? `<span class="sub">${esc(u.blacklist_reason)}</span>` : ''}`}</td>
      <td class="right">${icon('chevron', 'muted')}</td></tr>`);

    $('#uPanel').innerHTML = panel({
      title: 'Daftar pengguna',
      desc: `${num(total)} akun${state.q ? ` cocok dengan "${esc(state.q)}"` : ''} · klik baris untuk detail`,
      actions: tabs([['all', 'Semua'], ['active', 'Aktif'], ['blacklist', 'Diblacklist', s.blacklisted], ['staff', 'Admin', s.staff]], state.tab, 'data-utab'),
      body: `<div class="toolbar"><label class="search">${icon('search')}<input id="uSearch" placeholder="Cari username atau ID / @username Telegram..." value="${esc(state.q)}"></label>
          <select id="uSort" class="u-msort" aria-label="Urutkan">
            <option value="">Urutan bawaan</option>
            ${SORT_COLS.flatMap(([k, l, t]) => [[`${k}:${t === 'num' ? 'desc' : 'asc'}`, `${l} ${t === 'num' ? '↓ besar–kecil' : 'A–Z'}`], [`${k}:${t === 'num' ? 'asc' : 'desc'}`, `${l} ${t === 'num' ? '↑ kecil–besar' : 'Z–A'}`]])
              .map(([v, l]) => `<option value="${v}"${v === `${state.sort}:${state.dir}` ? ' selected' : ''}>${l}</option>`).join('')}
          </select></div>`
        + table([...SORT_COLS.map(sortHead), ''], rows, state.q ? 'Pengguna tidak ditemukan' : 'Belum ada pengguna', 'm-rows m-users')
        + pager(page, size, total, 'data-upage'),
    });
    const input = $('#uSearch');
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { state.q = input.value.trim(); state.page = 1; load(); }, 350);
    });
    $('#uSort').addEventListener('change', (e) => {
      const [k, d] = e.target.value.split(':');
      state.sort = k || ''; state.dir = d || 'asc'; state.page = 1; load();
    });
    if (state.q) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  el.addEventListener('click', (e) => {
    const t = e.target.closest('[data-usort],[data-utab],[data-upage],tr[data-id]');
    if (!t) return;
    if (t.dataset.usort) {
      const key = t.dataset.usort;
      if (state.sort === key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      else { state.sort = key; state.dir = SORT_COLS.find((c) => c[0] === key)[2] === 'num' ? 'desc' : 'asc'; }
      state.page = 1; load();
    } else if (t.dataset.utab) { state.tab = t.dataset.utab; state.page = 1; load(); }
    else if (t.dataset.upage) { state.page = Number(t.dataset.upage); load(); }
    else openUser(Number(t.dataset.id), load);
  });
  $('#uExport')?.addEventListener('click', (e) => download({ type: 'users' }, e.currentTarget));
  $('#uAdd')?.addEventListener('click', () => addUserDialog(load));

  await load();
}

function addUserDialog(onDone) {
  const d = modal(`${modalHead('Tambah akun')}
    <form class="modal-body" id="addForm">
      <label>Username <input name="username" required autocomplete="off"></label>
      <label>Kata sandi <input name="password" required autocomplete="new-password" minlength="6"></label>
      ${isSuper() ? '<label>Peran <select name="role"><option value="blaster">Blaster</option><option value="admin">Admin</option></select></label>' : ''}
      <p class="error" data-err></p>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Simpan</button></div>
    </form>`);
  $('#addForm', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('POST', '/admin/users', { username: f.username.value, password: f.password.value, role: f.role?.value || 'blaster' });
      d.close();
      toast(`Akun ${f.username.value} dibuat`);
      onDone?.();
    } catch (ex) { $('[data-err]', d).textContent = ex.message; }
  });
}

function randomPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const buf = new Uint32Array(8);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => chars[n % chars.length]).join('');
}

/** Detail lengkap satu akun + tindakan (dipakai juga dari dasbor). */
export async function openUser(id, onChange) {
  let d;
  try {
    d = await api('GET', `/admin/users/${id}`);
  } catch (ex) { toast(ex.message, 'bad'); return; }
  const u = d.user;
  const s = d.stats;
  const self = session.me?.id === u.id;
  const protectedRow = u.role === 'superadmin' && !self;
  const canManage = isSuper() && !protectedRow;
  // Admin biasa hanya boleh menindak akun blaster, sesuai hak aksesnya.
  const tgtOk = isSuper() ? !protectedRow : u.role === 'blaster';
  const totalSent = Number(s.sent) || 0;
  const rate = (n) => (totalSent ? `${Math.round((Number(n) / totalSent) * 100)}%` : '-');
  const accs = d.payout_accounts || (d.payout_account ? [d.payout_account] : []);
  const kindLabel = (a) => (a.kind === 'usdt' ? (a.network === 'binance' ? 'Binance' : 'USDT') : a.kind === 'ewallet' ? 'E-wallet' : 'Bank');

  const html = `${modalHead(`${avatar(u.username)} ${esc(u.username)} ${badge(u.role)} ${u.active ? '' : badge('blacklist')}`,
    u.active ? `Aktif ${ago(u.last_seen_at)} · terdaftar ${date(u.created_at)}` : `Diblacklist ${time(u.blacklisted_at)}${u.blacklist_reason ? ` · ${esc(u.blacklist_reason)}` : ''}`)}
    <div class="modal-body">
      <div class="grid-4 compact">
        ${stat({ label: 'Saldo', value: rp(d.balance.balance), tone: 'success', iconName: 'wallet', hint: `${rp(u.wd_pending)} diajukan` })}
        ${stat({ label: 'Total reward', value: rp(d.balance.earned), tone: 'primary', iconName: 'coins', hint: `${rp(d.balance.withdrawn)} ditarik/diajukan` })}
        ${stat({ label: 'Terkirim', value: num(totalSent), tone: 'info', iconName: 'send', hint: `${num(u.sent_today)} hari ini` })}
        ${stat({ label: 'Centang 2', value: rate(s.delivered), tone: 'primary', iconName: 'check', hint: `${num(s.delivered)} pesan · ${num(s.read)} dibaca` })}
      </div>
      <div class="detail-grid">
        <div class="kv-list">
          <div class="kv"><span>Username</span><b>${esc(u.username)} ${copyBtn(u.username, 'Username disalin')}</b></div>
          <div class="kv"><span>Peran</span><b>${ROLE_LABEL[u.role]}</b></div>
          ${u.role === 'blaster' ? `<div class="kv"><span>Nomor WhatsApp</span><b class="mono">${u.wa_phone ? `${esc(u.wa_phone)} ${copyBtn(u.wa_phone, 'Nomor disalin')}` : '<span class="muted">-</span>'}${u.wa_phone ? ' ' + (u.wa_phone_verified_at ? badge('delivered', 'Terverifikasi') : badge('unconfirmed', 'Belum verifikasi')) : ''}${u.wa_active !== 'business' && u.wa_phone ? ' ' + badge('sending', 'Dipakai') : ''}${d.wa_shared_with?.length ? `<span class="sub bad">⚠ Nomor WA ini juga dipakai akun: ${d.wa_shared_with.map(esc).join(', ')}</span>` : ''}</b></div>
          <div class="kv"><span>Mode kirim</span><b>${u.send_mode === 'batch' ? `Batch ${u.batch_size} nomor (teks)` : `${u.send_image === false ? 'Tanpa gambar' : 'Pakai gambar'} · ${{ nekad: 'NEKAD 7–15 dtk', barbar: 'Barbar 15–30 dtk', aman: 'Aman 30–40 dtk', aman_banget: 'Aman Banget 40–60 dtk' }[u.send_speed] || 'Aman 30–40 dtk'}`}</b></div>
          ${u.send_mode !== 'batch' && ['nekad', 'barbar'].includes(u.send_speed) && Number(u.auto_level) > 0 ? `<div class="kv"><span>Penyesuaian otomatis</span><b>${badge('unconfirmed', Number(u.auto_level) >= 2 ? 'Aman Banget + istirahat acak' : 'Aman Banget')} <span class="muted small">pesan terus centang 1</span></b></div>` : ''}
          <div class="kv"><span>Nomor WA Business</span><b class="mono">${u.wa_business_phone ? `${esc(u.wa_business_phone)} ${copyBtn(u.wa_business_phone, 'Nomor disalin')}` : '<span class="muted">-</span>'}${u.wa_business_phone ? ' ' + (u.wa_business_phone_verified_at ? badge('delivered', 'Terverifikasi') : badge('unconfirmed', 'Belum verifikasi')) : ''}${u.wa_active === 'business' && u.wa_business_phone ? ' ' + badge('sending', 'Dipakai') : ''}</b></div>` : ''}
          <div class="kv"><span>Terakhir kirim</span><b>${time(u.last_claim_at)}</b></div>
          <div class="kv"><span>Terakhir aktif</span><b>${time(u.last_seen_at)}</b></div>
          <div class="kv"><span>Tanggal daftar</span><b>${time(u.created_at)}</b></div>
          <div class="kv"><span>Kode referral</span><b class="mono">${esc(d.referral?.referral_code || '-')}</b></div>
          <div class="kv"><span>Upline</span><b>${esc(d.referral?.upline || '-')}</b></div>
          <div class="kv"><span>Tim L1 · komisi</span><b>${num(d.referral?.team_l1 || 0)} · ${rp(d.referral?.referral_bonus || 0)}</b></div>
        </div>
        <div class="kv-list">
          ${accs.length ? accs.map((acc, i) => `<div class="kv"><span>Rekening ${accs.length > 1 ? i + 1 : ''}</span><b>${esc(acc.provider)} ${badge(acc.kind === 'ewallet' ? 'standby' : 'admin', kindLabel(acc))}</b></div>
          <div class="kv"><span>Nomor</span><b class="mono">${esc(acc.account_number)} ${copyBtn(acc.account_number, 'Nomor disalin')}</b></div>
          ${acc.account_name && acc.account_name !== '-' ? `<div class="kv"><span>Atas nama</span><b>${esc(acc.account_name)}</b></div>` : ''}`).join('')
          : '<div class="kv"><span>Rekening</span><b><span class="muted">Belum diisi</span></b></div>'}
          ${u.role === 'blaster' ? `<div class="kv"><span>Telegram</span><b>${d.telegram ? `${d.telegram.username ? `@${esc(d.telegram.username)}` : esc(d.telegram.first_name || 'Terhubung')} ${badge('delivered', 'Terhubung')}<span class="sub mono">ID ${esc(d.telegram.chat_id)} ${copyBtn(String(d.telegram.chat_id), 'ID Telegram disalin')}</span>${d.telegram.shared_with?.length ? `<span class="sub bad">⚠ Telegram ini juga tertaut ke: ${d.telegram.shared_with.map(esc).join(', ')}</span>` : ''}` : '<span class="muted">Belum terhubung</span>'}</b></div>
          <div class="kv"><span>Penarikan</span><b>${d.balance.wd_hold ? `${badge('failed', 'Ditahan')} <span class="sub">${esc(d.balance.wd_hold_reason || '')}</span>` : badge('delivered', 'Normal')}${Number(d.balance.held) > 0 ? ` <span class="muted small">${rp(d.balance.held)} reward baru masih ditahan sementara</span>` : ''}</b></div>
          <div class="kv"><span>Anti-curang</span><b>${d.fraud?.total ? `<a href="#" data-goto-fraud>${badge('failed', `${num(d.fraud.total)}x curang`)}</a>${d.fraud.open ? ` <span class="muted small">${num(d.fraud.open)} belum ditindak</span>` : ''}` : '<span class="muted">Bersih</span>'}</b></div>
          ${d.device ? `<div class="kv"><span>WhatsApp dipakai</span><b>${esc(d.device.wa_pkg === 'com.whatsapp.w4b' ? 'Business' : d.device.wa_pkg === 'com.whatsapp' ? 'WhatsApp' : d.device.wa_pkg || '-')} ${esc(d.device.wa_ver || '')} ${d.device.wa_official === true ? badge('delivered', 'Resmi') : d.device.wa_official === false ? badge('failed', 'MODIFIKASI') : badge('unconfirmed', 'Tidak diketahui')}</b></div>
          <div class="kv"><span>HP · APK</span><b>${esc(d.device.model || '-')} · Android SDK ${esc(d.device.sdk || '-')} · build ${esc(d.device.app_build || '-')} <span class="muted small mono">${esc((d.device.app_sig || '').slice(0, 8))}</span></b></div>
          <div class="kv"><span>Aksesibilitas lain</span><b>${d.device.acc?.length ? `${badge('unconfirmed', 'Ada')} <span class="sub mono">${esc(d.device.acc.join(', '))}</span>` : '<span class="muted">Tidak ada</span>'}</b></div>` : `<div class="kv"><span>Perangkat</span><b><span class="muted">Belum ada data (APK lama)</span></b></div>`}
          ${d.attest ? `<div class="kv"><span>APK asli</span><b>${d.attest.state === 'ok'
            ? `${badge('delivered', 'Lolos')} <span class="muted small">${d.attest.strongbox ? 'StrongBox' : 'Chip TEE'} · ${ago(d.attest.ok_at)}</span>`
            : d.attest.state === 'fail'
              ? `${badge('failed', 'Gagal')}<span class="sub bad">${esc(d.attest.error || '')}</span>`
              : `${badge('unconfirmed', 'Belum update')} <span class="muted small">belum pakai APK 1.13.0+</span>`}</b></div>` : ''}
          <div class="kv"><span>Sidik jari</span><b>${d.bio_enrolled_at ? `${badge('delivered', 'Aktif')} <span class="muted small">${date(d.bio_enrolled_at)}</span>` : '<span class="muted">Belum aktif</span>'}</b></div>` : ''}
          <div class="kv"><span>Tanpa centang</span><b>${num(s.unconfirmed)}</b></div>
          <div class="kv"><span>Gagal / tidak terdaftar</span><b>${num(s.failed)} / ${num(s.invalid)}</b></div>
        </div>
      </div>
      ${u.role === 'blaster' ? analysis(d, s) : ''}
      <h4>Pengiriman terakhir <span class="muted small">(200 terakhir, termasuk ronde lama &amp; yang dibatalkan)</span></h4>
      <div data-pg="sends"></div>
      <h4>Riwayat penarikan</h4>
      <div data-pg="wds"></div>
    </div>
    <div class="modal-foot spread">
      <div class="row-btns">
        ${canManage && !self ? `<label class="inline">Peran <select data-role>${['blaster', 'admin', 'superadmin'].map((r) => `<option value="${r}"${r === u.role ? ' selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select></label>` : ''}
      </div>
      <div class="row-btns">
        ${tgtOk && !self && can('users.block') ? `<button type="button" class="${u.active ? 'danger' : 'ghost'}" data-bl>${icon('ban')} ${u.active ? 'Blacklist' : 'Buka blacklist'}</button>` : ''}
        ${tgtOk && u.role === 'blaster' && can('users.fraud') ? `<button type="button" class="ghost" data-revert>${icon('refresh')} Kembalikan nomor &amp; reward</button>` : ''}
        ${tgtOk && u.role === 'blaster' && can('users.fraud') ? `<button type="button" class="ghost" data-hold>${icon('lock')} ${d.balance.wd_hold ? 'Lepas tahanan WD' : 'Tahan penarikan'}</button>` : ''}
        ${tgtOk && can('users.reset_password') ? `<button type="button" class="ghost" data-reset>${icon('key')} Reset sandi</button>` : ''}
        ${tgtOk && u.role === 'blaster' && can('users.reset_telegram') ? `<button type="button" class="ghost" data-tgreset>${icon('send')} Reset Telegram</button>` : ''}
        <button type="button" data-close>Tutup</button>
      </div>
    </div>`;
  let changed = false;
  const dlg = modal(html, { wide: true, onClose: () => { if (changed) onChange?.(); } });
  const pct = (n, base) => (base ? `${Math.round((Number(n) / base) * 100)}%` : '-');
  if (u.role === 'blaster') pagedTable(dlg, 'senders', d.senders || [], 10, (rows) => table(['Nomor WA', 'Pesan', 'Centang 2', 'Dibaca', 'Pertama', 'Terakhir'], rows.map((x) => `<tr><td class="mono">${esc(x.sender_phone)} ${copyBtn(x.sender_phone, 'Nomor disalin')}</td>
        <td>${num(x.n)}</td><td>${num(x.delivered)} <span class="muted small">${pct(x.delivered, x.n)}</span></td><td>${num(x.read)} <span class="muted small">${pct(x.read, x.n)}</span></td>
        <td>${time(x.first_at)}</td><td>${time(x.last_at)}</td></tr>`), ''), 'Belum ada');
  pagedTable(dlg, 'sends', d.sends || [], 20, (rows) => table(['Waktu', 'Kampanye', 'Nomor blast', 'Nomor tujuan', 'Status', 'Reward'], rows.map((x) => `<tr><td class="m-t">${time(x.at)}</td><td class="m-hide">${esc(x.campaign_name)}${x.seed ? ` ${badge('admin', 'Nomor pantau')}` : ''}</td>
        <td class="mono m-s">${platBadge(x.platform)}${x.sender_phone ? esc(x.sender_phone) : '<span class="muted">-</span>'}</td><td class="mono m-d">${esc(x.phone)}</td>
        <td class="m-c">${badge(x.status)}${x.cancelled ? ` ${badge('failed', 'Dibatalkan')}` : ''}${x.seed && x.seed_verdict ? ` ${verdictBadge(x.seed_verdict)}` : ''}</td><td class="m-hide">${x.reward ? rp(x.reward) : '-'}</td></tr>`), 'Belum pernah mengirim', 'm-rows m-sends'), 'Belum pernah mengirim');
  pagedTable(dlg, 'wds', d.withdrawals || [], 5, (rows) => table(['Diajukan', 'Jumlah', 'Tujuan', 'Status'], rows.map((w) => `<tr><td>${time(w.created_at)}</td><td><b>${rp(w.amount)}</b></td>
        <td>${esc(w.method)} · <span class="mono">${esc(w.account)}</span></td><td>${badge(w.status)}${w.note ? ` <span class="muted small">${esc(w.note)}</span>` : ''}</td></tr>`), 'Belum ada penarikan', 'm-rows m-wdh'), 'Belum ada penarikan');
  $('[data-seed-list]', dlg)?.addEventListener('click', () => seedList(d.seed_checks || []));
  $('[data-goto-fraud]', dlg)?.addEventListener('click', (e) => { e.preventDefault(); $('#uFraud', dlg)?.scrollIntoView({ behavior: 'smooth' }); });

  $('[data-role]', dlg)?.addEventListener('change', async (e) => {
    const role = e.target.value;
    if (!(await confirmBox('Ubah peran?', `Ubah peran "${u.username}" menjadi ${ROLE_LABEL[role]}?`))) { e.target.value = u.role; return; }
    try {
      await api('POST', `/admin/users/${u.id}/role`, { role });
      changed = true;
      toast(`Peran ${u.username}: ${ROLE_LABEL[role]}`);
      dlg.close();
    } catch (ex) { toast(ex.message, 'bad'); e.target.value = u.role; }
  });
  $('[data-bl]', dlg)?.addEventListener('click', async () => {
    try {
      if (u.active) {
        const reason = await promptBox(`Blacklist ${u.username}?`, 'Alasan (ditampilkan ke blaster saat login)', { okLabel: 'Blacklist' });
        if (reason === null) return;
        await api('PATCH', `/admin/users/${u.id}`, { blacklist: true, reason });
        toast(`${u.username} diblacklist`);
      } else {
        if (!(await confirmBox('Buka blacklist?', `Akun "${u.username}" bisa login dan blast lagi.`, 'Buka blacklist'))) return;
        await api('PATCH', `/admin/users/${u.id}`, { blacklist: false });
        toast(`Blacklist ${u.username} dibuka`);
      }
      changed = true;
      dlg.close();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('[data-tgreset]', dlg)?.addEventListener('click', async () => {
    const who = d.telegram ? (d.telegram.username ? `@${d.telegram.username}` : 'akun Telegram yang terhubung') : 'Telegram (belum terhubung)';
    if (!(await confirmBox(`Reset Telegram ${u.username}?`,
      `${who} dilepas dari akun ini${d.bio_enrolled_at ? ', dan sidik jari ikut direset' : ''}. Blaster bisa menghubungkan akun Telegram baru (dan mengaktifkan sidik jari lagi) dari Pengaturan aplikasi.\n\nLakukan hanya bila pemilik akun sudah dipastikan (mis. Telegram lama hilang / ganti HP).`,
      'Reset Telegram', 'danger'))) return;
    try {
      await api('DELETE', `/admin/users/${u.id}/telegram`);
      changed = true;
      toast(`Telegram ${u.username} direset`);
      dlg.close();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('[data-revert]', dlg)?.addEventListener('click', async () => {
    const days = await promptBox(`Kembalikan nomor & tarik reward ${u.username}?`, 'Pesan berapa hari terakhir (1-90). Nomor kembali ke antrean kampanye & dikirim blaster lain; reward pesan itu ditarik.', { value: '7', okLabel: 'Kembalikan' });
    if (days === null) return;
    try {
      const r = await api('POST', `/admin/users/${u.id}/revert-tasks`, { days: Number(days) || 7 });
      changed = true;
      toast(`${num(r.n)} nomor dikembalikan, reward ${rp(r.amount)} ditarik`);
      dlg.close();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('[data-hold]', dlg)?.addEventListener('click', async () => {
    try {
      if (d.balance.wd_hold) {
        if (!(await confirmBox('Lepas tahanan penarikan?', `"${u.username}" bisa menarik saldo lagi.`, 'Lepas'))) return;
        await api('POST', `/admin/users/${u.id}/wd-hold`, { hold: false });
      } else {
        const reason = await promptBox(`Tahan penarikan ${u.username}?`, 'Alasan (ditampilkan ke blaster)', { okLabel: 'Tahan' });
        if (reason === null) return;
        await api('POST', `/admin/users/${u.id}/wd-hold`, { hold: true, reason });
      }
      changed = true;
      toast('Disimpan');
      dlg.close();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('[data-reset]', dlg)?.addEventListener('click', async () => {
    const password = await promptBox(`Reset kata sandi ${u.username}`, 'Kata sandi baru (min 6 karakter)', { value: randomPassword(), okLabel: 'Reset' });
    if (!password) return;
    try {
      await api('PATCH', `/admin/users/${u.id}`, { password });
      dlg.close();
      modal(`${modalHead('Kata sandi berhasil direset', 'Salin dan berikan ke pemilik akun. Data ini tidak disimpan.')}
        <div class="modal-body"><div class="kv-list">
          <div class="kv"><span>Username</span><b class="mono">${esc(u.username)} ${copyBtn(u.username, 'Username disalin')}</b></div>
          <div class="kv"><span>Kata sandi</span><b class="mono">${esc(password)} ${copyBtn(password, 'Kata sandi disalin')}</b></div>
        </div></div><div class="modal-foot"><button type="button" data-close>Selesai</button></div>`);
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $$('[data-close]', dlg);
}

/** Tabel dengan halaman di sisi klien (data sudah dimuat semua). */
function pagedTable(root, key, rows, size, render, emptyText) {
  const box = $(`[data-pg="${key}"]`, root);
  if (!box) return;
  const show = (page) => {
    box.innerHTML = rows.length ? render(rows.slice((page - 1) * size, page * size)) + pager(page, size, rows.length, `data-pg-${key}`) : empty(emptyText);
  };
  box.addEventListener('click', (e) => {
    const b = e.target.closest(`[data-pg-${key}]`);
    if (!b || b.disabled) return;
    show(Number(b.getAttribute(`data-pg-${key}`)));
  });
  show(1);
}

const VERDICT = {
  ok: ['delivered', 'Lolos'], missing: ['failed', 'Palsu: tidak masuk'], fake_read: ['failed', 'Palsu: dibaca'],
  fake_invalid: ['failed', 'Palsu: tidak terdaftar'], fake_sent: ['failed', 'Palsu: terkirim ke nomor jebakan'], unverified: ['unconfirmed', 'Centang 1 (tidak dinilai)'],
  skipped: ['unconfirmed', 'Dilepas / gagal'], read_mismatch: ['unconfirmed', 'Masuk, lapor biru (bukan curang)'], cleared: ['muted', 'Dibatalkan admin'], revoked: ['failed', 'Ditarik / diedit setelah terkirim'], offline: ['muted', 'Nomor pantau mati'],
};
const FRAUD_KIND = {
  missing: 'Centang 2 palsu', fake_read: 'Centang biru palsu', fake_invalid: 'Tidak terdaftar palsu', fake_sent: 'Terkirim ke nomor jebakan',
  pattern_read: 'Pola centang biru tidak wajar', missing_intl: 'Centang 2 dari nomor luar negeri (dugaan)', read_all: 'Semua pesan dibaca (100%)', seed_skip: 'Menghindari nomor pantau', revoked: 'Pesan ditarik / diedit',
};
function verdictBadge(v) {
  const [tone, label] = VERDICT[v] || ['muted', v];
  return badge(tone, label);
}

// Ringkasan cek nomor pantau: angka + bar; daftar lengkapnya dibuka lewat tombol.
const SEED_RES = [
  ['ok', 'Lolos', 'Pesan benar-benar masuk / lapor sesuai'],
  ['fraud', 'Curang', 'Lapor palsu: tidak masuk, dibaca palsu, ke nomor jebakan, ditarik'],
  ['waiting', 'Menunggu', 'Belum selesai dinilai'],
  ['skipped', 'Dilepas', 'Nomor pantau dilepas / gagal dikirim'],
  ['unverified', 'Tak dinilai', 'Centang 1, nomor pantau mati, atau dibatalkan admin'],
];
function seedSummary(x) {
  const total = Number(x?.total) || 0;
  if (!total) return empty('Belum pernah dikirimi nomor pantau');
  const parts = SEED_RES.map(([k, label, tip]) => [k, label, tip, Number(x[k]) || 0]).filter((p) => p[3]);
  return `<div class="att-stats dm-stats">
      <div class="att-stat"><b>${num(total)}</b><span>Total cek</span></div>
      <div class="att-stat ok"><b>${num(x.ok)}</b><span>Lolos</span></div>
      <div class="att-stat bad"><b>${num(x.fraud)}</b><span>Curang</span></div>
      <div class="att-stat"><b>${num((Number(x.unverified) || 0) + (Number(x.skipped) || 0))}</b><span>Tak dinilai</span></div>
    </div>
    <div class="dm-sum"><div class="dm-res">
      <div class="dm-bar">${parts.map(([k, , , n]) => `<i class="dm-${k}" style="flex:${n}"></i>`).join('')}</div>
      <div class="dm-chips">${parts.map(([k, label, tip, n]) => `<span class="dm-chip dm-${k}" title="${esc(tip)}"><i></i>${label} <b>${num(n)}</b></span>`).join('')}</div></div></div>
    <button type="button" class="ghost dm-open" data-seed-list>${icon('list')} Lihat rincian cek</button>`;
}
function seedList(checks) {
  modal(`${modalHead('Cek nomor pantau', `${num(checks.length)} cek terakhir`)}
    <div class="modal-body">${table(['Waktu', 'Nomor blast', 'Nomor pantau', 'Lapor', 'Pesan masuk?', 'Hasil'], checks.map((c) => `<tr><td>${time(c.at)}</td>
      <td class="mono">${esc(c.sender_phone || '-')}</td><td class="mono">${esc(c.seed_phone || '-')}</td><td>${badge(c.status)}</td>
      <td>${c.received ? `${badge('delivered', 'Masuk')}${c.received_from && c.received_from !== c.sender_phone ? `<span class="sub mono">dari +${esc(c.received_from)}</span>` : ''}` : c.seed_verdict ? badge('failed', 'Tidak masuk') : '<span class="muted">-</span>'}</td>
      <td>${c.seed_verdict ? verdictBadge(c.seed_verdict) : badge('sending', 'Menunggu')}</td></tr>`), 'Belum ada')}</div>
    <div class="modal-foot"><button type="button" data-close>Tutup</button></div>`, { wide: true });
}

/** Bagian analisa blaster: rincian centang, catatan curang, cek nomor pantau, nomor WA yang dipakai. */
function analysis(d, s) {
  const all = ['sent', 'unconfirmed', 'failed', 'invalid'].reduce((a, k) => a + (Number(s[k]) || 0), 0);
  const sent = Number(s.sent) || 0;
  const pct = (n, base) => (base ? `${Math.round((Number(n) / base) * 100)}%` : '-');
  const cell = (label, n, base, tone = '') => `<div class="kv"><span>${label}</span><b class="${tone}">${num(n)} <span class="muted small">${pct(n, base)}</span></b></div>`;
  return `
      <h4>Rincian pengiriman <span class="muted small">(semua riwayat · persen centang dari pesan terkirim)</span></h4>
      <div class="detail-grid">
        <div class="kv-list">
          <div class="kv"><span>Total percobaan</span><b>${num(all)}</b></div>
          ${cell('Terkirim (centang 1+)', sent, all)}
          ${cell('Hanya centang 1', s.sent_only, sent)}
          ${cell('Centang 2', s.delivered, sent)}
          ${cell('Dibaca (biru)', s.read, sent, Number(s.read) / (sent || 1) > 0.5 ? 'bad' : '')}
        </div>
        <div class="kv-list">
          ${cell('Tanpa centang', s.unconfirmed, all)}
          ${cell('Gagal', s.failed, all)}
          ${cell('Tidak terdaftar', s.invalid, all)}
          <div class="kv"><span>Dibatalkan (curang)</span><b class="${Number(s.cancelled) ? 'bad' : ''}">${num(s.cancelled)}</b></div>
          <div class="kv"><span>Dicek nomor pantau</span><b>${num(s.seed_tasks)}x</b></div>
        </div>
      </div>
      <h4 id="uFraud">Catatan curang</h4>
      ${d.frauds?.length ? table(['Waktu', 'Jenis', 'Alasan', 'Status'], d.frauds.map((f) => `<tr><td>${time(f.created_at)}</td><td>${badge('failed', FRAUD_KIND[f.kind] || f.kind)}</td>
        <td><small>${esc(f.detail || '')}</small></td><td>${f.resolved_at ? `<small class="muted">Selesai ${time(f.resolved_at)}${f.resolved_by_name ? ` · ${esc(f.resolved_by_name)}` : ''}</small>` : badge('unconfirmed', 'Belum ditindak')}</td></tr>`), '') : empty('Bersih, belum pernah tertangkap')}
      <h4>Cek nomor pantau</h4>
      ${seedSummary(d.seed_summary)}
      <h4>Nomor WA yang dipakai blast</h4>
      <div data-pg="senders"></div>`;
}
