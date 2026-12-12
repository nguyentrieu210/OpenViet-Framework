import React from 'react';
import markUrl from '../brand/openviet.svg?url';

export { markUrl };

export function ProductMark() {
  return <img aria-hidden="true" src={markUrl} alt="" width="100%" height="100%" />;
}
