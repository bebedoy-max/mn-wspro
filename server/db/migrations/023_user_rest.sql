-- Istirahat acak bisa dimatikan blaster sendiri (bawaan nyala). Aditif dan aman dijalankan ulang.
alter table users add column if not exists rest_enabled boolean not null default true;
