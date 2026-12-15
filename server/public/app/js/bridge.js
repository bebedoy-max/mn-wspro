// Jembatan ke aplikasi Android (WebView -> Kotlin). Di browser biasa, fitur blast tidak tersedia.
const N = typeof window !== 'undefined' ? window.WSProNative : undefined;
export const inApp = !!N;

const call = (fn, ...args) => {
  if (!N || typeof N[fn] !== 'function') return null;
  try { return N[fn](...args); } catch { return null; }
};
const json = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };

// Balasan asinkron dari APK (sidik jari): window.__aproBio(id, hasil).
const pending = new Map();
if (typeof window !== 'undefined') {
  window.__aproBio = (id, result) => { const f = pending.get(id); pending.delete(id); f?.(result || { ok: false }); };
}
const bioCall = (fn, nonce, title) => new Promise((resolve) => {
  if (!N || typeof N[fn] !== 'function') { resolve({ ok: false, error: 'Sidik jari hanya di aplikasi APRO BC versi terbaru' }); return; }
  const id = `b${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
  pending.set(id, resolve);
  try { N[fn](nonce, title, id); } catch (e) { pending.delete(id); resolve({ ok: false, error: String(e) }); }
});

// Hasil izin kontak dari APK: window.__aproContacts(id, granted).
const contactWait = new Map();
if (typeof window !== 'undefined') {
  window.__aproContacts = (id, ok) => { const f = contactWait.get(id); contactWait.delete(id); f?.(!!ok); };
}

export const bridge = {
  /** Status mesin blast & izin HP. */
  state: () => json(call('getState'), null),
  start: () => json(call('start'), { ok: false, error: 'Buka aplikasi APRO BC di HP untuk mulai blast.' }),
  stop: () => call('stop'),
  setWaPackage: (pkg) => call('setWaPackage', pkg),
  openAccessibility: () => call('openAccessibility'),
  openAppInfo: () => call('openAppInfo'),
  openBattery: () => call('openBatterySettings'),
  setSenderPhone: (phone) => call('setSenderPhone', String(phone || '')),
  canVerify: () => !!N && typeof N.verifyNumber === 'function',
  verifyNumber: (phone) => call('verifyNumber', String(phone || '')),
  canDetect: () => !!N && typeof N.detectNumber === 'function',
  detectNumber: () => call('detectNumber'),
  setAutoA11yOff: (on) => call('setAutoA11yOff', !!on),
  disableAccessibility: () => call('disableAccessibility'),
  canDisableA11y: () => !!N && typeof N.disableAccessibility === 'function',
  setSession: (token, username) => call('setSession', token, username),
  clearSession: () => call('clearSession'),
  nativeToken: () => call('getToken') || '',
  /** true = terbuka; false = gagal (APK baru); null = APK lama (tidak diketahui). */
  openUrl: (url) => (inApp ? call('openUrl', url) : (window.open(url, '_blank'), true)),
  share: (text) => (inApp ? call('share', text) : navigator.share?.({ text }).catch(() => {})),
  version: () => json(call('getVersion'), null),
  /** Sidik jari: {available, keyId}; null di browser / APK lama. */
  bioStatus: () => json(call('bioStatus'), null),
  bioSign: (nonce, title) => bioCall('bioSign', nonce, title),
  bioEnroll: (nonce, title) => bioCall('bioEnroll', nonce, title),
  bioReset: () => call('bioReset'),
  /** Notifikasi bersuara: cek penarikan diproses / kampanye baru (APK 1.10+). */
  checkEvents: () => call('checkEvents'),
  /** Simpan kontak (APK 1.11+): null = APK lama tanpa fitur ini. */
  contactsGranted: () => (N && typeof N.contactsGranted === 'function' ? !!call('contactsGranted') : null),
  requestContacts: () => new Promise((resolve) => {
    if (!N || typeof N.requestContacts !== 'function') { resolve(null); return; }
    const id = `c${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
    contactWait.set(id, resolve);
    setTimeout(() => { if (contactWait.has(id)) { contactWait.delete(id); resolve(!!call('contactsGranted')); } }, 60000);
    try { N.requestContacts(id); } catch { contactWait.delete(id); resolve(null); }
  }),
};
