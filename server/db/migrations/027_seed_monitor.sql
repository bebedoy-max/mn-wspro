-- Nomor pantau (pancingan) anti kecurangan + penahanan saldo.
-- Admin menautkan beberapa nomor WhatsApp langsung dari panel admin (scan QR / kode pairing). Server
-- tersambung ke WhatsApp sebagai perangkat tertaut dan mencatat setiap pesan yang masuk ke nomor itu,
-- TANPA pernah menandai dibaca. Sesekali blaster mendapat tugas ke salah satu nomor pantau (tampil sama
-- persis dengan tugas kampanye). Laporan blaster dicocokkan otomatis dengan pesan yang benar-benar masuk.
create table if not exists seed_numbers (
  id            bigserial primary key,
  phone         text unique,                     -- digit saja; terisi setelah tertaut
  label         text,
  active        boolean not null default true,   -- ikut dipakai untuk pemeriksaan
  status        text not null default 'pairing', -- pairing | connected | disconnected | logged_out | banned
  status_detail text,
  connected_at  timestamptz,
  offline_since timestamptz,                     -- terakhir putus (null = tersambung)
  last_seen_at  timestamptz,                     -- detak tiap menit selama tersambung
  created_at    timestamptz not null default now()
);

-- Kunci sesi WhatsApp per nomor (creds + kunci Signal), agar tetap tertaut setelah server restart / redeploy.
create table if not exists seed_auth (
  seed_id bigint not null references seed_numbers (id) on delete cascade,
  key     text not null,
  value   jsonb not null,
  primary key (seed_id, key)
);

create table if not exists seed_receipts (
  id           bigserial primary key,
  seed_id      bigint not null references seed_numbers (id) on delete cascade,
  sender_phone text,                              -- digit saja; bisa kosong bila WhatsApp menyembunyikan nomor (LID)
  sender_lid   text,
  body         text,
  msg_id       text,
  received_at  timestamptz not null default now(),
  target_id    bigint                             -- tugas pancingan yang dipenuhi pesan ini (satu pesan = satu tugas)
);
create index if not exists seed_receipts_lookup on seed_receipts (seed_id, received_at);
create unique index if not exists seed_receipts_msg on seed_receipts (seed_id, msg_id) where msg_id is not null;

-- Kampanye sistem tersembunyi penampung tugas pancingan (tidak tampil di daftar kampanye).
alter table campaigns drop constraint if exists campaigns_status_check;
alter table campaigns add constraint campaigns_status_check
  check (status in ('draft', 'running', 'paused', 'completed', 'system'));
insert into campaigns (name, message, status)
  select 'Pancingan (sistem)', '-', 'system'
  where not exists (select 1 from campaigns where status = 'system');

alter table targets add column if not exists seed_id bigint references seed_numbers (id) on delete set null;
-- Kampanye yang ditampilkan ke blaster untuk tugas pancingan (agar tidak bisa dibedakan).
alter table targets add column if not exists decoy_campaign_id bigint references campaigns (id) on delete set null;
alter table targets add column if not exists seed_verdict text;   -- ok | missing | fake_read | fake_invalid | skipped
alter table targets add column if not exists seed_checked_at timestamptz;
create index if not exists targets_seed_open_idx on targets (claimed_at) where seed_id is not null and seed_verdict is null;

-- Nomor pantau yang sama boleh dikirimi berkali-kali (oleh blaster berbeda / di waktu berbeda).
alter table targets drop constraint if exists targets_campaign_id_phone_key;
create unique index if not exists targets_campaign_phone_key on targets (campaign_id, phone) where seed_id is null;

-- Catatan kecurangan + penahanan penarikan per akun.
create table if not exists fraud_events (
  id          bigserial primary key,
  user_id     bigint not null references users (id) on delete cascade,
  target_id   bigint references targets (id) on delete set null,
  kind        text not null,                    -- missing | fake_read | fake_invalid | pattern_read
  detail      text,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by bigint references users (id) on delete set null
);
create index if not exists fraud_events_user_idx on fraud_events (user_id, created_at desc);
alter table users add column if not exists wd_hold boolean not null default false;
alter table users add column if not exists wd_hold_reason text;
