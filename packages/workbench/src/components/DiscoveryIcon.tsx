import { memo, useId } from 'react';
import { IconApps } from '@arco-design/web-react/icon';
import { ProductMark } from './ProductMark';

const marks: Record<string, React.ReactNode> = {
  website: <>
    <rect x="9" y="13" width="46" height="37" rx="5" fill="#c1f8ff"/>
    <path fill="white" d="M9 22v-4a5 5 0 0 1 5-5h36a5 5 0 0 1 5 5v4Z"/>
    <path stroke="#145bb6" strokeWidth="3" strokeLinecap="round" d="M15 18h.1m5 0h.1M16 29h22m-22 6h11"/>
    <path fill="#16379b" d="m33 31 21 10-10 2-4 10Z"/>
  </>,
  openviet_erp: <>
    <path fill="#09278a" d="M12 18 39 10l12 5v34L24 55 12 50Z" />
    <path fill="#93dfff" d="m14 18 25-6 9 3-25 6Z" />
    <path fill="#d2efff" d="m22 21 29-6v33l-29 7Z" />
    <path fill="#fff" d="m22 21-10-4v33l10 5Z" />
    <path fill="#1c56cc" d="m27 43 5-1V31l-5 1Zm8-2 5-1V26l-5 1Zm8-2 5-1V21l-5 1Z" />
  </>,
  openviet_gis: <>
    <path fill="#e0ffbf" d="m7 23 16-6 17 6 17-6v30l-17 6-17-6-16 6Z"/>
    <path fill="#53d5c3" d="M23 17v30l17 6V23Z"/>
    <path stroke="white" strokeWidth="3.2" fill="none" d="m8 37 15-7 17 12 16-7M18 51l13-16"/>
    <path fill="#086963" d="M45 22c0 10-13 22-13 22S19 32 19 22a13 13 0 1 1 26 0Z"/>
    <circle cx="32" cy="22" r="6" fill="white"/>
  </>,
  cloud: <>
    <path fill="#bcf4ff" d="M6 38a12 12 0 0 1 12-12 16 16 0 0 1 31-1 12 12 0 0 1-2 24H17A11 11 0 0 1 6 38Z"/>
    <path fill="white" d="M11 33q6-12 21-2l17 11 5 5q-3 3-10 3H17a11 11 0 0 1-6-17Z"/>
    <path fill="#60caff" d="M27 45q19-28 29-13 5 9-2 15-10-7-27-2Z"/>
  </>,
  openviet_cad: <>
    <path fill="#ffd183" fillRule="evenodd" d="M9 52 30 9h6l20 43ZM24 43h17l-9-20Z"/>
    <path fill="white" d="M31 9h5l20 43-11-5Z"/>
    <path fill="#b73713" d="M9 52h47l-11-5H21Z"/>
    <path stroke="white" strokeWidth="2" d="m18 35 6 3m-3-9 6 3m-3-9 6 3"/>
  </>,
  openviet_3d: <>
    <path fill="#d4bdff" d="m32 7 23 13-23 13L9 20Z"/>
    <path fill="#fff" d="m9 20 23 13v25L9 45Z"/>
    <path fill="#ad91ff" d="M32 33 55 20v25L32 58Z"/>
    <path fill="#6945e0" d="m32 17 14 8-14 8-14-8Z"/>
    <path fill="#281fa6" d="m18 25 14 8v15l-14-8Z"/>
  </>,
  assistant: <>
    <path fill="#92faff" d="M29 8C33 27 36 30 53 33 36 37 33 40 29 57 25 40 22 37 6 33 22 30 25 27 29 8Z"/>
    <path fill="white" d="M29 8C33 27 36 30 53 33 34 33 28 43 29 57 25 40 22 37 6 33 22 30 25 27 29 8Z"/>
    <path fill="#ffe9ab" d="M49 5q1 9 10 10-9 1-10 10-1-9-10-10 9-1 10-10Z"/>
  </>,
  openviet_flycam: <>
    <path stroke="#bbfaff" strokeWidth="4" d="m15 16 34 32m0-32L15 48"/>
    {[[14,15],[50,15],[14,49],[50,49]].map(([x,y],i) => <circle key={i} cx={x} cy={y} r="7" fill="none" stroke="white" strokeWidth="3"/>)}
    <rect x="19" y="21" width="26" height="22" rx="7" fill="white"/><circle cx="32" cy="32" r="8" fill="#0c385e"/><circle cx="34" cy="30" r="3" fill="#54e7ff"/>
  </>,
  openviet_gis_server: <>
    {[0,1,2].map(i => <g key={i} transform={'translate(0 '+(i*13)+')'}>
      <rect x="11" y="13" width="42" height="11" rx="3" fill={i===0?'white':'#bdf8fb'} />
      <circle cx="45" cy="18.5" r="2.5" fill="#007781"/><path d="M16 18.5h18" stroke="#2ca9b9" strokeWidth="2" />
    </g>)}
  </>,
};

export const DiscoveryIcon = memo(function DiscoveryIcon({id, icon: Icon, tone}: {id: string; icon?: typeof IconApps; tone?: string}) {
  const gradient = useId();
  if (id === 'framework' && !Icon) return <span className="ovf-d-icon" data-tone="paper"><ProductMark /></span>;
  return <span className="ovf-d-icon" data-tone={tone ?? id} aria-hidden="true">
    {Icon ? <Icon /> : <svg viewBox="0 0 64 64">
      <defs><linearGradient id={gradient} x1="0" y1="0" x2=".75" y2="1">
        <stop stopColor="var(--light)" /><stop offset="1" stopColor="var(--deep)" />
      </linearGradient></defs>
      <rect width="64" height="64" fill={'url(#'+gradient+')'} />{marks[id]}
    </svg>}
  </span>;
});
