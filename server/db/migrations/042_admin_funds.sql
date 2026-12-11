-- Dana yang ditransfer owner / super admin ke admin penarikan (untuk hitung selisih dengan yang dibayarkan).
create table if not exists admin_funds (
  id          bigserial primary key,
  admin_id    bigint not null references users(id) on delete cascade,
  amount      numeric(14, 2) not null check (amount <> 0),
  note        text,
  funded_at   timestamptz not null default now(),
  created_by  bigint references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz,
  deleted_by  bigint references users(id) on delete set null
);
create index if not exists admin_funds_admin_idx on admin_funds (admin_id, funded_at) where deleted_at is null;
create index if not exists withdrawals_processed_idx on withdrawals (processed_at) where processed_at is not null;
