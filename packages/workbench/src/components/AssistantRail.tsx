import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IconRight } from '@arco-design/web-react/icon';
import { AssistantPanel } from './AssistantPanel';

// Only an explicit request opens the assistant. Keep its session while collapsed.
export function useAssistantRail() {
  const [media] = useState(() => window.matchMedia('(max-width: 1099px)'));
  const [compact, setCompact] = useState(media.matches);
  const [visible, setVisible] = useState(false);
  const [requests, setRequests] = useState(0);
  const host = useRef<HTMLElement>(null);
  useEffect(() => {
    const resize = () => setCompact(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, [media]);
  const open = useCallback(() => {
    setRequests(count => count + 1);
    setVisible(true);
  }, []);
  useLayoutEffect(() => {
    const panel = host.current;
    if (visible && panel) (panel.querySelector<HTMLElement>('#ovf-ai-command, #ovf-chat-input') ?? panel).focus({preventScroll:true});
  }, [visible, requests]);
  const close = useCallback(() => {
    setVisible(false);
    document.getElementById('workbench-main')?.focus({preventScroll:true});
  }, []);
  return { host, open, close, compact, activated: requests > 0, visible };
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
  if (!rail.activated) return null;
  return <aside ref={host} hidden={!visible} className="ovf-assistant-rail" aria-label="OpenViệt AI" tabIndex={-1}>
    <header>
      <strong>OpenViệt AI</strong>
      <button type="button" aria-label="Thu gọn trợ lý" title="Thu gọn trợ lý" onClick={close}><IconRight /></button>
    </header>
    <AssistantPanel rail />
  </aside>;
}
