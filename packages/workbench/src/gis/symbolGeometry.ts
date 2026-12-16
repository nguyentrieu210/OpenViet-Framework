// Fixed shapes centred on the origin, with a nominal radius of ten units.
const ring=(r:number)=>'M'+r+' 0a'+r+' '+r+' 0 1 0 -'+(r*2)+' 0a'+r+' '+r+' 0 1 0 '+(r*2)+' 0Z';
const plus='M-10 -2H-2V-10H2V-2H10V2H2V10H-2V2H-10Z';
const markers:Record<string,string>={
  square:'M-9 -9H9V9H-9Z',diamond:'M0 -11L10 0 0 11 -10 0Z',triangle:'M0 -11L10 8H-10Z',
  star:'M0 -11L3 -4 11 -3 5 2 7 10 0 6 -7 10 -5 2 -11 -3 -3 -4Z',
  cross:plus,x:'M-9 -6L-6 -9 0 -3 6 -9 9 -6 3 0 9 6 6 9 0 3 -6 9 -9 6 -3 0Z',
  benchmark:ring(10)+ring(7)+'M-6 -1H6V1H-6Z',
  gnss:'M0 -11L11 9H-11ZM0 -6L6 6H-6Z'+ring(1.8),
  traverse:ring(10)+ring(7)+'M-6 -1H-1V-6H1V-1H6V1H1V6H-1V1H-6Z',
  well:ring(10)+ring(5)+ring(1.6),
  tree:'M-1 10V5C-13 4 -10 -10 0 -10C10 -10 13 4 1 5V10ZM-5 10H5V12H-5Z'
};
const lines:Record<string,number[]>={dash:[4,3],dot:[1,2],'dash-dot':[4,2,1,2],'dash-dot-dot':[4,2,1,2,1,2],'long-dash':[8,3]};
const rising='M-1 1L1 -1M-1 9L9 -1M7 9L9 7',falling='M-1 7L1 9M-1 -1L9 9M7 -1L9 1';
const patterns:Record<string,string>={horizontal:'M0 4H8',vertical:'M4 0V8',cross:'M0 4H8M4 0V8',
  'diagonal-up':rising,'diagonal-down':falling,'diagonal-cross':rising+falling,dots:'M3.9 4h.2'};
const safe=<T,>(items:Record<string,T>,v?:string)=>v&&Object.hasOwn(items,v)?items[v]:undefined;
export const marker=(v?:string)=>safe(markers,v);
export const hatch=(v?:string)=>safe(patterns,v);
export const dash=(v?:string)=>safe(lines,v);
export const spacing=(v:string|undefined,width:number)=>dash(v)?.map(n=>n*width).join(' ');
