-- Waktu kampanye dijalankan admin (dipakai notifikasi "kampanye baru" di aplikasi blaster).
alter table campaigns add column if not exists started_at timestamptz;
