import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { seed } from "../js/data/seed.js";
import { buildPickupOrder } from "../js/core/checkout.js";
import { merchantExperience, rateCompletedOrder } from "../js/core/feedback.js";
import { cancelOwnOrder, submitApplication, reviewApplication, saveMerchant, reviewMerchant, setMerchantStatus, setQuality, transitionOrder, requestRefundReview, reviewRefundRequest, createCase, updateCase } from "../js/core/operations.js";
import { submitPayfastAccount, reviewPayfastAccount } from "../js/core/payfast-onboarding.js";

const clean = value => String(value ?? "").trim();
const short = (value, limit) => clean(value).length <= limit;
// Abuse limits for pay-on-collection orders (no payment deters fake orders).
export const ORDER_LIMITS = Object.freeze({openPerCustomer:3, openPerCustomerPerMerchant:1, perCustomerPerHour:6, openPerMerchant:60, maxLines:20, maxQtyPerLine:20});
const OPEN = new Set(["new","accepted","ready"]);
const intentPattern = /^GK-[0-9A-F]{16}$/;
const receiptFor = order => ({requestId:order.requestId,orderId:order.id,status:order.status});
const cartKey = (merchantId,cart) => JSON.stringify([merchantId,cart.map(line => JSON.stringify([line.productId,line.qty,line.unitPrice,(line.choices || []).map(c=>JSON.stringify([c.id,c.price])).sort()])).sort()]);
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value && Object.hasOwn(value,key)).map(key => [key,value[key]]));
const choices = rows => (rows || []).map(choice => pick(choice,["id","name","kind","group","price","available"]));
const publicMerchant = merchant => ({
  ...pick(merchant,["id","name","area","address","prepMinutes","online","listingStatus","note","tags"]),
  lat:merchant.lat ?? null,lng:merchant.lng ?? null,
  standard:pick(merchant.standard,["local","kota","consistency","value","readiness"]),
  menu:(merchant.menu || []).map(item=>({...pick(item,["id","name","desc","price","emoji","available"]),choices:choices(item.choices)}))
});
const publicFeedback = value => ({...pick(value,["tone","label","count"]),counts:pick(value?.counts,["amazing","good","average"])});
const cancellationMessage = code => {
  switch(code){
    case "customer_cancelled": return "Order cancelled by you.";
    case "merchant_cancelled": return "Order cancelled by the merchant.";
    case "admin_cancelled": return "Order cancelled by GoodKota.";
    case "no_show": return "Order not collected.";
    case "post_ready_cancelled": return "Order cancelled after preparation.";
    default: return "Order cancelled.";
  }
};
const orderFields=["id","merchantId","customer","fulfillment","currency","paymentMethod","paymentStatus","status","total","createdAt","createdIso","updatedAt"];
const orderProjection = order => {
  const result=pick(order,orderFields);
  result.pickup=pick(order.pickup,["name","address","area"]);
  result.items=(order.items||[]).map(item=>({...pick(item,["productId","qty","name","unitPrice"]),choices:choices(item.choices)}));
  if(order.status==="cancelled")result.cancelReason=cancellationMessage(order.cancelReasonCode);
  if(order.experience)result.experience=pick(order.experience,["value","ratedAt","at"]);
  if(order.refundReview)result.refundReview=pick(order.refundReview,["status","amount","outcome"]);
  return result;
};
const customerOrder=order=>orderProjection(order);
const merchantOrder=order=>{
  const result=orderProjection(order);
  // Active pickup contact only. Email is used by the server, not exposed in the merchant response.
  if(OPEN.has(order.status))result.contact=pick(order.contact,["phone"]);
  if(order.status==="cancelled"&&["customer_cancelled","merchant_cancelled","admin_cancelled","no_show","post_ready_cancelled"].includes(order.cancelReasonCode)){
    result.cancelReasonCode=order.cancelReasonCode;
    if(order.cancelReasonCode==="customer_cancelled")result.cancelReason="Order cancelled by customer.";
  }
  if(order.refundReview){
    // Merchant-submitted reason/method support a resubmission. Staff notes, references and
    // historical free text remain admin-only. Specific follow-up goes through support.
    result.refundReview={...result.refundReview,...pick(order.refundReview,["reason","paymentMethod","requestedAt","updatedAt"])};
  }
  return result;
};
const merchantWorkspace = merchant => ({
  ...publicMerchant(merchant),contact:pick(merchant.contact,["name","phone","email"]),
  quality:pick(merchant.quality,["status","updatedAt"]),
  // The existing PayFast review note is explicitly labelled as a message to this merchant.
  payfast:pick(merchant.payfast,["status","accountType","merchantId","reviewNote","submittedAt","reviewedAt"])
});
const merchantSupport=entry=>pick(entry,["id","merchantId","subject","message","status","updatedAt"]);
const customerNotice = (n,order) => ({...pick(n,["id","type","orderId","merchantId","createdAt","readAt"]),
  message:n.type==="order_ready"?"Your order is ready for collection.":n.type==="order_cancelled"?(order?.status==="cancelled"&&order.cancelReasonCode==="no_show"?"Your pickup order was closed as not collected.":"Your pickup order was cancelled."):"You have an order update."
});

export function createStateRepository({dataDir,storage,pilotMerchantIds=null} = {}) {
  const fixtureIds = new Set(seed.merchants.map(m=>m.id));
  const roster = pilotMerchantIds === null ? null : new Set(pilotMerchantIds);
  // Seed IDs are reserved for demonstration data. Cloud mode requires an explicit roster.
  const pilotEligible = merchant => !!merchant && (roster === null || (!fixtureIds.has(merchant.id) && roster.has(merchant.id)));
  const publiclyListed = merchant => pilotEligible(merchant) && merchant.listingStatus === "active";
  const scopedMerchant = merchant => ({...structuredClone(merchant),pilotEligible:pilotEligible(merchant)});
  if (!dataDir && !storage) throw new Error("State data directory or durable storage is required.");
  const file = dataDir ? join(dataDir, "state.json") : "";
  let state;
  let loading;
  let queue = Promise.resolve();
  const normalize = current => {
    state = current || {...structuredClone(seed),events:[],profiles:{}};
    state.profiles ||= {};
    state.events ||= [];
    state.revision ||= 0;
    state.merchants.forEach(merchant => {
      if (merchant.lat === undefined || merchant.lng === undefined) {
        const seeded = seed.merchants.find(m => m.id === merchant.id);
        merchant.lat = seeded?.lat ?? null; merchant.lng = seeded?.lng ?? null;
      }
      delete merchant.distanceKm;
      merchant.address ||= merchant.area;
      merchant.listingStatus ||= "active";
      merchant.quality ||= {status:"healthy",note:""};
      merchant.contact ||= {name:"",phone:"",email:""};
      merchant.payfast ||= {status:"not_started",accountType:"",merchantId:"",reviewNote:""};
      merchant.tags ||= [];
      merchant.menu ||= [];
    });
    return state;
  };
  const load = () => loading ||= (async () => {
    let current;
    try { current = JSON.parse(await readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    return normalize(current);
  })();
  const save = async () => {
    await mkdir(dataDir, {recursive:true,mode:0o700});
    const temp = join(dataDir, `state-${randomBytes(12).toString("hex")}.tmp`);
    await writeFile(temp, JSON.stringify(state), {flag:"wx",mode:0o600});
    await rename(temp, file);
  };
  const store = () => ({state,merchant:id => state.merchants.find(m => m.id === id),log(type,payload) {
    state.events.push({type,payload,at:new Date().toISOString()});
    state.events = state.events.slice(-1000);
  }});
  const snapshotFromState = user => {
    if (user?.role === "merchant" && (user.emailVerified !== true || !user.merchantId || !state.merchants.some(m => m.id === user.merchantId))) throw new Error("Merchant access unavailable.");
    const common = {revision:state.revision,accountId:user?.id || null,location:"Midrand",locations:["Midrand","Tembisa","Centurion"],role:user?.role || "customer",customerTab:"discover",merchantTab:"orders",adminTab:"overview",selectedMerchantId:null,search:"",cart:[],favourites:[],customerDetails:{firstName:"",lastName:"",phone:"",email:user?.email || ""},events:[],applications:[],supportCases:[],orders:[],merchantId:user?.merchantId || ""};
    if (user?.role === "admin") return {...common,...structuredClone(state),merchants:state.merchants.map(scopedMerchant),role:"admin",merchantId:state.merchants[0]?.id || ""};
    if (user?.role === "merchant") return {...common,merchants:state.merchants.filter(m => m.id === user.merchantId).map(m=>({...merchantWorkspace(m),pilotEligible:pilotEligible(m),online:pilotEligible(m) && m.online})),orders:state.orders.filter(o => o.merchantId === user.merchantId).map(merchantOrder),supportCases:state.supportCases.filter(c => c.merchantId === user.merchantId).map(merchantSupport)};
    const profile = user ? state.profiles[user.id] || {} : {};
    const ownOrders=user?state.orders.filter(o=>o.customerId===user.id):[];
    const orderById=new Map(ownOrders.map(o=>[o.id,o]));
    const savedDetails = profile.customerDetails || {};
    const customerDetails = {firstName:savedDetails.firstName || "",lastName:savedDetails.lastName || "",phone:savedDetails.phone || "",email:user?.email || savedDetails.email || ""};
    return {...common,merchants:state.merchants.filter(publiclyListed).map(m => ({...publicMerchant(m),feedbackSummary:publicFeedback(merchantExperience(state,m.id))})),orders:ownOrders.map(customerOrder),favourites:profile.favourites || [],customerDetails,profileComplete:Boolean(customerDetails.firstName && customerDetails.lastName && customerDetails.phone && customerDetails.email),notifications:(profile.notifications || []).slice(0,50).map(n=>customerNotice(n,orderById.get(n.orderId)))};
  };
  const snapshot = async user => {
    if (storage) { await queue; normalize(await storage.read()); }
    else await load();
    return snapshotFromState(user);
  };
  const apply = async (user, type, payload = {}, {includeReadyDelivery=false} = {}) => {
    if (!user || !["customer","merchant","admin"].includes(user.role)) throw new Error("Sign in to continue.");
    if (user.emailVerified !== true && (user.role === "merchant" || ["pickup_order_created","application_submitted","order_experience_rated"].includes(type))) throw new Error("Verify your email to continue.");
    const result = queue.then(async () => {
      if (!storage) await load();
      const change = async () => {
      if (user.role === "merchant" && (!user.merchantId || !state.merchants.some(m => m.id === user.merchantId))) throw new Error("Merchant access unavailable.");
      const s = store();
      const ownMerchant = id => {
        if (user.role !== "admin" && (user.role !== "merchant" || user.merchantId !== id)) throw new Error("This store is not assigned to your account.");
      };
      const ownOrder = id => {
        const order = state.orders.find(o => o.id === id);
        if (!order || (user.role !== "admin" && (user.role !== "merchant" || order.merchantId !== user.merchantId))) throw new Error("Order unavailable.");
        return order;
      };
      const admin = () => { if (user.role !== "admin") throw new Error("GoodKota admin access required."); };
      const before = structuredClone(state);
      let checkoutReceipt = null;
      let readyDelivery = null;
      try {
      switch (type) {
        case "application_submitted":
          if (!["customer","admin"].includes(user.role)) throw new Error("Customer access required.");
          if (!payload.fields || !short(payload.fields.businessName,80) || !short(payload.fields.contactName,80) || !short(payload.fields.area,80) || !short(payload.fields.address,200) || !short(payload.fields.note,1000) || !short(payload.fields.phone,30) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(payload.fields.email))) throw new Error("Check the merchant application details.");
          submitApplication(s,payload.fields); break;
        case "application_reviewed":
          admin(); reviewApplication(s,payload.applicationId,payload.decision,payload.fields,payload.reason); break;
        case "merchant_updated":
          ownMerchant(payload.merchantId);
          if (!payload.fields || !short(payload.fields.name,80) || !short(payload.fields.address,200) || !short(payload.fields.area,80) || !short(payload.fields.contactName,80) || !short(payload.fields.phone,30) || !short(payload.fields.email,254)) throw new Error("Check the store details.");
          saveMerchant(s,payload.merchantId,payload.fields); break;
        case "merchant_standard_reviewed":
          admin(); reviewMerchant(s,payload.merchantId,payload.checks,payload.reason); break;
        case "merchant_status_changed":
          admin(); if (payload.status === "active" && !pilotEligible(s.merchant(payload.merchantId))) throw new Error("Merchant is not approved for the commercial pilot."); setMerchantStatus(s,payload.merchantId,payload.status,payload.reason); break;
        case "merchant_quality_changed":
          admin(); setQuality(s,payload.merchantId,payload.status,payload.reason); break;
        case "merchant_availability_changed": {
          ownMerchant(payload.merchantId);
          const merchant = s.merchant(payload.merchantId);
          if (merchant?.listingStatus !== "active" || typeof payload.online !== "boolean" || (payload.online && !pilotEligible(merchant))) throw new Error("Store availability cannot change.");
          merchant.online = payload.online; s.log(type,{merchantId:merchant.id,online:merchant.online}); break;
        }
        case "merchant_item_availability_changed": {
          ownMerchant(payload.merchantId);
          const item = s.merchant(payload.merchantId)?.menu.find(i => i.id === payload.productId);
          if (!item || typeof payload.available !== "boolean") throw new Error("Menu item unavailable.");
          item.available = payload.available; s.log(type,{merchantId:payload.merchantId,productId:item.id,available:item.available}); break;
        }
        case "merchant_menu_saved": {
          ownMerchant(payload.merchantId);
          const merchant = s.merchant(payload.merchantId);
          const item = payload.item || {};
          if (!merchant || !/^[\w-]{2,80}$/.test(item.id || "") || !clean(item.name) || clean(item.name).length > 80 || !clean(item.desc) || clean(item.desc).length > 220 || !Number.isSafeInteger(item.price) || item.price < 100 || item.price > 999900 || typeof item.available !== "boolean" || !Array.isArray(item.choices) || item.choices.length > 30 || new Set(item.choices.map(c => c.id)).size !== item.choices.length || item.choices.some(c => !/^[\w-]{2,80}$/.test(c.id || "") || !clean(c.name) || clean(c.name).length > 50 || !["add","remove","select"].includes(c.kind) || (c.kind === "select" && !clean(c.group)) || !Number.isSafeInteger(c.price) || c.price < 0 || c.price > 99900 || (c.kind === "remove" && c.price !== 0))) throw new Error("Review the menu item and choices.");
          if (state.merchants.some(m => m.id !== merchant.id && m.menu.some(i => i.id === item.id))) throw new Error("Menu item ID is already in use.");
          const saved = {id:item.id,name:clean(item.name),desc:clean(item.desc),price:item.price,emoji:["🥪","🍔","🍗"].includes(item.emoji) ? item.emoji : "🥪",available:item.available,choices:item.choices.map(c => ({id:c.id,name:clean(c.name),kind:c.kind,group:c.kind === "select" ? clean(c.group).slice(0,40) : "",price:c.price,available:c.available !== false}))};
          const index = merchant.menu.findIndex(i => i.id === item.id);
          if (index < 0) merchant.menu.push(saved); else merchant.menu[index] = saved;
          s.log(type,{merchantId:merchant.id,productId:saved.id}); break;
        }
        case "payfast_account_submitted":
          ownMerchant(payload.merchantId); submitPayfastAccount(s,payload.merchantId,payload.fields); break;
        case "payfast_account_reviewed":
          admin(); reviewPayfastAccount(s,payload.merchantId,payload.status,payload.note); break;
        case "pickup_order_created": {
          if (user.role !== "customer") throw new Error("Customer access required.");
          if (payload.accountId !== undefined && payload.accountId !== user.id) throw new Error("Checkout account changed. Sign in again.");
          if (!intentPattern.test(payload.requestId || "")) throw new Error("Order reference is invalid.");
          if (!Array.isArray(payload.cart) || payload.cart.length > ORDER_LIMITS.maxLines || payload.cart.some(line => !(line?.qty <= ORDER_LIMITS.maxQtyPerLine))) throw new Error("That order is too large. Remove some items and try again.");
          if (!payload.cart.length || payload.cart.some(line => typeof line.productId !== "string" || !Number.isSafeInteger(line.qty) || line.qty < 1 || !Number.isSafeInteger(line.unitPrice) || !Array.isArray(line.choices || []) || (line.choices || []).length > 30 || (line.choices || []).some(c=>!c || typeof c.id !== "string" || !Number.isSafeInteger(c.price)))) throw new Error("Review your cart before ordering.");
          const prior = state.orders.find(o => o.customerId === user.id && o.requestId === payload.requestId);
          if (prior) {
            if (cartKey(prior.merchantId,prior.items) !== cartKey(payload.merchantId,payload.cart)) throw new Error("Order intent already used for different items.");
            const result = {...snapshotFromState(user),checkoutReceipt:receiptFor(prior)};
            return storage ? {state:structuredClone(state),result} : result;
          }
          const merchant = s.merchant(payload.merchantId);
          if (!pilotEligible(merchant)) throw new Error("This spot is not taking orders right now.");
          const mine = state.orders.filter(o => o.customerId === user.id);
          const openMine = mine.filter(o => OPEN.has(o.status));
          if (openMine.length >= ORDER_LIMITS.openPerCustomer) throw new Error("You have too many open orders. Collect or cancel one first.");
          if (openMine.some(o => o.merchantId === payload.merchantId)) throw new Error("You already have an open order at this spot.");
          if (mine.filter(o => Date.now() - Date.parse(o.createdIso) < 3600000).length >= ORDER_LIMITS.perCustomerPerHour) throw new Error("Too many orders in the last hour. Try again later.");
          if (state.orders.filter(o => o.merchantId === payload.merchantId && OPEN.has(o.status)).length >= ORDER_LIMITS.openPerMerchant) throw new Error("This spot is very busy right now. Try again shortly.");
          const existingProfile = state.profiles[user.id] || {};
          const saved = existingProfile.customerDetails || {};
          const legacy = payload.details || {};
          const details = {firstName:clean(saved.firstName || legacy.firstName).slice(0,80),lastName:clean(saved.lastName || legacy.lastName).slice(0,80),phone:clean(saved.phone || legacy.phone).slice(0,30),email:clean(user.email || saved.email || legacy.email).slice(0,254)};
          if (!details.firstName || !details.lastName || details.phone.replace(/\D/g, "").length < 7 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email)) throw new Error("Complete your account details before ordering.");
          const order = buildPickupOrder(details,merchant,payload.cart);
          order.customerId = user.id;
          order.requestId = payload.requestId;
          checkoutReceipt = receiptFor(order);
          state.orders.unshift(order);
          state.profiles[user.id] = {...existingProfile,customerDetails:details};
          s.log(type,{orderId:order.id,merchantId:merchant.id,customerId:user.id}); break;
        }
        case "order_status_changed":
          {
          const order = ownOrder(payload.orderId);
          const before = order.status;
          const reasonCode = payload.status === "cancelled" && before !== "ready" ? (user.role === "admin" ? "admin_cancelled" : "merchant_cancelled") : payload.reasonCode;
          transitionOrder(s,payload.orderId,payload.status,payload.reason,reasonCode);
          if (order.status === "accepted") order.acceptedAt = order.updatedAt;
          if (order.status === "ready") order.readyAt = order.updatedAt;
          if (["completed","cancelled"].includes(order.status)) {
            order.closedAt = order.updatedAt;
            order.closedBy = {id:user.id,role:user.role};
            s.log("order_terminal_recorded",{orderId:order.id,merchantId:order.merchantId,from:before,status:order.status,reasonCode:order.cancelReasonCode || "collected",actorId:user.id,actorRole:user.role,closedAt:order.closedAt});
          }
          if (order.status === "cancelled" && order.customerId) {
            const profile = state.profiles[order.customerId] ||= {};
            profile.notifications ||= [];
            if (!profile.notifications.some(n => n.id === `cancelled-${order.id}`)) {
              profile.notifications.unshift({id:`cancelled-${order.id}`,type:"order_cancelled",orderId:order.id,merchantId:order.merchantId,message:order.cancelReasonCode === "no_show" ? "Your pickup order was closed as not collected." : "Your pickup order was cancelled.",createdAt:order.closedAt,readAt:null});
              profile.notifications = profile.notifications.slice(0,50);
            }
          }
          if (before !== "ready" && order.status === "ready" && order.customerId) {
            if(includeReadyDelivery)readyDelivery={to:order.contact?.email,customerName:order.customer,orderId:order.id,merchantName:order.pickup?.name,pickupAddress:order.pickup?.address};
            const profile = state.profiles[order.customerId] ||= {};
            profile.notifications ||= [];
            if (!profile.notifications.some(n => n.orderId === order.id && n.type === "order_ready")) {
              profile.notifications.unshift({id:`ready-${order.id}`,type:"order_ready",orderId:order.id,merchantId:order.merchantId,message:"Your order is ready for collection.",createdAt:new Date().toISOString(),readAt:null});
              profile.notifications = profile.notifications.slice(0,50);
            }
          }
          break;
        }
        case "order_cancelled_by_customer": {
          if (user.role !== "customer" || !state.orders.some(o => o.id === payload.orderId && o.customerId === user.id)) throw new Error("Order unavailable.");
          const order = cancelOwnOrder(s,payload.orderId);
          order.closedAt = order.updatedAt;
          order.closedBy = {id:user.id,role:user.role};
          s.log("order_terminal_recorded",{orderId:order.id,merchantId:order.merchantId,from:"new",status:"cancelled",reasonCode:"customer_cancelled",actorId:user.id,actorRole:user.role,closedAt:order.closedAt});
          break;
        }
        case "refund_review_requested":
          ownOrder(payload.orderId); requestRefundReview(s,user.merchantId,payload.orderId,payload.fields); break;
        case "refund_review_updated":
          admin(); reviewRefundRequest(s,payload.orderId,payload.status,payload.note,payload.outcome,payload.externalReference); break;
        case "order_experience_rated": {
          if (user.role !== "customer" || !state.orders.some(o => o.id === payload.orderId && o.customerId === user.id)) throw new Error("Order unavailable.");
          rateCompletedOrder(s,payload.orderId,payload.value); break;
        }
        case "support_case_opened":
          ownMerchant(payload.merchantId);
          if (!short(payload.subject,80) || !short(payload.message,1000)) throw new Error("Keep the support request brief.");
          createCase(s,payload.merchantId,payload.subject,payload.message); break;
        case "support_case_updated":
          admin(); updateCase(s,payload.caseId,payload.status,payload.note); break;
        case "favourite_toggle": {
          if (user.role !== "customer" || !state.merchants.some(m => m.id === payload.merchantId && publiclyListed(m))) throw new Error("Spot unavailable.");
          const profile = state.profiles[user.id] ||= {};
          const saved = new Set(profile.favourites || []);
          saved.has(payload.merchantId) ? saved.delete(payload.merchantId) : saved.add(payload.merchantId);
          profile.favourites = [...saved]; break;
        }
        case "notification_read": {
          if (user.role !== "customer") throw new Error("Customer access required.");
          const profile = state.profiles[user.id] ||= {};
          const notification = (profile.notifications || []).find(n => n.id === payload.id);
          if (!notification) throw new Error("Notification unavailable.");
          notification.readAt ||= new Date().toISOString();
          break;
        }
        case "customer_details_saved": {
          if (user.role !== "customer") throw new Error("Customer access required.");
          const details = payload.fields || {};
          const firstName = clean(details.firstName).slice(0,80);
          const lastName = clean(details.lastName).slice(0,80);
          const phone = clean(details.phone).slice(0,30);
          const email = clean(user.email || details.email).slice(0,254);
          if (!firstName || !lastName || phone.replace(/\D/g, "").length < 7 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Check your contact details.");
          state.profiles[user.id] = {...(state.profiles[user.id] || {}),customerDetails:{firstName,lastName,phone,email}}; break;
        }
        default: throw new Error("Unsupported action.");
      }
      state.revision++;
      if (!storage) await save();
      const result = snapshotFromState(user);
      if (checkoutReceipt) result.checkoutReceipt = checkoutReceipt;
      if (readyDelivery) result.readyDelivery = readyDelivery;
      return storage ? {state:structuredClone(state),result} : result;
      } catch (error) {
        state = before;
        throw error;
      }
      };
      if (storage) return storage.update(async current => { normalize(current); return change(); });
      return change();
    });
    queue = result.catch(() => {});
    return result;
  };
  const hasMerchant = async merchantId => { if (storage) { await queue; normalize(await storage.read()); } else await load(); return state.merchants.some(m => m.id === merchantId); };
  const checkoutStatus = async (user,requestId) => {
    if (user?.role !== "customer" || !user.emailVerified || !intentPattern.test(requestId || "")) return null;
    await queue;
    if (storage) normalize(await storage.read()); else await load();
    const order = state.orders.find(o => o.customerId === user.id && o.requestId === requestId);
    return order ? receiptFor(order) : null;
  };
  return {snapshot,apply,hasMerchant,checkoutStatus};
}
