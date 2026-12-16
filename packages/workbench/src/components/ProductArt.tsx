import { memo } from 'react';
import type { StoreProduct } from './StoreProducts';
import './product-art.css';

// The coordinates are measured on 600px-wide copies of the artwork. The image
// and vector layer use the same crop, including artwork with right-aligned landmarks.
function Trace({ d, delay = 0 }: { d: string; delay?: number }) {
  return <path d={d} pathLength="1" className="ovf-art-trace" style={{animationDelay: (delay + .55) + 's'}} />;
}

function Effect({id}: {id: string}) {
  switch (id) {
    case 'website': return <>
      <Trace d="M280 100 498 65" />
      <Trace d="M476 238 512 232" delay={.5} />
    </>;
    case 'framework': return <>
      <Trace d="M246 130 Q301 119 350 149 Q443 98 540 107" />
      <Trace delay={.7} d="M350 149 Q409 128 463 147" />
      {[[246,130],[350,149],[463,147],[540,107]].map(([x,y],i) =>
        <circle key={x} className="ovf-art-beacon" cx={x} cy={y} r="3" style={{animationDelay:i*.48+'s'}} />)}
    </>;
    case 'openviet_gis': return <g className="ovf-hill-points">
      {[[473,137],[575,98],[542,148],[566,179],[530,210],[441,208]].map(([x,y]) =>
        <circle key={x} className="ovf-art-beacon" cx={x} cy={y} r="1.9" />)}
    </g>;
    case 'openviet_erp': return <>
      {[[331,114,18],[361,101,33],[391,86,50],[422,68,44],[455,44,35]].map(([x,y,h],i) =>
        <rect className="ovf-art-growth" key={x} x={x} y={y} width={21} height={h} rx={1} style={{animationDelay:(.55 + .29*i)+'s'}} />)}
    </>;
    case 'cloud': return <>
      <Trace d="M368 198 Q356 199 355 178 L351 130 Q350 113 362 113 L405 110 Q411 110 419 121 Q423 127 433 126 L505 122 Q515 122 512 137 L502 174 Q500 187 489 188 L368 198" />
      <path className="ovf-art-upload" d="M433 167V143m-8 8 8-8 8 8" strokeWidth="3.5" stroke="#1768da" />
    </>;
    case 'openviet_flycam': return <>
      <path className="ovf-art-beam" d="M424 163 340 277 530 285Z" stroke="none" fill="#63fff4"/>
      <path d="M353 260 510 267" className="ovf-art-flight" />
    </>;
    case 'openviet_cad': return <>
      <Trace d="M255 101 343 60 410 73 300 109 255 101V106L298 115 410 78M299 112V135M342 61V128M232 135 285 122 345 128 434 115M227 148 288 135 345 140 446 128 448 135 339 146 291 142 232 152" />
      <Trace delay={1} d="M262 146V178 M286 138V188 M342 145V187 M212 178 295 177 356 180 438 174M212 192 299 205 359 194M266 200V232 M292 205V225 M229 218 299 226 339 195" />
    </>;
    case 'assistant': return <>
      <path className="ovf-art-wave" pathLength="1" d="M302 128 C338 220 391 109 465 84 S545 141 535 178 M356 230 C402 206 420 165 455 135 S519 96 538 142" />
      <path className="ovf-art-wave" pathLength="1" d="M375 18 Q301 69 350 108 T363 209 Q400 256 455 235" />
    </>;
    case 'openviet_3d': return <g className="ovf-point-scan">
      {[[325,142],[359,98],[414,76],[451,103],[482,59],[504,127],[501,134],[410,182],[360,217]].map(([x,y],i) =>
        <circle key={i} className="ovf-art-beacon" cx={x} cy={y} r="1.6" />)}
    </g>;
    case 'openviet_gis_server': return <>
      <Trace d="M277 88 414 21 577 69 463 142Z" />
      <Trace delay={.4} d="M279 116 465 167 575 97" />
      <Trace delay={.8} d="M281 142 466 193 571 126" />
      <path className="ovf-art-tile" d="M510 47 527 35 552 42 535 54Z" fill="#aefff6" />
    </>;
  }
}

export const ProductArt = memo(function ProductArt({ product, priority = false, lazy = false, sizes }: { product: StoreProduct; priority?: boolean; lazy?: boolean; sizes?: string }) {
  const right = ['openviet_gis', 'openviet_gis_server', 'openviet_3d'].includes(product.id);
  return <div className="ovf-artwork" aria-hidden="true" data-art={product.id} data-right={right}>
    <img alt="" loading={lazy ? "lazy" : "eager"} decoding="async" sizes={sizes} srcSet={sizes ? product.srcSet : undefined} src={product.image} fetchPriority={priority ? 'high' : 'auto'} />
    <svg viewBox={'0 0 600 ' + (600 / product.aspect)} preserveAspectRatio={right ? 'xMaxYMid slice' : 'xMidYMid slice'}
      fill="none" stroke="#a6ffff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <Effect id={product.id} />
    </svg>
  </div>;
});
