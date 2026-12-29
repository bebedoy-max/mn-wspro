// Telegram (seperti WS Pro web): bot untuk menghubungkan akun worker, cek anggota channel pembayaran
// sebelum penarikan, dan posting bukti penarikan (disamarkan) ke channel.
import crypto from 'node:crypto';
import { pool } from './db.js';
import { getSettings } from './settings.js';

const JOINED = new Set(['creator', 'administrator', 'member']);

export async function callTelegram(token, method, params = {}, timeoutMs = 15000) {
  if (!token) throw new Error('Token bot Telegram belum diisi');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) throw new Error(`[${data.error_code || res.status}] ${data.description || 'Telegram menolak permintaan'}`);
    return data.result;
  } finally {
    clearTimeout(t);
  }
}

let botCache = { token: '', username: '' };
export async function botUsername(token) {
  if (!token) return '';
  if (botCache.token === token && botCache.username) return botCache.username;
  const me = await callTelegram(token, 'getMe');
  botCache = { token, username: me.username };
  return me.username;
}

/** Tautan join channel untuk worker: tautan yang diisi admin, atau dari @username channel. */
export function channelJoinUrl(s) {
  if (s.payout_channel_link) return s.payout_channel_link;
  return s.payout_channel_chat_id.startsWith('@') ? `https://t.me/${s.payout_channel_chat_id.slice(1)}` : '';
}

export const joinRequired = (s) => !!(s.payout_channel_require_join && s.payout_channel_chat_id && s.telegram_bot_token);

/**
 * Apakah akun Telegram ini anggota channel. 400/403 (bukan anggota, channel salah, bot bukan admin) = tidak lolos.
 * Telegram tidak terjangkau / 429 / 5xx = lolos, agar gangguan sementara tidak menahan penarikan.
 */
export async function isChannelMember(s, telegramUserId) {
  try {
    const m = await callTelegram(s.telegram_bot_token, 'getChatMember', { chat_id: s.payout_channel_chat_id, user_id: Number(telegramUserId) });
    return JOINED.has(String(m?.status)) || (m?.status === 'restricted' && m?.is_member === true);
  } catch (err) {
    if (/\[(400|403)\]/.test(err.message)) return false;
    console.error('[telegram] cek anggota channel gagal, penarikan tidak ditahan:', err.message);
    return true;
  }
}

/**
 * Syarat penarikan: akun Telegram terhubung dan sudah join channel pembayaran.
 * Mengembalikan null bila lolos, atau { need_link | need_join, ... }.
 */
export async function withdrawJoinCheck(userId, s) {
  if (!joinRequired(s)) return null;
  const { rows } = await pool.query('select chat_id from telegram_links where user_id = $1', [userId]);
  if (!rows[0]?.chat_id) return { need_link: true, join_url: channelJoinUrl(s) };
  if (!(await isChannelMember(s, rows[0].chat_id))) return { need_join: true, join_url: channelJoinUrl(s) };
  return null;
}

export async function linkStatus(userId, s) {
  const { rows } = await pool.query('select chat_id, username, first_name, connected_at, link_error from telegram_links where user_id = $1', [userId]);
  let bot = '';
  try { bot = await botUsername(s.telegram_bot_token); } catch { /* bot belum diatur / salah */ }
  return {
    bot_username: bot,
    connected: !!rows[0]?.chat_id,
    username: rows[0]?.username || null,
    first_name: rows[0]?.first_name || null,
    // 'taken' = akun Telegram yang dipakai sudah tertaut ke akun lain.
    error: rows[0]?.chat_id ? null : rows[0]?.link_error || null,
    join_required: joinRequired(s),
    join_url: channelJoinUrl(s),
  };
}

/** Kode sekali pakai (15 menit) untuk dibuka di bot: https://t.me/<bot>?start=<kode>. */
export async function startLink(userId, s) {
  const bot = await botUsername(s.telegram_bot_token);
  const code = crypto.randomBytes(9).toString('base64url');
  await pool.query(
    `insert into telegram_links (user_id, link_code, code_expires_at) values ($1, $2, now() + interval '15 minutes')
     on conflict (user_id) do update set link_code = excluded.link_code, code_expires_at = excluded.code_expires_at, link_error = null`,
    [userId, code],
  );
  return { url: `https://t.me/${bot}?start=${code}`, tg_url: `tg://resolve?domain=${bot}&start=${code}`, bot_username: bot, code };
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const maskName = (v) => String(v || '').trim().split(/\s+/).filter(Boolean).map((w) => `${w[0].toUpperCase()}${'•'.repeat(Math.max(w.length - 1, 1))}`).join(' ') || '—';
const maskAcc = (v) => { const d = String(v || '').replace(/\s+/g, ''); return d ? `••••${d.slice(-4)}` : '—'; };
const rp = (n) => `Rp${new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0))}`;

/** Posting bukti penarikan yang disetujui ke channel pembayaran. Gagal kirim tidak memengaruhi penarikan. */
export async function postPayout(w, username) {
  try {
    const s = await getSettings();
    if (!s.payout_channel_enabled || !s.payout_channel_chat_id || !s.telegram_bot_token) return;
    const usdt = w.usdt_network;
    const [accNum, accName] = String(w.account || '').split(' a.n. ');
    // Total WD yang sudah dibayar: hari ini (WIB) dan sepanjang waktu, untuk footer (seperti WSPro).
    const { rows: tot } = await pool.query(
      `select
         coalesce(sum(case when w.processed_at >= (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') then w.amount - coalesce(w.fee, 0) else 0 end), 0)::numeric as today,
         coalesce(sum(w.amount - coalesce(w.fee, 0)), 0)::numeric as all_time
       from withdrawals w where w.status = 'approved' and w.processed_at is not null`,
    );
    const shortRp = (n) => {
      const v = Number(n) || 0;
      if (v >= 1e9) return `Rp ${(v / 1e9).toFixed(2).replace('.', ',')} M`;
      if (v >= 1e6) return `Rp ${(v / 1e6).toFixed(2).replace('.', ',')} Jt`;
      return rp(v);
    };
    const lines = [
      '✅ <b>Penarikan berhasil dibayar</b>',
      '',
      `👤 Worker: <b>${esc(maskName(username))}</b>`,
      `💰 Jumlah: <b>${usdt ? `${esc(w.usdt_amount)} USDT` : rp(Number(w.amount) - Number(w.fee || 0))}</b>`,
      `🏦 Metode: ${esc(w.method)}`,
      usdt ? `📮 Tujuan: <code>${esc(maskAcc(accNum))}</code>` : `📮 Rekening: <code>${esc(maskAcc(accNum))}</code> a.n. ${esc(maskName(accName))}`,
      `🕒 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })} WIB`,
      '',
      '<i>APRO BC — blast dari WhatsApp asli, reward langsung cair.</i>',
      '',
      '=======================',
      '✈️ <b>APRO Total WD</b>',
      `📊 Hari ini: <b>${shortRp(tot[0].today)}</b>`,
      `🏆 All time: <b>${shortRp(tot[0].all_time)}</b>`,
    ];
    await callTelegram(s.telegram_bot_token, 'sendMessage', { chat_id: s.payout_channel_chat_id, text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true });
  } catch (err) {
    console.error('[telegram] posting channel pembayaran gagal:', err.message);
  }
}

/** Terima /start <kode> dari worker (long polling getUpdates; tidak perlu webhook / URL publik). */
async function handleUpdate(token, u) {
  const msg = u.message;
  if (!msg?.from || !msg.text) return;
  const code = /^\/start\s+([A-Za-z0-9_-]{6,40})/.exec(msg.text)?.[1];
  let reply = 'Halo! Bot ini dipakai untuk menghubungkan akun APRO BC. Buka aplikasi APRO BC > Pengaturan > Hubungkan Telegram.';
  if (code) {
    const { rows: own } = await pool.query(
      `select l.user_id, u.username from telegram_links l join users u on u.id = l.user_id where l.link_code = $1 and l.code_expires_at > now()`, [code],
    );
    const owner = own[0];
    // Satu akun Telegram hanya untuk satu akun APRO BC.
    const { rows: taken } = owner ? await pool.query(
      'select 1 from telegram_links where chat_id = $1 and user_id <> $2 limit 1', [msg.from.id, owner.user_id],
    ) : { rows: [] };
    if (!owner) {
      reply = '❌ Kode sudah kedaluwarsa atau tidak valid. Tekan lagi "Hubungkan Telegram" di aplikasi APRO BC.';
    } else if (taken[0]) {
      await pool.query(`update telegram_links set link_error = 'taken' where user_id = $1`, [owner.user_id]);
      reply = '❌ Akun Telegram ini sudah tertaut ke akun APRO BC lain. Silakan gunakan akun Telegram yang lain untuk akun <b>'
        + `${esc(owner.username)}</b>.`;
    } else {
      await pool.query(
        `update telegram_links set chat_id = $2, username = $3, first_name = $4, connected_at = now(), link_code = null,
           code_expires_at = null, link_error = null where user_id = $1`,
        [owner.user_id, msg.from.id, msg.from.username || null, msg.from.first_name || null],
      );
      reply = `✅ Akun APRO BC <b>${esc(owner.username)}</b> berhasil terhubung. Kembali ke aplikasi.`;
    }
  }
  await callTelegram(token, 'sendMessage', { chat_id: msg.chat.id, text: reply, parse_mode: 'HTML' }).catch(() => {});
}

export function startTelegramPolling() {
  let offset = 0;
  let lastToken = '';
  const loop = async () => {
    for (;;) {
      let token = '';
      try { token = (await getSettings()).telegram_bot_token; } catch { /* database belum siap */ }
      if (!token) { await new Promise((r) => setTimeout(r, 15000)); continue; }
      if (token !== lastToken) { lastToken = token; offset = 0; await callTelegram(token, 'deleteWebhook').catch(() => {}); }
      try {
        const updates = await callTelegram(token, 'getUpdates', { offset, timeout: 25, allowed_updates: ['message'] }, 35000);
        for (const u of updates) {
          offset = u.update_id + 1;
          await handleUpdate(token, u).catch((e) => console.error('[telegram] update gagal:', e.message));
        }
      } catch (err) {
        if (!/abort/i.test(err.message)) console.error('[telegram] polling:', err.message);
        await new Promise((r) => setTimeout(r, 10000));
      }
    }
  };
  loop();
}
export const _test = { handleUpdate };
