-- Aturan lama "pola centang biru" (>= 90% dibaca) diganti aturan 100% dibaca dari N pesan terakhir.
-- Catatan terbuka dari aturan lama (sering salah tangkap blaster jujur) ditutup; tahanan penarikan dilepas
-- bila tidak ada catatan curang lain yang masih terbuka.
create temporary table _pr as
  select id, user_id from fraud_events where kind = 'pattern_read' and resolved_at is null;
update fraud_events set resolved_at = now(),
  detail = coalesce(detail, '') || ' [ditutup otomatis: aturan diganti "100% dibaca dari pesan terakhir"]'
  where id in (select id from _pr);
update users u set wd_hold = false, wd_hold_reason = null
  where u.id in (select user_id from _pr)
    and not exists (select 1 from fraud_events f where f.user_id = u.id and f.resolved_at is null)
    and u.wd_hold_reason like 'Terdeteksi %';
drop table _pr;
