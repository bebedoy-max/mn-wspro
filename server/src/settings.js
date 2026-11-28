import { pool } from './db.js';

export const MIN_DELAY_FLOOR = 15; // detik; jarak kirim tidak boleh di bawah ini
export const REWARD_ON = ['sent', 'delivered', 'read'];

export const DEFAULTS = {
  delay_min: 15,
  delay_max: 30,
  reward_on: 'sent',
  reward_per_message: 0,
  claim_timeout_sec: 300,
  max_attempts: 3,
  default_country: '62',
  allow_register: true,
  min_withdraw: 10000,
  max_unconfirmed_streak: 5,
};

const int = (v, d) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Rapikan nilai pengaturan sehingga selalu aman dipakai (jarak minimal 15 dtk, maks >= min). */
export function normalizeSettings(raw) {
  const s = { ...DEFAULTS, ...raw };
  const delayMin = clamp(int(s.delay_min, DEFAULTS.delay_min), MIN_DELAY_FLOOR, 3600);
  const delayMax = clamp(int(s.delay_max, DEFAULTS.delay_max), delayMin, 3600);
  const cc = String(s.default_country ?? '').replace(/\D/g, '');
  return {
    delay_min: delayMin,
    delay_max: delayMax,
    reward_on: REWARD_ON.includes(s.reward_on) ? s.reward_on : DEFAULTS.reward_on,
    reward_per_message: clamp(int(s.reward_per_message, DEFAULTS.reward_per_message), 0, 1_000_000),
    claim_timeout_sec: clamp(int(s.claim_timeout_sec, DEFAULTS.claim_timeout_sec), 60, 3600),
    max_attempts: clamp(int(s.max_attempts, DEFAULTS.max_attempts), 1, 10),
    default_country: cc || DEFAULTS.default_country,
    allow_register: s.allow_register === true || s.allow_register === 'true',
    min_withdraw: Math.max(0, int(s.min_withdraw, DEFAULTS.min_withdraw)),
    max_unconfirmed_streak: clamp(int(s.max_unconfirmed_streak, DEFAULTS.max_unconfirmed_streak), 1, 100),
  };
}

export async function getSettings(db = pool) {
  const { rows } = await db.query('select key, value from settings');
  const raw = {};
  for (const r of rows) raw[r.key] = r.value;
  return normalizeSettings(raw);
}

export async function saveSettings(patch, db = pool) {
  const current = await getSettings(db);
  const next = normalizeSettings({ ...current, ...patch });
  for (const [key, value] of Object.entries(next)) {
    await db.query(
      `insert into settings (key, value) values ($1, $2::jsonb)
       on conflict (key) do update set value = excluded.value`,
      [key, JSON.stringify(value)],
    );
  }
  return next;
}

/** Bagian pengaturan yang perlu diketahui aplikasi blaster. */
export function publicSettings(s) {
  return {
    delay_min: s.delay_min,
    delay_max: s.delay_max,
    reward_on: s.reward_on,
    reward_per_message: s.reward_per_message,
    min_withdraw: s.min_withdraw,
    max_unconfirmed_streak: s.max_unconfirmed_streak,
  };
}
