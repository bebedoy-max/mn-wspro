-- Link opsional pada push notifikasi: saat notif diketuk, HP membuka browser ke link ini (promosi produk lain).
alter table push_notifications add column if not exists link text;
