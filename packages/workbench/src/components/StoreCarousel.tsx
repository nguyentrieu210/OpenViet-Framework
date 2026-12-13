import { useEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import { ErpIllustration } from './ErpIllustration';
import { erpModules } from './ErpModules';

export const slideInterval = 8500;
export const moduleTones = ['openviet_erp','openviet_gis','openviet_cad','assistant','openviet_flycam','cloud','openviet_3d','openviet_gis_server'];

export function useInView<T extends HTMLElement>(initiallyVisible = false, prepareDesktop = false) {
  const ref = useRef<T>(null);
  // Mount desktop previews early so the store can decode them ahead of the first scroll.
  // On narrow screens defer the entire preview until it enters the viewport.
  const [view, setView] = useState(() => ({
    visible: initiallyVisible,
    entered: initiallyVisible || (prepareDesktop && window.matchMedia('(min-width: 753px)').matches),
  }));
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([{isIntersecting: visible}]) => {
      setView(prev => prev.visible === visible ? prev : { visible, entered: prev.entered || visible });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return {ref, ...view};
}

// A pointer left on Play must not immediately suspend the timer again.
export function useSlideInteraction() {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const interactions = {
    onPointerOver: (e: PointerEvent) => setHover(e.pointerType === 'mouse' && !!(e.target as Element).closest('button:not([data-playback])')),
    onPointerLeave: () => setHover(false),
    onFocus: (e: FocusEvent) => setFocus(e.target.matches(':focus-visible:not([data-playback])')),
    onBlur: () => setFocus(false),
  };
  return {interactions, interacting: hover || focus};
}

export function useStoreSlides(count: number, enabled: boolean, initial = 0) {
  const [frame, setFrame] = useState({current: initial, previous: -1, reverse: false});
  const {interactions, interacting} = useSlideInteraction();
  const [paused, setPaused] = useState(false);
  const playing = enabled && !paused && !interacting;
  const move = (index: number, reverse = index < frame.current) => {
    const current = (index + count) % count;
    setFrame(old => old.current === current ? old : {current, previous: enabled ? old.current : -1, reverse});
  };
  useEffect(() => {
    if (!playing) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!document.hidden) timer = window.setTimeout(() => {
        setFrame(old => ({current: (old.current + 1) % count, previous: old.current, reverse: false}));
      }, slideInterval);
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      document.removeEventListener('visibilitychange', schedule);
      window.clearTimeout(timer);
    };
  }, [playing, count, frame.current]);
  const finish = () => setFrame(old => old.previous < 0 ? old : {...old, previous: -1});
  useEffect(() => { if (!enabled) finish(); }, [enabled]);
  return {...frame, move, finish, interactions, playing, paused, toggle: () => setPaused(value => !value)};
}

export function ErpSlides({slides}: {slides: ReturnType<typeof useStoreSlides>}) {
  const {current, previous, reverse, finish} = slides;
  return <div className="ovf-erp-track" data-reverse={reverse} aria-hidden="true">
    {[previous, current].map(index => index < 0 ? null :
      <div key={index} className="ovf-erp-frame" data-tone={moduleTones[index % moduleTones.length]}
        data-move={previous < 0 ? undefined : index === current ? 'in' : 'out'}
        onAnimationEnd={e => { if (e.target === e.currentTarget && index === current) finish(); }}>
        <ErpIllustration kind={erpModules[index].kind} />
      </div>)}
  </div>;
}
