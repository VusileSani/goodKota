const UI_FIELDS = ["customerTab","merchantTab","adminTab","selectedMerchantId","search","cart","location","adminOrderFilter","adminMerchantSearch","reportFrom","reportTo","reportMerchantId"];

// Pilot queue health is based on successful server snapshots, not just browser connectivity.
export function queueHealth({lastSync=0,failed=false,deferred=false,pending=0,online=true,now=Date.now()}={}) {
  const seconds=lastSync ? Math.max(0,Math.floor((now-lastSync)/1000)) : null;
  const age=seconds===null?"No confirmed refresh":`Last checked ${seconds}s ago`;
  if (!online || failed || seconds===null || seconds>=30) return {warning:true,text:`Queue connection uncertain. ${age}. Reconnect or contact your shift backup; do not rely on this queue alone.`};
  if (deferred) return {warning:true,text:`${pending ? pending+" new pickup order(s) waiting. " : ""}Queue update waiting while you edit. Finish or close the form, then check orders. ${age}.`};
  return {warning:false,text:`Queue connected · ${age}. Keep this device staffed and open.`};
}

export function queueChanges(previous,snapshot) {
  const ids=new Set((previous.orders||[]).map(o=>o.id));
  const notices=new Set((previous.notifications||[]).map(n=>n.id));
  return {newOrders:(snapshot.orders||[]).filter(o=>o.status==="new"&&!ids.has(o.id)),newNotices:(snapshot.notifications||[]).filter(n=>!notices.has(n.id))};
}

// Bound the wait on mobile networks; the checkout intent survives a timeout.
export const requestSignal = (ms=12000) => {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(()=>controller.abort(),ms);
  return controller.signal;
};

export class Store {
  constructor(state, actor, onUpdate = () => {}) {
    this.state = state;
    this.actor = actor;
    this.onUpdate = onUpdate;
    this.queue = Promise.resolve();
    this.uiKey = `goodkota_ui_${actor?.id || "guest"}`;
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.uiKey) || "{}");
      for (const key of UI_FIELDS) if (saved[key] !== undefined) this.state[key] = saved[key];
    } catch { /* Browsing remains available when storage is blocked. */ }
    const pending = this.pendingCheckout();
    if (pending && !this.state.cart.length) this.state.cart = structuredClone(pending.cart);
    this.state.role = actor?.role || "customer";
    if (actor?.role === "merchant") this.state.merchantId = actor.merchantId;
    if (actor?.role === "customer" || !actor) this.state.merchantId = "";
    if (!this.state.merchants.some(merchant => merchant.id === this.state.selectedMerchantId)) this.state.selectedMerchantId = null;
  }

  save() {
    try { sessionStorage.setItem(this.uiKey, JSON.stringify(Object.fromEntries(UI_FIELDS.map(key => [key,this.state[key]])))); }
    catch { /* UI preferences are optional. */ }
  }

  reset() { sessionStorage.removeItem(this.uiKey); location.reload(); }
  sync(snapshot) {
    const ui = Object.fromEntries(UI_FIELDS.map(key => [key,this.state[key]]));
    this.state = {...snapshot,...ui,userPos:this.state.userPos};
    if (!this.state.merchants.some(merchant => merchant.id === this.state.selectedMerchantId)) this.state.selectedMerchantId = null;
    this.save();
    this.onUpdate();
  }
  merchant(id) { return this.state.merchants.find(m => m.id === id); }
  product(id) {
    for (const merchant of this.state.merchants) {
      const product = merchant.menu.find(item => item.id === id);
      if (product) return {...product,merchantId:merchant.id};
    }
    return null;
  }

  actionPayload(type, payload) {
    const merchant = this.merchant(payload.merchantId);
    const order = this.state.orders.find(o => o.id === (payload.orderId || payload.id));
    const application = this.state.applications.find(a => a.id === payload.applicationId);
    const supportCase = this.state.supportCases.find(c => c.id === payload.caseId);
    switch (type) {
      case "application_submitted": return {fields:application};
      case "application_reviewed": return {...payload,fields:application,reason:application?.reviewReason};
      case "merchant_updated": return {...payload,fields:{...merchant,contactName:merchant?.contact?.name,phone:merchant?.contact?.phone,email:merchant?.contact?.email}};
      case "merchant_standard_reviewed": return {...payload,checks:merchant?.standard,reason:merchant?.reviewNote};
      case "merchant_menu_saved": return {...payload,item:merchant?.menu.find(i => i.id === payload.productId)};
      case "payfast_account_submitted": return {...payload,fields:merchant?.payfast};
      case "payfast_account_reviewed": return {...payload,note:merchant?.payfast?.reviewNote};
      case "pickup_order_created": return {merchantId:order?.merchantId,details:order?.customerDetails,cart:order?.items,requestId:order?.id};
      case "refund_review_requested": return {...payload,fields:order?.refundReview};
      case "refund_review_updated": return {...payload,note:order?.refundReview?.adminNote,externalReference:order?.refundReview?.externalReference};
      case "support_case_opened": {
        const entry = this.state.supportCases.find(c => c.id === payload.caseId);
        return {...payload,subject:entry?.subject,message:entry?.message};
      }
      case "support_case_updated": return {...payload,note:supportCase?.note};
      default: return payload;
    }
  }


  // Write-ahead record: no customer profile, contact details or auth token is stored here.
  get checkoutKey() { return "goodkota_pending_checkout_"+this.actor?.id; }
  pendingCheckout() {
    if (this.actor?.role !== "customer") return null;
    try {
      const value = JSON.parse(localStorage.getItem(this.checkoutKey) || "null");
      return value && /^GK-[0-9A-F]{16}$/.test(value.requestId || "") && typeof value.merchantId === "string" && Array.isArray(value.cart) && value.cart.length ? value : null;
    } catch { return null; }
  }
  clearPendingCheckout(intent) {
    try { if (!intent || this.pendingCheckout()?.requestId === intent) localStorage.removeItem(this.checkoutKey); } catch {}
  }
  async checkout(order = null) {
    if (this.checkoutBusy || this.actor?.role !== "customer") return {ok:false,uncertain:true};
    this.checkoutBusy = true;
    const run = async () => {
      let pending = this.pendingCheckout();
      try {
        if (!pending) {
          if (!order) return {ok:false,empty:true};
          pending = {requestId:order.id,merchantId:order.merchantId,cart:order.items};
          try {
            localStorage.setItem(this.checkoutKey,JSON.stringify(pending));
            if (this.pendingCheckout()?.requestId !== pending.requestId) throw new Error("Storage unavailable");
          } catch {
            return {ok:false,error:"Order not submitted. Enable browser storage or use another browser, then try again."};
          }
        }
        // Resolve an earlier attempt before issuing any retry.
        const check = await fetch("./api/checkout/status?intent="+encodeURIComponent(pending.requestId),{credentials:"same-origin",cache:"no-store",signal:requestSignal()});
        if (!check.ok) return {ok:false,uncertain:true};
        const status = await check.json();
        if (status.accountId !== this.actor.id) return {ok:false,uncertain:true};
        const validReceipt = receipt => receipt?.requestId === pending.requestId && /^GK-[0-9A-F]{16}$/.test(receipt.orderId || "") && typeof receipt.status === "string";
        const confirm = receipt => {
          this.state.cart = []; this.state.customerTab = "orders"; this.state.selectedMerchantId = null;
          this.lastCheckoutReceipt = receipt;
          this.save(); this.clearPendingCheckout(pending.requestId); this.onUpdate();
          return {ok:true,receipt};
        };
        if (validReceipt(status.receipt)) {
          const fresh = await fetch("./api/data",{credentials:"same-origin",cache:"no-store",signal:requestSignal()});
          if (!fresh.ok) return {ok:false,uncertain:true};
          const snapshot = (await fresh.json()).state;
          if (snapshot?.accountId !== this.actor.id) return {ok:false,uncertain:true};
          this.sync(snapshot); return confirm(status.receipt);
        }
        if (status.receipt !== null) return {ok:false,uncertain:true};
        const response = await fetch("./api/actions",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",body:JSON.stringify({type:"pickup_order_created",payload:{...pending,accountId:this.actor.id,details:this.state.customerDetails}}),signal:requestSignal()});
        const result = await response.json();
        if (!response.ok) {
          // Only reviewed validation responses are definitive. Authentication, conflict and
          // transport/server failures retain the same intent for reconciliation.
          if ((response.status === 400 && result.code === "BAD_REQUEST") || (response.status === 429 && result.code === "ORDER_LIMIT")) {
            this.state.cart = structuredClone(pending.cart);
            this.save(); this.clearPendingCheckout(pending.requestId);
            return {ok:false,error:"Order not submitted. "+(result.error || "Review your cart and try again.")};
          }
          return {ok:false,uncertain:true};
        }
        if (result.state?.accountId !== this.actor.id || !validReceipt(result.checkoutReceipt)) return {ok:false,uncertain:true};
        this.sync(result.state);
        return confirm(result.checkoutReceipt);
      } catch {
        return {ok:false,uncertain:true};
      }
    };
    try {
      // Serialize same-account checkout across tabs when browser Web Locks is available.
      return await (globalThis.navigator?.locks?.request ? navigator.locks.request(this.checkoutKey,run) : run());
    } catch { return {ok:false,uncertain:true}; } finally { this.checkoutBusy = false; }
  }

  log(type, payload = {}) {
    if (["merchant_open","directions_open","cart_add"].includes(type)) return;
    const body = JSON.stringify({type,payload:this.actionPayload(type,payload)});
    this.queue = this.queue.then(async () => {
      const response = await fetch("./api/actions", {method:"POST",headers:{"Content-Type":"application/json"},body,credentials:"same-origin"});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save this change.");
      this.sync(result.state);
      if (result.notificationDelivery?.status === "failed") this.onUpdate("Order marked ready. The in-app alert was saved, but the email alert failed.");
      else if (result.notificationDelivery?.status === "not_configured") this.onUpdate("Order marked ready. The in-app alert was saved; email alerts are not configured.");
      return {ok:true,notificationDelivery:result.notificationDelivery || null};
    }).catch(async error => {
      try {
        const response = await fetch("./api/data",{credentials:"same-origin"});
        if (response.ok) this.state = {...(await response.json()).state,userPos:this.state.userPos};
      } catch { /* The next refresh can recover when the connection returns. */ }
      this.onUpdate(error.message);
      return {ok:false};
    });
    return this.queue;
  }
}
