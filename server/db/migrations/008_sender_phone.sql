-- Nomor WhatsApp blaster yang dipakai untuk blast, dicatat per pesan. Aditif & aman diulang.
alter table users add column if not exists wa_phone text;
alter table users add column if not exists wa_business_phone text;
alter table users add column if not exists wa_active text not null default 'normal';
alter table targets add column if not exists sender_phone text;
