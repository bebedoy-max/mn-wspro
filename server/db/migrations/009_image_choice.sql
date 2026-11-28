-- Pilihan worker: kirim dengan gambar atau tanpa gambar (tarif reward berbeda). Aditif & aman diulang.
alter table users add column if not exists send_image boolean not null default true;
alter table targets add column if not exists with_image boolean;
