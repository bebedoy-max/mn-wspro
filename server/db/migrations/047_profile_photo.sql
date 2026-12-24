-- Foto profil WhatsApp yang dipasang aplikasi blaster sebelum blast (diatur admin).
create table if not exists app_media (
  sha256 text primary key,
  mime text not null,
  data bytea not null,
  size integer not null,
  created_at timestamptz not null default now()
);
