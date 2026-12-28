// Uji alur lengkap terhadap database PostgreSQL sungguhan.
// Jalankan dengan TEST_DATABASE_URL=postgres://... (database kosong khusus tes; isinya dihapus).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const url = process.env.TEST_DATABASE_URL;
const skip = !url && 'TEST_DATABASE_URL belum diisi';

let base;
let server;
let pool;

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = url;
  process.env.JWT_SECRET = 'test-secret-1234567890';
  const db = await import('../src/db.js');
  pool = db.pool;
  await pool.query('drop schema public cascade; create schema public;');
  execFileSync('node', ['scripts/migrate.js'], { env: process.env, stdio: 'inherit' });
  execFileSync('node', ['scripts/create-admin.js', 'admin', 'admin123'], { env: process.env, stdio: 'inherit' });
  // Tes lain mendaftarkan akun tanpa Telegram; aturan wajib Telegram diuji tersendiri.
  await pool.query(`insert into settings (key, value) values ('require_telegram', 'false'::jsonb) on conflict (key) do update set value = excluded.value`);
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

// Syarat tangkap: 20 pesan terakhir blaster 100% dibaca. Pesan isian di kampanye draft (tidak ikut dikembalikan).
let fillSeq = 0;
async function bacaSemua(userId) {
  let camp = (await pool.query(`select id from campaigns where name = 'Isian baca'`)).rows[0];
  if (!camp) camp = (await pool.query(`insert into campaigns (name, message) values ('Isian baca', '-') returning id`)).rows[0];
  for (let i = 0; i < 20; i++) {
    fillSeq++;
    await pool.query(
      `insert into targets (campaign_id, phone, status, claimed_by, claimed_at, sent_at)
       values ($1, $2, 'read', $3, now() + interval '1 day', now() + interval '1 day')`,
      [camp.id, `62877${String(fillSeq).padStart(8, '0')}`, userId],
    );
  }
}

after(async () => {
  server?.close();
  await pool?.end();
});

test('alur admin -> blaster -> reward', { skip }, async () => {
  const admin = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  assert.ok(admin);

  // Harga per pesan global.
  await call('PUT', '/api/admin/settings', { reward_per_message: 100, reward_per_message_text: 100, max_rounds: 1 }, admin);
  const reg = await call('POST', '/api/auth/register', { username: 'budi', password: 'rahasia1' });
  assert.equal(reg.status, 201);
  const budi = reg.body.token;

  // Blaster tidak boleh masuk API admin.
  assert.equal((await call('GET', '/api/admin/summary', null, budi)).status, 403);

  // Belum ada kampanye berjalan.
  assert.deepEqual((await call('POST', '/api/tasks/claim', null, budi)).body, { none: true });

  const created = await call('POST', '/api/admin/campaigns', {
    name: 'Promo', message: '{Halo|Hai} {nama}', reward: 100,
    targets: '081111111111,Andi\n082222222222,Sari\n083333333333',
  }, admin);
  assert.equal(created.status, 201);
  assert.equal(created.body.imported.added, 3);
  const cid = created.body.campaign.id;

  // Nama kampanye unik.
  assert.equal((await call('POST', '/api/admin/campaigns', { name: 'promo', message: 'x' }, admin)).status, 409);

  // Draft belum dibagikan.
  assert.deepEqual((await call('POST', '/api/tasks/claim', null, budi)).body, { none: true });
  await call('POST', `/api/admin/campaigns/${cid}/status`, { status: 'running' }, admin);

  const c1 = (await call('POST', '/api/tasks/claim', null, budi)).body;
  assert.equal(c1.task.phone, '6281111111111');
  assert.match(c1.task.message, /^(Halo|Hai) Andi$/);

  // Klaim ulang sebelum lapor (aplikasi berhenti setelah Kirim) -> TIDAK dikirim ulang ke nomor yang sama:
  // nomor itu jadi "tanpa centang" (cek ulang centang menaikkannya nanti), bukan diberikan lagi.
  const again = (await call('POST', '/api/tasks/claim', null, budi)).body;
  assert.ok(!again.task || again.task.id !== c1.task.id, JSON.stringify(again));
  assert.equal((await pool.query('select status from targets where id = $1', [c1.task.id])).rows[0].status, 'unconfirmed');
  assert.equal(c1.task.attempts, 1);

  // Centang 1 (mis. dari cek ulang) -> reward (reward_on bawaan = sent), centang 2 tidak memberi reward ganda.
  const r1 = (await call('POST', `/api/tasks/${c1.task.id}/report`, { status: 'sent' }, budi)).body;
  assert.deepEqual(r1, { status: 'sent', rewarded: 100 });
  const r2 = (await call('POST', `/api/tasks/${c1.task.id}/report`, { status: 'delivered' }, budi)).body;
  assert.deepEqual(r2, { status: 'delivered', rewarded: 0 });
  // Status tidak turun.
  const r3 = (await call('POST', `/api/tasks/${c1.task.id}/report`, { status: 'sent' }, budi)).body;
  assert.equal(r3.status, 'delivered');

  // Jarak minimal sesuai kecepatan pilihan blaster ditegakkan server (bawaan Aman: 30 dtk).
  const w = (await call('POST', '/api/tasks/claim', null, budi)).body;
  assert.ok(w.wait > 15 && w.wait <= 30, JSON.stringify(w));
  assert.equal((await call('PUT', '/api/me/wa', { send_speed: 'kilat' }, budi)).status, 400);
  await call('PUT', '/api/me/wa', { send_speed: 'barbar' }, budi);
  const w2 = (await call('POST', '/api/tasks/claim', null, budi)).body;
  assert.ok(w2.wait > 0 && w2.wait <= 15, JSON.stringify(w2));
  const meB = (await call('GET', '/api/me', null, budi)).body;
  assert.deepEqual([meB.settings.delay_min, meB.settings.delay_max], [15, 30]);
  await call('PUT', '/api/me/wa', { send_speed: 'nekad' }, budi);
  const meN = (await call('GET', '/api/me', null, budi)).body;
  assert.deepEqual([meN.settings.delay_min, meN.settings.delay_max], [7, 15]);
  assert.equal(Object.keys(meN.settings.speeds)[0], 'nekad');
  await call('PUT', '/api/me/wa', { send_speed: 'aman_banget' }, budi);
  const meC = (await call('GET', '/api/me', null, budi)).body;
  assert.deepEqual([meC.settings.delay_min, meC.settings.delay_max], [40, 60]);

  // Blaster lain tidak bisa melapor tugas milik budi.
  const sari = (await call('POST', '/api/auth/register', { username: 'sari', password: 'rahasia1' })).body.token;
  assert.equal((await call('POST', `/api/tasks/${c1.task.id}/report`, { status: 'read' }, sari)).status, 404);

  // Sari ambil nomor kedua; laporkan tidak valid -> tanpa reward.
  const c2 = (await call('POST', '/api/tasks/claim', null, sari)).body;
  assert.equal(c2.task.phone, '6282222222222');
  assert.deepEqual((await call('POST', `/api/tasks/${c2.task.id}/report`, { status: 'invalid' }, sari)).body,
    { status: 'invalid', rewarded: 0 });

  // Mundurkan jam klaim agar tidak menunggu 15 dtk di tes.
  await pool.query(`update users set last_claim_at = now() - interval '1 minute'`);

  // Gagal -> kembali ke antrean sampai max_attempts (3).
  for (let i = 1; i <= 3; i++) {
    const c3 = (await call('POST', '/api/tasks/claim', null, sari)).body;
    assert.equal(c3.task.phone, '6283333333333');
    const rep = (await call('POST', `/api/tasks/${c3.task.id}/report`, { status: 'failed', reason: 'tes' }, sari)).body;
    assert.equal(rep.status, i < 3 ? 'pending' : 'failed');
    await pool.query(`update users set last_claim_at = now() - interval '1 minute'`);
  }

  // Semua nomor selesai -> kampanye otomatis completed.
  const list = (await call('GET', '/api/admin/campaigns', null, admin)).body.items;
  assert.equal(list[0].status, 'completed');
  assert.equal(list[0].sent, 1);
  assert.equal(list[0].invalid, 1);
  assert.equal(list[0].failed, 1);

  // Saldo & penarikan.
  const me = (await call('GET', '/api/me', null, budi)).body;
  assert.equal(me.balance, 100);
  assert.equal(me.settings.delay_min, 40); // kecepatan Aman Banget yang dipilih budi di atas
  assert.equal(me.payout_account, null);
  await call('PUT', '/api/admin/settings', { min_withdraw: 50, delay_min: 5 }, admin);
  const s = (await call('GET', '/api/admin/settings', null, admin)).body.settings;
  assert.equal(s.delay_min, 15); // tidak bisa di bawah 15

  // Wajib isi rekening dulu.
  const noAcc = await call('POST', '/api/withdrawals', { amount: 100 }, budi);
  assert.equal(noAcc.status, 400);
  assert.match(noAcc.body.error, /rekening/);
  const providers = (await call('GET', '/api/payout/providers', null, budi)).body.items;
  assert.equal(providers.length, 14);
  const dana = providers.find((p) => p.name === 'DANA');
  const bca = providers.find((p) => p.name === 'BCA');
  // Panjang digit dicek per bank/e-wallet.
  const bad = await call('PUT', '/api/payout/account', { provider_id: bca.id, account_number: '12345', account_name: 'Budi' }, budi);
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /BCA harus 10 digit/);
  const acc = await call('PUT', '/api/payout/account', { provider_id: dana.id, account_number: '0812-3456-7890', account_name: 'Budi Santoso' }, budi);
  assert.equal(acc.status, 200);
  assert.equal(acc.body.account.account_number, '081234567890');
  assert.equal((await call('GET', '/api/me', null, budi)).body.payout_account.provider, 'DANA');

  assert.equal((await call('POST', '/api/withdrawals', { amount: 40 }, budi)).status, 400); // < minimal 50
  const over = await call('POST', '/api/withdrawals', { amount: 150 }, budi); // > saldo 100
  assert.equal(over.status, 400);
  assert.match(over.body.error, /sesuai saldo/);
  const wd = await call('POST', '/api/withdrawals', { amount: 100 }, budi);
  assert.equal(wd.status, 201);
  assert.equal(wd.body.method, 'DANA');
  assert.equal(wd.body.account, '081234567890 a.n. Budi Santoso');
  // Rekening terkunci selama penarikan diproses (ubah/hapus), tambah rekening kedua boleh; maks 2.
  const accId = (await call('GET', '/api/me', null, budi)).body.payout_account.id;
  assert.equal((await call('PUT', '/api/payout/account', { id: accId, provider_id: bca.id, account_number: '1234567890', account_name: 'Budi' }, budi)).status, 409);
  assert.equal((await call('DELETE', `/api/payout/account/${accId}`, null, budi)).status, 409);
  const second = await call('PUT', '/api/payout/account', { provider_id: bca.id, account_number: '1234567890', account_name: 'Budi' }, budi);
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.equal((await call('PUT', '/api/payout/account', { provider_id: bca.id, account_number: '1234567891', account_name: 'Budi' }, budi)).status, 409);
  assert.equal((await call('GET', '/api/me', null, budi)).body.payout_accounts.length, 2);
  assert.equal((await call('GET', '/api/me', null, budi)).body.balance, 0);
  // Tanpa "Proses" dulu: ditolak.
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.body.id}`, { status: 'rejected' }, admin)).status, 409);
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.body.id}/claim`, null, admin)).status, 200);
  const rej = await call('POST', `/api/admin/withdrawals/${wd.body.id}`, { status: 'rejected' }, admin);
  assert.equal(rej.status, 200);
  assert.equal((await call('GET', '/api/me', null, budi)).body.balance, 100);

  // Admin nonaktifkan akun -> ditolak.
  const users = (await call('GET', '/api/admin/users', null, admin)).body.items;
  const budiRow = users.find((u) => u.username === 'budi');
  assert.equal(budiRow.balance, 100);
  // Blacklist oleh super admin: tugas yang sedang diklaim kembali ke antrean, login ditolak dengan alasan.
  await call('PATCH', `/api/admin/users/${budiRow.id}`, { blacklist: true, reason: 'spam' }, admin);
  const blocked = await call('GET', '/api/me', null, budi);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error, 'Akun diblacklist: spam');
  const relog = await call('POST', '/api/auth/login', { username: 'budi', password: 'rahasia1' });
  assert.equal(relog.body.error, 'Akun diblacklist: spam');
  // Buka blacklist + reset kata sandi.
  await call('PATCH', `/api/admin/users/${budiRow.id}`, { blacklist: false, password: 'sandiBaru1' }, admin);
  assert.equal((await call('POST', '/api/auth/login', { username: 'budi', password: 'sandiBaru1' })).status, 200);
});

test('peran super admin, admin, dan laporan', { skip }, async () => {
  const sa = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body;
  assert.equal(sa.user.role, 'superadmin');
  const T = sa.token;

  // Super admin membuat admin biasa; admin biasa login ke halaman admin.
  assert.equal((await call('POST', '/api/admin/users', { username: 'adm1', password: 'rahasia1', role: 'admin' }, T)).status, 201);
  const adm = (await call('POST', '/api/auth/login', { username: 'adm1', password: 'rahasia1' })).body.token;

  // Admin biasa: tidak bisa Pengaturan, tidak bisa membuat admin, tidak bisa mengubah peran.
  assert.equal((await call('GET', '/api/admin/settings', null, adm)).status, 403);
  assert.equal((await call('PUT', '/api/admin/settings', { delay_min: 20 }, adm)).status, 403);
  for (const [m, path] of [['GET', '/api/admin/payout-providers'], ['PUT', '/api/admin/payout-providers'], ['GET', '/api/admin/app-release'],
    ['PUT', '/api/admin/app-release'], ['POST', '/api/admin/telegram/test']]) {
    assert.equal((await call(m, path, m === 'GET' ? undefined : {}, adm)).status, 403, `${m} ${path}`);
  }
  assert.equal((await call('POST', '/api/admin/users', { username: 'adm2', password: 'rahasia1', role: 'admin' }, adm)).status, 403);
  const blaster = (await call('POST', '/api/admin/users', { username: 'blaster9', password: 'rahasia1' }, adm));
  assert.equal(blaster.status, 201);
  const bid = blaster.body.user.id;
  assert.equal((await call('POST', `/api/admin/users/${bid}/role`, { role: 'admin' }, adm)).status, 403);

  // Admin biasa tidak bisa mengubah akun super admin.
  const users = (await call('GET', '/api/admin/users', null, adm)).body.items;
  const saId = users.find((u) => u.username === 'admin').id;
  assert.equal((await call('PATCH', `/api/admin/users/${saId}`, { password: 'baru12345' }, adm)).status, 403);
  // Blacklist & reset kata sandi khusus super admin.
  assert.equal((await call('PATCH', `/api/admin/users/${bid}`, { password: 'baru12345' }, adm)).status, 403);
  assert.equal((await call('PATCH', `/api/admin/users/${bid}`, { blacklist: true }, adm)).status, 403);
  assert.equal((await call('PATCH', `/api/admin/users/${bid}`, { password: 'baru12345' }, T)).status, 200);
  assert.equal((await call('PATCH', `/api/admin/users/${saId}`, { blacklist: true }, T)).status, 400);

  // Super admin: angkat blaster -> admin -> super admin; maksimal 2 super admin.
  assert.equal((await call('POST', `/api/admin/users/${bid}/role`, { role: 'admin' }, T)).body.user.role, 'admin');
  assert.equal((await call('POST', `/api/admin/users/${bid}/role`, { role: 'superadmin' }, T)).body.user.role, 'superadmin');
  const admId = users.find((u) => u.username === 'adm1').id;
  const third = await call('POST', `/api/admin/users/${admId}/role`, { role: 'superadmin' }, T);
  assert.equal(third.status, 409);
  assert.match(third.body.error, /maksimal 2/);
  // Turunkan kembali ke blaster; tidak bisa mengubah peran sendiri.
  // Sesama super admin saling terlindungi: tidak bisa diturunkan, di-blacklist, atau direset sandinya.
  const demote = await call('POST', `/api/admin/users/${bid}/role`, { role: 'blaster' }, T);
  assert.equal(demote.status, 403);
  assert.match(demote.body.error, /super admin lain/);
  assert.equal((await call('PATCH', `/api/admin/users/${bid}`, { blacklist: true }, T)).status, 403);
  assert.equal((await call('PATCH', `/api/admin/users/${bid}`, { password: 'baru12345' }, T)).status, 403);
  // Reset sandi akun sendiri tetap boleh.
  assert.equal((await call('PATCH', `/api/admin/users/${saId}`, { password: 'admin123' }, T)).status, 200);
  assert.equal((await call('POST', `/api/admin/users/${saId}/role`, { role: 'admin' }, T)).status, 400);

  // Laporan: ringkasan + unduhan Excel.
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const sum = (await call('GET', `/api/admin/reports/summary?from=${today}&to=${today}`, null, adm)).body;
  assert.equal(sum.total.sent, 1);
  assert.equal(sum.total.reward, 100);
  assert.equal(sum.rows.find((r) => r.username === 'budi').sent, 1);
  for (const type of ['blaster', 'detail', 'withdrawals', 'users', 'campaign']) {
    const res = await fetch(`${base}/api/admin/reports/export?type=${type}&from=${today}&to=${today}&campaign_id=1`,
      { headers: { authorization: `Bearer ${adm}` } });
    assert.equal(res.status, 200, type);
    assert.match(res.headers.get('content-type'), /spreadsheetml/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 2).toString(), 'PK', type); // file xlsx = zip
  }
  assert.equal((await call('GET', '/api/admin/reports/export?type=x', null, adm)).status, 400);
  assert.equal((await call('GET', `/api/admin/reports/summary?from=${today}&to=2000-01-01`, null, adm)).status, 400);
});

test('kampanye bergambar', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  // PNG 1x1 piksel.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const c = (await call('POST', '/api/admin/campaigns', {
    name: 'Promo Gambar', message: 'Lihat gambar ini {nama}', reward: 50, targets: '085555555555,Rina',
  }, T)).body.campaign;

  // Bukan gambar ditolak; data URL PNG diterima.
  assert.equal((await call('PUT', `/api/admin/campaigns/${c.id}/image`, { data: Buffer.from('halo').toString('base64') }, T)).status, 400);
  const up = await call('PUT', `/api/admin/campaigns/${c.id}/image`, { data: `data:image/png;base64,${png}` }, T);
  assert.equal(up.status, 200);
  assert.match(up.body.image_sha, /^[0-9a-f]{64}$/);

  // Gambar tersaji publik berdasarkan hash.
  const media = await fetch(`${base}/api/media/${up.body.image_sha}`);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await media.arrayBuffer()).toString('base64'), png);
  assert.equal((await fetch(`${base}/api/media/${'0'.repeat(64)}`)).status, 404);

  // Daftar kampanye memuat hash gambar; tugas yang diklaim membawa image_sha + mime.
  const list = (await call('GET', '/api/admin/campaigns', null, T)).body.items;
  assert.equal(list.find((x) => x.id === c.id).image_sha, up.body.image_sha);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  await pool.query(`update users set last_claim_at = null`);
  const tok = (await call('POST', '/api/auth/register', { username: 'rina_b', password: 'rahasia1' })).body.token;
  const task = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.equal(task.image_sha, up.body.image_sha);
  assert.equal(task.image_mime, 'image/png');
  assert.equal(task.message, 'Lihat gambar ini Rina');

  // Hapus gambar -> tugas teks biasa.
  await call('DELETE', `/api/admin/campaigns/${c.id}/image`, null, T);
  await call('POST', `/api/tasks/${task.id}/report`, { status: 'failed', reason: 'Chat tidak terbuka' }, tok);
  await pool.query(`update users set last_claim_at = null`);
  const again = (await call('POST', '/api/tasks/claim', null, tok)).body.task; // dicoba ulang, kini tanpa gambar
  assert.equal(again.image_sha, null);
});

test('daftar bank / e-wallet diatur super admin', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const adm = (await call('POST', '/api/auth/login', { username: 'adm1', password: 'rahasia1' })).body.token;
  assert.equal((await call('GET', '/api/admin/payout-providers', null, adm)).status, 403);
  const items = (await call('GET', '/api/admin/payout-providers', null, T)).body.items;
  const dana = items.find((p) => p.name === 'DANA'); // dipakai rekening budi
  const ovo = items.find((p) => p.name === 'OVO');
  // Hapus DANA & OVO dari daftar, tambah "Jenius", tukar nama tidak bentrok.
  const next = items.filter((p) => p.id !== dana.id && p.id !== ovo.id).map((p) => ({ ...p }));
  next.push({ kind: 'bank', name: 'Jenius', digits_min: 10, digits_max: 12 });
  const saved = await call('PUT', '/api/admin/payout-providers', { items: next }, T);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const after = saved.body.items;
  assert.ok(after.find((p) => p.name === 'Jenius' && p.active));
  assert.equal(after.find((p) => p.id === dana.id)?.active, false); // masih dipakai -> nonaktif
  assert.equal(after.find((p) => p.id === dana.id)?.name, 'DANA');
  assert.equal(after.find((p) => p.id === ovo.id), undefined); // tidak dipakai -> dihapus
  // Blaster hanya melihat yang aktif.
  const blasterTok = (await call('POST', '/api/auth/login', { username: 'sari', password: 'rahasia1' })).body.token;
  const visible = (await call('GET', '/api/payout/providers', null, blasterTok)).body.items;
  assert.equal(visible.some((p) => p.name === 'DANA'), false);
  assert.equal((await call('PUT', '/api/admin/payout-providers', { items: [{ kind: 'bank', name: 'X', digits_min: 9, digits_max: 5 }] }, T)).status, 400);
});

test('unggah APK, info versi, dan unduhan /apk', { skip }, async () => {
  const { fakeApk } = await import('./fake-apk.js');
  const { readApkInfo } = await import('../src/apk.js');
  assert.deepEqual(readApkInfo(fakeApk()), { versionCode: 105, versionName: '1.3.0', packageName: 'com.mnwspro.manual' });

  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const adm = (await call('POST', '/api/auth/login', { username: 'adm1', password: 'rahasia1' })).body.token;
  const b64 = (buf) => buf.toString('base64');

  assert.equal((await fetch(`${base}/apk`)).status, 404); // belum ada APK
  assert.equal((await call('GET', '/api/app/version')).body.release, null);
  assert.equal((await call('PUT', '/api/admin/app-release', { data: b64(fakeApk()) }, adm)).status, 403); // khusus super admin
  assert.equal((await call('PUT', '/api/admin/app-release', { data: b64(Buffer.from('bukan apk')) }, T)).status, 400);
  const wrongPkg = await call('PUT', '/api/admin/app-release', { data: b64(fakeApk({ pkg: 'com.lain.app' })) }, T);
  assert.equal(wrongPkg.status, 400);
  assert.match(wrongPkg.body.error, /bukan APRO BC/);

  const up = await call('PUT', '/api/admin/app-release', { data: `data:application/vnd.android.package-archive;base64,${b64(fakeApk())}`, notes: 'Perbaikan' }, T);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.release.version_code, 105);

  // Versi sama / lebih lama ditolak.
  assert.equal((await call('PUT', '/api/admin/app-release', { data: b64(fakeApk({ versionCode: 105 })) }, T)).status, 409);

  // Info versi publik + di /me untuk aplikasi.
  const v = (await call('GET', '/api/app/version')).body.release;
  assert.deepEqual([v.version_code, v.version_name, v.notes, v.force_update, v.url], [105, '1.3.0', 'Perbaikan', false, '/apk']);
  const blasterTok = (await call('POST', '/api/auth/login', { username: 'sari', password: 'rahasia1' })).body.token;
  assert.equal((await call('GET', '/api/me', null, blasterTok)).body.app_release.version_code, 105);

  // Unduhan tetap.
  const dl = await fetch(`${base}/apk`);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.match(dl.headers.get('content-disposition'), /apro-bc-1\.3\.0\.apk/);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(fakeApk()));

  // Ubah catatan & update wajib; versi baru menggantikan.
  await call('PATCH', '/api/admin/app-release', { force_update: true, notes: 'Wajib' }, T);
  assert.equal((await call('GET', '/api/app/version')).body.release.force_update, true);
  await call('PUT', '/api/admin/app-release', { data: b64(fakeApk({ versionCode: 106, versionName: '1.3.1' })) }, T);
  const v2 = (await call('GET', '/api/app/version')).body.release;
  assert.deepEqual([v2.version_code, v2.force_update], [106, false]);
});

test('pratinjau pesan spintax', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const r = (await call('POST', '/api/admin/campaigns/preview', {
    message: '{Halo|Hai} {nama} dari {kota} {HaloIHai}', targets: 'nomor,nama,kota\n0811111111,Sari,Bandung',
  }, T)).body;
  assert.equal(r.samples.length, 3);
  for (const x of r.samples) assert.match(x, /^(Halo|Hai) Sari dari Bandung $/);
  assert.deepEqual(r.unknown, ['{HaloIHai}']);
  assert.deepEqual(r.variables, ['nama', 'kota']);
});

test('dasbor monitoring, daftar pengguna, dan penarikan admin', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const d = (await call('GET', '/api/admin/dashboard', null, T)).body;
  for (const k of ['queue', 'blasters', 'rate', 'series', 'issues30', 'campaigns', 'finance', 'settings', 'live_blasters', 'live_blasts']) {
    assert.ok(k in d, k);
  }
  assert.equal(typeof d.blasters.total, 'number');
  assert.ok(Array.isArray(d.live_blasts));

  const users = (await call('GET', '/api/admin/users?tab=all&page=1', null, T)).body;
  assert.ok(users.total >= 3);
  assert.ok('balance_total' in users.stats);
  const staff = (await call('GET', '/api/admin/users?tab=staff', null, T)).body.items;
  assert.ok(staff.every((u) => u.role !== 'blaster'));
  const found = (await call('GET', '/api/admin/users?q=bud', null, T)).body.items;
  assert.deepEqual(found.map((u) => u.username), ['budi']);
  // Urut klik judul kolom: 2 arah, angka & teks; kolom tak dikenal = urutan bawaan.
  for (const [sort, key, isNum] of [['username', 'username'], ['balance', 'balance', true], ['sent', 'sent', true]]) {
    for (const dir of ['asc', 'desc']) {
      const vals = (await call('GET', `/api/admin/users?sort=${sort}&dir=${dir}`, null, T)).body.items.map((u) => (isNum ? Number(u[key]) : u[key].toLowerCase()));
      const want = [...vals].sort((a, b) => (isNum ? a - b : a.localeCompare(b, 'en')));
      if (dir === 'desc') want.reverse();
      assert.deepEqual(vals, want, `${sort} ${dir}`);
    }
  }
  assert.equal((await call('GET', '/api/admin/users?sort=1;drop&dir=x', null, T)).status, 200);
  const detail = (await call('GET', `/api/admin/users/${found[0].id}`, null, T)).body;
  assert.equal(detail.user.username, 'budi');
  assert.equal(detail.payout_account.provider, 'DANA');
  assert.ok(detail.sends.length >= 1);

  const wd = (await call('GET', '/api/admin/withdrawals?status=all', null, T)).body;
  assert.ok(wd.items.length >= 1);
  assert.equal(wd.items[0].account_number, '081234567890');
  assert.equal(wd.items[0].account_name, 'Budi Santoso');
  assert.ok('pending_amount' in wd.summary);

  const paused = (await call('POST', '/api/admin/campaigns/pause-all', null, T)).body;
  assert.equal(typeof paused.paused, 'number');
});

test('referral: komisi per pesan downline sampai 2 level', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { referral_levels: 2, referral_rate_l1: 30, referral_rate_l2: 10, reward_per_message: 100, reward_per_message_text: 100 }, T);
  const up = (await call('POST', '/api/auth/register', { username: 'upline1', password: 'rahasia1' })).body.token;
  const code1 = (await call('GET', '/api/referral', null, up)).body.code;
  assert.match(code1, /^[A-Z2-9]{7}$/);
  assert.equal((await call('POST', '/api/auth/register', { username: 'xx_bad', password: 'rahasia1', referral_code: 'ZZZZZZZ' })).status, 400);
  const mid = (await call('POST', '/api/auth/register', { username: 'mid1', password: 'rahasia1', referral_code: code1.toLowerCase() })).body.token;
  const code2 = (await call('GET', '/api/referral', null, mid)).body.code;
  const leaf = (await call('POST', '/api/auth/register', { username: 'leaf1', password: 'rahasia1', referral_code: code2 })).body.token;

  // leaf mengirim 1 pesan -> leaf Rp100, mid (L1) Rp30, upline (L2) Rp10.
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Ref Test', message: 'Halo', targets: '087700000001' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  await pool.query('update users set last_claim_at = null');
  const task = (await call('POST', '/api/tasks/claim', null, leaf)).body.task;
  assert.equal(task.reward, 100);
  await call('POST', `/api/tasks/${task.id}/report`, { status: 'sent' }, leaf);
  await call('POST', `/api/tasks/${task.id}/report`, { status: 'delivered' }, leaf); // tidak dobel
  assert.equal((await call('GET', '/api/me', null, leaf)).body.balance, 100);
  assert.equal((await call('GET', '/api/me', null, mid)).body.balance, 30);
  assert.equal((await call('GET', '/api/me', null, up)).body.balance, 10);
  const r = (await call('GET', '/api/referral', null, up)).body;
  assert.equal(r.total_team, 2);
  assert.deepEqual(r.team.map((t) => [t.username, t.level]).sort(), [['leaf1', 2], ['mid1', 1]]);
  assert.equal(Number(r.total_bonus), 10);
  assert.deepEqual(r.rates, [30, 10]);
  // Peringkat harian.
  const rank = (await call('GET', '/api/rank', null, leaf)).body;
  assert.ok(rank.me && rank.me.msgs >= 1);
  // Detail live blast hanya menghitung reward pesan (bukan komisi).
  const d = (await call('GET', '/api/admin/dashboard', null, T)).body;
  const row = d.live_blasts.find((x) => x.phone === '6287700000001');
  assert.equal(row.reward, 100);
});

test('penarikan USDT / Binance Pay: kurs, biaya, minimal, TxID', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', {
    usdt_enabled: true, usdt_rate_mode: 'manual', usdt_rate_manual: 16000, usdt_fee_trc20: 1, usdt_min: 2, usdt_min_binance: 1,
    withdraw_fee: 2000, min_withdraw: 10000, max_withdrawals_per_day: 1, usdt_verify_required: true,
  }, T);
  const u = (await call('POST', '/api/auth/register', { username: 'usdtguy', password: 'rahasia1' })).body.token;
  const uid = (await call('GET', '/api/me', null, u)).body.user.id;
  await pool.query(`insert into reward_ledger (user_id, target_id, amount, kind)
    select $1, id, 50000, 'message' from targets where id = (select max(id) from targets)
    on conflict do nothing`, [uid]);
  const prov = (await call('GET', '/api/payout/providers', null, u)).body.items;
  const trc = prov.find((p) => p.network === 'trc20');
  const bin = prov.find((p) => p.network === 'binance');
  assert.ok(trc && bin);
  assert.equal((await call('PUT', '/api/payout/account', { provider_id: trc.id, account_number: '0x1234' }, u)).status, 400);
  const addr = 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE';
  assert.equal((await call('PUT', '/api/payout/account', { provider_id: trc.id, account_number: addr }, u)).status, 200);

  // Rincian: (50000 - 2000) / 16000 - 1 = 2.00 USDT.
  const q = (await call('GET', '/api/withdrawals/quote?amount=50000', null, u)).body;
  assert.equal(q.usdt, 2);
  assert.equal(q.fee, 2000);
  assert.equal((await call('POST', '/api/withdrawals', { amount: 40000 }, u)).status, 400); // 1.5 USDT < minimal 2
  const wd = await call('POST', '/api/withdrawals', { amount: 50000 }, u);
  assert.equal(wd.status, 201, JSON.stringify(wd.body));
  assert.equal(Number(wd.body.usdt_amount), 2);
  assert.equal(Number(wd.body.usdt_rate), 16000);
  assert.equal(wd.body.usdt_network, 'trc20');
  // Batas 1x per hari.
  const again = await call('POST', '/api/withdrawals', { amount: 10000 }, u);
  assert.equal(again.status, 400);

  // Admin: TxID wajib & format dicek (verifikasi on-chain dimatikan untuk tes tanpa internet).
  await call('POST', `/api/admin/withdrawals/${wd.body.id}/claim`, null, T);
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.body.id}`, { status: 'approved' }, T)).status, 400);
  await call('PUT', '/api/admin/settings', { usdt_verify_required: false, max_withdrawals_per_day: 0 }, T);
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.body.id}`, { status: 'approved', txid: 'abc' }, T)).status, 400);
  const txid = 'a'.repeat(64);
  const ok = await call('POST', `/api/admin/withdrawals/${wd.body.id}`, { status: 'approved', txid }, T);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.withdrawal.txid, txid);

  // Binance Pay: Binance ID 6-12 angka, setujui tanpa TxID.
  await pool.query(`insert into reward_ledger (user_id, target_id, amount, kind)
    select $1, id, 30000, 'referral' from targets where id = (select max(id) from targets)
    on conflict do nothing`, [uid]);
  assert.equal((await call('PUT', '/api/payout/account', { provider_id: bin.id, account_number: '12ab' }, u)).status, 400);
  const binAcc = await call('PUT', '/api/payout/account', { provider_id: bin.id, account_number: '123456789' }, u);
  assert.equal(binAcc.status, 200);
  const wb = await call('POST', '/api/withdrawals', { amount: 18000, account_id: binAcc.body.account.id }, u); // (18000-2000)/16000 - 0 = 1 USDT
  assert.equal(wb.status, 201, JSON.stringify(wb.body));
  assert.equal(Number(wb.body.usdt_amount), 1);
  await call('POST', `/api/admin/withdrawals/${wb.body.id}/claim`, null, T);
  assert.equal((await call('POST', `/api/admin/withdrawals/${wb.body.id}`, { status: 'approved' }, T)).status, 200);

  // USDT dimatikan -> metode USDT hilang dari daftar worker.
  await call('PUT', '/api/admin/settings', { usdt_enabled: false, withdraw_fee: 0 }, T);
  assert.equal((await call('GET', '/api/payout/providers', null, u)).body.items.some((p) => p.kind === 'usdt'), false);
});

test('ganti kata sandi worker', { skip }, async () => {
  const tok = (await call('POST', '/api/auth/login', { username: 'usdtguy', password: 'rahasia1' })).body.token;
  assert.equal((await call('PUT', '/api/me/password', { old_password: 'salah', new_password: 'baru1234' }, tok)).status, 400);
  assert.equal((await call('PUT', '/api/me/password', { old_password: 'rahasia1', new_password: 'baru1234' }, tok)).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { username: 'usdtguy', password: 'baru1234' })).status, 200);
});

test('nomor WhatsApp pengirim dicatat per pesan', { skip }, async () => {
  const admin = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { delay_min: 15 }, admin);
  const reg = await call('POST', '/api/auth/register', { username: 'pengirim', password: 'rahasia1' });
  const tok = reg.body.token;
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: 'abc' }, tok)).status, 400);
  const wa = await call('PUT', '/api/me/wa', { wa_phone: '0812-3456-7890', wa_business_phone: '085511112222', active: 'business' }, tok);
  assert.equal(wa.body.wa_phone, '6281234567890');
  assert.equal(wa.body.wa_business_phone, '6285511112222');
  assert.equal(wa.body.wa_active, 'business');
  assert.equal(wa.body.wa_phone_verified_at, null);
  const ver = (await call('PUT', '/api/me/wa', { wa_business_phone: '085511112222', verified: true }, tok)).body;
  assert.ok(ver.wa_business_phone_verified_at);
  assert.equal((await call('GET', '/api/me', null, tok)).body.user.wa_active, 'business');
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Pengirim', message: 'Halo', targets: '089900001111' }, admin)).body;
  await call('POST', `/api/admin/campaigns/${camp.campaign?.id ?? camp.id}/status`, { status: 'running' }, admin);
  const c = (await call('POST', '/api/tasks/claim', null, tok)).body;
  assert.ok(c.task, JSON.stringify(c));
  await call('POST', `/api/tasks/${c.task.id}/report`, { status: 'sent' }, tok);
  const detail = (await call('GET', `/api/admin/users/${reg.body.user.id}`, null, admin)).body;
  assert.equal(detail.user.wa_business_phone, '6285511112222');
  assert.equal(detail.sends[0].sender_phone, '6285511112222');
});

test('pilihan worker: dengan gambar / tanpa gambar, tarif reward berbeda', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const st = (await call('PUT', '/api/admin/settings', { reward_per_message: 1100, reward_per_message_text: 1000, reward_on: 'sent' }, T)).body.settings;
  assert.equal(st.reward_per_message_text, 1000);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  // Kampanye lain dijeda agar tugas datang dari kampanye bergambar ini.
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Dua tarif', message: 'Halo', targets: '081200000001\n081200000002' }, T)).body.campaign;
  await call('PUT', `/api/admin/campaigns/${c.id}/image`, { data: `data:image/png;base64,${png}` }, T);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);

  const a = (await call('POST', '/api/auth/register', { username: 'pakaigambar', password: 'rahasia1' })).body.token;
  const b = (await call('POST', '/api/auth/register', { username: 'tanpagambar', password: 'rahasia1' })).body.token;
  assert.equal((await call('PUT', '/api/me/wa', { send_image: false }, b)).body.send_image, false);

  const ta = (await call('POST', '/api/tasks/claim', null, a)).body.task;
  const tb = (await call('POST', '/api/tasks/claim', null, b)).body.task;
  assert.ok(ta.image_sha);
  assert.equal(ta.reward, 1100);
  assert.equal(tb.image_sha, null);
  assert.equal(tb.reward, 1000);
  assert.equal((await call('POST', `/api/tasks/${ta.id}/report`, { status: 'sent' }, a)).body.rewarded, 1100);
  assert.equal((await call('POST', `/api/tasks/${tb.id}/report`, { status: 'sent' }, b)).body.rewarded, 1000);
});

test('cek ulang pesan centang 1: delivered menyusul', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { reward_on: 'delivered', reward_per_message: 500, reward_per_message_text: 500 }, T);
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Cek ulang', message: 'Halo', targets: '081277700001' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'cekulang', password: 'rahasia1' })).body.token;
  const task = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.equal((await call('POST', `/api/tasks/${task.id}/report`, { status: 'sent' }, tok)).body.rewarded, 0);
  // Belum 3 menit: belum dicek ulang.
  assert.deepEqual((await call('GET', '/api/tasks/recheck', null, tok)).body.items, []);
  await pool.query(`update targets set sent_at = now() - interval '10 minutes' where id = $1`, [task.id]);
  const items = (await call('GET', '/api/tasks/recheck', null, tok)).body.items;
  assert.deepEqual(items.map((x) => x.id), [task.id]);
  // Baru saja dicek: tidak diberikan lagi.
  assert.deepEqual((await call('GET', '/api/tasks/recheck', null, tok)).body.items, []);
  assert.equal((await call('POST', `/api/tasks/${task.id}/report`, { status: 'delivered' }, tok)).body.rewarded, 500);
  await call('PUT', '/api/admin/settings', { reward_on: 'sent' }, T);
});

test('ronde kirim ulang: tanpa reward diulang lewat worker lain, maks 3 ronde', { skip }, async () => {
  const { requeueRounds } = await import('../src/tasks.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { reward_on: 'delivered', max_rounds: 3, round_grace_minutes: 5 }, T);
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Ronde', message: 'Halo', targets: '081266600001' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const w = [];
  for (const n of ['ronde_a', 'ronde_b', 'ronde_c', 'ronde_d']) w.push((await call('POST', '/api/auth/register', { username: n, password: 'rahasia1' })).body.token);
  const age = () => pool.query(`update targets set sent_at = now() - interval '10 minutes', claimed_at = now() - interval '10 minutes' where campaign_id = $1`, [c.id]);

  // Ronde 1: centang 1 saja (reward hanya di centang 2) -> tanpa reward.
  const t1 = (await call('POST', '/api/tasks/claim', null, w[0])).body.task;
  await call('POST', `/api/tasks/${t1.id}/report`, { status: 'sent' }, w[0]);
  let camp = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === c.id);
  assert.equal(camp.status, 'running'); // tidak selesai selama masih bisa diulang
  assert.equal(Number(camp.round1), 1);
  assert.equal(await requeueRounds(), 0); // belum lewat masa tunggu
  await age();
  assert.equal(await requeueRounds(), 1);

  // Worker yang sama tidak mendapat pesan itu lagi; worker lain dapat (ronde 2).
  await pool.query('update users set last_claim_at = null');
  assert.deepEqual((await call('POST', '/api/tasks/claim', null, w[0])).body, { none: true });
  const t2 = (await call('POST', '/api/tasks/claim', null, w[1])).body.task;
  assert.equal(t2.id, t1.id);
  await call('POST', `/api/tasks/${t2.id}/report`, { status: 'unconfirmed' }, w[1]);
  camp = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === c.id);
  assert.equal(Number(camp.round2), 1);
  await age();
  assert.equal(await requeueRounds(), 1);

  // Ronde 3 (terakhir) gagal -> tidak diulang lagi, kampanye selesai, terhitung gagal.
  const t3 = (await call('POST', '/api/tasks/claim', null, w[2])).body.task;
  assert.equal(t3.id, t1.id);
  await call('POST', `/api/tasks/${t3.id}/report`, { status: 'unconfirmed' }, w[2]);
  await age();
  assert.equal(await requeueRounds(), 0);
  camp = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === c.id);
  assert.equal(camp.status, 'completed');
  assert.equal(Number(camp.failed_final), 1);
  const hist = (await pool.query('select round from target_rounds where target_id = $1 order by round', [t1.id])).rows;
  assert.deepEqual(hist.map((r) => r.round), [1, 2]);
  await call('PUT', '/api/admin/settings', { reward_on: 'sent', max_rounds: 1 }, T);
});

test('telegram: support official, wajib join channel sebelum WD', { skip }, async () => {
  const { saveSettings } = await import('../src/settings.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  assert.equal((await call('PUT', '/api/admin/settings', { support_telegram: 'a b' }, T)).status, 400);
  assert.equal((await call('PUT', '/api/admin/settings', { payout_channel_require_join: true }, T)).status, 400);
  assert.equal((await call('PUT', '/api/admin/settings', { telegram_bot_token: 'salah' }, T)).status, 400);
  const ok = await call('PUT', '/api/admin/settings', { support_telegram: 'https://t.me/aprobc_official' }, T);
  assert.equal(ok.body.settings.support_telegram, 'aprobc_official');

  const tok = (await call('POST', '/api/auth/register', { username: 'wdtele', password: 'rahasia1' })).body.token;
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.support_telegram, 'aprobc_official');
  // Syarat join aktif (token & channel diisi langsung agar tes tidak menghubungi Telegram).
  await saveSettings({ telegram_bot_token: '123456:' + 'a'.repeat(35), payout_channel_chat_id: '@aprobc_pay', payout_channel_require_join: true });
  const r = await call('POST', '/api/withdrawals', { amount: 10000 }, tok);
  assert.equal(r.status, 409);
  assert.equal(r.body.need_link, true);
  assert.equal(r.body.join_url, 'https://t.me/aprobc_pay');
  await saveSettings({ telegram_bot_token: '', payout_channel_chat_id: '', payout_channel_require_join: false });
});

test('STOP sebelum terkirim: tugas kembali ke antrean; klaim kedaluwarsa dilepas', { skip }, async () => {
  const { releaseExpiredClaims } = await import('../src/tasks.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Lepas', message: 'Halo', targets: '081255500001\n081255500002' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'stopper', password: 'rahasia1' })).body.token;
  const t = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.equal((await call('POST', `/api/tasks/${t.id}/release`, null, tok)).body.released, true);
  const row = (await pool.query('select status, claimed_by, attempts from targets where id = $1', [t.id])).rows[0];
  assert.deepEqual([row.status, row.claimed_by, row.attempts], ['pending', null, 0]);
  // Klaim lama (lebih dari batas klaim) dilepas oleh pembersih berkala.
  await pool.query('update users set last_claim_at = null');
  const t2 = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  await pool.query(`update targets set claimed_at = now() - interval '1 hour' where id = $1`, [t2.id]);
  assert.ok(await releaseExpiredClaims() >= 1);
  assert.equal((await pool.query('select status from targets where id = $1', [t2.id])).rows[0].status, 'pending');
});

test('"Nomor telepon Anda tidak terdaftar" = masalah WhatsApp worker: nomor diantre ulang, klaim ditahan', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'WA worker', message: 'Halo', targets: '081244400001' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'waissue', password: 'rahasia1' })).body.token;
  const t = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  const r = (await call('POST', `/api/tasks/${t.id}/report`, { status: 'invalid', reason: 'Nomor telepon Anda tidak terdaftar di WhatsApp Messenger. Anda bisa membuka tautan dengan aplikasi WhatsApp Business.' }, tok)).body;
  assert.equal(r.stop, true);
  assert.equal((await pool.query('select status from targets where id = $1', [t.id])).rows[0].status, 'pending');
  await pool.query('update users set last_claim_at = null');
  const blocked = await call('POST', '/api/tasks/claim', null, tok);
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /WA Business/);
  // Ganti pilihan WhatsApp -> boleh mencoba lagi.
  await call('PUT', '/api/me/wa', { active: 'business' }, tok);
  assert.ok((await call('POST', '/api/tasks/claim', null, tok)).body.task);
});

test('proses penarikan: satu admin mengunci, admin lain tidak bisa membayar bersamaan', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { min_withdraw: 10, withdraw_fee: 0 }, T);
  await call('POST', '/api/admin/users', { username: 'kasir2', password: 'rahasia1', role: 'admin' }, T);
  const A2 = (await call('POST', '/api/auth/login', { username: 'kasir2', password: 'rahasia1' })).body.token;
  const reg = (await call('POST', '/api/auth/register', { username: 'wdlock', password: 'rahasia1' })).body;
  await pool.query(`insert into reward_ledger (user_id, amount, kind) values ($1, 500, 'bonus')`, [reg.user.id]).catch(async () => {
    const t = (await pool.query(`insert into targets (campaign_id, phone, status) select id, '6289911119999', 'sent' from campaigns limit 1 returning id`)).rows[0];
    await pool.query(`insert into reward_ledger (user_id, target_id, amount) values ($1, $2, 500)`, [reg.user.id, t.id]);
  });
  const prov = (await call('GET', '/api/payout/providers', null, reg.token)).body.items.find((p) => p.kind === 'ewallet');
  await call('PUT', '/api/payout/account', { provider_id: prov.id, account_number: '081234567890', account_name: 'Wd Lock' }, reg.token);
  const wd = (await call('POST', '/api/withdrawals', { amount: 100 }, reg.token)).body;
  assert.ok(wd.id, JSON.stringify(wd));

  // Daftar: nomor rekening disamarkan sebelum diproses.
  let row = (await call('GET', '/api/admin/withdrawals?status=pending', null, T)).body.items.find((x) => x.id === wd.id);
  assert.match(row.account_number, /•+7890$/);
  // Admin 1 memproses -> data rekening penuh; admin 2 tidak bisa memproses / membayar.
  const c1 = await call('POST', `/api/admin/withdrawals/${wd.id}/claim`, null, T);
  assert.equal(c1.body.withdrawal.account_number, '081234567890');
  const c2 = await call('POST', `/api/admin/withdrawals/${wd.id}/claim`, null, A2);
  assert.equal(c2.status, 409);
  assert.match(c2.body.error, /admin/);
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.id}`, { status: 'approved' }, A2)).status, 409);
  row = (await call('GET', '/api/admin/withdrawals?status=pending', null, A2)).body.items.find((x) => x.id === wd.id);
  assert.equal(row.claimed_by_name, 'admin');
  assert.equal(row.claimed_by_me, false);
  // Admin biasa tidak bisa melepas kunci admin lain; kunci kedaluwarsa bisa diambil alih.
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.id}/release`, null, A2)).status, 409);
  await pool.query(`update withdrawals set claimed_at = now() - interval '11 minutes' where id = $1`, [wd.id]);
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.id}/claim`, null, A2)).status, 200);
  // Admin 1 (kunci sudah diambil alih) tidak bisa membayar lagi; admin 2 bisa.
  assert.equal((await call('POST', `/api/admin/withdrawals/${wd.id}`, { status: 'approved' }, T)).status, 409);
  const ok = await call('POST', `/api/admin/withdrawals/${wd.id}`, { status: 'approved' }, A2);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.withdrawal.claimed_by, null);
});

test('efek mengetik: hanya aktif untuk Aman Banget + Tanpa gambar', { skip }, async () => {
  const tok = (await call('POST', '/api/auth/register', { username: 'pengetik', password: 'rahasia1' })).body.token;
  await call('PUT', '/api/me/wa', { typing_effect: true }, tok);
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.typing_effect, false); // Aman + pakai gambar
  await call('PUT', '/api/me/wa', { send_speed: 'aman_banget', send_image: false }, tok);
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.typing_effect, true);
  await call('PUT', '/api/me/wa', { send_speed: 'barbar' }, tok);
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.typing_effect, false);
});

test('nomor WhatsApp worker dengan pemilih kode negara (Laos +856)', { skip }, async () => {
  const tok = (await call('POST', '/api/auth/register', { username: 'laosworker', password: 'rahasia1' })).body.token;
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: '20 5746 2914', country: '856' }, tok)).body.wa_phone, '8562057462914');
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: '020 5746 2914', country: '856' }, tok)).body.wa_phone, '8562057462914');
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: '+856 20 5746 2914', country: '62' }, tok)).body.wa_phone, '8562057462914');
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: '0812 3456 7801', country: '62' }, tok)).body.wa_phone, '6281234567801');
  // Pantai Gading: angka 0 di depan bagian dari nomor (10 digit), tidak dibuang.
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: '07 07 12 34 56', country: '225' }, tok)).body.wa_phone, '2250707123456');
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: '707123456', country: '225' }, tok)).body.wa_phone, '2250707123456');
  assert.equal((await call('PUT', '/api/me/wa', { wa_phone: '+225 07 07 12 34 56', country: '225' }, tok)).body.wa_phone, '2250707123456');
});

test('mode Batch: ambil N nomor sekaligus (teks), tugas terbuka tidak dikirim ulang', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const nums = Array.from({ length: 25 }, (_, i) => `0812777${String(i).padStart(5, '0')}`).join('\n');
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Batch', message: 'Halo', targets: nums }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'batcher', password: 'rahasia1' })).body.token;
  assert.equal((await call('PUT', '/api/me/wa', { batch_size: 15 }, tok)).status, 400);
  await call('PUT', '/api/me/wa', { send_mode: 'batch', batch_size: 20 }, tok);
  const me = (await call('GET', '/api/me', null, tok)).body.settings;
  assert.deepEqual([me.send_mode, me.batch_size], ['batch', 20]);
  const b1 = (await call('POST', '/api/tasks/claim-batch', { n: 20 }, tok)).body;
  assert.equal(b1.tasks.length, 20);
  assert.equal(b1.tasks[0].image_sha, null);
  // Belum dilaporkan (aplikasi berhenti di tengah batch): tidak diberikan lagi -> jadi tanpa centang,
  // laporan centang (cek ulang) tetap diterima dan memberi reward.
  assert.ok((await call('POST', '/api/tasks/claim-batch', { n: 20 }, tok)).body.wait > 0);
  const st = (await pool.query('select distinct status from targets where id = any($1)', [b1.tasks.map((t) => t.id)])).rows;
  assert.deepEqual(st.map((r) => r.status), ['unconfirmed']);
  for (const t of b1.tasks) assert.equal((await call('POST', `/api/tasks/${t.id}/report`, { status: 'sent' }, tok)).body.status, 'sent');
  await pool.query('update users set last_claim_at = null');
  const b2 = (await call('POST', '/api/tasks/claim-batch', { n: 20 }, tok)).body.tasks;
  assert.equal(b2.length, 5);
  assert.ok(b2.every((t) => !b1.tasks.some((x) => x.id === t.id)));
});

test('stok publik: hanya ya/tidak, mengikuti nomor pending di kampanye berjalan', { skip }, async () => {
  const { resetStockCache } = await import('../src/stock.js');
  const { pool } = await import('../src/db.js');
  const stock = async () => { resetStockCache(); return (await call('GET', '/api/public/stock')).body; };
  const { rows } = await pool.query(`update campaigns set status = 'paused' where status = 'running' returning id`);
  const ids = rows.map((r) => r.id);
  assert.deepEqual(await stock(), { available: false });
  const { rows: c } = await pool.query(`insert into campaigns (name, message, status) values ('Uji stok', 'Halo', 'running') returning id`);
  assert.deepEqual(await stock(), { available: false });
  await pool.query(`insert into targets (campaign_id, phone) values ($1, '6281200009999')`, [c[0].id]);
  assert.deepEqual(await stock(), { available: true });
  await pool.query('delete from campaigns where id = $1', [c[0].id]);
  await pool.query(`update campaigns set status = 'running' where id = any($1)`, [ids]);
});

test('landing page di halaman utama, variasi dipilih admin', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const home = await fetch(`${base}/`, { redirect: 'manual' });
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Download APK/);
  const info = await (await fetch(`${base}/api/public/landing`)).json();
  assert.ok('reward_image' in info && 'min_withdraw' in info);
  await call('PUT', '/api/admin/settings', { landing_variant: '3' }, T);
  assert.match(await (await fetch(`${base}/?lang=id`)).text(), /Ubah WhatsApp kamu jadi sumber penghasilan/);
  // Bahasa: bawaan Inggris, otomatis dari negara IP, pilihan manual diingat lewat cookie.
  const html = async (headers) => (await (await fetch(`${base}/`, { headers })).text()).match(/<html lang="([a-z]+)"/)[1];
  assert.equal(await html({ 'x-forwarded-for': '8.8.8.8' }), 'en');
  assert.equal(await html({ 'x-forwarded-for': '36.68.0.1' }), 'id');
  assert.equal(await html({ 'x-forwarded-for': '114.114.114.114' }), 'zh');
  assert.equal(await html({ 'x-forwarded-for': '49.36.0.1' }), 'hi');
  assert.equal(await html({ 'x-forwarded-for': '39.32.0.1' }), 'ur');
  assert.equal(await html({ 'x-forwarded-for': '114.114.114.114', cookie: 'apro_lang=en' }), 'en');
  const pick = await fetch(`${base}/?lang=hi`);
  assert.match(pick.headers.get('set-cookie'), /apro_lang=hi/);
  assert.equal((await fetch(`${base}/panduan`)).headers.get('content-type'), 'application/pdf');
  assert.equal((await fetch(`${base}/panduan-restriction`)).headers.get('content-type'), 'application/pdf');
  assert.match(await (await fetch(`${base}/`)).text(), /panduan-restriction/);
  await call('PUT', '/api/admin/settings', { landing_variant: 4 }, T);
});

test('maks pesan per sesi (mode Normal)', { skip }, async () => {
  const tok = (await call('POST', '/api/auth/register', { username: 'maksuser', password: 'rahasia1' })).body.token;
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.max_messages, 0);
  assert.equal((await call('PUT', '/api/me/wa', { max_messages: -1 }, tok)).status, 400);
  assert.equal((await call('PUT', '/api/me/wa', { max_messages: 150 }, tok)).body.max_messages, 150);
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.max_messages, 150);
  assert.equal((await call('PUT', '/api/me/wa', { max_messages: '' }, tok)).body.max_messages, 0);
});

test('rotasi teks & gambar kampanye, istirahat acak', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  assert.equal((await call('POST', '/api/admin/campaigns', { name: 'Rotasi X', messages: Array(11).fill('a') }, T)).status, 400);
  const c = (await call('POST', '/api/admin/campaigns', {
    name: 'Rotasi', messages: ['Teks A {nama}', '', 'Teks B {nama}', 'Teks C {nama}'],
    targets: Array.from({ length: 30 }, (_, i) => `0812000${String(i).padStart(5, '0')},Nama${i}`).join('\n'),
  }, T)).body.campaign;
  assert.deepEqual(c.message_variants, ['Teks B {nama}', 'Teks C {nama}']);
  const png = (n) => {
    // PNG 1x1 berbeda isinya (byte warna) agar sha berbeda.
    const b = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000'
      + '1f15c4890000000d4944415478da63f8cfc0f01f0005000201', 'hex');
    return Buffer.concat([b, Buffer.from([n])]).toString('base64');
  };
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', `/api/admin/campaigns/${c.id}/images`, { data: png(i) }, T)).status, 200);
  assert.equal((await call('POST', `/api/admin/campaigns/${c.id}/images`, { data: png(0) }, T)).body.duplicate, true);
  assert.equal((await call('POST', `/api/admin/campaigns/${c.id}/images`, { data: png(9) }, T)).status, 400);
  const listed = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === c.id);
  assert.equal(listed.images.length, 5);
  assert.equal((await call('DELETE', `/api/admin/campaigns/${c.id}/images/${listed.images[4].id}`, null, T)).status, 200);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);

  const tok = (await call('POST', '/api/auth/register', { username: 'rotasi1', password: 'rahasia1' })).body.token;
  const me = (await call('GET', '/api/me', null, tok)).body;
  assert.equal(me.settings.rest_enabled, true);
  assert.ok(me.settings.rest_every_max >= me.settings.rest_every_min);
  // Blaster bisa mematikan istirahat acak sendiri.
  assert.equal((await call('PUT', '/api/me/wa', { rest_enabled: false }, tok)).body.rest_enabled, false);
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.rest_enabled, false);
  assert.equal((await call('GET', '/api/me', null, tok)).body.settings.rest_available, true);
  await call('PUT', '/api/me/wa', { rest_enabled: true }, tok);
  await call('PUT', '/api/me/wa', { send_image: true }, tok);
  const texts = new Set();
  const shas = new Set();
  for (let i = 0; i < 24; i++) {
    await pool.query('update users set last_claim_at = null');
    const { task } = (await call('POST', '/api/tasks/claim', null, tok)).body;
    texts.add(task.message.split(' ')[1]);
    assert.match(task.image_mime, /^image\//);
    shas.add(task.image_sha);
    await call('POST', `/api/tasks/${task.id}/report`, { status: 'sent' }, tok);
  }
  assert.ok(texts.size >= 2, `teks dirotasi: ${[...texts]}`);
  assert.ok(shas.size >= 2, 'gambar dirotasi');
  assert.ok([...shas].every((x) => listed.images.slice(0, 4).some((im) => im.sha === x)));
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'paused' }, T);
});

test('verifikasi sidik jari untuk penarikan / sandi / Telegram, reset Telegram oleh super admin', { skip }, async () => {
  const crypto = await import('node:crypto');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const reg = (await call('POST', '/api/auth/register', { username: 'sidikjari', password: 'rahasia1' })).body;
  const tok = reg.token;
  // Belum punya cara verifikasi: tidak wajib.
  let ch = (await call('POST', '/api/verify/start', { purpose: 'password' }, tok)).body;
  assert.equal(ch.required, false);
  assert.equal((await call('POST', '/api/verify/start', { purpose: 'xx' }, tok)).status, 400);

  // Daftarkan kunci sidik jari (pakai kata sandi karena belum ada cara lain).
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const sign = (nonce) => crypto.sign('sha256', Buffer.from(nonce), privateKey).toString('base64');
  assert.equal((await call('POST', '/api/verify/bio-key', { public_key: pub, key_id: 'k1', challenge_id: ch.id, password: 'salah', signature: sign(ch.nonce) }, tok)).status, 400);
  assert.equal((await call('POST', '/api/verify/bio-key', { public_key: pub, key_id: 'k1', challenge_id: ch.id, password: 'rahasia1', signature: 'AAAA' }, tok)).status, 400);
  assert.equal((await call('POST', '/api/verify/bio-key', { public_key: pub, key_id: 'k1', challenge_id: ch.id, password: 'rahasia1', signature: sign(ch.nonce) }, tok)).status, 200);

  // Sekarang ganti sandi wajib verifikasi.
  const pw = await call('PUT', '/api/me/password', { old_password: 'rahasia1', new_password: 'rahasia2' }, tok);
  assert.equal(pw.status, 428);
  assert.equal(pw.body.need_verify, true);
  ch = (await call('POST', '/api/verify/start', { purpose: 'password' }, tok)).body;
  assert.equal(ch.required, true);
  assert.equal(ch.bio_key_id, 'k1');
  assert.equal((await call('POST', '/api/verify/finish', { id: ch.id, signature: sign('lain') }, tok)).status, 400);
  const fin = (await call('POST', '/api/verify/finish', { id: ch.id, signature: sign(ch.nonce) }, tok)).body;
  assert.equal(fin.method, 'bio');
  // Tantangan untuk keperluan lain tidak berlaku.
  assert.equal((await call('POST', '/api/withdrawals', { amount: 1, verify_id: fin.verify_id }, tok)).status, 428);
  assert.equal((await call('PUT', '/api/me/password', { old_password: 'rahasia1', new_password: 'rahasia2', verify_id: fin.verify_id }, tok)).status, 200);
  // Sekali pakai.
  assert.equal((await call('PUT', '/api/me/password', { old_password: 'rahasia2', new_password: 'rahasia3', verify_id: fin.verify_id }, tok)).status, 428);

  // Telegram tertaut: lepas/ganti wajib verifikasi; super admin bisa reset.
  await pool.query(`insert into telegram_links (user_id, chat_id, username, connected_at) values ($1, 12345, 'lama', now())`, [reg.user.id]);
  assert.equal((await call('DELETE', '/api/telegram', null, tok)).status, 428);
  assert.equal((await call('POST', '/api/telegram/link', null, tok)).status, 428);
  const detail = (await call('GET', `/api/admin/users/${reg.user.id}`, null, T)).body;
  assert.equal(detail.telegram.username, 'lama');
  assert.ok(detail.bio_enrolled_at);
  const regAdmin = await call('POST', '/api/admin/users', { username: 'adminbiasa2', password: 'rahasia1', role: 'admin' }, T);
  const A = (await call('POST', '/api/auth/login', { username: 'adminbiasa2', password: 'rahasia1' })).body.token;
  assert.ok(regAdmin.status < 300);
  assert.equal((await call('DELETE', `/api/admin/users/${reg.user.id}/telegram`, null, A)).status, 403);
  assert.equal((await call('DELETE', `/api/admin/users/${reg.user.id}/telegram`, null, T)).body.removed, true);
  assert.equal((await call('GET', '/api/telegram', null, tok)).body.connected, false);
});

test('penyesuaian otomatis NEKAD/Barbar bila terus centang 1', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', {
    name: 'Auto lambat', messages: ['Halo {nama}'],
    targets: Array.from({ length: 40 }, (_, i) => `0813000${String(i).padStart(5, '0')},N${i}`).join('\n'),
  }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'nekad1', password: 'rahasia1' })).body.token;
  await call('PUT', '/api/me/wa', { send_speed: 'nekad', rest_enabled: false }, tok);
  await call('POST', '/api/me/blast-start', null, tok);
  const send = async (n, status = 'sent') => {
    for (let i = 0; i < n; i++) {
      await pool.query('update users set last_claim_at = null');
      const { task } = (await call('POST', '/api/tasks/claim', null, tok)).body;
      await call('POST', `/api/tasks/${task.id}/report`, { status }, tok);
    }
  };
  const settings = async () => (await call('GET', '/api/me', null, tok)).body.settings;
  await send(9);
  assert.equal((await settings()).delay_min, 7);
  await send(1); // 10 pesan centang 1 -> Aman Banget
  let st = await settings();
  assert.equal(st.delay_min, 40);
  assert.equal(st.rest_enabled, false);
  // Jarak klaim di server ikut Aman Banget.
  await pool.query(`update users set last_claim_at = now() - interval '10 seconds'`);
  assert.ok((await call('POST', '/api/tasks/claim', null, tok)).body.wait > 20);
  await send(10); // 10 berikutnya masih centang 1 -> istirahat acak aktif
  st = await settings();
  assert.equal(st.rest_enabled, true);
  assert.equal(st.delay_min, 40);
  // START lagi -> kembali ke pilihan blaster.
  await call('POST', '/api/me/blast-start', null, tok);
  st = await settings();
  assert.equal(st.delay_min, 7);
  assert.equal(st.rest_enabled, false);
  // Ada centang 2 -> tidak diturunkan.
  await send(9);
  await send(1, 'delivered');
  assert.equal((await settings()).delay_min, 7);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'paused' }, T);
});

test('ronde berikutnya menunggu ronde sebelumnya habis', { skip }, async () => {
  const { requeueRounds } = await import('../src/tasks.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { reward_on: 'delivered', max_rounds: 3, round_grace_minutes: 5 }, T);
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Ronde urut', message: 'Halo', targets: '081277700001\n081277700002\n081277700003' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'urut_a', password: 'rahasia1' })).body.token;
  const age = () => pool.query(`update targets set sent_at = now() - interval '10 minutes', claimed_at = now() - interval '10 minutes' where campaign_id = $1 and status <> 'pending'`, [c.id]);
  for (let i = 0; i < 2; i++) {
    await pool.query('update users set last_claim_at = null');
    const { task } = (await call('POST', '/api/tasks/claim', null, tok)).body;
    await call('POST', `/api/tasks/${task.id}/report`, { status: 'sent' }, tok);
  }
  await age();
  // Masih ada 1 nomor antre di ronde 1 -> ronde 2 belum dimulai.
  assert.equal(await requeueRounds(), 0);
  let camp = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === c.id);
  assert.equal(Number(camp.round1), 3);
  assert.equal(Number(camp.max_round), 1);
  await pool.query('update users set last_claim_at = null');
  const { task } = (await call('POST', '/api/tasks/claim', null, tok)).body;
  await call('POST', `/api/tasks/${task.id}/report`, { status: 'sent' }, tok);
  // Antrean habis, tapi pesan terakhir belum lewat masa tunggu.
  assert.equal(await requeueRounds(), 0);
  await age();
  // Seluruh sisa ronde 1 pindah sekaligus.
  assert.equal(await requeueRounds(), 3);
  camp = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === c.id);
  assert.equal(Number(camp.round1), 0);
  assert.equal(Number(camp.round2), 3);
  assert.equal(Number(camp.max_round), 2);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'paused' }, T);
  await call('PUT', '/api/admin/settings', { reward_on: 'sent', max_rounds: 1 }, T);
});

test('tanpa centang ikut dicek ulang dan bisa naik ke centang 1 (dapat reward)', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { reward_on: 'sent', reward_per_message: 700, reward_per_message_text: 700 }, T);
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Cek tanpa centang', message: 'Halo', targets: '081288800001' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'jam_lambat', password: 'rahasia1' })).body.token;
  const { task } = (await call('POST', '/api/tasks/claim', null, tok)).body;
  assert.equal((await call('POST', `/api/tasks/${task.id}/report`, { status: 'unconfirmed', reason: 'Masih ikon jam (tertunda)' }, tok)).body.rewarded, 0);
  assert.deepEqual((await call('GET', '/api/tasks/recheck', null, tok)).body.items, []); // < 3 menit
  await pool.query(`update targets set claimed_at = now() - interval '5 minutes' where id = $1`, [task.id]);
  const items = (await call('GET', '/api/tasks/recheck', null, tok)).body.items;
  assert.deepEqual(items.map((x) => [x.id, x.status]), [[task.id, 'unconfirmed']]);
  const r = (await call('POST', `/api/tasks/${task.id}/report`, { status: 'sent' }, tok)).body;
  assert.equal(r.status, 'sent');
  assert.equal(Number(r.rewarded), 700);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'paused' }, T);
});

test('kejadian notifikasi: kampanye baru dijalankan & penarikan diproses', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const reg = (await call('POST', '/api/auth/register', { username: 'notif1', password: 'rahasia1' })).body;
  const tok = reg.token;
  const first = (await call('GET', '/api/events', null, tok)).body;
  assert.deepEqual(first.events, []);
  const since = first.now;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Notif baru', message: 'Halo', targets: '081299900001' }, T)).body.campaign;
  await new Promise((r) => setTimeout(r, 20));
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  let ev = (await call('GET', `/api/events?since=${encodeURIComponent(since)}&lang=zh`, null, tok)).body;
  assert.equal(ev.events.length, 1);
  assert.equal(ev.events[0].type, 'campaign');
  assert.match(ev.events[0].title, /新活动/);
  // Dari titik berikutnya: tidak berulang.
  assert.deepEqual((await call('GET', `/api/events?since=${encodeURIComponent(ev.now)}`, null, tok)).body.events, []);
  // Penarikan disetujui.
  const since2 = ev.now;
  await pool.query(`insert into withdrawals (user_id, amount, method, account, fee, status, processed_at)
    values ($1, 50000, 'DANA', '0812 a.n. X', 1000, 'approved', now())`, [reg.user.id]);
  ev = (await call('GET', `/api/events?since=${encodeURIComponent(since2)}&lang=id`, null, tok)).body;
  assert.equal(ev.events[0].type, 'withdraw');
  assert.match(ev.events[0].body, /Rp49\.000 ke DANA/);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'paused' }, T);
});

test('penarikan admin: filter periode (hari ini / rentang)', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const u = (await call('POST', '/api/auth/register', { username: 'periode1', password: 'rahasia1' })).body.user;
  await pool.query(`insert into withdrawals (user_id, amount, method, account, status, created_at, processed_at) values
    ($1, 11111, 'DANA', '1 a.n. A', 'approved', now(), now()),
    ($1, 22222, 'DANA', '2 a.n. A', 'approved', now() - interval '3 days', now() - interval '3 days')`, [u.id]);
  const wib = (n) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
  const get = async (qs) => (await call('GET', `/api/admin/withdrawals?status=approved&q=periode1&${qs}`, null, T)).body;
  assert.equal((await get('')).total, 2);
  const today = await get(`from=${wib(0)}&to=${wib(0)}`);
  assert.equal(today.total, 1);
  assert.equal(Number(today.items[0].amount), 11111);
  assert.equal((await get(`from=${wib(6)}&to=${wib(0)}`)).total, 2);
  assert.equal((await get(`from=${wib(3)}&to=${wib(3)}`)).total, 1);
  const all = Number((await get('')).summary.paid_amount);
  const day = Number(today.summary.paid_amount);
  assert.ok(all >= day + 22222);
});

test('pusat notifikasi: manual, terjadwal, data baru, jadwal harian', { skip }, async () => {
  const { runSchedules } = await import('../src/events.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const a = (await call('POST', '/api/auth/register', { username: 'push_a', password: 'rahasia1' })).body;
  const b = (await call('POST', '/api/auth/register', { username: 'push_b', password: 'rahasia1' })).body;
  const since = (await call('GET', '/api/events', null, a.token)).body.now;
  const ev = async (tok, s = since) => (await call('GET', `/api/events?since=${encodeURIComponent(s)}&lang=id`, null, tok)).body.events;
  await new Promise((r) => setTimeout(r, 20));
  // Manual ke semua & ke satu blaster.
  assert.equal((await call('POST', '/api/admin/push', { title: '', body: 'x' }, T)).status, 400);
  assert.equal((await call('POST', '/api/admin/push', { title: 'Halo', body: 'x', username: 'tidakada' }, T)).status, 404);
  await call('POST', '/api/admin/push', { title: 'Bonus malam ini', body: 'Reward naik!' }, T);
  await call('POST', '/api/admin/push', { title: 'Khusus A', body: 'Hai A', username: 'push_a' }, T);
  const evA = await ev(a.token);
  assert.deepEqual(evA.map((e) => e.title).sort(), ['Bonus malam ini', 'Khusus A']);
  assert.deepEqual((await ev(b.token)).map((e) => e.title), ['Bonus malam ini']);
  // Terjadwal: belum terkirim, bisa dibatalkan.
  const sch = (await call('POST', '/api/admin/push', { title: 'Nanti', body: 'y', send_at: new Date(Date.now() + 3600_000).toISOString() }, T)).body.item;
  assert.ok(!(await ev(b.token)).some((e) => e.title === 'Nanti'));
  assert.equal((await call('DELETE', `/api/admin/push/${sch.id}`, null, T)).status, 200);
  const list = (await call('GET', '/api/admin/push', null, T)).body;
  assert.ok(list.items.some((x) => x.title === 'Khusus A' && x.username === 'push_a'));
  // Data baru masuk ke kampanye berjalan (teks bawaan sesuai bahasa).
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Push data', message: 'Halo', targets: '081255500001' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  await call('POST', `/api/admin/campaigns/${c.id}/targets`, { targets: '081255500002' }, T);
  const evB = await ev(b.token);
  assert.ok(evB.some((e) => e.type === 'campaign'));
  assert.ok(evB.some((e) => e.type === 'data' && /Data baru/.test(e.title)));
  // Pemicu bisa dimatikan; jadwal harian terkirim sekali per hari.
  await call('PUT', '/api/admin/settings', { notif_data: false, notif_schedules: [{ id: 'pagi1', time: '07:30', title: 'Selamat pagi', body: 'Ayo blast' }] }, T);
  const nowPagi = Date.UTC(2030, 0, 1, 0, 31); // 07:31 WIB
  assert.equal(await runSchedules(nowPagi), 1);
  assert.equal(await runSchedules(nowPagi + 60_000), 0);
  assert.equal(await runSchedules(Date.UTC(2030, 0, 1, 2, 0)), 0); // 09:00 WIB: lewat jendela
  await call('PUT', '/api/admin/settings', { notif_data: true, notif_schedules: [] }, T);
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'paused' }, T);
});

test('rekap penarikan per admin: khusus super admin, per periode', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('POST', '/api/admin/users', { username: 'rekapadm', password: 'rahasia1', role: 'admin' }, T);
  const A = (await call('POST', '/api/auth/login', { username: 'rekapadm', password: 'rahasia1' })).body.token;
  assert.equal((await call('GET', '/api/admin/withdrawals-recap', null, A)).status, 403);
  const adm = (await pool.query(`select id from users where username = 'rekapadm'`)).rows[0].id;
  const w = (await call('POST', '/api/auth/register', { username: 'rekapw', password: 'rahasia1' })).body.user;
  await pool.query(`insert into withdrawals (user_id, amount, fee, method, account, status, created_at, processed_at, processed_by) values
    ($1, 50000, 1000, 'DANA', '1 a.n. A', 'approved', now(), now(), $2),
    ($1, 30000, 1000, 'DANA', '1 a.n. A', 'approved', now(), now(), $2),
    ($1, 20000, 0, 'BCA', '2 a.n. A', 'rejected', now(), now(), $2),
    ($1, 40000, 1000, 'DANA', '1 a.n. A', 'approved', now() - interval '5 days', now() - interval '5 days', $2)`, [w.id, adm]);
  const wib = (n) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
  const today = (await call('GET', `/api/admin/withdrawals-recap?from=${wib(0)}&to=${wib(0)}`, null, T)).body;
  const row = today.admins.find((a) => a.admin_name === 'rekapadm');
  assert.equal(row.approved_count, 2);
  assert.equal(Number(row.approved_amount), 80000);
  assert.equal(Number(row.approved_net), 78000);
  assert.equal(row.rejected_count, 1);
  assert.equal(row.items.length, 3);
  const all = (await call('GET', '/api/admin/withdrawals-recap', null, T)).body;
  assert.equal(all.admins.find((a) => a.admin_name === 'rekapadm').approved_count, 3);
  assert.ok(all.totals.approved_amount >= 120000);
});

test('duplikat kampanye: teks & gambar disalin, nomor tidak', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const src = (await call('POST', '/api/admin/campaigns', { name: 'Asal klon', messages: ['A {nama}', 'B {nama}'], targets: '081266611111' }, T)).body.campaign;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([7, 7])]).toString('base64');
  const png2 = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([8])]).toString('base64');
  await call('POST', `/api/admin/campaigns/${src.id}/images`, { data: png }, T);
  await call('POST', `/api/admin/campaigns/${src.id}/images`, { data: png2 }, T);
  const srcRow = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === src.id);
  const r = (await call('POST', '/api/admin/campaigns', {
    name: 'Asal klon (salinan)', messages: [srcRow.message, ...srcRow.message_variants],
    copy_from: src.id, copy_image_ids: [srcRow.images[0].id], targets: '081266622222',
  }, T)).body;
  const copy = (await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === r.campaign.id);
  assert.deepEqual([copy.message, ...copy.message_variants], ['A {nama}', 'B {nama}']);
  assert.equal(copy.images.length, 1);
  assert.equal(copy.images[0].sha, srcRow.images[0].sha);
  assert.equal(Number(copy.total), 1);
  // Kampanye asal tidak berubah.
  assert.equal((await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === src.id).images.length, 2);
});

test('kampanye selesai terkunci: tidak bisa diubah / tambah nomor / gambar', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Kunci selesai', message: 'Halo' }, T)).body.campaign;
  // Tanpa nomor: dijalankan -> langsung selesai.
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  assert.equal((await call('GET', '/api/admin/campaigns', null, T)).body.items.find((x) => x.id === c.id).status, 'completed');
  const add = await call('POST', `/api/admin/campaigns/${c.id}/targets`, { targets: '081233300001' }, T);
  assert.equal(add.status, 409);
  assert.match(add.body.error, /Duplikat kampanye/);
  assert.equal((await call('PATCH', `/api/admin/campaigns/${c.id}`, { messages: ['Baru'] }, T)).status, 409);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([9])]).toString('base64');
  assert.equal((await call('POST', `/api/admin/campaigns/${c.id}/images`, { data: png }, T)).status, 409);
  assert.equal((await call('GET', `/api/admin/campaigns/${c.id}/targets`, null, T)).status, 200); // tetap bisa dilihat
  assert.equal((await call('DELETE', `/api/admin/campaigns/${c.id}`, null, T)).status, 409);
});

test('cari pengguna lewat ID / username Telegram', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const u = (await call('POST', '/api/auth/register', { username: 'carites1', password: 'rahasia1' })).body.user;
  await pool.query(`insert into telegram_links (user_id, chat_id, username, connected_at) values ($1, 7712345678, 'BudiTele', now())`, [u.id]);
  const find = async (q) => (await call('GET', `/api/admin/users?q=${encodeURIComponent(q)}`, null, T)).body.items.map((x) => x.username);
  assert.deepEqual(await find('7712345678'), ['carites1']);
  assert.deepEqual(await find('@buditele'), ['carites1']);
  assert.ok((await find('carites')).includes('carites1'));
  assert.deepEqual(await find('7712345'), []); // ID harus persis
});

test('percobaan ulang setelah gagal memakai teks yang sama (aplikasi bisa mengenali pesan yang sudah terkirim)', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  const c = (await call('POST', '/api/admin/campaigns', { name: 'Ulang', message: '{Halo|Hai|Pagi|Siang|Sore|Malam} kak', targets: '081299990001' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${c.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'ulang1', password: 'rahasia1' })).body.token;
  const t1 = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.equal(t1.attempts, 1);
  await call('POST', `/api/tasks/${t1.id}/report`, { status: 'failed', reason: 'Tombol kirim tidak ditemukan' }, tok);
  await pool.query('update users set last_claim_at = null');
  const t2 = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.equal(t2.id, t1.id);
  assert.equal(t2.attempts, 2);
  assert.equal(t2.message, t1.message);
});

test('nomor pantau otomatis: tugas tersamar, pesan masuk dicocokkan, kecurangan ditahan, deteksi pola', { skip }, async () => {
  const { checkSeeds, checkPatterns } = await import('../src/seeds.js');
  const { _test: wa } = await import('../src/seedwa.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await call('PUT', '/api/admin/settings', {
    seed_rate: 1, seed_window_minutes: 30, seed_action: 'hold', seed_fail_threshold: 1, reward_hold_hours: 0,
    reward_per_message: 100, reward_per_message_text: 100, reward_on: 'sent', min_withdraw: 100, withdraw_fee: 0, max_rounds: 1,
  }, T);
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Umpan', message: 'Halo {nama} apa kabar hari ini', targets: '081266600001,Rina\n081266600002,Dodi\n081266600003,Wati' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);

  // Kampanye sistem tidak tampil di daftar admin dan tidak bisa diubah.
  const list = (await call('GET', '/api/admin/campaigns', null, T)).body.items;
  assert.ok(!list.some((c) => c.status === 'system'));
  const sysId = (await pool.query(`select id from campaigns where status = 'system'`)).rows[0].id;
  assert.equal((await call('POST', `/api/admin/campaigns/${sysId}/status`, { status: 'running' }, T)).status >= 400, true);

  // Nomor pantau belum tersambung: tidak ada tugas pancingan.
  const reg = await call('POST', '/api/auth/register', { username: 'curang', password: 'rahasia1' });
  const tok = reg.body.token;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700001', verified: true }, tok);
  const seedId = (await pool.query(`insert into seed_numbers (label, phone, status) values ('Seed A', '6281299900001', 'pairing') returning id`)).rows[0].id;
  const t0 = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.notEqual(t0.phone, '6281299900001');
  await call('POST', `/api/tasks/${t0.id}/release`, null, tok);

  // Tersambung (seperti setelah ditautkan) -> tugas pancingan tersamar sebagai kampanye berjalan.
  await pool.query(`update seed_numbers set status = 'connected', connected_at = now() - interval '2 hours', last_seen_at = now() where id = $1`, [seedId]);
  const seeds0 = (await call('GET', '/api/admin/seeds', null, T)).body;
  assert.equal(seeds0.items[0].live, true);
  await pool.query('update users set last_claim_at = null');
  const t1 = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.equal(t1.phone, '6281299900001');
  assert.equal(t1.campaign_name, 'Umpan');
  assert.match(t1.message, /^Halo (Rina|Dodi|Wati) apa kabar hari ini$/);
  assert.equal((await call('POST', `/api/tasks/${t1.id}/report`, { status: 'delivered' }, tok)).body.rewarded, 0); // tugas pantau tanpa reward
  const hist = (await call('GET', '/api/history', null, tok)).body.items;
  assert.equal(hist.find((h) => h.id === t1.id).campaign_name, 'Umpan');

  // Pesan tidak pernah masuk ke nomor pantau -> lewat batas waktu: kecurangan, penarikan ditahan.
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t1.id]);
  await bacaSemua(reg.body.user.id);
  assert.ok(await checkSeeds() >= 1);
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t1.id])).rows[0].seed_verdict, 'missing');
  const me = (await call('GET', '/api/me', null, tok)).body;
  assert.equal(me.wd_hold, true);
  const dana = (await call('GET', '/api/payout/providers', null, tok)).body.items.find((p) => p.name === 'Jenius');
  await call('PUT', '/api/payout/account', { provider_id: dana.id, account_number: '1234567890', account_name: 'Curang' }, tok);
  const wd = await call('POST', '/api/withdrawals', { amount: 100 }, tok);
  assert.equal(wd.status, 403, JSON.stringify(wd.body));
  const fraud = (await call('GET', '/api/admin/fraud', null, T)).body.items;
  assert.equal(fraud[0].username, 'curang');
  assert.equal(fraud[0].kind, 'missing');

  // Blaster jujur: pesan benar-benar masuk (nomor pengirim terlihat) -> ok.
  const jujur = await call('POST', '/api/auth/register', { username: 'jujur', password: 'rahasia1' });
  await call('PUT', '/api/me/wa', { wa_phone: '081277700002', verified: true }, jujur.body.token);
  const t2 = (await call('POST', '/api/tasks/claim', null, jujur.body.token)).body.task;
  assert.equal(t2.phone, '6281299900001');
  await call('POST', `/api/tasks/${t2.id}/report`, { status: 'delivered' }, jujur.body.token);
  await wa.onMessages(seedId, {}, [
    { key: { id: 'M1', remoteJid: '123456789@lid', remoteJidAlt: '6281277700002@s.whatsapp.net' }, message: { conversation: t2.message }, messageTimestamp: Math.floor(Date.now() / 1000) },
    { key: { id: 'M1', remoteJid: '123456789@lid', remoteJidAlt: '6281277700002@s.whatsapp.net' }, message: { conversation: t2.message } }, // duplikat
    { key: { id: 'M2', remoteJid: '6281299900001@s.whatsapp.net', fromMe: true }, message: { conversation: 'diri sendiri' } },
    { key: { id: 'M3', remoteJid: '1203630@g.us' }, message: { conversation: 'grup' } },
    { key: { id: 'M4', remoteJid: '6281277700009@s.whatsapp.net' }, message: { protocolMessage: { type: 0 } } },
  ]);
  const rec = (await pool.query('select sender_phone, body from seed_receipts where seed_id = $1', [seedId])).rows;
  assert.equal(rec.length, 1);
  assert.equal(rec[0].sender_phone, '6281277700002');
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t2.id]);
  await pool.query(`update seed_receipts set received_at = now() - interval '39 minutes'`);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t2.id])).rows[0].seed_verdict, 'ok');
  assert.equal((await call('GET', '/api/me', null, jujur.body.token)).body.wd_hold, false);
  assert.equal((await call('GET', `/api/admin/seeds/${seedId}/receipts`, null, T)).body.items.length, 1);

  // Nomor pengirim disembunyikan (LID saja) -> dicocokkan lewat isi teks.
  const lid = await call('POST', '/api/auth/register', { username: 'lidonly', password: 'rahasia1' });
  await call('PUT', '/api/me/wa', { wa_phone: '081277700004', verified: true }, lid.body.token);
  const t4 = (await call('POST', '/api/tasks/claim', null, lid.body.token)).body.task;
  assert.equal(t4.phone, '6281299900001');
  await call('POST', `/api/tasks/${t4.id}/report`, { status: 'sent' }, lid.body.token);
  await wa.onMessages(seedId, { signalRepository: { lidMapping: { getPNForLID: async () => null } } }, [
    { key: { id: 'M5', remoteJid: '999@lid' }, message: { ephemeralMessage: { message: { extendedTextMessage: { text: t4.message } } } } },
  ]);
  // Tugas pantau lain (teks sama) sudah lama selesai: tidak ada kembaran di waktu yang sama.
  await pool.query(`update targets set claimed_at = now() - interval '3 hours' where seed_id is not null and seed_verdict is not null`);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t4.id]);
  await pool.query(`update seed_receipts set received_at = now() - interval '39 minutes' where target_id is null`);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t4.id])).rows[0].seed_verdict, 'ok');

  // Lapor "dibaca" ke nomor pantau = palsu (nomor pantau tidak pernah membuka chat).
  const baca = await call('POST', '/api/auth/register', { username: 'bacapalsu', password: 'rahasia1' });
  await call('PUT', '/api/me/wa', { wa_phone: '081277700003', verified: true }, baca.body.token);
  const t3 = (await call('POST', '/api/tasks/claim', null, baca.body.token)).body.task;
  assert.equal(t3.phone, '6281299900001');
  await call('POST', `/api/tasks/${t3.id}/report`, { status: 'read' }, baca.body.token);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t3.id]);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t3.id])).rows[0].seed_verdict, 'fake_read');

  // Nomor pantau terputus: penilaian menunggu (pesan masih antre di WhatsApp).
  const t5u = await call('POST', '/api/auth/register', { username: 'tunggu', password: 'rahasia1' });
  await call('PUT', '/api/me/wa', { wa_phone: '081277700005', verified: true }, t5u.body.token);
  const t5 = (await call('POST', '/api/tasks/claim', null, t5u.body.token)).body.task;
  await call('POST', `/api/tasks/${t5.id}/report`, { status: 'sent' }, t5u.body.token);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t5.id]);
  await pool.query(`update seed_numbers set status = 'disconnected' where id = $1`, [seedId]);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t5.id])).rows[0].seed_verdict, null);
  await pool.query(`update seed_numbers set status = 'connected' where id = $1`, [seedId]);
  // Centang 1 yang tidak masuk (nomor pengirim dibatasi WhatsApp) bukan bukti curang.
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t5.id])).rows[0].seed_verdict, 'unverified');
  assert.equal((await call('GET', '/api/me', null, t5u.body.token)).body.wd_hold, false);

  // Admin menyelesaikan & melepas tahanan.
  await call('POST', `/api/admin/fraud/user/${reg.body.user.id}/resolve`, { release: true }, T);
  assert.equal((await call('GET', '/api/me', null, tok)).body.wd_hold, false);
  const seeds = (await call('GET', '/api/admin/seeds', null, T)).body;
  assert.equal(seeds.items[0].fraud, 1); // satu dibatalkan admin (salah deteksi)
  assert.equal(seeds.items[0].ok, 2);
  assert.equal(seeds.settings.seed_rate, 1);

  // Nonaktifkan nomor pantau -> tidak dipakai lagi.
  await call('PATCH', `/api/admin/seeds/${seedId}`, { active: false }, T);
  await pool.query('update users set last_claim_at = null');
  const t6 = (await call('POST', '/api/tasks/claim', null, t5u.body.token)).body.task;
  assert.ok(!t6 || t6.phone !== '6281299900001');
  if (t6) await call('POST', `/api/tasks/${t6.id}/release`, null, t5u.body.token);

  // Auto blacklist tanpa nomor pantau: 20 pesan terakhir 100% dibaca -> blacklist; 19/20 dibaca -> aman.
  let seq = 0;
  const mkSends = async (name, statuses) => {
    seq++;
    const u = (await call('POST', '/api/auth/register', { username: name, password: 'rahasia1' })).body;
    await pool.query('update users set last_claim_at = now() where id = $1', [u.user.id]);
    for (const [i, st] of statuses.entries()) {
      await pool.query(
        `insert into targets (campaign_id, phone, status, claimed_by, claimed_at, sent_at)
         values ($1, $2, $3, $4, now() - make_interval(mins => $5::int), now() - make_interval(mins => $5::int))`,
        [camp.id, `628139${seq}${String(i).padStart(6, '0')}`, st, u.user.id, i + 1],
      );
    }
    return u;
  };
  const licik = await mkSends('bacasemua', Array(20).fill('read'));
  const jujurBiru = await mkSends('bacahampir', [...Array(19).fill('read'), 'delivered']);
  // Pesan lama tidak dibaca, tapi 20 terakhir semuanya dibaca: tetap tertangkap.
  const licik2 = await mkSends('bacabaru', [...Array(20).fill('read'), 'sent', 'delivered']);
  assert.equal(await checkPatterns(), 2);
  assert.equal(await checkPatterns(), 0); // tidak menumpuk
  const st = async (u) => (await pool.query('select active, wd_hold, blacklist_reason from users where id = $1', [u.user.id])).rows[0];
  const a1 = await st(licik);
  assert.equal(a1.active, false);
  assert.equal(a1.wd_hold, true);
  assert.match(a1.blacklist_reason, /20 pesan terakhir 100% dibaca · akun baru/);
  assert.equal((await st(licik2)).active, false);
  assert.equal((await st(jujurBiru)).active, true);
  const fr = (await call('GET', `/api/admin/fraud?user=${licik.user.id}`, null, T)).body.items[0];
  assert.equal(fr.kind, 'read_all');
  // Salah deteksi: dipulihkan, dan 20 pesan yang sama tidak menangkapnya lagi.
  await call('POST', `/api/admin/fraud/user/${licik.user.id}/resolve`, { release: true }, T);
  assert.equal((await st(licik)).active, true);
  assert.equal(await checkPatterns(), 0);
  // Hanya akun baru: akun lama dengan 100% dibaca tidak ditangkap.
  await call('PUT', '/api/admin/settings', { read_all_scope: 'new' }, T);
  const lama = await mkSends('bacalama', Array(20).fill('read'));
  await pool.query(`update users set created_at = now() - interval '3 days' where id = $1`, [lama.user.id]);
  assert.equal(await checkPatterns(), 0);
  await call('PUT', '/api/admin/settings', { read_all_scope: 'all' }, T);
  assert.equal(await checkPatterns(), 1);
  assert.equal((await st(lama)).active, false);
});

test('sidik perangkat: WhatsApp modifikasi terdeteksi & bisa ditolak', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const reg = await call('POST', '/api/auth/register', { username: 'pakaigb', password: 'rahasia1' });
  const hdr = (cert) => ({
    'content-type': 'application/json', authorization: `Bearer ${reg.body.token}`,
    'x-app-build': '200', 'x-app-sig': 'a'.repeat(64), 'x-app-pkg': 'com.mnwspro.manual',
    'x-wa': `com.whatsapp|2.25.1.1|${cert}`, 'x-acc': 'com.auto.clicker', 'x-dev': 'Xiaomi Redmi 9|30',
  });
  const claim = (cert) => fetch(`${base}/api/tasks/claim`, { method: 'POST', headers: hdr(cert) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const gb = 'b'.repeat(64);
  assert.notEqual((await claim(gb)).status, 403);
  await new Promise((r) => setTimeout(r, 100));
  const d = (await call('GET', `/api/admin/users/${reg.body.user.id}`, null, T)).body.device;
  assert.equal(d.wa_official, false);
  assert.deepEqual(d.acc, ['com.auto.clicker']);
  assert.equal(d.model, 'Xiaomi Redmi 9');
  const sum = (await call('GET', '/api/admin/devices', null, T)).body;
  assert.ok(sum.wa.some((g) => g.key === gb && g.official === false));
  await call('PUT', '/api/admin/settings', { block_unofficial_wa: true }, T);
  const blocked = await claim(gb);
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /WhatsApp resmi/);
  assert.notEqual((await claim('3987d043d10aefaf5a8710b3671418fe57e0e19b653c9df82558feb5ffce5d44')).status, 403);
  await call('PUT', '/api/admin/settings', { wa_extra_certs: [gb] }, T);
  assert.notEqual((await claim(gb)).status, 403);
  await call('PUT', '/api/admin/settings', { block_unofficial_wa: false, wa_extra_certs: [] }, T);
});

test('nomor pantau: akun + nomor WA yang sudah 2x terbukti jujur tidak dikirimi lagi; ganti nomor = dicek lagi', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 2, seed_trust_days: 7, block_unofficial_wa: false }, T);
  await pool.query(`update seed_numbers set active = false`);
  const ids = [];
  for (const p of ['6281299900101', '6281299900102', '6281299900103']) {
    ids.push((await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('T', $1, 'connected', now() - interval '2 hours', now()) returning id`, [p])).rows[0].id);
  }
  const seedPhones = ['6281299900101', '6281299900102', '6281299900103'];
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Percaya', message: 'Halo {nama} promo spesial minggu ini', targets: '081266700001,A\n081266700002,B\n081266700003,C\n081266700004,D' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const u = await call('POST', '/api/auth/register', { username: 'jujurbanget', password: 'rahasia1' });
  const tok = u.body.token;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700077', verified: true }, tok);
  const honest = async () => {
    await pool.query('update users set last_claim_at = null');
    const t = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
    return t;
  };
  for (let i = 0; i < 2; i++) {
    const t = await honest();
    assert.ok(seedPhones.includes(t.phone), `tugas ${i + 1} harus ke nomor pantau`);
    await call('POST', `/api/tasks/${t.id}/report`, { status: 'delivered' }, tok);
    const sid = (await pool.query('select seed_id from targets where id = $1', [t.id])).rows[0].seed_id;
    await pool.query(`insert into seed_receipts (seed_id, sender_phone, body, received_at) values ($1, '6281277700077', $2, now() - interval '39 minutes')`, [sid, t.message]);
    await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t.id]);
    await checkSeeds();
    assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t.id])).rows[0].seed_verdict, 'ok');
  }
  // Sudah 2x terbukti: tugas berikutnya tugas biasa walau masih ada nomor pantau yang belum dikirimi.
  const t3 = await honest();
  assert.ok(!seedPhones.includes(t3.phone), t3.phone);
  await call('POST', `/api/tasks/${t3.id}/release`, null, tok);
  // Ganti nomor WA -> dicek lagi.
  await call('PUT', '/api/me/wa', { wa_phone: '081277700078', verified: true }, tok);
  const t4 = await honest();
  assert.ok(seedPhones.includes(t4.phone));
  await call('POST', `/api/tasks/${t4.id}/release`, null, tok);
  await pool.query('update seed_numbers set active = false where id = any($1)', [ids]);
});

test('tertangkap curang: nomor kampanye kembali ke antrean & reward ditarik', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_window_minutes: 30, seed_action: 'hold', seed_fail_threshold: 1, fraud_revert: true, fraud_revert_days: 7, reward_on: 'sent', reward_per_message: 100, reward_per_message_text: 100 }, T);
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Balik', message: 'Halo {nama} ada promo baru hari ini', targets: '081266800001,A\n081266800002,B\n081266800003,C' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const u = await call('POST', '/api/auth/register', { username: 'palsubiru', password: 'rahasia1' });
  const tok = u.body.token;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700099', verified: true }, tok);
  const done = [];
  for (let i = 0; i < 2; i++) {
    await pool.query('update users set last_claim_at = null');
    const t = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
    assert.equal((await call('POST', `/api/tasks/${t.id}/report`, { status: 'read' }, tok)).body.rewarded, 100);
    done.push(t.id);
  }
  assert.equal(Number((await call('GET', '/api/me', null, tok)).body.balance), 200);
  // Tugas nomor pantau -> lapor dibaca -> tertangkap.
  const seedId = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('R', '6281299900201', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  await call('PUT', '/api/admin/settings', { seed_rate: 1 }, T);
  await pool.query('update users set last_claim_at = null');
  const ts = (await call('POST', '/api/tasks/claim', null, tok)).body.task;
  assert.equal(ts.phone, '6281299900201');
  await call('POST', `/api/tasks/${ts.id}/report`, { status: 'read' }, tok);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [ts.id]);
  await bacaSemua(u.body.user.id);
  await checkSeeds();
  const back = (await pool.query('select status, claimed_by, excluded_users from targets where id = any($1)', [done])).rows;
  assert.ok(back.every((r) => r.status === 'pending' && r.claimed_by === null && r.excluded_users.map(Number).includes(Number(u.body.user.id))), JSON.stringify(back));
  const me = (await call('GET', '/api/me', null, tok)).body;
  assert.equal(Number(me.balance), 0); // tugas pantau tanpa reward
  assert.equal(me.wd_hold, true);
  const f = (await call('GET', '/api/admin/fraud', null, T)).body.items.find((x) => x.username === 'palsubiru');
  assert.match(f.detail, /2 nomor dikembalikan ke kampanye, reward Rp200 ditarik/);
  // Detail untuk analisa: riwayat tetap terlihat walau nomornya sudah dikembalikan.
  const det = (await call('GET', `/api/admin/users/${u.body.user.id}`, null, T)).body;
  assert.equal(Number(det.stats.cancelled), 2);
  assert.equal(Number(det.stats.read), 23); // 20 isian + 2 dibatalkan (lapor dibaca) + 1 tugas pantau
  assert.equal(det.sends.filter((x) => x.cancelled).length, 2);
  assert.ok(det.sends.some((x) => x.seed && x.seed_verdict === 'fake_read'));
  assert.equal(det.seed_checks[0].seed_verdict, 'fake_read');
  assert.equal(det.seed_checks[0].received, false);
  assert.equal(det.frauds[0].kind, 'fake_read');
  assert.equal(det.senders[0].sender_phone, '6281277700099');
  assert.equal(det.senders[0].n, 3);
  // Salah deteksi: dipulihkan seperti semula (reward kembali, blacklist & tahanan dibuka).
  await pool.query(`update users set active = false, blacklist_reason = 'curang' where id = $1`, [u.body.user.id]);
  await call('POST', `/api/admin/fraud/user/${u.body.user.id}/resolve`, { release: true }, T);
  const restored = (await call('GET', `/api/admin/users/${u.body.user.id}`, null, T)).body;
  assert.equal(Number(restored.balance.balance), 200);
  assert.equal(restored.user.active, true);
  assert.equal(restored.balance.wd_hold, false);
  assert.equal(restored.seed_checks[0].seed_verdict, 'cleared');
  // Dikembalikan lagi ke keadaan tertangkap agar langkah berikutnya tetap sama.
  await pool.query(`delete from reward_ledger where user_id = $1 and kind = 'adjust'`, [u.body.user.id]);
  await pool.query(`update users set wd_hold = true where id = $1`, [u.body.user.id]);
  // Blaster lain mengirim ulang nomor itu; blaster curang tidak pernah mendapatkannya lagi.
  await call('PUT', '/api/admin/settings', { seed_rate: 0 }, T);
  await pool.query('update users set last_claim_at = null');
  const again = (await call('POST', '/api/tasks/claim', null, tok)).body;
  assert.ok(!again.task || !done.includes(again.task.id));
  if (again.task) await call('POST', `/api/tasks/${again.task.id}/release`, null, tok);
  const other = await call('POST', '/api/auth/register', { username: 'pengganti', password: 'rahasia1' });
  await call('PUT', '/api/me/wa', { wa_phone: '081277700098', verified: true }, other.body.token);
  const got = (await call('POST', '/api/tasks/claim', null, other.body.token)).body.task;
  assert.ok(got);
  await pool.query('update seed_numbers set active = false where id = $1', [seedId]);
});

test('hapus nomor pantau yang sudah punya riwayat tugas: tersembunyi, riwayat tetap', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const seed = (await pool.query(`select seed_id as id, count(*)::int as n from targets where seed_id is not null group by seed_id order by n desc limit 1`)).rows[0];
  assert.ok(seed.n >= 2);
  const phone = (await pool.query('select phone from seed_numbers where id = $1', [seed.id])).rows[0].phone;
  const del = await call('DELETE', `/api/admin/seeds/${seed.id}`, null, T);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.ok(!(await call('GET', '/api/admin/seeds', null, T)).body.items.some((x) => Number(x.id) === Number(seed.id)));
  assert.equal((await pool.query('select count(*)::int as n from targets where seed_id = $1', [seed.id])).rows[0].n, seed.n);
  // Nomor yang sama boleh ditautkan lagi sebagai nomor pantau baru.
  await pool.query(`insert into seed_numbers (label, phone, status) values ('Lagi', $1, 'connected')`, [phone]);
  assert.equal((await call('DELETE', `/api/admin/seeds/${seed.id}`, null, T)).status, 404);
});

test('menu Nomor Pantau: admin biasa boleh mengelola nomor & melihat kecurangan; pengaturan & tindak lanjut khusus super admin', { skip }, async () => {
  const adm = (await call('POST', '/api/auth/login', { username: 'adm1', password: 'rahasia1' })).body.token;
  const r = await call('GET', '/api/admin/seeds', null, adm);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body.settings), ['seed_enabled', 'seed_rate', 'seed_dummy', 'seed_dummy_pool']);
  assert.equal((await call('GET', '/api/admin/fraud', null, adm)).status, 200);
  assert.equal((await call('POST', '/api/admin/fraud/user/1/resolve', { release: true }, adm)).status, 403);
  assert.equal((await call('GET', '/api/admin/devices', null, adm)).status, 403);
  const id = r.body.items[0]?.id;
  if (id) assert.equal((await call('PATCH', `/api/admin/seeds/${id}`, { label: 'Ubah admin' }, adm)).status, 200);
});

test('akun baru wajib menautkan Telegram; satu akun Telegram hanya untuk satu akun', { skip }, async () => {
  const { _test: tg } = await import('../src/telegram.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const token = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  assert.equal((await call('PUT', '/api/admin/settings', { require_telegram: true, telegram_bot_token: token }, T)).status, 200);
  const link = async (userId, code, tgId) => {
    await pool.query(`insert into telegram_links (user_id, link_code, code_expires_at) values ($1, $2, now() + interval '15 minutes')
      on conflict (user_id) do update set link_code = excluded.link_code, code_expires_at = excluded.code_expires_at, link_error = null`, [userId, code]);
    await tg.handleUpdate(token, { message: { text: `/start ${code}`, from: { id: tgId, username: `tg${tgId}` }, chat: { id: tgId } } });
  };
  const a = await call('POST', '/api/auth/register', { username: 'tgsatu', password: 'rahasia1' });
  assert.equal((await call('GET', '/api/me', null, a.body.token)).body.telegram_required, true);
  const blocked = await call('POST', '/api/tasks/claim', null, a.body.token);
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /Telegram/);
  await link(a.body.user.id, 'kodeSatu01', 7770001);
  assert.equal((await call('GET', '/api/me', null, a.body.token)).body.telegram_required, false);
  assert.notEqual((await call('POST', '/api/tasks/claim', null, a.body.token)).status, 403);

  // Akun kedua memakai Telegram yang sama -> ditolak, diberi info.
  const b = await call('POST', '/api/auth/register', { username: 'tgdua', password: 'rahasia1' });
  await link(b.body.user.id, 'kodeDua002', 7770001);
  const st = (await call('GET', '/api/telegram', null, b.body.token)).body;
  assert.equal(st.connected, false);
  assert.equal(st.error, 'taken');
  assert.equal((await call('POST', '/api/tasks/claim', null, b.body.token)).status, 403);
  // Telegram lain -> berhasil.
  await link(b.body.user.id, 'kodeDua003', 7770002);
  assert.equal((await call('GET', '/api/telegram', null, b.body.token)).body.connected, true);
  assert.equal((await call('GET', '/api/me', null, b.body.token)).body.telegram_required, false);

  // Akun lama (sebelum aturan) tidak wajib.
  const old = (await pool.query(`select id from users where username = 'budi'`)).rows[0];
  assert.equal((await pool.query('select tg_required from users where id = $1', [old.id])).rows[0].tg_required, false);
  await call('PUT', '/api/admin/settings', { require_telegram: false, telegram_bot_token: '' }, T);
});

test('nomor pantau: pasti muncul tiap N tugas (juga mode batch); selalu dilepas = terdeteksi menghindari', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 3, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'hold', seed_fail_threshold: 1, block_unofficial_wa: false }, T);
  const phones = ['6281299900301', '6281299900302', '6281299900303', '6281299900304'];
  const ids = [];
  for (const p of phones) {
    ids.push((await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('N', $1, 'connected', now() - interval '2 hours', now()) returning id`, [p])).rows[0].id);
  }
  const targets = Array.from({ length: 30 }, (_, i) => `0812669${String(i).padStart(5, '0')},X`).join('\n');
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'TiapN', message: 'Halo {nama} promo spesial hari ini', targets }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const tok = (await call('POST', '/api/auth/register', { username: 'penghindar', password: 'rahasia1' })).body.token;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700055', verified: true }, tok);
  const rnd = Math.random;
  Math.random = () => 0.999; // tanpa keberuntungan acak: hanya jaminan tiap N
  try {
    const claim = async () => { await pool.query('update users set last_claim_at = null'); return (await call('POST', '/api/tasks/claim', null, tok)).body.task; };
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 3; i++) {
        const t = await claim();
        assert.ok(!phones.includes(t.phone), `tugas biasa ${i + 1}`);
        await call('POST', `/api/tasks/${t.id}/report`, { status: 'sent' }, tok);
      }
      const s = await claim();
      assert.ok(phones.includes(s.phone), `tugas ke-4 harus nomor pantau (ronde ${round + 1})`);
      assert.equal(s.campaign_name, 'TiapN');
      await call('POST', `/api/tasks/${s.id}/release`, null, tok);
    }
    // Mode batch: 3 tugas biasa + 1 pantau diselipkan.
    await pool.query(`update users set send_mode = 'batch', last_claim_at = null where username = 'penghindar'`);
    const b = (await call('POST', '/api/tasks/claim-batch', { n: 10 }, tok)).body.tasks;
    const inBatch = b.filter((t) => phones.includes(t.phone));
    assert.equal(inBatch.length, 1);
    assert.equal(inBatch[0].campaign_name, 'TiapN');
    for (const t of b) await call('POST', `/api/tasks/${t.id}/release`, null, tok);
  } finally {
    Math.random = rnd;
  }
  await bacaSemua((await pool.query(`select id from users where username = 'penghindar'`)).rows[0].id);
  await checkSeeds();
  const f = (await call('GET', '/api/admin/fraud', null, T)).body.items.filter((x) => x.username === 'penghindar');
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.equal(f[0].kind, 'seed_skip');
  // Dugaan, bukan bukti: akun tidak dinonaktifkan.
  assert.equal((await pool.query(`select active from users where username = 'penghindar'`)).rows[0].active, true);
  await checkSeeds();
  assert.equal((await call('GET', '/api/admin/fraud', null, T)).body.items.filter((x) => x.username === 'penghindar').length, 1);
  await pool.query('update seed_numbers set active = false where id = any($1)', [ids]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2 }, T);
});

test('nomor WA unik per akun; data lama dengan nomor WA sama: verifikasi memindah nomor; berbagi nomor ikut tertangkap', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'hold', seed_fail_threshold: 1, fraud_revert: false }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('K', '6281299900401', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Kembar', message: 'Halo {nama} promo spesial hari ini', targets: '081266990001,A\n081266990002,B' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const a = (await call('POST', '/api/auth/register', { username: 'kembar_a', password: 'rahasia1' })).body;
  const b = (await call('POST', '/api/auth/register', { username: 'kembar_b', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700044', verified: true }, a.token);
  // 1 nomor = 1 akun, tapi boleh pindah perangkat/akun: verifikasi di akun B memindahkan nomor dari A ke B.
  const dup = await call('PUT', '/api/me/wa', { wa_phone: '081277700044', verified: true }, b.token);
  assert.equal(dup.status, 200);
  assert.ok(dup.body.wa_phone_verified_at);
  assert.equal((await call('GET', '/api/me', null, a.token)).body.user.wa_phone, null);
  // Data lama / berbagi nomor (dua akun punya nomor sama terverifikasi sekaligus): dipakai untuk uji deteksi curang.
  await pool.query(`update users set wa_phone = '6281277700044', wa_phone_verified_at = now() where id = any($1)`, [[a.user.id, b.user.id]]);
  const meB = (await call('GET', '/api/me', null, b.token)).body.user;
  assert.equal(meB.wa_phone_taken, true);
  assert.equal((await call('GET', '/api/me', null, a.token)).body.user.wa_phone_taken, false);
  await pool.query('update users set last_claim_at = null');
  // Akun yang lebih baru tidak bisa blast sampai mengganti nomor WA.
  const blocked = await call('POST', '/api/tasks/claim', null, b.token);
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /sudah dipakai akun APRO BC lain/);
  const ta = (await call('POST', '/api/tasks/claim', null, a.token)).body.task;
  assert.equal(ta.phone, '6281299900401');
  await call('POST', `/api/tasks/${ta.id}/report`, { status: 'read' }, a.token);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [ta.id]);
  await bacaSemua(a.user.id);
  await bacaSemua(b.user.id);
  await checkSeeds();
  const fb = (await call('GET', '/api/admin/fraud', null, T)).body.items.find((x) => x.username === 'kembar_b');
  assert.ok(fb, 'akun kedua ikut tercatat');
  assert.match(fb.detail, /Nomor WA \+6281277700044 yang sama dipakai akun kembar_a/);
  assert.equal((await pool.query(`select wd_hold from users where username = 'kembar_b'`)).rows[0].wd_hold, true);
  const det = (await call('GET', `/api/admin/users/${b.user.id}`, null, T)).body;
  assert.deepEqual(det.wa_shared_with, ['kembar_a']);
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, fraud_revert: true }, T);
});

test('daftar curang: halaman 20 baris, terbaru di atas', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const u = (await call('POST', '/api/auth/register', { username: 'halamancurang', password: 'rahasia1' })).body.user;
  for (let i = 0; i < 25; i++) {
    await pool.query(`insert into fraud_events (user_id, kind, detail, created_at) values ($1, 'fake_read', $2, now() - make_interval(mins => $3::int))`, [u.id, `ev${i}`, 25 - i]);
  }
  const p1 = (await call('GET', `/api/admin/fraud?size=20&page=1&user=${u.id}`, null, T)).body;
  assert.equal(p1.total, 25);
  assert.equal(p1.items.length, 20);
  assert.equal(p1.items[0].detail, 'ev24');
  const p2 = (await call('GET', `/api/admin/fraud?size=20&page=2&user=${u.id}`, null, T)).body;
  assert.equal(p2.items.length, 5);
  assert.equal(p2.items[4].detail, 'ev0');
  await pool.query('update fraud_events set resolved_at = now() where user_id = $1', [u.id]);
});

test('nomor pantau mode Batch: pesan yang terkirim di awal batch tetap cocok; STOP batch bukan menghindar', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'block', seed_fail_threshold: 1, fraud_revert: true }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('BW', '6281299900901', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const sid2 = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('BW2', '6281299900902', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const sid3 = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('BW3', '6281299900903', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const targets = Array.from({ length: 150 }, (_, i) => `0812655${String(i).padStart(5, '0')},X`).join('\n');
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'BatchJendela', message: 'Halo {nama} promo batch hari ini', targets }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const r = (await call('POST', '/api/auth/register', { username: 'batchjujur', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700096', verified: true }, r.token);
  await pool.query(`update users set send_mode = 'batch', last_claim_at = null where id = $1`, [r.user.id]);
  const b = (await call('POST', '/api/tasks/claim-batch', { n: 50 }, r.token)).body.tasks;
  const seed = b.find((t) => t.phone.startsWith('62812999009'));
  assert.ok(seed, 'batch berisi nomor pantau');
  // Pesan terkirim 1 menit setelah batch diambil (jauh sebelum claimed_at batch = +10 menit).
  await pool.query(`insert into seed_receipts (seed_id, sender_phone, body, received_at)
    select seed_id, '6281277700096', $2, now() - interval '49 minutes' from targets where id = $1`, [seed.id, seed.message]);
  for (const t of b) await call('POST', `/api/tasks/${t.id}/report`, { status: 'delivered' }, r.token);
  await pool.query(`update targets set claimed_at = claimed_at - interval '50 minutes', created_at = created_at - interval '50 minutes' where id = $1`, [seed.id]);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [seed.id])).rows[0].seed_verdict, 'ok');
  assert.equal((await call('GET', `/api/admin/fraud?user=${r.user.id}`, null, T)).body.items.length, 0);
  // STOP dua kali di mode Batch sebelum mengirim: semua dilepas (nomor pantau ikut) -> bukan menghindar.
  for (let i = 0; i < 2; i++) {
    await pool.query('update users set last_claim_at = null where id = $1', [r.user.id]);
    const bb = (await call('POST', '/api/tasks/claim-batch', { n: 10 }, r.token)).body.tasks;
    assert.ok(bb.some((t) => t.phone.startsWith('62812999009')), `batch ${i + 1} berisi nomor pantau`);
    for (const t of bb) await call('POST', `/api/tasks/${t.id}/release`, null, r.token);
  }
  await checkSeeds();
  assert.equal((await call('GET', `/api/admin/fraud?user=${r.user.id}`, null, T)).body.items.length, 0);
  const u = (await pool.query('select active, wd_hold from users where id = $1', [r.user.id])).rows[0];
  assert.equal(u.active, true);
  assert.equal(u.wd_hold, false);
  await pool.query('update seed_numbers set active = false where id = any($1)', [[sid, sid2, sid3]]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, seed_action: 'hold' }, T);
});

test('nomor pantau: tanpa reward; bisa dinonaktifkan lewat toggle', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_enabled: true, seed_rate: 1, seed_trust_after: 0, reward_on: 'sent' }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('RW', '6281299900951', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'TanpaReward', message: 'Halo {nama} promo hari ini', targets: '081266440001,A\n081266440002,B' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const r = (await call('POST', '/api/auth/register', { username: 'pantaunorw', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700097', verified: true }, r.token);
  await pool.query('update users set last_claim_at = null');
  const t = (await call('POST', '/api/tasks/claim', null, r.token)).body.task;
  assert.equal(t.phone, '6281299900951');
  const rep = (await call('POST', `/api/tasks/${t.id}/report`, { status: 'delivered' }, r.token)).body;
  assert.equal(rep.rewarded, 0);
  assert.equal((await pool.query('select count(*)::int as n from reward_ledger where target_id = $1', [t.id])).rows[0].n, 0);
  // Toggle mati: tidak ada tugas pantau lagi.
  await call('PUT', '/api/admin/settings', { seed_enabled: false }, T);
  assert.equal((await call('GET', '/api/admin/seeds', null, T)).body.settings.seed_enabled, false);
  await pool.query(`update seed_numbers set connected_at = now() - interval '2 hours' where id = $1`, [sid]);
  await pool.query('update users set last_claim_at = null');
  const t2 = (await call('POST', '/api/tasks/claim', null, r.token)).body.task;
  assert.ok(!t2.phone.startsWith('62812999009'), 'bukan nomor pantau');
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_enabled: true, seed_rate: 0, seed_trust_after: 2 }, T);
});

test('nomor pantau: lapor dibaca tapi pesan benar-benar masuk = bukan curang (read_mismatch)', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'block', seed_fail_threshold: 1, fraud_revert: true }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('M', '6281299900501', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'SalahBaca', message: 'Halo {nama} promo spesial hari ini', targets: '081266880001,A' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const r = (await call('POST', '/api/auth/register', { username: 'salahbaca', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700033', verified: true }, r.token);
  await pool.query('update users set last_claim_at = null');
  const t = (await call('POST', '/api/tasks/claim', null, r.token)).body.task;
  assert.equal(t.phone, '6281299900501');
  await call('POST', `/api/tasks/${t.id}/report`, { status: 'read' }, r.token);
  await pool.query(`insert into seed_receipts (seed_id, sender_phone, body, received_at) values ($1, '6281277700033', $2, now() - interval '39 minutes')`, [sid, t.message]);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t.id]);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t.id])).rows[0].seed_verdict, 'read_mismatch');
  assert.equal((await call('GET', `/api/admin/fraud?user=${r.user.id}`, null, T)).body.items.length, 0);
  const u = (await pool.query('select active, wd_hold from users where id = $1', [r.user.id])).rows[0];
  assert.equal(u.active, true);
  assert.equal(u.wd_hold, false);
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, seed_action: 'hold' }, T);
});

test('syarat mutlak tangkap: 20 pesan terakhir harus 100% dibaca', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'block', seed_fail_threshold: 1, fraud_revert: true }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('G', '6281299909951', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Gerbang', message: 'Halo {nama} promo spesial hari ini', targets: '081266870001,A' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const run = async (name, wa, fill) => {
    const r = (await call('POST', '/api/auth/register', { username: name, password: 'rahasia1' })).body;
    await call('PUT', '/api/me/wa', { wa_phone: wa, verified: true }, r.token);
    await fill(r.user.id);
    await pool.query('update users set last_claim_at = null');
    const t = (await call('POST', '/api/tasks/claim', null, r.token)).body.task;
    assert.equal(t.phone, '6281299909951');
    await call('POST', `/api/tasks/${t.id}/report`, { status: 'read' }, r.token); // lapor dibaca, pesan tidak masuk
    await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t.id]);
    await checkSeeds();
    assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t.id])).rows[0].seed_verdict, 'fake_read');
    return { r, u: (await pool.query('select active, wd_hold from users where id = $1', [r.user.id])).rows[0],
      f: (await pool.query('select kind from fraud_events where user_id = $1', [r.user.id])).rows };
  };
  // 19 dari 20 pesan terakhir dibaca (1 centang 2): tidak ditangkap dalam kondisi apa pun.
  const aman = await run('gerbang19', '081277700951', async (id) => {
    await bacaSemua(id);
    await pool.query(`update targets set status = 'delivered' where id = (select id from targets where claimed_by = $1 order by id desc limit 1)`, [id]);
  });
  assert.equal(aman.f.length, 0);
  assert.equal(aman.u.active, true);
  assert.equal(aman.u.wd_hold, false);
  // Pesan kurang dari 20: tidak ditangkap.
  const sedikit = await run('gerbangbaru', '081277700952', async () => {});
  assert.equal(sedikit.f.length, 0);
  assert.equal(sedikit.u.wd_hold, false);
  // 20 pesan terakhir 100% dibaca: ditangkap.
  const licik = await run('gerbang20', '081277700953', bacaSemua);
  assert.deepEqual(licik.f.map((x) => x.kind), ['fake_read']);
  assert.equal(licik.u.active, false);
  assert.equal(licik.u.wd_hold, true);
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, seed_action: 'hold' }, T);
});

test('nomor jebakan: nomor acak tidak terdaftar, lapor terkirim = curang, lapor tidak terdaftar = jujur', { skip }, async () => {
  const { checkSeeds, maintainDummies, genDummyPhone } = await import('../src/seeds.js');
  const { _test: wa } = await import('../src/seedwa.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  assert.match(genDummyPhone(), /^628\d{9,10}$/);
  // Tanpa nomor pantau tersambung: tidak bisa dicek, tidak ada nomor jebakan.
  wa.setRegistered(null);
  assert.equal((await maintainDummies()).checker, false);
  const registered = new Set();
  wa.setRegistered(async (list) => new Map(list.map((p) => [p, registered.has(p)])));
  try {
    await call('PUT', '/api/admin/settings', { seed_enabled: true, seed_dummy: true, seed_dummy_pool: 5, seed_rate: 1, seed_trust_after: 0, seed_action: 'block', seed_fail_threshold: 1, fraud_revert: false }, T);
    const fill = (await call('POST', '/api/admin/seeds/dummies/fill', null, T)).body;
    assert.equal(fill.added, 5);
    const list = (await call('GET', '/api/admin/seeds', null, T)).body;
    assert.equal(list.dummy_summary.ready, 5);
    const dl = (await call('GET', '/api/admin/seeds/dummies', null, T)).body.items;
    assert.equal(dl.filter((x) => x.ready).length, 5);
    assert.ok(!list.items.some((x) => dl.some((d) => d.id === x.id)), 'nomor jebakan tidak tampil di daftar nomor pantau');
    // Nomor tambahan admin: dicek dulu; yang ternyata terdaftar tidak dipakai.
    registered.add('6281299977001');
    const add = (await call('POST', '/api/admin/seeds/dummies', { phones: '081299977001\n081299977002' }, T)).body;
    assert.equal(add.added, 2);
    const st = (await pool.query(`select phone, status, active from seed_numbers where phone in ('6281299977001', '6281299977002') order by phone`)).rows;
    assert.deepEqual(st.map((x) => [x.status, x.active]), [['dummy_taken', false], ['dummy_ok', true]]);
    await pool.query(`update seed_numbers set active = false where phone = '6281299977002'`);
    const dummyPhones = new Set((await pool.query(`select phone from seed_numbers where kind = 'dummy' and active`)).rows.map((x) => x.phone));

    const camp = (await call('POST', '/api/admin/campaigns', { name: 'Jebakan', message: 'Halo {nama} promo spesial hari ini', targets: '081266860001,A\n081266860002,B' }, T)).body.campaign;
    await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
    const run = async (name, wa_phone, report, fill = bacaSemua) => {
      const r = (await call('POST', '/api/auth/register', { username: name, password: 'rahasia1' })).body;
      await call('PUT', '/api/me/wa', { wa_phone, verified: true }, r.token);
      await fill(r.user.id);
      await pool.query('update users set last_claim_at = null');
      const t = (await call('POST', '/api/tasks/claim', null, r.token)).body.task;
      assert.ok(dummyPhones.has(t.phone), 'tugas ke nomor jebakan');
      assert.equal(t.campaign_name, 'Jebakan');
      assert.equal((await call('POST', `/api/tasks/${t.id}/report`, { status: report, reason: report === 'invalid' ? 'Nomor telepon tidak terdaftar di WhatsApp.' : undefined }, r.token)).body.rewarded, 0);
      await pool.query(`update targets set claimed_at = now() - interval '5 minutes' where id = $1`, [t.id]);
      await checkSeeds();
      return { r, t, verdict: (await pool.query('select seed_verdict from targets where id = $1', [t.id])).rows[0].seed_verdict,
        u: (await pool.query('select active, wd_hold from users where id = $1', [r.user.id])).rows[0],
        f: (await pool.query('select kind, detail from fraud_events where user_id = $1', [r.user.id])).rows };
    };
    // Jujur: WhatsApp menolak nomor tidak terdaftar.
    const jujur = await run('jebak_jujur', '081277700971', 'invalid');
    assert.equal(jujur.verdict, 'ok');
    assert.equal(jujur.f.length, 0);
    // Curang: lapor centang 2 ke nomor yang tidak terdaftar.
    const curang = await run('jebak_curang', '081277700972', 'delivered');
    assert.equal(curang.verdict, 'fake_sent');
    assert.deepEqual(curang.f.map((x) => x.kind), ['fake_sent']);
    assert.match(curang.f[0].detail, /nomor jebakan \+62/);
    assert.equal(curang.u.active, false);
    // Berdiri sendiri: tetap tertangkap walau 20 pesan terakhir tidak 100% dibaca.
    const tidakSemua = await run('jebak_gerbang', '081277700973', 'sent', async () => {});
    assert.equal(tidakSemua.verdict, 'fake_sent');
    assert.deepEqual(tidakSemua.f.map((x) => x.kind), ['fake_sent']);
    assert.equal(tidakSemua.u.wd_hold, true);
    // Nomor ternyata kini terdaftar saat dicek ulang: bukan curang, nomornya tidak dipakai lagi.
    const r4 = (await call('POST', '/api/auth/register', { username: 'jebak_terdaftar', password: 'rahasia1' })).body;
    await call('PUT', '/api/me/wa', { wa_phone: '081277700974', verified: true }, r4.token);
    await bacaSemua(r4.user.id);
    await pool.query('update users set last_claim_at = null');
    const t4 = (await call('POST', '/api/tasks/claim', null, r4.token)).body.task;
    registered.add(t4.phone);
    await call('POST', `/api/tasks/${t4.id}/report`, { status: 'read' }, r4.token);
    await pool.query(`update targets set claimed_at = now() - interval '5 minutes' where id = $1`, [t4.id]);
    await checkSeeds();
    assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t4.id])).rows[0].seed_verdict, 'unverified');
    assert.equal((await pool.query('select count(*)::int as n from fraud_events where user_id = $1', [r4.user.id])).rows[0].n, 0);
    assert.deepEqual((await pool.query('select status, active from seed_numbers where phone = $1', [t4.phone])).rows[0], { status: 'dummy_taken', active: false });
    const sum = (await call('GET', '/api/admin/seeds', null, T)).body.dummy_summary;
    assert.ok(sum.tasks >= 4 && sum.ok >= 1 && sum.fraud >= 2, JSON.stringify(sum));
    await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  } finally {
    wa.setRegistered(null);
    await pool.query(`update seed_numbers set active = false where kind = 'dummy'`);
    await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, seed_action: 'hold' }, T);
  }
});

test('APK asli (Key Attestation): kunci dari chip HP, permintaan tugas bertanda tangan, selain itu ditolak', { skip }, async () => {
  const crypto = await import('node:crypto');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { _test: at } = await import('../src/attest.js');
  at.noStatusFetch();
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  // DER kecil untuk membuat sertifikat attestation tiruan (seperti buatan chip HP).
  const len = (n) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
  const node = (tag, body) => Buffer.concat([Buffer.from(tag), len(body.length), body]);
  const seq = (...x) => node([0x30], Buffer.concat(x));
  const set = (...x) => node([0x31], Buffer.concat(x));
  const int = (n) => node([0x02], Buffer.from([n]));
  const en = (n) => node([0x0a], Buffer.from([n]));
  const oct = (b) => node([0x04], Buffer.from(b));
  const bool = (v) => node([0x01], Buffer.from([v ? 0xff : 0]));
  const ctx = (tag, inner) => node(tag < 31 ? [0xa0 | tag] : [0xbf, ...(tag >= 128 ? [0x80 | (tag >> 7), tag & 127] : [tag])], inner);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-'));
  const ssl = (...a) => execFileSync('openssl', a, { cwd: dir, stdio: 'pipe' });
  const mkRoot = (name) => {
    ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.pem`, '-days', '30', '-subj', `/CN=${name}`);
    return fs.readFileSync(path.join(dir, `${name}.pem`), 'utf8');
  };
  const goodRoot = mkRoot('root');
  mkRoot('fake');
  at.setRoots([goodRoot]);
  const digest = 'ab'.repeat(32);
  await call('PUT', '/api/admin/settings', { app_cert_sha256: [digest], attest_required: false, attest_allow_pc: false }, T);
  at.clearCache();
  let n = 0;
  const mkChain = (challenge, { pkg = 'com.mnwspro.manual', dg = digest, locked = true, root = 'root', level = 1 } = {}) => {
    n++;
    const appId = seq(set(seq(oct(pkg), int(1))), set(oct(Buffer.from(dg, 'hex'))));
    const rot = seq(oct(Buffer.alloc(32)), bool(locked), en(locked ? 0 : 2), oct(Buffer.alloc(32)));
    const kd = seq(int(4), en(level), int(41), en(level), oct(challenge), oct(Buffer.alloc(0)), seq(ctx(709, oct(appId))), seq(ctx(704, rot)));
    fs.writeFileSync(path.join(dir, `e${n}.cnf`), `1.3.6.1.4.1.11129.2.1.17=DER:${kd.toString('hex')}\n`);
    ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `l${n}.key`);
    ssl('req', '-new', '-key', `l${n}.key`, '-out', `l${n}.csr`, '-subj', '/CN=Android Keystore Key');
    ssl('x509', '-req', '-in', `l${n}.csr`, '-CA', `${root}.pem`, '-CAkey', `${root}.key`, '-CAcreateserial', '-out', `l${n}.pem`, '-days', '30', '-extfile', `e${n}.cnf`);
    const der = (f) => new crypto.X509Certificate(fs.readFileSync(path.join(dir, f))).raw.toString('base64');
    return { chain: [der(`l${n}.pem`), der(`${root}.pem`)], key: crypto.createPrivateKey(fs.readFileSync(path.join(dir, `l${n}.key`))) };
  };
  const u = (await call('POST', '/api/auth/register', { username: 'apkasli', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700981', verified: true }, u.token);
  const challenge = async () => Buffer.from((await call('GET', '/api/attest/challenge', null, u.token)).body.challenge, 'base64');
  const attest = async (opts) => {
    const c = mkChain(await challenge(), opts);
    return { c, r: await call('POST', '/api/attest', { chain: c.chain, model: 'Tes' }, u.token) };
  };
  // Ditolak: APK modifikasi, paket lain, bootloader terbuka, akar bukan Google, tanpa chip keamanan, tantangan palsu.
  assert.match((await attest({ dg: 'cd'.repeat(32) })).r.body.error, /dimodifikasi/);
  assert.match((await attest({ pkg: 'com.palsu' })).r.body.error, /Bukan aplikasi APRO/);
  assert.match((await attest({ locked: false })).r.body.error, /Bootloader/);
  assert.match((await attest({ root: 'fake' })).r.body.error, /emulator/);
  assert.match((await attest({ level: 0 })).r.body.error, /chip keamanan/);
  const bad = mkChain(crypto.randomBytes(40));
  assert.match((await call('POST', '/api/attest', { chain: bad.chain }, u.token)).body.error, /Tantangan/);
  // Lolos.
  const { c: good, r: ok } = await attest();
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const kid = ok.body.key_id;
  // Permintaan bertanda tangan (seperti APK): waktu, metode, path, SHA-256 isi.
  const signed = async (method, p, body, { key = good.key, id = kid, ts = Date.now(), sig = null, raw = null, headers = {} } = {}) => {
    const text = body ? JSON.stringify(body) : '';
    const h = crypto.createHash('sha256').update(raw ?? text).digest('hex');
    const s = sig || crypto.sign('sha256', Buffer.from(`${ts}\n${method}\n/api${p}\n${h}`), key).toString('base64');
    const res = await fetch(base + '/api' + p, {
      method, body: text || undefined,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u.token}`, 'x-att-key': id, 'x-att-ts': String(ts), 'x-att-sig': s, 'x-app-build': '999999', ...headers },
    });
    return { status: res.status, body: await res.json(), sig: s };
  };
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await call('PUT', '/api/admin/settings', { seed_rate: 0 }, T);
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Asli', message: 'Halo {nama} promo', targets: '081266850001,A\n081266850002,B\n081266850003,C' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  await pool.query('update users set last_claim_at = null');
  // Belum wajib: tanpa tanda tangan tetap jalan (masa transisi), tercatat lolos bila bertanda tangan.
  const t0 = (await call('POST', '/api/tasks/claim', null, u.token)).body.task;
  assert.ok(t0);
  await call('POST', `/api/tasks/${t0.id}/release`, null, u.token);
  await call('PUT', '/api/admin/settings', { attest_required: true }, T);
  // Wajib: tanpa tanda tangan (bot / APK lama) ditolak.
  await pool.query('update users set last_claim_at = null');
  const noSig = await call('POST', '/api/tasks/claim', null, u.token);
  assert.equal(noSig.status, 403);
  assert.equal(noSig.body.code, 'attest');
  assert.match(noSig.body.error, /Perbarui APRO BC/);
  // APK versi terbaru tapi HP gagal mendaftarkan kunci: alasan sebenarnya, bukan "perbarui".
  await pool.query(`update users set attest_error = 'HP tidak punya chip keamanan (software saja)' where username = 'apkasli'`);
  const curRes = await fetch(base + '/api/tasks/claim', { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'x-app-build': '999999' } });
  const cur = { status: curRes.status, body: await curRes.json() };
  assert.equal(cur.status, 403);
  assert.doesNotMatch(cur.body.error, /Perbarui/);
  assert.match(cur.body.error, /belum lolos pemeriksaan APK asli: HP tidak punya chip keamanan/);
  assert.equal((await pool.query(`select attest_error from users where username = 'apkasli'`)).rows[0]?.attest_error, 'HP tidak punya chip keamanan (software saja)');
  // Bertanda tangan sah: diterima.
  const cl = await signed('POST', '/tasks/claim');
  assert.equal(cl.status, 200, JSON.stringify(cl.body));
  const tid = cl.body.task.id;
  // Kirim ulang tanda tangan yang sama: ditolak.
  await pool.query('update users set last_claim_at = null');
  assert.equal((await signed('POST', '/tasks/claim', null, { sig: cl.sig })).status, 403);
  // Isi diubah (status lain dari yang ditandatangani): ditolak.
  const fake = await signed('POST', `/tasks/${tid}/report`, { status: 'read' }, { raw: JSON.stringify({ status: 'invalid' }) });
  assert.equal(fake.status, 403);
  assert.match(fake.body.error, /tidak sah/);
  // Kunci lain (bukan dari attestation akun ini) dan jam HP jauh: ditolak.
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
  assert.equal((await signed('POST', `/tasks/${tid}/report`, { status: 'sent' }, { key: other })).status, 403);
  assert.match((await signed('POST', `/tasks/${tid}/report`, { status: 'sent' }, { ts: Date.now() - 3600_000 })).body.error, /Jam HP/);
  // APK asli tapi bukan versi terbaru: ditolak, diminta update.
  await pool.query(`insert into app_releases (version_code, version_name, package_name, size, sha256, data) values (1000000, '9.9.9', 'com.mnwspro.manual', 1, 'x', '\\x00')`);
  at.clearCache();
  const lama = await signed('POST', `/tasks/${tid}/report`, { status: 'sent' });
  assert.equal(lama.status, 403);
  assert.equal(lama.body.code, 'update');
  assert.match(lama.body.error, /9\.9\.9/);
  await pool.query(`delete from app_releases where version_code = 1000000`);
  at.clearCache();
  const rep = await signed('POST', `/tasks/${tid}/report`, { status: 'sent' });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.equal((await signed('GET', '/tasks/recheck?limit=2')).status, 200);
  // Aplikasi PC tidak punya attestation: ditolak kecuali diizinkan admin.
  const pc = await fetch(base + '/api/tasks/claim', { method: 'POST', headers: { authorization: `Bearer ${u.token}`, 'x-platform': 'pc' } });
  assert.equal(pc.status, 403);
  assert.equal((await pc.json()).code, 'attest_pc');
  // Ringkasan admin (blaster aktif 7 hari).
  await pool.query('update users set last_claim_at = now() where id = $1', [u.user.id]);
  const sum = (await call('GET', '/api/admin/attest', null, T)).body;
  assert.equal(sum.required, true);
  assert.deepEqual(sum.digests, [digest]);
  // Info blaster: status APK asli.
  const det = (await call('GET', `/api/admin/users/${u.user.id}`, null, T)).body;
  assert.equal(det.attest.state, 'ok');
  assert.ok(sum.counts.ok >= 1);
  await call('PUT', '/api/admin/settings', { attest_required: false, app_cert_sha256: [] }, T);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('nomor pantau: pesan masuk dari nomor WA lain (ganti akun WA di HP) tetap dihitung masuk', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'hold', seed_fail_threshold: 1 }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('G', '6281299900601', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'GantiNomor', message: 'Halo {nama} promo spesial hari ini', targets: '081266770001,Budiman' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const r = (await call('POST', '/api/auth/register', { username: 'gantinomor', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700022', verified: true }, r.token);
  await pool.query('update users set last_claim_at = null');
  const t = (await call('POST', '/api/tasks/claim', null, r.token)).body.task;
  assert.equal(t.phone, '6281299900601');
  await call('POST', `/api/tasks/${t.id}/report`, { status: 'delivered' }, r.token);
  // Masuk dari nomor lain (bukan nomor terdaftar), teks sama.
  await pool.query(`insert into seed_receipts (seed_id, sender_phone, body, received_at) values ($1, '6285700000999', $2, now() - interval '39 minutes')`, [sid, t.message]);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [t.id]);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [t.id])).rows[0].seed_verdict, 'ok');
  assert.equal((await call('GET', `/api/admin/fraud?user=${r.user.id}`, null, T)).body.items.length, 0);
  const det = (await call('GET', `/api/admin/users/${r.user.id}`, null, T)).body;
  assert.equal(det.seed_checks[0].received_from, '6285700000999');
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2 }, T);
});

test('nomor pantau: pesan dari nomor akun lain / teks kembar tidak dihitung milik blaster ini', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'hold', seed_fail_threshold: 1, fraud_revert: false }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('X', '6281299900701', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  // Teks tanpa variabel: semua pesan kampanye ini sama persis.
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'TeksSama', message: 'Faz tempo que nao te vemos, sentimos sua falta', targets: '081266660001,A\n081266660002,B' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const jujur = (await call('POST', '/api/auth/register', { username: 'tsjujur', password: 'rahasia1' })).body;
  const palsu = (await call('POST', '/api/auth/register', { username: 'tspalsu', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700011', verified: true }, jujur.token);
  await call('PUT', '/api/me/wa', { wa_phone: '081277700012', verified: true }, palsu.token);
  await pool.query('update users set last_claim_at = null');
  const tp = (await call('POST', '/api/tasks/claim', null, palsu.token)).body.task; // dievaluasi duluan (id lebih kecil)
  const tj = (await call('POST', '/api/tasks/claim', null, jujur.token)).body.task;
  await call('POST', `/api/tasks/${tp.id}/report`, { status: 'delivered' }, palsu.token);
  await call('POST', `/api/tasks/${tj.id}/report`, { status: 'delivered' }, jujur.token);
  // Hanya blaster jujur yang benar-benar mengirim (dari nomor terdaftarnya).
  await pool.query(`insert into seed_receipts (seed_id, sender_phone, body, received_at) values ($1, '6281277700011', $2, now() - interval '39 minutes')`, [sid, tj.message]);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = any($1)`, [[tp.id, tj.id]]);
  await checkSeeds();
  const v = Object.fromEntries((await pool.query('select id, seed_verdict from targets where id = any($1)', [[tp.id, tj.id]])).rows.map((r) => [r.id, r.seed_verdict]));
  assert.equal(v[tj.id], 'ok');
  assert.equal(v[tp.id], 'missing');
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, fraud_revert: true }, T);
});

test('nomor pantau: pesan ditarik / diedit setelah terkirim = curang', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const { _test: wa } = await import('../src/seedwa.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'hold', seed_fail_threshold: 1, fraud_revert: false }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('D', '6281299900801', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Tarik', message: 'Halo {nama} promo spesial hari ini', targets: '081266550001,Yusuf' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const mk = async (name, wa_phone) => {
    const r = (await call('POST', '/api/auth/register', { username: name, password: 'rahasia1' })).body;
    await call('PUT', '/api/me/wa', { wa_phone, verified: true }, r.token);
    await pool.query('update users set last_claim_at = null');
    const t = (await call('POST', '/api/tasks/claim', null, r.token)).body.task;
    assert.equal(t.phone, '6281299900801');
    await call('POST', `/api/tasks/${t.id}/report`, { status: 'delivered' }, r.token);
    await bacaSemua(r.user.id);
    return { r, t };
  };
  const intl = (p) => `62${p.slice(1)}`;
  // A: dinilai lolos, lalu pesan ditarik.
  const a = await mk('tarikpesan', '081277700066');
  await wa.onMessages(sid, {}, [{ key: { id: 'RV1', remoteJid: `${intl('081277700066')}@s.whatsapp.net` }, message: { conversation: a.t.message } }]);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [a.t.id]);
  await pool.query(`update seed_receipts set received_at = now() - interval '39 minutes' where msg_id = 'RV1'`);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [a.t.id])).rows[0].seed_verdict, 'ok');
  await wa.onMessages(sid, {}, [{ key: { id: 'RV1-x', remoteJid: `${intl('081277700066')}@s.whatsapp.net` }, message: { protocolMessage: { type: 0, key: { id: 'RV1' } } } }]);
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [a.t.id])).rows[0].seed_verdict, 'revoked');
  const fa = (await call('GET', `/api/admin/fraud?user=${a.r.user.id}`, null, T)).body.items;
  assert.equal(fa[0].kind, 'revoked');
  assert.match(fa[0].detail, /hapus untuk semua orang/);
  assert.equal((await call('GET', '/api/me', null, a.r.token)).body.wd_hold, true);
  // B: isi pesan diedit sebelum dinilai.
  const b = await mk('editpesan', '081277700067');
  await wa.onMessages(sid, {}, [{ key: { id: 'ED1', remoteJid: `${intl('081277700067')}@s.whatsapp.net` }, message: { conversation: b.t.message } }]);
  await wa.onMessages(sid, {}, [{ key: { id: 'ED1-x', remoteJid: `${intl('081277700067')}@s.whatsapp.net` }, message: { protocolMessage: { type: 14, key: { id: 'ED1' }, editedMessage: { conversation: 'ok' } } } }]);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [b.t.id]);
  await pool.query(`update seed_receipts set received_at = now() - interval '39 minutes' where msg_id = 'ED1'`);
  await checkSeeds();
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [b.t.id])).rows[0].seed_verdict, 'revoked');
  assert.match((await call('GET', `/api/admin/fraud?user=${b.r.user.id}`, null, T)).body.items[0].detail, /diedit/);
  // C: ditarik, dikabarkan lewat messages.update.
  const c3 = await mk('tarikupdate', '081277700068');
  await wa.onMessages(sid, {}, [{ key: { id: 'UP1', remoteJid: `${intl('081277700068')}@s.whatsapp.net` }, message: { conversation: c3.t.message } }]);
  await pool.query(`update targets set claimed_at = now() - interval '40 minutes' where id = $1`, [c3.t.id]);
  await pool.query(`update seed_receipts set received_at = now() - interval '39 minutes' where msg_id = 'UP1'`);
  await checkSeeds();
  await wa.onUpdates(sid, [{ key: { id: 'UP1', remoteJid: `${intl('081277700068')}@s.whatsapp.net` }, update: { message: null, messageStubType: 1 } }]);
  assert.equal((await pool.query('select seed_verdict from targets where id = $1', [c3.t.id])).rows[0].seed_verdict, 'revoked');
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, fraud_revert: true }, T);
});

test('catatan diagnosa APK tersimpan (dibatasi per jam)', { skip }, async () => {
  const r = (await call('POST', '/api/auth/register', { username: 'diagtes', password: 'rahasia1' })).body;
  const ok = await call('POST', '/api/diag', { kind: 'send_missing', detail: '[w0] #entry Halo | #send Kirim', target_id: 1 }, r.token);
  assert.equal(ok.body.ok, true);
  const row = (await pool.query('select kind, detail from app_diag where user_id = $1', [r.user.id])).rows[0];
  assert.equal(row.kind, 'send_missing');
  assert.match(row.detail, /#send/);
  assert.equal((await call('POST', '/api/diag', { kind: '' }, r.token)).body.ok, false);
});

test('nomor pantau: pengirim luar negeri tidak masuk = dugaan saja; salah deteksi membayar batch yang sedang berjalan', { skip }, async () => {
  const { checkSeeds } = await import('../src/seeds.js');
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await pool.query(`update seed_numbers set active = false`);
  await call('PUT', '/api/admin/settings', { seed_enabled: true, seed_rate: 1, seed_window_minutes: 30, seed_trust_after: 0, seed_action: 'block', seed_fail_threshold: 1, fraud_revert: true, fraud_revert_days: 7, reward_on: 'sent', reward_per_message: 100, reward_per_message_text: 100 }, T);
  const sid = (await pool.query(`insert into seed_numbers (label, phone, status, connected_at, last_seen_at) values ('INT', '6281299901101', 'connected', now() - interval '2 hours', now()) returning id`)).rows[0].id;
  const targets = Array.from({ length: 40 }, (_, i) => `0812667${String(i).padStart(5, '0')},X`).join('\n');
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Internasional', message: 'Halo {nama} promo luar negeri hari ini', targets }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const run = async (username, wa, country) => {
    const r = (await call('POST', '/api/auth/register', { username, password: 'rahasia1' })).body;
    await call('PUT', '/api/me/wa', { wa_phone: wa, country, verified: true }, r.token);
    await pool.query(`update users set send_mode = 'batch', last_claim_at = null where id = $1`, [r.user.id]);
    const b = (await call('POST', '/api/tasks/claim-batch', { n: 10 }, r.token)).body.tasks;
    const seed = b.find((t) => t.phone === '6281299901101');
    assert.ok(seed, 'batch berisi nomor pantau');
    // Hanya tugas pantau yang sempat dilaporkan; sisanya masih dikerjakan HP saat penilaian.
    await call('POST', `/api/tasks/${seed.id}/report`, { status: 'delivered' }, r.token);
    await pool.query(`update targets set claimed_at = now() - interval '40 minutes', created_at = now() - interval '40 minutes' where id = $1`, [seed.id]);
    await bacaSemua(r.user.id);
    await checkSeeds();
    return { r, b, seed };
  };
  // Nomor Mali (+223): tidak masuk = dugaan. Tidak diblacklist, nomor tidak dikembalikan, penarikan ditahan.
  const a = await run('kirimmali', '82245131', '223');
  const fa = (await pool.query('select kind from fraud_events where user_id = $1', [a.r.user.id])).rows;
  assert.deepEqual(fa.map((x) => x.kind), ['missing_intl']);
  const ua = (await pool.query('select active, wd_hold from users where id = $1', [a.r.user.id])).rows[0];
  assert.equal(ua.active, true);
  assert.equal(ua.wd_hold, true);
  assert.equal((await pool.query(`select count(*)::int n from targets where claimed_by = $1 and status = 'claimed'`, [a.r.user.id])).rows[0].n, a.b.length - 1);
  for (const t of a.b) if (t.id !== a.seed.id) await call('POST', `/api/tasks/${t.id}/release`, null, a.r.token);
  // Nomor Indonesia: tidak masuk = bukti. Batch dibatalkan; salah deteksi membayar tugas yang sedang berjalan.
  const b = await run('kirimindo', '081277700110', '62');
  const ub = (await pool.query('select active from users where id = $1', [b.r.user.id])).rows[0];
  assert.equal(ub.active, false);
  assert.equal((await pool.query(`select kind from fraud_events where user_id = $1`, [b.r.user.id])).rows[0].kind, 'missing');
  await call('POST', `/api/admin/fraud/user/${b.r.user.id}/resolve`, { release: true }, T);
  const det = (await call('GET', `/api/admin/users/${b.r.user.id}`, null, T)).body;
  assert.equal(det.user.active, true);
  assert.equal(Number(det.balance.balance), (b.b.length - 1) * 100);
  await pool.query('update seed_numbers set active = false where id = $1', [sid]);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_trust_after: 2, seed_action: 'hold' }, T);
});

test('server gabungan HP + PC: tanda asal pesan, toggle aplikasi, rilis installer PC & feed update', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_enabled: false }, T);
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'HPPC', message: 'Halo {nama} promo HP dan PC hari ini', targets: '081268800001,A\n081268800002,B\n081268800003,C' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const r = (await call('POST', '/api/auth/register', { username: 'duaalat', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700120', verified: true }, r.token);
  const claim = async (pc) => (await fetch(`${base}/api/tasks/claim`, {
    method: 'POST', headers: { authorization: `Bearer ${r.token}`, ...(pc ? { 'x-platform': 'pc' } : {}) },
  }).then(async (x) => ({ status: x.status, body: await x.json() })));
  const a = await claim(true);
  await call('POST', `/api/tasks/${a.body.task.id}/report`, { status: 'delivered' }, r.token);
  await pool.query('update users set last_claim_at = null where id = $1', [r.user.id]);
  const b = await claim(false);
  await call('POST', `/api/tasks/${b.body.task.id}/report`, { status: 'delivered' }, r.token);
  const det = (await call('GET', `/api/admin/users/${r.user.id}`, null, T)).body;
  assert.deepEqual(det.sends.map((x) => x.platform).sort(), ['hp', 'pc']);
  const hist = (await call('GET', '/api/history', null, r.token)).body.items;
  assert.ok(hist.some((x) => x.platform === 'pc'));
  // Toggle: PC dimatikan -> klaim dari PC ditolak, HP tetap jalan; unduhan & landing ikut.
  await call('PUT', '/api/admin/settings', { pc_enabled: false }, T);
  await pool.query('update users set last_claim_at = null where id = $1', [r.user.id]);
  const off = await claim(true);
  assert.equal(off.status, 403);
  assert.match(off.body.error, /aplikasi PC sedang dinonaktifkan/);
  assert.equal((await fetch(`${base}/download/pc`)).status, 403);
  assert.equal((await call('GET', '/api/public/landing')).body.pc_enabled, false);
  const on = await claim(false);
  assert.equal(on.status, 200);
  if (on.body.task) await call('POST', `/api/tasks/${on.body.task.id}/release`, null, r.token);
  await call('PUT', '/api/admin/settings', { pc_enabled: true }, T);
  // Rilis installer PC: unggah mentah, info versi lewat /me?platform=pc, feed electron-updater.
  const exe = Buffer.alloc(4096, 1);
  exe.writeUInt16LE(0x5a4d, 0);
  const up = await fetch(`${base}/api/admin/pc-release?filename=APRO-BC-PC-Setup-1.2.3.exe&notes=baru`, {
    method: 'PUT', headers: { authorization: `Bearer ${T}`, 'content-type': 'application/octet-stream' }, body: exe,
  });
  assert.equal(up.status, 200, await up.clone().text());
  assert.equal((await call('GET', '/api/me?platform=pc', null, r.token)).body.app_release.version_name, '1.2.3');
  assert.notEqual((await call('GET', '/api/me', null, r.token)).body.app_release?.version_name, '1.2.3');
  const yml = await (await fetch(`${base}/updates/latest.yml`)).text();
  assert.match(yml, /version: 1\.2\.3/);
  assert.match(yml, /url: APRO-BC-PC-Setup-1\.2\.3\.exe/);
  const dl = await fetch(`${base}/updates/APRO-BC-PC-Setup-1.2.3.exe`);
  assert.equal(dl.status, 200);
  assert.equal((await dl.arrayBuffer()).byteLength, 4096);
  assert.equal((await fetch(`${base}/download/pc`)).status, 200);
  assert.equal((await fetch(`${base}/pc`)).status, 200);
  assert.equal((await fetch(`${base}/app-pc/`)).status, 200);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_enabled: true }, T);
});

test('analisa rate centang 2: sidik pengiriman per pesan dan rekap per parameter', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await pool.query(`update campaigns set status = 'paused' where status = 'running'`);
  await call('PUT', '/api/admin/settings', { seed_rate: 0, seed_enabled: false }, T);
  const camp = (await call('POST', '/api/admin/campaigns', { name: 'Analisa', message: 'Halo {nama} analisa centang hari ini', targets: '081269900001,A\n081269900002,B' }, T)).body.campaign;
  await call('POST', `/api/admin/campaigns/${camp.id}/status`, { status: 'running' }, T);
  const r = (await call('POST', '/api/auth/register', { username: 'analisa1', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { wa_phone: '081277700130', verified: true }, r.token);
  // Simpan kontak: hanya bisa dinyalakan blaster bila diizinkan admin.
  assert.equal((await call('GET', '/api/me', null, r.token)).body.settings.save_contact_available, false);
  assert.equal((await call('PUT', '/api/me/wa', { save_contact: true }, r.token)).status, 403);
  await call('PUT', '/api/admin/settings', { save_contact_enabled: true }, T);
  assert.equal((await call('PUT', '/api/me/wa', { save_contact: true }, r.token)).body.save_contact, true);
  const ms = (await call('GET', '/api/me', null, r.token)).body.settings;
  assert.equal(ms.save_contact_available, true);
  assert.equal(ms.save_contact, true);
  const hdr = { authorization: `Bearer ${r.token}`, 'x-wa': 'com.whatsapp.w4b|2.26.48.77|3987d043d10aefaf5a8710b3671418fe57e0e19b653c9df82558feb5ffce5d44', 'x-dev': 'HONOR DNP-NX9|37', 'x-app-build': '144', 'x-contacts': '1' };
  for (const st of ['delivered', 'sent']) {
    await pool.query('update users set last_claim_at = null where id = $1', [r.user.id]);
    const c = await (await fetch(`${base}/api/tasks/claim`, { method: 'POST', headers: hdr })).json();
    await call('POST', `/api/tasks/${c.task.id}/report`, { status: st }, r.token);
  }
  // Daftar pantau centang (dibaca APK dari daftar chat WhatsApp): pesan centang 1, terbaru dulu.
  await pool.query(`update targets set sent_at = now() - interval '1 minute' where claimed_by = $1`, [r.user.id]);
  const wl = (await call('GET', '/api/tasks/watch', null, r.token)).body.items;
  assert.deepEqual(wl.map((x) => x.status), ['sent']);
  const ctx = (await pool.query('select ctx from targets where claimed_by = $1 limit 1', [r.user.id])).rows[0].ctx;
  assert.equal(ctx.wa_pkg, 'com.whatsapp.w4b');
  assert.equal(ctx.wa_ver, '2.26.48.77');
  assert.equal(ctx.model, 'HONOR DNP-NX9');
  assert.equal(ctx.build, 144);
  assert.equal(ctx.wa_off, true);
  assert.equal(ctx.contact, true);
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const a = (await call('GET', `/api/admin/reports/analysis?from=${today}&to=${today}`, null, T)).body;
  const v = a.dims.wa_ver.find((x) => x.key === 'Business 2.26.48.77');
  assert.equal(v.sent, 2);
  assert.equal(v.delivered, 1);
  assert.ok(a.dims.brand.some((x) => x.key === 'HONOR'));
  assert.ok(a.dims.build.some((x) => x.key === 'build 144'));
  assert.equal(a.dims.contact.find((x) => x.key === 'Simpan kontak').sent, 2);
  // Admin mematikan: APK tidak lagi menyimpan kontak walau toggle blaster masih menyala.
  await call('PUT', '/api/admin/settings', { save_contact_enabled: false }, T);
  assert.equal((await call('GET', '/api/me', null, r.token)).body.settings.save_contact, false);
  await pool.query(`update campaigns set status = 'paused' where id = $1`, [camp.id]);
  await call('PUT', '/api/admin/settings', { seed_enabled: true }, T);
});

test('hak akses admin: bawaan, lihat saja, dan hak tambahan', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('POST', '/api/admin/users', { username: 'tamu1', password: 'rahasia1', role: 'admin' }, T);
  const login = async () => (await call('POST', '/api/auth/login', { username: 'tamu1', password: 'rahasia1' })).body.token;
  let G = await login();
  const b = (await call('POST', '/api/admin/users', { username: 'blastertamu', password: 'rahasia1' }, T)).body.user;

  // Belum diatur = hak bawaan admin lama.
  let me = (await call('GET', '/api/me', null, G)).body.user;
  assert.ok(me.perms.includes('campaigns.manage') && me.perms.includes('wd.process'));
  assert.ok(!me.perms.includes('users.block'));
  assert.equal((await call('PATCH', `/api/admin/users/${b.id}`, { blacklist: true }, G)).status, 403);

  // Daftar hak hanya untuk super admin.
  assert.equal((await call('GET', '/api/admin/permissions', null, G)).status, 403);
  const list = (await call('GET', '/api/admin/permissions', null, T)).body;
  const row = list.admins.find((a) => a.username === 'tamu1');
  assert.equal(row.configured, false);
  const view = list.presets.find((p) => p.id === 'view').keys;

  // Lihat saja: halaman terbuka, semua aksi ditolak.
  assert.equal((await call('PUT', `/api/admin/permissions/${row.id}`, { permissions: [...view, 'bukan.hak'] }, T)).status, 200);
  me = (await call('GET', '/api/me', null, G)).body.user;
  assert.deepEqual([...me.perms].sort(), [...view].sort());
  assert.equal((await call('GET', '/api/admin/campaigns', null, G)).status, 200);
  assert.equal((await call('GET', '/api/admin/users', null, G)).status, 200);
  assert.equal((await call('GET', '/api/admin/reports/summary', null, G)).status, 200);
  assert.equal((await call('POST', '/api/admin/campaigns', { name: 'x', message: 'halo', targets: '6281234567890' }, G)).status, 403);
  assert.equal((await call('POST', '/api/admin/campaigns/pause-all', null, G)).status, 403);
  assert.equal((await call('POST', '/api/admin/users', { username: 'blasterx', password: 'rahasia1' }, G)).status, 403);
  assert.equal((await call('POST', '/api/admin/withdrawals/1/claim', null, G)).status, 403);
  assert.equal((await call('GET', '/api/admin/reports/export?type=users', null, G)).status, 403);
  assert.equal((await call('POST', '/api/admin/seeds', {}, G)).status, 403);

  // Tanpa halaman: menu Pengguna ditolak.
  await call('PUT', `/api/admin/permissions/${row.id}`, { permissions: ['page.campaigns'] }, T);
  assert.equal((await call('GET', '/api/admin/users', null, G)).status, 403);
  assert.equal((await call('GET', '/api/admin/dashboard', null, G)).status, 200);

  // Hak tambahan: blacklist blaster boleh, tapi tetap tidak bisa menyentuh akun admin.
  await call('PUT', `/api/admin/permissions/${row.id}`, { permissions: ['page.users', 'users.block', 'users.fraud'] }, T);
  assert.equal((await call('PATCH', `/api/admin/users/${b.id}`, { blacklist: true, reason: 'uji' }, G)).status, 200);
  assert.equal((await call('PATCH', `/api/admin/users/${b.id}`, { password: 'barubaru1' }, G)).status, 403);
  const adm1 = (await pool.query(`select id from users where username = 'adm1'`)).rows[0].id;
  assert.equal((await call('PATCH', `/api/admin/users/${adm1}`, { blacklist: true }, G)).status, 403);
  assert.equal((await call('POST', `/api/admin/users/${adm1}/wd-hold`, { hold: true }, G)).status, 403);
  assert.equal((await call('POST', `/api/admin/users/${b.id}/wd-hold`, { hold: true }, G)).status, 200);

  // Kembali ke bawaan.
  await call('PUT', `/api/admin/permissions/${row.id}`, { reset: true }, T);
  G = await login();
  me = (await call('GET', '/api/me', null, G)).body.user;
  assert.ok(me.perms.includes('campaigns.manage') && !me.perms.includes('users.block'));
  // Hak akses tidak berlaku untuk super admin / blaster.
  assert.equal((await call('PUT', `/api/admin/permissions/${b.id}`, { permissions: [] }, T)).status, 404);
});

test('rekap admin per jam + dana dari owner & selisih', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  await call('POST', '/api/admin/users', { username: 'kasirjam', password: 'rahasia1', role: 'admin' }, T);
  const adm = (await pool.query(`select id from users where username = 'kasirjam'`)).rows[0].id;
  const w = (await call('POST', '/api/auth/register', { username: 'jamw1', password: 'rahasia1' })).body.user;
  const w2 = (await call('POST', '/api/auth/register', { username: 'jamw2', password: 'rahasia1' })).body.user;
  const at = (h, m = 0) => `('2026-03-02 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00'::timestamp at time zone 'Asia/Jakarta')`;
  await pool.query(`insert into withdrawals (user_id, amount, fee, method, account, status, created_at, processed_at, processed_by) values
    ($1, 50000, 1000, 'DANA', '1 a.n. A', 'approved', ${at(8, 50)}, ${at(9, 10)}, $3),
    ($2, 30000, 0, 'BCA', '2 a.n. B', 'approved', ${at(9, 20)}, ${at(9, 40)}, $3),
    ($1, 20000, 0, 'BCA', '2 a.n. A', 'approved', ${at(14)}, ${at(14, 5)}, $3),
    ($2, 10000, 0, 'BCA', '2 a.n. B', 'rejected', ${at(20)}, ${at(20, 30)}, $3)`, [w.id, w2.id, adm]);
  // Jam 08:00-12:00 saja.
  let r = (await call('GET', `/api/admin/withdrawals-recap?from=2026-03-02T08:00&to=2026-03-02T12:00&admin=${adm}`, null, T)).body;
  let a = r.admins[0];
  assert.equal(r.admins.length, 1);
  assert.equal(a.served_users, 2);
  assert.equal(a.approved_count, 2);
  assert.equal(Number(a.approved_net), 79000);
  assert.equal(a.hours.length, 1);
  assert.equal(a.hours[0].hour, '2026-03-02T09:00');
  assert.equal(a.avg_wait_min, 20);
  // Dana owner: hanya super admin yang bisa mencatat.
  const K = (await call('POST', '/api/auth/login', { username: 'kasirjam', password: 'rahasia1' })).body.token;
  assert.equal((await call('POST', '/api/admin/admin-funds', { admin_id: adm, amount: 100000 }, K)).status, 403);
  assert.equal((await call('POST', '/api/admin/admin-funds', { admin_id: adm, amount: 100000, funded_at: '2026-03-02T07:30', note: 'modal pagi' }, T)).status, 201);
  assert.equal((await call('POST', '/api/admin/admin-funds', { admin_id: w.id, amount: 5 }, T)).status, 400);
  r = (await call('GET', `/api/admin/withdrawals-recap?from=2026-03-02&to=2026-03-02&admin=${adm}`, null, T)).body;
  a = r.admins[0];
  assert.equal(Number(a.approved_net), 99000);
  assert.equal(a.funds_in, 100000);
  assert.equal(a.diff, 1000);
  assert.equal(a.cum_diff, 1000);
  assert.equal(a.rejected_count, 1);
  // Jam yang sama tiap hari (shift 13:00-21:00).
  r = (await call('GET', `/api/admin/withdrawals-recap?from=2026-03-01&to=2026-03-03&daily=1&tf=13:00&tt=21:00&admin=${adm}`, null, T)).body;
  a = r.admins[0];
  assert.equal(a.approved_count, 1);
  assert.equal(a.rejected_count, 1);
  assert.equal(a.funds_in, 0);
  // Hapus catatan dana.
  const fid = (await pool.query('select id from admin_funds where admin_id = $1', [adm])).rows[0].id;
  assert.equal((await call('DELETE', `/api/admin/admin-funds/${fid}`, null, T)).status, 200);
  r = (await call('GET', `/api/admin/withdrawals-recap?from=2026-03-02&to=2026-03-02&admin=${adm}`, null, T)).body;
  assert.equal(r.admins[0].funds_in, 0);
});

test('push instan FCM: token HP, kunci service account, polling tidak dobel', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const r = (await call('POST', '/api/auth/register', { username: 'pushfcm1', password: 'rahasia1' })).body;
  assert.equal((await call('POST', '/api/push/token', { token: 'x' }, r.token)).status, 400);
  assert.equal((await call('POST', '/api/push/token', { token: 'tok-'.padEnd(40, 'a'), lang: 'id' }, r.token)).status, 200);
  let c = (await call('GET', '/api/admin/push-config', null, T)).body;
  assert.equal(c.configured, false);
  assert.ok(c.tokens >= 1);
  assert.equal((await call('PUT', '/api/admin/push-config', { service_account: '{"a":1}' }, T)).status, 400);
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const sa = { project_id: 'apro-test', client_email: 'push@apro-test.iam.gserviceaccount.com', private_key: privateKey };
  assert.equal((await call('PUT', '/api/admin/push-config', { service_account: JSON.stringify(sa) }, T)).status, 200);
  c = (await call('GET', '/api/admin/push-config', null, T)).body;
  assert.equal(c.configured, true);
  assert.equal(c.project_id, 'apro-test');
  await call('PUT', '/api/admin/push-config', { service_account: '' }, T);
  assert.equal((await call('GET', '/api/admin/push-config', null, T)).body.configured, false);
  // Polling dengan push=1 tidak menampilkan notifikasi yang sudah dikirim lewat push.
  const since = new Date(Date.now() - 120_000).toISOString();
  await pool.query(`insert into push_notifications (title, body, send_at, source, pushed_at) values ('A', 'a', now() - interval '60 seconds', 'manual', now())`);
  await pool.query(`insert into push_notifications (title, body, send_at, source) values ('B', 'b', now() - interval '60 seconds', 'manual')`);
  const ev = async (q) => (await call('GET', `/api/events?lang=id&since=${encodeURIComponent(since)}${q}`, null, r.token)).body.events.map((e) => e.title);
  assert.ok((await ev('')).includes('A'));
  assert.deepEqual((await ev('&push=1')).filter((t) => t === 'A' || t === 'B'), ['B']);
  assert.equal((await call('DELETE', '/api/push/token', { token: 'tok-'.padEnd(40, 'a') }, r.token)).status, 200);
});

test('update APK baru: notifikasi otomatis berisi versi & catatan rilis', { skip }, async () => {
  const { onAppRelease, pushEvent } = await import('../src/events.js');
  await onAppRelease({ version_name: '9.9.9', version_code: 99999, notes: '• Simpan kontak\n• Push instan' });
  await onAppRelease({ version_name: '9.9.9', version_code: 99999, notes: 'dobel' }); // sekali per build
  const { rows } = await pool.query(`select * from push_notifications where source = 'update' and schedule_key = 'apk:99999'`);
  assert.equal(rows.length, 1);
  const ev = pushEvent(rows[0], 'id');
  assert.equal(ev.title, 'Update APRO BC 9.9.9 tersedia 🚀');
  assert.match(ev.body, /Push instan/);
  assert.equal(ev.code, '99999');
  assert.match(pushEvent({ ...rows[0], body: null }, 'en').body, /latest version/);
});

test('pilihan Pakai gambar / Tanpa gambar bisa dimatikan admin: dipaksa di /me & klaim batch ditolak', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const u = (await call('POST', '/api/auth/register', { username: 'pilihgbr', password: 'rahasia1' })).body;
  await call('PUT', '/api/me/wa', { send_image: false, send_mode: 'batch' }, u.token);
  // Hanya "Pakai gambar": aplikasi otomatis pakai gambar & mode Normal; batch ditolak server.
  let r = await call('PUT', '/api/admin/settings', { reward_image_enabled: true, reward_text_enabled: false }, T);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.reward_text_enabled, false);
  assert.equal(me.user.send_image, true);
  assert.equal(me.user.send_mode, 'normal');
  assert.equal(me.settings.send_mode, 'normal');
  await call('PUT', '/api/admin/settings', { attest_required: false }, T);
  const b = await call('POST', '/api/tasks/claim-batch', { n: 10 }, u.token);
  assert.equal(b.status, 403);
  assert.match(b.body.error, /Batch sedang tidak tersedia/);
  // Hanya "Tanpa gambar": pilihan blaster "pakai gambar" diabaikan.
  await call('PUT', '/api/me/wa', { send_image: true }, u.token);
  await call('PUT', '/api/admin/settings', { reward_image_enabled: false, reward_text_enabled: true }, T);
  me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.user.send_image, false);
  // Keduanya dimatikan: "Pakai gambar" tetap aktif (minimal satu).
  r = await call('PUT', '/api/admin/settings', { reward_image_enabled: false, reward_text_enabled: false }, T);
  assert.equal(r.body.settings?.reward_image_enabled ?? (await call('GET', '/api/me', null, u.token)).body.settings.reward_image_enabled, true);
  await call('PUT', '/api/admin/settings', { reward_image_enabled: true, reward_text_enabled: true }, T);
});

test('ganti profil WhatsApp: admin unggah foto & nama, dikirim ke APK lewat /me', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const u = (await call('POST', '/api/auth/register', { username: 'profilwa', password: 'rahasia1' })).body;
  let me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.profile, null);
  // PNG 1x1
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  let r = await call('PUT', '/api/admin/settings/profile-photo', { data: `data:image/png;base64,${png}` }, T);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sha = r.body.settings.profile_photo_sha;
  assert.match(sha, /^[0-9a-f]{64}$/);
  // Belum diaktifkan: belum dikirim ke APK.
  me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.profile, null);
  r = await call('PUT', '/api/admin/settings', { profile_enabled: true, profile_name: '  Toko   Sinar Jaya Abadi Makmur Sentosa ' }, T);
  assert.equal(r.status, 200);
  assert.equal(r.body.settings.profile_name, 'Toko Sinar Jaya Abadi Mak');
  me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.profile.name, 'Toko Sinar Jaya Abadi Mak');
  assert.equal(me.settings.profile.photo_sha, sha);
  assert.equal(me.settings.profile.photo_mime, 'image/png');
  const v1 = me.settings.profile.version;
  const img = await fetch(`${base}/api/media/${sha}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  // Foto dihapus: versi berubah agar APK memasang ulang (nama saja).
  r = await call('DELETE', '/api/admin/settings/profile-photo', null, T);
  assert.equal(r.body.settings.profile_photo_sha, '');
  me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.profile.photo_sha, null);
  assert.notEqual(me.settings.profile.version, v1);
  // Bukan super admin / blaster tidak boleh mengunggah.
  r = await call('PUT', '/api/admin/settings/profile-photo', { data: png }, u.token);
  assert.ok(r.status === 401 || r.status === 403);
  await call('PUT', '/api/admin/settings', { profile_enabled: false, profile_name: '' }, T);
});

test('nomor WA bisa pindah akun saat verifikasi (1 nomor = 1 akun, tapi boleh pindah perangkat)', { skip }, async () => {
  const A = (await call('POST', '/api/auth/register', { username: 'wapindaha', password: 'rahasia1' })).body;
  const B = (await call('POST', '/api/auth/register', { username: 'wapindahb', password: 'rahasia1' })).body;
  const num = '081299990001';
  // A memverifikasi nomor -> A pemilik sah.
  const a = (await call('PUT', '/api/me/wa', { wa_phone: num, verified: true }, A.token)).body;
  assert.equal(a.wa_phone, '6281299990001');
  assert.ok(a.wa_phone_verified_at);
  // B menyimpan nomor tanpa verifikasi: tidak diblokir, tapi ditandai "terpakai akun lain".
  const bSave = await call('PUT', '/api/me/wa', { wa_phone: num }, B.token);
  assert.equal(bSave.status, 200, JSON.stringify(bSave.body));
  let meB = (await call('GET', '/api/me', null, B.token)).body;
  assert.equal(meB.user.wa_phone_taken, true);
  // B memverifikasi (terbukti login di HP B): nomor pindah ke B, dilepas dari A.
  const b = (await call('PUT', '/api/me/wa', { wa_phone: num, verified: true }, B.token)).body;
  assert.ok(b.wa_phone_verified_at);
  meB = (await call('GET', '/api/me', null, B.token)).body;
  assert.equal(meB.user.wa_phone_taken, false);
  const meA = (await call('GET', '/api/me', null, A.token)).body;
  assert.equal(meA.user.wa_phone, null);
  assert.equal(meA.user.wa_phone_verified_at, null);
});

test('paksa simpan kontak: save_contact otomatis true untuk semua blaster tanpa menyalakan sendiri', { skip }, async () => {
  const T = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  const u = (await call('POST', '/api/auth/register', { username: 'paksakontak', password: 'rahasia1' })).body;
  // Default: tidak dipaksa, blaster belum menyalakan -> save_contact false.
  await call('PUT', '/api/admin/settings', { save_contact_enabled: false, save_contact_force: false }, T);
  let me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.save_contact, false);
  // Dipaksa admin -> save_contact true walau blaster tidak menyalakan.
  await call('PUT', '/api/admin/settings', { save_contact_force: true }, T);
  me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.save_contact, true);
  assert.equal(me.settings.save_contact_available, true);
  assert.equal(me.settings.save_contact_force, true);
  // Dimatikan lagi -> kembali mengikuti toggle blaster (mati).
  await call('PUT', '/api/admin/settings', { save_contact_force: false }, T);
  me = (await call('GET', '/api/me', null, u.token)).body;
  assert.equal(me.settings.save_contact, false);
});
