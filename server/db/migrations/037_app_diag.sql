-- Catatan diagnosa dari APK: isi layar WhatsApp saat tombol Kirim tidak ditemukan / verifikasi gagal / dll.
create table if not exists app_diag (
  id bigserial primary key,
  user_id bigint not null references users(id) on delete cascade,
  target_id bigint,
  kind text not null,
  detail text not null,
  app_version text,
  created_at timestamptz not null default now()
);
create index if not exists app_diag_user_idx on app_diag (user_id, created_at desc);
