// Dasbor monitoring: alur blast, grafik per menit, kampanye berjalan, kendala, keuangan, live blaster & blast.
import {
  campaignFlow,  $, api, badge, can, clock, confirmBox, duration, empty, esc, icon, isSuper, num, pageHead, pager, platBadge, panel, rp, rpShort,
  stat, table, tabs, toast, ago,
} from '../lib.js';
import { openUser } from './users.js';

const REFRESH_MS = 15000;
const PAGE = 20;

export default async function dashboard(el) {
  const state = { tab: 'blasters', page: 1, data: null };

  el.innerHTML = pageHead('Monitoring Blast', 'Data live diperbarui otomatis tiap 15 detik.', `
    <button class="ghost" id="dbReload">${icon('refresh')} Muat ulang</button>
    ${can('campaigns.run') ? `<button class="danger" id="dbStop">${icon('pause')} Hentikan semua</button>` : ''}`) + '<div id="dbBody"><div class="loading">Memuat...</div></div>';

  async function load() {
    state.data = await api('GET', '/admin/dashboard');
    render();
  }

  function render() {
    const d = state.data;
    const q = d.queue;
    const total = Number(q.total);
    const done = total - Number(q.queue) - Number(q.working);
    const pct = total ? Math.round((done / total) * 100) : 0;
    const b = d.blasters;
    const issues = ['unconfirmed', 'invalid', 'failed'].reduce((a, k) => a + Number(d.issues30[k] || 0), 0);

    const flow = `<div class="grid-4">
      ${stat({ label: 'Antrean', value: num(q.queue), unit: 'nomor', iconName: 'list', tone: 'primary',
        hint: total ? `${pct}% selesai dari ${num(total)} target` : 'Tidak ada kampanye berjalan', progress: total ? pct : undefined,
        action: `<a class="stat-link" href="#/campaigns">Lihat kampanye ${icon('chevron')}</a>` })}
      ${stat({ label: 'Blaster aktif', value: num(Number(b.sending) + Number(b.standby)), unit: 'aktif', iconName: 'users', tone: 'info',
        hint: `${num(b.standby)} standby · ${num(b.sending)} sedang mengirim`,
        action: '<button class="stat-link" data-go-tab="blasters">Lihat blaster ' + icon('chevron') + '</button>' })}
      ${stat({ label: 'Terkirim', value: String(d.rate.per_min).replace('.', ','), unit: '/menit', iconName: 'send', tone: 'success',
        hint: `${num(d.rate.last_hour)} dalam 1 jam · selesai ${q.eta_minutes ? '±' + duration(q.eta_minutes) : '-'}`,
        action: '<button class="stat-link" data-go-tab="blasts">Lihat blast ' + icon('chevron') + '</button>' })}
      ${stat({ label: 'Kendala', value: num(issues), unit: '30 menit', iconName: 'alert', tone: issues ? 'warning' : 'muted',
        hint: `${num(d.issues30.unconfirmed || 0)} tanpa centang · ${num(d.issues30.invalid || 0)} tidak terdaftar · ${num(d.issues30.failed || 0)} gagal` })}
    </div>`;

    const chart = panel({
      title: 'Terkirim per menit', desc: '60 menit terakhir',
      actions: '<span class="legend"><i class="lg-bar"></i>Pesan terkirim / menit <i class="lg-line"></i>Blaster aktif</span>',
      body: chartSvg(d.series),
    });

    const camps = panel({
      title: `Kampanye berjalan <span class="count">${d.campaigns.length}</span>`, actions: '<a class="ghost sm btn" href="#/campaigns">Kelola</a>',
      body: d.campaigns.length ? `<div class="camp-list">${d.campaigns.map((c) => {
        const t = Number(c.total) || 1;
        const doneC = Number(c.sent) + Number(c.failed);
        return `<div class="camp-row">
          <div class="camp-row-top"><b>${esc(c.name)}</b>${c.image_sha ? '<span class="badge tone-info">Gambar</span>' : ''}<span class="muted">${num(doneC)}/${num(c.total)}</span></div>
          <div class="bar multi"><i class="ok" style="width:${(Number(c.sent) / t) * 100}%"></i><i class="bad" style="width:${(Number(c.failed) / t) * 100}%"></i></div>
          <div class="camp-row-meta"><span>${num(c.pending)} antre</span><span>${num(c.delivered)} centang 2</span><span>${num(c.sent10)} / 10 mnt</span></div>
          ${campaignFlow(c, d.settings.max_rounds)}
        </div>`;
      }).join('')}</div>` : empty('Tidak ada kampanye berjalan', 'Jalankan kampanye dari menu Kampanye.'),
    });

    const kinds = [
      ['unconfirmed', 'Tanpa centang', 'Tombol Kirim sudah ditekan tapi centang tidak muncul (internet / akun WA blaster bermasalah).'],
      ['invalid', 'Tidak terdaftar', 'Nomor tidak terdaftar di WhatsApp. Periksa format data.'],
      ['failed', 'Gagal', 'Chat gagal dibuka / tombol Kirim tidak ditemukan sampai batas percobaan.'],
    ];
    const kindTotal = kinds.reduce((a, [k]) => a + Number(d.issue_kinds[k] || 0), 0);
    const issuesPanel = panel({
      title: 'Rincian kendala', desc: 'Kampanye berjalan, per penyebab',
      body: kindTotal ? `<div class="kv-list">${kinds.map(([k, label, hint]) => `<div class="kv issue">
        <div><b>${label}</b><span>${hint}</span></div><strong class="${Number(d.issue_kinds[k] || 0) ? 'warn' : ''}">${num(d.issue_kinds[k] || 0)}</strong></div>`).join('')}</div>`
        : `<div class="allclear">${icon('check')}<b>Aman</b><span>Belum ada kendala di kampanye berjalan.</span></div>`,
    });

    const f = d.finance;
    const s = d.settings;
    const rewardOn = { sent: 'Centang 1', delivered: 'Centang 2', read: 'Dibaca' }[s.reward_on] || s.reward_on;
    const fin = panel({
      title: 'Pengaturan & keuangan', actions: isSuper() ? '<a class="ghost sm btn" href="#/settings">Ubah</a>' : '',
      body: `<div class="kv-list">
        <div class="kv"><span>Jeda kirim</span><b>Dipilih blaster</b></div>
        <div class="kv"><span>Harga per pesan</span><b>${rp(s.reward_per_message)}${s.reward_per_message_text !== s.reward_per_message ? ` <span class="muted small">· ${rp(s.reward_per_message_text)} tanpa gambar</span>` : ''}</b></div>
        <div class="kv"><span>Reward diberikan saat</span><b>${rewardOn}</b></div>
        <div class="kv"><span>Minimal penarikan</span><b>${rp(s.min_withdraw)}</b></div>
        <div class="kv"><span>Reward hari ini</span><b>${rp(f.reward_today)}</b></div>
        <div class="kv"><span>Total reward</span><b>${rp(f.reward_total)}</b></div>
        <div class="kv"><span>Penarikan menunggu</span><b><a href="#/withdrawals">${rp(f.wd_pending)} · ${num(f.wd_pending_count)}</a></b></div>
      </div>
      <p class="hint">${rp(f.wd_paid)} sudah dibayar · ${num(f.sent_all)} pesan terkirim sepanjang waktu · ${num(f.sent_today)} hari ini</p>`,
    });

    $('#dbBody').innerHTML = flow + chart + `<div class="grid-3">${camps}${issuesPanel}${fin}</div>` + activity();
  }

  function activity() {
    const d = state.data;
    const isB = state.tab === 'blasters';
    const rows = isB ? d.live_blasters : d.live_blasts;
    const slice = rows.slice((state.page - 1) * PAGE, state.page * PAGE);
    const body = isB
      ? table(['Blaster', 'Mode', '10 mnt', '1 jam', 'Hari ini', 'Median jeda', 'Tanpa centang', 'Terakhir kirim'],
        slice.map((r) => `<tr class="click" data-user="${r.id}"><td class="m-a"><b class="link">${esc(r.username)}</b></td><td class="m-b">${badge(r.mode)}</td>
          <td class="m-hide">${num(r.m10)}</td><td class="m-c"><b>${num(r.h1)}</b><span class="m-only muted small"> /jam</span></td><td><b>${num(r.today)}</b></td><td class="m-hide">${r.median_gap ? Math.round(r.median_gap) + ' dtk' : '-'}</td>
          <td class="m-hide">${Number(r.unconfirmed) ? `<span class="warn">${num(r.unconfirmed)}</span>` : '0'}</td>
          <td class="m-hide">${r.last_sent ? `${clock(r.last_sent)} <span class="muted">· ${ago(r.last_sent)}</span>` : '-'}</td></tr>`),
        'Belum ada blaster yang aktif dalam 60 menit terakhir', 'm-rows m-live')
      : table(['Waktu', 'Blaster', 'Nomor blast', 'Kampanye', 'Nomor tujuan', 'Status', 'Reward'],
        slice.map((r) => `<tr${r.user_id ? ` class="click" data-user="${r.user_id}"` : ''}><td class="m-hide">${clock(r.at)}</td>
          <td class="m-a">${r.user_id ? `<b class="link">${esc(r.username || '-')}</b>` : '-'}</td>
          <td class="mono m-hide">${platBadge(r.platform)}${r.sender_phone ? esc(r.sender_phone) : '<span class="muted">-</span>'}</td><td class="m-hide">${esc(r.campaign_name)}</td>
          <td class="mono m-b">${esc(r.phone)}</td><td class="m-c">${badge(r.status)}${r.fail_reason ? ` <span class="muted small m-hide-i">${esc(r.fail_reason)}</span>` : ''}</td>
          <td class="m-hide">${r.reward ? rp(r.reward) : '-'}</td></tr>`),
        'Belum ada pesan dalam 60 menit terakhir', 'm-rows m-blasts');
    return panel({
      title: 'Aktivitas blast 60 menit', desc: `${PAGE} baris per halaman · diperbarui tiap 15 detik`,
      actions: tabs([['blasters', 'Live Blaster 60M', d.live_blasters.length], ['blasts', 'Live Blast 60M', d.live_blasts.length]], state.tab, 'data-act-tab'),
      body: body + pager(state.page, PAGE, rows.length, 'data-act-page'),
      cls: 'activity',
    });
  }

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-act-tab],[data-act-page],[data-go-tab],[data-user]');
    if (!t) return;
    if (t.dataset.actTab) { state.tab = t.dataset.actTab; state.page = 1; render(); }
    else if (t.dataset.actPage) { state.page = Number(t.dataset.actPage); render(); }
    else if (t.dataset.goTab) { state.tab = t.dataset.goTab; state.page = 1; render(); $('.activity')?.scrollIntoView({ behavior: 'smooth' }); }
    else if (t.dataset.user) openUser(Number(t.dataset.user), load);
  });
  $('#dbReload').addEventListener('click', () => load().then(() => toast('Data diperbarui')).catch((ex) => toast(ex.message, 'bad')));
  $('#dbStop')?.addEventListener('click', async () => {
    if (!(await confirmBox('Hentikan semua kampanye?', 'Semua kampanye berjalan akan dijeda. Blaster berhenti menerima nomor baru sampai kampanye dijalankan lagi.', 'Hentikan semua', 'danger'))) return;
    try {
      const r = await api('POST', '/admin/campaigns/pause-all');
      toast(`${r.paused} kampanye dijeda`);
      load();
    } catch (ex) { toast(ex.message, 'bad'); }
  });

  await load();
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') load().catch(() => {});
  }, REFRESH_MS);
  return () => clearInterval(timer);
}

/** Grafik batang (terkirim/menit) + garis (blaster aktif) untuk 60 menit terakhir. */
function chartSvg(series) {
  const nowMin = Math.floor(Date.now() / 60000);
  const map = new Map(series.map((r) => [Math.floor(Number(r.ts) / 60), r]));
  const slots = [];
  for (let i = 59; i >= 0; i--) {
    const m = nowMin - i;
    const r = map.get(m);
    const label = new Date(m * 60000).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    slots.push({ label, sent: r ? Number(r.sent) : 0, blasters: r ? Number(r.blasters) : 0 });
  }
  if (!slots.some((s) => s.sent)) return empty('Belum ada pesan terkirim dalam 60 menit terakhir');
  const W = 960; const H = 220; const L = 34; const R = 34; const T = 10; const B = 26;
  const maxS = Math.max(1, ...slots.map((s) => s.sent));
  const maxB = Math.max(1, ...slots.map((s) => s.blasters));
  const bw = (W - L - R) / slots.length;
  const y = (v, max) => T + (H - T - B) * (1 - v / max);
  const bars = slots.map((s, i) => `<rect x="${(L + i * bw + 1).toFixed(1)}" y="${y(s.sent, maxS).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(H - B - y(s.sent, maxS)).toFixed(1)}" rx="2" class="c-bar"><title>${s.label}: ${s.sent} terkirim · ${s.blasters} blaster</title></rect>`).join('');
  const line = slots.map((s, i) => `${(L + i * bw + bw / 2).toFixed(1)},${y(s.blasters, maxB).toFixed(1)}`).join(' ');
  const ticks = [0, 15, 30, 45, 59].map((i) => `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${slots[i].label}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Grafik terkirim per menit">
    <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="c-axis"/>
    <text x="4" y="${T + 8}" class="c-y">${maxS}</text><text x="${W - 4}" y="${T + 8}" text-anchor="end" class="c-y2">${maxB}</text>
    ${bars}<polyline points="${line}" class="c-line"/>${ticks}</svg>`;
}

export { rpShort };
