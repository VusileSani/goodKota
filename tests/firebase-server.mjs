import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGoodKotaServer } from "../server/server.mjs";

const dataDir = await mkdtemp(join(tmpdir(),"goodkota-firebase-http-"));
const now = Math.floor(Date.now()/1000);
const people = new Map([
  ["c1",{uid:"c1",email:"customer@example.test",emailVerified:true}],
  ["a1",{uid:"a1",email:"admin@example.test",emailVerified:true,multiFactor:{enrolledFactors:[{factorId:"totp"}]}}]
]);
const decoded = uid => ({uid,auth_time:now,firebase:{sign_in_second_factor:uid === "a1" ? "totp" : undefined}});
const revoked = new Set();
const firebaseAuth = {
  verifyIdToken:async id => decoded(id),
  createSessionCookie:async id => `cookie-${id}`,
  verifySessionCookie:async (cookie,checkRevoked) => { assert.equal(checkRevoked,true); const uid = cookie.replace("cookie-",""); if(revoked.has(uid)) throw new Error("revoked"); return decoded(uid); },
  getUser:async uid => people.get(uid),
  listUsers:async () => ({users:[...people.values()],pageToken:undefined})
};
const deliveries=[];
const server = createGoodKotaServer({authProvider:"firebase",firebaseAuth,adminUid:"a1",authDir:join(dataDir,"auth"),stateDir:join(dataDir,"state"),dataDir:join(dataDir,"payfast"),sendOrderReady:async data=>deliveries.push(data)});
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const post = (path,body,headers={}) => fetch(base+path,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
try {
  assert.equal((await post("/api/auth/login",{email:"admin@example.test",password:"anything"})).status,410);
  const exchange = await post("/api/auth/exchange",{idToken:"c1"});
  assert.equal(exchange.status,200);
  const cookie = exchange.headers.get("set-cookie").split(";")[0];
  const session = await (await fetch(base+"/api/auth/session",{headers:{Cookie:cookie}})).json();
  assert.deepEqual([session.user.role,session.user.emailVerified],["customer",true]);
  assert.equal((await post("/api/auth/invite",{merchantId:"m1",email:"bad@example.test"},{Cookie:cookie})).status,403);
  assert.equal((await post("/api/auth/claim",{code:"invalid"},{Cookie:cookie})).status,401);
  const profileSave = await post("/api/actions",{type:"customer_details_saved",payload:{fields:{firstName:"Nandi",lastName:"Dube",phone:"0111111111",email:"spoof@example.test"}}},{Cookie:cookie});
  assert.equal(profileSave.status,200);
  const adminExchange = await post("/api/auth/exchange",{idToken:"a1"});
  assert.equal(adminExchange.status,200);
  const adminCookie = adminExchange.headers.get("set-cookie").split(";")[0];
  const directory = await (await fetch(base+"/api/admin/customers",{headers:{Cookie:adminCookie}})).json();
  const listed = directory.customers.find(item => item.id === "c1");
  assert.deepEqual([listed.firstName,listed.lastName,listed.phone,listed.profileComplete,listed.orderCount],["Nandi","Dube","0111111111",true,0]);
  assert.equal((await fetch(base+"/api/data",{headers:{Cookie:cookie}})).status,200);
  const created=await (await post("/api/actions",{type:"pickup_order_created",payload:{merchantId:"m1",requestId:"GK-0000000000000001",cart:[{productId:"p1",name:"Classic Kota",unitPrice:4800,qty:1,choices:[]}]}},{Cookie:cookie})).json();
  const orderId=created.checkoutReceipt.orderId;
  await post("/api/actions",{type:"order_status_changed",payload:{orderId,status:"accepted"}},{Cookie:adminCookie});
  const ready=await (await post("/api/actions",{type:"order_status_changed",payload:{orderId,status:"ready"}},{Cookie:adminCookie})).json();
  assert.equal(ready.notificationDelivery.status,"sent");
  assert.equal(deliveries.length,1);assert.equal(deliveries[0].to,"customer@example.test");
  assert(!("readyDelivery" in ready));assert(!("readyDelivery" in ready.state));
  const customerReady=await (await fetch(base+"/api/data",{headers:{Cookie:cookie}})).json();
  assert(!("contact" in customerReady.state.orders[0]));assert.equal(customerReady.state.notifications[0].type,"order_ready");
  const logout = await post("/api/auth/logout",{},{Cookie:adminCookie});
  assert.equal(logout.status,200);
  assert.match(logout.headers.get("set-cookie"),/__session=; Path=\/; HttpOnly; SameSite=Strict; Max-Age=0/);
  assert.equal((await (await fetch(base+"/api/auth/session")).json()).user,null);
  // Ordinary logout clears this browser; a stolen copy requires emergency revocation.
  assert.equal((await fetch(base+"/api/admin/customers",{headers:{Cookie:adminCookie}})).status,200);
  revoked.add("a1");
  assert.equal((await fetch(base+"/api/admin/customers",{headers:{Cookie:adminCookie}})).status,401);
  assert.equal((await post("/api/actions",{type:"merchant_availability_changed",payload:{merchantId:"m1",online:false}},{Cookie:adminCookie})).status,401);
  assert.equal((await (await fetch(base+"/api/auth/session",{headers:{Cookie:cookie}})).json()).user.role,"customer");
  console.log("Firebase session HTTP boundary passed.");
} finally { await new Promise(resolve => server.close(resolve)); await rm(dataDir,{recursive:true,force:true}); }
