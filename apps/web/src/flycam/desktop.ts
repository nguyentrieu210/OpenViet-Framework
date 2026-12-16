export type Progress = { label: string; percent: number; url?: string; error?: string };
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
  image: (index: number, file: File, prior?: number) => Promise<void>;
  finish: (json: string) => Promise<string>;
  activate: (manifest: File, expected: string) => Promise<{ url: string; size: number }[] | undefined>;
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
