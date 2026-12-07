-- Perbaikan: lapor centang 1 yang tidak masuk ke nomor pantau bukan bukti curang (nomor baru / dibatasi WhatsApp
-- memang tertahan di centang 1). Catatan lama dibatalkan; akun yang hanya terkena catatan itu dipulihkan.
create temporary table _seed_fix as
  select distinct f.user_id from fraud_events f join targets t on t.id = f.target_id
  where f.kind = 'missing' and t.status = 'sent' and f.resolved_at is null;
update targets set seed_verdict = 'unverified' where seed_verdict = 'missing' and status = 'sent';
update fraud_events f set resolved_at = now(), detail = coalesce(detail, '') || ' [dibatalkan otomatis: centang 1 bukan bukti curang]'
  from targets t where t.id = f.target_id and f.kind = 'missing' and t.status = 'sent' and f.resolved_at is null;
update users u set wd_hold = false, wd_hold_reason = null,
  active = case when u.blacklisted_by is null and u.blacklisted_at is null then true else u.active end
  where u.id in (select user_id from _seed_fix)
    and not exists (select 1 from fraud_events f where f.user_id = u.id and f.resolved_at is null)
    and u.wd_hold_reason like 'Terdeteksi %';
drop table _seed_fix;
