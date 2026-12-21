export type ResourceMeter = {
  budget: number; busy: number; limit: number; bytes: number; rayon: number; submits: number;
  adapter: string; isolated: boolean; gpu: boolean;
};
export type StageResources = Pick<ResourceMeter,'rayon'|'submits'|'adapter'|'isolated'> & {
  step: string; resumed?: boolean; seconds?: number; units?: Record<string, { saved: number; hit: number; failed: number }>; workers: number; wasm: number;
};
export type Progress = { meter?: ResourceMeter; label: string; percent: number; url?: string; error?: string };
export type Destination = {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  web: string;
  pathStyle: boolean;
  minZoom: number;
  maxZoom: number;
  quality: number;
  access: string;
  secret: string;
  token: string;
  remember: boolean;
};
export type Hardware = { cuda?: string | null; opencl?: string | null };
type Bridge = {
  hardware: () => Promise<Hardware>;
  begin: (id: string) => Promise<boolean>;
  // SPEC 116 FR-1169: the photo's 128 px JPEG thumbnail is saved into the .ovfly and read back.
  image: (index: number, file: File, prior?: number, thumb?: Uint8Array) => Promise<void>;
  finish: (json: string) => Promise<string>;
  activate: (
    manifest: File,
    expected: string,
  ) => Promise<{ url: string; size: number; thumb?: Uint8Array }[] | undefined>;
  reopen: (file: File) => Promise<{ json: string; previews: Record<string, Uint8Array> }>;
  run: (
    job: string,
    phase: 'auto' | 'align' | 'dem' | 'ortho',
  ) => Promise<{ json: string; previews: Record<string, Uint8Array> }>;
  exportFile: (file: string) => Promise<void>;
  reveal: () => Promise<void>;
  subscribe: (f: (p: Progress) => void) => () => void;
  cancel: () => Promise<void>;
  destination: () => Promise<Destination | undefined>;
  forget: () => Promise<void>;
  publish: (settings: Destination) => Promise<string>;
};
declare global {
  interface Window {
    flycamNative?: Bridge;
  }
}
export const native = window.flycamNative;
