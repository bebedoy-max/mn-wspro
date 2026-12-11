// Kampanye: daftar kartu + progres, buat/ubah lewat dialog (alat spintax & variabel), gambar, nomor, laporan.
import { countryPicker, normalizeLike } from '../country-picker.js';
import {
  campaignFlow,  $, $$, api, badge, can, confirmBox, download, empty, esc, icon, modal, modalHead, num, pageHead, panel, rp, stat,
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

/** Variabel baris pertama daftar nomor, untuk pratinjau (mis. {nama: 'Budi'}). */
function firstTargetVars(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { nama: 'Budi' };
  const split = (l) => l.split(/[,;\t|]/).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  const first = split(lines[0]);
  if (first.length > 1 && !/\d{6,}/.test(first[0])) {
    const headers = first.map((h) => h.toLowerCase());
    const row = lines[1] ? split(lines[1]) : [];
    const out = {};
    headers.forEach((h, i) => { if (!/^(phone|nomor|no|hp|wa|number|telepon)$/.test(h)) out[h] = row[i] ?? ''; });
    return out;
  }
  return { nama: first[1] || 'Budi' };
}

/** Sama dengan renderMessage di server: spintax {a|b} dipilih acak (seed tetap), {variabel} diisi. */
function renderLocal(template, vars, seed) {
  let x = seed >>> 0;
  const rnd = () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = x;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const lower = {};
  for (const [k, v] of Object.entries(vars || {})) lower[k.toLowerCase()] = v == null ? '' : String(v);
  let s = String(template ?? '');
  for (let i = 0; i < 20 && /\{[^{}]*\}/.test(s); i++) {
    s = s.replace(/\{([^{}]*)\}/g, (_m, inner) => {
      if (inner.includes('|')) { const o = inner.split('|').map((v) => v.trim()); return o[Math.floor(rnd() * o.length) % o.length]; }
      const key = inner.trim().toLowerCase();
      if (/^[a-z0-9_]+$/.test(key)) return lower[key] ?? '';
      return `\u0000${inner}\u0001`;
    });
  }
  return s.split('\u0000').join('{').split('\u0001').join('}');
}

/** Format WhatsApp sederhana: *tebal* _miring_ ~coret~ ```kode``` dan tautan. */
function waFormat(text) {
  return esc(text)
    .replace(/```([\s\S]+?)```/g, '<code>$1</code>')
    .replace(/(^|[\s(])\*(?!\s)([^*\n]+?)\*(?=[\s).,!?]|$)/g, '$1<b>$2</b>')
    .replace(/(^|[\s(])_(?!\s)([^_\n]+?)_(?=[\s).,!?]|$)/g, '$1<i>$2</i>')
    .replace(/(^|[\s(])~(?!\s)([^~\n]+?)~(?=[\s).,!?]|$)/g, '$1<s>$2</s>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<span class="wa-link">$1</span>');
}

/** Pratinjau WhatsApp langsung; panggil update() setiap pesan/variabel/gambar berubah. */
function waPreview(root, getState) {
  const box = $('.wa-preview', root);
  let seed = Math.floor(Math.random() * 1e9);
  const now = () => new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  box.innerHTML = `<div class="wa-title"><i></i>Live preview WhatsApp</div>
    <div class="wa-phone"><div class="wa-head"><span class="wa-ava">${icon('users')}</span><div><b data-wa-name>Budi</b><small>online</small></div>
      <span class="wa-icons">${icon('phone')}</span></div>
      <div class="wa-chat"><span class="wa-day">Hari ini</span><div class="wa-bubble" data-wa-bubble></div></div>
      <div class="wa-input"><span>Ketik pesan</span><b>${icon('send')}</b></div></div>
    <button type="button" class="ghost sm block" data-wa-shuffle>${icon('refresh')} Acak ulang variasi</button>`;
  const update = () => {
    const st = getState();
    const text = renderLocal(st.message, st.vars, seed).trim();
    $('[data-wa-name]', box).textContent = st.vars.nama || 'Penerima';
    $('[data-wa-bubble]', box).innerHTML = `${st.image ? `<img src="${st.image}" alt="">` : ''}
      <div class="wa-text">${text ? waFormat(text) : '<span class="wa-ph">Mulai ketik pesan untuk melihat preview...</span>'}</div>
      <span class="wa-meta">${now()} <span class="wa-ticks">✓✓</span></span>`;
  };
  $('[data-wa-shuffle]', box).addEventListener('click', () => { seed = Math.floor(Math.random() * 1e9); update(); });
  update();
  return { update };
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
/** Pemilih negara + contoh hasil nomor pertama (agar kode negara tidak salah). */
/** Hitung nomor dari teks daftar (aturan sama dengan server: judul CSV, kolom nomor, duplikat, tidak valid). */
function countTargets(text, dial) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const split = (l) => l.split(/[,;\t|]/).map((x) => x.trim().replace(/^"|"$/g, ''));
  let col = 0;
  if (lines.length && split(lines[0]).length > 1 && !/\d{6,}/.test(split(lines[0])[0])) {
    const h = split(lines.shift()).map((x) => x.toLowerCase());
    col = Math.max(0, h.findIndex((x) => /^(phone|nomor|no|hp|wa|number|telepon)$/.test(x)));
  }
  const seen = new Set();
  let dup = 0;
  let invalid = 0;
  for (const l of lines) {
    const n = normalizeLike(split(l)[col], dial);
    if (!n) invalid++;
    else if (seen.has(n)) dup++;
    else seen.add(n);
  }
  return { valid: seen.size, dup, invalid };
}

/** Pemilih negara + contoh hasil nomor pertama + jumlah nomor yang akan ditambahkan. */
function attachCountry(root, ta, onCount) {
  const ex = $('[data-cexample]', root);
  const show = () => {
    const first = ta.value.split(/\r?\n/).map((l) => l.split(/[,;\t|]/)[0].trim()).find((v) => /\d{6,}/.test(v) && !/[a-z]{3,}/i.test(v));
    const n = first ? normalizeLike(first, picker.dial) : null;
    const c = countTargets(ta.value, picker.dial);
    const count = ta.value.trim() ? `<span class="tcount"><b>${num(c.valid)}</b> nomor akan ditambahkan${c.dup ? ` · ${num(c.dup)} duplikat dilewati` : ''}${c.invalid ? ` · <span class="warn">${num(c.invalid)} tidak valid</span>` : ''}</span>` : '';
    ex.innerHTML = count + (first ? (n ? `Contoh hasil: <b class="mono">${esc(first)}</b> → <b class="mono">+${n}</b>` : `<span class="warn">Nomor "${esc(first)}" tidak valid</span>`)
      : 'Nomor diawali 0 atau tanpa kode negara akan memakai kode negara di atas. Nomor diawali + tetap apa adanya.');
    onCount?.(c);
  };
  const picker = countryPicker($('[data-country]', root), show);
  ta.addEventListener('input', show);
  show();
  return picker;
}

// ---------- Variasi teks & gambar (rotasi agar WhatsApp tidak cepat mendeteksi pola) ----------
const MAX_TEMPLATES = 10;
const MAX_IMAGES = 5;

/** Tab "Teks 1..N" di atas satu kotak pesan; tiap nomor memakai salah satu teks secara acak. */
function templateTabs(root, ta, initial, onSwitch) {
  const host = $('.tpl-tabs', root);
  const list = initial.filter((x) => x != null).length ? [...initial] : [''];
  let cur = 0;
  ta.value = list[0];
  const filled = () => list.filter((t) => t.trim()).length;
  const draw = () => {
    host.innerHTML = `<div class="tpl-row">${list.map((t, i) => `<button type="button" class="tpl-tab${i === cur ? ' active' : ''}${!t.trim() && i !== cur ? ' empty' : ''}" data-tpl="${i}">Teks ${i + 1}</button>`).join('')}
      ${list.length < MAX_TEMPLATES ? `<button type="button" class="tpl-tab add" data-tpl-add title="Tambah variasi teks">${icon('plus')} Teks</button>` : ''}</div>
      <div class="tpl-info"><span>${filled() > 1 ? `<b>${filled()} variasi teks</b> dirotasi acak per nomor` : 'Tambah 5–10 variasi teks agar tiap chat berbeda'}</span>
      ${list.length > 1 ? `<button type="button" class="link-btn danger-text" data-tpl-del>Hapus Teks ${cur + 1}</button>` : ''}</div>`;
  };
  ta.addEventListener('input', () => { list[cur] = ta.value; if (list.length > 1) draw(); });
  host.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    list[cur] = ta.value;
    if (b.dataset.tpl !== undefined) cur = Number(b.dataset.tpl);
    else if (b.hasAttribute('data-tpl-add')) { list.push(''); cur = list.length - 1; }
    else if (b.hasAttribute('data-tpl-del')) { list.splice(cur, 1); cur = Math.max(0, cur - 1); }
    ta.value = list[cur];
    draw();
    ta.focus();
    onSwitch?.();
  });
  draw();
  return { values: () => { list[cur] = ta.value; return list.map((t) => t.trim()).filter(Boolean); } };
}

/** Galeri gambar kampanye (maks 5): hapus / tambah, diterapkan saat Simpan. */
function imagesEditor(host, existing, onChange) {
  const removed = new Set();
  const added = [];
  const kept = () => existing.filter((im) => !removed.has(im.id));
  const total = () => kept().length + added.length;
  const draw = () => {
    host.innerHTML = `<div class="img-grid">${kept().map((im) => `<div class="img-tile"><img src="/api/media/${im.sha}" alt="">
        <button type="button" class="img-x" data-rm="${im.id}" title="Hapus">${icon('x')}</button></div>`).join('')}
      ${added.map((a, i) => `<div class="img-tile new"><img src="${a.url}" alt=""><button type="button" class="img-x" data-rm-new="${i}" title="Hapus">${icon('x')}</button></div>`).join('')}
      ${total() < MAX_IMAGES ? `<button type="button" class="img-add" data-add>${icon('plus')}<span>Gambar</span></button>` : ''}</div>
      <p class="hint">${total() ? `${total()} gambar · tiap pesan memakai salah satu secara acak (maks ${MAX_IMAGES}).` : `Tanpa gambar (pesan teks saja). Bisa tambah sampai ${MAX_IMAGES} gambar, dipakai acak per pesan.`}</p>`;
  };
  host.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-add')) {
      pickImages(MAX_IMAGES - total(), (files) => { files.forEach((file) => added.push({ file, url: URL.createObjectURL(file) })); draw(); onChange?.(); });
      return;
    }
    if (b.dataset.rm) removed.add(Number(b.dataset.rm));
    if (b.dataset.rmNew !== undefined) added.splice(Number(b.dataset.rmNew), 1);
    draw();
    onChange?.();
  });
  draw();
  return {
    firstUrl: () => (kept()[0] ? `/api/media/${kept()[0].sha}` : added[0]?.url || ''),
    dirty: () => removed.size > 0 || added.length > 0,
    keptIds: () => kept().map((im) => im.id),
    /** Kampanye baru dari duplikat: gambar asal disalin server, di sini hanya unggah gambar tambahan. */
    async uploadAdded(campaignId) {
      const errors = [];
      for (const a of added) {
        try { await api('POST', `/admin/campaigns/${campaignId}/images`, { data: await prepareImage(a.file) }); } catch (ex) { errors.push(ex.message); }
      }
      return errors;
    },
    async apply(campaignId) {
      for (const id of removed) await api('DELETE', `/admin/campaigns/${campaignId}/images/${id}`);
      const errors = [];
      for (const a of added) {
        try { await api('POST', `/admin/campaigns/${campaignId}/images`, { data: await prepareImage(a.file) }); } catch (ex) { errors.push(ex.message); }
      }
      return errors;
    },
  };
}

function pickImages(max, onFiles) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true });
  input.addEventListener('change', () => {
    const files = [...input.files].slice(0, max);
    if (input.files.length > max) toast(`Hanya ${max} gambar lagi yang bisa ditambahkan`, 'bad');
    if (files.length) onFiles(files);
  });
  input.click();
}

const importText = (i) => {
  let s = `${num(i.added)} nomor ditambahkan.`;
  if (i.duplicates) s += ` ${num(i.duplicates)} duplikat dilewati.`;
  if (i.invalid) s += ` ${num(i.invalid)} baris tidak valid (contoh: ${i.invalid_samples.join(', ')}).`;
  return s;
};

/** Unggah satu atau banyak file CSV/TXT sekaligus; isinya digabung ke kotak nomor. */
function readFileInto(input, ta) {
  input.multiple = true;
  const note = document.createElement('p');
  note.className = 'hint file-note';
  input.closest('label').after(note);
  input.addEventListener('change', async () => {
    const files = [...input.files];
    if (!files.length) return;
    const parts = [];
    for (const f of files) {
      let text = (await f.text()).replace(/^\uFEFF/, '').trim();
      // Judul CSV di file ke-2 dst. dibuang agar tidak dihitung sebagai nomor tidak valid.
      if (parts.length || ta.value.trim()) {
        const lines = text.split(/\r?\n/);
        if (lines.length && lines[0].includes(',') && !/\d{6,}/.test(lines[0])) lines.shift();
        text = lines.join('\n');
      }
      if (text) parts.push(text);
    }
    const add = parts.join('\n');
    ta.value = ta.value.trim() ? `${ta.value.trim()}\n${add}` : add;
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    note.textContent = `${files.length} file dimuat: ${files.map((f) => f.name).join(', ')}`;
    input.value = '';
  });
}

// ---------- Halaman ----------
export default async function campaigns(el) {
  const state = { filter: 'all', items: [] };

  el.innerHTML = pageHead('Kampanye', 'Buat kampanye, isi nomor target, lalu jalankan. Blaster otomatis mengambil nomor dari kampanye berjalan.', `
    ${can('campaigns.manage') ? `<button id="cNew">${icon('plus')} Kampanye baru</button>` : ''}`) + '<div id="cStats" class="grid-4"></div><div id="cPanel"></div>';

  async function load() {
    const r = await api('GET', '/admin/campaigns');
    state.items = r.items;
    maxRounds = r.max_rounds ?? 3;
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

  let maxRounds = 3;
  function card(c) {
    const total = Number(c.total) || 1;
    const pct = (n) => `${((Number(n) / total) * 100).toFixed(2)}%`;
    const done = Number(c.sent) + Number(c.failed) + Number(c.invalid) + Number(c.unconfirmed);
    const canRun = c.status === 'draft' || c.status === 'paused';
    const M = can('campaigns.manage');
    const R = can('campaigns.run');
    const locked = c.status === 'completed' || !M; // selesai: tidak bisa diubah, ditambah nomor, atau dihapus (pakai Duplikat)
    return `<article class="camp-card" data-id="${c.id}">
      <div class="camp-head">
        <div><h3>${esc(c.name)}</h3><div class="badges">${badge(c.status)}${c.images?.length ? `<span class="badge tone-info">${c.images.length > 1 ? `${c.images.length} gambar` : 'Gambar'}</span>` : ''}${c.message_variants?.length ? `<span class="badge tone-info">${c.message_variants.length + 1} teks</span>` : ''}</div></div>
        <div class="row-btns">
          ${canRun && R ? `<button class="sm" data-act="run">${icon('play')} Jalankan</button>` : ''}
          ${c.status === 'running' && R ? `<button class="sm ghost" data-act="pause">${icon('pause')} Jeda</button>` : ''}
          ${locked ? '' : '<button class="sm ghost" data-act="edit">Ubah</button>'}
          <div class="dropdown"><button class="icon-btn" data-act="menu" title="Lainnya">${icon('more')}</button>
            <div class="menu hidden">
              ${M ? `<button data-act="clone">${icon('copy')} Duplikat kampanye</button>` : ''}
              <button data-act="targets">${icon('list')} Lihat nomor</button>
              ${locked ? '' : `<button data-act="add">${icon('plus')} Tambah nomor</button>`}
              ${!locked && (c.images?.length || 0) < MAX_IMAGES ? `<button data-act="image">${icon('image')} Tambah gambar</button>` : ''}
              ${!locked && c.images?.length ? `<button data-act="noimage">${icon('x')} Hapus ${c.images.length > 1 ? 'semua gambar' : 'gambar'}</button>` : ''}
              ${R && Number(c.failed) + Number(c.unconfirmed) ? `<button data-act="requeue">${icon('refresh')} Antre ulang gagal</button>` : ''}
              ${can('data.export') ? `<button data-act="report">${icon('download')} Unduh laporan</button>` : ''}
              ${locked ? '' : `<button data-act="delete" class="danger-text">${icon('x')} Hapus kampanye</button>`}
            </div></div>
        </div>
      </div>
      <div class="camp-body">
        ${c.images?.length ? `<div class="thumbs">${c.images.map((im) => `<a href="/api/media/${im.sha}" target="_blank" rel="noopener"><img class="thumb" src="/api/media/${im.sha}" alt=""></a>`).join('')}</div>` : ''}
        <pre class="msg-view">${esc(c.message)}</pre>
        ${c.message_variants?.length ? `<p class="muted small">+ ${c.message_variants.length} variasi teks lain (dirotasi acak)</p>` : ''}
      </div>
      <div class="bar multi"><i class="ok" style="width:${pct(c.sent)}"></i><i class="warnc" style="width:${pct(c.unconfirmed)}"></i><i class="bad" style="width:${pct(Number(c.failed) + Number(c.invalid))}"></i></div>
      <div class="camp-meta muted small">Selesai <b>${num(done)}/${num(c.total)}</b> · Antre <b>${num(c.pending)}</b> · Dikerjakan <b>${num(c.claimed)}</b> · Tidak terdaftar <b>${num(c.invalid)}</b></div>
      ${campaignFlow(c, maxRounds)}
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
        case 'clone': {
          // Nama unik: "X (salinan)", "X (salinan 2)", ...
          const names = new Set(state.items.map((x) => x.name.toLowerCase()));
          let name = `${c.name} (salinan)`;
          for (let i = 2; names.has(name.toLowerCase()); i++) name = `${c.name} (salinan ${i})`;
          newDialog(load, { id: c.id, source: c.name, name: name.slice(0, 100), messages: [c.message, ...(c.message_variants || [])], images: c.images || [] });
          return;
        }
        case 'targets': targetsDialog(c); return;
        case 'add': addTargetsDialog(c, load); return;
        case 'report': download({ type: 'campaign', campaign_id: id }, null); return;
        case 'image':
          pickImages(MAX_IMAGES - (c.images?.length || 0), async (files) => {
            let ok = 0;
            for (const file of files) {
              try { await api('POST', `/admin/campaigns/${id}/images`, { data: await prepareImage(file) }); ok++; } catch (ex) { toast(ex.message, 'bad'); }
            }
            if (ok) toast(`${ok} gambar tersimpan`);
            load();
          });
          return;
        case 'noimage':
          if (!(await confirmBox('Hapus gambar?', 'Semua gambar kampanye ini dihapus. Pesan berikutnya dikirim sebagai teks saja.', 'Hapus gambar', 'danger'))) return;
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
  $('#cNew')?.addEventListener('click', () => newDialog(load));

  await load();
  return () => document.removeEventListener('click', closeMenus);
}

/** Kampanye baru; preset (dari Duplikat) mengisi nama, variasi teks & gambar kampanye asal. */
function newDialog(onDone, preset = null) {
  const d = modal(`${modalHead(preset ? `Duplikat: ${esc(preset.source)}` : 'Kampanye baru', preset ? 'Teks & gambar disalin dari kampanye asal. Nomor target diisi baru; disimpan sebagai draft.' : 'Disimpan sebagai draft; jalankan dari daftar kampanye.')}
    <form class="modal-body with-preview" id="newForm"><div class="form-col">
      <label>Nama kampanye <input name="name" maxlength="100" required></label>
      <label>Pesan</label>
      <div class="tpl-tabs"></div>
      <div class="msg-tools"></div>
      <textarea name="message" class="msg" rows="5" maxlength="4000" placeholder="Contoh: {Halo|Hai} {nama}, ada promo spesial untuk kamu..."></textarea>
      <div class="msg-preview hidden"></div>
      <p class="hint">Isi beberapa <b>Teks</b> berbeda (5–10 disarankan) dan pakai <b>Variasi</b> agar tiap chat berbeda. Tombol variabel seperti <b>{nama}</b> untuk kolom daftar nomor.</p>
      <label>Gambar (opsional)</label><div data-imgs></div>
      <p class="hint">Harga per pesan diatur sekali untuk semua kampanye di Pengaturan &gt; Reward &amp; Penarikan.</p>
      <div class="cpick-row"><span>Kode negara nomor target</span><div data-country></div></div>
      <label>Nomor target
        <textarea name="targets" rows="5" placeholder="081234567890,Budi&#10;6281298765432,Sari&#10;atau CSV dengan judul: nomor,nama,kota"></textarea></label>
      <p class="hint" data-cexample></p>
      <label class="file">atau unggah file CSV/TXT (bisa pilih banyak file sekaligus) <input type="file" accept=".csv,.txt,text/plain,text/csv" multiple data-file></label>
      <p class="error" data-err></p></div>
      <aside class="wa-preview"></aside>
      <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="submit">Simpan draft</button></div>
    </form>`, { wide: true, xwide: true });
  const f = $('#newForm', d);
  const ctx = () => ({ targets: f.targets.value, vars: varsFromTargets(f.targets.value) });
  const tools = messageTools(f, f.message, ctx);
  let preview = { update: () => {} };
  const tpl = templateTabs(f, f.message, preset ? preset.messages : [''], () => preview.update());
  const imgs = imagesEditor($('[data-imgs]', f), preset ? preset.images : [], () => preview.update());
  if (preset) f.name.value = preset.name;
  preview = waPreview(f, () => ({ message: f.message.value, vars: firstTargetVars(f.targets.value), image: imgs.firstUrl() }));
  f.message.addEventListener('input', preview.update);
  f.targets.addEventListener('input', () => { tools.refresh(); preview.update(); });
  readFileInto($('[data-file]', f), f.targets);
  const picker = attachCountry(f, f.targets);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('[data-err]', f).textContent = '';
    try {
      const messages = tpl.values();
      if (!messages.length) { $('[data-err]', f).textContent = 'Pesan wajib diisi'; return; }
      if (!(await confirmMessage(messages.join('\n'), ctx()))) return;
      const r = await api('POST', '/admin/campaigns', {
        name: f.name.value, messages, targets: f.targets.value, country: picker.dial,
        ...(preset ? { copy_from: preset.id, copy_image_ids: imgs.keptIds() } : {}),
      });
      let note = '';
      if (preset) {
        const errs = await imgs.uploadAdded(r.campaign.id);
        if (errs.length) note = ` Sebagian gambar gagal diunggah: ${errs[0]}`;
      } else if (imgs.dirty()) {
        const errs = await imgs.apply(r.campaign.id);
        note = errs.length ? ` Sebagian gambar gagal diunggah: ${errs[0]}` : ' Gambar tersimpan.';
      }
      d.close();
      toast(importText(r.imported) + note);
      onDone();
    } catch (ex) { $('[data-err]', f).textContent = ex.message; }
  });
}

async function editDialog(c, onDone) {
  const d = modal(`${modalHead(`Ubah: ${esc(c.name)}`)}
    <div class="modal-body with-preview" id="editForm"><div class="form-col">
      <label>Pesan</label><div class="tpl-tabs"></div><div class="msg-tools"></div>
      <textarea class="msg" rows="8" maxlength="4000" data-msg></textarea>
      <div class="msg-preview hidden"></div>
      <label>Gambar</label><div data-img></div>
      <p class="error" data-err></p></div>
      <aside class="wa-preview"></aside>
    </div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="button" data-save>Simpan</button></div>`, { wide: true, xwide: true });
  // Gambar & variasi teks: diterapkan saat Simpan.
  let preview = { update: () => {} };
  const imgs = imagesEditor($('[data-img]', d), c.images || [], () => preview.update());
  const root = $('#editForm', d);
  let vars = ['nama'];
  const ctx = () => ({ campaignId: c.id, vars });
  const tools = messageTools(root, $('[data-msg]', d), ctx);
  const tpl = templateTabs(root, $('[data-msg]', d), [c.message, ...(c.message_variants || [])], () => preview.update());
  let sampleVars = { nama: 'Budi' };
  preview = waPreview(root, () => ({ message: $('[data-msg]', d).value, vars: sampleVars, image: imgs.firstUrl() }));
  $('[data-msg]', d).addEventListener('input', preview.update);
  // Variabel & contoh isi diambil dari nomor pertama kampanye.
  fetchPreview('', ctx()).then((r) => {
    vars = r.variables;
    if (r.sample_vars) sampleVars = r.sample_vars;
    tools.refresh();
    preview.update();
  }).catch(() => {});
  $('[data-save]', d).addEventListener('click', async () => {
    try {
      const messages = tpl.values();
      if (!messages.length) { $('[data-err]', d).textContent = 'Pesan wajib diisi'; return; }
      if (!(await confirmMessage(messages.join('\n'), ctx()))) return;
      await api('PATCH', `/admin/campaigns/${c.id}`, { messages });
      const errs = imgs.dirty() ? await imgs.apply(c.id) : [];
      d.close();
      toast(errs.length ? `Kampanye diperbarui. Sebagian gambar gagal: ${errs[0]}` : 'Kampanye diperbarui');
      onDone();
    } catch (ex) { $('[data-err]', d).textContent = ex.message; }
  });
}

function addTargetsDialog(c, onDone) {
  const d = modal(`${modalHead(`Tambah nomor: ${esc(c.name)}`)}
    <div class="modal-body"><div class="cpick-row"><span>Kode negara nomor target</span><div data-country></div></div>
      <label>Nomor (satu per baris, boleh "nomor,nama" atau CSV dengan judul). Nomor yang sudah ada di kampanye otomatis dilewati.
      <textarea rows="8" data-t></textarea></label><p class="hint" data-cexample></p>
      <label class="file">atau unggah file CSV/TXT (bisa pilih banyak file sekaligus) <input type="file" accept=".csv,.txt,text/plain,text/csv" multiple data-file></label><p class="error" data-err></p></div>
    <div class="modal-foot"><button type="button" class="ghost" data-close>Batal</button><button type="button" data-save>Tambahkan</button></div>`);
  readFileInto($('[data-file]', d), $('[data-t]', d));
  const picker = attachCountry(d, $('[data-t]', d), (cnt) => {
    const b = $('[data-save]', d);
    b.textContent = cnt.valid ? `Tambahkan ${num(cnt.valid)} nomor` : 'Tambahkan';
    b.disabled = !cnt.valid;
  });
  $('[data-save]', d).addEventListener('click', async () => {
    try {
      const r = await api('POST', `/admin/campaigns/${c.id}/targets`, { targets: $('[data-t]', d).value, country: picker.dial });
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
        <td>${t.attempts}</td><td>${time(t.sent_at)}</td><td>${time(t.delivered_at)}</td><td class="muted">${esc(t.fail_reason || '')}</td></tr>`), 'Belum ada nomor', 'm-rows m-targets');
  };
  d.addEventListener('click', (e) => { const b = e.target.closest('[data-ts]'); if (b) load(b.dataset.ts).catch((ex) => toast(ex.message, 'bad')); });
  load('').catch((ex) => toast(ex.message, 'bad'));
}
