-- Landing page terpilih: variasi 4 (Phone Mockup). Tetap bisa diganti di Pengaturan > Akun & pendaftaran.
insert into settings (key, value) values ('landing_variant', '4'::jsonb)
on conflict (key) do update set value = '4'::jsonb;
