-- Peran Super Admin (maks 2) di atas Admin. Aditif dan aman dijalankan ulang.

alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check check (role in ('superadmin', 'admin', 'blaster'));

-- Maksimal 2 super admin, ditegakkan di database (kunci advisory mencegah balapan dua permintaan).
create or replace function users_superadmin_limit() returns trigger
language plpgsql as $$
begin
  if new.role = 'superadmin' and (tg_op = 'INSERT' or old.role is distinct from 'superadmin') then
    perform pg_advisory_xact_lock(hashtext('users_superadmin_limit'));
    if (select count(*) from users where role = 'superadmin' and id <> new.id) >= 2 then
      raise exception 'Super admin maksimal 2 akun' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists users_superadmin_limit on users;
create trigger users_superadmin_limit
  before insert or update of role on users
  for each row execute function users_superadmin_limit();

-- Admin pertama (yang dibuat saat pemasangan) menjadi super admin, hanya bila belum ada super admin.
update users set role = 'superadmin'
where id = (select id from users where role = 'admin' order by id limit 1)
  and not exists (select 1 from users where role = 'superadmin');

-- Blacklist akun (oleh super admin): akun nonaktif + alasan.
alter table users add column if not exists blacklist_reason text;
alter table users add column if not exists blacklisted_at timestamptz;
alter table users add column if not exists blacklisted_by bigint references users (id) on delete set null;
