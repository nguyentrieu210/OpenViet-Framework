import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {useState} from 'react';

function Code({children}:React.PropsWithChildren){
  const [status,set]=useState('Sao chép');
  return <div className="ov-code"><button type="button" onClick={async e=>{
    const text=e.currentTarget.nextElementSibling?.textContent??'';
    try{await navigator.clipboard.writeText(text);set('Đã chép');}catch{set('Chưa chép được');}
    setTimeout(()=>set('Sao chép'),2000);
  }}>{status}</button><pre>{children}</pre></div>;
}

export default function ChatText({text,web=false}:{text:string;web?:boolean}){
  return <div className="ov-chat-text"><Markdown skipHtml remarkPlugins={[remarkGfm]} components={{
    img:({alt})=><span>{alt}</span>,
    input:({checked})=><span>{checked?'☑':'☐'}</span>,
    a:({href,children})=>!web&&href?.startsWith('https://')?<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>:<span>{children}</span>,
    table:({children})=><div className="ov-chat-table"><table>{children}</table></div>,
    pre:({children})=><Code>{children}</Code>,
  }}>{text}</Markdown></div>;
}
