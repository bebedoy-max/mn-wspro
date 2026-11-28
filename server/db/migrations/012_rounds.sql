-- Ronde kirim ulang (seperti WS Pro web): pesan yang tidak dapat reward dikirim ulang lewat
-- nomor/worker lain, maksimal 3 ronde per kampanye. Aditif & aman diulang.
alter table targets add column if not exists round int not null default 1;
alter table targets add column if not exists excluded_users bigint[] not null default '{}';
create index if not exists targets_round_idx on targets (campaign_id, round, status);

-- Jejak setiap percobaan sebelum dikirim ulang (riwayat ronde sebelumnya tidak hilang).
create table if not exists target_rounds (
  id           bigserial primary key,
  target_id    bigint not null references targets(id) on delete cascade,
  round        int not null,
  user_id      bigint references users(id) on delete set null,
  sender_phone text,
  status       text not null,
  sent_at      timestamptz,
  fail_reason  text,
  created_at   timestamptz not null default now()
);
create index if not exists target_rounds_target_idx on target_rounds (target_id);
create index if not exists target_rounds_user_idx on target_rounds (user_id, created_at);
