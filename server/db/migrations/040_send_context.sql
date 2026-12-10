-- Sidik pengiriman per pesan (untuk analisa rate centang 2): perangkat, versi WhatsApp, versi APK, mode & kecepatan
-- kirim saat tugas diambil. Disalin ke target_rounds saat ronde / pembatalan. Aditif dan aman dijalankan ulang.
alter table targets add column if not exists ctx jsonb;
alter table target_rounds add column if not exists ctx jsonb;
create index if not exists targets_sent_at_idx on targets (coalesce(sent_at, claimed_at));

-- Data 14 hari terakhir diisi perkiraan dari perangkat & pengaturan blaster saat ini (ditandai "bf": true).
update targets t set ctx = jsonb_strip_nulls(jsonb_build_object(
    'wa_pkg', u.device->>'wa_pkg', 'wa_ver', u.device->>'wa_ver', 'model', u.device->>'model', 'sdk', u.device->'sdk',
    'build', u.device->'app_build', 'mode', u.send_mode, 'batch', u.batch_size, 'speed', u.send_speed,
    'typing', u.typing_effect, 'bf', true))
  from users u
  where u.id = t.claimed_by and t.ctx is null and t.seed_id is null and u.device is not null
    and coalesce(t.sent_at, t.claimed_at) > now() - interval '14 days';
