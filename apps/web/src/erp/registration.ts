import { CompanyBoundary, CompanyTools } from './business/accounting/Companies';
import { AppDirectory } from './business/AppDirectory';
import { ERP_WORKSPACES } from './business/catalog';

export function registerErp(ids:string[]) {
  const enabled=ERP_WORKSPACES.filter(item=>ids.includes(item.id));
  const workspaces=enabled.some(item=>item.id==='inventory')?enabled:enabled.map(item=>item.id==='accounting'
    ? {...item,panels:item.panels?.filter(panel=>panel.id!=='stock-ledger')}:item);
  return {home:AppDirectory,boundary:CompanyBoundary,tools:CompanyTools,workspaces};
}
