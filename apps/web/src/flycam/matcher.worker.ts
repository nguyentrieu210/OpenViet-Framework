// Mutual SIFT matches on machines without WebGPU. Compute each dot product once.
function nearest(n: number) {
  const first = new Int32Array(n),
    second = new Int32Array(n),
    index = new Int32Array(n).fill(-1);
  return {
    add(i: number, j: number, v: number) {
      if (v > first[i]) {
        second[i] = first[i];
        first[i] = v;
        index[i] = j;
      } else if (v > second[i]) second[i] = v;
    },
    best(i: number) {
      const angle = (v: number) => Math.acos(Math.min(1, v / 262144));
      const a = angle(first[i]);
      return a <= 0.7 && a < 0.8 * angle(second[i]) ? index[i] : -1;
    },
  };
}
self.onmessage = ({ data: { x, y } }: MessageEvent<{ x: Uint8Array; y: Uint8Array }>) => {
  const forward = nearest(x.length / 128),
    reverse = nearest(y.length / 128);
  for (let i = 0; i < x.length; i += 128) {
    for (let j = 0; j < y.length; j += 128) {
      let sum = 0;
      for (let k = 0; k < 128; k += 4) {
        sum +=
          x[i + k] * y[j + k] +
          x[i + k + 1] * y[j + k + 1] +
          x[i + k + 2] * y[j + k + 2] +
          x[i + k + 3] * y[j + k + 3];
      }
      forward.add(i / 128, j / 128, sum);
      reverse.add(j / 128, i / 128, sum);
    }
  }
  const ia: number[] = [],
    ib: number[] = [];
  for (let i = 0; i < x.length / 128; i++) {
    const j = forward.best(i);
    if (j >= 0 && reverse.best(j) === i) {
      ia.push(i);
      ib.push(j);
    }
  }
  self.postMessage({ ia: new Uint32Array(ia), ib: new Uint32Array(ib) });
};
export {};
