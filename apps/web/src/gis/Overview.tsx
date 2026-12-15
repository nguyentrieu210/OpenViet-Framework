// Generalized physical overview only. Natural Earth v5.1.2, public domain.
// https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson
// ne_10m_land, lakes, rivers_lake_centerlines and selected populated_places_simple.
// Paths in Web Mercator km relative to 107°E, Y down. No political boundaries.
import { project, toScreen, type MapSize, type MapView } from '@openviet-framework/workbench/gis/map';
import './overview.css';
import shapes from './naturalEarth.json';

const cities: [string, number, number][] = [
  ['Hà Nội',105.848,21.035],['Vinh',105.68,18.7],['Đà Nẵng',108.25,16.06],
  ['Quy Nhơn',109.18,13.78],['Nha Trang',109.17,12.25],['TP. Hồ Chí Minh',106.703,10.762],
  ['Cần Thơ',105.77,10.05],
];

export function overview(view: MapView, size: MapSize, bearing:number) {
  // Avoid suggesting survey accuracy at detailed scales.
  if(view.resolution < 650) return null;
  const origin=toScreen([107,0],view,size);
  const scale=1000/view.resolution;
  const x=origin[0]+project([-22,0])[0]/view.resolution;
  const y=origin[1]-project([0,32])[1]/view.resolution;
  const width=project([44,0])[0]/view.resolution, height=origin[1]-y;
  if(x>=size.width||y>=size.height||x+width<=0||origin[1]<=0)return null;
  return <g className="ov-gis-overview" pointerEvents="none" aria-hidden="true">
    <svg x={x} y={y} width={width} height={height} overflow="hidden">
      <rect width="100%" height="100%" fill="var(--sea)" />
      <g transform={`translate(${origin[0]-x},${height}) scale(${scale})`}>
        <path d={shapes.land} fill="var(--land)" fillRule="evenodd" stroke="var(--shore)" vectorEffect="non-scaling-stroke" />
        <path d={shapes.rivers} fill="none" stroke="var(--shore)" vectorEffect="non-scaling-stroke" />
        <path d={shapes.lakes} fill="var(--sea)" fillRule="evenodd" />
      </g>
    </svg>
    {cities.map(([name,lon,lat],i)=>{
      if(view.resolution>6000 && i%2===1) return null;
      const [cx,cy]=toScreen([lon,lat],view,size);
      const left=i===6;
      return <g key={name} transform={`rotate(${bearing} ${cx} ${cy})`}>
        <circle cx={cx} cy={cy} r={2.5} stroke="var(--land)" fill="currentColor" />
        <text x={cx+(left?-6:6)} y={cy+4} textAnchor={left?'end':'start'}>{name}</text>
      </g>;
    })}
  </g>;
}
