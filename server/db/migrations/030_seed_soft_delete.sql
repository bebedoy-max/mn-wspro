-- Hapus nomor pantau = disembunyikan (riwayat tugas & bukti kecurangan tetap utuh).
-- Sebelumnya delete gagal: tugas pancingan kehilangan seed_id lalu bentrok dengan indeks unik (kampanye, nomor).
alter table seed_numbers add column if not exists deleted_at timestamptz;
alter table seed_numbers drop constraint if exists seed_numbers_phone_key;
create unique index if not exists seed_numbers_phone_live_key on seed_numbers (phone) where deleted_at is null;
