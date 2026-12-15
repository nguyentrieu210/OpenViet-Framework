import {test as base,expect} from '@playwright/test';
export {expect};
export const hosted=!!process.env.ERP_FRAMEWORK_DIST;
export const entry=hosted?'/erp/?app=':'/?app=';
export const test=base.extend({
 request:async({playwright},use)=>{
   const client=await playwright.request.newContext({baseURL:'http://127.0.0.1:8248'});
   try{await use(client)}finally{await client.dispose()}
 }
});
