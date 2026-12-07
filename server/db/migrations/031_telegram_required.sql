-- Akun baru wajib menautkan Telegram sebelum bisa bekerja / menarik saldo; satu akun Telegram hanya untuk satu akun APRO BC.
alter table users add column if not exists tg_required boolean not null default false;
alter table telegram_links add column if not exists link_error text;
create index if not exists telegram_links_chat_idx on telegram_links (chat_id) where chat_id is not null;
