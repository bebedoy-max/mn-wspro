-- Waktu nomor WhatsApp pengirim terakhir diverifikasi oleh aplikasi (chat "(Anda)"). Aditif & aman diulang.
alter table users add column if not exists wa_phone_verified_at timestamptz;
alter table users add column if not exists wa_business_phone_verified_at timestamptz;
