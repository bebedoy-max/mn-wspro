-- Cek ulang centang pesan yang masih centang 1 (penerima offline saat dikirim). Aditif & aman diulang.
alter table targets add column if not exists rechecked_at timestamptz;
alter table targets add column if not exists recheck_count int not null default 0;
create index if not exists targets_recheck_idx on targets (claimed_by, status, sent_at) where status = 'sent';
