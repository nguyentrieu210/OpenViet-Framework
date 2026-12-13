export { ProductMark, markUrl } from './components/ProductMark';
export { Landscape } from './brand/Landscape';
export { AppTile, DirectoryTools } from './components/AppDirectory';
export { ApplicationShell } from './ApplicationShell';
export { IdentityProvider, useIdentity, type IdentityContextValue } from './identity/IdentityContext';
export {
  apiUrl,
  getApiBaseUrl,
  installApiBaseUrlInterceptor,
  setApiBaseUrl,
} from './api';
export {
  WorkbenchApp,
  type WorkbenchAppProps,
  type ManagedWorkbenchSession,
  type WorkbenchModuleExtension,
} from './WorkbenchApp';
export {
  WorkbenchContext,
  useWorkbench,
  type WorkbenchContextValue,
} from './WorkbenchContext';
export {
  CommandRegistry,
  MetadataRegistry,
  normalizeSearchText,
  panelIdForDocType,
  type WorkbenchCommand,
} from './registries';
export * from './types';

export type { BusinessWorkspace, WorkspacePanel } from './WorkspaceDock';
export { panelKey } from './registries';

export { WorkspaceGuest, useWorkspaceParent } from './ServiceWorkspace';
export { isWorkspaceCallback } from './oidc';
