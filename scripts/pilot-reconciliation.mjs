// Offline, proposed finance policy. Never imports credentials or accesses cloud services.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const token = s => typeof s === "string" && /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,79}$/.test(s);
const date = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
const cents = n => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000;
const commission = n => Number((BigInt(n)*5n+50n)/100n);
const safeSum = (a,b) => {const n=a+b;if(!Number.isSafeInteger(n)) throw new Error("Ledger total exceeds safe integer range");return n;};
const allowed = new Set(["orderId","merchantId","status","eligible","kind","date","receiptRef","amountCents","verifiedBy","verification","eventId"]);
const statuses = new Set(["new","accepted","ready","completed","cancelled"]);
const verifications = new Set(["verified","unverified","disputed"]);
// The scorecard supplies validated handover days for linked orders. The standalone
// ledger has no lifecycle timestamps and cannot independently establish them.
export function reconcile(rows,{from,to,handoverDays}={}) {
  if(!date(from)||!date(to)||from>to||!Array.isArray(rows)) throw new Error("Provide a valid inclusive SAST date range and ledger array.");
  const groups=new Map(),refs=new Map(),ids=new Map();
  for(const row of rows){
    if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).some(k=>!allowed.has(k))) throw new Error("Invalid ledger fields; use only the restricted schema.");
    const {orderId,merchantId,eventId,kind,status,eligible,verification,receiptRef,verifiedBy,amountCents}=row;
    if(!token(orderId)||!token(merchantId)||!token(eventId)||!date(row.date)||!statuses.has(status)||typeof eligible!=="boolean"||!verifications.has(verification)||!["collection","refund"].includes(kind)||!cents(amountCents)||!(receiptRef===""||token(receiptRef))||!(verifiedBy===""||token(verifiedBy))) throw new Error("Invalid restricted ledger row.");
    if(row.date>to) continue;
    const group=groups.get(orderId)||{rows:[],holds:new Set()};
    groups.set(orderId,group);group.rows.push(row);
    // Unverified placeholders need not have a receipt; verified events must.
    if(receiptRef) {const k=merchantId+":"+receiptRef;const list=refs.get(k)||[];list.push(orderId);refs.set(k,list);}
    const list=ids.get(eventId)||[];list.push(orderId);ids.set(eventId,list);
  }
  for(const map of [refs,ids]) for(const orders of map.values()) if(orders.length>1) for(const id of orders) groups.get(id).holds.add(map===refs?"duplicate_receipt":"duplicate_event");
  const results=[],postings=[],totals=new Map();
  for(const [orderId,g] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
    const rows=g.rows.sort((a,b)=>a.date.localeCompare(b.date)||Number(a.kind==="refund")-Number(b.kind==="refund")||a.eventId.localeCompare(b.eventId));
    const first=rows[0], collections=rows.filter(r=>r.kind==="collection");
    if(rows.some(r=>r.merchantId!==first.merchantId||r.status!==first.status||r.eligible!==first.eligible))g.holds.add("inconsistent_order");
    if(collections.length!==1)g.holds.add("collection_record_count");
    const handover=handoverDays?.get(orderId);
    if(handover&&first.eligible&&first.status==="completed"&&first.merchantId===handover.merchantId&&collections.some(r=>r.date<handover.day))g.holds.add("collection_before_handover");
    if(first.eligible && first.status==="completed" && rows.some(r=>r.verification!=="verified"||!r.receiptRef||!r.verifiedBy))g.holds.add("unverified_or_disputed");
    if(first.eligible && first.status!=="completed" && rows.some(r=>r.verification==="verified"&&r.amountCents>0))g.holds.add("payment_on_noncompleted_order");
    let net=0,period=0;const proposed=[];
    if(first.eligible&&first.status==="completed"&&!g.holds.size){
      for(const r of rows){
        const old=commission(net);
        if(r.kind==="collection"){if(net!==0||r.amountCents===0){g.holds.add("invalid_collection");break;}net=r.amountCents;}
        else {if(!r.amountCents||r.amountCents>net){g.holds.add("invalid_refund");break;}net-=r.amountCents;}
        const delta=commission(net)-old;
        if(r.date>=from){period=safeSum(period,delta);proposed.push({orderId,merchantId:r.merchantId,eventId:r.eventId,date:r.date,kind:r.kind,receiptRef:r.receiptRef,verifiedBy:r.verifiedBy,amountCents:r.amountCents,netCents:net,commissionDeltaCents:delta});}
      }
    }
    const held=g.holds.size>0;
    const disposition=held?"held":!first.eligible?"test_excluded":first.status!=="completed"?"not_collected":"proposed";
    results.push({orderId,merchantId:first.merchantId,status:first.status,disposition,exceptions:[...g.holds].sort(),netCents:disposition==="proposed"?net:null,commissionToDateCents:disposition==="proposed"?commission(net):null,periodCommissionCents:disposition==="proposed"?period:0});
    if(disposition==="proposed"){postings.push(...proposed);totals.set(first.merchantId,safeSum(totals.get(first.merchantId)||0,period));}
  }
  return {policy:"DRAFT_5_PERCENT_PER_ORDER_HALF_UP_SAST",status:"REVIEW_ONLY_NOT_AN_INVOICE",from,to,orders:results,postings,merchantTotals:[...totals].sort(([a],[b])=>a.localeCompare(b)).map(([merchantId,commissionCents])=>({merchantId,commissionCents})),heldCount:results.filter(r=>r.disposition==="held").length};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [input,from,to,output]=process.argv.slice(2);
  if(!input||!output)throw new Error("Usage: node scripts/pilot-reconciliation.mjs INPUT.json YYYY-MM-DD YYYY-MM-DD OUTPUT.json");
  const result=reconcile(JSON.parse(await readFile(input,"utf8")),{from,to});
  await writeFile(output,JSON.stringify(result,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log("Draft report created. Held orders: "+result.heldCount+". No invoice issued.");
}
