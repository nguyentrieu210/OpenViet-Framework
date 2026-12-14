import {IconLocation, IconRefresh} from '@arco-design/web-react/icon';
import { useState } from 'react';
import { useResource } from './websiteContent';

type SurveyEvent = {
  id: string;
  resource_id: string;
  resource_version: number;
  kind: 'survey_assigned' | 'survey_completed';
  occurred_at: string;
};

interface WorkItem {
  binding: string;
  event: SurveyEvent;
  received_at: string;
}

const eventLabel: Record<SurveyEvent['kind'], string> = {
  survey_assigned: 'Đã giao khảo sát',
  survey_completed: 'Đã hoàn thành khảo sát',
};
const timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });

function SurveyTimeline({ task, token }: { task: WorkItem; token: string }) {
  const binding = encodeURIComponent(task.binding);
  const resource = encodeURIComponent(task.event.resource_id);
  const timeline = useResource<WorkItem[]>('/api/work/ecosystem/' + binding + '/' + resource + '/timeline', token);
  if (timeline.loading) return <p role="status">Đang tải dòng thời gian…</p>;
  if (timeline.error) return <p role="alert">Không tải được dòng thời gian. Hãy làm mới hộp việc.</p>;
  return <ol aria-label="Dòng thời gian khảo sát">
    {timeline.data?.map(({ event }) => <li key={event.id}>
      {eventLabel[event.kind]} ·{' '}
      <time dateTime={event.occurred_at}>{timestamp.format(new Date(event.occurred_at))}</time>
    </li>)}
  </ol>;
}

export function EcosystemWorkItems({ token }: { token: string }) {
  const items = useResource<WorkItem[]>('/api/work/ecosystem', token);
  const [selected, setSelected] = useState<string | null>(null);
  const list = items.data || [];
  return <section className="ovf-entry-notification-section" aria-labelledby="ovf-ecosystem-work-title">
    <div className="ovf-entry-section-heading">
      <h2 id="ovf-ecosystem-work-title"><IconLocation aria-hidden/>Việc khảo sát GIS</h2>
      <button type="button" className="ovf-entry-text-button" disabled={items.loading} aria-label="Làm mới việc khảo sát" title="Làm mới việc khảo sát" onClick={() => {
        setSelected(null);
        items.refresh();
      }}><IconRefresh aria-hidden/></button>
    </div>
    {items.loading && <p role="status">Đang tải việc khảo sát…</p>}
    {items.error && <p role="alert">Không tải được việc khảo sát. Vui lòng thử lại.</p>}
    {!items.loading && !items.error && list.length === 0 && <p>Chưa có việc khảo sát được giao.</p>}
    {list.length > 0 && <ul className="ovf-entry-notification-list">{list.map(item => {
      const key = item.binding + ':' + item.event.resource_id;
      const open = key === selected;
      return <li key={key}>
        <div>
          <h3>{eventLabel[item.event.kind]}</h3>
          <p>Mã công việc <code style={{ overflowWrap: 'anywhere' }}>{item.event.resource_id}</code></p>
          {open && <SurveyTimeline task={item} token={token} />}
        </div>
        <button type="button" className="ovf-entry-text-button" aria-expanded={open}
          onClick={() => setSelected(open ? null : key)}>{open ? 'Đóng dòng thời gian' : 'Xem dòng thời gian'}</button>
      </li>;
    })}</ul>}
  </section>;
}
