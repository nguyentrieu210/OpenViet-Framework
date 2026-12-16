import { vector, type Tile } from './sweep';
self.onmessage = ({ data }: MessageEvent<Tile>) => {
  try {
    const result = vector(data);
    (self as unknown as { postMessage: (x: Uint16Array, t: Transferable[]) => void }).postMessage(result, [
      result.buffer,
    ]);
  } catch {
    self.postMessage(null);
  }
};
