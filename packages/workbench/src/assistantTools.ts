export const toolLabels = {
  work_summary:'Tóm tắt việc cần xử lý',
  unread_notifications:'Đếm thông báo chưa đọc',
  list_layers:'Thống kê các lớp đang hiển thị',
  read_selection:'Xem thuộc tính đối tượng đang chọn',
  find_features:'Tìm đối tượng',
  propose_attribute:'Xem trước thuộc tính',
  open_draft:'Mở bản nháp',
  focus_feature:'Đưa bản đồ tới đối tượng',
};
export type Tool = {name:keyof typeof toolLabels; query?:string};
export type Hit = {key:string;label:string;action?:'draft'};
export type Result = {message:string;hits?:Hit[]};
export type MapRequest = (tool:Tool,signal:AbortSignal)=>Promise<Result>;
export function title(tool:Tool) {
  return toolLabels[tool.name]+(tool.name==='find_features'?' “'+tool.query+'”':'');
}
export function safeTool(t:Tool,allowFocus=false) {
  if(!t||!Object.hasOwn(toolLabels,t.name))return false;
  if(t.name==='propose_attribute'){
    if(!allowFocus||typeof t.query!=='string'||t.query.length>700)return false;
    try{
      const pair=JSON.parse(t.query);
      return Array.isArray(pair)&&pair.length===2&&pair.every(v=>typeof v==='string'&&!!v.trim()&&v.length<=256&&!/[\x00-\x1f]/.test(v));
    }catch{return false}
  }
  if(t.name==='focus_feature'||t.name==='open_draft')return allowFocus&&typeof t.query==='string'&&/^[\da-f-]{36}$/.test(t.query);
  if(t.name!=='find_features')return t.query===undefined;
  return typeof t.query==='string'&&!!t.query.trim()&&t.query.length<=120&&!/[\x00-\x1f]/.test(t.query);
}

// The client only decodes proposals. Tool results never become chat messages.
export async function readStream(response:Response,update:(text:string)=>void,allowTools:boolean){
  if(!response.body)throw Error();
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='',content='';
  let sources:{url:string;title:string}[]|undefined;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)throw Error();
      buffer+=value;
      const lines=buffer.split('\n');
      buffer=lines.pop()!;
      for(const line of lines){
        if(!line.startsWith('data:'))continue;
        const data=line.slice(5).trim();
        if(data==='[DONE]'&&content.trim())return {choices:[{message:{content}}],sources};
        const chunk=JSON.parse(data);
        if(chunk.error)throw Error();
        if(Array.isArray(chunk.sources))sources=chunk.sources.filter((s:{url:string;title:string})=>typeof s?.url==='string'&&s.url.startsWith('https://')&&typeof s.title==='string').slice(0,12);
        if(chunk.proposal){
          const plan=chunk.proposal;
          if(!allowTools||!Array.isArray(plan)||plan.length<1||plan.length>5||!plan.every(t=>safeTool(t)))throw Error();
          return {proposal:plan as Tool[]};
        }
        const piece=chunk.choices?.[0]?.delta?.content;
        if(typeof piece==='string'){
          content+=piece;
          if(content.length>64000)throw Error();
          update(content);
        }
      }
    }
  }finally{await reader.cancel().catch(()=>{});}
}
