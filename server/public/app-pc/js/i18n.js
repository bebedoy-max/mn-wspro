// Terjemahan aplikasi worker (bahasa sumber: Indonesia).
// Teks yang tampil di layar diterjemahkan langsung di DOM memakai kamus /app/i18n/<lang>.json,
// sehingga teks dari halaman, server (pesan error), dan mesin blast Android ikut diterjemahkan.
// Kamus: { "t": { "teks persis": "terjemahan" }, "p": [["pola {x} dengan isian", "terjemahan {x}"]] }.
// Bahasa: pilihan pengguna (localStorage) > negara IP (/api/public/lang) > Inggris.

export const LANGS = { en: 'English', id: 'Bahasa Indonesia', zh: '中文', hi: 'हिन्दी', ur: 'اردو' };
const KEY = 'apro_app_lang';
let dict = null;
let patterns = [];
export let lang = 'id';

const norm = (s) => s.replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(list) {
  return list.map(([src, dst]) => {
    const names = [];
    // {p..} = nomor telepon, {n..} = angka, lainnya = teks bebas.
    const re = esc(norm(src)).replace(/\\\{(\w+)\\\}/g, (_, n) => {
      names.push(n);
      if (n[0] === 'p') return '(\\+?[\\d][\\d\\s+-]*)';
      if (n[0] === 'n' || n[0] === 'm') return '([\\d][\\d.,\\-–]*)';
      return '(.+?)';
    });
    return { re: new RegExp(`^${re}$`), names, dst };
  });
}

/** Terjemahkan satu teks; tidak dikenal = dikembalikan apa adanya. */
export function tr(text) {
  if (!dict || text == null) return text;
  const s = String(text);
  const key = norm(s);
  if (!key || !/[A-Za-z]/.test(key)) return s;
  let out = dict[key];
  if (out === undefined) {
    for (const p of patterns) {
      const m = p.re.exec(key);
      if (!m) continue;
      out = p.dst.replace(/\{(\w+)\}/g, (_, n) => {
        const v = m[p.names.indexOf(n) + 1];
        return v === undefined ? `{${n}}` : tr(v); // isian bisa berupa teks yang juga diterjemahkan
      });
      break;
    }
  }
  if (out === undefined) {
    if (window.__i18nCollect) window.__i18nMissing.add(key);
    return s;
  }
  const lead = s.match(/^\s*/)[0];
  const trail = s.match(/\s*$/)[0];
  return lead + out + trail;
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'INPUT']);
const done = new WeakMap(); // node -> teks hasil terjemahan terakhir (agar tidak diterjemahkan ulang)

function translateText(node) {
  const v = node.nodeValue;
  if (done.get(node) === v) return;
  const p = node.parentElement;
  if (!p || SKIP.has(p.tagName) || p.closest('[data-no-tr],.mono')) return;
  const t = tr(v);
  done.set(node, t);
  if (t !== v) node.nodeValue = t;
}

const doneAttr = new WeakMap(); // elemen -> { atribut: teks hasil terjemahan }
function translateAttrs(el) {
  if (!el.getAttribute) return;
  for (const a of ['placeholder', 'title', 'aria-label']) {
    const v = el.getAttribute(a);
    if (!v) continue;
    const seen = doneAttr.get(el) || {};
    if (seen[a] === v) continue;
    const t = tr(v);
    seen[a] = t;
    doneAttr.set(el, seen);
    if (t !== v) el.setAttribute(a, t);
  }
}

function walk(root) {
  if (root.nodeType === 3) { translateText(root); return; }
  if (root.nodeType !== 1) return;
  translateAttrs(root);
  if (SKIP.has(root.tagName)) return;
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = it.nextNode(); n; n = it.nextNode()) {
    if (n.nodeType === 3) translateText(n);
    else translateAttrs(n);
  }
}

function observe() {
  walk(document.body);
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') translateText(m.target);
      else if (m.type === 'attributes') translateAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
}

export function savedLang() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

/** Ganti bahasa (disimpan di HP) lalu muat ulang halaman. */
export function setLang(code) {
  try { localStorage.setItem(KEY, code); } catch { /* diblokir */ }
  location.reload();
}

/** Tentukan bahasa, muat kamus, dan mulai menerjemahkan. Dipanggil sekali sebelum aplikasi digambar. */
export async function initI18n() {
  let code = savedLang();
  if (!LANGS[code]) {
    try { code = (await (await fetch('/api/public/lang')).json()).lang; } catch { code = null; }
  }
  lang = LANGS[code] ? code : 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
  document.documentElement.classList.add(`lang-${lang}`);
  if (lang !== 'id') {
    try {
      const d = await (await fetch(`/app-pc/i18n/${lang}.json`)).json();
      dict = {};
      for (const [k, v] of Object.entries(d.t || {})) dict[norm(k)] = v;
      patterns = compile(d.p || []);
    } catch { dict = null; }
  }
  window.MNW_T = tr;
  if (window.WSProNative?.setLanguage) { try { window.WSProNative.setLanguage(lang); } catch { /* APK lama */ } }
  if (dict) observe();
}

/** Pop up pilih bahasa (dipakai di layar login & Pengaturan). */
export function langPicker(modal, modalHead) {
  const d = modal(`${modalHead('🌐 Language / Bahasa')}<div class="modal-body list" data-no-tr>
    ${Object.entries(LANGS).map(([c, n]) => `<button class="row-item lang-row${c === lang ? ' on' : ''}" data-lang="${c}" lang="${c}"><div><b>${n}</b></div>${c === lang ? '✓' : ''}</button>`).join('')}
  </div>`);
  d.addEventListener('click', (e) => { const b = e.target.closest('[data-lang]'); if (b && b.dataset.lang !== lang) setLang(b.dataset.lang); else if (b) d.close(); });
}
