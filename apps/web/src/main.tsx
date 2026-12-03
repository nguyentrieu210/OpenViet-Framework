import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, Button, Checkbox, Form, Input, InputNumber, Typography } from '@arco-design/web-react';
import { DockviewReact, type DockviewApi, type DockviewReadyEvent } from 'dockview-react';
import '@arco-design/web-react/dist/css/arco.css';
import 'dockview/dist/styles/dockview.css';
import './style.css';

type Field = { name: string; label: string; field_type: 'text' | 'integer' | 'boolean'; required: boolean };
type DocType = { name: string; label: string; version: number; fields: Field[] };

function Overview() {
  return <div className="panel"><Typography.Title heading={3}>OpenVietERP</Typography.Title><Typography.Paragraph>Khung ứng dụng ERP thế hệ mới. Đây là môi trường thử nghiệm metadata, chưa có dữ liệu nghiệp vụ thật.</Typography.Paragraph></div>;
}
function Employee() {
  const [meta, setMeta] = useState<DocType>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/doctypes', { signal: controller.signal }).then(r => {
      if (!r.ok) throw new Error('API unavailable');
      return r.json() as Promise<DocType[]>;
    }).then(items => {
      const found = items.find(item => item.name === 'Employee');
      if (!found) throw new Error('Missing Employee metadata');
      setMeta(found);
    }).catch(e => { if (!controller.signal.aborted) setError(String(e)); });
    return () => controller.abort();
  }, []);
  return <div className="panel">
    <Typography.Title heading={4}>{meta?.label ?? 'Nhân viên'}</Typography.Title>
    <Alert type="info" content="Biểu mẫu xem trước sinh từ DocType. Chưa có chức năng lưu dữ liệu." />
    {error && <Alert type="error" content={error} />}
    {meta && <Form layout="vertical" className="form">{meta.fields.map(f =>
      <Form.Item key={f.name} field={f.name} label={f.label} rules={f.required ? [{ required: true }] : []} triggerPropName={f.field_type === 'boolean' ? 'checked' : 'value'}>
        {f.field_type === 'boolean' ? <Checkbox /> : f.field_type === 'integer' ? <InputNumber precision={0} /> : <Input />}
      </Form.Item>
    )}</Form>}
  </div>;
}
const components = { overview: Overview, employee: Employee };
function App() {
  const api = useRef<DockviewApi | null>(null);
  function open(id: 'overview' | 'employee', title: string) {
    const dock = api.current;
    if (!dock) return;
    const existing = dock.getPanel(id);
    if (existing) { existing.api.setActive(); return; }
    dock.addPanel({ id, title, component: id });
  }
  function ready(event: DockviewReadyEvent) {
    api.current = event.api;
    open('overview', 'Tổng quan');
  }
  return <main className="shell">
    <header><strong>OpenVietERP</strong><span>Enterprise Workbench · DEV</span></header>
    <div className="body">
      <aside><div className="caption">PHÂN HỆ</div><Button long onClick={() => open('overview', 'Tổng quan')}>Tổng quan</Button><Button long onClick={() => open('employee', 'Nhân viên')}>Nhân sự</Button></aside>
      <section className="workspace"><DockviewReact className="dockview-theme-light" components={components} onReady={ready} /></section>
    </div>
    <footer>Development preview · no production data</footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);
