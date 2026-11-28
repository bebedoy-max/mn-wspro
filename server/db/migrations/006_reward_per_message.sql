-- Harga per pesan menjadi pengaturan global (Pengaturan > Reward & Penarikan), bukan per kampanye.
-- Nilai awal: reward tertinggi kampanye berjalan/dijeda saat ini (0 bila belum ada). Aman dijalankan ulang.
insert into settings (key, value)
select 'reward_per_message', to_jsonb(coalesce(
  (select max(reward) from campaigns where status in ('running', 'paused')),
  (select max(reward) from campaigns), 0)::int)
on conflict (key) do nothing;
