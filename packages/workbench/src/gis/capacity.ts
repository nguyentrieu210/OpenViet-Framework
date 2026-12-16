export function capacity(
  n = typeof navigator === "undefined" ? {} : navigator,
) {
  const device = n as { hardwareConcurrency?: number; deviceMemory?: number };
  const cores = Math.max(1, device.hardwareConcurrency || 2),
    gb = device.deviceMemory || 4;
  return {
    workers: Math.min(cores > 1 ? cores - 1 : 1, gb <= 2 ? 1 : gb <= 4 ? 2 : 4),
    chunk: gb <= 2 ? 8192 : gb <= 4 ? 32768 : 65536,
    gpuMiB: gb <= 2 ? 16 : gb <= 4 ? 48 : 96,
  };
}
