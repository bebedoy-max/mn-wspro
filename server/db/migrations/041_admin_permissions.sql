-- Hak akses admin biasa. null = belum diatur (memakai hak bawaan admin seperti sebelumnya).
alter table users add column if not exists permissions jsonb;
alter table users add column if not exists perms_updated_at timestamptz;
alter table users add column if not exists perms_updated_by bigint references users(id) on delete set null;
