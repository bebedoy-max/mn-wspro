-- Sidik perangkat blaster (dikirim APK di setiap permintaan): WhatsApp resmi / modifikasi, APK APRO asli / modifikasi,
-- layanan aksesibilitas lain (auto-klik), model HP.
alter table users add column if not exists device jsonb;
alter table users add column if not exists device_at timestamptz;
