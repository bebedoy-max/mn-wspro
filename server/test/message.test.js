import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOwnPhone, normalizePhone, parseTargets, renderMessage } from '../src/message.js';
import { normalizeSettings } from '../src/settings.js';

test('normalizePhone', () => {
  assert.equal(normalizePhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizePhone('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizePhone('81234567890'), '6281234567890');
  assert.equal(normalizePhone('0060123456789'), '60123456789');
  // Kode negara terpilih (pemilih negara di dialog kampanye).
  assert.equal(normalizePhone('5511949420558', '55'), '5511949420558');
  assert.equal(normalizePhone('11949420558', '55'), '5511949420558');
  assert.equal(normalizePhone('011949420558', '55'), '5511949420558');
  assert.equal(normalizePhone('+55 11 94942-0558', '62'), '5511949420558');
  assert.equal(normalizePhone('123'), null);
  assert.equal(normalizePhone(''), null);
});

test('parseTargets: daftar polos dan nama', () => {
  const r = parseTargets('081234567890,Budi\n6281234567890\nabc\n089876543210');
  assert.equal(r.targets.length, 2);
  assert.deepEqual(r.targets[0], { phone: '6281234567890', vars: { nama: 'Budi' } });
  assert.equal(r.duplicates, 1);
  assert.deepEqual(r.invalid, ['abc']);
});

test('parseTargets: CSV dengan judul', () => {
  const r = parseTargets('nama,nomor,kota\nSiti,0811111111,Bandung');
  assert.deepEqual(r.targets, [{ phone: '62811111111', vars: { nama: 'Siti', kota: 'Bandung' } }]);
});

test('renderMessage: variabel dan spintax', () => {
  assert.equal(renderMessage('Halo {nama}!', { Nama: 'Budi' }), 'Halo Budi!');
  assert.equal(renderMessage('{A|B|C}', {}, () => 0.5), 'B');
  assert.equal(renderMessage('{x|{y|z}}', {}, () => 0.99), 'z');
  assert.equal(renderMessage('kode {belum ada}', {}), 'kode {belum ada}');
  assert.equal(renderMessage('Hai {nama}', {}), 'Hai ');
});

test('normalizeSettings menjaga jarak minimal 15 dtk', () => {
  const s = normalizeSettings({ delay_min: 3, delay_max: 1, reward_on: 'x' });
  assert.equal(s.delay_min, 15);
  assert.equal(s.delay_max, 15);
  assert.equal(s.reward_on, 'sent');
});

test('spintax merapikan spasi & mendeteksi placeholder tidak dikenal', async () => {
  const { unknownPlaceholders } = await import('../src/message.js');
  assert.equal(renderMessage('{Halo | Hai} kak', {}, () => 0), 'Halo kak');
  assert.deepEqual(unknownPlaceholders('{HaloIHai} {nama}, {Pagi|Siang} {kota}', ['kota']), ['{HaloIHai}']);
  assert.deepEqual(unknownPlaceholders('{Halo|Hai} {nama}'), []);
});

test('normalizeOwnPhone: nomor WhatsApp worker Indonesia & luar negeri', () => {
  assert.equal(normalizeOwnPhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeOwnPhone('81234567890'), '6281234567890');
  assert.equal(normalizeOwnPhone('6285137581886'), '6285137581886');
  assert.equal(normalizeOwnPhone('5511987654321'), '5511987654321');
  assert.equal(normalizeOwnPhone('+1 (415) 555-0123'), '14155550123');
  assert.equal(normalizeOwnPhone('60123456789'), '60123456789');
  assert.equal(normalizeOwnPhone('0060123456789'), '60123456789');
  assert.equal(normalizeOwnPhone('8562057462914'), '8562057462914'); // Laos, bukan 62856...
  assert.equal(normalizeOwnPhone('8613812345678'), '8613812345678'); // Tiongkok
  assert.equal(normalizeOwnPhone('123'), null);
});
