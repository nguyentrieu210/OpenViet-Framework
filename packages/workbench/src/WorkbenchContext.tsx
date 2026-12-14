import type { WorkbenchModuleExtension } from "./WorkbenchApp";
import { createContext, useContext } from "react";
import type { CommandRegistry, MetadataRegistry } from "./registries";
import type {
  DocTypePermissionRule,
  HealthInfo,
  PrincipalInfo,
  RealtimeEvent,
} from "./types";

export interface WorkbenchContextValue {
  queryMap?: import('./assistantTools').MapRequest;
  workspaceApp?: string;
  workspace?: import('./WorkspaceDock').BusinessWorkspace;
  workspaces?: readonly import('./WorkspaceDock').BusinessWorkspace[];
  workspaceActive?: boolean;
  organizationName?: string;
  displayName?: string;
  metadata: MetadataRegistry;
  commands: CommandRegistry;
  health: HealthInfo | null;
  activePanelId: string | null;
  authToken: string;
  principal: PrincipalInfo | null;
  authError: string;
  permissions: DocTypePermissionRule[];
  extensions?: readonly WorkbenchModuleExtension[];
  overviewTitle: string;
  overviewSubtitle: string;
  studioMode?: boolean;
  businessDocuments?: boolean;
  realtimeConnected: boolean;
  lastRealtimeEvent: RealtimeEvent | null;
  openDocument?: (app: string, doctype: string, id: string) => void;
  openPalette: () => void;
  openSessionDialog: () => void;
  refreshCustomDocTypes: () => Promise<void>;
  refreshPermissions: () => Promise<void>;
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(
  null,
);

export function useWorkbench(): WorkbenchContextValue {
  const ctx = useContext(WorkbenchContext);
  if (!ctx) {
    throw new Error(
      "useWorkbench must be used within WorkbenchContext.Provider",
    );
  }
  return ctx;
}
