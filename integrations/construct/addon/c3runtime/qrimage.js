// QR code images from a join link: a module matrix, an SVG string and a PNG data URL (for Sprite "Load image from URL").
// No canvas or DOM: the PNG is written by hand, so it works in Construct's worker mode too.
import { create } from "./sdk/qr-core.js";

const QUIET = 4;

export function qrMatrix(value) {
  const { modules } = create(String(value), { errorCorrectionLevel: "M" });
  return { size: modules.size, data: Uint8Array.from(modules.data) };
}

export function qrSVG({ size, data }) {
  const side = size + QUIET * 2;
  let path = "";
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y * size + x]) path += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">` +
    `<rect width="${side}" height="${side}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const be32 = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type, body) {
  const head = [...type].map((c) => c.charCodeAt(0));
  const crcInput = Uint8Array.from([...head, ...body]);
  return Uint8Array.from([...be32(body.length), ...crcInput, ...be32(crc(crcInput))]);
}

/** 1-bit greyscale PNG, uncompressed deflate. `scale` pixels per module (1 to 32). */
export function qrPNG({ size, data }, scale = 8) {
  scale = Math.min(32, Math.max(1, Math.trunc(scale) || 8));
  const side = (size + QUIET * 2) * scale, rowBytes = Math.ceil(side / 8);
  const raw = new Uint8Array((rowBytes + 1) * side);
  for (let py = 0; py < side; py++) {
    const my = Math.floor(py / scale) - QUIET, row = py * (rowBytes + 1);
    raw[row] = 0;
    for (let px = 0; px < side; px++) {
      const mx = Math.floor(px / scale) - QUIET;
      const dark = mx >= 0 && my >= 0 && mx < size && my < size && data[my * size + mx];
      if (!dark) raw[row + 1 + (px >> 3)] |= 0x80 >> (px & 7); // 1 = white
    }
  }
  const blocks = [];
  for (let i = 0; i < raw.length || i === 0; i += 65535) {
    const part = raw.subarray(i, i + 65535), last = i + 65535 >= raw.length;
    blocks.push(Uint8Array.from([last ? 1 : 0, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255]), part);
  }
  let a = 1, b = 0;
  for (const v of raw) { a = (a + v) % 65521; b = (b + a) % 65521; }
  const z = [Uint8Array.from([0x78, 0x01]), ...blocks, Uint8Array.from(be32(((b << 16) | a) >>> 0))];
  const zbytes = Uint8Array.from(z.flatMap((x) => [...x]));
  const png = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", Uint8Array.from([...be32(side), ...be32(side), 1, 0, 0, 0, 0])), chunk("IDAT", zbytes), chunk("IEND", new Uint8Array())];
  return Uint8Array.from(png.flatMap((x) => [...x]));
}

export function qrPNGDataURL(matrix, scale = 8) {
  const bytes = qrPNG(matrix, scale);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return "data:image/png;base64," + btoa(binary);
}
