-- Notifikasi push instan (Firebase Cloud Messaging) ke aplikasi HP blaster.
create table if not exists push_tokens (
  token text primary key,
  user_id bigint not null references users(id) on delete cascade,
  lang text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on push_tokens (user_id);

-- Kunci rahasia server (mis. service account Firebase). Tidak pernah dikirim ke browser / aplikasi.
create table if not exists app_secrets (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now(),
  updated_by bigint references users(id) on delete set null
);

-- Penanda sudah dikirim lewat push (dikirim sekali; polling /events tetap jadi cadangan).
alter table push_notifications add column if not exists pushed_at timestamptz;
alter table withdrawals add column if not exists pushed_at timestamptz;
-- Data lama tidak dikirim ulang saat fitur ini pertama kali aktif.
update push_notifications set pushed_at = now() where pushed_at is null and send_at <= now();
update withdrawals set pushed_at = now() where pushed_at is null and status in ('approved', 'rejected');
