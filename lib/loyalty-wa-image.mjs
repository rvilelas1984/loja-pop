import { encodeJpeg } from './jpeg-encode.mjs';
// Imagem de parabéns da Missão Fidelidade (WhatsApp, stories 1080x1920), personalizada com o primeiro nome.
// Sem bibliotecas: as partes fixas (fundos, carimbos, atlas de letras) são PNGs estáticos do site
// (pasta fidelidade-wa/, gerada por tools/loyalty-wa-assets.cjs). Aqui só se monta o texto variável por
// cima e se grava o PNG, com a compressão nativa do Worker (CompressionStream / DecompressionStream).
export const W = 1080, H = 1920;
export const LOYALTY_WA_DESIGNS = ['a', 'b', 'c'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const LOYALTY_WA_PHRASES = ['{n}, você foi incrível esse mês!', '{n}, que mês incrível!', 'Mandou muito bem, {n}!', '{n}, você é fiel ao Pop!'];

// ---------- PNG ----------
async function streamBytes(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
const be32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
export async function decodePng(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (b[0] !== 0x89 || b[1] !== 0x50) throw Error('PNG_INVALIDO');
  let o = 8, w = 0, h = 0, type = 0, depth = 0, inter = 0; const idat = [];
  while (o < b.length) {
    const len = be32(b, o), kind = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]), d = b.subarray(o + 8, o + 8 + len);
    if (kind === 'IHDR') { w = be32(d, 0); h = be32(d, 4); depth = d[8]; type = d[9]; inter = d[12]; }
    else if (kind === 'IDAT') idat.push(d);
    else if (kind === 'IEND') break;
    o += 12 + len;
  }
  if (depth !== 8 || inter || ![2, 6].includes(type)) throw Error('PNG_FORMATO_NAO_SUPORTADO');
  const zip = new Uint8Array(idat.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of idat) { zip.set(x, p); p += x.length; }
  const raw = await streamBytes(zip, new DecompressionStream('deflate'));
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, px = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) { const s = x * bpp, t = (y * w + x) * 4; px[t] = cur[s]; px[t + 1] = cur[s + 1]; px[t + 2] = cur[s + 2]; px[t + 3] = bpp === 4 ? cur[s + 3] : 255; }
    const tmp = prev; prev = cur; cur = tmp;
  }
  return { w, h, px };
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(kind, data) {
  const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
  v.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = kind.charCodeAt(i); out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
}
// RGB opaco, filtro "Sub" em todas as linhas (comprime bem os degradês).
export async function encodePng({ w, h, px }) {
  const stride = w * 3, raw = new Uint8Array(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1); raw[o] = 1;
    let pr = 0, pg = 0, pb = 0;
    for (let x = 0; x < w; x++) { const s = (y * w + x) * 4, t = o + 1 + x * 3, r = px[s], g = px[s + 1], b = px[s + 2]; raw[t] = (r - pr) & 255; raw[t + 1] = (g - pg) & 255; raw[t + 2] = (b - pb) & 255; pr = r; pg = g; pb = b; }
  }
  const z = await streamBytes(raw, new CompressionStream('deflate'));
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer); v.setUint32(0, w); v.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of parts) { out.set(x, p); p += x.length; }
  return out;
}

// ---------- desenho ----------
const hex = c => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
function blend(img, x, y, rgb, a) {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h || a <= 0) return;
  const i = (y * img.w + x) * 4, k = a >= 1 ? 1 : a;
  img.px[i] += (rgb[0] - img.px[i]) * k; img.px[i + 1] += (rgb[1] - img.px[i + 1]) * k; img.px[i + 2] += (rgb[2] - img.px[i + 2]) * k;
}
// Cobertura (0..1) de um pixel num retângulo arredondado, com borda suave.
function rrCover(px, py, x, y, w, h, r) {
  const cx = Math.min(Math.max(px + .5, x + r), x + w - r), cy = Math.min(Math.max(py + .5, y + r), y + h - r);
  const d = Math.hypot(px + .5 - cx, py + .5 - cy) - r; return Math.max(0, Math.min(1, .5 - d));
}
export function fillRR(img, x, y, w, h, r, color, alpha = 1, color2 = null) {
  const c1 = hex(color), c2 = color2 ? hex(color2) : null;
  for (let py = Math.floor(y); py < Math.ceil(y + h); py++) for (let px = Math.floor(x); px < Math.ceil(x + w); px++) {
    const cov = rrCover(px, py, x, y, w, h, r); if (!cov) continue;
    const t = c2 ? (px - x) / w : 0, rgb = c2 ? [c1[0] + (c2[0] - c1[0]) * t, c1[1] + (c2[1] - c1[1]) * t, c1[2] + (c2[2] - c1[2]) * t] : c1;
    blend(img, px, py, rgb, cov * alpha);
  }
}
function strokeRR(img, x, y, w, h, r, lw, color) {
  const c = hex(color);
  for (let py = Math.floor(y); py < Math.ceil(y + h); py++) for (let px = Math.floor(x); px < Math.ceil(x + w); px++) {
    const outer = rrCover(px, py, x, y, w, h, r), inner = rrCover(px, py, x + lw, y + lw, w - 2 * lw, h - 2 * lw, Math.max(0, r - lw));
    blend(img, px, py, c, outer - inner);
  }
}
// Copia uma imagem RGBA (com escala bilinear se w/h forem dados).
export function blit(img, s, dx, dy, dw = s.w, dh = s.h) {
  const sx = s.w / dw, sy = s.h / dh;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    if (sx === 1 && sy === 1) { const i = (y * s.w + x) * 4; r = s.px[i]; g = s.px[i + 1]; b = s.px[i + 2]; a = s.px[i + 3]; }
    else {
      const fx = Math.max(0, (x + .5) * sx - .5), fy = Math.max(0, (y + .5) * sy - .5), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(s.w - 1, x0 + 1), y1 = Math.min(s.h - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
      for (const [xx, yy, k] of [[x0, y0, (1 - tx) * (1 - ty)], [x1, y0, tx * (1 - ty)], [x0, y1, (1 - tx) * ty], [x1, y1, tx * ty]]) { const i = (yy * s.w + xx) * 4, al = s.px[i + 3] * k; r += s.px[i] * al; g += s.px[i + 1] * al; b += s.px[i + 2] * al; a += al; }
      if (a) { r /= a; g /= a; b /= a; }
    }
    if (a) blend(img, Math.round(dx) + x, Math.round(dy) + y, [r, g, b], a / 255);
  }
}
export const cleanText = (t, glyphs) => [...String(t || '').normalize('NFC')].map(ch => glyphs[ch] ? ch : (glyphs[ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')] ? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '')).join('').replace(/\s+/g, ' ').trim();
export function measure(font, text) { let w = 0; for (const ch of text) w += font.glyphs[ch]?.[3] || 0; return w; }
export function drawText(img, font, text, cx, baseline, color, align = 'center') {
  const rgb = hex(color); let pen = align === 'center' ? cx - measure(font, text) / 2 : cx;
  for (const ch of text) {
    const g = font.glyphs[ch]; if (!g) continue; const [ax, gw, l, adv] = g, ox = Math.round(pen + l), oy = baseline - font.asc;
    for (let y = 0; y < font.h; y++) for (let x = 0; x < gw; x++) { const a = font.img.px[(y * font.img.w + ax + x) * 4 + 3]; if (a) blend(img, ox + x, oy + y, rgb, a / 255); }
    pen += adv;
  }
  return pen;
}
// Escolhe o maior tamanho que cabe na largura; corta o texto se nem o menor couber.
export function fitFont(fonts, keys, text, max) {
  for (const k of keys) if (measure(fonts[k], cleanText(text, fonts[k].glyphs)) <= max) return { font: fonts[k], text: cleanText(text, fonts[k].glyphs) };
  const f = fonts[keys.at(-1)]; let t = cleanText(text, f.glyphs); while (t.length > 3 && measure(f, t + '...') > max) t = t.slice(0, -1).trimEnd();
  return { font: f, text: measure(f, cleanText(text, f.glyphs)) <= max ? t : t + '...' };
}

const STYLE = {
  a: { label: '#ffffff', phraseY: 768, phrase: '#ffffff', top: 830, card: { fill: '#ffffff', band: ['#ffd84d', '#ffb347'] }, header: '#4a1d6e', month: '#3b2450', prize: '#ffffff', tagline: '#ffffff' },
  b: { label: '#52dbe8', phraseY: 648, phrase: '#ffffff', top: 730, card: { fill: '#ffffff', alpha: .07, stroke: '#52dbe8' }, header: '#52dbe8', month: '#ffffff', prize: '#ffffff', tagline: '#cfc4ef' },
  c: { label: '#4a1d6e', phraseY: 676, phrase: '#7b2ff7', top: 760, card: { fill: '#7b2ff7' }, header: '#ffe47e', month: '#ffffff', prize: '#ff2f7d', tagline: '#4a1d6e' }
};
function hash(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
// Modelo e frase variam por aluno e mês (sempre os mesmos para o mesmo aluno no mesmo mês).
export function loyaltyWaPick(seed) { const h = hash(seed); return { design: LOYALTY_WA_DESIGNS[h % 3], phrase: LOYALTY_WA_PHRASES[(h >>> 4) % LOYALTY_WA_PHRASES.length] }; }
export function firstName(name) { const n = String(name || '').trim().split(/\s+/)[0] || ''; return n ? n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1).toLocaleLowerCase('pt-BR') : ''; }

// Carrega o kit uma vez por instância. load(nome) → bytes do arquivo.
const kits = new Map();
export async function loadLoyaltyWaKit(load, key = 'default') {
  if (kits.has(key)) return kits.get(key);
  const p = (async () => {
    const meta = JSON.parse(new TextDecoder().decode(await load('kit.json')));
    const fonts = {}; for (const [k, f] of Object.entries(meta.fonts)) fonts[k] = { ...f, img: await decodePng(await load('f-' + k + '.png')) };
    const sprites = {}; for (const k of meta.sprites) sprites[k] = await decodePng(await load('s-' + k + '.png'));
    const bgs = {}; for (const d of LOYALTY_WA_DESIGNS) bgs[d] = await load('bg-' + d + '.png');
    return { fonts, sprites, bgs };
  })();
  kits.set(key, p); p.catch(() => kits.delete(key)); return p;
}

// d: {name, design?, phrase?, missionName, need, days, month:'YYYY-MM', prize, unit}; format 'jpeg' (padrão, o que o WhatsApp entrega) ou 'png'.
export async function renderLoyaltyWaImage(kit, d, format = 'jpeg') {
  const design = LOYALTY_WA_DESIGNS.includes(d.design) ? d.design : 'a', st = STYLE[design], F = kit.fonts;
  const bg = await decodePng(kit.bgs[design]), img = { w: bg.w, h: bg.h, px: bg.px };
  const gym = d.unit === 'gym', mi = Number(String(d.month || '').slice(5, 7)) - 1, need = Math.max(1, Math.min(40, Number(d.need) || 1));
  drawText(img, F['800-42'], 'CLUB POP · ' + (gym ? 'GYM POP' : 'BIKE POP'), W / 2, 150, st.label);
  const nm = firstName(d.name), phrase = String(d.phrase || LOYALTY_WA_PHRASES[0]).replace('{n}', nm || 'Você').replace(/^Você, /, '');
  const ph = fitFont(F, ['900-72', '900-64', '900-56', '900-48', '900-40'], phrase, 960); drawText(img, ph.font, ph.text, W / 2, st.phraseY, st.phrase);
  // Cartão: altura conforme as linhas de carimbos, sem passar do rodapé.
  const cols = need <= 8 ? 4 : need <= 15 ? 5 : 6, rows = Math.ceil(need / cols), top = st.top, maxGrid = 1470 - top - 250;
  let cell = Math.min(100, Math.floor((820 - (cols - 1) * 22) / cols)); while (cell > 30 && rows * cell + (rows - 1) * Math.round(cell * .22) > maxGrid) cell -= 2;
  const gap = Math.round(cell * .22), gridH = rows * cell + (rows - 1) * gap, cardH = 110 + 40 + gridH + 100, x0 = 110, cw = W - 220;
  if (st.card.stroke) { fillRR(img, x0, top, cw, cardH, 48, st.card.fill, st.card.alpha); strokeRR(img, x0, top, cw, cardH, 48, 4, st.card.stroke); }
  else fillRR(img, x0, top, cw, cardH, 48, st.card.fill);
  if (st.card.band) { const band = { w: img.w, h: img.h, px: img.px }; for (let y = top; y < top + 110; y++) for (let x = x0; x < x0 + cw; x++) { const cov = rrCover(x, y, x0, top, cw, cardH, 48); if (!cov) continue; const t = (x - x0) / cw, a = hex(st.card.band[0]), b = hex(st.card.band[1]); blend(band, x, y, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], cov); } }
  const hd = fitFont(F, ['900-50', '900-40'], '★ ' + String(d.missionName || 'Cartão Fidelidade').toUpperCase() + ' ★', cw - 60);
  drawText(img, hd.font, hd.text, W / 2, top + 73, st.header);
  const gw = cols * cell + (cols - 1) * gap, gx = W / 2 - gw / 2, gy = top + 140, done = kit.sprites[design + '_' + (gym ? 'gym' : 'bike')], gift = kit.sprites[design + '_gift'];
  for (let i = 0; i < need; i++) { const c = i % cols, r = Math.floor(i / cols); blit(img, i === need - 1 ? gift : done, gx + c * (cell + gap), gy + r * (cell + gap), cell, cell); }
  const mf = F['800-46'], ml = cleanText((Number(d.days) || need) + ' aulas em ' + (MONTHS[mi] || 'um mês'), mf.glyphs); drawText(img, mf, ml, W / 2, top + cardH - 45, st.month);
  const bottom = top + cardH, pz = fitFont(F, ['900p-62', '900p-54', '900p-46'], 'Ganhei ' + String(d.prize || 'meu prêmio') + '!', 880);
  const pw = measure(pz.font, pz.text) + 78, pend = drawText(img, pz.font, pz.text, W / 2 - pw / 2, bottom + 130, st.prize, 'left');
  blit(img, kit.sprites.e_gift, pend + 12, bottom + 130 - 52);
  const tf = F['700-42'], tl = gym ? 'Bora treinar comigo?' : 'Bora pedalar comigo?', tw = measure(tf, tl) + 58, tend = drawText(img, tf, tl, W / 2 - tw / 2, bottom + 225, st.tagline, 'left');
  blit(img, kit.sprites.e_heart, tend + 10, bottom + 225 - 38);
  return format === 'png' ? encodePng(img) : encodeJpeg(img, 88);
}
