import { unzipSync, strFromU8 } from 'fflate';

const max=32000;
export type DocumentInput={name:string;excerpt:string;truncated:boolean};
function xml(bytes?:Uint8Array){
  if(!bytes)throw Error('Không đọc được cấu trúc tài liệu.');
  const text=strFromU8(bytes);
  if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('Tài liệu có cấu trúc không hỗ trợ.');
  const doc=new DOMParser().parseFromString(text,'application/xml');
  if(doc.querySelector('parsererror'))throw Error('XML trong tài liệu không hợp lệ.');
  return doc;
}
function office(bytes:Uint8Array,word:boolean){
  let budget=16*1024*1024;
  const files=unzipSync(bytes,{filter:entry=>{
    if(!(word?entry.name==='word/document.xml':/^xl\/(?:sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(entry.name)))return false;
    if((budget-=entry.originalSize)<0)throw Error('Tệp giải nén quá lớn. Hãy chọn tài liệu nhỏ hơn.');
    return true;
  }});
  const nodes=(node:Document|Element,name:string)=>Array.from(node.getElementsByTagNameNS('*',name));
  if(word){
    const doc=xml(files['word/document.xml']);
    return nodes(doc,'p').map(p=>nodes(p,'t').map(t=>t.textContent).join('')).join('\n');
  }
  const shared=files['xl/sharedStrings.xml']?nodes(xml(files['xl/sharedStrings.xml']),'si').map(n=>n.textContent):[];
  const names=nodes(xml(files['xl/workbook.xml']),'sheet');
  const refs=nodes(xml(files['xl/_rels/workbook.xml.rels']),'Relationship');
  let text='';
  for(const sheet of names){
    if(['hidden','veryHidden'].includes(sheet.getAttribute('state')??''))continue;
    const target=refs.find(ref=>ref.getAttribute('Id')===sheet.getAttribute('r:id'))?.getAttribute('Target');
    if(!target||! /^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(target))continue;
    const data=files[target.startsWith('/')?target.slice(1):'xl/'+target];
    if(!data)continue;
    const doc=xml(data);
    text+='\n['+sheet.getAttribute('name')+']\n';
    for(const row of nodes(doc,'row')){
      if(row.getAttribute('hidden')==='1')continue;
      for(const cell of nodes(row,'c')){
        const v=nodes(cell,'v')[0]?.textContent??'';
        const type=cell.getAttribute('t');
        const value=type==='s'?shared[Number(v)]:type==='inlineStr'?nodes(cell,'t').map(t=>t.textContent).join(''):v||nodes(cell,'f')[0]?.textContent;
        if(value)text+=cell.getAttribute('r')+'='+value+'\t';
        if(text.length>max)return text;
      }
      text+='\n';
    }
  }
  return text;
}
export async function readDocument(file:File):Promise<DocumentInput>{
  if(!file.size||file.size>10*1024*1024)throw Error('Tệp phải có nội dung và không vượt quá 10 MiB.');
  const ext=file.name.toLowerCase().split('.').pop();
  let text='',truncated=false;
  if(ext==='pdf'){
    const {getDocument,GlobalWorkerOptions}=await import('pdfjs-dist');
    GlobalWorkerOptions.workerSrc=(await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    const task=getDocument({data:await file.arrayBuffer()});
    try{
      const doc=await task.promise;
      for(let i=1;i<=doc.numPages;i++){
        if(i>60||text.length>=max){truncated=true;break;}
        const page=await doc.getPage(i), content=await page.getTextContent();
        const str=content.items.map(t=>'str' in t?t.str+(t.hasEOL?'\n':' '):'').join('').trim();
        if(str)text+='[Trang '+i+']\n'+str+'\n';
        page.cleanup();
      }
    }finally{await task.destroy();}
  }else if(ext==='xlsx'||ext==='docx')text=office(new Uint8Array(await file.arrayBuffer()),ext==='docx');
  else if(ext&&['txt','md','csv','tsv','json'].includes(ext))text=await file.text();
  else throw Error('Hỗ trợ PDF, XLSX, DOCX, CSV, TSV, JSON, Markdown và TXT.');
  if(!text.trim())throw Error('Không tìm thấy chữ. Nếu là bản quét, hãy gửi ảnh trang cần đọc.');
  return {name:file.name,excerpt:text.slice(0,max),truncated:truncated||text.length>max};
}
