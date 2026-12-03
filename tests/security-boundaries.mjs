import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { httpError, authHttpError, AppError } from "../server/errors.mjs";
import { requestIdFor, logRequestError } from "../server/request-context.mjs";
import { createGoodKotaServer } from "../server/server.mjs";
const privateMarker = "SYNTHETIC_PRIVATE_TOKEN@example.test";
for(const error of [new Error(privateMarker),new Error("Too many "+privateMarker),new AppError(privateMarker,{status:400}),new Error("Email delivery "+privateMarker)]){
  for(const mapper of [httpError,authHttpError]){
    const result=mapper(error); assert.equal(result.status,500); assert(!JSON.stringify(result).includes(privateMarker));
  }
}
assert.deepEqual(httpError(new Error("Menu changed. Review your cart before ordering.")),{status:400,code:"BAD_REQUEST",message:"Menu changed. Review your cart before ordering."});
assert.equal(httpError(new Error("Too many orders in the last hour. Try again later.")).status,429);
assert.equal(authHttpError(new Error("Verify your email before activating merchant access.")).status,400);
const requestId=requestIdFor({headers:{"x-request-id":privateMarker}});
assert.match(requestId,/^[a-f0-9-]{36}$/);
const logs=[];const oldLog=console.error;
try{console.error=entry=>logs.push(entry);logRequestError({requestId,path:"/api/auth/"+privateMarker,error:new Error(privateMarker),code:privateMarker});}finally{console.error=oldLog;}
assert.equal(logs.length,1);assert(!logs[0].includes(privateMarker));assert.equal(JSON.parse(logs[0]).requestId,requestId);
const dir=await mkdtemp(join(tmpdir(),"goodkota-security-"));
const root=join(dir,"public");
await mkdir(join(root,"js"),{recursive:true});await mkdir(join(root,"css"),{recursive:true});
await writeFile(join(root,"index.html"),"fixture");await writeFile(join(root,"js","app.js"),"// public");
await writeFile(join(root,"private.json"),privateMarker);await writeFile(join(root,"js","private.json"),privateMarker);
await symlink(join(root,"private.json"),join(root,"css","styles.css"));
const server=createGoodKotaServer({root,authProvider:"local",authDir:join(dir,"auth"),stateDir:join(dir,"state"),dataDir:join(dir,"payfast")});
try{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const base="http://127.0.0.1:"+server.address().port;
 assert.equal((await fetch(base+"/")).status,200);assert.equal((await fetch(base+"/js/app.js")).status,200);
 assert.equal((await fetch(base+"/js/app.js",{method:"HEAD"})).status,200);
 for(const path of ["/private.json","/js/private.json","/js/","/css/styles.css","/js/..%2fprivate.json","/server/server.mjs"]){
   const response=await fetch(base+path);assert.equal(response.status,404,path);assert(!(await response.text()).includes(privateMarker));
 }
}finally{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
console.log("S08 error redaction, request correlation and static asset boundary passed.");
