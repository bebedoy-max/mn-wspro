import { pool } from './db.js';

export const MIN_DELAY_FLOOR = 15; // detik; jarak kirim tidak boleh di bawah ini
export const REWARD_ON = ['sent', 'delivered', 'read'];

/** Kecepatan kirim pilihan blaster (jeda acak antar pesan, detik). */
export const SPEEDS = {
  nekad: { label: 'NEKAD', min: 7, max: 15 },
  barbar: { label: 'Barbar', min: 15, max: 30 },
  aman: { label: 'Aman', min: 30, max: 40 },
  aman_banget: { label: 'Aman Banget', min: 40, max: 60 },
};
export const speedOf = (key) => SPEEDS[key] || SPEEDS.aman;

/** Kecepatan cepat yang ikut penyesuaian otomatis bila pesannya terus centang 1. */
export const FAST_SPEEDS = ['nekad', 'barbar'];
export const AUTO_STEP = 10; // pesan per tahap penyesuaian
/** Kecepatan yang benar-benar dipakai: NEKAD/Barbar turun ke Aman Banget mulai level 1 (di latar belakang). */
export const effectiveSpeed = (u) => (FAST_SPEEDS.includes(u?.send_speed) && Number(u?.auto_level) >= 1 ? 'aman_banget' : u?.send_speed);

export const DEFAULTS = {
  delay_min: 15,
  delay_max: 30,
  reward_on: 'sent',
  reward_per_message: 0, // pesan dengan gambar
  reward_per_message_text: null, // pesan tanpa gambar; null = sama dengan dengan gambar
  reward_image_enabled: true, // pilihan "Pakai gambar" tampil & bisa dipakai blaster
  reward_text_enabled: true, // pilihan "Tanpa gambar" (dan mode Batch) tampil & bisa dipakai blaster
  claim_timeout_sec: 300,
  max_rounds: 3, // 1 = tanpa kirim ulang
  round_grace_minutes: 30, // tunggu sebelum pesan tanpa reward masuk ronde berikutnya
  max_attempts: 3,
  default_country: '62',
  allow_register: true,
  require_telegram: true, // akun baru wajib menautkan Telegram (satu Telegram = satu akun)
  min_withdraw: 10000,
  max_unconfirmed_streak: 5,
  // Istirahat acak (anti deteksi): tiap N pesan (acak min-maks), berhenti X-Y detik (acak).
  rest_enabled: true,
  // Simpan nomor tujuan ke kontak HP sebelum chat dibuka (APK HP). Blaster boleh menyalakannya bila diizinkan admin.
  save_contact_enabled: false,
  // Paksa semua blaster memakai Simpan Kontak (otomatis, walau blaster belum menyalakannya). Berguna untuk
  // kampanye bergambar: nomor jadi kontak dulu agar bisa ditemukan di layar "Kirim ke..." WhatsApp UI baru.
  save_contact_force: false,
  // Tiap kiriman gambar dibuat sedikit unik (ubah piksel kecil, tak terlihat mata) agar WhatsApp tidak
  // mendeteksinya sebagai media identik yang disebar massal — mengurangi batasan. APK HP 1.15.4+.
  unique_image: false,
  // Kirim gambar dengan melampirkan dari galeri di dalam chat (jalan B, uji coba) alih-alih lewat layar
  // "Kirim ke..." yang tak menemukan nomor asing di WhatsApp UI baru. Butuh APK 1.15.5+. Uji dulu per HP.
  image_via_gallery: false,
  // Ganti nama & foto profil WhatsApp blaster otomatis sebelum blast (APK HP 1.15.0+).
  profile_enabled: false,
  profile_name: '', // kosong = nama tidak diubah
  profile_photo_sha: '', // kosong = foto tidak diubah (gambar di tabel app_media)
  profile_photo_mime: '',
  rest_every_min: 5,
  rest_every_max: 10,
  rest_sec_min: 60,
  rest_sec_max: 180,
  // Penarikan
  withdraw_fee: 0, // Rp, dipotong dari jumlah yang diajukan
  max_withdrawals_per_day: 0, // 0 = tanpa batas
  payout_local_enabled: true, // bank & e-wallet
  // USDT / Binance Pay
  usdt_enabled: false,
  usdt_networks: ['trc20', 'bep20', 'erc20', 'binance'],
  usdt_rate_mode: 'manual', // manual | auto (Indodax + selisih)
  usdt_rate_manual: 0,
  usdt_rate_spread: 1.5, // persen di atas harga Indodax
  usdt_min: 10, // USDT minimal diterima (jaringan on-chain)
  usdt_min_binance: 2,
  usdt_fee_trc20: 1,
  usdt_fee_bep20: 0.3,
  usdt_fee_erc20: 3,
  usdt_fee_binance: 0,
  usdt_verify_required: true,
  tronscan_api_key: '',
  // Nomor pantau (anti kecurangan) & penahanan saldo
  seed_enabled: true, // toggle utama nomor pantau; mati = tidak ada tugas pantau baru
  hp_enabled: true, // aplikasi HP (APK) boleh dipakai blast
  pc_enabled: true, // aplikasi PC (Windows) boleh dipakai blast
  seed_rate: 40, // rata-rata 1 dari N tugas diganti nomor pantau; 0 = mati
  seed_window_minutes: 30, // batas waktu pesan harus masuk ke nomor pantau
  seed_action: 'hold', // flag | hold | block
  seed_fail_threshold: 1, // ambil tindakan setelah N catatan curang terbuka
  pattern_check: true, // deteksi otomatis: N pesan terakhir 100% dibaca = blacklist (tanpa nomor pantau)
  read_all_count: 20, // N pesan terakhir yang dinilai
  read_all_scope: 'all', // all = semua blaster | new = hanya akun < 24 jam
  reward_hold_hours: 0, // reward baru bisa ditarik setelah N jam; 0 = langsung
  fraud_revert: true, // tertangkap curang (nomor pantau): nomor & reward kampanye dikembalikan ke antrean
  fraud_revert_days: 7, // pesan N hari terakhir yang dikembalikan
  seed_trust_after: 2, // akun + nomor WA yang sudah N kali terbukti pesannya masuk tidak dikirimi nomor pantau lagi; 0 = mati
  seed_trust_days: 7, // kepercayaan berlaku N hari, lalu dicek ulang; 0 = selamanya
  seed_dummy: true, // nomor jebakan: nomor acak yang tidak terdaftar di WhatsApp (diutamakan daripada nomor pantau asli)
  seed_dummy_pool: 20, // jumlah nomor jebakan siap pakai yang dijaga otomatis
  block_unofficial_wa: false, // tolak klaim dari WhatsApp modifikasi (GB/FM/YO)
  attest_required: false, // wajib APK APRO asli (Android Key Attestation) untuk ambil / lapor tugas
  attest_allow_pc: false, // saat wajib APK asli: aplikasi PC (tanpa attestation) tetap boleh blast
  app_cert_sha256: [], // sidik tanda tangan APK resmi tambahan (selain dari APK yang diunggah)
  wa_extra_certs: [], // tanda tangan WhatsApp tambahan yang dianggap resmi
  // Telegram
  support_telegram: '', // username akun official untuk bantuan (tanpa @)
  landing_variant: 4, // tampilan landing page di halaman utama (1-5); dipilih: Phone Mockup
  // Notifikasi bersuara otomatis ke aplikasi blaster (teks kosong = teks bawaan sesuai bahasa aplikasi).
  notif_campaign: true,
  notif_campaign_title: '',
  notif_campaign_body: '',
  notif_data: true,
  notif_data_title: '',
  notif_data_body: '',
  notif_wd: true,
  notif_update: true, // APK versi baru diunggah -> notifikasi berisi versi & catatan rilis
  notif_schedules: [], // [{ id, time: 'HH:MM' (WIB), title, body, enabled }]
  telegram_bot_token: '',
  payout_channel_enabled: false, // posting bukti penarikan ke channel
  payout_channel_chat_id: '',
  payout_channel_link: '',
  payout_channel_require_join: false, // worker wajib join channel sebelum menarik saldo
  // Referral (komisi Rp per pesan yang dikirim downline)
  referral_levels: 1,
  referral_rate_l1: 0,
  referral_rate_l2: 0,
  referral_rate_l3: 0,
};

const NETWORKS = ['trc20', 'bep20', 'erc20', 'binance'];
const num = (v, d, lo, hi) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const bool = (v, d) => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : d);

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
    reward_per_message_text: clamp(int(s.reward_per_message_text ?? s.reward_per_message, DEFAULTS.reward_per_message), 0, 1_000_000),
    // Minimal satu pilihan aktif; bila keduanya dimatikan, "Pakai gambar" tetap aktif.
    reward_image_enabled: bool(s.reward_image_enabled, true) || !bool(s.reward_text_enabled, true),
    reward_text_enabled: bool(s.reward_text_enabled, true),
    claim_timeout_sec: clamp(int(s.claim_timeout_sec, DEFAULTS.claim_timeout_sec), 60, 3600),
    max_rounds: clamp(int(s.max_rounds, DEFAULTS.max_rounds), 1, 3),
    round_grace_minutes: clamp(int(s.round_grace_minutes, DEFAULTS.round_grace_minutes), 5, 1440),
    max_attempts: clamp(int(s.max_attempts, DEFAULTS.max_attempts), 1, 10),
    default_country: cc || DEFAULTS.default_country,
    allow_register: s.allow_register === true || s.allow_register === 'true',
    require_telegram: bool(s.require_telegram, true),
    min_withdraw: Math.max(0, int(s.min_withdraw, DEFAULTS.min_withdraw)),
    max_unconfirmed_streak: clamp(int(s.max_unconfirmed_streak, DEFAULTS.max_unconfirmed_streak), 1, 100),
    rest_enabled: bool(s.rest_enabled, true),
    save_contact_enabled: bool(s.save_contact_enabled, false),
    save_contact_force: bool(s.save_contact_force, false),
    unique_image: bool(s.unique_image, false),
    image_via_gallery: bool(s.image_via_gallery, false),
    profile_enabled: bool(s.profile_enabled, false),
    profile_name: text(s.profile_name, 25),
    profile_photo_sha: /^[0-9a-f]{64}$/.test(String(s.profile_photo_sha ?? '')) ? String(s.profile_photo_sha) : '',
    profile_photo_mime: ['image/jpeg', 'image/png', 'image/webp'].includes(s.profile_photo_mime) ? s.profile_photo_mime : 'image/jpeg',
    rest_every_min: clamp(int(s.rest_every_min, DEFAULTS.rest_every_min), 1, 500),
    rest_every_max: clamp(int(s.rest_every_max, DEFAULTS.rest_every_max), clamp(int(s.rest_every_min, DEFAULTS.rest_every_min), 1, 500), 500),
    rest_sec_min: clamp(int(s.rest_sec_min, DEFAULTS.rest_sec_min), 10, 3600),
    rest_sec_max: clamp(int(s.rest_sec_max, DEFAULTS.rest_sec_max), clamp(int(s.rest_sec_min, DEFAULTS.rest_sec_min), 10, 3600), 3600),
    withdraw_fee: clamp(int(s.withdraw_fee, 0), 0, 10_000_000),
    max_withdrawals_per_day: clamp(int(s.max_withdrawals_per_day, 0), 0, 100),
    payout_local_enabled: bool(s.payout_local_enabled, true),
    usdt_enabled: bool(s.usdt_enabled, false),
    usdt_networks: (Array.isArray(s.usdt_networks) ? s.usdt_networks : DEFAULTS.usdt_networks).filter((n) => NETWORKS.includes(n)),
    usdt_rate_mode: s.usdt_rate_mode === 'auto' ? 'auto' : 'manual',
    usdt_rate_manual: clamp(int(s.usdt_rate_manual, 0), 0, 1_000_000),
    usdt_rate_spread: num(s.usdt_rate_spread, 1.5, 0, 50),
    usdt_min: num(s.usdt_min, 10, 0, 100_000),
    usdt_min_binance: num(s.usdt_min_binance, 2, 0, 100_000),
    usdt_fee_trc20: num(s.usdt_fee_trc20, 1, 0, 100),
    usdt_fee_bep20: num(s.usdt_fee_bep20, 0.3, 0, 100),
    usdt_fee_erc20: num(s.usdt_fee_erc20, 3, 0, 100),
    usdt_fee_binance: num(s.usdt_fee_binance, 0, 0, 100),
    usdt_verify_required: bool(s.usdt_verify_required, true),
    tronscan_api_key: String(s.tronscan_api_key ?? '').trim().slice(0, 100),
    landing_variant: clamp(int(s.landing_variant, 4), 1, 5),
    notif_campaign: bool(s.notif_campaign, true),
    notif_campaign_title: text(s.notif_campaign_title, 80),
    notif_campaign_body: text(s.notif_campaign_body, 300),
    notif_data: bool(s.notif_data, true),
    notif_data_title: text(s.notif_data_title, 80),
    notif_data_body: text(s.notif_data_body, 300),
    notif_wd: bool(s.notif_wd, true),
    notif_update: bool(s.notif_update, true),
    notif_schedules: (Array.isArray(s.notif_schedules) ? s.notif_schedules : []).slice(0, 10)
      .map((x, i) => ({
        id: typeof x?.id === 'string' && /^[a-z0-9]{4,16}$/.test(x.id) ? x.id : `s${i}${Date.now().toString(36)}`,
        time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(x?.time)) ? String(x.time) : '09:00',
        title: text(x?.title, 80),
        body: text(x?.body, 300),
        enabled: x?.enabled !== false,
      }))
      .filter((x) => x.title && x.body),
    support_telegram: String(s.support_telegram ?? '').trim().replace(/^(https?:\/\/)?(t\.me\/|telegram\.me\/)/i, '').replace(/^@/, '').slice(0, 64),
    telegram_bot_token: String(s.telegram_bot_token ?? '').trim().slice(0, 100),
    payout_channel_enabled: s.payout_channel_enabled === true || s.payout_channel_enabled === 'true',
    payout_channel_chat_id: String(s.payout_channel_chat_id ?? '').trim().slice(0, 64),
    payout_channel_link: String(s.payout_channel_link ?? '').trim().slice(0, 200),
    payout_channel_require_join: s.payout_channel_require_join === true || s.payout_channel_require_join === 'true',
    seed_rate: clamp(int(s.seed_rate, DEFAULTS.seed_rate), 0, 1000),
    seed_window_minutes: clamp(int(s.seed_window_minutes, DEFAULTS.seed_window_minutes), 5, 240),
    seed_action: ['flag', 'hold', 'block'].includes(s.seed_action) ? s.seed_action : DEFAULTS.seed_action,
    seed_fail_threshold: clamp(int(s.seed_fail_threshold, DEFAULTS.seed_fail_threshold), 1, 20),
    pattern_check: bool(s.pattern_check, true),
    read_all_count: clamp(int(s.read_all_count, DEFAULTS.read_all_count), 10, 100),
    read_all_scope: ['all', 'new'].includes(s.read_all_scope) ? s.read_all_scope : DEFAULTS.read_all_scope,
    seed_enabled: bool(s.seed_enabled, true),
    hp_enabled: bool(s.hp_enabled, true),
    pc_enabled: bool(s.pc_enabled, true),
    reward_hold_hours: clamp(int(s.reward_hold_hours, DEFAULTS.reward_hold_hours), 0, 720),
    fraud_revert: bool(s.fraud_revert, true),
    fraud_revert_days: clamp(int(s.fraud_revert_days, DEFAULTS.fraud_revert_days), 1, 90),
    seed_trust_after: clamp(int(s.seed_trust_after, DEFAULTS.seed_trust_after), 0, 50),
    seed_trust_days: clamp(int(s.seed_trust_days, DEFAULTS.seed_trust_days), 0, 365),
    seed_dummy: bool(s.seed_dummy, true),
    seed_dummy_pool: clamp(int(s.seed_dummy_pool, DEFAULTS.seed_dummy_pool), 5, 200),
    block_unofficial_wa: bool(s.block_unofficial_wa, false),
    attest_required: bool(s.attest_required, false),
    attest_allow_pc: bool(s.attest_allow_pc, false),
    app_cert_sha256: (Array.isArray(s.app_cert_sha256) ? s.app_cert_sha256 : String(s.app_cert_sha256 || '').split(/[\s,]+/))
      .map((x) => String(x).toLowerCase().replace(/[^0-9a-f]/g, '')).filter((x) => x.length === 64).slice(0, 10),
    wa_extra_certs: (Array.isArray(s.wa_extra_certs) ? s.wa_extra_certs : []).map((x) => String(x).toLowerCase().trim()).filter((x) => /^[0-9a-f]{64}$/.test(x)).slice(0, 20),
    referral_levels: clamp(int(s.referral_levels, 1), 0, 3),
    referral_rate_l1: clamp(int(s.referral_rate_l1, 0), 0, 1_000_000),
    referral_rate_l2: clamp(int(s.referral_rate_l2, 0), 0, 1_000_000),
    referral_rate_l3: clamp(int(s.referral_rate_l3, 0), 0, 1_000_000),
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
    reward_per_message_text: s.reward_per_message_text,
    reward_image_enabled: s.reward_image_enabled,
    reward_text_enabled: s.reward_text_enabled,
    support_telegram: s.support_telegram,
    min_withdraw: s.min_withdraw,
    max_unconfirmed_streak: s.max_unconfirmed_streak,
    rest_enabled: s.rest_enabled,
    save_contact_enabled: s.save_contact_enabled,
    save_contact_force: s.save_contact_force,
    unique_image: s.unique_image,
    image_via_gallery: s.image_via_gallery,
    // Profil WhatsApp yang dipasang sebelum blast; versi berubah bila nama / foto diganti admin.
    profile: s.profile_enabled && (s.profile_name || s.profile_photo_sha) ? {
      name: s.profile_name, photo_sha: s.profile_photo_sha || null, photo_mime: s.profile_photo_sha ? s.profile_photo_mime : null,
      version: `${s.profile_photo_sha.slice(0, 12)}:${s.profile_name}`,
    } : null,
    hp_enabled: s.hp_enabled,
    pc_enabled: s.pc_enabled,
    rest_every_min: s.rest_every_min,
    rest_every_max: s.rest_every_max,
    rest_sec_min: s.rest_sec_min,
    rest_sec_max: s.rest_sec_max,
    withdraw_fee: s.withdraw_fee,
    max_withdrawals_per_day: s.max_withdrawals_per_day,
    payout_local_enabled: s.payout_local_enabled,
    usdt_enabled: s.usdt_enabled,
    usdt_networks: s.usdt_enabled ? s.usdt_networks : [],
    usdt_min: s.usdt_min,
    usdt_min_binance: s.usdt_min_binance,
    usdt_fees: { trc20: s.usdt_fee_trc20, bep20: s.usdt_fee_bep20, erc20: s.usdt_fee_erc20, binance: s.usdt_fee_binance },
    referral_levels: s.referral_levels,
    referral_rates: [s.referral_rate_l1, s.referral_rate_l2, s.referral_rate_l3].slice(0, s.referral_levels),
  };
}
