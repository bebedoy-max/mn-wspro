-- Simpan nomor tujuan ke kontak HP sebelum chat dibuka (pilihan blaster, diizinkan admin lewat pengaturan).
alter table users add column if not exists save_contact boolean not null default false;
