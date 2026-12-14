-- Pengamanan "hanya APK APRO asli" (Android Key Attestation). Lihat src/attest.js.
create table if not exists device_keys (
  id             text primary key,               -- sha256(kunci publik) 32 hex
  user_id        bigint not null references users (id) on delete cascade,
  public_key     bytea not null,                 -- SPKI (DER), kunci EC P-256 di chip keamanan HP
  security_level int not null,                   -- 1 = TEE, 2 = StrongBox
  model          text,
  created_at     timestamptz not null default now(),
  revoked_at     timestamptz
);
create index if not exists device_keys_user on device_keys (user_id);
alter table users add column if not exists attest_ok_at timestamptz;      -- terakhir lolos (permintaan bertanda tangan sah)
alter table users add column if not exists attest_error text;             -- alasan gagal terakhir
alter table users add column if not exists attest_error_at timestamptz;
