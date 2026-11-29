-- Mode kirim Batch: N nomor dibuat draft dulu lalu dikirim beruntun (jeda 2-3 dtk). Aditif & aman diulang.
alter table users add column if not exists send_mode text not null default 'normal';
alter table users add column if not exists batch_size int not null default 10;
