/* Gera assets/omega-icon.png em Node puro — sem dependências externas. */
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

const S = 2; // escala: 64 -> 128 px
const W = 64 * S;
const H = 64 * S;
const px = Buffer.alloc(W * H * 4);

function color(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
}

function rect(x, y, w, h, hex) {
  const [r, g, b, a] = color(hex);
  for (let j = y * S; j < (y + h) * S; j++) {
    for (let i = x * S; i < (x + w) * S; i++) {
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      const o = (j * W + i) * 4;
      px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a;
    }
  }
}

rect(0, 0, 64, 64, '#0d1a12');
rect(4, 4, 56, 56, '#17321f');
rect(8, 8, 48, 48, '#0d1a12');

// Ω literal: arco no topo, duas pernas e pés virados para fora
rect(20, 12, 24, 6, '#5fae3c');
rect(16, 18, 8, 6, '#5fae3c');
rect(40, 18, 8, 6, '#5fae3c');
rect(12, 24, 8, 20, '#5fae3c');
rect(44, 24, 8, 20, '#5fae3c');
rect(8, 44, 14, 8, '#5fae3c');
rect(42, 44, 14, 8, '#5fae3c');
rect(20, 12, 24, 3, '#9be564');
rect(8, 49, 14, 3, '#9be564');
rect(42, 49, 14, 3, '#9be564');

const table = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

const stride = 1 + W * 4;
const raw = Buffer.alloc(H * stride);
for (let y = 0; y < H; y++) {
  raw[y * stride] = 0;
  px.copy(raw, y * stride + 1, y * W * 4, (y + 1) * W * 4);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 6;   // RGBA
ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = path.join(__dirname, '..', 'assets', 'omega-icon.png');
fs.writeFileSync(out, png);
console.log(`ícone gerado: ${out} (${W}x${H}, ${png.length} bytes)`);
