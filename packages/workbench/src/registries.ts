import type { AppManifest, RegisteredDocType } from './types';

export const panelKey = (workspace: string, panel: string) => 'domain:' + workspace + ':' + panel;

export function panelIdForDocType(app: string, name: string): string {
  return `doctype:${app}:${name}`;
}

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export class MetadataRegistry {
  private readonly appMap = new Map<string, AppManifest>();
  private readonly doctypeMap = new Map<string, RegisteredDocType>();

  constructor(apps: AppManifest[], doctypes: RegisteredDocType[]) {
    for (const app of apps) {
      this.appMap.set(app.id, app);
    }
    for (const doc of doctypes) {
      this.doctypeMap.set(panelIdForDocType(doc.app, doc.name), doc);
    }
  }

  getApps(): AppManifest[] {
    return Array.from(this.appMap.values());
  }

  getDocTypes(): RegisteredDocType[] {
    return Array.from(this.doctypeMap.values());
  }

  getDocType(app: string, name: string): RegisteredDocType | undefined {
    return this.doctypeMap.get(panelIdForDocType(app, name));
  }

  getDocTypesByApp(appId: string): RegisteredDocType[] {
    return this.getDocTypes().filter((d) => d.app === appId);
  }

  resolveLinkTarget(currentApp: string, target: string): RegisteredDocType | undefined {
    const dotIndex = target.indexOf('.');
    if (dotIndex > 0) {
      const targetApp = target.slice(0, dotIndex);
      const targetDoc = target.slice(dotIndex + 1);
      return this.getDocType(targetApp, targetDoc);
    }
    return this.getDocType(currentApp, target);
  }
}

export interface WorkbenchCommand {
  id: string;
  title: string;
  subtitle?: string;
  group: string;
  keywords: string[];
  shortcut?: string;
  /** Only explicitly registered navigation targets can be executed from AI. */
  navigation?: { label: string; examples: string[]; external?: boolean };
  run: () => void;
}

export class CommandRegistry {
  private readonly commands = new Map<string, WorkbenchCommand>();

  // Providers live only as long as their workbench. Keep project data out of
  // list(), which is also used to discover AI navigation targets.
  private readonly sources = new Map<string, (query:string)=>WorkbenchCommand[]>();
  private readonly listeners = new Set<()=>void>();
  private revision = 0;
  snapshot = () => this.revision;
  subscribe = (listener:()=>void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private changed() {
    this.revision++;
    this.listeners.forEach(listener=>listener());
  }
  mount(key:string, source:(query:string)=>WorkbenchCommand[]) {
    this.sources.set(key,source);
    this.changed();
    return () => {
      if(this.sources.get(key)!==source)return;
      this.sources.delete(key);
      this.changed();
    };
  }
  private scoped(query:string) {
    return Array.from(this.sources).flatMap(([key,source])=>source(query).map(cmd=>({
      ...cmd,run:()=>{
        if(this.sources.get(key)===source)cmd.run();
      },
    })));
  }

  register(command: WorkbenchCommand): void {
    this.commands.set(command.id, command);
  }

  execute(id: string): boolean {
    const command = this.commands.get(id) ?? this.scoped('').find(item=>item.id===id);
    if (!command) return false;
    command.run();
    return true;
  }

  list(): WorkbenchCommand[] {
    return Array.from(this.commands.values());
  }

  search(query: string): WorkbenchCommand[] {
    const needle = normalizeSearchText(query);
    const local=this.scoped(query);
    if(needle){
      const exact=(cmd:WorkbenchCommand)=>Number([cmd.title,...cmd.keywords].some(k=>normalizeSearchText(k)===needle));
      local.sort((a,b)=>exact(b)-exact(a));
    }
    if (!needle) return [...local,...this.list()];
    return local.concat(this.list().filter((cmd) => {
      const haystack = normalizeSearchText(
        [cmd.title, cmd.subtitle ?? '', cmd.group, ...cmd.keywords].join(' ')
      );
      return haystack.includes(needle);
    }));
  }
}
