// Reads [{text, size, rows:["0101..."]}] on stdin. Decodes each code with the SDK's own jsQR (the pass criterion) and
// also counts codes module-identical to the qrcode package (informational: that package may pick another
// mask or segment mode). Prints {decoded, identical, total, failures:[...]}.
import jsQR from 'jsqr';
import QRCode from 'qrcode';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const codes = JSON.parse(input);
let decoded = 0, identical = 0; const failures = [];
for (const { text, size, rows } of codes) {
  const scale = 4, border = 4, width = (size + border * 2) * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (rows[y][x] === '1')
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const o = (((y + border) * scale + dy) * width + (x + border) * scale + dx) * 4; pixels[o] = pixels[o + 1] = pixels[o + 2] = 0;
    }
  const result = jsQR(pixels, width, width);
  if (result?.data === text) decoded++; else failures.push({ length: text.length, size, got: result?.data?.slice(0, 20) ?? null });
  const reference = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  let same = reference.size === size;
  for (let y = 0; same && y < size; y++) for (let x = 0; x < size; x++) if ((reference.get(x, y) ? '1' : '0') !== rows[y][x]) { same = false; break; }
  if (same) identical++;
}
console.log(JSON.stringify({ decoded, identical, total: codes.length, failures }));
