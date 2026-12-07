-- Pesan ke nomor pantau yang ditarik ("hapus untuk semua orang") / diedit setelah terkirim.
alter table seed_receipts add column if not exists revoked_at timestamptz;
alter table seed_receipts add column if not exists edited_at timestamptz;
alter table seed_receipts add column if not exists edited_body text;
