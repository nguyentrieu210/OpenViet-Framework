import { inspectPhoto, thumbnail } from './photos';
// SPEC 116 FR-1169: one photo per message for inspectPhotos, or only its thumbnail for thumbOf.
self.onmessage = async ({ data: { file, only } }: MessageEvent<{ file: File; only: boolean }>) => {
  try {
    self.postMessage(only ? (await thumbnail(file))?.thumb : await inspectPhoto(file, undefined, 0));
  } catch (e) {
    self.postMessage({ failed: String(e) });
  }
};
