-- Masalah WhatsApp di HP worker (mis. "Nomor telepon Anda tidak terdaftar di WhatsApp Messenger"):
-- klaim ditahan sementara agar aplikasi lama ikut berhenti. Aditif & aman diulang.
alter table users add column if not exists wa_issue text;
alter table users add column if not exists wa_issue_at timestamptz;

-- Nomor tujuan yang terlanjur dicatat "tidak terdaftar" padahal masalahnya di WhatsApp worker -> antre ulang.
update targets set status = 'pending', claimed_by = null, claimed_at = null, attempts = 0, fail_reason = null,
  sent_at = null, sender_phone = null, with_image = null
where status = 'invalid'
  and (fail_reason ilike '%nomor telepon anda%' or fail_reason ilike '%your phone number%'
       or fail_reason ilike '%aplikasi whatsapp business%' or fail_reason ilike '%with whatsapp business%');
