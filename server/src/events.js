// Kejadian untuk notifikasi bersuara di aplikasi blaster: penarikan diproses & kampanye baru dijalankan.
// Teks dibuat di server dalam bahasa aplikasi (APK mengirim ?lang=) karena tampil sebagai notifikasi Android.
import { pool } from './db.js';
import { LANGS } from './lang.js';

const rp = (n) => `Rp${new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0))}`;
const usdt = (n) => `${Number(n || 0).toFixed(2)} USDT`;

const T = {
  id: {
    campaign_t: 'Kampanye baru dimulai!', campaign_b: 'Ada pesan baru untuk dikirim. Buka APRO BC lalu tekan START untuk mulai dapat reward.',
    paid_t: 'Penarikan dibayar ✅', paid_b: '{amount} ke {method} sudah dikirim. Cek rekening kamu.',
    rejected_t: 'Penarikan ditolak', rejected_b: '{amount} dikembalikan ke saldo.{note}',
  },
  en: {
    campaign_t: 'New campaign started!', campaign_b: 'There are new messages to send. Open APRO BC and tap START to start earning.',
    paid_t: 'Withdrawal paid ✅', paid_b: '{amount} to {method} has been sent. Check your account.',
    rejected_t: 'Withdrawal rejected', rejected_b: '{amount} has been returned to your balance.{note}',
  },
  zh: {
    campaign_t: '新活动开始了！', campaign_b: '有新消息需要发送。打开 APRO BC 点击 START 开始赚取奖励。',
    paid_t: '提现已到账 ✅', paid_b: '{amount} 已发送到 {method}，请查看你的账户。',
    rejected_t: '提现被拒绝', rejected_b: '{amount} 已退回余额。{note}',
  },
  hi: {
    campaign_t: 'नया कैंपेन शुरू!', campaign_b: 'भेजने के लिए नए मैसेज हैं। APRO BC खोलें और कमाई शुरू करने के लिए START दबाएँ।',
    paid_t: 'निकासी का भुगतान हुआ ✅', paid_b: '{amount} {method} पर भेज दिए गए। अपना अकाउंट जाँचें।',
    rejected_t: 'निकासी अस्वीकृत', rejected_b: '{amount} बैलेंस में लौटा दिए गए।{note}',
  },
  ur: {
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
export async function eventsFor(userId, since, lang) {
  const L = T[LANGS.includes(lang) ? lang : 'en'];
  const { rows: [{ now }] } = await pool.query('select now() as now');
  const t = since ? new Date(since) : null;
  if (!t || Number.isNaN(t.getTime())) return { now, events: [] };
  const events = [];
  const { rows: wds } = await pool.query(
    `select id, status, amount, fee, method, note, usdt_network, usdt_amount from withdrawals
     where user_id = $1 and status in ('approved', 'rejected') and processed_at > $2 and processed_at <= $3
     order by processed_at limit 5`, [userId, t, now],
  );
  for (const w of wds) {
    if (w.status === 'approved') {
      const amount = w.usdt_network ? usdt(w.usdt_amount) : rp(Number(w.amount) - Number(w.fee || 0));
      events.push({ id: `wd${w.id}`, type: 'withdraw', title: L.paid_t, body: fill(L.paid_b, { amount, method: w.method }) });
    } else {
      events.push({ id: `wd${w.id}`, type: 'withdraw', title: L.rejected_t, body: fill(L.rejected_b, { amount: rp(w.amount), note: w.note ? ` (${w.note})` : '' }) });
    }
  }
  const { rows: camps } = await pool.query(
    `select count(*)::int as n from campaigns where status = 'running' and started_at > $1 and started_at <= $2`, [t, now],
  );
  if (camps[0].n > 0) events.push({ id: `c${new Date(now).getTime()}`, type: 'campaign', title: L.campaign_t, body: L.campaign_b });
  return { now, events };
}
