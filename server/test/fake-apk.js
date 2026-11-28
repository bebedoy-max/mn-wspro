// APK tiruan untuk tes: ZIP berisi AndroidManifest.xml biner (AXML) dengan package/versionCode/versionName.
import zlib from 'node:zlib';

function axml({ pkg, versionCode, versionName }) {
  const strings = ['versionCode', 'versionName', 'package', 'manifest', versionName, pkg];
  const enc = strings.map((s) => {
    const b = Buffer.alloc(2 + s.length * 2 + 2);
    b.writeUInt16LE(s.length, 0);
    b.write(s, 2, 'utf16le');
    return b;
  });
  const offsets = [];
  let off = 0;
  for (const b of enc) { offsets.push(off); off += b.length; }
  let data = Buffer.concat(enc);
  if (data.length % 4) data = Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]);
  const sp = Buffer.alloc(28 + strings.length * 4);
  sp.writeUInt16LE(0x0001, 0); sp.writeUInt16LE(28, 2);
  sp.writeUInt32LE(sp.length + data.length, 4);
  sp.writeUInt32LE(strings.length, 8); sp.writeUInt32LE(0, 12); sp.writeUInt32LE(0, 16);
  sp.writeUInt32LE(sp.length, 20); sp.writeUInt32LE(0, 24);
  offsets.forEach((o, i) => sp.writeUInt32LE(o, 28 + i * 4));
  const pool = Buffer.concat([sp, data]);

  const rm = Buffer.alloc(16);
  rm.writeUInt16LE(0x0180, 0); rm.writeUInt16LE(8, 2); rm.writeUInt32LE(16, 4);
  rm.writeUInt32LE(0x0101021b, 8); rm.writeUInt32LE(0x0101021c, 12);

  const attrs = [
    [0, 0xffffffff, 0x10, versionCode], // versionCode (int)
    [1, 4, 0x03, 4], // versionName (string)
    [2, 5, 0x03, 5], // package (string)
  ];
  const el = Buffer.alloc(16 + 20 + attrs.length * 20);
  el.writeUInt16LE(0x0102, 0); el.writeUInt16LE(16, 2); el.writeUInt32LE(el.length, 4);
  el.writeUInt32LE(1, 8); el.writeUInt32LE(0xffffffff, 12);
  el.writeUInt32LE(0xffffffff, 16); el.writeUInt32LE(3, 20); // name = "manifest"
  el.writeUInt16LE(20, 24); el.writeUInt16LE(20, 26); el.writeUInt16LE(attrs.length, 28);
  attrs.forEach(([name, raw, type, val], i) => {
    const a = 36 + i * 20;
    el.writeUInt32LE(0xffffffff, a); el.writeUInt32LE(name, a + 4); el.writeUInt32LE(raw, a + 8);
    el.writeUInt16LE(8, a + 12); el.writeUInt8(0, a + 14); el.writeUInt8(type, a + 15); el.writeUInt32LE(val, a + 16);
  });
  const body = Buffer.concat([pool, rm, el]);
  const head = Buffer.alloc(8);
  head.writeUInt16LE(0x0003, 0); head.writeUInt16LE(8, 2); head.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([head, body]);
}

function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name);
    const crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc >>> 0, 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc >>> 0, 16);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data);
    centrals.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export function fakeApk({ pkg = 'com.mnwspro.manual', versionCode = 105, versionName = '1.3.0' } = {}) {
  return zip([
    ['classes.dex', Buffer.alloc(2000, 1)],
    ['AndroidManifest.xml', axml({ pkg, versionCode, versionName })],
  ]);
}
