-- Variasi teks & gambar kampanye, 2 rekening penarikan, verifikasi sidik jari / OTP Telegram.
-- Aditif dan aman dijalankan ulang.

-- ---------- Variasi teks (rotasi template) ----------
alter table campaigns add column if not exists message_variants text[] not null default '{}';

-- ---------- Beberapa gambar per kampanye (dipilih acak per pesan) ----------
alter table campaign_images add column if not exists id bigserial;
do $$
begin
  if exists (
    select 1 from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
    where k.conrelid = 'campaign_images'::regclass and k.contype = 'p' and a.attname = 'campaign_id'
  ) then
    alter table campaign_images drop constraint campaign_images_pkey;
    alter table campaign_images add primary key (id);
  end if;
end $$;
create index if not exists campaign_images_campaign_idx on campaign_images (campaign_id, id);
create unique index if not exists campaign_images_campaign_sha_key on campaign_images (campaign_id, sha256);
-- Gambar yang dipakai pesan ini (null = pakai gambar pertama kampanye, untuk tugas lama).
alter table targets add column if not exists image_sha text;

-- ---------- Maksimal 2 rekening penarikan per akun ----------
alter table payout_accounts add column if not exists id bigserial;
do $$
begin
  if exists (
    select 1 from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
    where k.conrelid = 'payout_accounts'::regclass and k.contype = 'p' and a.attname = 'user_id'
  ) then
    alter table payout_accounts drop constraint payout_accounts_pkey;
    alter table payout_accounts add primary key (id);
  end if;
end $$;
create index if not exists payout_accounts_user_idx on payout_accounts (user_id, id);

-- Metode USDT/Binance dipastikan ada & aktif (diatur lewat Pengaturan > USDT & Binance).
insert into payout_providers (kind, name, digits_min, digits_max, sort, network)
select v.kind, v.name, v.dmin, v.dmax, v.sort, v.network
from (values
  ('usdt', 'USDT TRC20', 34, 34, 101, 'trc20'),
  ('usdt', 'USDT BEP20', 42, 42, 102, 'bep20'),
  ('usdt', 'USDT ERC20', 42, 42, 103, 'erc20'),
  ('usdt', 'Binance Pay (Binance ID)', 6, 12, 104, 'binance')
) as v(kind, name, dmin, dmax, sort, network)
where not exists (select 1 from payout_providers p where p.network = v.network);
update payout_providers set active = true where kind = 'usdt' and not active;

-- ---------- Verifikasi tindakan penting (penarikan, ganti sandi, ganti Telegram) ----------
-- Kunci sidik jari: kunci publik EC dari Android Keystore (kunci privat tidak pernah keluar dari HP).
create table if not exists bio_keys (
  user_id    bigint primary key references users (id) on delete cascade,
  key_id     text not null,
  public_key text not null,
  created_at timestamptz not null default now()
);

create table if not exists verify_challenges (
  id          text primary key,
  user_id     bigint not null references users (id) on delete cascade,
  purpose     text not null,
  nonce       text not null,
  otp_hash    text,
  otp_sent_at timestamptz,
  attempts    integer not null default 0,
  method      text,
  created_at  timestamptz not null default now(),
  verified_at timestamptz,
  used_at     timestamptz
);
create index if not exists verify_challenges_user_idx on verify_challenges (user_id, created_at);
