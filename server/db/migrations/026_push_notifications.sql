-- Notifikasi bersuara ke aplikasi blaster: manual (sekarang / terjadwal) dan otomatis
-- (kampanye baru, data baru, jadwal harian). Penarikan diproses tetap dihitung per blaster.
create table if not exists push_notifications (
  id           bigserial primary key,
  title        text,            -- null = teks bawaan sesuai bahasa aplikasi
  body         text,
  user_id      bigint references users (id) on delete cascade, -- null = semua blaster
  send_at      timestamptz not null default now(),
  source       text not null default 'manual', -- manual | campaign | data | schedule
  schedule_key text,
  created_by   bigint references users (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists push_notifications_send_idx on push_notifications (send_at);
create unique index if not exists push_notifications_schedule_key on push_notifications (schedule_key) where schedule_key is not null;
