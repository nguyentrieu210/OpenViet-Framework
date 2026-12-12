// Disposable signed products. Images are inert digests. The browser test drives
// the actual installer, with a test double limited to the Docker/health boundary.
import {prepare,load} from "../scripts/service-apps.mjs";
import {copyFile,cp,readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";
const root=process.argv[2], pkg=process.env.OVF_MARKETPLACE_DIR, trust=process.env.OVF_MARKETPLACE_TRUST_FILE;
const issuer="https://identity.example.test";
const release={api:"sha256:"+"1".repeat(64),web:"sha256:"+"2".repeat(64),postgres:"sha256:"+"3".repeat(64),version:1};
await prepare({oidc:{issuer,authorize:issuer+"/auth",jwks:issuer+"/jwks",token:issuer+"/token"},
  releases:{openviet_erp:release,openviet_gis:release,
    openviet_cad:{version:1,web:"sha256:"+"4".repeat(64)},
    openviet_3d:{version:1,web:"sha256:"+"5".repeat(64)}},tenants:[{
    id:"11111111-1111-4111-8111-111111111111", name:"QA organization",
    openviet_cad:{port:29404,origin:"https://cad.example.test"},
    openviet_3d:{port:29405,origin:"https://3d.example.test"},
    openviet_erp:{port:29401,client:"openviet-erp",origin:"https://erp.example.test"},
    openviet_gis:{port:29402,setupPort:29403,client:"openvietgis",origin:"https://gis.example.test",secret:"placeholder-only-value-for-ci"}
  }]},root);
await load(root);
await copyFile(join(root,"public/bindings.json"),join(root,"bindings.json"));
await cp(join(root,"public/packages"),pkg,{recursive:true});
const read=async file=>JSON.parse(await readFile(file,"utf8"));
await writeFile(trust,JSON.stringify([...(await read(trust)),...(await read(join(root,"public/publishers.json")))]));
console.log("OVF_SERVICE_APPS_DIR="+root);
