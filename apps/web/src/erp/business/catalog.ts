import {hostedErp} from '@openviet-framework/workbench';
import { accounting } from './accounting';
import { attendance } from './attendance';
import { digitalOffice } from './digital-office';
import { expenses } from './expenses';
import { gisExpenses } from './gis-expenses';
import { people } from './people';
import { operations } from './operations';

export const ERP_WORKSPACES = [accounting, people, attendance, expenses, gisExpenses, digitalOffice, ...operations];

export function appUrl(id?: string) {
  const url = new URL(window.location.href);
  const key=hostedErp?'module':'app';
  if (id) url.searchParams.set(key, id);
  else url.searchParams.delete(key);
  return url;
}

export function currentApp() {
  const id = new URLSearchParams(window.location.search).get('app');
  return ERP_WORKSPACES.find(app => app.id === id);
}
