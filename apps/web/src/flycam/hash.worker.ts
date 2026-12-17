import { hash } from './photos';
// SPEC 116 FR-1166: WebCrypto reads a product under 1 GiB at once; larger ones stream.
self.onmessage = async ({ data }: MessageEvent<Blob>) => {
  try {
    self.postMessage({ sum: await hash(data, undefined, 2 ** 30) });
  } catch (e) {
    self.postMessage({ error: e instanceof RangeError ? 'Thiếu bộ nhớ để xác minh tệp kết quả.' : String(e) });
  }
};
