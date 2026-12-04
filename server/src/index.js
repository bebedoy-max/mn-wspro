import { createApp } from './app.js';
import { releaseExpiredClaims, requeueRounds } from './tasks.js';
import { runSchedules } from './events.js';
import { startTelegramPolling } from './telegram.js';

const port = Number(process.env.PORT || 3000);
createApp().listen(port, () => {
  console.log(`APRO BC server berjalan di http://localhost:${port} (admin: /admin)`);
});

// Ronde kirim ulang: setiap menit, pesan tanpa reward yang lewat masa tunggu diantre ulang ke worker lain.
setInterval(() => {
  releaseExpiredClaims().catch((e) => console.error('lepas klaim gagal:', e.message));
  runSchedules().then((n) => { if (n) console.log(`notifikasi terjadwal: ${n} dikirim`); }).catch((e) => console.error('[push]', e.message));
  requeueRounds().then((n) => { if (n) console.log(`ronde: ${n} pesan diantre ulang`); })
    .catch((e) => console.error('ronde gagal:', e.message));
}, 60_000).unref();

// Bot Telegram (hubungkan akun worker) berjalan bila token diisi di Pengaturan.
startTelegramPolling();
