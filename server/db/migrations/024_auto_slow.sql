-- Penyesuaian otomatis untuk blaster NEKAD/Barbar yang pesannya hanya centang 1:
-- level 1 = kecepatan Aman Banget, level 2 = + istirahat acak. Direset tiap START / ganti kecepatan.
alter table users add column if not exists auto_level integer not null default 0;
alter table users add column if not exists auto_level_at timestamptz;
