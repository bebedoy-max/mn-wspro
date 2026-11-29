-- Efek mengetik: pesan diketik huruf demi huruf (hanya Aman Banget + Tanpa gambar). Aditif & aman diulang.
alter table users add column if not exists typing_effect boolean not null default false;
