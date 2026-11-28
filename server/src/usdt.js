// Penarikan USDT / Binance Pay (diadaptasi dari WS Pro web: src/lib/usdt.ts & usdt.server.ts).
// Saldo tetap Rupiah; USDT = (jumlah - biaya penarikan) / kurs - biaya jaringan, dibulatkan ke bawah 2 desimal.

export const NETWORKS = ['trc20', 'bep20', 'erc20', 'binance'];
export const LABEL = { trc20: 'TRC20', bep20: 'BEP20', erc20: 'ERC20', binance: 'Binance Pay' };
export const isOnchain = (n) => n === 'trc20' || n === 'bep20' || n === 'erc20';

/** Kontrak token USDT resmi per jaringan yang dicocokkan saat verifikasi TxID. */
export const CONTRACT = {
  trc20: { address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 6 },
  bep20: { address: '0x55d398326f99059ff775485246999027b3197955', decimals: 18 },
  erc20: { address: '0xdac17f958d2ee523a2206206994597c13d831ec7', decimals: 6 },
};

/** Format alamat: TRC20 = T + 33 base58, BEP20/ERC20 = 0x + 40 hex, Binance ID = 6-12 angka. */
export function validAddress(network, address) {
  const a = String(address ?? '').trim();
  if (network === 'binance') return /^\d{6,12}$/.test(a);
  if (network === 'trc20') return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a);
  return /^0x[0-9a-fA-F]{40}$/.test(a);
}

export const addressHint = (network) => (network === 'binance'
  ? 'Binance ID harus 6-12 angka (lihat di profil aplikasi Binance)'
  : network === 'trc20' ? 'Alamat TRC20 diawali huruf T, 34 karakter' : `Alamat ${LABEL[network]} diawali 0x, 42 karakter`);

export function normalizeTxid(network, txid) {
  const t = String(txid ?? '').trim();
  if (network === 'binance') return /^[A-Za-z0-9_-]{6,64}$/.test(t) ? t : null;
  if (network === 'trc20') {
    const h = t.replace(/^0x/i, '');
    return /^[0-9a-fA-F]{64}$/.test(h) ? h.toLowerCase() : null;
  }
  const h = /^0x/i.test(t) ? t : `0x${t}`;
  return /^0x[0-9a-fA-F]{64}$/.test(h) ? h.toLowerCase() : null;
}

export function explorerUrl(network, txid) {
  if (!txid || network === 'binance') return null;
  if (network === 'bep20') return `https://bscscan.com/tx/${txid}`;
  if (network === 'erc20') return `https://etherscan.io/tx/${txid}`;
  return `https://tronscan.org/#/transaction/${txid}`;
}

export const networkFee = (s, network) => Number(s[`usdt_fee_${network}`] ?? 0);
export const minUsdt = (s, network) => (network === 'binance' ? s.usdt_min_binance : s.usdt_min);

export function quote(amount, fee, rate, netFee) {
  const gross = rate > 0 ? (amount - fee) / rate : 0;
  const usdt = Math.max(0, Math.floor((gross - netFee) * 100) / 100);
  return { amount, fee, rate, network_fee: netFee, usdt };
}

let market = null;
/** Harga jual USDT/IDR di Indodax, disimpan 5 menit (dipakai maks 15 menit bila Indodax tak terjangkau). */
async function marketPrice() {
  if (market && Date.now() - market.at < 5 * 60_000) return market;
  try {
    const res = await fetch('https://indodax.com/api/ticker/usdtidr', { signal: AbortSignal.timeout(8000) });
    const json = await res.json();
    const price = Number(json?.ticker?.sell ?? json?.ticker?.last);
    if (Number.isFinite(price) && price > 1000) market = { price, at: Date.now() };
  } catch { /* pakai harga tersimpan */ }
  return market && Date.now() - market.at < 15 * 60_000 ? market : null;
}

/** Kurs Rp per USDT yang berlaku; null = belum tersedia (WD USDT ditolak sementara). */
export async function currentRate(s) {
  if (s.usdt_rate_mode === 'manual') return s.usdt_rate_manual > 0 ? { rate: s.usdt_rate_manual, source: 'manual', market: null } : null;
  const m = await marketPrice();
  if (!m) return null;
  return { rate: Math.ceil(m.price * (1 + Math.max(0, s.usdt_rate_spread) / 100)), source: 'indodax', market: m.price };
}

// ---------- Verifikasi TxID on-chain ----------
const RPC = {
  bep20: process.env.USDT_RPC_BSC || 'https://bsc-dataseed.bnbchain.org',
  erc20: process.env.USDT_RPC_ETH || 'https://ethereum-rpc.publicnode.com',
};
const MIN_CONFIRM = { trc20: 19, bep20: 15, erc20: 12 };
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message ?? 'RPC error');
  return json.result;
}
function toUsdt(raw, decimals) {
  const v = BigInt(raw);
  const base = 10n ** BigInt(decimals);
  return Number(v / base) + Number(v % base) / Number(base);
}
async function verifyEvm(network, txid, to, amount) {
  const url = RPC[network];
  const receipt = await rpc(url, 'eth_getTransactionReceipt', [txid]);
  if (!receipt) return { ok: false, reason: 'Transaksi belum ditemukan di jaringan (mungkin masih pending atau salah jaringan).' };
  if (receipt.status !== '0x1') return { ok: false, reason: 'Transaksi gagal di jaringan.' };
  const head = parseInt(String(await rpc(url, 'eth_blockNumber', [])), 16);
  const confirmations = head - parseInt(String(receipt.blockNumber), 16) + 1;
  if (confirmations < MIN_CONFIRM[network]) return { ok: false, reason: `Konfirmasi baru ${confirmations}/${MIN_CONFIRM[network]}. Coba lagi sebentar lagi.` };
  const contract = CONTRACT[network];
  const target = to.toLowerCase().replace(/^0x/, '');
  let sent = 0;
  let fake = false;
  for (const log of receipt.logs ?? []) {
    if (log.topics?.[0]?.toLowerCase() !== TRANSFER_TOPIC) continue;
    if (String(log.topics?.[2] ?? '').toLowerCase().slice(-40) !== target) continue;
    if (log.address.toLowerCase() !== contract.address) { fake = true; continue; }
    sent += toUsdt(log.data, contract.decimals);
  }
  if (!sent) return { ok: false, reason: fake ? 'Token yang dikirim bukan USDT resmi.' : 'Tidak ada transfer USDT ke alamat tujuan di transaksi ini.' };
  if (Math.abs(sent - amount) > 0.01) return { ok: false, reason: `Jumlah terkirim ${sent.toFixed(2)} USDT, seharusnya ${amount.toFixed(2)} USDT.` };
  return { ok: true };
}
async function verifyTron(txid, to, amount, key) {
  const res = await fetch(`https://apilist.tronscanapi.com/api/transaction-info?hash=${txid}`, {
    headers: key ? { 'TRON-PRO-API-KEY': key } : {}, signal: AbortSignal.timeout(15_000),
  });
  const tx = await res.json();
  if (!tx || !tx.hash) return { ok: false, reason: 'Transaksi belum ditemukan di TronScan (mungkin masih pending atau salah jaringan).' };
  if (tx.contractRet && tx.contractRet !== 'SUCCESS') return { ok: false, reason: `Transaksi gagal di jaringan (${tx.contractRet}).` };
  if (tx.confirmed !== true) return { ok: false, reason: 'Transaksi belum terkonfirmasi. Coba lagi sebentar lagi.' };
  const transfers = [...(Array.isArray(tx.trc20TransferInfo) ? tx.trc20TransferInfo : []), ...(tx.tokenTransferInfo ? [tx.tokenTransferInfo] : [])];
  let sent = 0;
  let fake = false;
  const seen = new Set();
  for (const t of transfers) {
    if (String(t?.to_address ?? '') !== to) continue;
    const id = `${t.contract_address}|${t.amount_str}|${t.to_address}`;
    if (seen.has(id)) continue;
    seen.add(id);
    if (String(t.contract_address) !== CONTRACT.trc20.address) { fake = true; continue; }
    sent += toUsdt(String(t.amount_str ?? '0'), Number(t.decimals ?? 6));
  }
  if (!sent) return { ok: false, reason: fake ? 'Token yang dikirim bukan USDT resmi.' : 'Tidak ada transfer USDT ke alamat tujuan di transaksi ini.' };
  if (Math.abs(sent - amount) > 0.01) return { ok: false, reason: `Jumlah terkirim ${sent.toFixed(2)} USDT, seharusnya ${amount.toFixed(2)} USDT.` };
  return { ok: true };
}

/** Verifikasi TxID terhadap alamat & jumlah yang dikunci. Tidak melempar galat. */
export async function verifyTransfer(network, txidRaw, to, amount, s) {
  const txid = normalizeTxid(network, txidRaw);
  if (!txid) return { ok: false, reason: `Format ${network === 'binance' ? 'Order ID Binance Pay' : `TxID ${LABEL[network]}`} tidak valid.` };
  if (network === 'binance') return { ok: true, txid }; // Binance Pay tidak punya explorer publik
  try {
    const r = network === 'trc20' ? await verifyTron(txid, to, amount, s.tronscan_api_key || null) : await verifyEvm(network, txid, to, amount);
    return { ...r, txid };
  } catch (err) {
    return { ok: false, txid, reason: `Explorer tidak bisa dihubungi: ${err instanceof Error ? err.message : String(err)}` };
  }
}
