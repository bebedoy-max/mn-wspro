-- Referral (komisi per pesan downline, s.d. 3 level) dan penarikan USDT / Binance Pay.
-- Aditif dan aman dijalankan ulang.

-- ---------- Referral ----------
alter table users add column if not exists referral_code text;
alter table users add column if not exists referred_by bigint references users (id) on delete set null;
create unique index if not exists users_referral_code_key on users (referral_code);
create index if not exists users_referred_by_idx on users (referred_by);

-- Kode 7 karakter tanpa huruf/angka yang mirip (0/O, 1/I/L); hanya fungsi bawaan (tanpa ekstensi).
create or replace function gen_referral_code() returns text language plpgsql as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  code text;
begin
  loop
    code := '';
    for i in 1..7 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from users where referral_code = code);
  end loop;
  return code;
end $$;

create or replace function users_set_referral_code() returns trigger language plpgsql as $$
begin
  if new.referral_code is null then new.referral_code := gen_referral_code(); end if;
  return new;
end $$;
drop trigger if exists users_referral_code on users;
create trigger users_referral_code before insert on users for each row execute function users_set_referral_code();
update users set referral_code = gen_referral_code() where referral_code is null;

-- Ledger reward: satu baris per (target, jenis, penerima). Komisi referral memakai target pesan yang sama.
alter table reward_ledger add column if not exists kind text not null default 'message';
alter table reward_ledger add column if not exists source_user_id bigint references users (id) on delete set null;
alter table reward_ledger add column if not exists level integer;
alter table reward_ledger drop constraint if exists reward_ledger_target_id_key;
create unique index if not exists reward_ledger_target_kind_user_key on reward_ledger (target_id, kind, user_id);
create index if not exists reward_ledger_kind_idx on reward_ledger (user_id, kind);

-- ---------- USDT / Binance Pay ----------
alter table payout_providers drop constraint if exists payout_providers_kind_check;
alter table payout_providers add constraint payout_providers_kind_check check (kind in ('bank', 'ewallet', 'usdt'));
alter table payout_providers add column if not exists network text;
-- Alamat USDT tidak memakai aturan digit: batas digit dilonggarkan untuk jenis usdt.
alter table payout_providers drop constraint if exists payout_providers_digits_min_check;
alter table payout_providers drop constraint if exists payout_providers_digits_max_check;
alter table payout_accounts alter column account_number type text;

insert into payout_providers (kind, name, digits_min, digits_max, sort, network)
select v.kind, v.name, v.dmin, v.dmax, v.sort, v.network
from (values
  ('usdt', 'USDT TRC20', 34, 34, 101, 'trc20'),
  ('usdt', 'USDT BEP20', 42, 42, 102, 'bep20'),
  ('usdt', 'USDT ERC20', 42, 42, 103, 'erc20'),
  ('usdt', 'Binance Pay (Binance ID)', 6, 12, 104, 'binance')
) as v(kind, name, dmin, dmax, sort, network)
where not exists (select 1 from payout_providers p where p.network = v.network);

alter table withdrawals add column if not exists fee numeric(12, 2) not null default 0;
alter table withdrawals add column if not exists usdt_network text;
alter table withdrawals add column if not exists usdt_rate numeric(14, 2);
alter table withdrawals add column if not exists usdt_network_fee numeric(10, 2);
alter table withdrawals add column if not exists usdt_amount numeric(14, 2);
alter table withdrawals add column if not exists txid text;
create unique index if not exists withdrawals_txid_key on withdrawals (lower(txid)) where txid is not null;
