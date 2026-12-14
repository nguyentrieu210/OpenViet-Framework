import { useCallback, useEffect, useRef, useState } from 'react';
import { IconRight } from '@arco-design/web-react/icon';
import { AssistantPanel } from './AssistantPanel';

// The preference is session-local. Opening a drawer on a phone must not change
// the desktop split or cause a new tenant's assistant to open on a phone.
export function useAssistantRail() {
  const [media] = useState(() => window.matchMedia('(max-width: 1099px)'));
  const [compact, setCompact] = useState(media.matches);
  const [pinned, setPinned] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const host = useRef<HTMLElement>(null);
  useEffect(() => {
    const resize = () => {
      setDrawer(media.matches && !!host.current?.contains(document.activeElement));
      setCompact(media.matches);
    };
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [media]);
  const open = useCallback(() => {
    if (media.matches) setDrawer(true);
    else setPinned(true);
    requestAnimationFrame(() => {
      const panel = host.current;
      if (panel && !panel.hidden) (panel.querySelector<HTMLElement>('#ovf-ai-command') ?? panel).focus({preventScroll:true});
    });
  }, [media]);
  const close = useCallback(() => {
    if (media.matches) setDrawer(false);
    else setPinned(false);
    document.getElementById('workbench-main')?.focus({preventScroll:true});
  }, [media]);
  return { host, open, close, compact, visible: compact ? drawer : pinned };
}

export function AssistantRail({ rail }: { rail: ReturnType<typeof useAssistantRail> }) {
  const { compact, visible, host, close } = rail;
  useEffect(() => {
    if (!compact || !visible) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !host.current?.contains(event.target) &&
          !event.target.closest('dialog, .arco-trigger-popup, .wh-utilities')) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [compact, visible, host, close]);
  return <aside ref={host} hidden={!visible} className="ovf-assistant-rail" aria-label="OpenViệt AI" tabIndex={-1}>
    <header>
      <strong>OpenViệt AI</strong>
      <button type="button" aria-label="Thu gọn trợ lý" title="Thu gọn trợ lý" onClick={close}><IconRight /></button>
    </header>
    <AssistantPanel rail />
  </aside>;
}
