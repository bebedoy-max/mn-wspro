// Kejadian untuk notifikasi bersuara di aplikasi blaster: penarikan diproses & kampanye baru dijalankan.
// Teks dibuat di server dalam bahasa aplikasi (APK mengirim ?lang=) karena tampil sebagai notifikasi Android.
import { pool } from './db.js';
import { LANGS } from './lang.js';
import { getSettings } from './settings.js';

const rp = (n) => `Rp${new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0))}`;
const usdt = (n) => `${Number(n || 0).toFixed(2)} USDT`;

const T = {
  id: {
    update_t: 'Update APRO BC {version} tersedia 🚀', update_b: 'Buka APRO BC lalu pasang versi terbaru.',
    data_t: 'Data baru masuk!', data_b: 'Nomor baru sudah ditambahkan ke kampanye. Buka APRO BC lalu tekan START.',
    campaign_t: 'Kampanye baru dimulai!', campaign_b: 'Ada pesan baru untuk dikirim. Buka APRO BC lalu tekan START untuk mulai dapat reward.',
    paid_t: 'Penarikan dibayar ✅', paid_b: '{amount} ke {method} sudah dikirim. Cek rekening kamu.',
    rejected_t: 'Penarikan ditolak', rejected_b: '{amount} dikembalikan ke saldo.{note}',
  },
  en: {
    update_t: 'APRO BC {version} update available 🚀', update_b: 'Open APRO BC and install the latest version.',
    data_t: 'New data added!', data_b: 'New numbers were added to the campaign. Open APRO BC and tap START.',
    campaign_t: 'New campaign started!', campaign_b: 'There are new messages to send. Open APRO BC and tap START to start earning.',
    paid_t: 'Withdrawal paid ✅', paid_b: '{amount} to {method} has been sent. Check your account.',
    rejected_t: 'Withdrawal rejected', rejected_b: '{amount} has been returned to your balance.{note}',
  },
  zh: {
    update_t: 'APRO BC {version} 更新已发布 🚀', update_b: '打开 APRO BC 安装最新版本。',
    data_t: '新数据已加入！', data_b: '活动中已加入新号码。打开 APRO BC 点击 START。',
    campaign_t: '新活动开始了！', campaign_b: '有新消息需要发送。打开 APRO BC 点击 START 开始赚取奖励。',
    paid_t: '提现已到账 ✅', paid_b: '{amount} 已发送到 {method}，请查看你的账户。',
    rejected_t: '提现被拒绝', rejected_b: '{amount} 已退回余额。{note}',
  },
  hi: {
    update_t: 'APRO BC {version} अपडेट उपलब्ध 🚀', update_b: 'APRO BC खोलें और नया संस्करण इंस्टॉल करें।',
    data_t: 'नया डेटा आया!', data_b: 'कैंपेन में नए नंबर जोड़े गए हैं। APRO BC खोलें और START दबाएँ।',
    campaign_t: 'नया कैंपेन शुरू!', campaign_b: 'भेजने के लिए नए मैसेज हैं। APRO BC खोलें और कमाई शुरू करने के लिए START दबाएँ।',
    paid_t: 'निकासी का भुगतान हुआ ✅', paid_b: '{amount} {method} पर भेज दिए गए। अपना अकाउंट जाँचें।',
    rejected_t: 'निकासी अस्वीकृत', rejected_b: '{amount} बैलेंस में लौटा दिए गए।{note}',
  },
  ur: {
    update_t: 'APRO BC {version} اپڈیٹ دستیاب 🚀', update_b: 'APRO BC کھولیں اور نیا ورژن انسٹال کریں۔',
    data_t: 'نیا ڈیٹا آ گیا!', data_b: 'کیمپین میں نئے نمبر شامل کیے گئے ہیں۔ APRO BC کھولیں اور START دبائیں۔',
    campaign_t: 'نئی کیمپین شروع!', campaign_b: 'بھیجنے کے لیے نئے میسج ہیں۔ APRO BC کھولیں اور کمائی شروع کرنے کے لیے START دبائیں۔',
    paid_t: 'نکاسی ادا ہو گئی ✅', paid_b: '{amount} {method} پر بھیج دیے گئے۔ اپنا اکاؤنٹ چیک کریں۔',
    rejected_t: 'نکاسی مسترد', rejected_b: '{amount} بیلنس میں واپس کر دیے گئے۔{note}',
  },
};
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

/**
 * Kejadian setelah waktu `since` (ISO, dari panggilan sebelumnya). Tanpa `since`: hanya mengembalikan
 * waktu server sekarang sebagai titik awal (tidak ada notifikasi lama yang menumpuk).
 */
export async function eventsFor(userId, since, lang, pushOn = false) {
  // Dengan push: 30 detik terakhir ditunda agar pengirim push (tiap 5 dtk) menandainya dulu (tidak tampil dobel).
  const { rows: [{ now }] } = await pool.query(`select now() - make_interval(secs => $1) as now`, [pushOn ? 30 : 0]);
  const t = since ? new Date(since) : null;
  if (!t || Number.isNaN(t.getTime())) return { now, events: [] };
  const events = [];
  const s = await getSettings();
  const { rows: wds } = !s.notif_wd ? { rows: [] } : await pool.query(
    `select id, status, amount, fee, method, note, usdt_network, usdt_amount from withdrawals
     where user_id = $1 and status in ('approved', 'rejected') and processed_at > $2 and processed_at <= $3 ${pushOn ? 'and pushed_at is null' : ''}
     order by processed_at limit 5`, [userId, t, now],
  );
  for (const w of wds) events.push(wdEvent(w, lang));
  // Notifikasi dari admin (manual / terjadwal) dan pemicu otomatis (kampanye baru, data baru, jadwal harian).
  const { rows: push } = await pool.query(
    `select id, title, body, source, schedule_key, link from push_notifications
     where send_at > $2 and send_at <= $3 and (user_id is null or user_id = $1) ${pushOn ? 'and pushed_at is null' : ''}
     order by send_at limit 5`, [userId, t, now],
  );
  for (const n of push) events.push(pushEvent(n, lang));
  return { now, events };
}

const langOf = (lang) => T[LANGS.includes(lang) ? lang : 'en'];

/** Teks notifikasi penarikan diproses (dipakai polling /events dan push FCM; id sama = tidak dobel di HP). */
export function wdEvent(w, lang) {
  const L = langOf(lang);
  if (w.status === 'approved') {
    const amount = w.usdt_network ? usdt(w.usdt_amount) : rp(Number(w.amount) - Number(w.fee || 0));
    return { id: `wd${w.id}`, type: 'withdraw', title: L.paid_t, body: fill(L.paid_b, { amount, method: w.method }) };
  }
  return { id: `wd${w.id}`, type: 'withdraw', title: L.rejected_t, body: fill(L.rejected_b, { amount: rp(w.amount), note: w.note ? ` (${w.note})` : '' }) };
}

/** Teks notifikasi dari admin / pemicu otomatis. */
export function pushEvent(n, lang) {
  const L = langOf(lang);
  // Update APK: judul menyimpan nama versi, isi = catatan rilis dari admin (kosong = teks bawaan).
  if (n.source === 'update') {
    return { id: `n${n.id}`, type: 'update', title: fill(L.update_t, { version: n.title || '' }), body: n.body || L.update_b, code: n.schedule_key?.split(':')[1] };
  }
  const def = n.source === 'campaign' ? [L.campaign_t, L.campaign_b] : n.source === 'data' ? [L.data_t, L.data_b] : ['APRO BC', ''];
  const ev = { id: `n${n.id}`, type: n.source, title: n.title || def[0], body: n.body || def[1] };
  if (n.link) ev.link = n.link; // ketuk notif -> buka browser ke link (promosi)
  return ev;
}

/** Notifikasi ke semua blaster (atau satu blaster), langsung atau terjadwal. */
export async function queuePush({ title = null, body = null, link = null, userId = null, sendAt = null, source = 'manual', scheduleKey = null, createdBy = null }, db = pool) {
  const { rows } = await db.query(
    `insert into push_notifications (title, body, link, user_id, send_at, source, schedule_key, created_by)
     values ($1, $2, $3, $4, coalesce($5, now()), $6, $7, $8)
     on conflict (schedule_key) where schedule_key is not null do nothing returning *`,
    [title || null, body || null, link || null, userId, sendAt, source, scheduleKey, createdBy],
  );
  return rows[0] ?? null;
}

/** Pemicu otomatis: kampanye dijalankan admin. */
export async function onCampaignStarted() {
  const s = await getSettings();
  if (s.notif_campaign) await queuePush({ title: s.notif_campaign_title, body: s.notif_campaign_body, source: 'campaign' });
}

/** Pemicu otomatis: nomor baru masuk ke kampanye yang sedang berjalan (maks 1 notifikasi per 10 menit). */
export async function onDataAdded() {
  const s = await getSettings();
  if (!s.notif_data) return;
  const { rowCount } = await pool.query(
    `select 1 from push_notifications where source = 'data' and send_at > now() - interval '10 minutes' limit 1`,
  );
  if (!rowCount) await queuePush({ title: s.notif_data_title, body: s.notif_data_body, source: 'data' });
}

/** Jadwal harian (jam WIB): dicek tiap menit oleh server; kunci per jadwal per tanggal mencegah dobel. */
export async function runSchedules(nowMs = Date.now()) {
  const s = await getSettings();
  const wib = new Date(nowMs + 7 * 3600_000);
  const day = wib.toISOString().slice(0, 10);
  const minutes = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  let sent = 0;
  for (const j of s.notif_schedules) {
    if (!j.enabled) continue;
    const [h, m] = j.time.split(':').map(Number);
    const diff = minutes - (h * 60 + m);
    if (diff < 0 || diff > 5) continue; // toleransi 5 menit bila server sempat sibuk/restart
    if (await queuePush({ title: j.title, body: j.body, source: 'schedule', scheduleKey: `${j.id}:${day}` })) sent++;
  }
  return sent;
}

/** Pemicu otomatis: APK versi baru diunggah admin -> push ke semua blaster (sekali per build). */
export async function onAppRelease(release) {
  const s = await getSettings();
  if (!s.notif_update || !release) return;
  await queuePush({
    title: release.version_name, body: release.notes || null, source: 'update', scheduleKey: `apk:${release.version_code}`,
  });
}
