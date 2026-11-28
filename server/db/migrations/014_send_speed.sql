-- Kecepatan kirim dipilih blaster: barbar (15-30 dtk), aman (30-40), aman_banget (40-60). Aditif & aman diulang.
alter table users add column if not exists send_speed text not null default 'aman';
