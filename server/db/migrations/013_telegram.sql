-- Akun Telegram worker (dihubungkan lewat bot /start <kode>) untuk syarat join channel pembayaran.
create table if not exists telegram_links (
  user_id         bigint primary key references users(id) on delete cascade,
  chat_id         bigint,
  username        text,
  first_name      text,
  link_code       text unique,
  code_expires_at timestamptz,
  connected_at    timestamptz
);
