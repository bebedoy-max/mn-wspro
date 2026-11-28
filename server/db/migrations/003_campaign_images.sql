-- Gambar kampanye (opsional, satu per kampanye). Disimpan di database agar aman saat redeploy
-- (container tidak perlu volume). Aditif dan aman dijalankan ulang.
create table if not exists campaign_images (
  campaign_id bigint primary key references campaigns (id) on delete cascade,
  mime        text not null check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  data        bytea not null,
  size        integer not null,
  sha256      text not null,
  created_at  timestamptz not null default now()
);
create index if not exists campaign_images_sha_idx on campaign_images (sha256);
