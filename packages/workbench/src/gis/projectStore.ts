import { useEffect, useState } from "react";
import type {
  GisClient,
  GisScope,
  ProjectMap,
  GisFeature,
  GisGeometry,
} from "./api";
import type { LayerState } from "./useProject";
type Hit = { layer: string; id: string; h: number };
type Store = {
  put: (l: string, f: GisFeature) => number;
  erase: (l: string, id: string) => void;
  geometry: (h: number) => GisGeometry;
  query: (...bounds: number[]) => Hit[];
};
type Module = {
  prepare?: () => Promise<void>;
  createStore: () => Promise<Store>;
  download: (
    client: GisClient,
    scope: GisScope,
    base: ProjectMap,
    owner: string,
    title: string,
    password: string,
    signal: AbortSignal,
    progress: (s: string) => void,
  ) => Promise<{ id: string; total: number; count: number }>;
  sync: (
    client: GisClient,
    scope: GisScope,
    owner: string,
    id: string,
    pass: string,
    signal: AbortSignal,
  ) => Promise<number>;
  copies: () => Promise<string[]>;
};
const url = "/assets/store114v1.js";
export const projectModule = (): Promise<Module> =>
  import(/* @vite-ignore */ url);
export function useProjectStore(scope: string, layers: LayerState[]) {
  const [session, start] = useState<{
    scope: string;
    store: Store;
    seen: Map<string, { layer: string; f: GisFeature }>;
  }>();
  const [ready, show] = useState<{ layers: LayerState[]; store: Store }>();
  useEffect(() => {
    let active = true;
    projectModule()
      .then((m) => m.createStore())
      .then((store) => {
        if (active) start({ scope, store, seen: new Map() });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [scope]);
  useEffect(() => {
    if (!session || scope !== session.scope) return;
    const { store, seen } = session;
    let stopped = false;
    async function update() {
      const keep = new Set<string>();
      let n = 0;
      for (const row of layers) {
        if (!row.meta.readable || row.error) continue;
        const layer = row.meta.id;
        for (const f of row.features) {
          const key = JSON.stringify([layer, f.id]);
          keep.add(key);
          if (seen.get(key)?.f !== f) {
            store.put(layer, f);
            seen.set(key, { layer, f });
            if (++n % 500 === 0) {
              await new Promise((r) => setTimeout(r, 0));
              if (stopped) return;
            }
          }
        }
      }
      for (const [key, v] of seen)
        if (!keep.has(key)) {
          store.erase(v.layer, v.f.id);
          seen.delete(key);
        }
      show({ layers, store });
    }
    void update().catch(() => show(undefined));
    return () => {
      stopped = true;
    };
  }, [layers, session, scope]);
  return ready &&
    ready.layers === layers &&
    session?.scope === scope &&
    ready.store === session.store
    ? ready.store
    : undefined;
}
