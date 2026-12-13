import { useState, type ReactNode } from 'react';
import { IconApps, IconInfoCircle, IconList, IconRight } from '@arco-design/web-react/icon';
import { DiscoveryIcon } from './DiscoveryIcon';
import { productById } from './StoreProducts';
import './store-ecosystem.css';

export type Listing = { id: string; title: string; description: string; module?: string };

type Props = {
  children?: ReactNode;
  onMine?: (show: boolean) => void;
  search: string;
  viewControls?: ReactNode;
  loading: boolean;
  retry?: () => void;
  apps: Listing[];
  tools: Listing[];
  launches: ReadonlyMap<string, () => void>;
  select: (item: Listing) => void;
};

export function StoreCardBody({ item, action }: { item: Listing; action: string }) {
  const product = productById.get(item.id);
  return <>
    <span className="eco-cover">{product ? <img src={product.image} srcSet={product.srcSet}
      sizes="(max-width: 520px) 50vw, (max-width: 960px) 33vw, 23vw" alt="" loading="lazy" decoding="async" />
      : <span className="eco-placeholder" aria-hidden="true">{item.id === 'work' ? <IconList /> : <IconApps />}</span>}</span>
    <DiscoveryIcon id={item.id} icon={product ? undefined : item.id === 'work' ? IconList : IconApps} />
    <strong>{item.title}</strong>
    <span className="eco-description">{item.description}</span>
    <span className="eco-action">{action} <IconRight aria-hidden="true" /></span>
  </>;
}

export function StoreEcosystem({ apps, tools, launches, select, search, viewControls, loading, retry, onMine, children }: Props) {
  const mine = !!children;
  const [filter, setFilter] = useState({ search, index: 0 });
  const group = filter.search === search ? filter.index : 0;
  const groups = [
    { title: 'Tất cả', items: [...apps, ...tools] },
    { title: 'Ứng dụng', items: apps },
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
            setFilter({ search, index });
            if (mine) onMine?.(false);
          }}>{title} <span>{items.length}</span></button>)}
        {onMine && <button type="button" className="eco-mine" aria-label="Ứng dụng của tôi" aria-pressed={mine}
          onClick={() => { if (!mine) onMine(true); }}><span>Ứng dụng của tôi</span><span>Của tôi</span></button>}
      </div>}
    </div>
    {mine ? children : <>
      <ul className="eco-grid">
        {groups[active].items.map(item => {
          const open = item.module ? undefined : launches.get(item.id);
          const details = () => select(item);
          return <li key={item.module ? item.id + ':' + item.module : item.id} className="eco-card" data-tone={item.id}>
            <button type="button" className="eco-preview" aria-label={(open ? 'Truy cập ' : 'Chi tiết ') + item.title} onClick={open ?? details}>
              <StoreCardBody item={item} action={open ? 'Mở' : 'Xem chi tiết'} />
            </button>
            {open && <button type="button" className="eco-info" onClick={details} aria-label={'Chi tiết ' + item.title}
              title={'Chi tiết ' + item.title}><IconInfoCircle /></button>}
          </li>;
        })}
      </ul>
      {!groups[0].items.length && <p role="status">{loading ? 'Đang tải danh mục…' : 'Không tìm thấy ứng dụng phù hợp.'}</p>}
      {retry && <button type="button" className="ovf-reload-catalog" onClick={retry}>Tải lại danh mục mở rộng</button>}
    </>}
  </section>;
}
