import assert from "node:assert/strict";
import { reconcile } from "../scripts/pilot-reconciliation.mjs";
const row=(orderId,overrides={})=>({orderId,merchantId:"m1",eventId:"evt-"+orderId,kind:"collection",status:"completed",eligible:true,date:"2026-11-30",receiptRef:"pos-"+orderId,amountCents:8000,verifiedBy:"finance-1",verification:"verified",...overrides});
const rows=[
 row("paid"),
 row("paid",{eventId:"refund-paid",kind:"refund",date:"2026-12-01",receiptRef:"refund-pos-paid",amountCents:2000}),
 row("unverified",{verification:"unverified",receiptRef:"",verifiedBy:""}),
 row("open",{status:"ready",verification:"unverified",amountCents:0,receiptRef:"",verifiedBy:""}),
 row("cancelled",{status:"cancelled",verification:"unverified",amountCents:0,receiptRef:"",verifiedBy:""}),
 row("noshow",{status:"cancelled",verification:"unverified",amountCents:0,receiptRef:"",verifiedBy:""}),
 row("full",{date:"2026-12-01"}),
 row("full",{eventId:"refund-full",kind:"refund",date:"2026-12-02",receiptRef:"refund-pos-full",amountCents:8000}),
 row("dupe-a",{receiptRef:"duplicate-pos"}),row("dupe-b",{receiptRef:"duplicate-pos"}),
 row("disputed",{verification:"disputed"}),row("test",{eligible:false}),
 row("round",{date:"2026-12-01",amountCents:10}),
 row("overrefund",{date:"2026-12-01"}),row("overrefund",{eventId:"refund-over",kind:"refund",date:"2026-12-02",receiptRef:"refund-pos-over",amountCents:8001})
];
const november=reconcile(rows,{from:"2026-11-01",to:"2026-11-30"});
const december=reconcile(rows,{from:"2026-12-01",to:"2026-12-31"});
const get=(report,id)=>report.orders.find(o=>o.orderId===id);
assert.equal(get(november,"paid").periodCommissionCents,400);
assert.equal(get(december,"paid").periodCommissionCents,-100);
assert.equal(get(december,"paid").commissionToDateCents,300);
assert.equal(get(december,"full").periodCommissionCents,0);
assert.deepEqual(december.postings.filter(p=>p.orderId==="full").map(p=>p.commissionDeltaCents),[400,-400]);
for(const id of ["unverified","dupe-a","dupe-b","disputed","overrefund"]){assert.equal(get(december,id).disposition,"held");assert.equal(get(december,id).periodCommissionCents,0);}
for(const id of ["open","cancelled","noshow"])assert.equal(get(december,id).disposition,"not_collected");
assert.equal(get(december,"test").disposition,"test_excluded");assert.equal(get(december,"round").periodCommissionCents,1);
assert.deepEqual(december.merchantTotals,[{merchantId:"m1",commissionCents:-99}]);
assert.throws(()=>reconcile([{...row("x"),email:"private@example.test"}],{from:"2026-12-01",to:"2026-12-31"}),/restricted schema/);
assert.throws(()=>reconcile([row("x",{amountCents:1.1})],{from:"2026-12-01",to:"2026-12-31"}),/Invalid/);
console.log("O01 draft commission, holds, cents, refunds and period reconciliation passed.");
