// Work in decimal strings, including values larger than Number.MAX_SAFE_INTEGER.
export function sumAmounts(values:string[]) {
  const parts=values.map(s=>{
    if(!/^-?\d+(\.\d+)?$/.test(s))throw Error('Số tiền không hợp lệ.');
    const [whole,fraction='']=s.split('.');
    return {whole,fraction};
  });
  const scale=parts.reduce((n,p)=>Math.max(n,p.fraction.length),0);
  const result=parts.reduce((n,p)=>n+BigInt(p.whole+p.fraction.padEnd(scale,'0')),0n);
  const digits=(result<0n?-result:result).toString().padStart(scale+1,'0');
  const fraction=scale?digits.slice(-scale).replace(/0+$/,''):'';
  return (result<0n?'-':'')+(scale?digits.slice(0,-scale):digits)+(fraction?'.'+fraction:'');
}

export function expiryStatus(expiry:string,asOf:string){
  const days=(Date.parse(expiry)-Date.parse(asOf))/86400000;
  return days<0?'expired':days<=30?'soon':'';
}
