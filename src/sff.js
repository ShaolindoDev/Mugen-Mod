'use strict';
// Extracts the small portrait (9000,0, fallback 9000,1) from SFF v1 (PCX)
// and SFF v2 (raw / RLE8 / PNG). Returns a PNG data URL or null.
const fs = require('fs');
const zlib = require('zlib');

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function rgbaToPng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
function indexedToRgba(w, h, idx, palette, transparentZero = true) {
  const rgba = Buffer.alloc(w * h * 4);
  // Paletas do MUGEN 1.1 cru vêm com alpha 0 em tudo: trata como opaco.
  let paletteHasAlpha = false;
  for (let c = 1; c < 256; c++) if (palette[c * 4 + 3]) { paletteHasAlpha = true; break; }
  for (let i = 0; i < w * h; i++) {
    const c = idx[i] || 0, p = c * 4;
    rgba[i * 4] = palette[p] || 0; rgba[i * 4 + 1] = palette[p + 1] || 0; rgba[i * 4 + 2] = palette[p + 2] || 0;
    rgba[i * 4 + 3] = transparentZero && c === 0 ? 0 : (!paletteHasAlpha || palette[p + 3] === undefined ? 255 : palette[p + 3]);
  }
  return rgba;
}

// ---- PCX (SFF v1) ----
function decodePcx(buf, paletteOverride) {
  if (buf.length < 128 || buf[0] !== 0x0a) return null;
  const xmin = buf.readUInt16LE(4), ymin = buf.readUInt16LE(6);
  const xmax = buf.readUInt16LE(8), ymax = buf.readUInt16LE(10);
  const w = xmax - xmin + 1, h = ymax - ymin + 1;
  const planes = buf[65], bytesPerLine = buf.readUInt16LE(66);
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096 || planes < 1) return null;
  const idx = Buffer.alloc(w * h);
  let pos = 128;
  const rowBytes = bytesPerLine * planes;
  const scan = Buffer.alloc(rowBytes);
  for (let y = 0; y < h; y++) {
    let filled = 0;
    while (filled < rowBytes && pos < buf.length) {
      let b = buf[pos++];
      if ((b & 0xc0) === 0xc0) {
        const count = b & 0x3f; b = buf[pos++];
        for (let i = 0; i < count && filled < rowBytes; i++) scan[filled++] = b;
      } else scan[filled++] = b;
    }
    // 8-bit single plane is the MUGEN norm; take plane 0.
    for (let x = 0; x < w; x++) idx[y * w + x] = scan[x] || 0;
  }
  let palette = paletteOverride;
  if (!palette) {
    palette = Buffer.alloc(256 * 4);
    // 256-colour palette: 0x0c marker + 768 bytes at end of PCX data.
    const start = buf.length - 769;
    if (start > 128 && buf[start] === 0x0c) {
      for (let i = 0; i < 256; i++) {
        palette[i * 4] = buf[start + 1 + i * 3];
        palette[i * 4 + 1] = buf[start + 2 + i * 3];
        palette[i * 4 + 2] = buf[start + 3 + i * 3];
        palette[i * 4 + 3] = 255;
      }
    } else { // grayscale fallback
      for (let i = 0; i < 256; i++) { palette[i * 4] = palette[i * 4 + 1] = palette[i * 4 + 2] = i; palette[i * 4 + 3] = 255; }
    }
  }
  return { w, h, rgba: indexedToRgba(w, h, idx, palette) };
}

// Minimal PNG decoder for indexed (colour type 3) sprites: SFF v2 PNG8
// portraits often carry a dummy PLTE and take colours from the SFF palette.
function decodePngIndexed(buf) {
  if (buf.length < 8 || buf[0] !== 137 || buf[1] !== 80) return null;
  let pos = 8, w = 0, h = 0, bitDepth = 8, colorType = 3;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!w || !h || colorType !== 3 || ![1, 2, 4, 8].includes(bitDepth)) return null;
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch { return null; }
  const bpp = 1, rowBytes = Math.ceil(w * bitDepth / 8);
  const rows = [];
  let p = 0;
  for (let y = 0; y < h; y++) {
    const filter = raw[p++], row = Buffer.from(raw.subarray(p, p + rowBytes)); p += rowBytes;
    const prev = rows[y - 1];
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? row[x - bpp] : 0, b = prev ? prev[x] : 0, c = prev && x >= bpp ? prev[x - bpp] : 0;
      if (filter === 1) row[x] = (row[x] + a) & 0xff;
      else if (filter === 2) row[x] = (row[x] + b) & 0xff;
      else if (filter === 3) row[x] = (row[x] + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        row[x] = (row[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
      }
    }
    rows.push(row);
  }
  const idx = Buffer.alloc(w * h);
  const perByte = 8 / bitDepth, mask = (1 << bitDepth) - 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (bitDepth === 8) idx[y * w + x] = rows[y][x];
    else {
      const byte = rows[y][Math.floor(x / perByte)];
      const shift = 8 - bitDepth * ((x % perByte) + 1);
      idx[y * w + x] = (byte >> shift) & mask;
    }
  }
  return { w, h, idx };
}

function readAt(fd, len, pos) {
  const buf = Buffer.alloc(len);
  const n = fs.readSync(fd, buf, 0, len, pos);
  return buf.subarray(0, n);
}

function spriteV1(fd, fileSize, group, item) {
  const head = readAt(fd, 512, 0);
  if (head.length < 32) return null;
  const numImages = head.readUInt32LE(20);
  let offset = head.readUInt32LE(24);
  const sprites = [];
  let guard = 0;
  while (offset > 0 && offset + 32 <= fileSize && guard++ < Math.max(numImages, 1) + 5 && guard < 20000) {
    const sub = readAt(fd, 32, offset);
    if (sub.length < 32) break;
    sprites.push({
      offset, next: sub.readUInt32LE(0), len: sub.readUInt32LE(4),
      axisX: sub.readInt16LE(8), axisY: sub.readInt16LE(10),
      group: sub.readUInt16LE(12), item: sub.readUInt16LE(14),
      linked: sub.readUInt16LE(16), samePal: sub[18],
    });
    if (!sub.readUInt32LE(0) || sub.readUInt32LE(0) === offset) break;
    offset = sub.readUInt32LE(0);
  }
  const find = (g, i) => sprites.find(s => s.group === g && s.item === i);
  let target = find(group, item);
  if (!target) return null;
  let hops = 0;
  while (target && target.len === 0 && hops++ < 10) target = sprites[target.linked];
  if (!target || !target.len) return null;
  // Shared palette: borrow palette from the nearest previous sprite that has one.
  let palette = null;
  if (target.samePal) {
    const ti = sprites.indexOf(target);
    for (let i = ti - 1; i >= 0 && !palette; i--) {
      const s = sprites[i];
      if (s.len > 769 && !s.samePal) {
        const tail = readAt(fd, 769, s.offset + 32 + s.len - 769);
        if (tail.length === 769 && tail[0] === 0x0c) {
          palette = Buffer.alloc(256 * 4);
          for (let c = 0; c < 256; c++) {
            palette[c * 4] = tail[1 + c * 3]; palette[c * 4 + 1] = tail[2 + c * 3];
            palette[c * 4 + 2] = tail[3 + c * 3]; palette[c * 4 + 3] = 255;
          }
        }
      }
    }
  }
  const data = readAt(fd, Math.min(target.len, 8 * 1024 * 1024), target.offset + 32);
  const img = decodePcx(data, palette);
  return img ? { png: rgbaToPng(img.w, img.h, img.rgba), w: img.w, h: img.h, axisX: target.axisX, axisY: target.axisY } : null;
}

// ---- SFF v2 ----
function decodeRle8(buf, expected) {
  const out = Buffer.alloc(expected);
  let pos = 0, filled = 0;
  while (pos < buf.length && filled < expected) {
    const b = buf[pos++];
    if ((b & 0xc0) === 0x40) {
      const count = b & 0x3f, val = buf[pos++];
      for (let i = 0; i < count && filled < expected; i++) out[filled++] = val;
    } else out[filled++] = b;
  }
  return out;
}

function decodeRle5(buf, expected) {
  const out = Buffer.alloc(expected);
  let i = 0, j = 0;
  const next = () => buf[Math.min(i++, buf.length - 1)] || 0;
  while (j < expected && i < buf.length) {
    let rl = next();
    const dl0 = buf[Math.min(i, buf.length - 1)] || 0;
    let dl = dl0 & 0x7f, c = 0;
    if (dl0 >> 7) { i++; c = next(); } else i++;
    for (;;) {
      if (j < expected) out[j++] = c;
      if (--rl < 0) {
        if (--dl < 0) break;
        const b = next(); c = b & 0x1f; rl = b >> 5;
      }
    }
  }
  return out;
}
function decodeLz5(buf, expected) {
  const out = Buffer.alloc(expected);
  if (!buf.length) return out;
  let i = 0, j = 0, n = 0;
  let ct = buf[i++], cts = 0, rb = 0, rbc = 0;
  const byteAt = () => buf[Math.min(i, buf.length - 1)] || 0;
  while (j < expected && i <= buf.length) {
    let d = byteAt(); if (i < buf.length - 1) i++;
    if (ct & (1 << cts)) {
      if ((d & 0x3f) === 0) {
        d = ((d << 2) | byteAt()) + 1; if (i < buf.length - 1) i++;
        n = byteAt() + 2; if (i < buf.length - 1) i++;
      } else {
        rb |= (d & 0xc0) >> rbc; rbc += 2; n = d & 0x3f;
        if (rbc < 8) { d = byteAt() + 1; if (i < buf.length - 1) i++; }
        else { d = rb + 1; rb = 0; rbc = 0; }
      }
      for (;;) {
        if (j < expected) { out[j] = out[j - d] || 0; j++; }
        if (--n < 0) break;
      }
    } else {
      if ((d & 0xe0) === 0) { n = byteAt() + 8; if (i < buf.length - 1) i++; }
      else { n = d >> 5; d &= 0x1f; }
      for (; n > 0; n--) if (j < expected) out[j++] = d;
    }
    if (++cts >= 8) { ct = byteAt(); cts = 0; if (i < buf.length - 1) i++; }
  }
  return out;
}

function spriteV2(fd, fileSize, group, item) {
  const head = readAt(fd, 512, 0);
  if (head.length < 68) return null;
  // v2 header: first sprite/palette tables at 36/44, ldata/tdata at 52/60.
  const firstSprite = head.readUInt32LE(36), totalSprites = head.readUInt32LE(40);
  const firstPal = head.readUInt32LE(44), totalPals = head.readUInt32LE(48);
  const ldata = head.readUInt32LE(52), tdata = head.readUInt32LE(60);
  if (!firstSprite || totalSprites > 100000 || firstSprite + totalSprites * 28 > fileSize + 28) return null;
  const nodesBuf = readAt(fd, totalSprites * 28, firstSprite);
  const sprites = [];
  for (let i = 0; i < totalSprites; i++) {
    const o = i * 28; if (o + 28 > nodesBuf.length) break;
    sprites.push({
      group: nodesBuf.readUInt16LE(o), item: nodesBuf.readUInt16LE(o + 2),
      w: nodesBuf.readUInt16LE(o + 4), h: nodesBuf.readUInt16LE(o + 6),
      axisX: nodesBuf.readInt16LE(o + 8), axisY: nodesBuf.readInt16LE(o + 10),
      linked: nodesBuf.readUInt16LE(o + 12), fmt: nodesBuf[o + 14], depth: nodesBuf[o + 15],
      dataOffset: nodesBuf.readUInt32LE(o + 16), dataLength: nodesBuf.readUInt32LE(o + 20),
      palIndex: nodesBuf.readUInt16LE(o + 24), flags: nodesBuf.readUInt16LE(o + 26),
    });
  }
  let target = sprites.find(s => s.group === group && s.item === item);
  let hops = 0;
  while (target && target.dataLength === 0 && hops++ < 10) target = sprites[target.linked];
  if (!target || !target.w || !target.h || target.w > 4096 || target.h > 4096) return null;

  const base = (target.flags & 1) === 0 ? ldata : tdata;
  let data = readAt(fd, Math.min(target.dataLength, 16 * 1024 * 1024), base + target.dataOffset);
  // Compressed blocks carry a 4-byte uncompressed length prefix.
  const isPng = b => b.length > 8 && b[0] === 137 && b[1] === 80 && b[2] === 78 && b[3] === 71;
  const pngData = isPng(data) ? data : (data.length > 4 && isPng(data.subarray(4)) ? data.subarray(4) : null);
  let pixels = data;
  if (target.fmt === 10 && pngData) {
    const decoded = decodePngIndexed(pngData);
    if (!decoded) return { png: pngData, w: target.w, h: target.h, axisX: target.axisX, axisY: target.axisY };
    pixels = decoded.idx; // colours come from the SFF palette below
  } else if (pngData) return { png: pngData, w: target.w, h: target.h, axisX: target.axisX, axisY: target.axisY };
  else if (target.fmt >= 10) return null;
  if (target.fmt === 2) pixels = decodeRle8(data.subarray(4), target.w * target.h);
  else if (target.fmt === 3) pixels = decodeRle5(data.subarray(4), target.w * target.h);
  else if (target.fmt === 4) pixels = decodeLz5(data.subarray(4), target.w * target.h);
  else if (target.fmt !== 0 && target.fmt !== 10) return null;
  else if (pixels.length >= target.w * target.h + 4 && target.depth === 8) {
    // raw blocks may or may not carry the length prefix; prefer exact size match
    if (pixels.length !== target.w * target.h) pixels = pixels.subarray(4);
  }

  if (target.depth === 32 || target.depth === 24) {
    const bpp = target.depth / 8, rgba = Buffer.alloc(target.w * target.h * 4);
    const src = pixels.length >= target.w * target.h * bpp ? pixels : pixels.subarray(4);
    for (let i = 0; i < target.w * target.h; i++) {
      rgba[i * 4] = src[i * bpp] || 0; rgba[i * 4 + 1] = src[i * bpp + 1] || 0;
      rgba[i * 4 + 2] = src[i * bpp + 2] || 0; rgba[i * 4 + 3] = bpp === 4 ? (src[i * bpp + 3] ?? 255) : 255;
    }
    return { png: rgbaToPng(target.w, target.h, rgba), w: target.w, h: target.h, axisX: target.axisX, axisY: target.axisY };
  }
  // Indexed: resolve palette node.
  let palette = null;
  if (firstPal && totalPals && target.palIndex < totalPals) {
    const palNode = readAt(fd, 16, firstPal + target.palIndex * 16);
    if (palNode.length === 16) {
      const numColors = palNode.readUInt16LE(4);
      const palOff = palNode.readUInt32LE(8), palLen = palNode.readUInt32LE(12);
      const raw = readAt(fd, Math.min(palLen, 256 * 4), ldata + palOff);
      palette = Buffer.alloc(256 * 4);
      const n = Math.min(numColors || 256, 256, Math.floor(raw.length / 4));
      for (let i = 0; i < n; i++) raw.copy(palette, i * 4, i * 4, i * 4 + 4);
      for (let i = n; i < 256; i++) palette[i * 4 + 3] = 255;
    }
  }
  if (!palette) {
    palette = Buffer.alloc(256 * 4);
    for (let i = 0; i < 256; i++) { palette[i * 4] = palette[i * 4 + 1] = palette[i * 4 + 2] = i; palette[i * 4 + 3] = 255; }
  }
  const rgba = indexedToRgba(target.w, target.h, pixels, palette);
  return { png: rgbaToPng(target.w, target.h, rgba), w: target.w, h: target.h, axisX: target.axisX, axisY: target.axisY };
}

const spriteCache = new Map();
function extractSprite(sffPath, group, item) {
  let cacheKey = null;
  try { const st = fs.statSync(sffPath); cacheKey = `${sffPath}|${st.mtimeMs}|${st.size}|${group},${item}`; } catch {}
  if (cacheKey && spriteCache.has(cacheKey)) return spriteCache.get(cacheKey);
  const result = extractSpriteUncached(sffPath, group, item);
  if (cacheKey) { if (spriteCache.size > 4000) spriteCache.clear(); spriteCache.set(cacheKey, result); }
  return result;
}
function extractSpriteUncached(sffPath, group, item) {
  let fd;
  try {
    fd = fs.openSync(sffPath, 'r');
    const size = fs.fstatSync(fd).size;
    const head = readAt(fd, 16, 0);
    if (head.length < 16 || head.toString('ascii', 0, 11) !== 'ElecbyteSpr') return null;
    // Version bytes are stored reversed: [0,1,0,2] = SFF 2.0.1, [0,1,0,1] = 1.0.1.
    const major = head[15] || head[12];
    const spr = major >= 2 ? spriteV2(fd, size, group, item) : spriteV1(fd, size, group, item);
    if (!spr) return null;
    return { img: 'data:image/png;base64,' + spr.png.toString('base64'),
      w: spr.w, h: spr.h, axisX: spr.axisX || 0, axisY: spr.axisY || 0 };
  } catch { return null; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
function extractPortraitInfo(sffPath) {
  return extractSprite(sffPath, 9000, 0) || extractSprite(sffPath, 9000, 1);
}
function extractPortrait(sffPath) {
  const info = extractPortraitInfo(sffPath);
  return info ? info.img : null;
}

module.exports = { extractPortrait, extractPortraitInfo, extractSprite, decodePcx, decodeRle8, rgbaToPng, replacePortraits };

// ---- Writing portraits back into the char .sff (Fighter Factory style) ----
function quantizeIndexed(w, h, rgba) {
  const colors = new Map();
  for (let i = 0; i < w * h; i++) {
    if (rgba[i * 4 + 3] < 128) continue;
    const key = (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2];
    colors.set(key, (colors.get(key) || 0) + 1);
  }
  let palette = [...colors.keys()].map(k => [(k >> 16) & 255, (k >> 8) & 255, k & 255]);
  if (palette.length > 255) {
    // Median-cut to 255 colours (index 0 stays transparent).
    let boxes = [palette];
    while (boxes.length < 255) {
      let bi = -1, best = -1, ch = 0;
      boxes.forEach((box, i) => {
        if (box.length < 2) return;
        for (let c = 0; c < 3; c++) {
          const vals = box.map(p => p[c]);
          const range = Math.max(...vals) - Math.min(...vals);
          if (range > best) { best = range; bi = i; ch = c; }
        }
      });
      if (bi < 0) break;
      const box = boxes.splice(bi, 1)[0].sort((a, b) => a[ch] - b[ch]);
      const mid = Math.floor(box.length / 2);
      boxes.push(box.slice(0, mid), box.slice(mid));
    }
    palette = boxes.map(box => [0, 1, 2].map(c =>
      Math.round(box.reduce((s, p) => s + p[c], 0) / box.length)));
  }
  const idx = Buffer.alloc(w * h);
  const cache = new Map();
  for (let i = 0; i < w * h; i++) {
    if (rgba[i * 4 + 3] < 128) { idx[i] = 0; continue; }
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    const key = (r << 16) | (g << 8) | b;
    let best = cache.get(key);
    if (best === undefined) {
      let bd = Infinity; best = 1;
      palette.forEach((p, pi) => {
        const d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2;
        if (d < bd) { bd = d; best = pi + 1; }
      });
      cache.set(key, best);
    }
    idx[i] = best;
  }
  const pal = Buffer.alloc(768);
  palette.forEach((p, i) => { pal[(i + 1) * 3] = p[0]; pal[(i + 1) * 3 + 1] = p[1]; pal[(i + 1) * 3 + 2] = p[2]; });
  return { idx, pal };
}
function encodePcx(w, h, rgba) {
  const { idx, pal } = quantizeIndexed(w, h, rgba);
  const bytesPerLine = w + (w % 2);
  const head = Buffer.alloc(128);
  head[0] = 0x0a; head[1] = 5; head[2] = 1; head[3] = 8;
  head.writeUInt16LE(0, 4); head.writeUInt16LE(0, 6);
  head.writeUInt16LE(w - 1, 8); head.writeUInt16LE(h - 1, 10);
  head.writeUInt16LE(72, 12); head.writeUInt16LE(72, 14);
  head[65] = 1; head.writeUInt16LE(bytesPerLine, 66); head.writeUInt16LE(1, 68);
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(bytesPerLine);
    idx.copy(row, 0, y * w, y * w + w);
    let x = 0;
    while (x < bytesPerLine) {
      let run = 1;
      while (x + run < bytesPerLine && row[x + run] === row[x] && run < 63) run++;
      if (run > 1 || (row[x] & 0xc0) === 0xc0) rows.push(Buffer.from([0xc0 | run, row[x]]));
      else rows.push(Buffer.from([row[x]]));
      x += run;
    }
  }
  return Buffer.concat([head, ...rows, Buffer.from([0x0c]), pal]);
}
function replacePortraits(sffPath, portraits) {
  const buf = fs.readFileSync(sffPath);
  if (buf.length < 16 || buf.toString('ascii', 0, 11) !== 'ElecbyteSpr') throw new Error('Arquivo .sff inválido.');
  const major = buf[15] || buf[12];
  let out;
  if (major >= 2) {
    out = Buffer.from(buf);
    const firstSprite = buf.readUInt32LE(36), totalSprites = buf.readUInt32LE(40);
    const tdata = Number(buf.readBigUInt64LE(60));
    const appended = [];
    let appendBase = buf.length;
    for (const p of portraits) {
      let nodeOff = -1;
      for (let i = 0; i < totalSprites; i++) {
        const o = firstSprite + i * 28;
        if (buf.readUInt16LE(o) === 9000 && buf.readUInt16LE(o + 2) === p.item) { nodeOff = o; break; }
      }
      if (nodeOff < 0) throw new Error(`Sprite 9000,${p.item} não existe no .sff desse char.`);
      const png = rgbaToPng(p.w, p.h, p.rgba);
      out.writeUInt16LE(p.w, nodeOff + 4); out.writeUInt16LE(p.h, nodeOff + 6);
      out.writeInt16LE(Math.round(p.axisX), nodeOff + 8); out.writeInt16LE(Math.round(p.axisY), nodeOff + 10);
      out.writeUInt16LE(0, nodeOff + 12); // not linked
      out[nodeOff + 14] = 12; // PNG32
      out[nodeOff + 15] = 32;
      out.writeUInt32LE(appendBase - tdata, nodeOff + 16);
      out.writeUInt32LE(png.length, nodeOff + 20);
      out.writeUInt16LE(0, nodeOff + 24);
      out.writeUInt16LE(1, nodeOff + 26); // data in tdata
      appended.push(png); appendBase += png.length;
    }
    out = Buffer.concat([out, ...appended]);
  } else {
    const numImages = buf.readUInt32LE(20);
    let offset = buf.readUInt32LE(24);
    const firstOffset = offset;
    const sprites = [];
    let guard = 0;
    while (offset > 0 && offset + 32 <= buf.length && guard++ < Math.max(numImages, 1) + 5 && guard < 20000) {
      const len = buf.readUInt32LE(offset + 4);
      sprites.push({
        head: Buffer.from(buf.subarray(offset, offset + 32)),
        data: Buffer.from(buf.subarray(offset + 32, offset + 32 + len)),
        group: buf.readUInt16LE(offset + 12), item: buf.readUInt16LE(offset + 14),
      });
      const next = buf.readUInt32LE(offset);
      if (!next || next === offset) break;
      offset = next;
    }
    for (const p of portraits) {
      let spr = sprites.find(s => s.group === 9000 && s.item === p.item);
      if (!spr) {
        const head = Buffer.alloc(32);
        head.writeUInt16LE(9000, 12); head.writeUInt16LE(p.item, 14);
        spr = { head, data: Buffer.alloc(0), group: 9000, item: p.item };
        sprites.push(spr);
      }
      spr.data = encodePcx(p.w, p.h, p.rgba);
      spr.head.writeInt16LE(Math.round(p.axisX), 8);
      spr.head.writeInt16LE(Math.round(p.axisY), 10);
      spr.head[18] = 0; // own palette
    }
    const parts = [Buffer.from(buf.subarray(0, firstOffset))];
    let pos = firstOffset;
    sprites.forEach((spr, i) => {
      const next = i === sprites.length - 1 ? 0 : pos + 32 + spr.data.length;
      spr.head.writeUInt32LE(next, 0);
      spr.head.writeUInt32LE(spr.data.length, 4);
      parts.push(spr.head, spr.data);
      pos = next;
    });
    out = Buffer.concat(parts);
    out.writeUInt32LE(sprites.length, 20);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupPath = `${sffPath}.bak-${stamp}`;
  fs.copyFileSync(sffPath, backupPath);
  fs.writeFileSync(sffPath, out);
  return { backupPath };
}
