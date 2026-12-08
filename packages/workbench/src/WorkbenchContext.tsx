import React, { createContext, useContext } from 'react';
import type { CommandRegistry, MetadataRegistry } from './registries';
import type { HealthInfo, PrincipalInfo, RealtimeEvent } from './types';

export interface WorkbenchContextValue {
  metadata: MetadataRegistry;
  commands: CommandRegistry;
  health: HealthInfo | null;
  activePanelId: string | null;
  authToken: string;
  principal: PrincipalInfo | null;
  authError: string;
  overviewTitle: string;
  overviewSubtitle: string;
  realtimeConnected: boolean;
  lastRealtimeEvent: RealtimeEvent | null;
  openPalette: () => void;
  openSessionDialog: () => void;
  refreshCustomDocTypes: () => Promise<void>;
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) {
    throw new Error('useWorkbench must be used within WorkbenchContext.Provider');
  }
  return ctx;
}
