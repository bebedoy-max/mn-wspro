-- Nomor jebakan (dummy): nomor acak yang dipastikan TIDAK terdaftar di WhatsApp. Blaster jujur pasti melapor
-- "tidak terdaftar"; lapor terkirim / centang 2 / dibaca = bukti laporan palsu.
--   kind   : live (nomor pantau WhatsApp asli, tertaut) | dummy (nomor jebakan)
--   status : dummy_new (belum dicek) | dummy_ok (dicek: tidak terdaftar) | dummy_taken (ternyata terdaftar, tidak dipakai)
alter table seed_numbers add column if not exists kind text not null default 'live';
alter table seed_numbers add column if not exists checked_at timestamptz;
create index if not exists seed_numbers_kind on seed_numbers (kind, status) where deleted_at is null;
