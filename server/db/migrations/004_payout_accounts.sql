-- Rekening penarikan blaster + daftar bank/e-wallet (diatur super admin). Aditif dan aman dijalankan ulang.

create table if not exists payout_providers (
  id         bigserial primary key,
  kind       text not null check (kind in ('bank', 'ewallet')),
  name       text not null,
  digits_min integer not null check (digits_min between 4 and 30),
  digits_max integer not null check (digits_max between 4 and 30),
  active     boolean not null default true,
  sort       integer not null default 0,
  check (digits_max >= digits_min)
);
create unique index if not exists payout_providers_name_key on payout_providers (lower(name));

-- Data awal (sama dengan WS Pro web); hanya diisi bila tabel masih kosong.
insert into payout_providers (kind, name, digits_min, digits_max, sort)
select v.kind, v.name, v.dmin, v.dmax, v.sort
from (values
  ('bank', 'BCA', 10, 10, 1), ('bank', 'BRI', 15, 15, 2), ('bank', 'Mandiri', 10, 13, 3),
  ('bank', 'BNI', 10, 10, 4), ('bank', 'BSI', 10, 10, 5), ('bank', 'CIMB Niaga', 12, 14, 6),
  ('bank', 'Permata', 10, 10, 7), ('bank', 'SeaBank', 10, 14, 8), ('bank', 'Bank Jago', 10, 14, 9),
  ('ewallet', 'DANA', 10, 14, 10), ('ewallet', 'OVO', 10, 14, 11), ('ewallet', 'GoPay', 10, 14, 12),
  ('ewallet', 'ShopeePay', 10, 14, 13), ('ewallet', 'LinkAja', 10, 14, 14)
) as v(kind, name, dmin, dmax, sort)
where not exists (select 1 from payout_providers);

-- Satu rekening penarikan per akun.
create table if not exists payout_accounts (
  user_id        bigint primary key references users (id) on delete cascade,
  provider_id    bigint not null references payout_providers (id),
  account_number text not null,
  account_name   text not null,
  updated_at     timestamptz not null default now()
);
