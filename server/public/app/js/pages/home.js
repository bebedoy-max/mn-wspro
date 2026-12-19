// Beranda worker: saldo, status blast, aksi cepat, ringkasan, peringkat harian, aktivitas terbaru.
import { $, ago, api, badge, esc, icon, num, platBadge, rp, time } from '/admin/js/lib.js';
import { bridge, inApp } from '../bridge.js';
import { refreshMe, store } from '../app.js';

export default async function home(el) {
  const [me, rank, hist] = await Promise.all([refreshMe(), api('GET', '/rank'), api('GET', '/history')]);
  const u = me.user;
  const s = me.settings;
  const st = bridge.state();
  const acc = me.payout_account;
  const rel = me.app_release;
  const ver = bridge.version();
  const hasUpdate = rel && ver && rel.version_code > ver.versionCode;

  el.innerHTML = `
    ${hasUpdate ? `<a class="app-update" href="#/settings">${icon('download')}<div><b>Update ${esc(rel.version_name)} tersedia</b><span>Ketuk untuk memasang (tanpa uninstall)</span></div>${icon('chevron')}</a>` : ''}
    <div class="hello"><div><span class="muted">Selamat datang,</span><h1>${esc(u.username)}</h1></div></div>

    <section class="hero-card">
      <span class="hero-label">Total saldo tersedia</span>
      <b class="hero-amount">${rp(me.balance)}</b>
      <span class="hero-sub">Total penghasilan ${rp(me.earned)} · ${rp(me.withdrawn)} ditarik</span>
      <div class="hero-chips">
        <span class="chip ${st?.running ? 'ok' : ''}">${icon('activity')} ${st?.running ? 'Blast berjalan' : inApp ? 'Blast berhenti' : 'Buka di aplikasi'}</span>
        <span class="chip">${icon('list')} Data tersisa ${num(u.queue_running)}</span>
      </div>
      <a class="btn block hero-btn" href="#/claim">${icon('wallet')} Klaim saldo</a>
    </section>

    <h3 class="sec-title">Aksi cepat</h3>
    <div class="quick-actions">
      <a href="#/blast"><span>${icon('phone')}</span>WhatsApp</a>
      <a href="#/claim"><span>${icon('wallet')}</span>Klaim</a>
      <a href="#/referral"><span>${icon('network')}</span>Referal</a>
      <a href="#/settings"><span>${icon('settings')}</span>Pengaturan</a>
    </div>

    <h3 class="sec-title">Ringkasan</h3>
    <div class="grid-2 tight">
      <div class="mini"><span>Terkirim hari ini</span><b>${num(me.today.sent)}</b><small>${num(me.today.delivered)} centang 2</small></div>
      <div class="mini"><span>Reward hari ini</span><b>${rp(me.today.reward)}</b><small>${u.send_mode === 'batch' ? `${rp(s.reward_per_message_text)}/pesan · batch ${u.batch_size}` : `${rp(u.send_image === false ? s.reward_per_message_text : s.reward_per_message)}/pesan${s.reward_image_enabled !== false && s.reward_text_enabled !== false ? ` · ${u.send_image === false ? 'tanpa gambar' : 'pakai gambar'}` : ''}`}</small></div>
      <div class="mini"><span>Terkirim all time</span><b>${num(u.sent_total)}</b><small>sejak ${new Date(u.created_at).toLocaleDateString('id-ID')}</small></div>
      <div class="mini"><span>Reward all time</span><b>${rp(me.earned)}</b><small>termasuk komisi referal</small></div>
    </div>

    <a class="card-link" href="#/claim">
      <span class="ic-box ${acc ? 'ok' : 'warn'}">${icon(acc ? 'check' : 'alert')}</span>
      <div><b>${acc ? 'Rekening terhubung' : 'Rekening belum terhubung'}</b>
        <span>${acc ? `${esc(acc.provider)} · ${esc(acc.account_number)}` : 'Atur rekening sekarang'} · minimal penarikan ${rp(s.min_withdraw)}</span></div>${icon('chevron')}</a>

    <section class="panel">
      <div class="panel-head"><div><h2>${icon('trophy')} Peringkat harian</h2><p>${rank.me ? `Peringkat kamu #${rank.me.pos} dari ${rank.total} worker` : 'Reset setiap hari pukul 00.00 WIB'}</p></div></div>
      <div class="panel-body">${rank.top.length ? `<ol class="rank">${rank.top.map((r) => `<li class="${r.me ? 'me' : ''}"><span class="pos">${r.pos}</span><b>${esc(r.username)}${r.me ? ' (Anda)' : ''}</b><span>${num(r.msgs)} pesan</span></li>`).join('')}</ol>`
        : '<p class="muted center">Belum ada pesan terbayar hari ini. Jadilah yang pertama!</p>'}</div>
    </section>

    <a class="card-link aff" href="#/referral"><span class="ic-box">${icon('gift')}</span>
      <div><b>Program afiliasi</b><span>${s.referral_rates?.[0] ? `Dapat ${rp(s.referral_rates[0])} untuk setiap pesan yang dikirim teman yang kamu ajak` : 'Ajak teman bergabung dengan kode referal kamu'}</span></div>${icon('chevron')}</a>

    <section class="panel">
      <div class="panel-head"><div><h2>Aktivitas terbaru</h2></div><a class="ghost sm btn" href="#/blast">WhatsApp</a></div>
      <div class="panel-body">${hist.items.length ? `<div class="act-list">${hist.items.slice(0, 8).map((h) => `<div class="act">
        <div><b class="mono">${platBadge(h.platform)}${esc(h.phone)}</b><span>${esc(h.campaign_name)} · ${h.sent_at ? ago(h.sent_at) : time(h.sent_at)}</span></div>
        <div class="right">${badge(h.status)}${h.reward ? `<span class="plus">+${rp(h.reward)}</span>` : ''}${h.recheck ? '<small class="recheck">Dicek ulang otomatis</small>' : ''}</div></div>`).join('')}</div>`
        : '<p class="muted center">Belum ada pesan terkirim. Tekan START untuk mulai blast.</p>'}</div>
    </section>`;
  void store; void $;
}
