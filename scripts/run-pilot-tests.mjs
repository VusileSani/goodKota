import {readFile,readdir} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
const root=fileURLToPath(new URL("../",import.meta.url));
const inventory=JSON.parse(await readFile(join(root,"docs/PILOT-TEST-INVENTORY.json"),"utf8"));
async function walk(dir){
 const results=[];
 for(const e of await readdir(join(root,dir),{withFileTypes:true})){
  const p=dir+"/"+e.name;
  if(e.isDirectory())results.push(...await walk(p));
  else if(e.isFile()&&/\.(mjs|cjs|js|ts|mts|cts)$/.test(p))results.push(p);
 }
 return results.sort();
}
const discovered=await walk("tests");
const listed=inventory.tests.map(t=>t.path).sort();
if(new Set(listed).size!==listed.length||JSON.stringify(discovered)!==JSON.stringify(listed))throw Error("Test inventory mismatch. Added or removed tests must be explicitly reviewed: "+JSON.stringify({unlisted:discovered.filter(p=>!listed.includes(p)),missing:listed.filter(p=>!discovered.includes(p))}));
for(const t of inventory.tests){
 if(!["active","legacy-not-applicable","pending-migration"].includes(t.status)||!t.reason||!t.kind||(t.status==="active"?!["regression","capacity"].includes(t.suite):t.suite!==null||!t.review))throw Error("Invalid test classification: "+t.path);
}
const mode=process.argv[2]||"regression";
if(!["inventory","regression","capacity"].includes(mode))throw Error("Choose inventory, regression or capacity.");
const counts=Object.fromEntries(["active","legacy-not-applicable","pending-migration"].map(s=>[s,inventory.tests.filter(t=>t.status===s).length]));
console.log(JSON.stringify({testInventory:counts,total:listed.length,mode,review:inventory.reviewStatus}));
for(const t of inventory.tests.filter(t=>t.status!=="active"))console.log(JSON.stringify({notExecuted:t.path,status:t.status,reason:t.reason,review:t.review}));
if(mode!=="inventory"){
 const selected=inventory.tests.filter(t=>t.status==="active"&&t.suite===mode);
 if(!selected.length)throw Error("No selected active tests");
 const outcomes=[];
 for(const t of selected){
  console.log("RUN "+t.path);
  const start=Date.now();
  const result=spawnSync(process.execPath,[join(root,t.path)],{cwd:root,stdio:"inherit",timeout:120000});
  outcomes.push({path:t.path,kind:t.kind,passed:result.status===0&&!result.error,exit:result.status,signal:result.signal||null,elapsedMs:Date.now()-start});
 }
 const failures=outcomes.filter(o=>!o.passed);
 console.log(JSON.stringify({suite:mode,selected:selected.length,passed:outcomes.length-failures.length,failed:failures.length,results:outcomes}));
 if(failures.length)process.exitCode=1;
}
