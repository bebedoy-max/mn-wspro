// Kampanye: daftar kartu + progres, buat/ubah lewat dialog (alat spintax & variabel), gambar, nomor, laporan.
import {
  $, $$, api, badge, confirmBox, download, empty, esc, icon, modal, modalHead, num, pageHead, panel, rp, stat,
  table, tabs, time, toast,
} from '../lib.js';

// ---------- Editor pesan: spintax & variabel ----------
function insertAtCursor(ta, text) {
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = start + text.length;
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Nama kolom variabel dari judul CSV daftar nomor (selain kolom nomor). */
function varsFromTargets(text) {
  const first = String(text || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!first) return ['nama'];
  const cols = first.split(/[,;\t|]/).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  if (cols.length > 1 && !/\d{6,}/.test(cols[0])) {
    const vars = cols.map((c) => c.toLowerCase())
      .filter((c) => c && !/^(phone|nomor|no|hp|wa|number|telepon)$/.test(c) && /^[a-z0-9_]+$/.test(c));
    return vars.length ? vars : ['nama'];
  }
  return ['nama'];
}

function openSpin(ta) {
  const selected = ta.value.slice(ta.selectionStart, ta.selectionEnd).replace(/[{}|]/g, '').trim();
  const d = modal(`${modalHead('Tambah variasi (spintax)', 'Setiap pesan memakai salah satu pilihan secara acak.')}
    <div class="modal-body"><div id="spinOptions"></div>
      <button type="button" class="ghost sm" id="spinAdd">${icon('plus')} Tambah pilihan</button>
      <p class="hint">Hasil: <code id="spinResult">-</code></p><p class="error" id="spinErr"></p></div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="button" id="spinInsert">Sisipkan ke pesan</button></div>`);
  const values = () => $$('#spinOptions input', d).map((i) => i.value.replace(/[{}|]/g, '').trim()).filter(Boolean);
  const update = () => { const v = values(); $('#spinResult', d).textContent = v.length ? `{${v.join('|')}}` : '-'; };
  const row = (value = '') => {
    const r = document.createElement('div');
    r.className = 'inline-row';
    r.innerHTML = `<input placeholder="Pilihan" maxlength="300"><button type="button" class="icon-btn" title="Hapus">${icon('x')}</button>`;
    $('input', r).value = value;
    $('input', r).addEventListener('input', update);
    $('button', r).addEventListener('click', () => { r.remove(); update(); });
    $('#spinOptions', d).appendChild(r);
    return r;
  };
  row(selected); row(); update();
  $('#spinOptions input', d).focus();
  $('#spinAdd', d).addEventListener('click', () => $('input', row()).focus());
  $('#spinInsert', d).addEventListener('click', () => {
    const v = values();
    if (v.length < 2) { $('#spinErr', d).textContent = 'Isi minimal 2 pilihan.'; return; }
    d.close();
    insertAtCursor(ta, `{${v.join('|')}}`);
  });
}

async function fetchPreview(message, ctx) {
  return api('POST', '/admin/campaigns/preview', { message, targets: ctx.targets, campaign_id: ctx.campaignId });
}

/** Pasang tombol + Variasi, variabel, dan Contoh hasil pada satu kotak pesan. */
function messageTools(root, ta, context) {
  const tools = $('.msg-tools', root);
  const box = $('.msg-preview', root);
  let shown = null;
  const render = () => {
    const vars = context().vars || ['nama'];
    if (shown === vars.join(',')) return; // gambar ulang hanya bila berubah (agar klik tidak hilang)
    shown = vars.join(',');
    tools.innerHTML = `<button type="button" class="sm" data-spin>${icon('plus')} Variasi (spintax)</button>
      ${vars.map((v) => `<button type="button" class="sm var" data-var="${esc(v)}">{${esc(v)}}</button>`).join('')}
      <button type="button" class="sm ghost" data-preview>Contoh hasil</button>`;
  };
  tools.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-spin')) openSpin(ta);
    else if (b.dataset.var) insertAtCursor(ta, `{${b.dataset.var}}`);
    else if (b.hasAttribute('data-preview')) {
      try {
        const r = await fetchPreview(ta.value, context());
        box.classList.remove('hidden');
        box.innerHTML = `<b>Contoh hasil pesan:</b><ol>${r.samples.map((x) => `<li>${esc(x) || '<i>(kosong)</i>'}</li>`).join('')}</ol>`
          + (r.unknown.length ? `<p class="warn">${icon('alert')} ${r.unknown.map(esc).join(', ')} bukan variabel yang dikenal dan akan <b>dikosongkan</b>. Untuk variasi kata, pakai tombol <b>Variasi</b>.</p>` : '');
      } catch (ex) { toast(ex.message, 'bad'); }
    }
  });
  render();
  return { refresh: render };
}

async function confirmMessage(message, ctx) {
  const r = await fetchPreview(message, ctx);
  if (!r.unknown.length) return true;
  return confirmBox('Ada placeholder tidak dikenal',
    `${r.unknown.join(', ')} bukan variabel yang dikenal dan akan dikosongkan saat dikirim (kemungkinan salah ketik spintax).\n\nTetap simpan?`, 'Tetap simpan');
}

// ---------- Gambar ----------
async function prepareImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Format gambar harus JPG, PNG, atau WebP');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) {
    return new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(file); });
  }
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}
const uploadImage = async (id, file) => api('PUT', `/admin/campaigns/${id}/image`, { data: await prepareImage(file) });

function pickImage(onFile) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
  input.addEventListener('change', () => input.files[0] && onFile(input.files[0]));
  input.click();
}

const importText = (i) => {
  let s = `${num(i.added)} nomor ditambahkan.`;
  if (i.duplicates) s += ` ${num(i.duplicates)} duplikat dilewati.`;
  if (i.invalid) s += ` ${num(i.invalid)} baris tidak valid (contoh: ${i.invalid_samples.join(', ')}).`;
  return s;
};

function readFileInto(input, ta) {
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    const text = await file.text();
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n${text}` : text;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    input.value = '';
  });
}

// ---------- Halaman ----------
export default async function campaigns(el) {
  const state = { filter: 'all', items: [] };

  el.innerHTML = pageHead('Kampanye', 'Buat kampanye, isi nomor target, lalu jalankan. Blaster otomatis mengambil nomor dari kampanye berjalan.', `
    <button id="cNew">${icon('plus')} Kampanye baru</button>`) + '<div id="cStats" class="grid-4"></div><div id="cPanel"></div>';

  async function load() {
    state.items = (await api('GET', '/admin/campaigns')).items;
    render();
  }

  function render() {
    const items = state.items;
    const running = items.filter((c) => c.status === 'running');
    const queue = running.reduce((a, c) => a + Number(c.pending), 0);
    const sent = items.reduce((a, c) => a + Number(c.sent), 0);
    $('#cStats').innerHTML = [
      stat({ label: 'Berjalan', value: num(running.length), iconName: 'play', tone: 'success', hint: `${num(items.length)} kampanye total` }),
      stat({ label: 'Sisa antrean', value: num(queue), unit: 'nomor', iconName: 'list', tone: 'primary', hint: 'Di kampanye berjalan' }),
      stat({ label: 'Terkirim', value: num(sent), iconName: 'send', tone: 'info', hint: 'Centang 1+ semua kampanye' }),
      stat({ label: 'Draft & dijeda', value: num(items.filter((c) => c.status === 'draft' || c.status === 'paused').length), iconName: 'pause', tone: 'warning', hint: 'Belum berjalan' }),
    ].join('');
    const groups = {
      all: items, running, idle: items.filter((c) => c.status === 'draft' || c.status === 'paused'), done: items.filter((c) => c.status === 'completed'),
    };
    const list = groups[state.filter];
    $('#cPanel').innerHTML = panel({
      title: 'Daftar kampanye',
      actions: tabs([['all', 'Semua', items.length], ['running', 'Berjalan', running.length], ['idle', 'Draft & dijeda', groups.idle.length], ['done', 'Selesai', groups.done.length]], state.filter, 'data-cfilter'),
      body: list.length ? `<div class="camp-grid">${list.map(card).join('')}</div>` : empty('Belum ada kampanye', 'Tekan "Kampanye baru" untuk membuat kampanye pertama.'),
    });
  }

  function card(c) {
    const total = Number(c.total) || 1;
    const pct = (n) => `${((Number(n) / total) * 100).toFixed(2)}%`;
    const done = Number(c.sent) + Number(c.failed) + Number(c.invalid) + Number(c.unconfirmed);
    const canRun = c.status === 'draft' || c.status === 'paused';
    return `<article class="camp-card" data-id="${c.id}">
      <div class="camp-head">
        <div><h3>${esc(c.name)}</h3><div class="badges">${badge(c.status)}${c.image_sha ? '<span class="badge tone-info">Gambar</span>' : ''}<span class="muted small">${rp(c.reward)}/pesan</span></div></div>
        <div class="row-btns">
          ${canRun ? `<button class="sm" data-act="run">${icon('play')} Jalankan</button>` : ''}
          ${c.status === 'running' ? `<button class="sm ghost" data-act="pause">${icon('pause')} Jeda</button>` : ''}
          <button class="sm ghost" data-act="edit">Ubah</button>
          <div class="dropdown"><button class="icon-btn" data-act="menu" title="Lainnya">${icon('more')}</button>
            <div class="menu hidden">
              <button data-act="targets">${icon('list')} Lihat nomor</button>
              <button data-act="add">${icon('plus')} Tambah nomor</button>
              <button data-act="image">${icon('image')} ${c.image_sha ? 'Ganti gambar' : 'Tambah gambar'}</button>
              ${c.image_sha ? `<button data-act="noimage">${icon('x')} Hapus gambar</button>` : ''}
              ${Number(c.failed) + Number(c.unconfirmed) ? `<button data-act="requeue">${icon('refresh')} Antre ulang gagal</button>` : ''}
              <button data-act="report">${icon('download')} Unduh laporan</button>
              <button data-act="delete" class="danger-text">${icon('x')} Hapus kampanye</button>
            </div></div>
        </div>
      </div>
      <div class="camp-body">
        ${c.image_sha ? `<a href="/api/media/${c.image_sha}" target="_blank" rel="noopener"><img class="thumb" src="/api/media/${c.image_sha}" alt=""></a>` : ''}
        <pre class="msg-view">${esc(c.message)}</pre>
      </div>
      <div class="bar multi"><i class="ok" style="width:${pct(c.sent)}"></i><i class="warnc" style="width:${pct(c.unconfirmed)}"></i><i class="bad" style="width:${pct(Number(c.failed) + Number(c.invalid))}"></i></div>
      <div class="chips">
        <span>Selesai <b>${num(done)}/${num(c.total)}</b></span><span>Antre <b>${num(c.pending)}</b></span>
        <span>Dikerjakan <b>${num(c.claimed)}</b></span><span>Centang 1+ <b>${num(c.sent)}</b></span>
        <span>Centang 2 <b>${num(c.delivered)}</b></span><span>Dibaca <b>${num(c.read)}</b></span>
        <span>Tanpa centang <b>${num(c.unconfirmed)}</b></span><span>Gagal <b>${num(c.failed)}</b></span><span>Tidak terdaftar <b>${num(c.invalid)}</b></span>
      </div>
    </article>`;
  }

  document.addEventListener('click', closeMenus);
  function closeMenus(e) {
    if (!e.target.closest('.dropdown')) $$('.dropdown .menu').forEach((m) => m.classList.add('hidden'));
  }

  el.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-cfilter]');
    if (f) { state.filter = f.dataset.cfilter; render(); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.camp-card').dataset.id;
    const c = state.items.find((x) => String(x.id) === id);
    if (btn.dataset.act === 'menu') {
      const m = btn.nextElementSibling;
      $$('.dropdown .menu').forEach((x) => { if (x !== m) x.classList.add('hidden'); });
      m.classList.toggle('hidden');
      return;
    }
    $$('.dropdown .menu').forEach((m) => m.classList.add('hidden'));
    try {
      switch (btn.dataset.act) {
        case 'run': await api('POST', `/admin/campaigns/${id}/status`, { status: 'running' }); toast(`${c.name} berjalan`); break;
        case 'pause': await api('POST', `/admin/campaigns/${id}/status`, { status: 'paused' }); toast(`${c.name} dijeda`); break;
        case 'edit': editDialog(c, load); return;
        case 'targets': targetsDialog(c); return;
        case 'add': addTargetsDialog(c, load); return;
        case 'report': download({ type: 'campaign', campaign_id: id }, null); return;
        case 'image':
          pickImage(async (file) => {
            try { await uploadImage(id, file); toast('Gambar tersimpan'); load(); } catch (ex) { toast(ex.message, 'bad'); }
          });
          return;
        case 'noimage':
          if (!(await confirmBox('Hapus gambar?', 'Pesan berikutnya dikirim sebagai teks saja.', 'Hapus gambar', 'danger'))) return;
          await api('DELETE', `/admin/campaigns/${id}/image`);
          break;
        case 'requeue': {
          if (!(await confirmBox('Antre ulang nomor gagal?', 'Nomor gagal & tanpa centang dikembalikan ke antrean. Nomor tanpa centang bisa menerima pesan dua kali.', 'Antre ulang'))) return;
          const r = await api('POST', `/admin/campaigns/${id}/requeue`, { statuses: ['failed', 'unconfirmed'] });
          toast(`${r.requeued} nomor diantrekan ulang`);
          break;
        }
        case 'delete':
          if (!(await confirmBox('Hapus kampanye?', `Kampanye "${c.name}" beserta semua nomornya akan dihapus permanen.`, 'Hapus', 'danger'))) return;
          await api('DELETE', `/admin/campaigns/${id}`);
          toast('Kampanye dihapus');
          break;
        default: return;
      }
      load();
    } catch (ex) { toast(ex.message, 'bad'); }
  });
  $('#cNew').addEventListener('click', () => newDialog(load));

  await load();
  return () => document.removeEventListener('click', closeMenus);
}

function newDialog(onDone) {
  const d = modal(`${modalHead('Kampanye baru', 'Disimpan sebagai draft; jalankan dari daftar kampanye.')}
    <form class="modal-body" id="newForm">
      <label>Nama kampanye <input name="name" maxlength="100" required></label>
      <label>Pesan</label>
      <div class="msg-tools"></div>
      <textarea name="message" class="msg" rows="5" maxlength="4000" required placeholder="Contoh: {Halo|Hai} {nama}, ada promo spesial untuk kamu..."></textarea>
      <div class="msg-preview hidden"></div>
      <p class="hint">Pakai tombol <b>Variasi</b> agar tiap pesan sedikit berbeda, dan tombol variabel seperti <b>{nama}</b> untuk kolom daftar nomor.</p>
      <div class="form-2">
        <label>Reward per pesan (Rp) <input name="reward" type="number" min="0" step="1" value="0"></label>
        <label>Gambar (opsional) <input name="image" type="file" accept="image/jpeg,image/png,image/webp"></label>
      </div>
      <img class="img-preview hidden" alt="">
      <label>Nomor target
        <textarea name="targets" rows="5" placeholder="081234567890,Budi&#10;6281298765432,Sari&#10;atau CSV dengan judul: nomor,nama,kota"></textarea></label>
      <label class="file">atau unggah CSV/TXT <input type="file" accept=".csv,.txt" data-file></label>
      <p class="error" data-err></p>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Simpan draft</button></div>
    </form>`, { wide: true });
  const f = $('#newForm', d);
  const ctx = () => ({ targets: f.targets.value, vars: varsFromTargets(f.targets.value) });
  const tools = messageTools(f, f.message, ctx);
  f.targets.addEventListener('input', () => tools.refresh());
  readFileInto($('[data-file]', f), f.targets);
  f.image.addEventListener('change', () => {
    const img = $('.img-preview', f);
    img.classList.toggle('hidden', !f.image.files[0]);
    if (f.image.files[0]) img.src = URL.createObjectURL(f.image.files[0]);
  });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('[data-err]', f).textContent = '';
    try {
      if (!(await confirmMessage(f.message.value, ctx()))) return;
      const r = await api('POST', '/admin/campaigns', {
        name: f.name.value, message: f.message.value, reward: Number(f.reward.value || 0), targets: f.targets.value,
      });
      let note = '';
      if (f.image.files[0]) {
        try { await uploadImage(r.campaign.id, f.image.files[0]); note = ' Gambar tersimpan.'; } catch (ex) { note = ` Gambar gagal diunggah: ${ex.message}`; }
      }
      d.close();
      toast(importText(r.imported) + note);
      onDone();
    } catch (ex) { $('[data-err]', f).textContent = ex.message; }
  });
}

async function editDialog(c, onDone) {
  const d = modal(`${modalHead(`Ubah: ${esc(c.name)}`)}
    <div class="modal-body" id="editForm">
      <label>Pesan</label><div class="msg-tools"></div>
      <textarea class="msg" rows="6" maxlength="4000" data-msg>${esc(c.message)}</textarea>
      <div class="msg-preview hidden"></div>
      <label>Reward per pesan (Rp) <input type="number" min="0" step="1" value="${Number(c.reward)}" data-reward></label>
      <p class="error" data-err></p>
    </div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="button" data-save>Simpan</button></div>`, { wide: true });
  const root = $('#editForm', d);
  let vars = ['nama'];
  const ctx = () => ({ campaignId: c.id, vars });
  const tools = messageTools(root, $('[data-msg]', d), ctx);
  fetchPreview('', ctx()).then((r) => { vars = r.variables; tools.refresh(); }).catch(() => {});
  $('[data-save]', d).addEventListener('click', async () => {
    try {
      const message = $('[data-msg]', d).value;
      if (!(await confirmMessage(message, ctx()))) return;
      await api('PATCH', `/admin/campaigns/${c.id}`, { message, reward: Number($('[data-reward]', d).value || 0) });
      d.close();
      toast('Kampanye diperbarui');
      onDone();
    } catch (ex) { $('[data-err]', d).textContent = ex.message; }
  });
}

function addTargetsDialog(c, onDone) {
  const d = modal(`${modalHead(`Tambah nomor: ${esc(c.name)}`)}
    <div class="modal-body"><label>Nomor (satu per baris, boleh "nomor,nama" atau CSV dengan judul)
      <textarea rows="8" data-t></textarea></label>
      <label class="file">atau unggah CSV/TXT <input type="file" accept=".csv,.txt" data-file></label><p class="error" data-err></p></div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="button" data-save>Tambahkan</button></div>`);
  readFileInto($('[data-file]', d), $('[data-t]', d));
  $('[data-save]', d).addEventListener('click', async () => {
    try {
      const r = await api('POST', `/admin/campaigns/${c.id}/targets`, { targets: $('[data-t]', d).value });
      d.close();
      toast(importText(r));
      onDone();
    } catch (ex) { $('[data-err]', d).textContent = ex.message; }
  });
}

function targetsDialog(c) {
  const d = modal(`${modalHead(`Nomor: ${esc(c.name)}`, 'Maks 500 baris')}
    <div class="modal-body">${tabs([['', 'Semua'], ['pending', 'Menunggu'], ['claimed', 'Dikerjakan'], ['sent', 'Centang 1'], ['delivered', 'Centang 2'], ['read', 'Dibaca'], ['unconfirmed', 'Tanpa centang'], ['failed', 'Gagal'], ['invalid', 'Tidak terdaftar']], '', 'data-ts')}
    <div data-list><div class="loading">Memuat...</div></div></div>`, { wide: true });
  const load = async (status) => {
    $$('[data-ts]', d).forEach((b) => b.classList.toggle('active', b.dataset.ts === status));
    const { items } = await api('GET', `/admin/campaigns/${c.id}/targets?status=${encodeURIComponent(status)}`);
    $('[data-list]', d).innerHTML = table(['Nomor', 'Status', 'Blaster', 'Percobaan', 'Terkirim', 'Centang 2', 'Catatan'],
      items.map((t) => `<tr><td class="mono">${esc(t.phone)}</td><td>${badge(t.status)}</td><td>${esc(t.username || '-')}</td>
        <td>${t.attempts}</td><td>${time(t.sent_at)}</td><td>${time(t.delivered_at)}</td><td class="muted">${esc(t.fail_reason || '')}</td></tr>`));
  };
  d.addEventListener('click', (e) => { const b = e.target.closest('[data-ts]'); if (b) load(b.dataset.ts).catch((ex) => toast(ex.message, 'bad')); });
  load('').catch((ex) => toast(ex.message, 'bad'));
}
