// Sesi WhatsApp nomor pantau (pancingan): server tersambung ke WhatsApp sebagai perangkat tertaut
// (seperti WhatsApp Web) untuk setiap nomor pantau, lalu mencatat pesan yang masuk.
//
// - Ditautkan dari panel admin: scan QR, atau kode pairing (masukkan nomor).
// - Pesan masuk TIDAK PERNAH ditandai dibaca (tidak ada centang biru dari sisi server) dan server tidak
//   tampil "online". Server hanya mengirim tanda "diterima" (centang 2) seperti HP biasa.
// - Kunci sesi disimpan di database (tabel seed_auth): tetap tertaut setelah restart / redeploy.
// - Putus sambungan: disambung ulang otomatis. Dikeluarkan dari HP / diblokir WhatsApp: nomor berhenti
//   dipakai untuk pemeriksaan (tugas pancingan otomatis memakai nomor lain yang masih tersambung).
import { pool } from './db.js';
import { recordSeedTamper } from './seeds.js';

const digits = (v) => String(v ?? '').replace(/\D/g, '');
const jidUser = (jid) => digits(String(jid || '').split('@')[0].split(':')[0]);

let lib = null;
async function baileys() {
  if (!lib) lib = await import('baileys');
  return lib;
}

/**
 * Versi WhatsApp Web terbaru (dibaca dari web.whatsapp.com, disimpan 6 jam). Versi bawaan Baileys cepat usang
 * dan ditolak WhatsApp dengan kode 405.
 */
let waVersion = null;
let waVersionAt = 0;
async function latestVersion(B) {
  if (waVersion && Date.now() - waVersionAt < 6 * 3600_000) return waVersion;
  try {
    const r = await B.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) });
    if (r?.version?.length === 3 && r.isLatest !== false) { waVersion = r.version; waVersionAt = Date.now(); return waVersion; }
  } catch { /* coba sumber berikutnya */ }
  try {
    const r = await B.fetchLatestBaileysVersion();
    if (r?.version?.length === 3) { waVersion = r.version; waVersionAt = Date.now() - 5 * 3600_000; return waVersion; }
  } catch { /* pakai bawaan */ }
  return undefined;
}

/** Logger sunyi (Baileys sangat cerewet); galat penting tetap ke konsol. */
const logger = {
  level: 'silent',
  child() { return logger; },
  trace() {}, debug() {}, info() {}, warn() {},
  error(...a) { if (process.env.SEED_DEBUG) console.error('[nomor pantau]', ...a); },
  fatal(...a) { console.error('[nomor pantau]', ...a); },
};

// ---------------------------------------------------------------- penyimpanan kunci sesi di database
async function dbAuthState(seedId, B) {
  const { BufferJSON, initAuthCreds, proto } = B;
  const enc = (v) => JSON.parse(JSON.stringify(v, BufferJSON.replacer));
  const dec = (v) => JSON.parse(JSON.stringify(v), BufferJSON.reviver);
  const { rows } = await pool.query(`select value from seed_auth where seed_id = $1 and key = 'creds'`, [seedId]);
  const creds = rows[0] ? dec(rows[0].value) : initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        async get(type, ids) {
          const keys = ids.map((id) => `${type}-${id}`);
          const { rows: kr } = await pool.query('select key, value from seed_auth where seed_id = $1 and key = any($2)', [seedId, keys]);
          const found = new Map(kr.map((r) => [r.key, r.value]));
          const out = {};
          for (const id of ids) {
            let v = found.get(`${type}-${id}`);
            if (v === undefined) continue;
            v = dec(v);
            if (type === 'app-state-sync-key' && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
            out[id] = v;
          }
          return out;
        },
        async set(data) {
          const c = await pool.connect();
          try {
            await c.query('begin');
            for (const category of Object.keys(data)) {
              for (const id of Object.keys(data[category])) {
                const v = data[category][id];
                const key = `${category}-${id}`;
                if (v) {
                  await c.query(
                    `insert into seed_auth (seed_id, key, value) values ($1, $2, $3::jsonb)
                     on conflict (seed_id, key) do update set value = excluded.value`,
                    [seedId, key, JSON.stringify(enc(v))],
                  );
                } else {
                  await c.query('delete from seed_auth where seed_id = $1 and key = $2', [seedId, key]);
                }
              }
            }
            await c.query('commit');
          } catch (e) {
            await c.query('rollback').catch(() => {});
            throw e;
          } finally {
            c.release();
          }
        },
      },
    },
    saveCreds: () => pool.query(
      `insert into seed_auth (seed_id, key, value) values ($1, 'creds', $2::jsonb)
       on conflict (seed_id, key) do update set value = excluded.value`,
      [seedId, JSON.stringify(enc(creds))],
    ),
  };
}

// ---------------------------------------------------------------- sesi
/** id nomor pantau -> { sock, qr, pairCode, pairPhone, attempt, stopping, registered, timer } */
const sessions = new Map();

const setStatus = (id, status, detail = null, extra = '') => pool.query(
  `update seed_numbers set status = $2, status_detail = $3 ${extra} where id = $1`, [id, status, detail],
).catch((e) => console.error('[nomor pantau] simpan status gagal:', e.message));

function stopSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  s.stopping = true;
  clearTimeout(s.timer);
  try { s.sock?.end(undefined); } catch { /* sudah tertutup */ }
  sessions.delete(id);
}

/** Isi pesan teks / keterangan gambar (termasuk pesan sementara & sekali lihat). */
function messageBody(m) {
  let msg = m?.message;
  for (let i = 0; i < 4 && msg; i++) {
    const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message
      || msg.documentWithCaptionMessage?.message || msg.editedMessage?.message;
    if (!inner) break;
    msg = inner;
  }
  if (!msg || msg.protocolMessage || msg.reactionMessage) return null;
  const content = Object.keys(msg).filter((k) => msg[k] && !['messageContextInfo', 'senderKeyDistributionMessage'].includes(k));
  if (!content.length) return null;
  return String(msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption
    || msg.videoMessage?.caption || msg.documentMessage?.caption || '');
}

function unwrap(msg) {
  for (let i = 0; i < 4 && msg; i++) {
    const inner = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.viewOnceMessageV2?.message;
    if (!inner) break;
    msg = inner;
  }
  return msg;
}

const textKey = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 500);

async function onTamper(seedId, msgId, revoke, editedBody) {
  const { rows } = await pool.query(
    `update seed_receipts set ${revoke ? 'revoked_at = coalesce(revoked_at, now())' : 'edited_at = now(), edited_body = $3'}
     where seed_id = $1 and msg_id = $2 returning id, target_id, body`,
    revoke ? [seedId, msgId] : [seedId, msgId, (editedBody || '').slice(0, 1000)],
  );
  const r = rows[0];
  if (!r?.target_id) return; // belum dinilai: ditangani saat penilaian
  // Edit kecil (salah ketik) tidak dihitung; isi pesan berubah = promo tidak lagi sampai.
  if (!revoke && textKey(editedBody) === textKey(r.body)) return;
  await recordSeedTamper(Number(r.target_id), revoke ? 'revoked' : 'edited');
}

async function onUpdates(id, updates) {
  for (const u of updates || []) {
    const k = u?.key;
    if (!k?.id || k.fromMe) continue;
    const up = u.update || {};
    const revoke = up.messageStubType === 1 || ('message' in up && up.message === null);
    const editMsg = up.message?.editedMessage?.message || up.message?.protocolMessage?.editedMessage || null;
    if (!revoke && !editMsg) continue;
    await onTamper(id, String(k.id), revoke, revoke ? null : messageBody({ message: editMsg }))
      .catch((e) => console.error('[nomor pantau] catat tarik/edit gagal:', e.message));
  }
}

async function onMessages(id, sock, messages) {
  for (const m of messages || []) {
    const k = m?.key;
    if (!k || k.fromMe) continue;
    const jid = String(k.remoteJid || '');
    if (!jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) continue;
    // Pesan ditarik ("hapus untuk semua orang") / diedit oleh pengirim.
    const proto = unwrap(m?.message)?.protocolMessage;
    if (proto?.key?.id && (proto.type === 0 || proto.type === 'REVOKE' || proto.type === 14 || proto.type === 'MESSAGE_EDIT')) {
      const revoke = proto.type === 0 || proto.type === 'REVOKE';
      const edited = revoke ? null : messageBody({ message: proto.editedMessage });
      await onTamper(id, String(proto.key.id), revoke, edited).catch((e) => console.error('[nomor pantau] catat tarik/edit gagal:', e.message));
      continue;
    }
    const body = messageBody(m);
    if (body === null) continue;
    const cands = [k.remoteJid, k.remoteJidAlt, k.senderPn, k.participantAlt].filter(Boolean).map(String);
    const lid = cands.find((j) => j.endsWith('@lid')) || null;
    let phone = jidUser(cands.find((j) => j.endsWith('@s.whatsapp.net')));
    if (!phone && lid) {
      try { phone = jidUser(await sock.signalRepository?.lidMapping?.getPNForLID?.(lid)); } catch { /* tidak diketahui */ }
    }
    const ts = Number(m.messageTimestamp) || null;
    await pool.query(
      `insert into seed_receipts (seed_id, sender_phone, sender_lid, body, msg_id, received_at)
       values ($1, $2, $3, $4, $5, coalesce(to_timestamp($6), now()))
       on conflict (seed_id, msg_id) where msg_id is not null do nothing`,
      [id, phone || null, lid ? lid.split('@')[0] : null, body.slice(0, 1000), k.id || null, ts],
    ).catch((e) => console.error('[nomor pantau] simpan pesan gagal:', e.message));
  }
}

/**
 * Sambungkan nomor pantau. `pairPhone` (opsional): minta kode pairing untuk nomor itu, bukan QR.
 * Belum tertaut: QR / kode diperbarui sampai ditautkan atau kedaluwarsa (lalu berhenti).
 */
async function connect(id, { pairPhone = null } = {}) {
  const prev = sessions.get(id);
  const attempt = prev?.attempt || 0;
  stopSession(id);
  const B = await baileys();
  const makeWASocket = B.default || B.makeWASocket;
  const { state, saveCreds } = await dbAuthState(id, B);
  const version = await latestVersion(B);
  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: state.creds, keys: B.makeCacheableSignalKeyStore(state.keys, logger) },
    logger,
    browser: B.Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined,
  });
  const sess = { sock, qr: null, pairCode: null, pairPhone: digits(pairPhone) || null, attempt, stopping: false, registered: !!state.creds.registered, timer: null };
  sessions.set(id, sess);
  sock.ev.on('creds.update', () => { saveCreds().catch((e) => console.error('[nomor pantau] simpan sesi gagal:', e.message)); });
  sock.ev.on('messages.upsert', ({ messages }) => { onMessages(id, sock, messages); });
  // Sebagian versi WhatsApp / Baileys mengabarkan tarik / edit lewat messages.update (bukan pesan protokol).
  sock.ev.on('messages.update', (updates) => { onUpdates(id, updates); });
  sock.ev.on('connection.update', async (u) => {
    if (sess.stopping) return;
    if (u.qr) {
      sess.qr = u.qr;
      if (sess.pairPhone && !sess.pairCode && !state.creds.registered) {
        try {
          const code = await sock.requestPairingCode(sess.pairPhone);
          sess.pairCode = code && code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
        } catch (e) { await setStatus(id, 'pairing', `Kode pairing gagal dibuat: ${e.message}`); return; }
      }
      await setStatus(id, 'pairing', null);
    }
    if (u.connection === 'open') {
      sess.qr = null;
      sess.pairCode = null;
      sess.attempt = 0;
      sess.registered = true;
      const phone = jidUser(sock.user?.id);
      try {
        await pool.query(
          `update seed_numbers set phone = $2, status = 'connected', status_detail = null, connected_at = now(),
             offline_since = null, last_seen_at = now() where id = $1`,
          [id, phone || null],
        );
      } catch (e) {
        if (e.code !== '23505') throw e;
        // Nomor ini sudah tertaut di baris nomor pantau lain.
        await setStatus(id, 'logged_out', `Nomor +${phone} sudah terdaftar sebagai nomor pantau lain`);
        sess.stopping = true;
        try { await sock.logout(); } catch { /* */ }
        await pool.query('delete from seed_auth where seed_id = $1', [id]);
        sessions.delete(id);
      }
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode;
      const R = B.DisconnectReason;
      if (code === R.loggedOut) {
        sessions.delete(id);
        await pool.query('delete from seed_auth where seed_id = $1', [id]);
        await setStatus(id, 'logged_out', 'Perangkat dikeluarkan dari HP (Perangkat tertaut). Tautkan ulang untuk memakai nomor ini.',
          ', offline_since = coalesce(offline_since, now())');
        return;
      }
      if (code === R.forbidden) {
        sessions.delete(id);
        await setStatus(id, 'banned', 'Nomor diblokir / dibatasi WhatsApp', ', offline_since = coalesce(offline_since, now())');
        return;
      }
      if (code === 405) waVersionAt = 0;
      if (code === R.restartRequired) { connect(id).catch((e) => console.error('[nomor pantau]', e.message)); return; }
      if (!state.creds.registered) {
        // QR / kode pairing kedaluwarsa tanpa ditautkan: berhenti, admin menekan "Tautkan" lagi.
        sessions.delete(id);
        await setStatus(id, 'disconnected', sess.qr || sess.pairCode
          ? 'Belum tertaut: QR / kode kedaluwarsa. Klik Tautkan untuk mencoba lagi.'
          : `Gagal terhubung ke server WhatsApp (${code || 'jaringan'}). Klik Tautkan untuk mencoba lagi.`);
        return;
      }
      await setStatus(id, 'disconnected', `Terputus (${code || 'jaringan'}), menyambung ulang…`, ', offline_since = coalesce(offline_since, now())');
      const wait = Math.min(300_000, 5000 * 2 ** Math.min(sess.attempt, 6));
      sess.attempt += 1;
      sess.timer = setTimeout(() => { if (!sess.stopping) connect(id).catch((e) => console.error('[nomor pantau]', e.message)); }, wait);
      sess.timer.unref?.();
    }
  });
  return sess;
}

// ---------------------------------------------------------------- dipakai server & admin
let started = false;

/** Dipanggil saat server start: sambungkan semua nomor pantau yang sudah tertaut. */
export async function startSeedMonitor() {
  if (started) return;
  started = true;
  const { rows } = await pool.query(
    `select id from seed_numbers where deleted_at is null and status in ('connected', 'disconnected') and exists (select 1 from seed_auth a where a.seed_id = seed_numbers.id and a.key = 'creds')`,
  );
  for (const r of rows) connect(Number(r.id)).catch((e) => console.error('[nomor pantau] gagal tersambung:', e.message));
  // Detak: nomor yang benar-benar tersambung ditandai hidup tiap menit.
  setInterval(() => {
    const ids = [...sessions.entries()].filter(([, s]) => s.sock?.user && s.registered && !s.qr).map(([id]) => id);
    if (ids.length) pool.query('update seed_numbers set last_seen_at = now() where id = any($1) and status = $2', [ids, 'connected']).catch(() => {});
  }, 60_000).unref();
}

/** Mulai menautkan (QR, atau kode pairing bila `phone` diisi). Sesi lama nomor ini dihapus. */
export async function startPairing(id, { phone = null } = {}) {
  stopSession(id);
  await pool.query('delete from seed_auth where seed_id = $1', [id]);
  await pool.query(`update seed_numbers set status = 'pairing', status_detail = null where id = $1`, [id]);
  await connect(id, { pairPhone: phone });
}

/** Keadaan penautan untuk panel admin: QR (svg) / kode pairing. */
export async function pairingInfo(id) {
  const s = sessions.get(id);
  let qrSvg = null;
  if (s?.qr && !s.pairPhone) {
    const QR = await import('qrcode');
    qrSvg = await (QR.default || QR).toString(s.qr, { type: 'svg', margin: 1, width: 260 });
  }
  return { qr_svg: qrSvg, pair_code: s?.pairCode || null, session: !!s };
}

/** Keluarkan perangkat (logout dari WhatsApp) dan hapus sesi. */
export async function unlinkSeed(id) {
  const s = sessions.get(id);
  if (s) {
    s.stopping = true;
    clearTimeout(s.timer);
    try { await s.sock?.logout(); } catch { /* sudah putus */ }
    try { s.sock?.end(undefined); } catch { /* */ }
    sessions.delete(id);
  }
  await pool.query('delete from seed_auth where seed_id = $1', [id]);
  await setStatus(id, 'logged_out', 'Dikeluarkan oleh admin', ', offline_since = coalesce(offline_since, now())');
}

export const isLive = (id) => !!sessions.get(Number(id))?.sock?.user;

let registeredOverride = null;
/**
 * Cek nomor terdaftar di WhatsApp lewat salah satu nomor pantau yang tersambung (dipakai untuk nomor jebakan).
 * Mengembalikan Map nomor -> terdaftar (true/false), atau null bila tidak bisa dicek (tidak ada sesi / gagal).
 * Nomor pantau itu sendiri ikut dicek sebagai kontrol: bila tidak terbaca terdaftar, hasilnya tidak dipercaya.
 */
export async function waRegistered(phones) {
  const list = [...new Set((phones || []).map((p) => digits(p)).filter(Boolean))];
  if (!list.length) return new Map();
  if (registeredOverride) return registeredOverride(list);
  const live = [...sessions.values()].filter((x) => x.sock?.user && x.registered && !x.qr);
  if (!live.length) return null;
  const sock = live[Math.floor(Math.random() * live.length)].sock;
  const self = jidUser(sock.user.id);
  try {
    const res = await Promise.race([
      sock.onWhatsApp(...[...list, self].map((p) => `${p}@s.whatsapp.net`)),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15_000)),
    ]);
    if (!Array.isArray(res)) return null;
    const found = new Set(res.filter((r) => r?.exists).map((r) => jidUser(r.jid)));
    if (!found.has(self)) return null; // kontrol gagal: jawaban WhatsApp tidak bisa dipercaya
    return new Map(list.map((p) => [p, found.has(p)]));
  } catch {
    return null;
  }
}

// Untuk tes: simulasi pesan masuk tanpa WhatsApp.
export const _test = { onMessages, onUpdates, messageBody, setRegistered: (fn) => { registeredOverride = fn; } };
