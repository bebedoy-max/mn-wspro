-- Maks pesan per sesi START (mode Normal); 0 = tanpa batas. Aditif & aman diulang.
alter table users add column if not exists max_messages int not null default 0;
