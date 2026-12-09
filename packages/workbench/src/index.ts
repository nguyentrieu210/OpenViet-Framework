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
