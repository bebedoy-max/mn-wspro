-- Nomor WhatsApp worker luar negeri yang diawali 8 (mis. Laos 856...) sempat diberi awalan 62.
-- Nomor Indonesia paling panjang 14 digit (62 + 12), jadi 628... dengan 15 digit pasti rusak: buang 62.
update users set wa_phone = substring(wa_phone from 3), wa_phone_verified_at = null
where wa_phone like '628%' and length(wa_phone) >= 15;
update users set wa_business_phone = substring(wa_business_phone from 3), wa_business_phone_verified_at = null
where wa_business_phone like '628%' and length(wa_business_phone) >= 15;
