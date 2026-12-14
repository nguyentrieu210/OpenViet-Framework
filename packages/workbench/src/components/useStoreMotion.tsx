import { useState } from 'react';
import { IconPause, IconPlayArrow } from '@arco-design/web-react/icon';

const pauseKey = 'openviet.store.motionPaused';

export function useStoreMotion() {
  const [paused, setPaused] = useState(() => {
    try { return localStorage.getItem(pauseKey) === 'true'; } catch { return false; }
  });
  const toggle = () => {
    setPaused(!paused);
    try {
      if (paused) localStorage.removeItem(pauseKey);
      else localStorage.setItem(pauseKey, 'true');
    } catch { /* Playback still works when storage is unavailable. */ }
  };
  const label = paused ? 'Phát chuyển động' : 'Tạm dừng chuyển động';
  const control = <button className="ovf-motion-control" type="button" data-playback
    aria-label={label} title={label} onClick={toggle}>
    {paused ? <IconPlayArrow /> : <IconPause />}
  </button>;
  return { control, reduced: paused, running: !paused };
}
