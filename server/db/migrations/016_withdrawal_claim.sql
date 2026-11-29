-- Kunci proses penarikan (seperti WS Pro web): satu admin "Proses" -> admin lain tidak bisa membayar
-- bersamaan (mencegah transfer ganda). Kunci tanpa perpanjangan > 10 menit dianggap lepas. Aditif & aman diulang.
alter table withdrawals add column if not exists claimed_by bigint references users(id) on delete set null;
alter table withdrawals add column if not exists claimed_at timestamptz;
alter table withdrawals add column if not exists processed_by bigint references users(id) on delete set null;
