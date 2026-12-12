import React from 'react';

// The same three folded panels as the GIS mark, with a V for the suite.
export function ProductMark() {
  return <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 64 64" fill="none">
    <path fill="#165DFF" d="M5 17 22 7v40L5 57z" />
    <path fill="#4080FF" d="m22 7 20 10v40L22 47z" />
    <path fill="#0DA5AA" d="M42 17 59 7v40L42 57z" />
    <path d="m15 26 16 15 18-22" stroke="white" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
