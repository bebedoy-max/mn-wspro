// Halaman WhatsApp (pengganti "Perangkat" WS Pro web): WhatsApp di HP ini, izin, START/STOP, status & log langsung.
import { $, esc, icon, num, rp, toast } from '/admin/js/lib.js';
import { bridge, inApp } from '../bridge.js';
import { store, toggleBlast } from '../app.js';

export default async function blast(el) {
  if (!inApp) {
    el.innerHTML = `<div class="page-title"><h1>WhatsApp</h1><p>Blast berjalan dari WhatsApp asli di HP kamu.</p></div>
      <section class="panel"><div class="panel-body center">
        <p>${icon('phone', 'big')}</p><b>Buka di aplikasi APRO BC</b>
        <p class="muted">Fitur blast hanya bisa dijalankan dari aplikasi Android karena perlu menekan tombol Kirim di WhatsApp.</p>
        <a class="btn" href="/apk">${icon('download')} Unduh aplikasi</a></div></section>`;
    return;
  }

  el.innerHTML = `<div class="page-title"><h1>WhatsApp</h1><p>Akun WhatsApp di HP ini dipakai untuk mengirim pesan kampanye.</p></div>
    <div id="bBody"></div>`;

  let lastSig = '';
  function render() {
    const st = bridge.state() || {};
    const me = store.me;
    const sig = JSON.stringify([st.running, st.a11y, st.waPackage, st.waInstalled, st.autoA11yOff]);
    const structural = sig !== lastSig;
    lastSig = sig;
    if (structural) {
      const wa = st.waInstalled || {};
      $('#bBody').innerHTML = `
        <section class="panel">
          <div class="panel-head"><div><h2>Aplikasi WhatsApp yang dipakai</h2><p>Pastikan sudah login di HP ini.</p></div></div>
          <div class="panel-body wa-pick">
            ${[['com.whatsapp', 'WhatsApp', wa.normal], ['com.whatsapp.w4b', 'WA Business', wa.business]].map(([pkg, label, ok]) => `
              <button type="button" class="wa-opt ${st.waPackage === pkg ? 'active' : ''}" data-pkg="${pkg}" ${st.running ? 'disabled' : ''}>
                <span class="radio"></span><div><b>${label}</b><span>${ok ? 'Terpasang' : 'Belum terpasang'}</span></div></button>`).join('')}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><div><h2>Izin HP</h2><p>Wajib aktif agar aplikasi bisa menekan tombol Kirim.</p></div></div>
          <div class="panel-body">
            <div class="perm ${st.a11y ? 'ok' : 'bad'}">${icon(st.a11y ? 'check' : 'alert')}
              <div><b>Aksesibilitas ${st.a11y ? 'aktif' : 'belum aktif'}</b><span>${st.a11y ? 'Siap blast.' : 'Ketuk Aktifkan, pilih APRO BC, lalu nyalakan.'}</span></div>
              ${st.a11y ? '' : '<button class="sm" data-act="a11y">Aktifkan</button>'}</div>
            ${st.a11y ? '' : `<p class="hint">Tombol abu-abu / "restricted setting"? Buka <a href="#" data-act="appinfo">Info aplikasi</a> → titik tiga / "Remove restriction" → izinkan, lalu nyalakan lagi.</p>`}
            ${bridge.canDisableA11y() ? `<div class="perm muted">${icon('lock')}<div><b>Mau buka aplikasi bank?</b><span>Livin, BCA mobile, dll. menolak dibuka selama Aksesibilitas aplikasi lain aktif. Matikan dulu, nyalakan lagi sebelum START.</span></div>
              ${st.a11y && !st.running ? '<button class="sm ghost" data-act="a11yoff">Matikan</button>' : ''}</div>
            <label class="perm-check"><input type="checkbox" data-act="autooff" ${st.autoA11yOff ? 'checked' : ''}> Matikan Aksesibilitas otomatis saat blast berhenti</label>` : ''}
            <div class="perm muted">${icon('battery')}<div><b>Penghemat baterai</b><span>Pilih "Tanpa batasan" agar blast tidak dihentikan HP.</span></div><button class="sm ghost" data-act="battery">Atur</button></div>
          </div>
        </section>

        <button class="big-start ${st.running ? 'stop' : ''}" data-act="toggle">${icon(st.running ? 'pause' : 'play')} ${st.running ? 'STOP' : 'START'}</button>
        <p class="hint center">Jarak kirim acak ${me.settings.delay_min}–${me.settings.delay_max} detik per pesan · reward ${rp(me.settings.reward_per_message)}/pesan</p>

        <section class="panel">
          <div class="panel-head"><div><h2 id="bStatus">-</h2><p id="bSession"></p></div></div>
          <div class="panel-body"><div class="log-box" id="bLog"></div></div>
        </section>
        <p class="hint">Selama blast: biarkan layar menyala dan HP tidak terkunci, jangan sentuh layar saat WhatsApp terbuka otomatis. Hentikan kapan saja dengan STOP di sini atau di notifikasi.</p>`;
    }
    $('#bStatus').textContent = st.countdown > 0 ? `${st.status} · ${st.countdown} dtk` : (st.status || 'Siap');
    $('#bSession').textContent = `Sesi ini: ${num(st.sent)} centang · ${num(st.delivered)} centang 2 · ${num(st.failed)} gagal · ${rp(st.reward)}`;
    const log = (st.log || []).map(esc).join('\n');
    if ($('#bLog').innerHTML !== log) $('#bLog').innerHTML = log || '<span class="muted">Log aktivitas blast muncul di sini.</span>';
  }

  el.addEventListener('change', (e) => {
    if (e.target.dataset?.act === 'autooff') { bridge.setAutoA11yOff(e.target.checked); lastSig = ''; render(); }
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act],[data-pkg]');
    if (b?.dataset.act === 'autooff') return;
    if (!b) return;
    e.preventDefault();
    if (b.dataset.pkg) { bridge.setWaPackage(b.dataset.pkg); lastSig = ''; render(); return; }
    ({ a11y: bridge.openAccessibility, appinfo: bridge.openAppInfo, battery: bridge.openBattery, toggle: toggleBlast,
      a11yoff: () => { bridge.disableAccessibility(); toast('Aksesibilitas dimatikan. Aplikasi bank sudah bisa dibuka.'); } })[b.dataset.act]?.();
    setTimeout(() => { lastSig = ''; render(); }, 300);
  });

  render();
  const timer = setInterval(render, 1000);
  return () => clearInterval(timer);
}
