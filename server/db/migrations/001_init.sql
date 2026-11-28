-- Manual WS Pro: skema awal. Aditif dan aman dijalankan ulang.

create table if not exists users (
  id            bigserial primary key,
  username      text not null,
  password_hash text not null,
  role          text not null default 'blaster' check (role in ('admin', 'blaster')),
  active        boolean not null default true,
  last_claim_at timestamptz,
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now()
);
create unique index if not exists users_username_key on users (lower(username));

create table if not exists campaigns (
  id         bigserial primary key,
  name       text not null,
  message    text not null,
  reward     numeric(12, 2) not null default 0 check (reward >= 0),
  status     text not null default 'draft'
             check (status in ('draft', 'running', 'paused', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists campaigns_name_key on campaigns (lower(name));

-- Satu baris = satu nomor target di satu kampanye.
--   pending     : menunggu diambil blaster
--   claimed     : sedang dikerjakan satu blaster
--   sent        : centang 1 terlihat di WhatsApp blaster
--   delivered   : centang 2
--   read        : centang 2 biru
--   unconfirmed : tombol kirim ditekan tapi centang tidak muncul (jam/tertunda) -> tidak dikirim ulang
--   failed      : gagal setelah batas percobaan
--   invalid     : nomor tidak terdaftar di WhatsApp
create table if not exists targets (
  id           bigserial primary key,
  campaign_id  bigint not null references campaigns (id) on delete cascade,
  phone        text not null,
  vars         jsonb not null default '{}'::jsonb,
  status       text not null default 'pending'
               check (status in ('pending', 'claimed', 'sent', 'delivered', 'read',
                                 'unconfirmed', 'failed', 'invalid')),
  message      text,
  claimed_by   bigint references users (id) on delete set null,
  claimed_at   timestamptz,
  sent_at      timestamptz,
  delivered_at timestamptz,
  read_at      timestamptz,
  attempts     integer not null default 0,
  fail_reason  text,
  created_at   timestamptz not null default now(),
  unique (campaign_id, phone)
);
create index if not exists targets_pending_idx on targets (campaign_id, id) where status = 'pending';
create index if not exists targets_claimed_idx on targets (claimed_at) where status = 'claimed';
create index if not exists targets_user_idx on targets (claimed_by, sent_at);

-- Reward: satu baris per target (unik), jadi reward tidak pernah ganda.
create table if not exists reward_ledger (
  id         bigserial primary key,
  user_id    bigint not null references users (id) on delete cascade,
  target_id  bigint not null unique references targets (id) on delete cascade,
  amount     numeric(12, 2) not null,
  created_at timestamptz not null default now()
);
create index if not exists reward_ledger_user_idx on reward_ledger (user_id, created_at);

create table if not exists withdrawals (
  id           bigserial primary key,
  user_id      bigint not null references users (id) on delete cascade,
  amount       numeric(12, 2) not null check (amount > 0),
  method       text not null,
  account      text not null,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note         text,
  created_at   timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists withdrawals_user_idx on withdrawals (user_id, created_at);

create table if not exists settings (
  key   text primary key,
  value jsonb not null
);

insert into settings (key, value) values
  ('delay_min', '15'),
  ('delay_max', '30'),
  ('reward_on', '"sent"'),
  ('claim_timeout_sec', '300'),
  ('max_attempts', '3'),
  ('default_country', '"62"'),
  ('allow_register', 'true'),
  ('min_withdraw', '10000'),
  ('max_unconfirmed_streak', '5')
on conflict (key) do nothing;
