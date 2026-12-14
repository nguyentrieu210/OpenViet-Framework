import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { WorkbenchTheme } from '../preferences';
import { ProfileConflict, saveProfile, type IdentityProfile } from './organizations';

export const palettes = {
  classic: 'Mặc định', rose: 'Hồng phấn', iris: 'Tử đinh hương', sky: 'Thiên thanh',
  mint: 'Bạc hà', amber: 'Nắng mật ong', dusk: 'Hoàng hôn',
};
export type Palette = keyof typeof palettes;
type Choice = { theme: WorkbenchTheme; palette: Palette };
export type AccountAppearance = Choice & { revision: number };
export type AppearanceAccount = {
  profile: IdentityProfile | null;
  applyAppearance(value: AccountAppearance): void;
  reload(): void;
};

type Pending = {token:string; choice:Choice; error?:string};

export function useAccountAppearance(token:string, account:AppearanceAccount, guest:Partial<Choice>) {
  const [pending,setPending] = useState<Pending>();
  const current = pending?.token === token ? pending : undefined;
  const remote = account.profile?.appearance;
  const [saving,setSaving] = useState(false);
  const owner = useRef(token);
  const imported = useRef(false);
  const save=useCallback((choice:Choice)=>setPending({token,choice}),[token]);
  useLayoutEffect(()=>{
    owner.current = token;
    imported.current=false;
    setPending(undefined);
    setSaving(false);
    return ()=>{ owner.current = ''; };
  },[token]);

  // Import the previous guest choice only for a profile with no saved preference.
  // A revision conflict always wins over an automatic import from another PC.
  useEffect(()=>{
    if (token && remote === null && guest.theme && !current && !imported.current) {
      imported.current=true;
      setPending({token,choice:{theme:guest.theme,palette:guest.palette ?? 'classic'}});
    }
  },[token,remote,guest.theme,guest.palette,current]);

  // Serialize writes. A newer local choice stays visible until the previous
  // revision is acknowledged. Never apply a response to another session.
  useEffect(()=>{
    if (!current || current.error || saving || !account.profile) return;
    if (remote?.theme === current.choice.theme && remote.palette === current.choice.palette) {
      setPending(undefined);
      return;
    }
    setSaving(true);
    const payload = {...current.choice,revision:remote?.revision ?? 0};
    void saveProfile<AccountAppearance>(token,'/api/identity/appearance',{
      method:'POST',body:JSON.stringify(payload),
    }).then(saved=>{
      if (owner.current !== token) return;
      account.applyAppearance(saved);
      setPending(value=>value===current ? undefined : value);
    }).catch(reason=>{
      if (owner.current !== token) return;
      if (reason instanceof ProfileConflict) {
        account.reload();
        setPending(value=>value && {...value,error:'Giao diện đã đổi trên thiết bị khác.'});
      } else {
        setPending(value=>value===current ? {...current,error:'Chưa lưu được giao diện vào tài khoản.'} : value);
      }
    }).finally(()=>{ if (owner.current === token) setSaving(false); });
  },[current,saving,account,token,remote]);

  return {
    selection:current?.choice ?? remote,
    error:current?.error,
    save,
    retry:()=>{ account.reload(); setPending(value=>value && {token,choice:value.choice}); },
    discard:()=>setPending(undefined),
  };
}
