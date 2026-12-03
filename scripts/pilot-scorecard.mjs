// Restricted offline scorecard. No access to production services or customer identifiers.
import {readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {reconcile} from "./pilot-reconciliation.mjs";
const validDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const validTime=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const validId=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{1,80}$/.test(s);
const buyerId=s=>typeof s==="string"&&/^B-[a-f0-9]{32}$/.test(s);
const day=t=>new Date(Date.parse(t)+7200000).toISOString().slice(0,10);
const keys=new Set(["orderId","merchantId","buyerKey","eligible","receivedAt","acceptedAt","readyAt","closedAt","outcome","failure"]);
const outcomes=new Set(["new","accepted","ready","completed","cancelled"]);
const failures=new Set(["none","platform","merchant","customer_no_show","unknown"]);
const ratio=(n,d)=>d?{numerator:n,denominator:d,percent:Math.round(n/d*10000)/100}:null;
const same=(a,b)=>[...keys].every(k=>a[k]===b[k]);
const cutoffDay=asOf=>new Date(Date.parse(asOf)+7200000-1).toISOString().slice(0,10);
const isClosedDayCutoff=asOf=>validTime(asOf)&&asOf.endsWith("T22:00:00.000Z");
const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
const hashPattern=/^[a-f0-9]{64}$/;
// A manifest is an operator attestation, not independent proof of receipt verification time.
export function scorecardFromFrozenEvidence(bytes,window){
 const input=JSON.parse(bytes.toString("utf8"));
 const snapshot=input?.evidenceSnapshot;
 if(!snapshot||Object.keys(snapshot).some(k=>!["snapshotId","version","frozenAt","frozenBy","previousInputSha256"].includes(k))||
 !validId(snapshot.snapshotId)||!Number.isSafeInteger(snapshot.version)||snapshot.version<1||
 snapshot.frozenAt!==window.asOf||!validId(snapshot.frozenBy)||
 (snapshot.version===1?snapshot.previousInputSha256!==null:typeof snapshot.previousInputSha256!=="string"||!hashPattern.test(snapshot.previousInputSha256)))throw Error("Invalid frozen evidence manifest; require snapshot ID, version, cutoff, verifier and predecessor hash for revisions.");
 const {evidenceSnapshot,...evidence}=input;
 return {...scorecard(evidence,window),evidenceSnapshot:{...snapshot,inputSha256:sha256(bytes),timingEvidence:"DATE_ONLY_OPERATOR_ATTESTED"}};
}
export function scorecard(input,{from,to,asOf}={}){
 if(!validDate(from)||!validDate(to)||from>to||!isClosedDayCutoff(asOf)||day(asOf)<=to)throw Error("Invalid reporting window or evidence cutoff; date-only evidence requires a closed SAST day boundary (22:00 UTC).");
 if(!input||Object.keys(input).some(k=>!["orders","failedAttempts","financeRows"].includes(k))||!Array.isArray(input.orders)||!Array.isArray(input.financeRows))throw Error("Invalid restricted input schema.");
 const unique=new Map();let duplicateRows=0;
 for(const r of input.orders){
   if(!r||Object.keys(r).some(k=>!keys.has(k))||!validId(r.orderId)||!validId(r.merchantId)||!buyerId(r.buyerKey)||typeof r.eligible!=="boolean"||!outcomes.has(r.outcome)||!failures.has(r.failure)||!validTime(r.receivedAt)||["acceptedAt","readyAt","closedAt"].some(k=>r[k]!==null&&!validTime(r[k])))throw Error("Invalid order evidence row.");
   const times=[r.receivedAt,r.acceptedAt,r.readyAt,r.closedAt].filter(t=>t!==null);
   if(times.some(t=>t>=asOf))throw Error("Invalid evidence chronology: lifecycle timestamp at or after exclusive cutoff.");
   if(times.some((t,i)=>i>0&&t<times[i-1]))throw Error("Invalid evidence chronology.");
   if(unique.has(r.orderId)){if(!same(unique.get(r.orderId),r))throw Error("Conflicting duplicate order evidence.");duplicateRows++;continue;}
   unique.set(r.orderId,r);
 }
 const cohort=[...unique.values()].filter(r=>day(r.receivedAt)>=from&&day(r.receivedAt)<=to);
 const placed=cohort.filter(r=>r.eligible);
 // A recovered incident does not erase a confirmed physical handover.
 // A contradictory no-show code is not reliable handover evidence.
 const handedOver=r=>r.outcome==="completed"&&r.acceptedAt!==null&&r.readyAt!==null&&r.closedAt!==null&&r.failure!=="customer_no_show";
 const failureFree=r=>handedOver(r)&&r.failure==="none";
 const collected=placed.filter(handedOver);
 const failureFreeCollected=placed.filter(failureFree);
 const cancelled=placed.filter(r=>r.outcome==="cancelled"&&r.closedAt!==null);
 const open=placed.filter(r=>["new","accepted","ready"].includes(r.outcome)&&r.closedAt===null);
 const unknown=placed.length-collected.length-cancelled.length-open.length;
 const acked=placed.filter(r=>r.acceptedAt!==null&&Date.parse(r.acceptedAt)-Date.parse(r.receivedAt)<=120000);
 const buyerCounts=new Map();for(const r of collected)buyerCounts.set(r.buyerKey,(buyerCounts.get(r.buyerKey)||0)+1);
 const repeat=[...buyerCounts.values()].filter(n=>n>1).length;
 const failureCounts=Object.fromEntries([...failures].filter(k=>k!=="none").map(k=>[k,0]));
 const incidentCounts={...failureCounts};
 for(const r of placed.filter(r=>!failureFree(r)))incidentCounts[r.failure==="none"?"unknown":r.failure]++;
 for(const r of placed.filter(r=>!handedOver(r))) {
   const reason=r.failure==="none"?"unknown":r.failure;
   failureCounts[reason]++;
 }
 const attempts=input.failedAttempts;
 if(attempts!==null&&(!attempts||Object.keys(attempts).some(k=>!["platform","merchant","customer_no_show","unknown"].includes(k))||Object.keys(failureCounts).some(k=>!Number.isSafeInteger(attempts[k])||attempts[k]<0)))throw Error("Invalid failed-attempt tally.");
 const failed=attempts===null?null:Object.values(attempts).reduce((a,b)=>a+b,0);
 if(failed!==null&&!Number.isSafeInteger(failed))throw Error("Failed-attempt tally exceeds safe integer range.");
 // Retain all validated historical handovers, not only the placement cohort.
 // This holds a premature receipt even when only its refund is in this period.
 const handoverDays=new Map([...unique.values()].filter(r=>r.eligible&&handedOver(r)).map(r=>[r.orderId,{merchantId:r.merchantId,day:day(r.closedAt)}]));
 const finance=reconcile(input.financeRows,{from,to,handoverDays});
 // Finance postings can originate in prior order cohorts; validate against full order evidence.
 const financeLinked=f=>{
   const order=unique.get(f.orderId);
   return order&&order.merchantId===f.merchantId&&order.eligible&&handedOver(order)&&f.status==="completed";
 };
 const linkedFinance=finance.orders.filter(financeLinked);
 const linkedIds=new Set(linkedFinance.map(f=>f.orderId));
 const proposed=linkedFinance.filter(f=>f.disposition==="proposed");
 const commission=proposed.reduce((n,f)=>{const v=n+f.periodCommissionCents;if(!Number.isSafeInteger(v))throw Error("Commission total exceeds safe integer range.");return v;},0);
 const verifiedIds=new Set(proposed.map(f=>f.orderId));
 // Period commission uses postings dated in the accounting window. Retention
 // uses the same purchase cohort but incorporates verified refunds through the
 // frozen cutoff, including after-period refunds that precede that cutoff.
 const retentionThrough=cutoffDay(asOf);
 const retained=retentionThrough===to?finance:reconcile(input.financeRows,{from,to:retentionThrough,handoverDays});
 const retainedOrders=new Map(retained.orders.filter(f=>financeLinked(f)&&f.disposition==="proposed").map(f=>[f.orderId,f]));
 const collectionDates=new Map(retained.postings.filter(e=>e.kind==="collection").map(e=>[e.orderId,e.date]));
 const verifiedPurchases=collected.filter(r=>{
   const paidDate=collectionDates.get(r.orderId);
   return day(r.closedAt)>=from&&day(r.closedAt)<=to&&retainedOrders.has(r.orderId)&&
     paidDate>=day(r.closedAt)&&paidDate>=from&&paidDate<=to;
 });
 const qualifying=verifiedPurchases.filter(r=>retainedOrders.get(r.orderId).netCents>0);
 const fullyRefunded=verifiedPurchases.length-qualifying.length;
 const payingBuyers=new Map();
 for(const r of qualifying)payingBuyers.set(r.buyerKey,(payingBuyers.get(r.buyerKey)||0)+1);
 const repeatPaying=[...payingBuyers.values()].filter(n=>n>=2).length;
 const repeatPurchaseStatus=payingBuyers.size?"measurable":"not_measurable";
 const repeatPurchaseRate=ratio(repeatPaying,payingBuyers.size);

 return {status:"DRAFT_REVIEW_ONLY",from,to,asOf,timezone:"Africa/Johannesburg",duplicateRows,testOrdersExcluded:cohort.length-placed.length,placed:placed.length,collected:collected.length,cancelled:cancelled.length,open:open.length,unknown,collectionRate:ratio(collected.length,placed.length),failureFreeCollected:failureFreeCollected.length,failureFreeFulfilmentRate:ratio(failureFreeCollected.length,placed.length),fulfilmentFailureAttribution:incidentCounts,ackWithin2Minutes:ratio(acked.length,placed.length),collectedBuyers:buyerCounts.size,repeatCollectedBuyers:ratio(repeat,buyerCounts.size),repeatPurchaseStatus,repeatPurchaseRate,retentionPolicy:"POSITIVE_VERIFIED_NET_AT_FROZEN_CUTOFF_V1",retentionEvidenceThrough:retentionThrough,qualifyingVerifiedPurchaseOrders:qualifying.length,verifiedPayingBuyers:payingBuyers.size,repeatVerifiedPayingBuyers:repeatPaying,fullyRefundedPurchasesExcluded:fullyRefunded,nonCollectionOrPendingAttribution:failureCounts,failedBeforePlacement:failed,checkoutPlacementRate:failed===null?null:ratio(placed.length,placed.length+failed),finance:{proposedPeriodCommissionCents:commission,heldRows:finance.heldCount,collectionBeforeHandoverOrders:finance.orders.filter(f=>f.exceptions.includes("collection_before_handover")).length,retentionHeldOrders:retained.heldCount,retentionCollectionBeforeHandoverOrders:retained.orders.filter(f=>f.exceptions.includes("collection_before_handover")).length,unlinkedFinanceOrders:finance.orders.filter(f=>f.disposition==="proposed"&&!linkedIds.has(f.orderId)).length,collectedWithoutVerifiedFinance:collected.filter(r=>!verifiedIds.has(r.orderId)).length,policy:finance.policy}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [input,from,to,asOf,output]=process.argv.slice(2);
 if(!input||!output)throw Error("Usage: node scripts/pilot-scorecard.mjs INPUT.json FROM TO AS_OF_UTC OUTPUT.json");
 const report=scorecardFromFrozenEvidence(await readFile(input),{from,to,asOf});
 await writeFile(output,JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
 console.log("Draft aggregate scorecard generated; no invoice or live operation performed.");
}
