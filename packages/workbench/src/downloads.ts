/** Authenticated large downloads stream to a user-selected file in supported browsers. */
export type WritableFileTarget = WritableStream<Uint8Array>;
const MAX_FALLBACK_BYTES = 64 * 1024 * 1024;
type SavePickerWindow = Window & {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<{
    createWritable: () => Promise<WritableFileTarget>;
  }>;
};
/** Call directly from a click handler, before fetching, to retain browser user activation. */
export async function beginFileDownload(filename: string): Promise<WritableFileTarget | null> {
  const picker = (window as SavePickerWindow).showSaveFilePicker;
  if (!picker) return null;
  const handle = await picker.call(window, { suggestedName: filename });
  return handle.createWritable();
}
/**
 * Supply the target returned by beginFileDownload. Without File System Access support,
 * only files up to 64 MiB are buffered; large files never silently consume unlimited RAM.
 * A Content-Length mismatch aborts the selected file instead of publishing a partial result.
 */
export async function saveResponseToFile(
  response: Response,
  filename: string,
  target: WritableFileTarget | null = null,
  onProgress?: (bytes: number, total: number | null) => void,
): Promise<void> {
  if (!response.ok || !response.body) {
    await target?.abort().catch(() => undefined);
    throw new Error('Không tải được tệp (HTTP ' + response.status + ').');
  }
  const rawLength = response.headers.get('Content-Length');
  const length = rawLength === null ? null : Number(rawLength);
  const expected = length !== null && Number.isSafeInteger(length) && length >= 0 ? length : null;
  if (!target && expected !== null && expected > MAX_FALLBACK_BYTES) {
    await response.body.cancel();
    throw new Error('Tệp lớn hơn 64 MiB. Hãy dùng Chrome hoặc Edge trên máy tính và chọn nơi lưu để tải theo luồng, không giữ toàn bộ tệp trong bộ nhớ.');
  }
  const reader = response.body.getReader();
  const writer = target?.getWriter();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (expected !== null && received > expected) throw new Error('Kích thước tệp tải không khớp. Tệp chưa được hoàn tất.');
      if (writer) await writer.write(value);
      else {
        if (received > MAX_FALLBACK_BYTES) throw new Error('Tệp vượt 64 MiB. Cần trình duyệt hỗ trợ lưu tệp theo luồng.');
        chunks.push(new Uint8Array(value));
      }
      onProgress?.(received, expected);
    }
    if (expected !== null && received !== expected) throw new Error('Kết nối bị ngắt trước khi tải đủ tệp. Hãy tải lại.');
    if (writer) await writer.close();
    else {
      const url = URL.createObjectURL(new Blob(chunks, { type: response.headers.get('Content-Type') ?? 'application/octet-stream' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    await writer?.abort(error).catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
    writer?.releaseLock();
  }
}

