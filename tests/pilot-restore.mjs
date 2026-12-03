import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createFirestoreStorage} from "../server/firestore-storage.mjs";
import {createStateRepository} from "../server/state.mjs";
import {createFirebaseIdentity} from "../server/firebase-auth.mjs";
import {reconcile} from "../scripts/pilot-reconciliation.mjs";

// In-memory Firestore protocol fixture. This does NOT exercise managed backup/import.
function isolatedFixture(entries=[]) {
const documents = new Map(structuredClone(entries));
let queue = Promise.resolve();
const clone = value => structuredClone(value);
const docSnapshot = ref => ({id:ref.id,data:() => documents.has(ref.path) ? clone(documents.get(ref.path)) : undefined});
const querySnapshot = collection => ({docs:[...documents.entries()].filter(([path]) => path.startsWith(`${collection.path}/`) && !path.slice(collection.path.length+1).includes("/")).map(([path,value]) => ({id:path.split("/").at(-1),data:() => clone(value)}))});
const snap = ref => ref.kind === "collection" ? querySnapshot(ref) : docSnapshot(ref);
const firestore = {
  collection(name) {
    const collection = {kind:"collection",path:name,get:async () => querySnapshot(collection)};
    collection.doc = id => { const ref = {kind:"doc",id,path:`${name}/${id}`,get:async () => docSnapshot(ref)}; return ref; };
    return collection;
  },
  runTransaction(operation) {
    const task = queue.then(async () => {
      const writes = [];
      const transaction = {get:async ref => snap(ref),set:(ref,value) => writes.push(["set",ref.path,clone(value)]),delete:ref => writes.push(["delete",ref.path])};
      const result = await operation(transaction);
      for (const [op,path,value] of writes) op === "set" ? documents.set(path,value) : documents.delete(path);
      return result;
    });
    queue = task.catch(() => {});
    return task;
  }
};

return {firestore,documents};
}
const source=isolatedFixture();
const cloud=createFirestoreStorage(source.firestore);
const repo=createStateRepository({storage:cloud.state});
const customer={id:"c1",role:"customer",emailVerified:true,email:"buyer@example.test"};
const other={...customer,id:"c2"};
const merchant={id:"op1",role:"merchant",merchantId:"m1",emailVerified:true};
const admin={id:"a1",role:"admin",emailVerified:true};
const users=new Map([
 ["op1",{uid:"op1",email:"operator@example.test",emailVerified:true}],
 ["a1",{uid:"a1",email:"admin@example.test",emailVerified:true,multiFactor:{enrolledFactors:[{factorId:"totp"}]}}],
 ["c2",{uid:"c2",email:"other@example.test",emailVerified:true}]
]);
const now=Math.floor(Date.now()/1000);
const decoded=uid=>({uid,auth_time:now,firebase:{sign_in_second_factor:uid==="a1"?"totp":undefined}});
const auth={getUser:async uid=>users.get(uid),verifyIdToken:async uid=>decoded(uid),verifySessionCookie:async cookie=>decoded(cookie.replace("cookie-","")),createSessionCookie:async uid=>"cookie-"+uid};
const identity=createFirebaseIdentity({adminAuth:auth,roleStorage:cloud.roles,adminUid:"a1"});
const administrator=await identity.exchange("a1");
const invitation=await identity.inviteMerchant(administrator.user,"m1","operator@example.test");
const operatorSession=await identity.exchange("op1");
await identity.claimMerchant(operatorSession.user,invitation.code);
const payload={merchantId:"m1",requestId:"GK-0000000000000001",details:{firstName:"Fixture",lastName:"Buyer",phone:"0111111111",email:customer.email},cart:[{productId:"p1",name:"Classic Kota",unitPrice:4800,qty:1,choices:[]}]};
const first=await repo.apply(customer,"pickup_order_created",payload);
const id=first.checkoutReceipt.orderId;
for(const status of ["accepted","ready","completed"]) await repo.apply(merchant,"order_status_changed",{orderId:id,status});
const snapshot=structuredClone([...source.documents]);
const bytes=JSON.stringify(snapshot);
const digest=createHash("sha256").update(bytes).digest("hex");
const backupAt=new Date().toISOString();
// Advance original after the backup. Recovery must explicitly recognize this gap.
const laterPayload={...payload,requestId:"GK-0000000000000002"};
const later=await repo.apply(customer,"pickup_order_created",laterPayload);
const laterId=later.checkoutReceipt.orderId;
assert.notEqual(laterId,id);
const restored=isolatedFixture(JSON.parse(bytes));
assert.equal(createHash("sha256").update(JSON.stringify([...restored.documents])).digest("hex"),digest);
const recoveredCloud=createFirestoreStorage(restored.firestore);
const recovered=createStateRepository({storage:recoveredCloud.state});
const recoveredIdentity=createFirebaseIdentity({adminAuth:auth,roleStorage:recoveredCloud.roles,adminUid:"a1"});
const restoredAdmin=await recoveredIdentity.exchange("a1");
assert.equal(restoredAdmin.user.role,"admin");
const restoredOperator=await recoveredIdentity.exchange("op1");
assert.equal(restoredOperator.user.role,"merchant");
assert.equal(restoredOperator.user.merchantId,"m1");
const restoredOther=await recoveredIdentity.exchange("c2");
assert.equal(restoredOther.user.role,"customer");
assert.equal((await recovered.snapshot(other)).orders.length,0);
const recoveredOrder=(await recovered.snapshot(admin)).orders.find(o=>o.id===id);
assert.equal(recoveredOrder.status,"completed");
assert.equal(recoveredOrder.paymentStatus,"unpaid");
assert.equal(recoveredOrder.total,4800);
assert(recoveredOrder.acceptedAt&&recoveredOrder.readyAt&&recoveredOrder.closedAt);
assert.equal(await recovered.checkoutStatus(customer,laterPayload.requestId),null);
assert.equal((await recovered.apply(customer,"pickup_order_created",payload)).checkoutReceipt.orderId,id);
assert.equal((await recovered.snapshot(customer)).orders.length,1);
assert.equal((await repo.snapshot(customer)).orders.length,2,"Restore must not mutate original data");
// Reconcile only known restored collections. Later order remains explicitly outstanding.
const day=new Date(Date.parse(backupAt)+7200000).toISOString().slice(0,10);
const ledger=[{orderId:id,merchantId:"m1",eventId:"receipt-1",kind:"collection",status:"completed",eligible:true,date:day,receiptRef:"POS-1",amountCents:4800,verifiedBy:"finance-fixture",verification:"verified"}];
const report=reconcile(ledger,{from:day,to:day});
assert.equal(report.merchantTotals[0].commissionCents,240);
const present=new Set((await recovered.snapshot(admin)).orders.map(o=>o.id));
const outstanding=[id,laterId].filter(orderId=>!present.has(orderId));
assert.deepEqual(outstanding,[laterId]);
console.log(JSON.stringify({check:"synthetic-isolated-restore",status:"passed",restoredOrders:1,postBackupOrdersRequiringReconciliation:outstanding.length,commissionCents:240,cloudRestoreVerified:false}));
