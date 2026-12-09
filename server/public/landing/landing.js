// Isi data dinamis landing page dari server (tarif, minimal penarikan, versi APK, kontak support).
// Label versi mengikuti bahasa halaman (<html data-ver="...">).
// Tombol unduh: APK (hijau, logo Android) dan PC (biru, logo Windows), desain sama, di landing HP maupun PC.
(() => {
  const lang = (document.documentElement.lang || 'id').slice(0, 2);
  const T = {
    id: ['Download PC', 'Download APK'], en: ['Download PC', 'Download APK'], zh: ['下载电脑版', '下载 APK'],
    hi: ['PC डाउनलोड', 'APK डाउनलोड'], ur: ['PC ڈاؤن لوڈ', 'APK ڈاؤن لوڈ'],
  }[lang] || ['Download PC', 'Download APK'];
  const ANDROID = '<svg class="ic" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M17.6 9.48l1.84-3.18a.38.38 0 0 0-.66-.38l-1.86 3.22A11.4 11.4 0 0 0 12 8.1c-1.77 0-3.43.38-4.92 1.04L5.22 5.92a.38.38 0 0 0-.66.38L6.4 9.48A10.8 10.8 0 0 0 1 18h22a10.8 10.8 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z"/></svg>';
  const WINDOWS = '<svg class="ic" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M3 5.1l7.4-1v7.2H3V5.1zm8.3-1.1L21 2.6v8.7h-9.7V4zM3 12.6h7.4v7.2L3 18.9v-6.3zm8.3 0H21v8.8l-9.7-1.4v-7.4z"/></svg>';
  const css = document.createElement('style');
  css.textContent = `.btn.plat-hp,.btn.plat-pc{border-color:transparent!important}
    .btn.plat-hp{background:linear-gradient(135deg,#5ef0c2,#22b37a)!important;color:#05231b!important;box-shadow:0 12px 30px -12px rgba(34,179,122,.75)!important}
    .btn.plat-pc{background:linear-gradient(135deg,#6cb2ff,#2f6fe0)!important;color:#fff!important;box-shadow:0 12px 30px -12px rgba(47,111,224,.8)!important}
    .btn.plat-hp small,.btn.plat-pc small{opacity:.85}`;
  document.head.appendChild(css);
  const make = (cls, href, ic, label, key, sub) => {
    const b = document.createElement('a');
    b.className = `btn primary ${cls}`;
    b.href = href;
    b.innerHTML = `${ic}<span>${label}<small data-k="${key}" dir="auto">${sub}</small></span>`;
    return b;
  };
  // Landing HP: tombol APK jadi hijau berlogo Android, lalu tombol PC biru di sebelahnya.
  document.querySelectorAll('a.btn[href="/apk"]').forEach((a) => {
    a.classList.add('plat-hp');
    a.querySelector('svg')?.remove();
    a.insertAdjacentHTML('afterbegin', ANDROID);
    a.insertAdjacentElement('afterend', make('plat-pc', '/download/pc', WINDOWS, T[0], 'pc', 'Windows 10+'));
  });
  // Landing PC: tombol Windows jadi biru, lalu tombol APK hijau di sebelahnya.
  document.querySelectorAll('a.btn[href="/download/pc"]:not(.plat-pc)').forEach((a) => {
    a.classList.add('plat-pc');
    a.querySelector('svg')?.remove();
    a.insertAdjacentHTML('afterbegin', WINDOWS);
    a.insertAdjacentElement('afterend', make('plat-hp', '/apk', ANDROID, T[1], 'apk', 'Android 8+'));
  });
})();

(async () => {
  const rp = (n) => 'Rp' + new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0));
  const mb = (b) => (b ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : '');
  let d = null;
  try { d = await (await fetch('/api/public/landing')).json(); } catch { /* tampilkan teks bawaan */ }
  if (!d) return;
  // Aplikasi yang dimatikan admin: tombolnya disembunyikan.
  if (d.pc_enabled === false) document.querySelectorAll('a.btn[href="/download/pc"]').forEach((el) => el.remove());
  if (d.hp_enabled === false) document.querySelectorAll('a.btn[href="/apk"]').forEach((el) => el.remove());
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
  if (d.pc) set('app', `Windows · ${ver} ${d.pc.version_name}${d.pc.size ? ' · ' + mb(d.pc.size) : ''}`);
  if (d.pc) set('pc', `Windows 10+ · ${ver} ${d.pc.version_name}`);
  const tg = d.support_telegram;
  document.querySelectorAll('[data-tg]').forEach((el) => {
    if (tg) { el.href = `https://t.me/${tg}`; el.querySelectorAll('[data-k="tg"]').forEach((x) => { x.textContent = '@' + tg; }); }
    else el.remove();
  });
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });
})();
