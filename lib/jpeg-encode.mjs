// Codificador JPEG baseline (4:4:4, Huffman padrão), sem bibliotecas. Usado nas imagens de parabéns do WhatsApp:
// o WhatsApp entrega JPEG com mais segurança que PNG grande. Entrada: {w,h,px} RGBA. Saída: Uint8Array.
const ZZ = [0,1,5,6,14,15,27,28,2,4,7,13,16,26,29,42,3,8,12,17,25,30,41,43,9,11,18,24,31,40,44,53,10,19,23,32,39,45,52,54,20,22,33,38,46,51,55,60,21,34,37,47,50,56,59,61,35,36,48,49,57,58,62,63];
const YQ = [16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99];
const CQ = [17,18,24,47,99,99,99,99,18,21,26,66,99,99,99,99,24,26,56,99,99,99,99,99,47,66,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99,99];
const DC_L_N = [0,0,1,5,1,1,1,1,1,1,0,0,0,0,0,0,0], DC_L_V = [0,1,2,3,4,5,6,7,8,9,10,11];
const AC_L_N = [0,0,2,1,3,3,2,4,3,5,5,4,4,0,0,1,0x7d];
const AC_L_V = [0x01,0x02,0x03,0x00,0x04,0x11,0x05,0x12,0x21,0x31,0x41,0x06,0x13,0x51,0x61,0x07,0x22,0x71,0x14,0x32,0x81,0x91,0xa1,0x08,0x23,0x42,0xb1,0xc1,0x15,0x52,0xd1,0xf0,0x24,0x33,0x62,0x72,0x82,0x09,0x0a,0x16,0x17,0x18,0x19,0x1a,0x25,0x26,0x27,0x28,0x29,0x2a,0x34,0x35,0x36,0x37,0x38,0x39,0x3a,0x43,0x44,0x45,0x46,0x47,0x48,0x49,0x4a,0x53,0x54,0x55,0x56,0x57,0x58,0x59,0x5a,0x63,0x64,0x65,0x66,0x67,0x68,0x69,0x6a,0x73,0x74,0x75,0x76,0x77,0x78,0x79,0x7a,0x83,0x84,0x85,0x86,0x87,0x88,0x89,0x8a,0x92,0x93,0x94,0x95,0x96,0x97,0x98,0x99,0x9a,0xa2,0xa3,0xa4,0xa5,0xa6,0xa7,0xa8,0xa9,0xaa,0xb2,0xb3,0xb4,0xb5,0xb6,0xb7,0xb8,0xb9,0xba,0xc2,0xc3,0xc4,0xc5,0xc6,0xc7,0xc8,0xc9,0xca,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7,0xd8,0xd9,0xda,0xe1,0xe2,0xe3,0xe4,0xe5,0xe6,0xe7,0xe8,0xe9,0xea,0xf1,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,0xf8,0xf9,0xfa];
const DC_C_N = [0,0,3,1,1,1,1,1,1,1,1,1,0,0,0,0,0], DC_C_V = [0,1,2,3,4,5,6,7,8,9,10,11];
const AC_C_N = [0,0,2,1,2,4,4,3,4,7,5,4,4,0,1,2,0x77];
const AC_C_V = [0x00,0x01,0x02,0x03,0x11,0x04,0x05,0x21,0x31,0x06,0x12,0x41,0x51,0x07,0x61,0x71,0x13,0x22,0x32,0x81,0x08,0x14,0x42,0x91,0xa1,0xb1,0xc1,0x09,0x23,0x33,0x52,0xf0,0x15,0x62,0x72,0xd1,0x0a,0x16,0x24,0x34,0xe1,0x25,0xf1,0x17,0x18,0x19,0x1a,0x26,0x27,0x28,0x29,0x2a,0x35,0x36,0x37,0x38,0x39,0x3a,0x43,0x44,0x45,0x46,0x47,0x48,0x49,0x4a,0x53,0x54,0x55,0x56,0x57,0x58,0x59,0x5a,0x63,0x64,0x65,0x66,0x67,0x68,0x69,0x6a,0x73,0x74,0x75,0x76,0x77,0x78,0x79,0x7a,0x82,0x83,0x84,0x85,0x86,0x87,0x88,0x89,0x8a,0x92,0x93,0x94,0x95,0x96,0x97,0x98,0x99,0x9a,0xa2,0xa3,0xa4,0xa5,0xa6,0xa7,0xa8,0xa9,0xaa,0xb2,0xb3,0xb4,0xb5,0xb6,0xb7,0xb8,0xb9,0xba,0xc2,0xc3,0xc4,0xc5,0xc6,0xc7,0xc8,0xc9,0xca,0xd2,0xd3,0xd4,0xd5,0xd6,0xd7,0xd8,0xd9,0xda,0xe2,0xe3,0xe4,0xe5,0xe6,0xe7,0xe8,0xe9,0xea,0xf2,0xf3,0xf4,0xf5,0xf6,0xf7,0xf8,0xf9,0xfa];
function huff(nrcodes, values) {
  const t = []; let code = 0, k = 0;
  for (let len = 1; len <= 16; len++) { for (let j = 0; j < nrcodes[len]; j++) { t[values[k++]] = [code, len]; code++; } code <<= 1; }
  return t;
}
const DC_Y = huff(DC_L_N, DC_L_V), AC_Y = huff(AC_L_N, AC_L_V), DC_C = huff(DC_C_N, DC_C_V), AC_C = huff(AC_C_N, AC_C_V);
function scaled(table, q) {
  const s = q < 50 ? Math.floor(5000 / q) : Math.floor(200 - q * 2), out = new Array(64);
  for (let i = 0; i < 64; i++) out[ZZ[i]] = Math.min(255, Math.max(1, Math.floor((table[i] * s + 50) / 100)));
  return out;
}
const AAN = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.541196100, 0.275899379];
function fdtbl(q) { const f = new Float64Array(64); let k = 0; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { f[k] = 1 / (q[ZZ[k]] * AAN[r] * AAN[c] * 8); k++; } return f; }
function fdct(d, fd, out) {
  for (let o = 0; o < 64; o += 8) {
    const t0 = d[o] + d[o + 7], t7 = d[o] - d[o + 7], t1 = d[o + 1] + d[o + 6], t6 = d[o + 1] - d[o + 6], t2 = d[o + 2] + d[o + 5], t5 = d[o + 2] - d[o + 5], t3 = d[o + 3] + d[o + 4], t4 = d[o + 3] - d[o + 4];
    let t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2;
    d[o] = t10 + t11; d[o + 4] = t10 - t11; const z1 = (t12 + t13) * 0.707106781; d[o + 2] = t13 + z1; d[o + 6] = t13 - z1;
    t10 = t4 + t5; t11 = t5 + t6; t12 = t6 + t7;
    const z5 = (t10 - t12) * 0.382683433, z2 = 0.541196100 * t10 + z5, z4 = 1.306562965 * t12 + z5, z3 = t11 * 0.707106781, z11 = t7 + z3, z13 = t7 - z3;
    d[o + 5] = z13 + z2; d[o + 3] = z13 - z2; d[o + 1] = z11 + z4; d[o + 7] = z11 - z4;
  }
  for (let o = 0; o < 8; o++) {
    const t0 = d[o] + d[o + 56], t7 = d[o] - d[o + 56], t1 = d[o + 8] + d[o + 48], t6 = d[o + 8] - d[o + 48], t2 = d[o + 16] + d[o + 40], t5 = d[o + 16] - d[o + 40], t3 = d[o + 24] + d[o + 32], t4 = d[o + 24] - d[o + 32];
    let t10 = t0 + t3, t13 = t0 - t3, t11 = t1 + t2, t12 = t1 - t2;
    d[o] = t10 + t11; d[o + 32] = t10 - t11; const z1 = (t12 + t13) * 0.707106781; d[o + 16] = t13 + z1; d[o + 48] = t13 - z1;
    t10 = t4 + t5; t11 = t5 + t6; t12 = t6 + t7;
    const z5 = (t10 - t12) * 0.382683433, z2 = 0.541196100 * t10 + z5, z4 = 1.306562965 * t12 + z5, z3 = t11 * 0.707106781, z11 = t7 + z3, z13 = t7 - z3;
    d[o + 40] = z13 + z2; d[o + 24] = z13 - z2; d[o + 8] = z11 + z4; d[o + 56] = z11 - z4;
  }
  for (let i = 0; i < 64; i++) { const v = d[i] * fd[i]; out[i] = v > 0 ? Math.floor(v + 0.5) : Math.ceil(v - 0.5); }
}
export function encodeJpeg({ w, h, px }, quality = 88) {
  const yq = scaled(YQ, quality), cq = scaled(CQ, quality), fy = fdtbl(yq), fc = fdtbl(cq);
  const bytes = []; let buf = 0, bits = 0;
  const put = (code, len) => { buf = (buf << len) | code; bits += len; while (bits >= 8) { const b = (buf >> (bits - 8)) & 255; bytes.push(b); if (b === 255) bytes.push(0); bits -= 8; } buf &= (1 << bits) - 1; };
  const cat = v => { let a = Math.abs(v), n = 0; while (a) { n++; a >>= 1; } return n; };
  const enc = (v, n) => v < 0 ? (v - 1) & ((1 << n) - 1) : v;
  const blk = new Float64Array(64), q = new Int32Array(64);
  const code = (fd, dc, ac, prev) => {
    fdct(blk, fd, q);
    const zz = new Int32Array(64); for (let i = 0; i < 64; i++) zz[ZZ[i]] = q[i];
    const diff = zz[0] - prev, n = cat(diff); put(...dc[n]); if (n) put(enc(diff, n), n);
    let end = 63; while (end > 0 && !zz[end]) end--;
    for (let i = 1; i <= end; i++) {
      let run = 0; while (!zz[i] && i <= end) { run++; i++; }
      while (run >= 16) { put(...ac[0xf0]); run -= 16; }
      const m = cat(zz[i]); put(...ac[(run << 4) | m]); put(enc(zz[i], m), m);
    }
    if (end < 63) put(...ac[0]);
    return zz[0];
  };
  let py = 0, pu = 0, pv = 0;
  const Y = new Float64Array(64), U = new Float64Array(64), V = new Float64Array(64);
  for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) {
    for (let k = 0; k < 64; k++) {
      const x = Math.min(w - 1, bx + (k & 7)), y = Math.min(h - 1, by + (k >> 3)), i = (y * w + x) * 4, r = px[i], g = px[i + 1], b = px[i + 2];
      Y[k] = 0.299 * r + 0.587 * g + 0.114 * b - 128; U[k] = -0.16874 * r - 0.33126 * g + 0.5 * b; V[k] = 0.5 * r - 0.41869 * g - 0.08131 * b;
    }
    blk.set(Y); py = code(fy, DC_Y, AC_Y, py); blk.set(U); pu = code(fc, DC_C, AC_C, pu); blk.set(V); pv = code(fc, DC_C, AC_C, pv);
  }
  if (bits) put((1 << (8 - bits)) - 1, 8 - bits);
  const head = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  head.push(0xff, 0xdb, 0, 132, 0, ...yq, 1, ...cq);
  head.push(0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1);
  const dht = (cls, n, v) => [cls, ...n.slice(1), ...v];
  const tables = [...dht(0x00, DC_L_N, DC_L_V), ...dht(0x10, AC_L_N, AC_L_V), ...dht(0x01, DC_C_N, DC_C_V), ...dht(0x11, AC_C_N, AC_C_V)];
  head.push(0xff, 0xc4, (tables.length + 2) >> 8, (tables.length + 2) & 255, ...tables);
  head.push(0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0);
  const out = new Uint8Array(head.length + bytes.length + 2); out.set(head); out.set(bytes, head.length); out[out.length - 2] = 0xff; out[out.length - 1] = 0xd9;
  return out;
}
