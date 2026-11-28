-- Rilis APK yang diunggah super admin (disimpan di database agar aman saat redeploy).
-- Yang dipakai selalu baris terbaru. Aditif dan aman dijalankan ulang.
create table if not exists app_releases (
  id           bigserial primary key,
  version_code integer not null,
  version_name text not null,
  package_name text not null,
  size         integer not null,
  sha256       text not null,
  notes        text,
  force_update boolean not null default false,
  data         bytea not null,
  uploaded_by  bigint references users (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists app_releases_latest_idx on app_releases (id desc);
