export function download(blob:Blob,name:string){
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name.replace(/[\\/:*?"<>|]/g,'-');a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
// Notice from crates/server/assets/fonts/LICENSE-DejaVu.txt, included with each portable copy.
export const fontNotice="Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/\nUpstream-Name: DejaVu fonts\nUpstream-Author: Stepan Roh <src@users.sourceforge.net> (original author),\n                  see /usr/share/doc/fonts-dejavu-core/AUTHORS for full list\nSource: https://dejavu-fonts.github.io/\n\nFiles: *\nCopyright: Copyright (c) 2003 by Bitstream, Inc. All Rights Reserved. \n Bitstream Vera is a trademark of Bitstream, Inc.\n DejaVu changes are in public domain.\nLicense: bitstream-vera\n Permission is hereby granted, free of charge, to any person obtaining a copy\n of the fonts accompanying this license (\"Fonts\") and associated\n documentation files (the \"Font Software\"), to reproduce and distribute the\n Font Software, including without limitation the rights to use, copy, merge,\n publish, distribute, and/or sell copies of the Font Software, and to permit\n persons to whom the Font Software is furnished to do so, subject to the\n following conditions:\n .\n The above copyright and trademark notices and this permission notice shall\n be included in all copies of one or more of the Font Software typefaces.\n .\n The Font Software may be modified, altered, or added to, and in particular\n the designs of glyphs or characters in the Fonts may be modified and\n additional glyphs or characters may be added to the Fonts, only if the fonts\n are renamed to names not containing either the words \"Bitstream\" or the word\n \"Vera\".\n .\n This License becomes null and void to the extent applicable to Fonts or Font\n Software that has been modified and is distributed under the \"Bitstream\n Vera\" names.\n .\n The Font Software may be sold as part of a larger software package but no\n copy of one or more of the Font Software typefaces may be sold by itself.\n .\n THE FONT SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS\n OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF MERCHANTABILITY,\n FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF COPYRIGHT, PATENT,\n TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL BITSTREAM OR THE GNOME\n FOUNDATION BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, INCLUDING\n ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL DAMAGES,\n WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF\n THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM OTHER DEALINGS IN THE\n FONT SOFTWARE.\n .\n Except as contained in this notice, the names of Gnome, the Gnome\n Foundation, and Bitstream Inc., shall not be used in advertising or\n otherwise to promote the sale, use or other dealings in this Font Software\n without prior written authorization from the Gnome Foundation or Bitstream\n Inc., respectively. For further information, contact: fonts at gnome dot\n org.";
const fontUrl=new URL('../../../../crates/server/assets/fonts/DejaVuSans.ttf',import.meta.url).href;
let embedded='';
async function font(){
  if(!embedded){
    const res=await fetch(fontUrl,{mode:'same-origin'});
    if(!res.ok)throw Error('Không đọc được phông in tiếng Việt.');
    const bytes=new Uint8Array(await res.arrayBuffer());
    if(bytes.length<100000||bytes[0]!==0||bytes[1]!==1)throw Error('Phông in không hợp lệ.');
    let binary='';
    for(let j=0;j<bytes.length;j+=8192)binary+=String.fromCharCode(...bytes.subarray(j,j+8192));
    embedded='@font-face{font-family:"DejaVu Sans";src:url(data:font/ttf;base64,'+btoa(binary)+') format("truetype")}';
  }
  return embedded;
}
export async function vector(svg:string){
  return new Blob([svg.replace('><','><metadata>'+fontNotice.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</metadata><style>'+await font()+'</style><')],{type:'image/svg+xml'});
}
export function density(raw:Uint8Array,dpi:number){
  const chunk=new Uint8Array(21),data=new DataView(chunk.buffer);
  data.setUint32(0,9);chunk.set([112,72,89,115],4);
  for(const offset of [8,12])data.setUint32(offset,Math.round(dpi/.0254));
  chunk[16]=1;
  let crc=-1;
  for(const byte of chunk.subarray(4,17)){
    crc^=byte;
    for(let b=0;b<8;b++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;
  }
  data.setUint32(17,~crc);
  const parts:BlobPart[]=[raw.slice(0,33),chunk];
  for(let pos=33;pos+12<=raw.length;){
    const next=pos+12+new DataView(raw.buffer,raw.byteOffset+pos,4).getUint32(0);
    if(String.fromCharCode(...raw.subarray(pos+4,pos+8))!=='pHYs')parts.push(raw.slice(pos,next));
    pos=next;
  }
  return new Blob(parts,{type:'image/png'});
}
export async function png(svg:string,w:number,h:number,dpi:number){
  const canvas=document.createElement('canvas');
  canvas.width=Math.round(w*dpi/25.4);canvas.height=Math.round(h*dpi/25.4);
  if(canvas.width*canvas.height>48e6)throw Error('Ảnh vượt 48 triệu điểm.');
  const image=new Image(),url=URL.createObjectURL(await vector(svg));
  try{
    image.src=url;await image.decode();
    canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Không tạo được PNG.'))));
    return density(new Uint8Array(await blob.arrayBuffer()),dpi);
  }finally{URL.revokeObjectURL(url);canvas.width=0}
}
// A clean print document prevents workspace styles, margins or foreground dialogs leaking into the PDF.
export async function paperPrint(images:string[],w:number,h:number,signal:AbortSignal){
  const frame=document.createElement('iframe');
  frame.title='Bản in PDF';frame.style.cssText='position:fixed;left:-200vw;width:1px;height:1px;border:0';
  document.body.append(frame);
  try{
    const doc=frame.contentDocument!,win=frame.contentWindow!;
    const style=doc.createElement('style');
    style.textContent=await font()+' @page{size:'+w+'mm '+h+'mm;margin:0} body{margin:0}body>svg{display:block;break-after:page}body>svg:last-child{break-after:auto}';
    doc.head.append(style);
    for(const svg of images){
      const root=new DOMParser().parseFromString(svg,'image/svg+xml').documentElement;
      if(root.localName!=='svg')throw Error('Trang không hợp lệ.');
      doc.body.append(doc.importNode(root,true));
    }
    await doc.fonts.load('12px "DejaVu Sans"');await doc.fonts.ready;
    signal.throwIfAborted();
    win.addEventListener('afterprint',()=>setTimeout(()=>frame.remove(),0),{once:true});
    win.print();setTimeout(()=>frame.remove(),120000);
  }catch(e){frame.remove();throw e}
}
