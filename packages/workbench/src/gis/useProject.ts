import { useEffect, useRef, useState } from 'react';
import { GisClient, GisError, type GisFeature, type GisLayer, type GisScope } from './api';

export const gis = new GisClient();
export const describe = (e: unknown) => e instanceof GisError ? e.message : 'Không tải được dữ liệu GIS.';
export const colors = ['#096ec8','#009579','#c06a14','#9059bd','#be4668','#3485a1'];

export type LayerState = {
  meta: GisLayer; features: GisFeature[]; next?: string | null;
  visible: boolean; pending: boolean; error?: string; color: string;
};

export function useProject(scope: GisScope, expired: () => void) {
  const [layers, setLayers] = useState<LayerState[]>([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState('');
  const [activeId, setActive] = useState('');
  const task = useRef<AbortController | null>(null);
  const last = useRef(new Map<string, Pick<LayerState, 'visible' | 'color'>>());
  const layer = layers.find(l => l.meta.id === activeId);
  function patch(id: string, update: Partial<LayerState>) {
    setLayers(rows => rows.map(row => row.meta.id === id ? { ...row, ...update } : row));
  }
  async function load(row: LayerState, controller: AbortController) {
    const {meta} = row;
    patch(meta.id, {pending:true, error:undefined});
    try {
      const page = await gis.features(scope, meta, row.next ?? undefined, controller.signal);
      if (!controller.signal.aborted) {
        patch(meta.id, {pending:false, features:row.features.concat(page.features), next:page.next});
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof GisError && error.status === 401) return expired();
      patch(meta.id, {pending:false, error:describe(error)});
    }
  }
  useEffect(() => {
    if (!scope.projectId) { setLoading(false); return; }
    const controller = new AbortController();
    task.current = controller;
    setFailure('');
    setLoading(true);
    setLayers([]);
    void (async () => {
      try {
        const catalog = await gis.layers(scope, controller.signal);
        if (controller.signal.aborted) return;
        let count = 0;
        const rows: LayerState[] = catalog.map((meta, index) => {
          const previous = last.current.get(meta.id);
          const visible = meta.readable && (previous?.visible ?? ++count <= 4);
          return {meta, visible, pending:visible, features:[], color:previous?.color ?? colors[index % colors.length]};
        });
        setLayers(rows);
        setActive(id => rows.find(r => r.meta.id === id && r.visible)?.meta.id
          ?? rows.find(r => r.visible)?.meta.id ?? rows[0]?.meta.id ?? '');
        // Limit in-flight page requests even when reopening many visible layers.
        const queue = rows.filter(row => row.visible);
        await Promise.all(Array.from({length: Math.min(4, queue.length)}, async () => {
          while (queue.length && !controller.signal.aborted) await load(queue.shift()!, controller);
        }));
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof GisError && error.status === 401) return expired();
        setFailure(describe(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [scope.organizationId, scope.projectId, revision]);

  function show(row: LayerState, visible: boolean) {
    if (!row.meta.readable) return;
    patch(row.meta.id, {visible});
    if (visible && row.next === undefined && !row.pending && task.current) void load(row, task.current);
  }
  function refresh() {
    last.current = new Map(layers.map(l => [l.meta.id,{visible:l.visible,color:l.color}]));
    task.current?.abort();
    setRevision(n => n+1);
  }
  return {
    layer, layers, setActive, show, loading, failure, refresh, revision,
    paint: (id:string, color:string) => patch(id, {color}),
    more: (row:LayerState) => { if (task.current && !row.pending) void load(row, task.current); },
  };
}
