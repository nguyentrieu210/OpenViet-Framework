import { AppearanceProvider } from './components/Appearance';
import { AccountPhotoContext } from './identity/AccountPhoto';
import { useProfileForSession } from './OrganizationExperience';
import { WorkbenchApp, type WorkbenchAppProps } from './WorkbenchApp';

/** Same-origin products reuse the verified organization session, never a separate login. */
export function HostedWorkbench(props: WorkbenchAppProps) {
  const token = sessionStorage.getItem('ovf:session:token') ?? '';
  const account = useProfileForSession(token);
  return <AppearanceProvider prompt={false} token={token} account={account}>
    <AccountPhotoContext.Provider value={account.profile?.avatar?.jpeg ?? null}>
      <WorkbenchApp {...props} displayName={account.profile?.display_name ?? undefined}
        onOpenApps={() => location.assign('/')} onOpenAccount={() => location.assign('/account')} />
    </AccountPhotoContext.Provider>
  </AppearanceProvider>;
}
