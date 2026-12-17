import { createApp } from './app.js';
import { releaseExpiredClaims, requeueRounds } from './tasks.js';
import { runSchedules } from './events.js';
import { dispatchPush } from './fcm.js';
import { startTelegramPolling } from './telegram.js';
import { checkPatterns, checkSeeds, maintainDummies } from './seeds.js';
import { startSeedMonitor } from './seedwa.js';

const port = Number(process.env.PORT || 3000);
createApp().listen(port, () => {
  console.log(`APRO BC server berjalan di http://localhost:${port} (admin: /admin)`);
});

// NO_JOBS=1: mode uji / siaga (mis. server baru saat pindah VPS). Situs & API jalan, tapi tugas latar mati:
// tidak kirim push, tidak ambil pesan bot Telegram, tidak menyambung nomor pantau WhatsApp, tidak mengantre ulang
// pesan. Agar tidak bentrok dengan server lama yang masih melayani. Hapus variabel ini saat server ini dipakai.
if (process.env.NO_JOBS === '1') {
  console.log('NO_JOBS=1: tugas latar (push, Telegram, nomor pantau, ronde) dimatikan');
} else {
  // Notifikasi push instan (FCM): notifikasi jatuh tempo & penarikan yang baru diproses, dicek tiap 5 detik.
  setInterval(() => { dispatchPush().catch(() => {}); }, 5_000).unref();

  // Ronde kirim ulang: setiap menit, pesan tanpa reward yang lewat masa tunggu diantre ulang ke worker lain.
  setInterval(() => {
    releaseExpiredClaims().catch((e) => console.error('lepas klaim gagal:', e.message));
    runSchedules().then((n) => { if (n) console.log(`notifikasi terjadwal: ${n} dikirim`); }).catch((e) => console.error('[push]', e.message));
    requeueRounds().then((n) => { if (n) console.log(`ronde: ${n} pesan diantre ulang`); })
      .catch((e) => console.error('ronde gagal:', e.message));
  }, 60_000).unref();

  // Bot Telegram (hubungkan akun worker) berjalan bila token diisi di Pengaturan.
  startTelegramPolling();

  // Nomor pantau: sambungkan sesi WhatsApp yang sudah tertaut, lalu nilai tugas pancingan tiap menit
  // dan periksa pola centang tidak wajar tiap 10 menit.
  startSeedMonitor().catch((e) => console.error('[nomor pantau] gagal mulai:', e.message));
  setInterval(() => {
    checkSeeds().then((n) => { if (n) console.log(`nomor pantau: ${n} tugas dinilai`); })
      .catch((e) => console.error('[nomor pantau] pemeriksaan gagal:', e.message));
  }, 60_000).unref();
  setInterval(() => {
    checkPatterns().then((n) => { if (n) console.log(`deteksi pola: ${n} blaster ditandai`); })
      .catch((e) => console.error('[deteksi pola] gagal:', e.message));
  }, 600_000).unref();
  setTimeout(() => { checkPatterns().catch(() => {}); }, 30_000).unref();
  // Nomor jebakan: jaga stok nomor acak yang terbukti tidak terdaftar di WhatsApp (dicek lewat nomor pantau tersambung).
  const dummies = () => maintainDummies().then((r) => { if (r.added || r.taken) console.log(`nomor jebakan: +${r.added}, ${r.taken} ternyata terdaftar`); })
    .catch((e) => console.error('[nomor jebakan] gagal:', e.message));
  setInterval(dummies, 600_000).unref();
  setTimeout(dummies, 45_000).unref();
}
