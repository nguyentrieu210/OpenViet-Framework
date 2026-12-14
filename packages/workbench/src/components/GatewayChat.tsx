import React,{useEffect,useRef,useState} from 'react';
import { Button } from '@arco-design/web-react';
import { IconArrowUp, IconDelete, IconCopy, IconRefresh } from '@arco-design/web-react/icon';
import { useWorkbench } from '../WorkbenchContext';
import { trustedEndpoint } from '../aiClient';
import './gateway-chat.css';

const vendors = [
  ['openrouter','OpenRouter','openrouter/free'],['openai','OpenAI','gpt-4.1-mini'],
  ['gemini','Google Gemini','gemini-2.5-flash'],['deepseek','DeepSeek','deepseek-chat'],
  ['groq','Groq','llama-3.3-70b-versatile'],['mistral','Mistral','mistral-small-latest'],
];
const problems:Record<string,string>={
  daily_limit:'Đã hết lượt hôm nay. Hạn mức được đặt lại lúc 0 giờ Việt Nam.',
  invalid_text_request:'Nội dung quá dài. Rút ngắn câu hỏi hoặc bắt đầu cuộc trò chuyện mới.',
  check_provider:'Không nhận được phản hồi. Kiểm tra tên mô hình, khóa và hạn mức của nhà cung cấp.',
  free_provider_pending:'Đang chờ quản trị viên kết nối mô hình miễn phí.',
  invalid_personal_provider:'Kiểm tra nhà cung cấp và khóa API cá nhân.',
  invalid_model:'Tên mô hình chưa hợp lệ.',
};
type Usage={limit:number;remaining:number;ready:boolean;issued:boolean};
type Message={role:'user'|'assistant';content:string};
export function GatewayChat(){
  const {authToken}=useWorkbench();
  const [usage,setUsage]=useState<Usage>();
  const [privateKey,setPrivate]=useState(false);
  const [vendor,setVendor]=useState(vendors[0]);
  const [model,setModel]=useState(vendors[0][2]);
  const [text,setText]=useState('');
  const [turns,setTurns]=useState<Message[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [key,setKey]=useState('');
  const [copied,setCopied]=useState(false);
  const field=useRef<HTMLInputElement>(null);
  const chat=useRef<HTMLDivElement>(null);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{if(chat.current)chat.current.scrollTop=chat.current.scrollHeight;},[turns,busy]);
  async function call(path:string, method='GET',body?:unknown){
    const base=trustedEndpoint();
    if(!authToken||!base||pending.current)return;
    const controller=new AbortController();
    pending.current=controller;setBusy(true);setError('');
    try{
      const res=await fetch(new URL(path,base),{method,signal:controller.signal,redirect:'error',cache:'no-store',credentials:'omit',
        headers:{Authorization:'Bearer '+authToken,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
      const data=await res.json();
      if(!res.ok)throw new Error(data?.error?.code||'unavailable');
      if(!controller.signal.aborted)return {data,remaining:res.headers.get('X-RateLimit-Remaining')};
    }catch(e){
      if(!controller.signal.aborted)setError(problems[e instanceof Error?e.message:'']||'Chưa thể kết nối dịch vụ AI. Vui lòng thử lại.');
    }finally{
      if(pending.current===controller){pending.current=null;setBusy(false);}
    }
  }
  async function refresh(){
    const result=await call('/router/account');
    if(result && typeof result.data.ready==='boolean')setUsage(result.data);
  }
  useEffect(()=>{
    void refresh();
    return ()=>{pending.current?.abort();pending.current=null;};
  },[authToken]);
  async function manage(method:'POST'|'DELETE'){
    if(usage?.issued && !window.confirm('Khóa cũ sẽ ngừng hoạt động. Tiếp tục?'))return;
    setKey('');setCopied(false);
    const result=await call('/api/ai/access',method);
    if(!result)return;
    setKey(result.data.key||'');
    setUsage(prev=>prev&&({...prev,issued:!!result.data.key}));
  }
  async function send(){
    if(busy||!text.trim())return;
    const prompt=text.trim();
    const messages:Message[]=[{role:'user',content:prompt}];
    let size=prompt.length;
    for(let i=turns.length-2;i>=0 && messages.length<19;i-=2){
      size+=turns[i].content.length+turns[i+1].content.length;
      if(size>16000)break;
      messages.unshift(turns[i],turns[i+1]);
    }
    const result=privateKey
      ?await call('/router/personal','POST',{provider:vendor[0],model:model.trim(),api_key:field.current?.value.trim(),messages})
      :await call('/router/v1/chat/completions','POST',{model:'openviet-free',messages});
    const reply=result?.data?.choices?.[0]?.message?.content;
    if(!reply)return;
    setTurns(old=>[...old.slice(-38),{role:'user',content:prompt},{role:'assistant',content:reply}]);
    setText('');
    if(!privateKey&&result.remaining!==null)setUsage(u=>u&&({...u,remaining:Number(result.remaining)}));
  }
  return <section className="ovf-ai ov-gateway" aria-label="Trò chuyện với AI">
    <div className="ov-gw-controls">
      <div>
        <select aria-label="Nguồn AI" disabled={busy} value={privateKey?'personal':'cloud'} onChange={e=>{
          setPrivate(e.target.value==='personal');setError('');setKey('');setTurns([]);setText('');
        }}>
          <option value="cloud">OpenViệt Cloud</option><option value="personal">API cá nhân</option>
        </select>
        <Button icon={<IconRefresh/>} type="text" aria-label="Cập nhật hạn mức" disabled={busy} onClick={refresh}/>
        <Button icon={<IconDelete/>} type="text" aria-label="Xóa trò chuyện" disabled={busy} onClick={()=>{setTurns([]);setError('');setText('');}}/>
      </div>
      {privateKey?<fieldset disabled={busy}>
        <select value={vendor[0]} aria-label="Nhà cung cấp AI" onChange={e=>{
          const next=vendors.find(v=>v[0]===e.target.value)!;
          setVendor(next);setModel(next[2]);setTurns([]);setError('');if(field.current)field.current.value='';
        }}>{vendors.map(v=><option key={v[0]} value={v[0]}>{v[1]}</option>)}</select>
        <input aria-label="Mô hình" placeholder="Mã mô hình" value={model} onChange={e=>{setModel(e.target.value);setTurns([]);}}/>
        <input ref={field} type="password" aria-label="Khóa API nhà cung cấp" autoComplete="off" placeholder={'API key '+vendor[1]}/>
        <small>Khóa và nội dung chat đi qua máy chủ OpenViệt tới {vendor[1]}. Khóa chỉ giữ trong phiên. Phí do bạn trả.</small>
      </fieldset>:<>
        {usage && <small>Còn {usage.remaining}/{usage.limit} lượt · Đặt lại lúc 0 giờ Việt Nam</small>}
        {usage && !usage.ready && <small>Đang chờ kết nối mô hình trên 9Router.</small>}
        <details onToggle={e=>{if(!e.currentTarget.open)setKey('');}}>
          <summary>API cho ứng dụng ngoài</summary>
          <small>URL gốc</small><code>{trustedEndpoint()}/router/v1</code>
          <small>Mô hình <b>openviet-free</b> · Dùng chung hạn mức chat.</small>
          <Button size="small" disabled={busy||!usage} onClick={()=>manage('POST')}>{usage?.issued?'Đổi khóa':'Tạo khóa'}</Button>
          {usage?.issued&&<Button size="small" disabled={busy} onClick={()=>manage('DELETE')}>Thu hồi</Button>}
          {key&&<><small>Chỉ hiện lần này. Hãy sao chép và giữ kín.</small>
          <input aria-label="Khóa OpenViệt AI mới" readOnly type="password" value={key} onFocus={e=>e.target.select()}/>
          <Button size="small" icon={<IconCopy/>} onClick={async()=>{try{await navigator.clipboard.writeText(key);setCopied(true);}catch{setError('Vui lòng sao chép khóa thủ công.');}}}>{copied?'Đã sao chép':'Sao chép khóa'}</Button></>}
        </details>
      </>}
    </div>
    <div ref={chat} className="ovf-ai-scroll" role="log">
      {!turns.length&&<><h2>Hỏi OpenViệt AI</h2><small>Chỉ gửi nội dung cuộc trò chuyện này. Không tự đọc tệp hoặc sửa dữ liệu.</small></>}
      {turns.map((t,i)=><p data-role={t.role} key={i}>{t.content}</p>)}
      {busy&&<small role="status">Đang xử lý…</small>}
      {error&&<small role="alert">{error}</small>}
    </div>
    <form className="ovf-ai-compose" onSubmit={e=>{e.preventDefault();void send();}}>
      <textarea id="ovf-chat-input" disabled={busy} value={text} onChange={e=>setText(e.target.value)} maxLength={6000} rows={3}
        placeholder="Nhập câu hỏi…" aria-label="Câu hỏi AI" onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}
        }}/>
      <footer><small>{privateKey?vendor[1]:'OpenViệt Cloud'}</small>
        <Button shape="circle" type="primary" htmlType="submit" aria-label="Gửi câu hỏi" icon={<IconArrowUp/>}
          disabled={busy||!text.trim()||(!privateKey&&(!usage?.ready||usage.remaining===0))}/></footer>
    </form>
  </section>;
}
