import { useLayoutEffect, useState, type ReactNode } from 'react';
import { IconApps, IconList, IconRight } from '@arco-design/web-react/icon';
import {moduleEntry} from './ErpModules';
import {ErpIllustration} from './ErpIllustration';
import { DiscoveryIcon } from './DiscoveryIcon';
import { productById } from './StoreProducts';
import './store-ecosystem.css';

export type Listing = { id: string; title: string; description: string; module?: string; status?: string };

type Props = {
  children?: ReactNode;
  onMine?: (show: boolean) => void;
  search: string;
  viewControls?: ReactNode;
  loading: boolean;
  retry?: () => void;
  apps: Listing[];
  tools: Listing[];
  modules: Listing[];
  launches: ReadonlyMap<string, () => void>;
  select: (item: Listing) => void;
};

export function StoreCardBody({ item, action }: { item: Listing; action?: string }) {
  const entry=moduleEntry(item.module);
  if(entry)return <>
    <span className="eco-cover eco-erp" data-tone={entry.tone}>
      <ErpIllustration kind={entry.kind}/><span>ERP</span>
    </span>
    <DiscoveryIcon id={entry.id} tone={entry.tone} icon={entry.icon}/>
    <strong>{entry.title}</strong>
    <span className="eco-description">{entry.detail}</span>
    {item.status && <span className="eco-module-status">{item.status}</span>}
    {action && <span className="eco-action">{action}<IconRight aria-hidden="true"/></span>}
  </>;
  const product = productById.get(item.id);
  return <>
    <span className="eco-cover">{product ? <img src={product.image} srcSet={product.srcSet}
      sizes="(max-width: 520px) 50vw, (max-width: 960px) 33vw, 23vw" alt="" loading="lazy" decoding="async" />
      : <span className="eco-placeholder" aria-hidden="true">{item.id === 'work' ? <IconList /> : <IconApps />}</span>}</span>
    <DiscoveryIcon id={item.id} icon={product ? undefined : item.id === 'work' ? IconList : IconApps} />
    <strong>{item.title}</strong>
    <span className="eco-description">{item.description}</span>
    {action && <span className="eco-action">{action} <IconRight aria-hidden="true" /></span>}
  </>;
}

export function StoreEcosystem({ apps, tools, modules, launches, select, search, viewControls, loading, retry, onMine, children }: Props) {
  const mine = !!children;
  const [group, setGroup] = useState(0);
  useLayoutEffect(() => setGroup(0), [search]);
  const groups = [
    { title: 'Tất cả', items: [...apps, ...tools, ...modules] },
    { title: 'Ứng dụng', items: [...apps,...modules] },
    { title: 'ERP', items: modules },
    { title: 'Tiện ích', items: tools },
  ];
  const active = groups[group].items.length ? group : 0;
  const title = search ? 'Kết quả tìm kiếm' : 'Hệ sinh thái OpenViệt';
  return <section className="ovf-discovery ovf-ecosystem" aria-label={title}>
    <div className="ovf-explore-heading">
      <h2>{title}</h2>
      {viewControls}
      {(onMine || (!!apps.length && !!tools.length)) && <div role="group" aria-label="Lọc hệ sinh thái" className="eco-filters">
        {groups.map(({title, items}, index) => <button type="button" key={title} aria-pressed={!mine && index === active}
          disabled={index !== 0 && !items.length}
          onClick={() => {
            setGroup(index);
            if (mine) onMine?.(false);
          }}>{title} <span>{items.length}</span></button>)}
        {onMine && <button type="button" className="eco-mine" aria-label="Ứng dụng của tôi" aria-pressed={mine}
          onClick={() => { if (!mine) onMine(true); }}><span>Ứng dụng của tôi</span><span>Của tôi</span></button>}
      </div>}
    </div>
    {mine ? children : <>
      <ul className="eco-grid">
        {groups[active].items.map(item => {
          const open = launches.get(item.module?'erp:'+item.module:item.id);
          const details = () => select(item);
          return <li key={item.module ? item.id + ':' + item.module : item.id} className="eco-card" data-tone={item.id} data-module={item.module}>
            <button type="button" className="eco-preview" aria-label={'Chi tiết ' + item.title} onClick={details}>
              <StoreCardBody item={item} action={open ? undefined : 'Xem chi tiết'} />
            </button>
            {open && <button type="button" className="eco-action" onClick={open} aria-label={'Truy cập ' + item.title}>
              Mở <IconRight aria-hidden="true" /></button>}
          </li>;
        })}
      </ul>
      {!groups[0].items.length && <p role="status">{loading ? 'Đang tải danh mục…' : 'Không tìm thấy ứng dụng phù hợp.'}</p>}
      {retry && <button type="button" className="ovf-reload-catalog" onClick={retry}>Tải lại danh mục mở rộng</button>}
    </>}
  </section>;
}
