// Isi data dinamis landing page dari server (tarif, minimal penarikan, versi APK, kontak support).
// Label versi mengikuti bahasa halaman (<html data-ver="...">).
// Pilihan versi: di landing HP ditambah tombol "Versi PC", di landing PC tombol "Versi HP".
(() => {
  const lang = (document.documentElement.lang || 'id').slice(0, 2);
  const T = {
    id: ['Blast pakai PC', 'Windows 10+', 'Blast pakai HP', 'Android 8+'],
    en: ['Blast on PC', 'Windows 10+', 'Blast on phone', 'Android 8+'],
    zh: ['电脑版', 'Windows 10+', '手机版', 'Android 8+'],
    hi: ['PC पर ब्लास्ट', 'Windows 10+', 'फ़ोन पर ब्लास्ट', 'Android 8+'],
    ur: ['PC پر بلاسٹ', 'Windows 10+', 'فون پر بلاسٹ', 'Android 8+'],
  }[lang] || ['Blast pakai PC', 'Windows 10+', 'Blast pakai HP', 'Android 8+'];
  const PC_IC = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>';
  const HP_IC = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>';
  const add = (sel, href, ic, label, sub, key) => document.querySelectorAll(sel).forEach((a) => {
    const b = document.createElement('a');
    b.className = 'btn ghost';
    b.href = href;
    b.innerHTML = `${ic}<span>${label}<small data-k="${key}" dir="auto">${sub}</small></span>`;
    a.insertAdjacentElement('afterend', b);
  });
  add('a.btn[href="/apk"]', `/pc?lang=${lang}`, PC_IC, T[0], T[1], 'pc');
  add('a.btn[href="/download/pc"]', `/?lang=${lang}`, HP_IC, T[2], T[3], 'apk');
})();

(async () => {
  const rp = (n) => 'Rp' + new Intl.NumberFormat('id-ID').format(Math.round(Number(n) || 0));
  const mb = (b) => (b ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : '');
  let d = null;
  try { d = await (await fetch('/api/public/landing')).json(); } catch { /* tampilkan teks bawaan */ }
  if (!d) return;
  // Aplikasi yang dimatikan admin: tombolnya disembunyikan.
  if (d.pc_enabled === false) document.querySelectorAll('a.btn[href^="/pc?"], a.btn[href="/download/pc"]').forEach((el) => el.remove());
  if (d.hp_enabled === false) document.querySelectorAll('a.btn[href="/apk"], a.btn[href^="/?lang="]').forEach((el) => el.remove());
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
