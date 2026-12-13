import { useId } from 'react';
import { IconBook, IconCheckCircleFill, IconCloud, IconCompass, IconFileImage, IconFilePdf, IconUpload } from '@arco-design/web-react/icon';
import { ProductMark } from './ProductMark';
import parcel from '../brand/parcel.webp';
import parcelMedium from '../brand/responsive/parcel-960.webp';
import './product-preview.css';

// Each drawing shares the viewBox of its specific artwork, including when the card is cropped.
const corners = [
  [134,80],[235,93],[280,97],[375,97],[377,132],[440,148],[440,176],[425,235],
  [418,241],[411,291],[404,294],[285,284],[192,270],[174,261],[117,190],[117,182],[127,159],[133,125],
];
const boundary = 'M' + corners.map(point => point.join(' ')).join('L') + 'Z';
function SurveyMap({compact}: {compact: boolean}) {
  const reveal = useId();
  return <div className="ovf-preview-map">
    <img loading={compact ? "lazy" : "eager"} decoding="async" src={parcel} srcSet={compact ? parcelMedium + ' 960w, ' + parcel + ' 1536w' : undefined}
      sizes={compact ? '(max-width: 1012px) 76vw, 38vw' : undefined} alt="" />
    <svg viewBox="0 0 600 400" preserveAspectRatio="xMidYMid slice">
      <g className="ovf-survey-overlay">
        <path d={boundary} fill="#0de3eb" fillOpacity=".25" stroke="#c0fffb" strokeWidth="2.8"
          pathLength="1" strokeLinejoin="round" className="ovf-survey-line" />
        <defs>
          <mask id={reveal} maskUnits="userSpaceOnUse" x="0" y="0" width="600" height="400">
            <path d={boundary} pathLength="1" className="ovf-survey-reveal" fill="none"
              stroke="white" strokeWidth="13" strokeLinejoin="round" strokeLinecap="round" />
          </mask>
        </defs>
        <g mask={'url(#'+reveal+')'} className="ovf-vertices" fill="white" stroke="#008b94" strokeWidth="1.8">
          {corners.map(([x,y],i) =>
            <circle key={i} cx={x} cy={y} r="4.3" />)}
        </g>
      </g>
    </svg>
    <span className="ovf-preview-tag"><IconCompass />Ranh thửa</span>
  </div>;
}

function Ledger() {
  return <div className="ovf-preview-ledger">
    <strong>Thu chi theo tháng</strong>
    <div className="ovf-months">
      {[[45,24],[64,43],[53,34],[78,56],[69,40],[96,60]].map(([income, cost], i) =>
        <div key={i}><i style={{height:income+'%', animationDelay: i*110+'ms'}} />
          <i style={{height:cost+'%', animationDelay: i*110+'ms'}} /><small>T{i+1}</small></div>)}
    </div>
  </div>;
}

function FilePreview() {
  return <div className="ovf-preview-files">
    <div><IconFileImage />Khảo sát.tif<IconUpload /></div>
    <div><IconFilePdf />Hồ sơ dự án.pdf<IconCheckCircleFill /></div>
    <div><IconCloud />Kho lưu trữ S3<IconCheckCircleFill /></div>
  </div>;
}

export function ProductPreview({ id, compact = false }: { id: string; compact?: boolean }) {
  if (id === 'openviet_gis') return <SurveyMap compact={compact} />;
  const framework = id === 'framework';
  const title = framework ? 'OpenViệt Framework' : id === 'cloud' ? 'Kho tệp dùng chung' : 'OpenViệt ERP';
  return <div className="ovf-preview" data-app={id} aria-hidden="true">
    <div className="ovf-preview-window">
      <div className="ovf-preview-title"><ProductMark />{title}</div>
      {framework && <div className="ovf-preview-tabs">
        <span><IconCompass />GIS</span><span><IconBook />ERP</span><span><IconCloud />Cloud</span>
      </div>}
      <div className="ovf-preview-body">
        {framework && <SurveyMap compact />}
        {(framework || id === 'openviet_erp') && <Ledger />}
        {(framework || id === 'cloud') && <FilePreview />}
      </div>
    </div>
  </div>;
}
