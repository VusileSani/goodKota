import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {createGoodKotaServer} from "../server/server.mjs";
import {createFirestoreStorage} from "../server/firestore-storage.mjs";
import {seed} from "../js/data/seed.js";

// No configurable URL, cloud credentials, network client or external mail.
// Every HTTP request targets a server created here, bound to loopback.
function fixture(){
 const docs=new Map(), counters={documentReads:0,documentWrites:0,documentDeletes:0,transactions:0};
 let tail=Promise.resolve();
 const snapshot=ref=>{
  if(ref.kind==="collection"){
   const rows=[...docs].filter(([k])=>k.startsWith(ref.path+"/")&&!k.slice(ref.path.length+1).includes("/"));
   counters.documentReads+=Math.max(1,rows.length);
   return {docs:rows.map(([k,v])=>({id:k.split("/").at(-1),data:()=>structuredClone(v)}))};
  }
  counters.documentReads++;
  return {id:ref.id,data:()=>docs.has(ref.path)?structuredClone(docs.get(ref.path)):undefined};
 };
 const firestore={
  collection(path){
   const collection={kind:"collection",path,get:async()=>snapshot(collection)};
   collection.doc=id=>{const ref={kind:"doc",id,path:path+"/"+id,get:async()=>snapshot(ref)};return ref;};
   return collection;
  },
  runTransaction(fn){
   counters.transactions++;
   const run=tail.then(async()=>{
    const changes=[];
    const result=await fn({get:async ref=>snapshot(ref),set:(ref,value)=>changes.push(["set",ref.path,structuredClone(value)]),delete:ref=>changes.push(["delete",ref.path])});
    for(const [op,k,v] of changes){if(op==="set"){docs.set(k,v);counters.documentWrites++;}else{docs.delete(k);counters.documentDeletes++;}}
    return result;
   });
   tail=run.catch(()=>{});return run;
  }
 };
 return {docs,counters,cloud:createFirestoreStorage(firestore)};
}
const stats=values=>{
 const sorted=[...values].sort((a,b)=>a-b);
 const q=p=>Math.round(sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]*100)/100;
 return {samples:sorted.length,p50Ms:q(.5),p95Ms:q(.95),maxMs:q(1)};
};
async function run(iteration){
 const {docs,counters,cloud}=fixture();
 const merchants=Array.from({length:5},(_,i)=>{
  const m=structuredClone(seed.merchants[0]);m.id="capacity-m"+i;m.name="Synthetic "+i;m.listingStatus="active";m.online=true;
  m.menu=m.menu.map(p=>({...p,id:m.id+"-"+p.id}));return m;
 });
 const customers=Array.from({length:50},(_,i)=>"capacity-c"+i);
 const operators=merchants.map((_,i)=>"capacity-op"+i);
 const people=new Map([...customers,...operators].map(uid=>[uid,{uid,email:uid+"@example.test",emailVerified:true}]));
 const roles={merchants:Object.fromEntries(operators.map((uid,i)=>[uid,{merchantId:merchants[i].id,email:people.get(uid).email}])),invites:[]};
 const past=Array.from({length:50},(_,i)=>({id:"GK-"+(10000+i).toString(16).toUpperCase().padStart(16,"0"),merchantId:merchants[i%5].id,customerId:customers[i],customer:"Synthetic",contact:{email:people.get(customers[i]).email},status:"completed",paymentStatus:"unpaid",fulfillment:"pickup",total:4800,items:[{productId:merchants[i%5].menu[0].id,name:"Classic Kota",unitPrice:4800,qty:1,choices:[]}],createdIso:"2020-01-01T10:00:00.000Z",createdAt:"Fixture",updatedAt:"2020-01-01T10:10:00.000Z"}));
 const initial={...structuredClone(seed),merchants,orders:past,events:[],profiles:{},applications:[],supportCases:[],revision:1};
 await cloud.state.update(()=>({state:initial,result:null}));
 await cloud.roles.update(r=>{Object.assign(r,roles);});
 for(const key of Object.keys(counters))counters[key]=0;
 const decoded=uid=>({uid,auth_time:Math.floor(Date.now()/1000),firebase:{}});
 const auth={getUser:async uid=>people.get(uid),verifyIdToken:async uid=>decoded(uid),verifySessionCookie:async(token,revoked)=>{assert.equal(revoked,true);return decoded(token.replace("fixture-",""));},createSessionCookie:async uid=>"fixture-"+uid};
 const server=createGoodKotaServer({storageProvider:"firestore",authProvider:"firebase",cloudStorage:cloud,firebaseAuth:auth,publicOrigin:"https://capacity.invalid",pilotRoster:merchants.map(m=>m.id).join("|"),devMail:false,mailApiKey:"",mailFrom:"",sendOrderReady:async()=>{},token:"",encryptionKey:""});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const base="http://127.0.0.1:"+server.address().port;
 const samples={checkout:[],command:[],queue:[],status:[]};let requests=0,http5xx=0,httpErrors=0,transportErrors=0;
 const call=async(uid,path,type=null,payload=null,bucket="queue")=>{
  const began=performance.now();requests++;
  try{
   const response=await fetch(base+path,{redirect:"error",signal:AbortSignal.timeout(15000),headers:{Cookie:"__session=fixture-"+uid,Origin:"https://capacity.invalid","Content-Type":"application/json"},...(type?{method:"POST",body:JSON.stringify({type,payload})}:{})});
   const result=await response.json();
   if(response.status>=500)http5xx++;
   if(!response.ok){httpErrors++;throw Error("Unexpected HTTP "+response.status+" "+(result.code||""));}
   return result;
  }catch(error){if(error.name==="TimeoutError"||error.name==="TypeError")transportErrors++;throw error;}
  finally{samples[bucket].push(performance.now()-began);}
 };
 const payload=i=>({accountId:customers[i],merchantId:merchants[i%5].id,requestId:"GK-"+(i+1).toString(16).toUpperCase().padStart(16,"0"),details:{firstName:"Fixture",lastName:"Customer",phone:"0111111111",email:people.get(customers[i]).email},cart:[{productId:merchants[i%5].menu[0].id,name:"Classic Kota",qty:1,unitPrice:4800,choices:[]}]});
 const receipts=new Map();let replays=0,polls=0;
 const poll=async()=>{const snapshots=await Promise.all(operators.map(uid=>call(uid,"/api/data")));polls+=snapshots.length;for(const [i,r] of snapshots.entries())assert(r.state.orders.every(o=>o.merchantId===merchants[i].id));};
 try{
  // Five waves of ten distinct customers; merchant reads overlap each burst.
  for(let wave=0;wave<5;wave++){
   const batch=Array.from({length:10},(_,j)=>wave*10+j);
   const [created]=await Promise.all([Promise.all(batch.map(i=>call(customers[i],"/api/actions","pickup_order_created",payload(i),"checkout"))),poll()]);
   for(const [j,r] of created.entries()){const i=batch[j];assert(r.checkoutReceipt?.orderId);receipts.set(i,r.checkoutReceipt.orderId);}
   // Simulate discarded acknowledgements: status lookup + replay same intent.
   await Promise.all(batch.slice(0,2).map(async i=>{
    const checked=await call(customers[i],"/api/checkout/status?intent="+payload(i).requestId,null,null,"status");
    assert.equal(checked.receipt.orderId,receipts.get(i));
    const retry=await call(customers[i],"/api/actions","pickup_order_created",payload(i),"checkout");
    assert.equal(retry.checkoutReceipt.orderId,receipts.get(i));replays++;
   }));
   await poll();
   // One command wave per transition; no simulated third party sends.
   for(const status of ["accepted","ready","completed"])await Promise.all(batch.map(i=>call(operators[i%5],"/api/actions","order_status_changed",{orderId:receipts.get(i),status},"command")));
  }
  await poll();
  const state=await cloud.state.read();
  assert.equal(state.orders.length,100);
  assert.equal(new Set(receipts.values()).size,50);
  for(const [i,id] of receipts){const orders=state.orders.filter(o=>o.customerId===customers[i]&&o.requestId===payload(i).requestId);assert.equal(orders.length,1);assert.equal(orders[0].id,id);assert.equal(orders[0].status,"completed");assert.equal(orders[0].paymentStatus,"unpaid");}
  assert.equal(httpErrors,0);assert.equal(http5xx,0);assert.equal(transportErrors,0);
  const timings=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,stats(v)]));
  const result={environment:"loopback HTTP, serialized in-memory Firestore protocol fixture; NOT cloud performance",iteration,node:process.version,merchantScreens:5,syntheticCustomers:50,initialOrders:50,newOrders:50,finalOrders:100,concurrentCheckoutBurst:10,replays,polls,requests,http5xx,httpErrors,transportErrors,duplicates:0,lost:0,timings,simulatedAdapterOperations:{...counters},cloudTransactionRetries:null,cloudCost:null,proposedLatencyTargetsMs:{checkout:2500,command:1500},localLatencyWithinProposedTargets:timings.checkout.p95Ms<=2500&&timings.command.p95Ms<=1500};
  console.log(JSON.stringify(result));
  return result;
 }finally{await new Promise(resolve=>server.close(resolve));}
}
await run(1);await run(2);
console.log("T01 bounded synthetic capacity invariants passed; managed-cloud rehearsal outstanding.");
