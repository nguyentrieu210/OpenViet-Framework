import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { GisError, type GisField, type GisManualLayer } from './api';
import { describe, gis as defaultClient } from './useProject';
import './projectTools.css';

type Props = {
  client?: typeof defaultClient;
  organizationId: string;
  projectId?: string;
  disabled: boolean;
  onCreated: (projectId: string) => void;
  onExpired?: () => void;
};
type Mode = 'project' | 'layer';

function slugify(value: string) {
  return value.trim().toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-').slice(0, 120).replace(/^-|-$/g, '');
}

export function ProjectTools(props: Props) {
  const [mode, setMode] = useState<Mode | null>(null);
  useEffect(() => setMode(null), [props.organizationId, props.projectId]);
  return <div className="ovg-project-tools">
    <button type="button" disabled={props.disabled} onClick={() => setMode('project')}>Dự án mới</button>
    {props.projectId && <button type="button" disabled={props.disabled} onClick={() => setMode('layer')}>Lớp mới</button>}
    {mode && createPortal(<CreateDialog {...props} mode={mode} close={() => setMode(null)} />, document.body)}
  </div>;
}

export function CreateDialog({ client:gis=defaultClient, organizationId, projectId, disabled, mode, close, onCreated, onExpired }: Props & {
  mode: Mode; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const layer = mode === 'layer';
  const [name, setName] = useState('');
  const [slug, setSlug] = useState<string>();
  const [kind, setKind] = useState<GisManualLayer['geometryType']>('Point');
  const [fields, setFields] = useState<GisField[]>([{id: 'name', name: 'Tên', type: 'text', nullable: false}]);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const operation = useRef<{ body: string; id: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  const serial = useRef(0);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('input')?.focus();
    return () => { active.current?.abort(); el.close(); };
  }, []);
  function update(id: string, patch: Partial<GisField>) {
    setFields(list => list.map(field => field.id === id ? { ...field, ...patch } : field));
  }
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || disabled || (layer && !projectId)) return;
    if (!name.trim()) return setMessage('Vui lòng nhập tên.');
    if (layer && (fields.some(f => !f.name.trim()) || new Set(fields.map(f => f.name.trim())).size !== fields.length))
      return setMessage('Tên thuộc tính cần khác nhau và không được để trống.');
    const controller = new AbortController();
    active.current = controller;
    setSaving(true);
    setMessage('');
    try {
      let id: string;
      if (layer && projectId) {
        const input = { name, geometryType: kind, fields };
        const body = JSON.stringify(input);
        if (operation.current?.body !== body) operation.current = { body, id: crypto.randomUUID() };
        await gis.createLayer({ organizationId, projectId }, input, operation.current.id, controller.signal);
        id = projectId;
      } else {
        id = (await gis.createProject(organizationId, name, slug ?? slugify(name), controller.signal)).id;
      }
      if (!controller.signal.aborted) { close(); onCreated(id); }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof GisError && error.status === 401 && onExpired) { close(); onExpired(); return; }
      setMessage(!layer && error instanceof GisError && error.status === 409
        ? 'Mã dự án đã tồn tại. Hãy kiểm tra danh sách dự án hoặc dùng mã khác.' : describe(error));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return <dialog ref={dialog} className="ovg-create" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); if (!saving) close(); }}>
    <form onSubmit={create}>
      <h2 id={title}>{layer ? 'Tạo lớp dữ liệu' : 'Tạo dự án'}</h2>
      <fieldset disabled={saving}>
        <label>{layer ? 'Tên lớp' : 'Tên dự án'}
          <input required maxLength={200} value={name} onChange={event => setName(event.target.value)} />
        </label>
        {!layer ? <label>Mã dự án
          <input required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={120}
            title="Chữ thường không dấu, chữ số và dấu gạch nối"
            value={slug ?? slugify(name)} onChange={event => setSlug(event.target.value.toLowerCase())} />
        </label> : <>
          <label>Kiểu hình học
            <select value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
              <option value="Point">Điểm</option><option value="LineString">Đường</option><option value="Polygon">Vùng</option>
            </select>
          </label>
          <small>WGS 84 · EPSG:4326 · Kinh độ, vĩ độ</small>
          <b>Thuộc tính</b>
          {fields.map((field, index) => <div key={field.id} className="ovg-create-field">
            <input aria-label={'Tên thuộc tính ' + (index + 1)} required maxLength={200} value={field.name}
              onChange={e => update(field.id, {name:e.target.value})} />
            <select aria-label={'Kiểu thuộc tính ' + (index + 1)} disabled={index === 0} value={field.type}
              onChange={e => update(field.id, {type:e.target.value})}>
              <option value="text">Văn bản</option><option value="integer">Số nguyên</option>
              <option value="decimal">Thập phân</option><option value="boolean">Đúng/sai</option>
              <option value="timestamp">Thời điểm</option>
            </select>
            <label><input type="checkbox" checked={!field.nullable}
              onChange={e => update(field.id, {nullable:!e.target.checked})} />Bắt buộc</label>
            {index > 0 && <button type="button" aria-label={'Xóa thuộc tính ' + (index + 1)}
              onClick={() => setFields(list => list.filter(f => f.id !== field.id))}>×</button>}
          </div>)}
          <button type="button" className="ovg-create-add" disabled={fields.length >= 100} onClick={() => {
            const field = {id:'field_' + (++serial.current), name:'', type:'text', nullable:true};
            setFields(list => [...list, field]);
          }}>+ Thêm thuộc tính</button>
        </>}
      </fieldset>
      {message && <p role="alert">{message}</p>}
      <div className="ovg-create-actions">
        <button type="button" disabled={saving} onClick={close}>Hủy</button>
        <button type="submit" disabled={saving || disabled}>{saving ? 'Đang tạo…' : layer ? 'Tạo lớp' : 'Tạo dự án'}</button>
      </div>
    </form>
  </dialog>;
}
