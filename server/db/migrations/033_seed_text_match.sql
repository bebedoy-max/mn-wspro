-- Perbaikan: pesan pancingan yang masuk dari nomor lain (blaster ganti akun WA di HP-nya) dulu dianggap "tidak masuk"
-- karena hanya dicocokkan lewat nomor pengirim. Kini juga lewat isi pesan. Catatan curang terbuka yang ternyata
-- pesannya masuk (teks sama, belum dipakai tugas lain) dibatalkan; reward yang ditarik dikembalikan; akun dipulihkan.
create temporary table _tm as
  select f.id, f.user_id, f.target_id, f.created_at, f.detail, t.status,
    (select r.id from seed_receipts r
     where r.seed_id = t.seed_id and r.target_id is null
       and r.received_at between t.claimed_at - interval '2 minutes'
         and t.claimed_at + make_interval(mins => greatest(30, coalesce((select (value #>> '{}')::int from settings where key = 'seed_window_minutes'), 30)))
       and length(left(regexp_replace(lower(coalesce(t.message, '')), '[^a-z0-9]', '', 'g'), 40)) >= 8
       and left(regexp_replace(lower(coalesce(r.body, '')), '[^a-z0-9]', '', 'g'), 40)
         = left(regexp_replace(lower(coalesce(t.message, '')), '[^a-z0-9]', '', 'g'), 40)
     order by r.received_at limit 1) as receipt_id,
    (select array_agg(m[1]) from regexp_matches(f.detail, 'reward Rp([0-9.]+) ditarik', 'g') m) as amts
  from fraud_events f join targets t on t.id = f.target_id
  where f.resolved_at is null and f.kind in ('missing', 'fake_read', 'fake_invalid') and t.seed_id is not null;
delete from _tm where receipt_id is null;
-- Satu pesan hanya untuk satu tugas.
delete from _tm a using _tm b where a.receipt_id = b.receipt_id and a.id > b.id;

update seed_receipts r set target_id = m.target_id from _tm m where r.id = m.receipt_id;
update targets t set seed_verdict = case when m.status = 'read' then 'read_mismatch' else 'ok' end from _tm m where t.id = m.target_id;
insert into reward_ledger (user_id, target_id, amount, kind)
  select user_id, target_id, replace(amts[cardinality(amts)], '.', '')::numeric, 'adjust' from _tm where amts is not null
  on conflict do nothing;
update fraud_events set resolved_at = now(),
  detail = coalesce(detail, '') || ' [dibatalkan otomatis: pesan ternyata masuk ke nomor pantau (dari nomor lain), bukan curang; reward dikembalikan]'
  where id in (select id from _tm);
update users u set wd_hold = false, wd_hold_reason = null,
  active = case when u.blacklisted_by is null and u.blacklisted_at is null then true else u.active end
  where u.id in (select user_id from _tm)
    and not exists (select 1 from fraud_events f where f.user_id = u.id and f.resolved_at is null)
    and u.wd_hold_reason like 'Terdeteksi %';
drop table _tm;
