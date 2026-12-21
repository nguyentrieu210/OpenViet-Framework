import { useEffect, useState } from 'react';
import type { MapView, MapSize } from '@openviet-framework/workbench/gis/map';
export type MapPack = { ranges: Record<string, number[]>; bounds: number[]; center: number[]; tiles: Blob[] };
export function payload({ ranges, center, tiles }: MapPack) {
  const header = new TextEncoder().encode(
    JSON.stringify({ ranges, center, sizes: tiles.map((t) => t.size) }),
  );
  const size = new ArrayBuffer(4);
  new DataView(size).setUint32(0, header.length, true);
  return new Blob([size, header, ...tiles], { type: 'application/octet-stream' });
}
export function footprint({ bounds: [w, s, e, n] }: MapPack) {
  return [
    {
      id: 'ortho',
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [w, s],
          [e, n],
        ],
      },
    },
  ];
}
export function OrthoTiles({
  pack,
  view,
  size,
  opacity,
}: {
  pack: MapPack;
  view: MapView;
  size: MapSize;
  opacity: number;
}) {
  const [state, set] = useState<{ pack: MapPack; urls: string[] }>();
  useEffect(() => {
    const urls = pack.tiles.map((t) => URL.createObjectURL(t));
    set({ pack, urls });
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [pack]);
  if (state?.pack !== pack) return null;
  const world = 40075016.68557849;
  const z = Math.max(14, Math.min(20, Math.ceil(Math.log2(world / 256 / view.resolution))));
  const span = world / 2 ** z,
    side = span / view.resolution;
  const left = (world / 2 + view.center[0]) / view.resolution - size.width / 2;
  const top = (world / 2 - view.center[1]) / view.resolution - size.height / 2;
  let start = 0;
  for (let k = 14; k < z; k++) {
    const [a, b, c, d] = pack.ranges[k];
    start += (c - a) * (d - b);
  }
  const [a, b, c, d] = pack.ranges[z];
  const nodes = [];
  for (let x = Math.max(a, Math.floor(left / side)); x < Math.min(c, (left + size.width) / side); x++) {
    for (let y = Math.max(b, Math.floor(top / side)); y < Math.min(d, (top + size.height) / side); y++) {
      const i = start + (x - a) * (d - b) + y - b;
      nodes.push(
        <image
          key={i}
          href={state.urls[i]}
          x={x * side - left}
          y={y * side - top}
          width={side + 0.25}
          height={side + 0.25}
          preserveAspectRatio="none"
        />,
      );
    }
  }
  return (
    <g data-flycam-ortho={z} pointerEvents="none" opacity={opacity / 100}>
      {nodes}
    </g>
  );
}
