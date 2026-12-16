const jpeg = data => new File([data], 'ảnh-01.jpg', {type:'image/jpeg'});

// Synthetic JPEG markers and APP1 only; no device or real location is used.
export function fixture(little = true, change = () => {}) {
  const buf = new ArrayBuffer(272);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const u16 = (offset, value) => view.setUint16(offset, value, little);
  const u32 = (offset, value) => view.setUint32(offset, value, little);
  const text = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  function entry(p, tag, format, n, value) {
    u16(p, tag); u16(p + 2, format); u32(p + 4, n);
    if (typeof value === 'string') text(p + 8, value);
    else u32(p + 8, value);
  }
  text(0, little ? 'II' : 'MM');
  u16(2, 42); u32(4, 8);
  u16(8, 3);
  entry(10, 0x110, 2, 5, 180);
  entry(22, 0x8769, 4, 1, 52);
  entry(34, 0x8825, 4, 1, 80);
  u16(52, 1);
  entry(54, 0x9003, 2, 20, 188);
  u16(80, 6);
  entry(82, 1, 2, 2, 'N');
  entry(94, 2, 5, 3, 208);
  entry(106, 3, 2, 2, 'E');
  entry(118, 4, 5, 3, 232);
  entry(130, 5, 1, 1, 0);
  entry(142, 6, 5, 1, 256);
  text(180, 'TEST');
  text(188, '2026:12:15 06:00:00');
  [10,1,30,1,0,1,105,1,15,1,0,1,271,2].forEach((n, i) => u32(208 + i * 4, n));
  change({view, u16, u32, text, entry});
  const length = buf.byteLength + 8;
  return jpeg(new Uint8Array([
    255,216,255,224,0,4,0,0,255,225,0,4,0,0,
    255,225,length >> 8,length & 255,69,120,105,102,0,0,...bytes,255,217,
  ]));
}
