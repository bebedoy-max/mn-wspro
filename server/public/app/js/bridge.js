// Jembatan ke aplikasi Android (WebView -> Kotlin). Di browser biasa, fitur blast tidak tersedia.
const N = typeof window !== 'undefined' ? window.WSProNative : undefined;
export const inApp = !!N;

const call = (fn, ...args) => {
  if (!N || typeof N[fn] !== 'function') return null;
  try { return N[fn](...args); } catch { return null; }
};
const json = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };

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
  setAutoA11yOff: (on) => call('setAutoA11yOff', !!on),
  disableAccessibility: () => call('disableAccessibility'),
  canDisableA11y: () => !!N && typeof N.disableAccessibility === 'function',
  setSession: (token, username) => call('setSession', token, username),
  clearSession: () => call('clearSession'),
  nativeToken: () => call('getToken') || '',
  openUrl: (url) => (inApp ? call('openUrl', url) : window.open(url, '_blank')),
  share: (text) => (inApp ? call('share', text) : navigator.share?.({ text }).catch(() => {})),
  version: () => json(call('getVersion'), null),
};
