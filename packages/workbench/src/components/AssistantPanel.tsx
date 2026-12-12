import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@arco-design/web-react';
import { IconApps, IconCloud, IconArrowRight, IconArrowUp, IconDelete, IconLaunch, IconRobot } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { trainNavigator, type Destination } from '../navigationModel';
import { useWorkHome } from './WorkHome';
import { useTableSlot } from './TableAssistant';

interface Turn {
  text: string;
  message: string;
  options?: string[];
}

const Conversation = React.createContext<ReturnType<typeof useConversation> | null>(null);
function useConversation() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  return { turns, setTurns, draft, setDraft };
}

export function AssistantSession({ children }: React.PropsWithChildren) {
  return <Conversation.Provider value={useConversation()}>{children}</Conversation.Provider>;
}

export function AssistantPanel() {
  const { commands, activePanelId } = useWorkbench();
  const { active } = useWorkHome();
  const table = useTableSlot();
  const model = useMemo(() => trainNavigator(commands.list()), [commands]);
  const local = useConversation();
  const { turns, setTurns, draft, setDraft } = React.useContext(Conversation) ?? local;
  const input = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active && activePanelId === 'assistant') input.current?.focus();
  }, [activePanelId, active]);
  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [turns]);

  function reply(turn: Turn) {
    setTurns(previous => [...previous.slice(-15), turn]);
    setDraft('');
  }
  function open(text: string, target: Destination) {
    // Resolve again against the current registry, including after a service refresh.
    const current = model.targets.find(item => item.id === target.id);
    if (!current || !commands.execute(current.id)) {
      reply({ text, message: 'Ứng dụng này hiện không khả dụng.' });
      return;
    }
    reply({ text, message: current.external
      ? 'Đã yêu cầu mở ' + current.label + ' trong tab mới.'
      : 'Đã chuyển đến ' + current.label + '.' });
  }
  function submit() {
    const text = draft.trim();
    if (!text) return;
    const result = model.predict(text);
    if (result.automatic) return open(text, result.options[0]);
    reply({
      text,
      message: result.message ?? (result.options.length ? 'Bạn muốn mở mục nào?' :
        'Chưa tìm thấy đích phù hợp. Hãy nhập tên ứng dụng hoặc phân hệ đang có trong tổ chức.'),
      options: result.options.map(item => item.id),
    });
    input.current?.focus();
  }
  const suggestions = [
    ...model.targets.filter(t => t.id.startsWith('app:')).slice(0, 3),
    ...model.targets.filter(t => t.id === 'nav:cloud'),
    ...model.targets.filter(t => t.id.startsWith('doctype:')).slice(0, 1),
    ...model.targets.filter(t => ['workbench:reports', 'workbench:notifications-jobs', 'nav:market'].includes(t.id)),
  ].slice(0, 5);

  function option(item: Destination) {
    return <button type="button" className="ovf-ai-option" key={item.id} onClick={() => open('Mở ' + item.label, item)}>
      {item.id === 'nav:cloud' ? <IconCloud /> : <IconApps />}<span>{item.label}<small>{item.external ? 'Ứng dụng · Tab mới' : item.group}</small></span>
      {item.external ? <IconLaunch /> : <IconArrowRight />}
    </button>;
  }

  if (!active) return null;
  if (table) return table;
  return <section className="ovf-ai" aria-label="Trợ lý điều hướng">
    <header><span><IconRobot /> Điều hướng ứng dụng</span>
      {turns.length > 0 && <Button type="text" icon={<IconDelete />} aria-label="Xóa lịch sử lệnh"
        onClick={() => { setTurns([]); input.current?.focus(); }} />}
    </header>
    <div className="ovf-ai-history" ref={history} role="log" aria-live="polite">
      {!turns.length && <>
        <h2>Bạn muốn mở gì?</h2>
        <p>Nhập tên ứng dụng hoặc mô tả việc bạn cần làm.</p>
        <div className="ovf-ai-options">{suggestions.map(option)}</div>
      </>}
      {turns.map((turn, index) => <div key={index} className="ovf-ai-turn">
        <div>{turn.text}</div><p>{turn.message}</p>
        {index === turns.length - 1 && turn.options?.length ? <div className="ovf-ai-options">
          {model.targets.filter(item => turn.options?.includes(item.id)).map(option)}
        </div> : null}
      </div>)}
    </div>
    <form onSubmit={e => { e.preventDefault(); submit(); }}>
      <textarea id="ovf-ai-command" aria-label="Nhập lệnh AI" value={draft} ref={input} rows={2}
        maxLength={300} placeholder="Ví dụ: Mở báo cáo" autoComplete="off"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }} />
      <footer><small>Xử lý trên thiết bị</small>
        <Button htmlType="submit" type="primary" shape="circle" disabled={!draft.trim()}
          aria-label="Gửi lệnh" icon={<IconArrowUp />} />
      </footer>
    </form>
  </section>;
}
