// Klaim saldo: rekening (Bank / E-wallet / USDT / Binance Pay), penarikan dengan rincian, riwayat.
import { showJoinDialog } from '../telegram.js';
import { withVerify } from '../verify.js';
import {
  $, $$, api, badge, confirmBox, copyBtn, esc, icon, modal, modalHead, rp, tabs, time, toast,
} from '/admin/js/lib.js';
import { refreshMe, store } from '../app.js';

const KIND_LABEL = { bank: 'Bank', ewallet: 'E-wallet', usdt: 'USDT', binance: 'Binance' };
const kindOf = (p) => (p.network === 'binance' ? 'binance' : p.kind);
const fmtUsdt = (n) => `${Number(n || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`;
const explorer = (w) => {
  if (!w.txid || w.usdt_network === 'binance') return null;
  if (w.usdt_network === 'bep20') return `https://bscscan.com/tx/${w.txid}`;
  if (w.usdt_network === 'erc20') return `https://etherscan.io/tx/${w.txid}`;
  return `https://tronscan.org/#/transaction/${w.txid}`;
};

export default async function claim(el) {
  const state = { hist: 'pending' };
  const tabFromHash = new URLSearchParams(location.hash.split('?')[1] || '').get('riwayat');
  if (tabFromHash) state.hist = tabFromHash;

  async function load() {
    const [me, wds] = await Promise.all([refreshMe(), api('GET', '/withdrawals')]);
    render(me, wds.items);
  }

  function render(me, items) {
    const s = me.settings;
    const accs = me.payout_accounts || (me.payout_account ? [me.payout_account] : []);
    const maxAcc = me.max_accounts || 2;
    const min = s.min_withdraw;
    const avail = Number(me.available ?? me.balance);
    const held = Number(me.held || 0);
    const enough = Math.floor(avail) >= min && avail > s.withdraw_fee;
    const limitHit = s.max_withdrawals_per_day > 0 && Number(me.user.withdrawals_today) >= s.max_withdrawals_per_day;
    const filtered = items.filter((w) => state.hist === 'all' || w.status === state.hist);
    el.innerHTML = `<div class="page-title"><h1>Klaim saldo</h1><p>Tarik saldo ke bank, e-wallet, USDT, atau Binance.</p></div>
      <section class="hero-card">
        <span class="hero-label">Saldo bisa ditarik</span>
        <b class="hero-amount">${rp(avail)}</b>
        ${held > 0 ? `<span class="hero-sub">${icon('clock')} ${rp(held)} reward ${s.reward_hold_hours} jam terakhir masih ditahan sementara (total saldo ${rp(me.balance)})</span>` : ''}
        <span class="hero-sub">Minimal ${rp(min)}${s.withdraw_fee ? ` · biaya ${rp(s.withdraw_fee)}` : ''}${s.max_withdrawals_per_day ? ` · maks ${s.max_withdrawals_per_day}x/hari` : ''}</span>
        <button class="block hero-btn" id="wdBtn" ${!enough || limitHit || me.wd_hold ? 'disabled' : ''}>${icon('wallet')} Tarik saldo</button>
        ${me.wd_hold ? `<span class="hero-note">Penarikan akun kamu sedang ditahan untuk pemeriksaan${me.wd_hold_reason ? ` (${esc(me.wd_hold_reason)})` : ''}. Hubungi admin.</span>` : !enough ? `<span class="hero-note">Saldo belum mencapai minimal penarikan ${rp(min)}.</span>` : limitHit ? '<span class="hero-note">Batas penarikan hari ini sudah tercapai.</span>' : ''}
      </section>

      <section class="panel">
        <div class="panel-head"><div><h2>Rekening penarikan</h2><p>Maksimal ${maxAcc} rekening, pilih salah satu saat menarik saldo. Tidak bisa diubah/dihapus selama ada penarikan yang diproses.</p></div>
          ${accs.length < maxAcc ? `<button class="ghost sm" id="accAdd">${icon('plus')} Tambah</button>` : ''}</div>
        <div class="panel-body">${accs.length ? `<div class="acc-list">${accs.map((a) => `<div class="acc-card" data-acc="${a.id}">
            <span class="ic-box">${icon(a.kind === 'usdt' ? 'coins' : a.kind === 'bank' ? 'bank' : 'wallet')}</span>
            <div><b>${esc(a.provider)}</b><span class="mono">${esc(a.account_number)}</span>${a.account_name && a.account_name !== '-' ? `<span>a.n. ${esc(a.account_name)}</span>` : ''}</div>
            <div class="acc-actions"><button class="ghost sm" data-acc-edit="${a.id}">Ubah</button><button class="ghost sm icon-only" data-acc-del="${a.id}" title="Hapus">${icon('x')}</button></div></div>`).join('')}</div>`
          : '<p class="muted">Belum ada rekening. Atur rekening dulu sebelum menarik saldo.</p>'}</div>
      </section>

      <section class="panel">
        <div class="panel-head"><div><h2>Riwayat penarikan</h2></div>
          ${tabs([['pending', 'Menunggu'], ['approved', 'Selesai'], ['rejected', 'Ditolak'], ['all', 'Semua']], state.hist, 'data-h')}</div>
        <div class="panel-body">${filtered.length ? `<div class="act-list">${filtered.map((w) => `<div class="act">
            <div><b>${w.usdt_network ? fmtUsdt(w.usdt_amount) : rp(Number(w.amount) - Number(w.fee || 0))}</b>
              <span>${esc(w.method)} · <span class="mono">${esc(w.account)}</span></span>
              <span>${time(w.created_at)}${w.usdt_network ? ` · ${rp(w.amount)} @ ${rp(w.usdt_rate)}` : Number(w.fee) ? ` · diajukan ${rp(w.amount)}` : ''}</span>
              ${w.txid ? `<span>TxID: ${explorer(w) ? `<a href="${explorer(w)}" target="_blank" rel="noopener">${esc(w.txid.slice(0, 16))}...</a>` : esc(w.txid)}</span>` : ''}
              ${w.note ? `<span class="warn">${esc(w.note)}</span>` : ''}</div>
            <div class="right">${badge(w.status)}</div></div>`).join('')}</div>`
          : '<p class="muted center">Belum ada penarikan.</p>'}</div>
      </section>`;
    $('#accAdd')?.addEventListener('click', () => accountDialog(null, load));
    $$('[data-acc-edit]', el).forEach((b) => b.addEventListener('click', () => accountDialog(accs.find((a) => String(a.id) === b.dataset.accEdit), load)));
    $$('[data-acc-del]', el).forEach((b) => b.addEventListener('click', async () => {
      const a = accs.find((x) => String(x.id) === b.dataset.accDel);
      if (!(await confirmBox('Hapus rekening?', `${a.provider} · ${a.account_number}`, 'Hapus', 'danger'))) return;
      try { await api('DELETE', `/payout/account/${a.id}`); toast('Rekening dihapus'); load(); } catch (ex) { toast(ex.message, 'bad'); }
    }));
    $('#wdBtn')?.addEventListener('click', () => (accs.length ? withdrawDialog(me, load) : accountDialog(null, () => load().then(() => withdrawDialog(store.me, load)))));
    $$('[data-h]', el).forEach((b) => b.addEventListener('click', () => { state.hist = b.dataset.h; render(me, items); }));
  }

  await load();
}

async function accountDialog(current, onSaved) {
  let providers;
  try { providers = (await api('GET', '/payout/providers')).items; } catch (ex) { toast(ex.message, 'bad'); return; }
  if (!providers.length) { toast('Belum ada metode penarikan yang tersedia. Hubungi admin.', 'bad'); return; }
  const kinds = [...new Set(providers.map(kindOf))];
  let kind = current ? kindOf({ kind: current.kind, network: current.network }) : kinds[0];
  if (!kinds.includes(kind)) kind = kinds[0];
  const d = modal(`${modalHead(current ? 'Ubah rekening' : 'Tambah rekening', 'Pastikan data sesuai. Salah alamat/nomor = dana tidak bisa dikembalikan.')}
    <form class="modal-body" id="accForm">
      <div id="kindTabs"></div><div id="accFields"></div><p class="error" data-err></p>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Simpan</button></div>
    </form>`);
  const f = $('#accForm', d);
  const draw = () => {
    $('#kindTabs', d).innerHTML = tabs(kinds.map((k) => [k, KIND_LABEL[k]]), kind, 'data-k');
    const list = providers.filter((p) => kindOf(p) === kind);
    const sel = list.find((p) => p.id === current?.provider_id) || list[0];
    const isUsdt = kind === 'usdt' || kind === 'binance';
    $('#accFields', d).innerHTML = `
      ${list.length > 1 || kind !== 'binance' ? `<label>${kind === 'usdt' ? 'Jaringan' : kind === 'binance' ? 'Metode' : KIND_LABEL[kind]}
        <select name="provider_id">${list.map((p) => `<option value="${p.id}" data-net="${p.network || ''}" data-min="${p.digits_min}" data-max="${p.digits_max}"${p.id === sel?.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>`
        : `<input type="hidden" name="provider_id" value="${sel.id}">`}
      <label><span data-lbl></span><input name="account_number" autocomplete="off" value="${current && kindOf({ kind: current.kind, network: current.network }) === kind ? esc(current.account_number) : ''}"><span class="hint" data-hint></span></label>
      ${isUsdt ? '' : `<label>Nama pemilik rekening<input name="account_name" value="${esc(current?.account_name && current.account_name !== '-' ? current.account_name : '')}"></label>`}
      ${isUsdt ? `<p class="hint warn">${kind === 'binance' ? 'Binance ID ada di profil aplikasi Binance (bukan email/nomor HP).' : 'Pastikan jaringan sama dengan alamat dompet kamu. Salah jaringan = USDT hilang.'}</p>` : ''}`;
    const upd = () => {
      const o = f.provider_id.tagName === 'SELECT' ? f.provider_id.selectedOptions[0] : null;
      const net = o?.dataset.net || (kind === 'binance' ? 'binance' : '');
      $('[data-lbl]', d).textContent = net === 'binance' ? 'Binance ID' : net ? 'Alamat dompet USDT' : 'Nomor rekening / HP e-wallet';
      $('[data-hint]', d).textContent = net === 'binance' ? '6-12 angka' : net === 'trc20' ? 'Diawali huruf T, 34 karakter' : net ? 'Diawali 0x, 42 karakter'
        : o ? `${o.dataset.min === o.dataset.max ? o.dataset.min : `${o.dataset.min}-${o.dataset.max}`} digit angka` : '';
      f.account_number.inputMode = net && net !== 'binance' ? 'text' : 'numeric';
    };
    f.provider_id.addEventListener?.('change', upd);
    upd();
  };
  d.addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { kind = b.dataset.k; draw(); } });
  draw();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('PUT', '/payout/account', {
        id: current?.id || undefined,
        provider_id: Number(f.provider_id.value), account_number: f.account_number.value, account_name: f.account_name?.value || '',
      });
      d.close();
      toast('Rekening tersimpan');
      onSaved?.();
    } catch (ex) { $('[data-err]', d).textContent = ex.message; }
  });
}

function withdrawDialog(me, onDone) {
  const s = me.settings;
  const accs = me.payout_accounts || [me.payout_account];
  let acc = accs[0];
  const max = Math.floor(Number(me.available ?? me.balance));
  let isUsdt = acc.kind === 'usdt';
  const d = modal(`${modalHead(`Tarik saldo (${rp(max)})`, 'Pilih rekening tujuan dan jumlah')}
    <form class="modal-body" id="wdForm">
      <div class="acc-pick">${accs.map((a, i) => `<label class="acc-opt"><input type="radio" name="acc" value="${a.id}"${i === 0 ? ' checked' : ''}>
        <span class="ic-box">${icon(a.kind === 'usdt' ? 'coins' : a.kind === 'bank' ? 'bank' : 'wallet')}</span>
        <div><b>${esc(a.provider)}</b><span class="mono">${esc(a.account_number)}</span></div></label>`).join('')}</div>
      <label>Jumlah (Rp)<input name="amount" type="number" inputmode="numeric" min="${s.min_withdraw}" max="${max}" placeholder="Min ${rp(s.min_withdraw)}"></label>
      <div class="row-btns"><button type="button" class="ghost sm" data-all>Tarik semua (${rp(max)})</button></div>
      <div class="quote" id="quote"><span class="muted">Isi jumlah untuk melihat rincian.</span></div>
      <p class="error" data-err></p>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Ajukan</button></div>
    </form>`);
  const f = $('#wdForm', d);
  let timer = null;
  const showQuote = async () => {
    const amt = Math.round(Number(f.amount.value) || 0);
    const box = $('#quote', d);
    if (!amt) { box.innerHTML = '<span class="muted">Isi jumlah untuk melihat rincian.</span>'; return; }
    const err = amt < s.min_withdraw ? `Minimal ${rp(s.min_withdraw)}` : amt > max ? `Maksimal ${rp(max)} (sesuai saldo)` : '';
    if (!isUsdt) {
      box.innerHTML = `<div class="kv"><span>Diajukan</span><b>${rp(amt)}</b></div>${s.withdraw_fee ? `<div class="kv"><span>Biaya penarikan</span><b>-${rp(s.withdraw_fee)}</b></div>` : ''}
        <div class="kv total"><span>Diterima</span><b>${rp(Math.max(0, amt - s.withdraw_fee))}</b></div>${err ? `<p class="warn">${err}</p>` : ''}`;
      return;
    }
    try {
      const q = await api('GET', `/withdrawals/quote?amount=${amt}&account_id=${acc.id}`);
      if (q.usdt_error) { box.innerHTML = `<p class="warn">${esc(q.usdt_error)}</p>`; return; }
      box.innerHTML = `<div class="kv"><span>Diajukan</span><b>${rp(amt)}</b></div>${q.fee ? `<div class="kv"><span>Biaya penarikan</span><b>-${rp(q.fee)}</b></div>` : ''}
        <div class="kv"><span>Kurs</span><b>${rp(q.rate)} / USDT</b></div>${q.network_fee ? `<div class="kv"><span>Biaya jaringan</span><b>-${fmtUsdt(q.network_fee)}</b></div>` : ''}
        <div class="kv total"><span>Diterima</span><b>${fmtUsdt(q.usdt)}</b></div>
        ${err ? `<p class="warn">${err}</p>` : q.usdt < q.min_usdt ? `<p class="warn">Minimal diterima ${fmtUsdt(q.min_usdt)}</p>` : '<p class="hint">Kurs dikunci saat diajukan.</p>'}`;
    } catch (ex) { box.innerHTML = `<p class="warn">${esc(ex.message)}</p>`; }
  };
  f.amount.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(showQuote, 350); });
  $$('[name="acc"]', d).forEach((r) => r.addEventListener('change', () => {
    acc = accs.find((a) => String(a.id) === r.value) || accs[0];
    isUsdt = acc.kind === 'usdt';
    showQuote();
  }));
  $('[data-all]', d).addEventListener('click', () => { f.amount.value = max; showQuote(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const amount = Number(f.amount.value);
      const r = await withVerify('withdraw', (verifyId) => api('POST', '/withdrawals', { amount, account_id: acc.id, verify_id: verifyId || undefined }));
      if (!r) return; // verifikasi dibatalkan
      d.close();
      toast('Penarikan diajukan. Admin akan memproses.');
      onDone?.();
    } catch (ex) {
      if (ex.data?.need_link || ex.data?.need_join) { showJoinDialog(ex.data, () => f.requestSubmit()); return; }
      $('[data-err]', d).textContent = ex.message;
    }
  });
  void copyBtn;
}
