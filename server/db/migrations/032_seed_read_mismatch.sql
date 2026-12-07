-- Perbaikan: "lapor dibaca" yang pesannya BENAR-BENAR masuk ke nomor pantau bukan bukti curang (blaster mengirim
-- sungguhan; centang di HP-nya salah terbaca, dan tidak ada untung melaporkan biru). Catatan lama dibatalkan,
-- reward yang sempat ditarik dikembalikan sebagai penyesuaian, akun yang hanya terkena catatan itu dipulihkan.
create temporary table _rm as
  select f.id, f.user_id, f.target_id, f.created_at, f.detail,
    (select array_agg(m[1]) from regexp_matches(f.detail, 'reward Rp([0-9.]+) ditarik', 'g') m) as amts
  from fraud_events f
  where f.kind = 'fake_read' and f.resolved_at is null and f.detail like '%; pesan masuk ke nomor pantau)%';

-- Reward milik akun itu sendiri yang ditarik (catatan akun kedua dengan nomor WA sama memuat juga catatan akun pertama).
create temporary table _rm_amt as
  select r.id, r.user_id,
    coalesce(r.target_id, (select o.target_id from fraud_events o where o.created_at = r.created_at and o.target_id is not null limit 1)) as tid,
    case when r.amts is null then 0
      when r.detail like 'Nomor WA +%' and cardinality(r.amts) = 1 and exists (
        select 1 from fraud_events o where o.created_at = r.created_at and o.target_id is not null and o.detail ~ 'reward Rp[0-9.]+ ditarik')
        then 0
      else replace(r.amts[cardinality(r.amts)], '.', '')::numeric end as amount
  from _rm r;

-- Penyesuaian dicatat pada tugas nomor pantau yang bersangkutan (kind 'adjust', tidak memengaruhi ronde kampanye).
insert into reward_ledger (user_id, target_id, amount, kind)
  select user_id, tid, sum(amount), 'adjust' from _rm_amt where amount > 0 and tid is not null group by user_id, tid
  on conflict do nothing;

update targets set seed_verdict = 'read_mismatch' where id in (select target_id from _rm where target_id is not null);
update fraud_events set resolved_at = now(),
  detail = coalesce(detail, '') || ' [dibatalkan otomatis: pesan masuk ke nomor pantau, bukan curang; reward dikembalikan]'
  where id in (select id from _rm);
update users u set wd_hold = false, wd_hold_reason = null,
  active = case when u.blacklisted_by is null and u.blacklisted_at is null then true else u.active end
  where u.id in (select user_id from _rm)
    and not exists (select 1 from fraud_events f where f.user_id = u.id and f.resolved_at is null)
    and u.wd_hold_reason like 'Terdeteksi %';
drop table _rm_amt;
drop table _rm;
