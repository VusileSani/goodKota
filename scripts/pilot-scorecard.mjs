// Restricted offline scorecard. No access to production services or customer identifiers.
import {readFile,writeFile} from "node:fs/promises";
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
export function scorecard(input,{from,to,asOf}={}){
 if(!validDate(from)||!validDate(to)||from>to||!validTime(asOf)||day(asOf)<=to)throw Error("Invalid reporting window or evidence cutoff.");
 if(!input||Object.keys(input).some(k=>!["orders","failedAttempts","financeRows"].includes(k))||!Array.isArray(input.orders)||!Array.isArray(input.financeRows))throw Error("Invalid restricted input schema.");
 const unique=new Map();let duplicateRows=0;
 for(const r of input.orders){
   if(!r||Object.keys(r).some(k=>!keys.has(k))||!validId(r.orderId)||!validId(r.merchantId)||!buyerId(r.buyerKey)||typeof r.eligible!=="boolean"||!outcomes.has(r.outcome)||!failures.has(r.failure)||!validTime(r.receivedAt)||["acceptedAt","readyAt","closedAt"].some(k=>r[k]!==null&&!validTime(r[k])))throw Error("Invalid order evidence row.");
   const times=[r.receivedAt,r.acceptedAt,r.readyAt,r.closedAt].filter(t=>t!==null);
   if(times.some((t,i)=>t>asOf||(i>0&&t<times[i-1])))throw Error("Invalid evidence chronology.");
   if(unique.has(r.orderId)){if(!same(unique.get(r.orderId),r))throw Error("Conflicting duplicate order evidence.");duplicateRows++;continue;}
   unique.set(r.orderId,r);
 }
 const cohort=[...unique.values()].filter(r=>day(r.receivedAt)>=from&&day(r.receivedAt)<=to);
 const placed=cohort.filter(r=>r.eligible);
 const complete=r=>r.outcome==="completed"&&r.acceptedAt!==null&&r.readyAt!==null&&r.closedAt!==null&&r.failure==="none";
 const collected=placed.filter(complete);
 const cancelled=placed.filter(r=>r.outcome==="cancelled"&&r.closedAt!==null);
 const open=placed.filter(r=>["new","accepted","ready"].includes(r.outcome)&&r.closedAt===null);
 const unknown=placed.length-collected.length-cancelled.length-open.length;
 const acked=placed.filter(r=>r.acceptedAt!==null&&Date.parse(r.acceptedAt)-Date.parse(r.receivedAt)<=120000);
 const buyerCounts=new Map();for(const r of collected)buyerCounts.set(r.buyerKey,(buyerCounts.get(r.buyerKey)||0)+1);
 const repeat=[...buyerCounts.values()].filter(n=>n>1).length;
 const failureCounts=Object.fromEntries([...failures].filter(k=>k!=="none").map(k=>[k,0]));
 for(const r of placed.filter(r=>!complete(r))) {
   const reason=r.failure==="none"?"unknown":r.failure;
   failureCounts[reason]++;
 }
 const attempts=input.failedAttempts;
 if(attempts!==null&&(!attempts||Object.keys(attempts).some(k=>!["platform","merchant","customer_no_show","unknown"].includes(k))||Object.keys(failureCounts).some(k=>!Number.isSafeInteger(attempts[k])||attempts[k]<0)))throw Error("Invalid failed-attempt tally.");
 const failed=attempts===null?null:Object.values(attempts).reduce((a,b)=>a+b,0);
 if(failed!==null&&!Number.isSafeInteger(failed))throw Error("Failed-attempt tally exceeds safe integer range.");
 const finance=reconcile(input.financeRows,{from,to});
 // Finance postings can originate in prior order cohorts; validate against full order evidence.
 const linkedFinance=finance.orders.filter(f=>{
   const order=unique.get(f.orderId);
   return order&&order.merchantId===f.merchantId&&order.eligible&&complete(order)&&f.status==="completed";
 });
 const linkedIds=new Set(linkedFinance.map(f=>f.orderId));
 const proposed=linkedFinance.filter(f=>f.disposition==="proposed");
 const commission=proposed.reduce((n,f)=>{const v=n+f.periodCommissionCents;if(!Number.isSafeInteger(v))throw Error("Commission total exceeds safe integer range.");return v;},0);
 const verifiedIds=new Set(proposed.map(f=>f.orderId));
 // Commercial retention is distinct from fulfilment. Both placement and collection
 // must belong to the reporting cohort; the verified payment date must also be in it.
 // Finance evidence is dated in SAST, so only a closed reporting day can be evaluated.
 const purchaseCandidates=collected.filter(r=>day(r.closedAt)>=from&&day(r.closedAt)<=to&&verifiedIds.has(r.orderId));
 const paymentEvents=new Map();
 for(const posting of finance.postings){
   if(!verifiedIds.has(posting.orderId))continue;
   const events=paymentEvents.get(posting.orderId)||[];
   events.push(posting);paymentEvents.set(posting.orderId,events);
 }
 const verifiedPurchases=purchaseCandidates.filter(r=>(paymentEvents.get(r.orderId)||[]).some(e=>e.kind==="collection"&&e.date>=day(r.closedAt)&&e.date>=from&&e.date<=to));
 const refundPending=verifiedPurchases.filter(r=>(paymentEvents.get(r.orderId)||[]).some(e=>e.kind==="refund"));
 const pendingIds=new Set(refundPending.map(r=>r.orderId));
 const certainPurchases=verifiedPurchases.filter(r=>!pendingIds.has(r.orderId));
 const payingBuyers=new Map();
 for(const r of certainPurchases)payingBuyers.set(r.buyerKey,(payingBuyers.get(r.buyerKey)||0)+1);
 const repeatPaying=[...payingBuyers.values()].filter(n=>n>=2).length;
 // Do not choose a refund eligibility policy on the owner's behalf.
 const repeatPurchaseStatus=refundPending.length?"refund_policy_pending":payingBuyers.size?"measurable":"not_measurable";
 const repeatPurchaseRate=repeatPurchaseStatus==="measurable"?ratio(repeatPaying,payingBuyers.size):null;
 return {status:"DRAFT_REVIEW_ONLY",from,to,asOf,timezone:"Africa/Johannesburg",duplicateRows,testOrdersExcluded:cohort.length-placed.length,placed:placed.length,collected:collected.length,cancelled:cancelled.length,open:open.length,unknown,collectionRate:ratio(collected.length,placed.length),ackWithin2Minutes:ratio(acked.length,placed.length),collectedBuyers:buyerCounts.size,repeatCollectedBuyers:ratio(repeat,buyerCounts.size),repeatPurchaseStatus,repeatPurchaseRate,verifiedPurchaseOrdersAwaitingRefundPolicy:refundPending.length,unambiguousVerifiedPurchaseOrders:certainPurchases.length,unambiguousVerifiedBuyers:payingBuyers.size,unambiguousRepeatVerifiedBuyers:repeatPaying,nonCollectionOrPendingAttribution:failureCounts,failedBeforePlacement:failed,checkoutPlacementRate:failed===null?null:ratio(placed.length,placed.length+failed),finance:{proposedPeriodCommissionCents:commission,heldRows:finance.heldCount,unlinkedFinanceOrders:finance.orders.filter(f=>f.disposition==="proposed"&&!linkedIds.has(f.orderId)).length,collectedWithoutVerifiedFinance:collected.filter(r=>!verifiedIds.has(r.orderId)).length,policy:finance.policy}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [input,from,to,asOf,output]=process.argv.slice(2);
 if(!input||!output)throw Error("Usage: node scripts/pilot-scorecard.mjs INPUT.json FROM TO AS_OF_UTC OUTPUT.json");
 const report=scorecard(JSON.parse(await readFile(input,"utf8")),{from,to,asOf});
 await writeFile(output,JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
 console.log("Draft aggregate scorecard generated; no invoice or live operation performed.");
}
