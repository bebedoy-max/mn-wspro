// Isi data dinamis landing page dari server (tarif, minimal penarikan, versi APK, kontak support).
// Label versi mengikuti bahasa halaman (<html data-ver="...">).
(async () => {
  const rp = (n) => 'Rp' + new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0));
  const mb = (b) => (b ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : '');
  let d = null;
  try { d = await (await fetch('/api/public/landing')).json(); } catch { /* tampilkan teks bawaan */ }
  if (!d) return;
  const set = (k, v) => document.querySelectorAll(`[data-k="${k}"]`).forEach((el) => { el.textContent = v; });
  const best = Math.max(Number(d.reward_image) || 0, Number(d.reward_text) || 0);
  if (best) set('reward', rp(best));
  if (d.reward_image) set('reward_image', rp(d.reward_image));
  if (d.reward_text) set('reward_text', rp(d.reward_text));
  if (d.min_withdraw) set('min_withdraw', rp(d.min_withdraw));
  if (d.referral_l1) set('referral', rp(d.referral_l1));
  else document.querySelectorAll('[data-if="referral"]').forEach((el) => el.remove());
  if (!d.usdt) document.querySelectorAll('[data-if="usdt"]').forEach((el) => el.remove());
  const ver = document.documentElement.dataset.ver || 'Version';
  if (d.apk) set('apk', `${ver} ${d.apk.version_name}${d.apk.size ? ' · ' + mb(d.apk.size) : ''}`);
  const tg = d.support_telegram;
  document.querySelectorAll('[data-tg]').forEach((el) => {
    if (tg) { el.href = `https://t.me/${tg}`; el.querySelectorAll('[data-k="tg"]').forEach((x) => { x.textContent = '@' + tg; }); }
    else el.remove();
  });
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });
})();
