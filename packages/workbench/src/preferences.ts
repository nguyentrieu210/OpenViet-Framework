export type WorkbenchMode = 'business' | 'studio';
export type WorkbenchTheme = 'enterprise' | 'light' | 'dark';

export interface WorkbenchPreferences {
  mode: WorkbenchMode;
  theme: WorkbenchTheme;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
}

export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 360;
export const DEFAULT_PREFERENCES: WorkbenchPreferences = {
  mode: 'business',
  theme: 'enterprise',
  sidebarWidth: 228,
  sidebarCollapsed: false,
};

export function clampSidebarWidth(width: number): number {
  return Number.isFinite(width)
    ? Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(width)))
    : DEFAULT_PREFERENCES.sidebarWidth;
}

function preferenceKey(brand: string): string {
  return 'ovf:workbench:preferences:v1:' + brand;
}

export function readPreferences(brand: string, managed = false, collapsed = false): WorkbenchPreferences {
  try {
    const raw = JSON.parse(window.localStorage.getItem(preferenceKey(brand)) ?? '{}');
    return {
      mode: raw.mode === 'studio' ? 'studio' : 'business',
      theme: raw.theme === 'dark' || raw.theme === 'light' || raw.theme === 'enterprise' ? raw.theme : managed ? 'light' : 'enterprise',
      sidebarWidth: clampSidebarWidth(typeof raw.sidebarWidth === 'number' ? raw.sidebarWidth : managed ? 252 : DEFAULT_PREFERENCES.sidebarWidth),
      sidebarCollapsed: raw.sidebarCollapsed === undefined ? collapsed : raw.sidebarCollapsed === true,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(brand: string, prefs: WorkbenchPreferences, managed = false): void {
  try {
    window.localStorage.setItem(preferenceKey(brand), JSON.stringify(managed ? { ...prefs, theme: undefined } : prefs));
  } catch {
    // Restricted storage must not prevent normal workbench use.
  }
}

const STUDIO_COMMANDS = new Set([
  'workbench:doctype-builder', 'workbench:permissions', 'workbench:workflow-designer',
  'workbench:plugins', 'workbench:platform-admin', 'workbench:outbox',
]);

export function isStudioCommand(id: string): boolean {
  return STUDIO_COMMANDS.has(id);
}
