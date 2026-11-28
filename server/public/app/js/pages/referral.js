// Referal: kode & link, tarif komisi per level, ringkasan tim, daftar anggota tim.
import { api, copyBtn, date, esc, icon, num, rp } from '/admin/js/lib.js';
import { bridge } from '../bridge.js';

export default async function referral(el) {
  const r = await api('GET', '/referral');
  const link = `${location.origin}/app/?ref=${r.code}`;
  const share = `Gabung Manual WS Pro dan dapatkan penghasilan dari WhatsApp kamu! Daftar pakai kode referal ${r.code}: ${link}`;
  el.innerHTML = `<div class="page-title"><h1>Referal</h1><p>Ajak teman bergabung dan dapatkan komisi dari setiap pesan yang mereka kirim.</p></div>
    <div class="grid-3 tight">
      <div class="mini"><span>${icon('users')} Tim</span><b>${num(r.total_team)}</b><small>anggota</small></div>
      <div class="mini"><span>${icon('message')} Pesan tim</span><b>${num(r.team_messages)}</b><small>terkirim</small></div>
      <div class="mini"><span>${icon('gift')} Bonus</span><b>${rp(r.total_bonus)}</b><small>${num(r.bonus_messages)} komisi</small></div>
    </div>
    <section class="ref-card">
      <div class="ref-info">${icon('info')}<span>${r.active
        ? `Dapat ${r.rates.map((x, i) => `<b>${rp(x)}</b> (level ${i + 1})`).join(', ')} untuk setiap pesan berbayar yang dikirim tim kamu.`
        : 'Program referal sedang tidak aktif. Kode tetap bisa dibagikan.'}</span></div>
      <span class="hero-label">Kode referal kamu</span>
      <div class="ref-code"><b>${esc(r.code)}</b>${copyBtn(r.code, 'Kode disalin')}</div>
      <span class="hero-label">Link cepat</span>
      <div class="ref-link"><span>${esc(link)}</span>${copyBtn(link, 'Link disalin')}</div>
      <button class="block" id="shareBtn">${icon('share')} Bagikan ke teman</button>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Anggota tim</h2><p>Level 1 = diajak langsung oleh kamu${r.levels > 1 ? `, level 2-${r.levels} = diajak oleh tim kamu` : ''}.</p></div></div>
      <div class="panel-body">${r.team.length ? `<div class="act-list">${r.team.map((t) => `<div class="act">
          <div><b>${esc(t.username)}</b><span>Level ${t.level} · bergabung ${date(t.created_at)}</span></div>
          <div class="right"><b>${num(t.messages)} pesan</b><span class="plus">+${rp(t.bonus)}</span></div></div>`).join('')}</div>`
        : '<p class="muted center">Belum ada anggota tim. Bagikan kode referal kamu!</p>'}</div>
    </section>`;
  el.querySelector('#shareBtn').addEventListener('click', () => bridge.share(share));
}
