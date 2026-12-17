/** Unsaved form drafts are separate per tenant, user, workspace scope, DocType and record or creation source. */
export function draftKey(tenant: string | undefined, user: string | undefined, scope: unknown,
  app: string, name: string, recordId?: string, sourceKey?: string) {
  return JSON.stringify([tenant, user, scope, app, name, recordId ?? (sourceKey ? 'create:' + sourceKey : 'create')]);
}
