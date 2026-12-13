import { useState } from 'react';
import { IconApps, IconInfoCircle, IconList, IconRight } from '@arco-design/web-react/icon';
import { DiscoveryIcon } from './DiscoveryIcon';
import { productById } from './StoreProducts';
import './store-ecosystem.css';

export type Listing = { id: string; title: string; description: string; module?: string };

type Props = {
  apps: Listing[];
  tools: Listing[];
  launches: ReadonlyMap<string, () => void>;
  select: (item: Listing) => void;
};

export function StoreEcosystem({ apps, tools, launches, select }: Props) {
  const [group, setGroup] = useState(0);
  const groups = [
    { title: 'Tất cả', items: [...apps, ...tools] },
    { title: 'Ứng dụng', items: apps },
    { title: 'Tiện ích', items: tools },
  ];
  return <section className="ovf-discovery ovf-ecosystem" aria-label="Hệ sinh thái OpenViệt" tabIndex={-1}>
    <div className="ovf-explore-heading">
      <h2>Hệ sinh thái OpenViệt</h2>
      <div role="group" aria-label="Lọc hệ sinh thái" className="eco-filters">
        {groups.map(({title, items}, index) => <button type="button" key={title} aria-pressed={index === group}
          onClick={() => setGroup(index)}>{title} <span>{items.length}</span></button>)}
      </div>
    </div>
    <ul className="eco-grid">
      {groups[group].items.map(item => {
        const product = productById.get(item.id);
        const open = launches.get(item.id);
        const details = () => select(item);
        return <li key={item.id} className="eco-card" data-tone={item.id}>
          <button type="button" className="eco-preview" aria-label={(open ? 'Dùng ngay ' : 'Giới thiệu ') + item.title} onClick={open ?? details}>
            <span className="eco-cover">{product ? <img src={product.image} srcSet={product.srcSet}
              sizes="(max-width: 520px) 50vw, (max-width: 960px) 33vw, 23vw" alt="" loading="lazy" decoding="async" />
              : <span className="eco-placeholder" aria-hidden="true">{item.id === 'work' ? <IconList /> : <IconApps />}</span>}</span>
            <DiscoveryIcon id={item.id} icon={product ? undefined : item.id === 'work' ? IconList : IconApps} />
            <strong>{item.title}</strong>
            <span className="eco-description">{item.description}</span>
            <span className="eco-action">{open ? 'Mở' : 'Xem chi tiết'} <IconRight aria-hidden="true" /></span>
          </button>
          {open && <button type="button" className="eco-info" onClick={details} aria-label={'Giới thiệu ' + item.title}
            title={'Giới thiệu ' + item.title}><IconInfoCircle /></button>}
        </li>;
      })}
    </ul>
  </section>;
}
