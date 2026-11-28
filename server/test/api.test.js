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
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await pool?.end();
});

test('alur admin -> blaster -> reward', { skip }, async () => {
  const admin = (await call('POST', '/api/auth/login', { username: 'admin', password: 'admin123' })).body.token;
  assert.ok(admin);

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

  // Klaim ulang sebelum lapor -> tugas yang sama dilanjutkan.
  const again = (await call('POST', '/api/tasks/claim', null, budi)).body;
  assert.equal(again.task.id, c1.task.id);
  assert.equal(again.resumed, true);

  // Centang 1 -> reward (reward_on bawaan = sent), centang 2 tidak memberi reward ganda.
  const r1 = (await call('POST', `/api/tasks/${c1.task.id}/report`, { status: 'sent' }, budi)).body;
  assert.deepEqual(r1, { status: 'sent', rewarded: 100 });
  const r2 = (await call('POST', `/api/tasks/${c1.task.id}/report`, { status: 'delivered' }, budi)).body;
  assert.deepEqual(r2, { status: 'delivered', rewarded: 0 });
  // Status tidak turun.
  const r3 = (await call('POST', `/api/tasks/${c1.task.id}/report`, { status: 'sent' }, budi)).body;
  assert.equal(r3.status, 'delivered');

  // Jarak minimal 15 dtk ditegakkan server.
  const w = (await call('POST', '/api/tasks/claim', null, budi)).body;
  assert.ok(w.wait > 0 && w.wait <= 15, JSON.stringify(w));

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
  assert.equal(me.settings.delay_min, 15);
  assert.equal((await call('POST', '/api/withdrawals', { amount: 100, method: 'DANA', account: '0812' }, budi)).status, 400); // < minimal
  await call('PUT', '/api/admin/settings', { min_withdraw: 50, delay_min: 5 }, admin);
  const s = (await call('GET', '/api/admin/settings', null, admin)).body.settings;
  assert.equal(s.delay_min, 15); // tidak bisa di bawah 15
  assert.equal((await call('POST', '/api/withdrawals', { amount: 150, method: 'DANA', account: '0812' }, budi)).status, 400); // saldo kurang
  const wd = await call('POST', '/api/withdrawals', { amount: 100, method: 'DANA', account: '0812' }, budi);
  assert.equal(wd.status, 201);
  assert.equal((await call('GET', '/api/me', null, budi)).body.balance, 0);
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
  const again = (await call('POST', '/api/tasks/claim', null, tok)).body.task; // tugas yang sama dilanjutkan
  assert.equal(again.image_sha, null);
});
