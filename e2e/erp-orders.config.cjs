const {randomBytes}=require('node:crypto');
const {resolve}=require('node:path');
if(!process.env.ERP_REPO)throw Error('Set ERP_REPO to the ERP checkout and put ovf-erp-server on PATH');
const cwd=resolve(process.env.ERP_REPO);
delete process.env.DATABASE_URL;
if(!process.env.OVF_STOCK_E2E){
 process.env.OVF_STOCK_E2E='1'; process.env.OVF_AUTH_SECRET=randomBytes(48).toString('hex');
}
const dist=resolve(process.env.ERP_FRAMEWORK_DIST || process.env.ERP_WEB_DIST || resolve(__dirname,'../apps/web/dist-erp'));
module.exports={testDir:'.',testMatch:'erp-order-cycle.local.mjs',outputDir:'../target/erp-order-tests',workers:1,timeout:65000,
 use:{baseURL:'http://127.0.0.1:5248',actionTimeout:6500,viewport:{width:1410,height:850}},
 webServer:[
 {command:'ovf-erp-server',cwd,url:'http://127.0.0.1:8248/api/health',stderr:'ignore',reuseExistingServer:false,env:{
   OVF_ENV:'development',OVF_BIND_ADDR:'127.0.0.1:8248',OVF_DEV_MEMORY_STORE:'1',ERP_APPS:'inventory,purchasing,sales,accounting,people,payroll,attendance,expenses,gis-expenses,digital-office,crm,manufacturing,assets',OVF_RATE_LIMIT_PER_MIN:'1800'}},
 {command:'node scripts/serve-web-local.mjs "'+dist+'" 5248 http://127.0.0.1:8248',cwd,url:'http://127.0.0.1:5248',reuseExistingServer:false}
]};

if(process.env.ERP_FRAMEWORK_DIST){
 const cfg=module.exports;
 cfg.testMatch=['erp-workbench.local.mjs','erp-order-cycle.local.mjs'];
 cfg.outputDir='../target/erp-hosted-tests';
 cfg.use.baseURL='http://127.0.0.1:5250';
 cfg.use.actionTimeout=12000;
 cfg.webServer.push({command:'ovf-server',cwd,url:'http://127.0.0.1:8249/api/health',reuseExistingServer:false,env:{
   OVF_ENV:'development',OVF_BIND_ADDR:'127.0.0.1:8249',OVF_DEV_MEMORY_STORE:'1',OVF_RATE_LIMIT_PER_MIN:'1800'}},
   {command:'node erp-shell-server.cjs',cwd:__dirname,url:cfg.use.baseURL,reuseExistingServer:false});
}
