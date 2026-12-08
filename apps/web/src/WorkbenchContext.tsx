import React, { createContext, useContext } from 'react';
import type { CommandRegistry, MetadataRegistry } from './registries';
import type { HealthInfo } from './types';

export interface WorkbenchContextValue {
  metadata: MetadataRegistry;
  commands: CommandRegistry;
  health: HealthInfo | null;
  activePanelId: string | null;
  openPalette: () => void;
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) {
    throw new Error('useWorkbench must be used within WorkbenchContext.Provider');
  }
  return ctx;
}
