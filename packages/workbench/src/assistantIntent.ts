import { normalizeSearchText } from './registries';
import type {trainNavigator} from './navigationModel';
import {request,type WorkItem} from './workItems';

type Navigator=ReturnType<typeof trainNavigator>;
import type {Tool,Hit} from './assistantTools';
export type Turn={ attachment?:string; sources?:{url:string;title:string}[]; web?:boolean; photo?:{count:number;events:string[]}; incomplete?:boolean; plan?:Tool[]; hits?:Hit[]; steps?:string[]; text:string; message:string; options?:string[]; destination?:string; source?:'cloud'|'personal' };
const polite=/^(?:(?:lam on|vui long|toi muon|toi can|cho toi|cho minh|hay|giup toi|giup minh|ban|toi|minh)\s+)+/;
const command=/^(?:mo|vao|di toi|di den|chuyen|quay lai|ve|xem|tim|open|go to|show|switch to)(?:\s|$)/;
const question=/\b(?:la gi|la ai|the nao|tai sao|vi sao|lam sao|cach nao|giai thich|huong dan|so sanh|phan tich|bao nhieu|co nen|nhu nao|giup gi|duoc khong)\b/;
const write=/^(?:xoa|sua|them|ghi|gui|duyet|luu|tao|cai dat|go cai|tach|gop|cap nhat|doi ten|chinh sua|delete|remove|install|invite|pay)\b/;
const blocked='Chưa thể thực hiện thao tác này từ khung chat. Không có dữ liệu nào được thay đổi.';
export async function taskSummary(token:string,signal:AbortSignal){
  const rows=await request<WorkItem[]>('/api/work-queue?sent=false',token,signal);
  const now=new Date();
  const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
  const todo=rows.filter(t=>t.status==='draft').sort((a,b)=>(a.due_date||'9999').localeCompare(b.due_date||'9999'));
  if(!todo.length)return 'Bạn không có việc nào cần xử lý.';
  const overdue=todo.filter(t=>t.due_date&&t.due_date<today).length;
  const due=todo.filter(t=>t.due_date===today).length;
  const top=todo.slice(0,5).map((t,i)=>{
    const date=t.due_date?' · '+t.due_date.split('-').reverse().join('/'):'';
    return (i+1)+'. '+(t.doc_no||t.doctype)+date+' — '+t.body.slice(0,105);
  });
  return [todo.length+' việc cần xử lý · '+overdue+' quá hạn · '+due+' đến hạn hôm nay',...top].join('\n');
}
export function interpret(input:string,model:Navigator,turns:Turn[]) {
  const plain=normalizeSearchText(input).replace(/\s+/g,' ');
  const s=plain.replace(polite,'');
  const last=turns.at(-1);
  if(/^(?:liet ke|xem|thong ke|dem|co bao nhieu) (?:cac )?lop(?: du lieu)?(?: dang (?:bat|hien thi)| tren ban do)?[?.!]*$/.test(s))
    return {kind:'tools',tools:[{name:'list_layers'}] as Tool[]} as const;
  if(/^(?:xem |doc |hien )?(?:thuoc tinh )?(?:doi tuong|thua dat|thua) (?:dang|da) chon[?.!]*$/.test(s))
    return {kind:'tools',tools:[{name:'read_selection'}] as Tool[]} as const;
  const find=input.match(/^(?:(?:hãy|hay|giúp tôi|cho tôi)\s+)?(?:tìm|tim|tìm kiếm|tim kiem)\s+(?:đối tượng|doi tuong|thửa đất|thua dat|thửa|thua)\s+(.+)$/iu);
  if(find)return {kind:'tools',tools:[{name:'find_features',query:find[1].trim()}] as Tool[]} as const;
  // “Xem” can request data, even when the command palette has no matching page.
  const lookup=s.replace(/^xem (?:(?:giup|cho) (?:toi|minh|tao) )?/,'');
  if((/^(?:tom tat|tong hop|liet ke|kiem tra|dem)\b/.test(lookup)||/^xem (?:cong )?viec\b/.test(s))&&/\bviec\b/.test(lookup)&&/\bthong bao\b/.test(lookup))
    return {kind:'tools',tools:[{name:'work_summary'},{name:'unread_notifications'}] as Tool[]} as const;
  if(/^(?:ban )?(?:dang )?(?:nho gi|nho nhung gi|xem bo nho|bo nho|da ghi nho gi)[?.!]*$/.test(s))
    return {kind:'memory'} as const;
  const remember=input.match(/^(?:(?:hãy|hay|vui lòng|làm ơn|bạn)\s+)?(?:ghi nhớ|ghi nho|nhớ rằng|nho rang|nhớ giúp tôi|nhớ kỹ|hãy nhớ|hay nho|nhớ(?= tôi | mình | tao )|remember)(?:\s+(?:rằng|là|giúp tôi))?[\s:,]+(.+)$/isu);
  if(remember)return {kind:'remember',note:remember[1].trim()} as const;
  if(/^(?:ghi nho|hay nho|remember)[:., ]*$/.test(plain))return {kind:'memory'} as const;
  if(/^(?:quen|xoa) (?:tat ca )?(?:bo nho|ghi nho|nhung gi da nho)$/i.test(s))return {kind:'memory'} as const;
  if(/^(?:(?:hom nay )?(?:toi |minh |tao )?(?:con |co |can lam )?(?:bao nhieu |may )?(?:cong )?viec (?:gi|nao|qua han|den han|can lam|can xu ly)|(?:tom tat|tong hop|liet ke|kiem tra|dem) (?:cac )?(?:cong )?viec|(?:hom nay )?(?:toi )?can lam gi hom nay)\b/.test(lookup))
    return {kind:'tools',tools:[{name:'work_summary'}] as Tool[]} as const;
  if(/^(?:dem |kiem tra |co |con )?(?:bao nhieu |may )?thong bao (?:chua doc|moi nao|gi moi)\b/.test(lookup))return {kind:'tools',tools:[{name:'unread_notifications'}] as Tool[]} as const;
  if(/^(?:mo lai|mo lai muc vua roi|quay lai muc truoc)$/.test(s)){
    const id=turns.slice().reverse().find(t=>t.destination)?.destination;
    const item=model.targets.find(t=>t.id===id);
    return item&&!item.external ? {kind:'open',item} as const : {kind:'local',message:'Chưa có mục đã mở trong phiên này.'} as const;
  }
  const pick=s.match(/^(?:(?:mo|chon) )?(?:muc |so )?(?:thu )?([1-5]|mot|hai|ba|bon|nam)$/);
  if(last?.options?.length&&pick){
    const index=Number(pick[1]) || ['','mot','hai','ba','bon','nam'].indexOf(pick[1]);
    const item=model.targets.find(t=>t.id===last.options?.[index-1]);
    if(item&&!item.external)return {kind:'open',item} as const;
  }
  const search=input.match(/^(?:(?:hãy|hay|vui lòng|giúp tôi|cho tôi|bạn)\s+)?(?:(?:mở|mo|vào|vao)\s+(?:openviệt )?(cloud|việc của tôi|viec cua toi)[, ]+(?:(?:rồi|và|roi|va)\s+)?)?(?:tìm kiếm|tim kiem|tìm|tim|kiếm|kiem)\s+(?:(tệp|tep|file|tập tin|thư mục|thu muc|việc|viec|công việc|cong viec)\s+)?(.+)$/iu);
  if(search&&(search[1]||search[2])&&!question.test(s)&&!input.includes('?')){
    const work=normalizeSearchText(search[2]||search[1]).includes('viec');
    const query=search[3].replace(/\s+(?:trong|trên|tren)\s+(?:openviệt )?cloud$/iu,'').trim();
    return {kind:'search',work,query} as const;
  }
  if(/^(?:dung|khong|huy) (?:mo|chuyen|vao|xoa|sua|gui)\b/.test(s))return {kind:'local',message:'Đã giữ nguyên màn hình và dữ liệu.'} as const;
  const writing=/^(?:tao (?:mot )?(?:bai|doan|cau|vi du|noi dung|mau|ke hoach|danh sach|bang so sanh|muon|can|ten|la|dang|co|thich)|(?:sua|chinh sua|doi|them|xoa) (?:loi|code|doan|cau|bai|van ban))\b/.test(s);
  if(!question.test(s)&&!input.includes('?')&&write.test(s)&&!writing)
    return {kind:'local',message:blocked} as const;

  const explicit=command.test(s)&&!/^mo (?:bai|ta|hinh|phong|rong)\b/.test(s)&&!question.test(s)&&!input.includes('?');
  const exact=model.targets.some(t=>normalizeSearchText(t.label)===s)||/^(gis|erp|cloud|trang chu|thong bao|viec cua toi|ho so|tai khoan)$/.test(s);
  if(!explicit&&!exact)return {kind:'chat'} as const;
  if(/[:/\\@]/.test(input))return {kind:'local',message:'Trợ lý chỉ mở ứng dụng trong danh sách của bạn. Hãy nhập tên ứng dụng thay cho đường dẫn.'} as const;
  // “Tìm hiểu” is a question, not a request to find or open an app.
  if(/^tim hieu\s+/.test(s))return {kind:'chat'} as const;
  const nav=model.predict(input);
  if(nav.automatic&&!nav.options[0].external)return {kind:'open',item:nav.options[0]} as const;
  if(nav.options.length)return {kind:'local',message:nav.options[0].external?'Mở ứng dụng trong tab mới?':'Bạn muốn mở mục nào?',options:nav.options.map(t=>t.id)} as const;
  const app=s.match(/(?:^|\s)(?:openviet\s*)?(gis|erp)(?:\s|$)/)?.[1];
  const options=model.targets.filter(t=>t.id.startsWith('app:')&&!t.external).slice(0,3).map(t=>t.id);
  if(app&&!model.targets.some(t=>t.id==='app:openviet_'+app))
    return {kind:'local',message:'OpenViệt '+app.toUpperCase()+' chưa có trong danh sách ứng dụng bạn có thể mở ở tổ chức này.',options} as const;
  if(nav.message)return {kind:'local',message:nav.message} as const;
  return {kind:'local',message:'Mình hiểu đây là yêu cầu mở ứng dụng nhưng chưa tìm thấy mục tương ứng. Nếu muốn hỏi AI, hãy bắt đầu bằng “Giải thích…”.',options} as const;
}
