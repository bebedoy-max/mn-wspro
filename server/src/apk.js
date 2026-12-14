// Baca versionCode, versionName, dan nama paket dari file APK (ZIP -> AndroidManifest.xml biner/AXML).
// Diadaptasi dari parser WS Pro web (src/lib/apk-version.server.ts), ditambah versionCode & package.
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

function manifestFromZip(buf) {
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (name === 'AndroidManifest.xml') {
      if (buf.readUInt32LE(local) !== 0x04034b50) return null;
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + csize);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data);
      return null;
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

function readStrings(x, at) {
  const headerSize = x.readUInt16LE(at + 2);
  const count = x.readUInt32LE(at + 8);
  const utf8 = (x.readUInt32LE(at + 16) & 0x100) !== 0;
  const stringsStart = at + x.readUInt32LE(at + 20);
  const out = [];
  for (let i = 0; i < count; i++) {
    let s = stringsStart + x.readUInt32LE(at + headerSize + i * 4);
    if (utf8) {
      s += x[s] & 0x80 ? 2 : 1;
      let len = x[s];
      if (len & 0x80) { len = ((len & 0x7f) << 8) | x[s + 1]; s += 2; } else s += 1;
      out.push(x.toString('utf8', s, s + len));
    } else {
      let len = x.readUInt16LE(s);
      if (len & 0x8000) { len = ((len & 0x7fff) << 16) | x.readUInt16LE(s + 2); s += 4; } else s += 2;
      out.push(x.toString('utf16le', s, s + len * 2));
    }
  }
  return out;
}

const ATTR = { versionCode: 0x0101021b, versionName: 0x0101021c };

/** @returns {{ versionCode: number|null, versionName: string|null, packageName: string|null } | null} */
export function readApkInfo(apk) {
  try {
    const x = manifestFromZip(apk);
    if (!x || x.length < 8 || x.readUInt16LE(0) !== 0x0003) return null;
    let p = x.readUInt16LE(2);
    let strings = [];
    let resIds = [];
    while (p + 8 <= x.length) {
      const type = x.readUInt16LE(p);
      const size = x.readUInt32LE(p + 4);
      if (size < 8) return null;
      if (type === 0x0001) strings = readStrings(x, p);
      else if (type === 0x0180) {
        const hs = x.readUInt16LE(p + 2);
        resIds = [];
        for (let q = p + hs; q + 4 <= p + size; q += 4) resIds.push(x.readUInt32LE(q));
      } else if (type === 0x0102) {
        const ext = p + x.readUInt16LE(p + 2);
        if (strings[x.readUInt32LE(ext + 4)] === 'manifest') {
          const info = { versionCode: null, versionName: null, packageName: null };
          const attrStart = x.readUInt16LE(ext + 8);
          const attrSize = x.readUInt16LE(ext + 10);
          const attrCount = x.readUInt16LE(ext + 12);
          for (let i = 0; i < attrCount; i++) {
            const a = ext + attrStart + i * attrSize;
            const nameIdx = x.readUInt32LE(a + 4);
            const name = strings[nameIdx];
            const rawIdx = x.readUInt32LE(a + 8);
            const dataType = x[a + 15];
            const data = x.readUInt32LE(a + 16);
            const str = rawIdx !== 0xffffffff ? strings[rawIdx] : dataType === 0x03 ? strings[data] : null;
            if (name === 'versionCode' || resIds[nameIdx] === ATTR.versionCode) {
              info.versionCode = dataType === 0x10 || dataType === 0x11 ? data : Number(str) || null;
            } else if (name === 'versionName' || resIds[nameIdx] === ATTR.versionName) {
              const v = (str ?? '').trim();
              info.versionName = /^[\w.-]{1,30}$/.test(v) ? v : null;
            } else if (name === 'package') {
              info.packageName = str ?? null;
            }
          }
          return info;
        }
      }
      p += size;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * SHA-256 sertifikat penanda tangan APK (skema tanda tangan v2 / v3, "APK Signing Block").
 * Sama dengan nilai yang dilaporkan Android Key Attestation (attestationApplicationId.signature_digests).
 */
export function apkSignerDigests(buf) {
  const out = new Set();
  try {
    const min = Math.max(0, buf.length - 65_557);
    let eocd = -1;
    for (let i = buf.length - 22; i >= min; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return [];
    const cd = buf.readUInt32LE(eocd + 16);
    if (cd < 32 || buf.toString('latin1', cd - 16, cd) !== 'APK Sig Block 42') return [];
    const size = Number(buf.readBigUInt64LE(cd - 24));
    const start = cd - size - 8;
    if (start < 0) return [];
    let p = start + 8;
    const lp = (b, at) => { const n = b.readUInt32LE(at); return [b.subarray(at + 4, at + 4 + n), at + 4 + n]; };
    while (p + 12 <= cd - 24) {
      const len = Number(buf.readBigUInt64LE(p));
      const id = buf.readUInt32LE(p + 8);
      const val = buf.subarray(p + 12, p + 8 + len);
      p += 8 + len;
      if (id !== 0x7109871a && id !== 0xf05368c0) continue; // v2, v3
      const [signers] = lp(val, 0);
      let q = 0;
      while (q + 4 <= signers.length) {
        const [signer, nq] = lp(signers, q);
        q = nq;
        const [signed] = lp(signer, 0);
        const [, afterDigests] = lp(signed, 0);
        const [certs] = lp(signed, afterDigests);
        if (certs.length >= 4) {
          const [cert] = lp(certs, 0);
          out.add(createHash('sha256').update(cert).digest('hex'));
        }
      }
    }
  } catch { /* bukan APK bertanda tangan v2/v3 */ }
  return [...out];
}
