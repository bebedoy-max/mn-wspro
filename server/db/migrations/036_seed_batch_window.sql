-- Perbaikan mode Batch:
-- 1) Tugas batch diberi claimed_at di masa depan (sewa batch), sehingga pesan ke nomor pantau yang terkirim di awal
--    batch jatuh SEBELUM jendela pencocokan dan dianggap "tidak masuk" -> blaster jujur tertangkap.
-- 2) STOP di mode Batch melepas semua nomor yang belum dikirim, termasuk nomor pantau -> dianggap menghindar.
-- Catatan curang terbuka karena dua hal ini dibatalkan dan akun dipulihkan seperti semula.
alter table targets add column if not exists in_batch boolean not null default false;

-- Tugas pantau batch lama: claimed_at = waktu dibuat + sewa batch (minimal 120 dtk).
update targets set in_batch = true
  where seed_id is not null and not in_batch and claimed_at > created_at + interval '60 seconds';

create temporary table _bw as
  select f.id, f.user_id, f.target_id, f.created_at, t.status,
    (select r.id from seed_receipts r
       left join users u on u.id = t.claimed_by
     where r.seed_id = t.seed_id and r.target_id is null
       and r.received_at between least(t.claimed_at, t.created_at) - interval '2 minutes'
         and t.claimed_at + make_interval(mins => greatest(30, coalesce((select (value #>> '{}')::int from settings where key = 'seed_window_minutes'), 30)))
       and (r.sender_phone in (t.sender_phone, u.wa_phone, u.wa_business_phone)
         or (length(left(regexp_replace(lower(coalesce(t.message, '')), '[^a-z0-9]', '', 'g'), 500)) >= 8
           and left(regexp_replace(lower(coalesce(r.body, '')), '[^a-z0-9]', '', 'g'), 500)
             = left(regexp_replace(lower(coalesce(t.message, '')), '[^a-z0-9]', '', 'g'), 500)
           and (r.sender_phone is null or not exists (select 1 from users o where o.id <> t.claimed_by
                  and r.sender_phone in (o.wa_phone, o.wa_business_phone)))))
     order by r.received_at limit 1) as receipt_id
  from fraud_events f join targets t on t.id = f.target_id
  where f.resolved_at is null and f.kind in ('missing', 'fake_read', 'fake_invalid') and t.seed_id is not null and t.in_batch;
delete from _bw where receipt_id is null;
delete from _bw a using _bw b where a.receipt_id = b.receipt_id and a.id > b.id;

update seed_receipts r set target_id = m.target_id from _bw m where r.id = m.receipt_id;
update targets t set seed_verdict = case when m.status = 'read' then 'read_mismatch' else 'ok' end from _bw m where t.id = m.target_id;

-- Catatan yang dibatalkan: catatan aslinya + catatan ikutan akun lain dengan nomor WA sama (dibuat pada saat yang sama),
-- + catatan "menghindar" yang hanya berisi tugas pantau batch.
create temporary table _undo as
  select f.id, f.user_id, f.reverted from fraud_events f
  where f.resolved_at is null and (
    f.id in (select id from _bw)
    or (f.target_id is null and f.detail like 'Nomor WA +%' and exists (
          select 1 from _bw b where b.created_at = f.created_at and b.user_id <> f.user_id))
    or (f.kind = 'seed_skip' and exists (
          select 1 from targets t where t.claimed_by = f.user_id and t.seed_id is not null and t.in_batch
            and t.seed_verdict = 'skipped' and t.seed_checked_at <= f.created_at
            and t.claimed_at > f.created_at - interval '7 days'))
  );

insert into reward_ledger (user_id, target_id, amount, kind)
  select (r->>'user_id')::bigint, null, sum((r->>'amount')::numeric), 'adjust'
  from _undo u cross join lateral jsonb_array_elements(coalesce(u.reverted, '[]'::jsonb)) r
  group by 1 having sum((r->>'amount')::numeric) > 0;

update fraud_events set resolved_at = now(),
  detail = coalesce(detail, '') || ' [dibatalkan otomatis: salah deteksi mode Batch; akun & reward dipulihkan]'
  where id in (select id from _undo);

update users u set wd_hold = false, wd_hold_reason = null,
  active = case when u.blacklisted_by is null and u.blacklisted_at is null then true else u.active end
  where u.id in (select user_id from _undo)
    and not exists (select 1 from fraud_events f where f.user_id = u.id and f.resolved_at is null)
    and u.wd_hold_reason like 'Terdeteksi %';

drop table _undo;
drop table _bw;
