-- Tombol "Salah deteksi" memulihkan akun seperti semula: reward yang ditarik saat tertangkap disimpan per penerima.
alter table reward_ledger alter column target_id drop not null;
alter table fraud_events add column if not exists reverted jsonb not null default '[]';

-- Catatan lama yang belum ditindak: reward milik akun itu sendiri dibaca dari teks catatan
-- (catatan akun kedua dengan nomor WA sama memuat juga catatan akun pertama).
update fraud_events f set reverted = jsonb_build_array(jsonb_build_object('user_id', f.user_id, 'amount', x.amount))
from (
  select r.id,
    case when r.amts is null then 0
      when r.detail like 'Nomor WA +%' and cardinality(r.amts) = 1 and exists (
        select 1 from fraud_events o where o.created_at = r.created_at and o.target_id is not null and o.detail ~ 'reward Rp[0-9.]+ ditarik')
        then 0
      else replace(r.amts[cardinality(r.amts)], '.', '')::numeric end as amount
  from (select f2.id, f2.detail, f2.created_at,
          (select array_agg(m[1]) from regexp_matches(f2.detail, 'reward Rp([0-9.]+) ditarik', 'g') m) as amts
        from fraud_events f2 where f2.resolved_at is null) r
) x
where f.id = x.id and x.amount > 0;
