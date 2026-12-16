import React from 'react';

export const AccountPhotoContext = React.createContext<string | null>(null);

/** Only use for the signed-in person. */
export function AccountPhoto({children}: {children?: React.ReactNode}) {
  const jpeg = React.useContext(AccountPhotoContext);
  return jpeg ? <img className="ovf-account-photo" alt="" draggable={false} src={'data:image/jpeg;base64,' + jpeg} /> : <>{children}</>;
}
