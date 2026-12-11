// Draws the Parley mascot ("Pip") into PNG icons without extra dependencies.
// Usage: node scripts/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/desktop/resources');
mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Shape in a 40x40 design space (same as the React mascot).
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inTail(x, y) {
  // triangle (12,29) (19,29) (12,36)
  return y >= 29 && y <= 36 && x >= 12 && x <= 19 - (y - 29);
}
function inEye(x, y, cx) {
  return ((x - cx) / 2.6) ** 2 + ((y - 18) / 3.1) ** 2 <= 1;
}
function sample(x, y) {
  if (inEye(x, y, 15) || inEye(x, y, 25)) return [14, 26, 28];
  if (inRoundRect(x, y, 2, 6, 38, 30, 6.5) || inTail(x, y)) {
    const t = (x + y) / 80; // gradient
    return [Math.round(111 + (42 - 111) * t), Math.round(227 + (168 - 227) * t), Math.round(210 + (151 - 210) * t)];
  }
  return null;
}
function render(size, pad = 0) {
  const ss = 4;
  const buf = Buffer.alloc(size * size * 4);
  const scale = (40 - 0) / (size - pad * 2);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px - pad + (sx + 0.5) / ss) * scale;
          const y = (py - pad + (sy + 0.5) / ss) * scale;
          const c = sample(x, y);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
        }
      }
      const i = (py * size + px) * 4;
      if (a) {
        buf[i] = Math.round(r / a); buf[i + 1] = Math.round(g / a); buf[i + 2] = Math.round(b / a);
        buf[i + 3] = Math.round((a / (ss * ss)) * 255);
      }
    }
  }
  return png(size, buf);
}

writeFileSync(join(out, 'tray.png'), render(32, 1));
writeFileSync(join(out, 'tray@2x.png'), render(64, 2));
writeFileSync(join(out, 'icon.png'), render(256, 8));
console.log('icons written to', out);
