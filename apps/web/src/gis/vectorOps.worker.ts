import {processVector, VectorError, type Request} from './vectorOps';

self.onmessage = (event: MessageEvent<Request>) => {
  try {
    self.postMessage({result: processVector(event.data)});
  } catch (error) {
    const detail = error instanceof VectorError ? error.message
      : 'Không xử lý được dữ liệu. Kiểm tra vùng tự cắt, lỗ và các đỉnh trùng nhau.';
    self.postMessage({error: detail});
  }
};
