// Klaim saldo: rekening (Bank / E-wallet / USDT / Binance Pay), penarikan dengan rincian, riwayat.
import { showJoinDialog } from '../telegram.js';
import {
  $, $$, api, badge, copyBtn, esc, icon, modal, modalHead, rp, tabs, time, toast,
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
    const acc = me.payout_account;
    const min = s.min_withdraw;
    const enough = Math.floor(me.balance) >= min && me.balance > s.withdraw_fee;
    const limitHit = s.max_withdrawals_per_day > 0 && Number(me.user.withdrawals_today) >= s.max_withdrawals_per_day;
    const filtered = items.filter((w) => state.hist === 'all' || w.status === state.hist);
    el.innerHTML = `<div class="page-title"><h1>Klaim saldo</h1><p>Tarik saldo ke bank, e-wallet, USDT, atau Binance.</p></div>
      <section class="hero-card">
        <span class="hero-label">Saldo bisa ditarik</span>
        <b class="hero-amount">${rp(me.balance)}</b>
        <span class="hero-sub">Minimal ${rp(min)}${s.withdraw_fee ? ` · biaya ${rp(s.withdraw_fee)}` : ''}${s.max_withdrawals_per_day ? ` · maks ${s.max_withdrawals_per_day}x/hari` : ''}</span>
        <button class="block hero-btn" id="wdBtn" ${!enough || limitHit ? 'disabled' : ''}>${icon('wallet')} Tarik saldo</button>
        ${!enough ? `<span class="hero-note">Saldo belum mencapai minimal penarikan ${rp(min)}.</span>` : limitHit ? '<span class="hero-note">Batas penarikan hari ini sudah tercapai.</span>' : ''}
      </section>

      <section class="panel">
        <div class="panel-head"><div><h2>Rekening penarikan</h2><p>Satu rekening aktif. Tidak bisa diubah selama ada penarikan yang diproses.</p></div>
          <button class="ghost sm" id="accBtn">${acc ? 'Ubah' : 'Atur'}</button></div>
        <div class="panel-body">${acc ? `<div class="acc-card">
            <span class="ic-box">${icon(acc.kind === 'usdt' ? 'coins' : acc.kind === 'bank' ? 'bank' : 'wallet')}</span>
            <div><b>${esc(acc.provider)}</b><span class="mono">${esc(acc.account_number)}</span>${acc.account_name && acc.account_name !== '-' ? `<span>a.n. ${esc(acc.account_name)}</span>` : ''}</div></div>`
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
    $('#accBtn').addEventListener('click', () => accountDialog(acc, load));
    $('#wdBtn')?.addEventListener('click', () => (acc ? withdrawDialog(me, load) : accountDialog(acc, () => load().then(() => withdrawDialog(store.me, load)))));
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
  const d = modal(`${modalHead('Rekening penarikan', 'Pastikan data sesuai. Salah alamat/nomor = dana tidak bisa dikembalikan.')}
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
  const acc = me.payout_account;
  const max = Math.floor(me.balance);
  const isUsdt = acc.kind === 'usdt';
  const d = modal(`${modalHead(`Tarik saldo (${rp(me.balance)})`, `Ke ${esc(acc.provider)} · ${esc(acc.account_number)}`)}
    <form class="modal-body" id="wdForm">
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
      const q = await api('GET', `/withdrawals/quote?amount=${amt}`);
      if (q.usdt_error) { box.innerHTML = `<p class="warn">${esc(q.usdt_error)}</p>`; return; }
      box.innerHTML = `<div class="kv"><span>Diajukan</span><b>${rp(amt)}</b></div>${q.fee ? `<div class="kv"><span>Biaya penarikan</span><b>-${rp(q.fee)}</b></div>` : ''}
        <div class="kv"><span>Kurs</span><b>${rp(q.rate)} / USDT</b></div>${q.network_fee ? `<div class="kv"><span>Biaya jaringan</span><b>-${fmtUsdt(q.network_fee)}</b></div>` : ''}
        <div class="kv total"><span>Diterima</span><b>${fmtUsdt(q.usdt)}</b></div>
        ${err ? `<p class="warn">${err}</p>` : q.usdt < q.min_usdt ? `<p class="warn">Minimal diterima ${fmtUsdt(q.min_usdt)}</p>` : '<p class="hint">Kurs dikunci saat diajukan.</p>'}`;
    } catch (ex) { box.innerHTML = `<p class="warn">${esc(ex.message)}</p>`; }
  };
  f.amount.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(showQuote, 350); });
  $('[data-all]', d).addEventListener('click', () => { f.amount.value = max; showQuote(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/withdrawals', { amount: Number(f.amount.value) });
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
