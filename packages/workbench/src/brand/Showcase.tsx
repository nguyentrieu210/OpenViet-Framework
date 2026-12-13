import React, { useEffect, useState } from 'react';
import { Carousel } from '@arco-design/web-react';
import { IconCloud, IconCompass, IconLocation, IconPause, IconPlayArrow, IconSafe } from '@arco-design/web-react/icon';
import { ProductMark } from '../components/ProductMark';
import waves from './arco/hero1.png';
import earth from './arco/hero2.png';
import building from './arco/hero3.png';
import blueprint from './arco/login.png';
import './showcase.css';

const playKey = 'openviet.store.playWhenReduced';

export function useMotion(store = false) {
  const [paused, setPaused] = useState(false);
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [optedIn, setOptedIn] = useState(() => {
    try { return store && localStorage.getItem(playKey) === 'true'; } catch { return false; }
  });
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setSystemReduced(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  const reduced = systemReduced && !optedIn;
  const running = !paused && !reduced;
  const toggle = () => {
    if (store && systemReduced) {
      setOptedIn(!running);
      setPaused(false);
      try {
        if (running) localStorage.removeItem(playKey);
        else localStorage.setItem(playKey, 'true');
      } catch { /* The in-memory preference still works in private browsing. */ }
    } else setPaused(!paused);
  };
  const label = running ? 'Tạm dừng chuyển động' : 'Phát chuyển động';
  const control = (store || !reduced) && <button className="ovf-motion-control" type="button" data-playback
    aria-label={label} title={label} onClick={toggle}>
    {running ? <IconPause /> : <IconPlayArrow />}
  </button>;
  return { control, reduced, running };
}

const frames = [waves, earth, building];

function BrowserArt({ frame }: { frame?: number }) {
  return <div className="ovf-browser-art" aria-hidden="true">
    <div className="ovf-art-window">
      <div className="ovf-art-bar"><i /><i /><i /><b /></div>
      <div className="ovf-art-screen">
        {frames.map((src, index) => (frame === undefined || index === frame) &&
          <img key={src} src={src} alt="" className={frame === undefined ? 'ovf-art-frame' : ''} />)}
        <span><ProductMark /></span>
      </div>
    </div>
    <div className="ovf-art-chart">
      {[22, 44, 34, 62, 52, 78, 64, 91].map((height, index) =>
        <i key={index} style={{height: height + '%', animationDelay: index * 110 + 'ms'}} />)}
    </div>
    <div className="ovf-art-donut"><i /></div>
    <div className="ovf-art-pin"><IconLocation /></div>
    <div className="ovf-art-cloud"><IconCloud /></div>
  </div>;
}

const slides = [
  { title: 'Một lần đăng nhập, nhiều ứng dụng', copy: 'Truy cập các ứng dụng được cấp quyền với OpenViệt ID.', image: <img src={blueprint} alt="" /> },
  { title: 'Từ văn phòng đến thực địa', copy: 'Mở bản đồ và theo dõi dự án trên OpenViệt GIS.', image: <BrowserArt frame={1} /> },
  { title: 'Tiếp tục công việc đang mở', copy: 'Chuyển giữa ERP và GIS mà vẫn giữ các tab đang làm.', image: <BrowserArt frame={2} /> },
];

export function IdentityShowcase() {
  const { control, running, reduced } = useMotion();
  const [current, setCurrent] = useState(0);
  return <aside className="ovf-entry-auth-aside" data-motion={running} aria-label="Giới thiệu OpenViệt">
    <Carousel className="ovf-auth-carousel" animation="slide" direction="horizontal" indicatorType="never" showArrow="never"
      currentIndex={current} onChange={setCurrent} moveSpeed={reduced ? 0 : 550}
      autoPlay={running && { interval: 6500, hoverToPause: true }}>
      {slides.map(({ title, copy, image }, index) =>
        <div key={title} aria-hidden={index !== current}>
          <div className="ovf-auth-frame">
            <h2>{title}</h2>
            <p>{copy}</p>
            <div className="ovf-auth-art">{image}
              {!index && <><IconSafe /><IconCompass /></>}
            </div>
          </div>
        </div>)}
    </Carousel>
    <div className="ovf-auth-controls">
      {slides.map(({ title }, index) => <button type="button" key={title} aria-label={title}
        aria-current={current === index ? 'true' : undefined} onClick={() => setCurrent(index)} />)}
      {control}
    </div>
  </aside>;
}
