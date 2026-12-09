-- Server gabungan APRO BC (HP) + APRO BC PC: rilis installer Windows disimpan terpisah dari APK, dan setiap
-- pesan dicatat dikirim dari HP atau PC (untuk laporan admin). Aditif dan aman dijalankan ulang.
create table if not exists pc_releases (
  id           bigserial primary key,
  version_code integer not null,
  version_name text not null,
  size         integer not null,
  sha256       text not null,
  sha512       text not null,
  file_name    text not null,
  notes        text,
  force_update boolean not null default false,
  data         bytea not null,
  uploaded_by  bigint references users (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists pc_releases_latest_idx on pc_releases (id desc);
alter table targets add column if not exists platform text;
alter table target_rounds add column if not exists platform text;
alter table users add column if not exists pc_seen_at timestamptz;
alter table users add column if not exists hp_seen_at timestamptz;
